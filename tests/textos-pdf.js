// tests/textos-pdf.js — CADA TEXTO DE LOS DOCUMENTOS EXPLICA SU CIFRA.
//
// Las cifras de los PDF ya estaban vigiladas (`pdf-render`, `cascada-cobro`, `liquidar`); las FRASES que
// las explican, no. La revision del 2026-12-17 encontro textos que contradecian la cifra de al lado:
// "solo tu capital pendiente" bajo un valor MENOR que el capital, "12 dias x $6.000" junto a $122.000,
// "Pago de tus cuotas 1, 2 y 3" con la 3 a medias... Aqui los prestamos se crean y se cobran contra el
// server REAL, se emite cada documento con sus generadores reales y se comprueba que la cuenta que dice
// la frase cierra con las cifras que el mismo papel imprime.
//
//   A. Recibo de pago: de que esta hecho "Para cancelar todo hoy" y que cuotas se pagaron.
//   B. Propuesta de abono: lo que promete de un prestamo CONGELADO (solo queda la cuota de cierre) y de
//      uno de una sola cuota (con su ganancia pactada) es lo que el servidor deja tras ese cobro.
//
// Se ejecuta:
//   ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron tests/textos-pdf.js

// ── RELOJ: calendario CONGELADO (misma tecnica que e2e-api: `new Date()` si, `Date.now()` no) ────────
const RelojReal = Date;
const HOY = '2026-12-17';
const INSTANTE_FIJO = new RelojReal(2026, 11, 17, 12, 0, 0);
global.Date = class extends RelojReal {
  constructor(...args) { if (args.length === 0) super(INSTANTE_FIJO.getTime()); else super(...args); }
  static now() { return RelojReal.now(); }
};

const path = require('path');
const { Reporter } = require('./lib/report');
const { bdVacia }  = require('./lib/db');
const { REPO }     = require('./lib/paths');
const createApp    = require('../backend/server');
const Database     = require(path.join(REPO, 'node_modules', 'better-sqlite3'));

const R = new Reporter('textos-pdf');

(async function main() {
  const { cargarFrontend } = require('./lib/load-frontend');
  const FE = cargarFrontend({ silenciarConsola: true });
  const X = FE.sandbox, S = FE.simbolos;
  X.Date = Date;

  const bd = bdVacia('textos-pdf');
  const log = console.log; console.log = () => {};
  const app = createApp(bd); console.log = log;
  const srv = await new Promise((ok, mal) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); s.on('error', mal); });
  const base = 'http://127.0.0.1:' + srv.address().port;
  async function pedir(metodo, ruta, cuerpo) {
    const r = await fetch(base + ruta, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
    const j = await r.json();
    if (r.status >= 400) throw new Error(metodo + ' ' + ruta + ' ' + r.status + ' ' + JSON.stringify(j));
    return j;
  }
  const leer = fn => { const d = new Database(bd, { readonly: true }); try { return fn(d); } finally { d.close(); } };
  const estado = id => leer(d => ({ loan: d.prepare('SELECT * FROM loans WHERE id = ?').get(id),
    pays: d.prepare('SELECT * FROM payments WHERE prestamoId = ? ORDER BY cuotaN, id').all(id) }));
  const cuota = (id, n) => estado(id).pays.find(p => p.cuotaN === n && !S.esAbono(p));

  // ── Los prestamos de prueba ────────────────────────────────────────────────
  let k = 0;
  async function crear(o) {
    const l = Object.assign({ nombre: 'Cliente ' + (++k), cedula: '', telefono: '', moneda: 'COP', trmAcordada: 0, montoOrigen: 6000000, tasaMensual: 5,
      plazoMeses: 6, modalidad: 'Capital + Intereses', frecuencia: 'Mensual', fechaInicio: '2026-10-05', diaPago: 5, estado: 'Activo', notas: '',
      comprasUSD: '', fechaDevolucion: '', gananciaFija: 0 }, o);
    l.montoCOP = l.moneda === 'USD' ? Math.round(l.montoOrigen * l.trmAcordada) : l.montoOrigen;
    const r = await pedir('POST', '/api/loans', l);
    await pedir('POST', '/api/recalculate', {});   // el arranque de la app: marca en mora lo vencido
    await pedir('GET', '/api/payments');
    return r.id;
  }
  const USD  = { moneda: 'USD', montoOrigen: 1600, trmAcordada: 3681 };
  const MORA = { fechaInicio: '2026-08-05' };                  // cuotas 1-4 vencidas (5 sep a 5 dic); la 5, el 5 ene
  const VENCE_HOY = { fechaInicio: '2026-09-17', diaPago: 17 };  // 1 y 2 vencidas; la 3 vence hoy
  const INTERESES = { modalidad: 'Intereses', plazoMeses: 0 };
  // Con las cuotas ya vencidas pagadas en su fecha: al dia.
  async function alDia(o) {
    const id = await crear(o || {}), usd = !!(o && o.moneda === 'USD');
    for (const p of estado(id).pays.filter(x => x.estadoPago === 'En Mora'))
      await pedir('PUT', '/api/payments/' + p.id, { estadoPago: 'Pagado', fechaRecaudo: p.fechaPago, observaciones: '', montoCOPRecibido: p.cuotaTotal,
        montoUSDRecibido: usd ? Math.round(p.cuotaTotal / o.trmAcordada * 100) / 100 : 0 });
    return id;
  }

  // ── Los documentos ─────────────────────────────────────────────────────────
  function emitir(fn) {
    FE.captura.pdfs.length = 0; fn();
    if (FE.captura.pdfs.length !== 1) throw new Error('se esperaba 1 documento y salieron ' + FE.captura.pdfs.length);
    return FE.captura.pdfs[0].html;
  }
  const sinTags = h => String(h).replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;| /g, ' ').replace(/&middot;/g, '·')
    .replace(/&minus;/g, '−').replace(/&mdash;/g, '—').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  // Un importe impreso, en unidades visibles (pesos enteros o centavos de dolar).
  const aU = t => /USD/.test(t) ? Math.round(+t.replace(/[^\d.]/g, '') * 100) : +String(t).replace(/[^\d]/g, '');
  const MONTO = '((?:USD )?\\$ ?[\\d.,]*\\d)';
  // Las tarjetas (`rbTarjeta`): rotulo, cifra y sub-linea.
  function tarjetas(html) {
    const o = {}, re = /<div class="r-tar-l">([\s\S]*?)<\/div><div class="r-tar-v">([\s\S]*?)<\/div>(?:<div class="r-tar-s">([\s\S]*?)<\/div>)?/g; let m;
    while ((m = re.exec(html)) !== null) o[sinTags(m[1])] = { v: aU(sinTags(m[2])), s: sinTags(m[3] || ''), t: sinTags(m[2]) };
    return o;
  }
  // "Cobrar": la cascada, paso por paso y en serie, como `_ejecutarCascada`; emite su recibo.
  async function cobrar(id, monto, opts) {
    const e = estado(id), usd = e.loan.moneda === 'USD', pre = S.previoCobro(e.loan, e.pays);
    const plan = S.planCascada(e.loan, e.pays, usd ? { obligacionUSD: monto, cajaCOP: Math.round(monto * 3600), obligacionCOP: 0 }
      : { obligacionCOP: monto, obligacionUSD: 0, cajaCOP: monto }, opts || {});
    if (!plan.ok) throw new Error('el plan no cabe: ' + monto);
    for (const p of plan.pasos) {
      if (p.tipo === 'partial') await pedir('POST', '/api/payments/' + p.payId + '/partial', { monto: p.cajaCOP, fecha: HOY, observaciones: '', montoUSD: p.obligacionUSD || 0 });
      else await pedir('POST', '/api/loans/' + id + '/abono', { monto: p.obligacionCOP, fecha: HOY, observaciones: '', montoUSD: p.obligacionUSD || 0,
        montoCOPRecibido: p.cajaCOP, liquidar: false, recalcMode: 'mantener', recalcValor: null, intExtra: 0 });
    }
    const d = estado(id);
    return { id, pasos: plan.pasos, loan: d.loan, pays: d.pays, html: emitir(() => S.generateReciboCobro(d.loan, d.pays, { fecha: HOY, pasos: plan.pasos, pre, observaciones: '' })) };
  }
  // "Pagó": un pago a UNA cuota.
  async function pagar(id, n, monto) {
    const e = estado(id), usd = e.loan.moneda === 'USD', pre = S.previoCobro(e.loan, e.pays), antes = cuota(id, n), caja = usd ? Math.round(monto * 3600) : monto;
    await pedir('POST', '/api/payments/' + antes.id + '/partial', { monto: caja, fecha: HOY, observaciones: '', montoUSD: usd ? monto : 0 });
    const d = estado(id), pasos = [S.pasoDePago(antes, d.pays.find(p => p.id === antes.id), caja, usd ? monto : 0)];
    return { id, pasos, loan: d.loan, pays: d.pays, html: emitir(() => S.generateReciboCobro(d.loan, d.pays, { fecha: HOY, pasos, pre, observaciones: '' })) };
  }

  // La propuesta, desde la ventana REAL de cobro y su boton.
  const pintar = n => {
    if (n === null || n === undefined || typeof n === 'boolean') return null;
    if (typeof n === 'string' || typeof n === 'number') return String(n);
    if (Array.isArray(n)) return n.map(pintar).filter(x => x !== null);
    if (typeof n.type === 'function') return pintar(n.type(Object.assign({}, n.props, { children: n.children })));
    return { tag: n.type, props: n.props, kids: (n.children || []).map(pintar).filter(x => x !== null) };
  };
  const tx = n => typeof n === 'string' ? n : Array.isArray(n) ? n.map(tx).join(' ') : n && n.kids ? n.kids.map(tx).join(' ') : '';
  const nodos = (n, t, o) => { o = o || []; if (Array.isArray(n)) n.forEach(x => nodos(x, t, o)); else if (n && n.kids) { if (n.tag === t) o.push(n); n.kids.forEach(x => nodos(x, t, o)); } return o; };
  function proponer(id, monto, opts) {
    const o = opts || {}, e = estado(id), usd = e.loan.moneda === 'USD', orig = X.useState;
    const vals = [usd ? '' : String(monto), usd ? (+monto).toFixed(2) : '', usd ? String(Math.round(monto * 3600)) : '', HOY, '', false, true, null, true, !!o.incluirInteresMes, !!o.omitirMora, 'mantener', ''];
    let i = 0, arbol;
    X.useState = init => { const v = i < vals.length && vals[i] !== undefined ? vals[i] : (typeof init === 'function' ? init() : init); i++; return [v, () => {}]; };
    try { arbol = pintar({ type: X.CobroModal, props: { loan: e.loan, pays: e.pays, onConfirm: () => Promise.resolve({ ok: true }), onClose: () => {} }, children: [] }); } finally { X.useState = orig; }
    const b = nodos(arbol, 'button').filter(x => /Enviar propuesta/.test(tx(x)))[0];
    return { ventana: sinEsp(tx(arbol)), html: emitir(() => { if (b) b.props.onClick(); }) };
  }
  const sinEsp = t => String(t).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();

  // ═══ A. EL RECIBO DE PAGO ════════════════════════════════════════════════════
  {
    R.seccion('A — recibo de pago: de qué está hecho «Para cancelar todo hoy» y qué cuotas se pagaron');
    const docs = [];
    const doc = async (nombre, fn) => { docs.push(Object.assign({ nombre }, await fn())); };
    await doc('al día, adelanta el interés y abona', async () => { const i = await alDia(); return cobrar(i, cuota(i, 3).interesPeriodo + 500000, { incluirInteresMes: true }); });
    await doc('al día, abona menos que el interés', async () => pagar(await alDia(), 3, 100000));
    await doc('al día, abona más que el interés', async () => pagar(await alDia(), 3, 700000));
    await doc('al día, paga la cuota antes de vencer', async () => { const i = await alDia(); return pagar(i, 3, cuota(i, 3).cuotaTotal); });
    await doc('al día, abono a capital', async () => cobrar(await alDia(), 500000));
    await doc('al día, a ocho cuotas', async () => { const i = await alDia({ plazoMeses: 8 }); return pagar(i, 3, cuota(i, 3).cuotaTotal); });
    await doc('en dólares, adelanta el interés', async () => { const i = await alDia(USD); return cobrar(i, Math.round(cuota(i, 3).interesPeriodo / 3681 * 100) / 100, { incluirInteresMes: true }); });
    await doc('abono a una cuota vencida', async () => pagar(await crear(MORA), 1, 400000));
    await doc('salda 2 vencidas y parte de la 3', async () => cobrar(await crear(MORA), 3000000));
    await doc('salda las 4 vencidas y abona', async () => { const i = await crear(MORA); return cobrar(i, 4 * cuota(i, 1).cuotaTotal + 300000); });
    await doc('en dólares, salda 2 vencidas y parte de la 3', async () => cobrar(await crear(Object.assign({}, MORA, USD)), 900));
    await doc('vencidas y un abono a la cuota que sigue', async () => pagar(await crear({}), 3, 300000));
    await doc('en dólares, vencidas y un abono a la que sigue', async () => pagar(await crear(USD), 3, 90));
    await doc('queda una vencida y otra que vence hoy', async () => { const i = await crear(VENCE_HOY); return cobrar(i, cuota(i, 1).cuotaTotal); });
    await doc('abono a la que vence hoy, con vencidas', async () => pagar(await crear(VENCE_HOY), 3, 100000));
    await doc('vence hoy y un abono a la siguiente', async () => { const i = await crear(VENCE_HOY); await cobrar(i, 2 * cuota(i, 1).cuotaTotal); return pagar(i, 4, 150000); });
    await doc('solo intereses, una vencida y parte de otra', async () => cobrar(await crear(Object.assign({}, MORA, INTERESES)), 500000));
    await doc('solo intereses, abono a capital', async () => cobrar(await alDia(INTERESES), 1000000));
    await doc('plazo terminado, falta parte de la última', async () => { const i = await crear({ fechaInicio: '2026-06-05' }); return cobrar(i, cuota(i, 1).cuotaTotal * 5 + 500000); });
    await doc('congelado, abono a la cuota de cierre', async () => { const i = await alDia();
      await pedir('POST', '/api/loans/' + i + '/congelar', { desde: '2026-12-15', perdonar: false, observaciones: '' }); return pagar(i, 3, 30000); });
    await doc('congelado, abono a capital', async () => { const i = await alDia();
      await pedir('POST', '/api/loans/' + i + '/congelar', { desde: '2026-12-15', perdonar: false, observaciones: '' }); return cobrar(i, 500000); });
    await doc('préstamo sin interés, abono', async () => cobrar(await crear({ modalidad: 'Prestamo', tasaMensual: 0, montoOrigen: 900000, plazoMeses: 1, fechaInicio: '2026-11-20', fechaDevolucion: '2027-01-20' }), 100000));
    await doc('pago único, abono', async () => cobrar(await crear({ modalidad: 'Pago Unico', tasaMensual: 0, montoOrigen: 2000000, gananciaFija: 300000, plazoMeses: 1, fechaInicio: '2026-11-20', fechaDevolucion: '2027-01-20' }), 400000));
    await doc('paz y salvo con abono', async () => { const i = await alDia(); return cobrar(i, S.cobrableTotal(estado(i).loan, estado(i).pays).total); });

    // A1 — la cuenta de la frase cierra: capital impreso + lo que nombra − lo adelantado = la cifra.
    const malas = [], hay = { solo: 0, adel: 0, venc: 0, hoy: 0, cierre: 0, mixto: 0, usd: 0 };
    for (const d of docs) {
      const t = tarjetas(d.html), c = t['Para cancelar todo hoy'], mon = S.rbMoneda(d.loan);
      if (!c) continue;
      if (mon.esUSD) hay.usd++;
      const frase = c.s.split(' · ')[0], texto = sinTags(d.html);
      const capTxt = new RegExp('Capital pendiente ' + MONTO).exec(texto);
      // Si el papel no imprime "Capital pendiente" es porque es la MISMA cifra de la tarjeta.
      const cap = capTxt ? aU(capTxt[1]) : c.v;
      const viva = p => !S.esAbono(p) && p.estadoPago !== 'Pagado';
      const intDe = f => d.pays.filter(p => viva(p) && f(p)).reduce((a, p) => a + S.pendienteDeCuota(p).interes, 0);
      const venc = intDe(p => p.estadoPago === 'En Mora'), hoy = intDe(p => p.estadoPago === 'Pendiente' && p.fechaPago === HOY);
      const ad = d.pays.filter(p => viva(p) && p.estadoPago === 'Pendiente' && p.fechaPago > HOY && S.imputarCobros(p).totales.interes > 0);
      const adel = ad.reduce((a, p) => a + S.imputarCobros(p).totales.interes, 0);
      const mAd = new RegExp('menos los ' + MONTO + ' que ya adelantaste(?: de (?:la cuota (\\d+)|tu cuota de cierre))?').exec(frase);
      const dice = { venc: frase.indexOf('los intereses vencidos') !== -1, hoy: frase.indexOf('el interés de la cuota que vence hoy') !== -1 };
      if (dice.venc !== venc > 0) malas.push(d.nombre + ': ' + (dice.venc ? 'nombra' : 'no nombra') + ' intereses vencidos (' + venc + '): ' + frase);
      if (dice.hoy !== hoy > 0) malas.push(d.nombre + ': ' + (dice.hoy ? 'nombra' : 'no nombra') + ' el interés que vence hoy (' + hoy + '): ' + frase);
      if (!!mAd !== adel > 0) malas.push(d.nombre + ': lo adelantado es ' + adel + ' y dice: ' + frase);
      if (/^solo\b/.test(frase) !== (!venc && !hoy && !adel) || (/^solo\b/.test(frase) && frase !== 'solo tu capital pendiente')) malas.push(d.nombre + ': «solo» donde hay algo más (o al revés): ' + frase);
      const suma = cap + mon.uni(venc) + mon.uni(hoy) - (mAd ? aU(mAd[1]) : 0);
      // En dolares cada rubro se redondea por su cuenta: hasta un centavo por cuota que entra en la cuenta.
      const tol = mon.esUSD && (venc || hoy) ? d.pays.filter(viva).length : 0;
      if (Math.abs(suma - c.v) > tol) malas.push(d.nombre + ': la cuenta de la frase da ' + suma + ' y la cifra es ' + c.v + ': ' + frase);
      if (mAd && ad.length === 1) {
        const cierre = !!S.cierreDeCuota(d.loan, ad[0].cuotaN);
        if (cierre ? frase.indexOf('de tu cuota de cierre') === -1 : +mAd[2] !== ad[0].cuotaN) malas.push(d.nombre + ': no dice de qué cuota es lo adelantado: ' + frase);
        if (cierre) hay.cierre++;
      }
      const sig = t['Si sigues con tus cuotas'], mMen = new RegExp('pagarías ' + MONTO + ' menos que si sigues con tus cuotas').exec(c.s);
      if (!!mMen !== !!(sig && sig.v > c.v)) malas.push(d.nombre + ': la diferencia con seguir pagando: ' + c.s);
      if (mMen && sig && aU(mMen[1]) !== sig.v - c.v) malas.push(d.nombre + ': dice ' + mMen[1] + ' menos y las tarjetas difieren en ' + (sig.v - c.v));
      if (/te ahorrarías/.test(c.s)) malas.push(d.nombre + ': vuelve «te ahorrarías»');
      if (frase === 'solo tu capital pendiente') hay.solo++;
      if (mAd) { hay.adel++; if (dice.venc || dice.hoy) hay.mixto++; }
      if (dice.venc) hay.venc++; if (dice.hoy) hay.hoy++;
    }
    R.check('A0 ANTI-VACIO: hay recibos con solo capital, con interés adelantado, con vencidas, con una que vence hoy, mezclados, congelados y en dólares',
      hay.solo >= 3 && hay.adel >= 6 && hay.venc >= 5 && hay.hoy >= 2 && hay.mixto >= 2 && hay.cierre >= 1 && hay.usd >= 3, hay);
    R.check('A1 «Para cancelar todo hoy»: el capital impreso, más lo que la frase nombra, menos lo adelantado, da la cifra', malas.length === 0, malas.join('\n'));

    // A2 — la linea bajo la cifra: se "pagan" las cuotas que quedaron saldadas y se "abona" a la que no.
    const malasQ = []; let nMixQ = 0, nRango = 0;
    const lista = ns => ns.length > 2 && ns[ns.length - 1] - ns[0] === ns.length - 1 ? ns[0] + ' a ' + ns[ns.length - 1] : ns.length === 1 ? '' + ns[0] : ns.slice(0, -1).join(', ') + ' y ' + ns[ns.length - 1];
    for (const d of docs) {
      const una = ['Prestamo', 'Pago Unico'].indexOf(d.loan.modalidad) !== -1; if (una) continue;
      const que = sinTags((/<div class="rc-que">([\s\S]*?)<\/div>/.exec(d.html) || [, ''])[1]);
      const cuotas = d.pasos.filter(p => p.tipo === 'partial' && !p.esInteresMes).map(p => d.pays.find(x => x.id === p.payId));
      const sal = cuotas.filter(p => p.estadoPago === 'Pagado').map(p => p.cuotaN), par = cuotas.filter(p => p.estadoPago !== 'Pagado').map(p => p.cuotaN);
      if (sal.length && que.indexOf('Pago de ' + (sal.length === 1 ? 'tu cuota ' : 'tus cuotas ') + lista(sal)) !== 0) malasQ.push(d.nombre + ': saldó ' + sal + ' y dice «' + que + '»');
      if (!sal.length && /Pago de/.test(que)) malasQ.push(d.nombre + ': no saldó ninguna y dice «' + que + '»');
      if (par.length && !new RegExp('[Aa]bono a tu cuota ' + par[0] + '\\b').test(que)) malasQ.push(d.nombre + ': abonó a la ' + par + ' y dice «' + que + '»');
      if (sal.length && par.length) nMixQ++; if (sal.length > 2) nRango++;
    }
    R.check('A2 ANTI-VACIO: pagos que saldan unas cuotas y dejan otra en parte, y de tres o más seguidas', nMixQ >= 3 && nRango >= 2, { nMixQ, nRango });
    R.check('A2 la línea bajo la cifra: «Pago de» las cuotas saldadas y «abono a» la que quedó en parte', malasQ.length === 0, malasQ.join('\n'));

    // A3 — un abono a capital solo habla de los intereses que vienen donde los hay.
    const sub = n => { const d = docs.find(x => x.nombre === n); return d.pasos.some(p => p.tipo === 'abono') ? sinTags((/Abono a capital<span class="rc-sub">([^<]*)<\/span>/.exec(d.html) || [, '(sin fila)'])[1]) : '(sin abono)'; };
    R.eq('A3 el abono a capital: con intereses, congelado, sin interés, pago único y saldado', ['al día, abono a capital', 'congelado, abono a capital', 'préstamo sin interés, abono', 'pago único, abono', 'paz y salvo con abono'].map(sub),
      ['baja tu saldo y los intereses que vienen', 'baja tu saldo y, cuando se descongele, los intereses', 'baja tu saldo', 'baja tu saldo', 'salda el capital que quedaba']);

    // A4 — una sola cifra es "ponerte al día"; la otra dice qué más cubre. Y "1 cuota" concuerda.
    const tx = n => sinTags(docs.find(x => x.nombre === n).html);
    const hoyT = tx('queda una vencida y otra que vence hoy'), futT = tx('salda 2 vencidas y parte de la 3');
    R.check('A4 con una cuota que vence hoy, la segunda cifra es «también la cuota que vence hoy» (antes «a más tardar el 17 de diciembre»)',
      /Con \$ [\d.]+ pagas también la cuota que vence hoy\./.test(hoyT) && hoyT.indexOf('a más tardar') === -1, hoyT.slice(hoyT.indexOf('Para ponerte'), hoyT.indexOf('Para ponerte') + 200));
    R.check('A4 con una por vencer, «también tu próxima cuota», y ninguna dice dos veces «al día»',
      /Con \$ [\d.]+ pagas también tu próxima cuota\./.test(futT) && futT.indexOf('completamente al día') === -1, futT.slice(futT.indexOf('Para ponerte'), futT.indexOf('Para ponerte') + 200));
    const una = tx('al día, abona más que el interés');
    R.check('A4 «Después sigue 1 cuota, que vence el…» y «Después siguen 2 cuotas; la última…»',
      una.indexOf('Después sigue 1 cuota, que vence el 5 de abril de 2027.') !== -1 && docs.every(d => sinTags(d.html).indexOf('siguen 1 cuota') === -1) &&
      tx('al día, a ocho cuotas').indexOf('Después siguen 2 cuotas; la última vence el 5 de junio de 2027.') !== -1,
      [una.slice(una.indexOf('Después'), una.indexOf('Después') + 80), tx('al día, a ocho cuotas').match(/Después[^.]*\./)]);
  }

  // ═══ B. LA PROPUESTA DE ABONO ════════════════════════════════════════════════
  {
    R.seccion('B — propuesta de abono: congelado y de una sola cuota, contra lo que deja el servidor');
    const congelado = async o => { const i = await alDia(o); await pedir('POST', '/api/loans/' + i + '/congelar', { desde: '2026-12-15', perdonar: false, observaciones: '' }); return i; };
    const enMora = async o => { const i = await crear(Object.assign({}, MORA, o)); await pedir('POST', '/api/loans/' + i + '/congelar', { desde: '2026-12-15', perdonar: false, observaciones: '' }); return i; };
    const PU = { modalidad: 'Pago Unico', tasaMensual: 0, montoOrigen: 2000000, gananciaFija: 300000, plazoMeses: 1, fechaInicio: '2026-11-20', fechaDevolucion: '2027-01-20' };
    const PR = { modalidad: 'Prestamo', tasaMensual: 0, montoOrigen: 900000, plazoMeses: 1, fechaInicio: '2026-11-20', fechaDevolucion: '2027-01-20' };
    const VENC = { fechaInicio: '2026-10-20', fechaDevolucion: '2026-12-10' };
    const casos = [
      ['congelado al día, todo a capital', congelado, {}, 500000],
      ['congelado al día, con el interés de la de cierre', congelado, {}, 520000, { incluirInteresMes: true }],
      ['congelado en dólares', congelado, USD, 120],
      ['congelado con vencidas', enMora, {}, 1200000],
      ['congelado con vencidas, todo a capital', enMora, {}, 400000, { omitirMora: true }],
      ['pago único', crear, PU, 400000],
      ['pago único en dólares', crear, Object.assign({}, PU, USD, { gananciaFija: 883440 }), 333.33],
      ['pago único vencido', crear, Object.assign({}, PU, VENC), 400000],
      ['pago único vencido, todo a capital', crear, Object.assign({}, PU, VENC), 400000, { omitirMora: true }],
      ['préstamo sin interés', crear, PR, 100000],
      ['préstamo sin interés vencido', crear, Object.assign({}, PR, VENC), 100000],
    ];
    const malas = []; let nC = 0, nU = 0, nG = 0, nCierre0 = 0;
    for (const [nombre, hacer, o, monto, opts] of casos) {
      const id = await hacer(o), antes = estado(id), pr = proponer(id, monto, opts), r = await cobrar(id, monto, opts);
      const mon = S.rbMoneda(r.loan), T = tarjetas(pr.html), txt = sinTags(pr.html), quedan = r.pays.filter(p => !S.esAbono(p) && p.estadoPago !== 'Pagado');
      const capReal = mon.uni(S.saldoConCaja(r.loan, r.pays)), muestraCap = Object.keys(T).some(k => T[k].v === capReal);
      if (!muestraCap) malas.push(nombre + ': el capital que deja el servidor (' + capReal + ') no está en ' + JSON.stringify(T));
      if (S.estaCongelado(antes.loan)) {
        nC++;
        if (!T.Capital) malas.push(nombre + ': sin la tarjeta Capital');
        ['Quedaría un solo pago', 'Si sigues con tus cuotas', 'Así quedarían tus cuotas', 'Tu próxima cuota'].forEach(x => { if (txt.indexOf(x) !== -1) malas.push(nombre + ': dice «' + x + '»'); });
        const cierre = quedan.filter(p => S.cierreDeCuota(r.loan, p.cuotaN) && p.estadoPago === 'Pendiente')[0], falta = cierre ? S.pendCuota(cierre) : 0;
        if (falta > 0 ? !T['Tu cuota de cierre'] || T['Tu cuota de cierre'].v !== mon.uni(falta) : !!T['Tu cuota de cierre']) malas.push(nombre + ': la de cierre queda en ' + falta + ' y dice ' + JSON.stringify(T['Tu cuota de cierre']));
        if (!falta) nCierre0++;
        if (falta > 0 && T['Tu cuota de cierre'] && T['Tu cuota de cierre'].s.indexOf('10 días de interés antes de congelar') === -1) malas.push(nombre + ': no dice los días de la de cierre: ' + T['Tu cuota de cierre'].s);
        if (txt.indexOf('tu capital se sigue debiendo') === -1) malas.push(nombre + ': no dice que el capital se sigue debiendo');
      } else {
        nU++;
        const falta = quedan.reduce((a, p) => a + S.pendCuota(p), 0), c = T['Quedaría un solo pago'];
        if (!c || c.v !== mon.uni(falta)) { malas.push(nombre + ': queda un pago de ' + falta + ' y dice ' + JSON.stringify(c)); continue; }
        const g = new RegExp('capital ' + MONTO + ' \\+ ganancia pactada ' + MONTO).exec(c.s);
        // Lo abonado a un pago vencido cubre primero su ganancia (art. 1653): puede no quedar ninguna.
        const gan = mon.uni(falta) - capReal;
        if (!!g !== gan > 0 || (g && (aU(g[1]) !== capReal || aU(g[1]) + aU(g[2]) !== c.v))) malas.push(nombre + ': ganancia por cobrar ' + gan + ' y dice: ' + c.s);
        if (g) nG++;
        const venc = quedan[0].estadoPago === 'En Mora';
        if (c.s.indexOf(venc ? 'venció el 10 dic' : 'vence el 20 ene 2027') === -1) malas.push(nombre + ': sin su fecha: ' + c.s);
        if (/cuotas? vencida|una cuota antes|Seguirían vencidos/.test(txt)) malas.push(nombre + ': habla de cuotas donde hay un solo pago: ' + txt.slice(0, 700));
      }
    }
    R.check('B0 ANTI-VACIO: congelados (uno con la de cierre ya pagada) y de una sola cuota, con y sin ganancia', nC === 5 && nU === 6 && nG >= 3 && nCierre0 >= 1, { nC, nU, nG, nCierre0 });
    R.check('B1 la propuesta dice lo que el servidor deja: la cuota de cierre y el capital (congelado) o el único pago, con su ganancia', malas.length === 0, malas.join('\n'));
    // ANTI-TRIVIAL: en un prestamo de cuotas que corre, todo sigue igual.
    const n = await alDia(), pn = tarjetas(proponer(n, 500000).html), tn = sinTags(proponer(n, 500000).html);
    R.check('B2 ANTI-TRIVIAL: un préstamo de cuotas sin congelar conserva «Tu próxima cuota», «Si sigues con tus cuotas» y su tabla',
      !!pn.Capital && !!pn['Tu próxima cuota'] && !!pn['Si sigues con tus cuotas'] && tn.indexOf('Así quedarían tus cuotas') !== -1 && tn.indexOf('no tienes cuotas vencidas') !== -1, pn);
  }

  await new Promise(ok => srv.close(() => ok()));
  process.exit(R.finalizar());
})().catch(e => { console.error(e && e.stack || e); process.exit(2); });
