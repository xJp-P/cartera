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
//   C. Interes diario: "N dias x $D/dia", mas lo que quedo de un corte anterior o menos lo condonado,
//      suma la cifra que el papel imprime al lado.
//   D. Constancia de condonacion: una cuota que ya traia un abono queda "Saldada" (no "en parte") y, si
//      ese abono pasa a capital, el capital baja como en los demas papeles (no "sin cambios").
//   E. Periodo segun la frecuencia: lo atrasado "por semana / quincena / mes" (o la ganancia pactada de un
//      pago unico), el plazo en cuotas de su frecuencia y la tasa de un prestamo de una sola cuota.
//   F. Recibo de cobro general: "Debes hoy = capital ... " parte del MISMO capital de "de eso, capital" y suma
//      la cifra; un pago unico, un congelado y la cuota que vence hoy se dicen como son.
//   G. Detalles: singular y plural sin "(s)" (papel y servidor), una vigencia que termina hoy dice
//      "solo por hoy" y la factura de una cuota vencida no amenaza con intereses de mora (la app no los cobra).
//   H. Estado de liquidacion: la cuenta que dice debajo de cada renglon del desglose da la cifra de al lado, y
//      cada variante lleva la redaccion aprobada por el PO: una frase, nunca pedazos pegados con « · ».
//   I. La ventana de Liquidar deuda dice lo MISMO que ese papel, la casilla del interes por adelantado va con las
//      mismas palabras en sus cuatro ventanas, y el Paz y salvo lo cuenta en pasado y de "tu" (aprobado por el PO).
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
  const pesos = n => '\\$ ?' + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\\.');   // un importe en pesos, como expresion
  // Las tarjetas (`rbTarjeta`): rotulo, cifra y lo que explican. `d` son los datos, uno por vineta (o el unico que
  // hay); `s`, los mismos datos en una linea separados por " · ".
  function tarjetas(html) {
    const o = {}, re = /<div class="r-tar-l">([\s\S]*?)<\/div><div class="r-tar-v">([\s\S]*?)<\/div>(?:<div class="r-tar-s( r-vin)?">([\s\S]*?)<\/div>)?/g; let m;
    while ((m = re.exec(html)) !== null) {
      const d = m[3] ? [...(m[4] || '').matchAll(/<p><span>-<\/span>([\s\S]*?)<\/p>/g)].map(x => sinTags(x[1])) : [sinTags(m[4] || '')].filter(Boolean);
      o[sinTags(m[1])] = { v: aU(sinTags(m[2])), d, s: d.join(' · '), t: sinTags(m[2]) };
    }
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
    await doc('solo intereses, al día, paga su cuota', async () => { const i = await alDia(INTERESES); return pagar(i, 3, cuota(i, 3).cuotaTotal); });
    await doc('solo intereses, abono a capital', async () => cobrar(await alDia(INTERESES), 1000000));
    await doc('plazo terminado, falta parte de la última', async () => { const i = await crear({ fechaInicio: '2026-06-05' }); return cobrar(i, cuota(i, 1).cuotaTotal * 5 + 500000); });
    await doc('congelado, abono a la cuota de cierre', async () => { const i = await alDia();
      await pedir('POST', '/api/loans/' + i + '/congelar', { desde: '2026-12-15', perdonar: false, observaciones: '' }); return pagar(i, 3, 30000); });
    await doc('congelado, abono a capital', async () => { const i = await alDia();
      await pedir('POST', '/api/loans/' + i + '/congelar', { desde: '2026-12-15', perdonar: false, observaciones: '' }); return cobrar(i, 500000); });
    // Congelado con lo vencido en solo capital: el resto del capital vive fuera de las cuotas y no es un redondeo.
    await doc('en dólares, congelado, vencidas de solo capital', async () => { const i = await crear(USD);
      await pedir('POST', '/api/loans/' + i + '/condonar-intereses', { observaciones: '' });
      await pedir('POST', '/api/loans/' + i + '/congelar', { desde: '2026-12-15', perdonar: true, observaciones: '' }); return pagar(i, 1, 20); });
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
      const cap = capTxt ? aU(capTxt[1]) : NaN;   // va siempre (A5)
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
      if (!(Math.abs(suma - c.v) <= tol)) malas.push(d.nombre + ': la cuenta de la frase da ' + suma + ' y la cifra es ' + c.v + ': ' + frase);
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

    // A5 (2026-12-23, decision del PO) — «Capital pendiente» va siempre en el avance, con el capital que quedo en la
    // base, tambien si es la cifra de «Para cancelar todo hoy» o si el pago fue solo de intereses.
    const cif = d => (/<div class="rc-av-cif">([\s\S]*?)<\/div><\/div>/.exec(d.html) || [, ''])[1] + '</div>';
    const conAv = docs.filter(d => d.html.indexOf('Avance de tu préstamo') !== -1);
    const malasC = conAv.filter(d => { const m = /<span>Capital pendiente<\/span><b>([^<]*)<\/b>/.exec(cif(d)); return !m || aU(sinTags(m[1])) !== S.rbMoneda(d.loan).uni(S.saldoConCaja(d.loan, d.pays)); }).map(d => d.nombre + ': ' + sinTags(cif(d)));
    const bajo = d => cif(d).indexOf('Este pago bajó tu capital en') !== -1, solo = d => { const c = tarjetas(d.html)['Para cancelar todo hoy']; return !!c && /^solo tu capital/.test(c.s); };
    R.check('A5 todo recibo con avance dice el capital pendiente, y es el que quedó en la base', malasC.length === 0, malasC.join('\n'));
    R.check('A5 ANTI-VACIO: al día con capital que bajó, al día pagando solo intereses, con vencidas, congelado y en dólares',
      conAv.length === docs.length - 1 && conAv.some(d => bajo(d) && solo(d)) && conAv.some(d => !bajo(d) && solo(d)) && conAv.some(d => bajo(d) && !solo(d)) &&
      conAv.some(d => d.loan.congeladoDesde) && conAv.some(d => d.loan.moneda === 'USD'), conAv.map(d => d.nombre + ' ' + bajo(d) + ' ' + solo(d)));

    // A6 (2026-12-23) — «solo tu capital pendiente» es la MISMA cifra de «Capital pendiente», al centavo. Con una
    // vencida a la que ya solo le falta capital, sumarla convertida por su lado daba un centavo mas o menos.
    const malasX = [], VISTA6 = [3, 4, 5];   // montos donde la cuenta vieja da igual, y donde difiere
    let nX = 0, nViejo = 0;
    for (const v of VISTA6) {
      const i6 = await crear(Object.assign({}, USD, { montoOrigen: 1600 + 37 * v }));   // la 1 y la 2, vencidas
      await pagar(i6, 1, Math.ceil(cuota(i6, 1).cuotaTotal / 3681 * 100) / 100);          // la 1, entera (sin ella el capital cae en centavos exactos)
      const d = await pagar(i6, 2, Math.ceil(S.pendienteDeCuota(cuota(i6, 2)).interes / 3681 * 100) / 100 + 5), c = tarjetas(d.html)['Para cancelar todo hoy'], sig = tarjetas(d.html)['Si sigues con tus cuotas'], u = S.rbMoneda(d.loan).uni;
      const cap = aU((new RegExp('Capital pendiente ' + MONTO).exec(sinTags(d.html)) || [, ''])[1]), saldo = S.saldoConCaja(d.loan, d.pays);
      const mora = d.pays.filter(p => p.estadoPago === 'En Mora').reduce((a, p) => a + S.pendCuota(p), 0);
      if (!mora || !/^solo tu capital pendiente/.test(c.s)) continue;
      nX++; if (u(mora) + u(saldo - mora) !== u(saldo)) nViejo++;
      const intS = aU((new RegExp('intereses ' + MONTO).exec(sig.s) || [, ''])[1]), men = aU((new RegExp('pagarías ' + MONTO + ' menos').exec(c.s) || [, ''])[1]);
      if (c.v !== cap || cap !== u(saldo)) malasX.push('préstamo ' + v + ': cancelar ' + c.v + ', capital ' + cap + ', saldo ' + u(saldo));
      if (intS !== men) malasX.push('préstamo ' + v + ': intereses de seguir ' + intS + ' y «pagarías» ' + men);
    }
    R.check('A6 ANTI-VACIO: recibos en dólares con una vencida de solo capital, y algunos donde la suma vieja difería', nX === VISTA6.length && nViejo >= 1, { nX, nViejo });
    R.check('A6 «solo tu capital pendiente» es la cifra de «Capital pendiente», y lo que ahorra son los intereses de seguir pagando', malasX.length === 0, malasX.join('\n'));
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

  // ═══ C. INTERES DIARIO ════════════════════════════════════════════════════════
  {
    R.seccion('C — interés diario: los días, lo que quedó de antes y lo condonado suman la cifra de al lado');
    const DIARIO = { modalidad: 'Interes Diario', plazoMeses: 0, tasaMensual: 3, fechaInicio: '2026-11-10' };
    const corte = (id, fecha, interesPagado, abonoCapital, usd) => pedir('POST', '/api/loans/' + id + '/corte', { fecha, interesPagado, abonoCapital: abonoCapital || 0,
      observaciones: '', montoCOPRecibido: interesPagado + (abonoCapital || 0), montoUSDRecibido: usd || 0 });
    const casos = [];
    casos.push(['sin cortes', await crear(DIARIO)]);
    const arr = await crear(DIARIO); await corte(arr, '2026-12-05', 100000); casos.push(['quedó interés de un corte', arr]);
    const con = await crear(DIARIO); await pedir('POST', '/api/loans/' + con + '/condonar-intereses', { monto: 100000, observaciones: '' }); casos.push(['condonado', con]);
    const cg = await crear(DIARIO); await pedir('POST', '/api/loans/' + cg + '/congelar', { desde: '2026-11-26', perdonar: false, observaciones: '' }); casos.push(['congelado', cg]);
    const us = await crear(Object.assign({}, DIARIO, { moneda: 'USD', montoOrigen: 1600, trmAcordada: 3750 })); await corte(us, '2026-12-05', 120000, 0, 32);
    casos.push(['en dólares, quedó interés', us]);
    const mismoDia = await crear(DIARIO); await corte(mismoDia, HOY, 150000); casos.push(['corte hoy, quedó todo de antes', mismoDia]);
    // Lee "N días x $D/día[, sin M días congelados] [= $A, más|menos $B …]" y la cifra que va al lado.
    const RE_DEV = new RegExp('(\\d+) días? x ' + MONTO + '/día[^=$]*(?:= ' + MONTO + ', (más|menos) ' + MONTO + ' que (?:quedaron de antes|se condonaron))?');
    // El estado de liquidación lo dice en una frase: "N días a $D por día (sin contar M congelados) suman $A, más $B que venían de antes".
    const RE_LIQ = new RegExp('(\\d+) días?(?: de interés)? a ' + MONTO + ' por día(?:,? \\(?sin contar [^$)]*\\)?)?(?: suman? ' + MONTO + ', (más|menos) ' + MONTO + ' que (?:venían de antes|se condonaron))?');
    const malas = []; let nNeto = 0, nMas = 0, nMenos = 0, nCong = 0, nDocs = 0;
    for (const [nombre, id] of casos) {
      const e = estado(id), mon = S.rbMoneda(e.loan), dev = S.estadoDiario(e.loan, e.pays, HOY), x = S.explicaDevengo(e.loan, dev);
      const pendU = mon.uni(dev.interesPendiente);
      if (x.abierto + x.neto !== dev.interesPendiente) malas.push(nombre + ': la cuenta no cierra en el modelo ' + JSON.stringify(x));
      // Los dias x el interes de cada dia son el interes de los tramos abiertos (a un peso por dia del redondeo).
      if (Math.abs(x.dias * x.interesDia - x.abierto) > x.dias) malas.push(nombre + ': ' + x.dias + ' días x ' + x.interesDia + ' no es ' + x.abierto);
      if (x.neto) nNeto++;
      const docs = [
        ['estado de cuenta', emitir(() => S.generateEstadoCuentaDiario(e.loan, e.pays, { hasta: HOY })), /Interés devengado por cobrar([\s\S]*?)((?:USD ?)?\$ ?[\d.,]+)\s*Valor para liquidar/],
        ['estado de liquidación', emitir(() => S.generateEstadoLiquidacion(e.loan, e.pays, '', { hasta: HOY, incluyeProxMes: false })), /Interés acumulado([\s\S]*?)((?:USD ?)?\$ ?[\d.,]+)\s*Total a liquidar/],
      ];
      for (const [doc, html, re] of docs) {
        nDocs++;
        const t = sinTags(html), m = re.exec(t);
        if (!m) { if (dev.interesPendiente > 0) malas.push(nombre + ' / ' + doc + ': no encontré el interés acumulado: ' + t.slice(0, 900)); continue; }
        const sub = m[1], cifra = aU(m[2]), liq = doc === 'estado de liquidación', d = (liq ? RE_LIQ : RE_DEV).exec(sub);
        if (cifra !== pendU) malas.push(nombre + ' / ' + doc + ': imprime ' + cifra + ' y lo pendiente es ' + pendU);
        if (/día\(s\)|−\$ ?0\b/.test(t)) malas.push(nombre + ' / ' + doc + ': «día(s)» o «−$ 0»: ' + t.slice(0, 600));
        if (x.abierto <= 0) { if (sub.indexOf(x.neto > 0 ? (liq ? 'Es lo que quedó por pagar en el último corte' : 'quedaron por pagar en el último corte') : liq ? 'Todavía no hay días de interés' : 'sin días de interés') === -1) malas.push(nombre + ' / ' + doc + ': sin días y dice: ' + sub); continue; }
        if (!d) { malas.push(nombre + ' / ' + doc + ': no dice los días: ' + sub); continue; }
        if (+d[1] !== x.dias || aU(d[2]) !== mon.uni(x.interesDia)) malas.push(nombre + ' / ' + doc + ': ' + d[1] + ' días x ' + d[2] + ' y el motor dice ' + x.dias + ' x ' + x.interesDia);
        if (x.congelados > 0) { nCong++; if (sub.indexOf(liq ? 'sin contar ' + x.congelados + ' días congelados' : 'sin ' + x.congelados + ' días congelados') === -1) malas.push(nombre + ' / ' + doc + ': no descuenta los congelados: ' + sub); }
        if (!x.neto) { if (d[3]) malas.push(nombre + ' / ' + doc + ': suma algo que no hay: ' + sub); continue; }
        if (!d[3]) { malas.push(nombre + ' / ' + doc + ': no explica la diferencia: ' + sub); continue; }
        const A = aU(d[3]), B = aU(d[5]);
        if (A !== mon.uni(x.abierto) || (d[4] === 'más' ? A + B : A - B) !== cifra || (d[4] === 'más') !== (x.neto > 0)) malas.push(nombre + ' / ' + doc + ': ' + d[0] + ' no da ' + cifra);
        if (d[4] === 'más') nMas++; else nMenos++;
      }
      // La tabla del estado de cuenta cierra: devengado - cobrado - condonado = lo que sigue por cobrar.
      const tE = sinTags(docs[0][1]);
      const tDv = new RegExp('Total devengado [^$]*?' + MONTO).exec(tE), tCb = new RegExp('Total cobrado −?' + MONTO).exec(tE), tCd = new RegExp('Condonado por acuerdo −' + MONTO).exec(tE);
      if (!tDv || !tCb || aU(tDv[1]) - aU(tCb[1]) - (tCd ? aU(tCd[1]) : 0) !== pendU || !!tCd !== dev.interesCondonado > 0)
        malas.push(nombre + ' / estado de cuenta: la tabla no da lo que sigue por cobrar: ' + [tDv && tDv[0], tCb && tCb[0], tCd && tCd[0], pendU].join(' | '));
      // La factura: dias, interes de esos dias y lo que quedo / se condono, y el total a pagar.
      const tF = sinTags(emitir(() => S.generateFacturaCobroDiario(e.loan, e.pays, '', { hasta: HOY })));
      const tot = new RegExp('Total a pagar ' + MONTO).exec(tF), esos = new RegExp('Interés de esos días ' + MONTO).exec(tF);
      const otro = new RegExp('(Quedó por pagar en el último corte|Condonado por acuerdo) −?' + MONTO).exec(tF);
      if (!tot || aU(tot[1]) !== pendU) malas.push(nombre + ' / factura: total ' + (tot && tot[1]) + ' y lo pendiente es ' + pendU);
      else if (x.neto) {
        const suma = (esos ? aU(esos[1]) : 0) + (otro ? (otro[1][0] === 'Q' ? 1 : -1) * aU(otro[2]) : NaN);
        if (suma !== pendU || !!esos !== x.abierto > 0) malas.push(nombre + ' / factura: el desglose no da el total: ' + tF.slice(0, 900));
      } else if (esos || otro) malas.push(nombre + ' / factura: desglose de más: ' + tF.slice(0, 600));
      if (/día\(s\)/.test(tF)) malas.push(nombre + ' / factura: «día(s)»');
    }
    R.check('C0 ANTI-VACIO: hay interés que quedó de antes (en pesos y en dólares), condonado, congelado y un corte de hoy', nNeto >= 4 && nMas >= 4 && nMenos >= 2 && nCong >= 2 && nDocs === 12,
      { nNeto, nMas, nMenos, nCong, nDocs });
    R.check('C1 estado de cuenta, estado de liquidación y factura: la cuenta que dicen da la cifra que imprimen', malas.length === 0, malas.join('\n'));

    // El recibo de un corte que cobra PARTE de lo acumulado lo dice, con lo acumulado de antes del corte.
    const rc = await crear(DIARIO); await corte(rc, '2026-12-05', 100000);
    const antes = estado(rc), devA = S.estadoDiario(antes.loan, antes.pays, HOY);
    const r1 = await corte(rc, HOY, 60000), e1 = estado(rc), c1 = e1.pays.find(p => p.id === r1.corte.id);
    const tR = sinTags(emitir(() => S.generateReciboCorte(e1.loan, e1.pays, c1, {})));
    const mR = new RegExp('Intereses parte de los ' + MONTO + ' acumulados: 12 días x ' + MONTO + '/día desde el 5 de diciembre = ' + MONTO + ', más ' + MONTO + ' que quedaron de antes ' + MONTO).exec(tR);
    R.check('C2 recibo de un corte que cobra parte: «parte de los $X acumulados» con la cuenta de esos $X y lo cobrado al lado',
      !!mR && aU(mR[1]) === devA.interesPendiente && aU(mR[3]) + aU(mR[4]) === aU(mR[1]) && aU(mR[5]) === 60000, tR.slice(0, 900));
    const r2 = await corte(rc, HOY, 62000), e2 = estado(rc), c2 = e2.pays.find(p => p.id === r2.corte.id);
    const tR2 = sinTags(emitir(() => S.generateReciboCorte(e2.loan, e2.pays, c2, {})));
    const r3 = await corte(mismoDia, HOY, 30000), e3 = estado(mismoDia), c3 = e3.pays.find(p => p.id === r3.corte.id);
    const tR3 = sinTags(emitir(() => S.generateReciboCorte(e3.loan, e3.pays, c3, {})));
    R.check('C3 y el corte del mismo día que cobra lo que quedó: «quedaron por pagar en el último corte» (o «parte de los $X que…»), sin «0 días»',
      new RegExp('Intereses quedaron por pagar en el último corte ' + MONTO).test(tR2) && !/0 días|día\(s\)/.test(tR2) &&
      new RegExp('Intereses parte de los ' + pesos(72000) + ' que quedaron por pagar en el último corte ' + pesos(30000)).test(tR3) && !/0 días/.test(tR3), tR2.slice(0, 600) + '\n' + tR3.slice(0, 600));
  }

  // ═══ D. CONSTANCIA DE CONDONACION ═════════════════════════════════════════════
  {
    R.seccion('D — constancia de condonación: cuotas con un abono previo');
    const constancia = async (id, cuerpo) => {
      const pre = estado(id), r = await pedir('POST', '/api/loans/' + id + '/condonar-intereses', Object.assign({ observaciones: '' }, cuerpo)), e = estado(id);
      return { pre, e, r, t: sinTags(S.htmlConstanciaCondonacion(e.loan, e.pays, { fecha: HOY, condonado: r.condonado, cuotas: r.cuotas, observaciones: '', pre: pre }, {}).html) };
    };
    const abonar = (id, n, monto) => pedir('POST', '/api/payments/' + cuota(id, n).id + '/partial', { monto, fecha: HOY, observaciones: '' });
    // Capital + intereses: la cuota 1 traia $300.000 abonados (sus intereses); al condonarlos, pasan a capital.
    const ci = await crear(MORA); await abonar(ci, 1, 300000);
    const a = await constancia(ci, { monto: 555895 });
    const capA = S.saldoConCaja(a.pre.loan, a.pre.pays), capD = S.saldoConCaja(a.e.loan, a.e.pays);
    const capT = new RegExp('Capital ' + MONTO + ' - antes ' + MONTO + ' - lo que ya habías abonado pasa a capital').exec(a.t);
    const tG = sinTags(emitir(() => S.generateReciboGeneral([a.e.loan], a.e.pays, '', { hasta: HOY })));
    const capG = new RegExp('de eso, capital ' + MONTO).exec(tG);
    R.check('D0 ANTI-VACIO: el abono pasa a capital (el capital mostrado baja $300.000)', capA - capD === 300000, { capA, capD });
    R.check('D1 C+I: «Capital» con lo que dejan los demás papeles y su «antes», el aviso y el pie no dicen que no cambia',
      !!capT && aU(capT[1]) === capD && aU(capT[2]) === capA && !!capG && aU(capG[1]) === capD &&
      a.t.indexOf('El capital no cambia') === -1 && a.t.indexOf('no cambia el capital') === -1 && a.t.indexOf('ahora cuenta como capital') !== -1 &&
      /1 5 de septiembre \$ ?300\.000 \$ ?300\.000 \$ ?582\.105 Queda el capital ya habías abonado \$ ?300\.000/.test(a.t), a.t.slice(0, 1600));
    // Solo intereses: la cuota 1 traia $100.000; el perdon cubre los otros $200.000 y la deja saldada.
    const si = await crear(Object.assign({}, MORA, INTERESES)); await abonar(si, 1, 100000);
    const b = await constancia(si, { monto: 700000 });
    R.check('D2 solo intereses: la cuota que el perdón saldó con un abono previo dice «Saldada · ya habías abonado», y el capital «sin cambios»',
      b.e.pays.find(p => p.cuotaN === 1).estadoPago === 'Pagado' &&
      /1 5 de septiembre \$ ?300\.000 \$ ?200\.000 — Saldada ya habías abonado \$ ?100\.000/.test(b.t) &&
      /3 5 de noviembre \$ ?300\.000 \$ ?200\.000 \$ ?100\.000 En parte/.test(b.t) &&
      new RegExp('Capital ' + pesos(6000000) + ' sin cambios').test(b.t) && b.t.indexOf('no cambia el capital') !== -1 &&
      b.t.indexOf('todo el interés de 1 cuota y parte del de 2 cuotas') !== -1, b.t.slice(0, 1600));
    // ANTI-TRIVIAL: sin abonos, todo como antes («Condonada», sin «ya habías abonado»).
    const c0 = await constancia(await crear(Object.assign({}, MORA, INTERESES)), {});
    R.check('D3 ANTI-TRIVIAL: sin abonos, «Condonada», sin «ya habías abonado» y el capital «sin cambios»',
      (c0.t.match(/Condonada/g) || []).length === 4 && c0.t.indexOf('ya habías abonado') === -1 && c0.t.indexOf('Saldada') === -1 && /Capital \$ ?6\.000\.000 sin cambios/.test(c0.t), c0.t.slice(0, 900));
  }

  // ═══ E. PERIODO SEGUN LA FRECUENCIA ═══════════════════════════════════════════
  {
    R.seccion('E — cada valor con su periodo: semana, quincena, mes o ganancia pactada');
    const docs = (id, n) => {
      const e = estado(id), L = S.computeLiquidacion(e.loan, e.pays, { hasta: HOY });
      const q = e.pays.filter(p => !S.esAbono(p) && p.estadoPago !== 'Pagado').sort((a, b) => a.cuotaN - b.cuotaN)[0];
      FE.captura.pdfs.length = 0;
      return { e, L,
        liq: sinTags(emitir(() => S.generateEstadoLiquidacion(e.loan, e.pays, '', { hasta: HOY, incluyeProxMes: false }))),
        crono: sinTags(emitir(() => S.generateCronogramaPDF(e.loan, e.pays, false, {}))),
        fact: q ? sinTags(emitir(() => S.generateFacturaCobro(q, e.loan, e.pays, '', {}))) : '' };
    };
    const casos = [
      ['quincenal', { frecuencia: 'Quincenal', plazoMeses: 8, fechaInicio: '2026-10-01', diaPago: 1 }, 'quincena', 'quincenales', '8 quincenas'],
      ['semanal', { frecuencia: 'Semanal', plazoMeses: 10, fechaInicio: '2026-11-05', diaPago: 5 }, 'semana', 'semanales', '10 semanas'],
      ['mensual', MORA, 'mes', 'mensuales', '6 meses'],
    ];
    let nMora = 0;
    for (const [nom, o, per, adj, plazoF] of casos) {
      const d = docs(await crear(o));
      if (d.L.moraCount > 0) nMora++;
      R.check('E1 ' + nom + ': lo atrasado, cuota por cuota en el estado de liquidación y «/' + per + '» en el cronograma, el plazo en cuotas ' + adj + ' y la factura «' + plazoF + '»',
        d.L.moraCount > 1 &&
        new RegExp(d.L.moraCount + ' cuotas vencidas, ' + (d.L.moraUniforme ? 'cada una con ' : 'con un promedio de ') + pesos(d.L.moraValorMes) + ' de interés' + (d.L.moraUniforme ? '' : ' cada una')).test(d.liq) &&
        !/ por (mes|quincena|semana)\b/.test(d.liq) &&
        new RegExp('\\(' + d.L.moraCount + ' cuotas a ' + pesos(d.L.moraValorMes) + '/' + per + (d.L.moraUniforme ? '' : ' prom\\.') + '\\)').test(d.crono) &&
        new RegExp('Plazo ' + d.e.loan.plazoMeses + ' cuotas ' + adj).test(d.liq) && d.fact.indexOf('Plazo ' + plazoF) !== -1 &&
        (per === 'mes' || (!/ por mes|\/mes/.test(d.liq + d.crono) && d.fact.indexOf(' meses') === -1)),
        { liq: d.liq.slice(d.liq.indexOf('Condiciones'), d.liq.indexOf('Condiciones') + 500), crono: (d.crono.match(/Capital [^]{0,160}/) || [''])[0], fact: (d.fact.match(/Plazo [^]{0,30}/) || [''])[0] });
    }
    R.check('E0 ANTI-VACIO: los tres casos traen cuotas vencidas', nMora === 3, nMora);
    // Pago unico vencido: lo atrasado es su ganancia pactada; la tasa, la ganancia como % del capital.
    const pu = docs(await crear({ modalidad: 'Pago Unico', tasaMensual: 0, montoOrigen: 2000000, gananciaFija: 300000, fechaInicio: '2026-09-20', fechaDevolucion: '2026-11-20', plazoMeses: 1 }));
    R.check('E2 pago único vencido: «Es la ganancia pactada del pago único, que ya venció», tasa = ganancia pactada, plazo «Pago único» (estado de liquidación, cronograma y factura)',
      pu.L.moraCount === 1 && /Es la ganancia pactada del pago único, que ya venció \$ ?300\.000/.test(pu.liq) && /Tasa 15% · ganancia pactada de \$ ?300\.000/.test(pu.liq) &&
      /Plazo Pago único/.test(pu.liq) && /\(la ganancia pactada\)/.test(pu.crono) && /Tasa 15% \(ganancia pactada\)/.test(pu.fact) &&
      !/mensual|por mes|\/mes|cuota vencida/.test(pu.liq + pu.crono + pu.fact), { liq: pu.liq.slice(pu.liq.indexOf('Condiciones'), pu.liq.indexOf('Condiciones') + 600), crono: (pu.crono.match(/Capital [^]{0,120}/) || [''])[0] });
    // Prestamo sin interes: sin tasa mensual, «Pago único» en el cronograma y en el estado de liquidacion.
    const pr = docs(await crear({ modalidad: 'Prestamo', tasaMensual: 0, montoOrigen: 2000000, fechaInicio: '2026-11-20', fechaDevolucion: '2027-01-20', plazoMeses: 1 }));
    R.check('E3 préstamo sin interés: «Tasa Sin interés», plazo y frecuencia «Pago único», y ningún «0% mensual»',
      /Tasa Sin interés/.test(pr.liq) && /Plazo Pago único/.test(pr.liq) && /Frecuencia Pago único/.test(pr.crono) &&
      !/0% mensual|Mensual/.test(pr.liq + pr.crono + pr.fact), { liq: pr.liq.slice(pr.liq.indexOf('Condiciones'), pr.liq.indexOf('Condiciones') + 300), crono: (pr.crono.match(/Frecuencia \S+ \S+/) || [''])[0] });
  }

  // ═══ F. RECIBO DE COBRO GENERAL ═══════════════════════════════════════════════
  {
    R.seccion('F — recibo general: de qué está hecho «Debes hoy» y lo que dice de cada préstamo');
    const general = (id, mes) => { const e = estado(id); const h = emitir(() => S.generateReciboGeneral([e.loan], e.pays, '', { hasta: HOY, interesMes: !!mes }));
      return { e, h, t: sinTags(h), T: tarjetas(h) }; };
    // La nota "Debes hoy = capital X + ... − los Z que ya adelantaste ..." en sus terminos, con su signo.
    const cuenta = t => {
      const m = /Debes hoy = (.*?) · (?:válido|calculado)/.exec(t); if (!m) return null;
      const terms = [], re = /(^|[+−]) ?([^+−$]*?)((?:USD )?\$ ?[\d.,]*\d)/g; let x;
      while ((x = re.exec(m[1])) !== null) terms.push({ signo: x[1] === '−' ? -1 : 1, nombre: x[2].trim(), v: aU(x[3]) });
      return { texto: m[1], terms, suma: terms.reduce((s, q) => s + q.signo * q.v, 0) };
    };
    const capBarra = t => { const m = /de eso, capital ((?:USD )?\$ ?[\d.,]*\d)/.exec(t); return m ? aU(m[1]) : null; };
    const malas = [];
    const revisar = (nombre, g) => {
      const c = cuenta(g.t), debes = g.T['Debes hoy'];
      if (!c || !debes) return malas.push(nombre + ': sin nota o sin tarjeta');
      if (c.suma !== debes.v) malas.push(nombre + ': la cuenta suma ' + c.suma + ' y «Debes hoy» es ' + debes.v + ' (' + c.texto + ')');
      if (c.terms[0].nombre !== 'capital' || c.terms[0].v !== capBarra(g.t)) malas.push(nombre + ': el capital de la nota no es el de la barra (' + c.texto + ' / ' + capBarra(g.t) + ')');
      if (/lo ya abonado/.test(g.t)) malas.push(nombre + ': dice «lo ya abonado»');
    };
    // 1) Vencidas y un abono que adelanto los intereses de la cuota 3 (que no ha vencido).
    const a1 = await crear({ fechaInicio: '2026-10-05' }); await pagar(a1, 3, 300000); const g1 = general(a1); revisar('vencidas + adelanto', g1);
    const int3 = cuota(a1, 3).interesPeriodo;
    // 2) Un abono a una cuota vencida cuyo interes se condono: todo es capital.
    const a2 = await crear(MORA); await pagar(a2, 1, 300000); await pedir('POST', '/api/loans/' + a2 + '/condonar-intereses', { monto: 555895, observaciones: '' });
    const g2 = general(a2); revisar('abono a vencida + condonación', g2);
    // 3) En dolares, con el interes de la cuota 3 adelantado, con y sin la casilla.
    const a3 = await alDia(USD); await pagar(a3, 3, 30); revisar('dólares', general(a3)); const g3b = general(a3, true); revisar('dólares, con la casilla', g3b);
    // 4) Al dia, con la casilla y la cuota 3 ya adelantada: los dos terminos a la vista.
    const a4 = await alDia(); await pagar(a4, 3, int3); const g4 = general(a4, true); revisar('casilla + adelanto', g4);
    R.check('F1 «Debes hoy = capital …» suma la cifra, parte del capital de «de eso, capital» y no dice «lo ya abonado» (5 recibos)', malas.length === 0, malas);
    R.check('F2 lo adelantado se nombra con su cuota, y con la casilla van los dos términos',
      new RegExp('− los ' + pesos(int3) + ' que ya adelantaste de la cuota 3').test(g1.t) && /intereses vencidos/.test(g1.t) &&
      new RegExp('por adelantado ' + pesos(int3) + ' − los ' + pesos(int3) + ' que ya adelantaste de la cuota 3').test(g4.t) &&
      !/adelantaste/.test(g2.t), { g1: (cuenta(g1.t) || {}).texto, g2: (cuenta(g2.t) || {}).texto, g4: (cuenta(g4.t) || {}).texto });
    // 5) Pago unico al dia con un abono que cubrio la ganancia, y vencido; prestamo sin interes.
    const pu = await crear({ modalidad: 'Pago Unico', tasaMensual: 0, montoOrigen: 2000000, gananciaFija: 300000, fechaInicio: '2026-11-20', fechaDevolucion: '2027-01-20', plazoMeses: 1 });
    await pagar(pu, 1, 500000); const gpu = general(pu); revisar('pago único', gpu);
    const puv = await crear({ modalidad: 'Pago Unico', tasaMensual: 0, montoOrigen: 2000000, gananciaFija: 300000, fechaInicio: '2026-09-20', fechaDevolucion: '2026-11-20', plazoMeses: 1 });
    await pagar(puv, 1, 100000); const gpuv = general(puv); revisar('pago único vencido', gpuv);
    const pr = await crear({ modalidad: 'Prestamo', tasaMensual: 0, montoOrigen: 800000, fechaInicio: '2026-11-20', fechaDevolucion: '2027-01-20', plazoMeses: 1 });
    await pagar(pr, 1, 200000); const gpr = general(pr); revisar('préstamo sin interés', gpr);
    const todos1 = gpu.t + gpuv.t + gpr.t;
    R.check('F3 un préstamo de una sola cuota no habla de cuotas ni de «intereses que traen tus cuotas»',
      /Estás al día · tu pago único/.test(gpu.t) && /Te falta por pagar/.test(gpu.t) && /la ganancia pactada ya está pagada/.test(gpu.t) &&
      /que ya adelantaste de la ganancia pactada/.test(gpu.t) && /te ahorrarías \$ ?300\.000 de la ganancia pactada/.test(gpu.t) && /Así va tu préstamo/.test(gpu.t) &&
      /tu pago único venció el 20 de noviembre/.test(gpuv.t) && /Pago único 20 de noviembre/.test(gpuv.t) && /ganancia pactada vencida \$ ?200\.000/.test(gpuv.t) &&
      /se aplica primero a la ganancia pactada y después al capital/.test(gpuv.t) && /para terminar tu préstamo, sin intereses/.test(gpr.t) &&
      !/cuota 1 de 1|1 de 1|cuotas que te quedan|intereses que traen tus cuotas|baja los intereses|pagadas|por venir|Si sigues con tus cuotas/.test(todos1),
      { pu: gpu.t.slice(0, 900), puv: gpuv.t.slice(0, 900), pr: gpr.t.slice(0, 700) });
    // 6) Congelado al dia (solo queda la cuota de cierre) y congelado con vencidas.
    const cg = await alDia(); await pedir('POST', '/api/loans/' + cg + '/congelar', { desde: '2026-12-10', perdonar: false, observaciones: '' });
    const gcg = general(cg); revisar('congelado al día', gcg);
    const cgv = await crear(MORA); await pedir('POST', '/api/loans/' + cgv + '/congelar', { desde: '2026-12-10', perdonar: false, observaciones: '' });
    const gcgv = general(cgv); revisar('congelado con vencidas', gcgv);
    R.check('F4 congelado: la cuota de cierre se nombra, «lo vencido» solo si lo hay y sin «baja los intereses que vienen»',
      /\(cuota de cierre\)/.test(gcg.t) && /Tu cuota de cierre: /.test(gcg.t) && /Tu capital \(\$ ?[\d.]+\) se sigue debiendo/.test(gcg.t) &&
      !/Lo vencido y el capital|baja los intereses|cuota 3 de 3/.test(gcg.t) && /Lo vencido y el capital \(\$ ?[\d.]+\) se siguen debiendo/.test(gcgv.t),
      { cg: gcg.t.slice(0, 1200), cgv: (gcgv.t.match(/congelado desde[^]{0,160}/) || [''])[0] });
    // 7) Cuotas vencidas y otra que vence HOY; sin vencidas, la que vence hoy es "tu próxima cuota".
    const vh = await crear(VENCE_HOY), gvh = general(vh), falta3 = S.pendCuota(cuota(vh, 3));
    const vh0 = await alDia(VENCE_HOY), gvh0 = general(vh0);
    // Con un abono a la cuota que vence hoy: su interes entra neto de lo abonado.
    const vh2 = await crear(VENCE_HOY); await pagar(vh2, 3, 100000); const gvh2 = general(vh2); revisar('cuota de hoy con abono', gvh2);
    const int3h = cuota(vh2, 3).interesPeriodo;
    R.check('F5 con vencidas, la cuota que vence hoy se avisa con lo que falta; al día, sigue siendo la próxima',
      new RegExp('Hoy vence además la cuota 3: ' + pesos(falta3) + ' \\.').test(gvh.t) && gvh0.t.indexOf('Hoy vence además') === -1 &&
      /Tu próxima cuota: \$ ?[\d.]+ , vence hoy/.test(gvh0.t) && new RegExp('que vence hoy, ' + pesos(int3h - 100000) + ' ·').test(gvh2.t) &&
      malas.length === 0, { vh2: (cuenta(gvh2.t) || {}).texto, malas, vh: (gvh.t.match(/Hoy vence[^]{0,80}/) || ['(nada)'])[0], vh0: (gvh0.t.match(/Tu próxima[^]{0,60}/) || [''])[0] });
    // 8) En dolares y SOLO capital (2026-12-23): sin un interes que absorba el redondeo, la nota decia un capital un
    // centavo distinto del de la barra. Con cuotas por vencer, "Debes hoy" es ese capital, lo que cobra Liquidar deuda;
    // si ya vencio todo, manda la suma de las filas vencidas, y el recibo de pago del mismo dia dice lo mismo.
    const malas8 = [], VISTA8 = [1, 2, 4, 5];   // un centavo de mas y uno de menos en cada escenario
    let nPorVencer = 0, nTodoV = 0, viejoA = 0, viejoB = 0, viejoC = 0;
    for (const v of VISTA8) {
      const pagada = async (id, n) => pagar(id, n, Math.ceil(cuota(id, n).cuotaTotal / 3681 * 100) / 100);
      const ia = await crear(Object.assign({}, USD, { montoOrigen: 1600 + 37 * v })); await pagada(ia, 1);
      await pagar(ia, 2, Math.ceil(S.pendienteDeCuota(cuota(ia, 2)).interes / 3681 * 100) / 100 + 5);
      const ib = await crear(Object.assign({}, USD, { montoOrigen: 1600 + 37 * v, plazoMeses: 4, fechaInicio: '2026-06-05' })); await pagada(ib, 1);
      // Con intereses vencidos: los de la nota y los de "Total vencido · de eso, intereses" son los mismos.
      const gi = general(ib), ti = cuenta(gi.t).terms.filter(q => q.nombre === 'intereses vencidos')[0], tabla = aU((new RegExp('de eso, intereses ' + MONTO).exec(gi.t) || [, ''])[1]);
      const intCOP = gi.e.pays.filter(p => p.estadoPago === 'En Mora').reduce((a, p) => a + S.pendienteDeCuota(p).interes, 0);
      if (!ti || ti.v !== tabla) malas8.push('intereses vencidos ' + v + ': nota ' + (ti && ti.v) + ', tabla ' + tabla);
      if (ti && ti.v !== S.rbMoneda(gi.e.loan).uni(intCOP)) viejoC++;
      await pedir('POST', '/api/loans/' + ib + '/condonar-intereses', { observaciones: '' });
      const recibo = await pagar(ib, 2, 20);
      for (const id of [ia, ib]) {
        const g = general(id), c = cuenta(g.t), debes = g.T['Debes hoy'].v, u = S.rbMoneda(g.e.loan).uni, cap = capBarra(g.t), et = 'préstamo ' + v + (id === ia ? ' con cuotas por vencer' : ' con todo vencido');
        const venc = g.e.pays.filter(p => p.estadoPago === 'En Mora'), saldo = S.saldoConCaja(g.e.loan, g.e.pays), sumaV = venc.reduce((a, p) => a + u(S.pendCuota(p)), 0), copV = venc.reduce((a, p) => a + S.pendCuota(p), 0);
        if (c.terms.length !== 1 || c.terms[0].nombre !== 'capital') { malas8.push(et + ': no es solo capital: ' + c.texto); continue; }
        if (sumaV + u(saldo - copV) !== u(saldo)) { if (id === ia) viejoA++; else viejoB++; }
        const m = S.modeloReciboGeneral([g.e.loan], g.e.pays, { hasta: HOY }).mods[0];
        if (m.liqCapU + m.liqIntU + m.liqHoyU + m.liqMesU - m.liqParcU !== m.liqU) malas8.push(et + ': el detalle del modelo no suma «Debes hoy»');
        if (c.suma !== debes || cap !== debes) malas8.push(et + ': nota ' + c.suma + ', «Debes hoy» ' + debes + ', barra ' + cap);
        if (id === ia) { nPorVencer++; if (debes !== u(S.computeLiquidacion(g.e.loan, g.e.pays, { hasta: HOY }).total)) malas8.push(et + ': no es lo que cobra Liquidar deuda'); }
        else { nTodoV++; if (debes !== sumaV || g.T['Vencido'].v !== debes) malas8.push(et + ': vencido ' + g.T['Vencido'].v + ' y «Debes hoy» ' + debes); }
      }
      const T = tarjetas(recibo.html), r = sinTags(recibo.html), capR = aU((new RegExp('Capital pendiente ' + MONTO).exec(r) || [, ''])[1]), sigue = T['Si sigues con tus cuotas'], totV = aU((new RegExp('Total vencido ' + MONTO).exec(r) || [, ''])[1]);
      if (capR !== sigue.v || capR !== totV || !/^solo capital/.test(sigue.s)) malas8.push('recibo de pago ' + v + ': capital ' + capR + ', seguir ' + sigue.v + ' (' + sigue.s + '), vencido ' + totV);
    }
    R.check('F6 ANTI-VACIO: solo capital con cuotas por vencer y con todo vencido, y en los dos algún caso donde antes difería', nPorVencer === VISTA8.length && nTodoV === VISTA8.length && viejoA >= 1 && viejoB >= 1 && viejoC >= 1, { nPorVencer, nTodoV, viejoA, viejoB, viejoC });
    R.check('F6 en dólares y solo capital: la nota, «Debes hoy» y «de eso, capital» son la misma cifra (y los intereses vencidos, los de la tabla); con todo vencido, también en el recibo de pago', malas8.length === 0, malas8.join('\n'));
    // 9) Lo condonado (2026-12-23): en dolares imprimia la centesima parte (USD $1.28 por USD $127.76). Un prestamo en dolares,
    // uno en pesos y un cliente con los dos, contra lo que el servidor respondio que condono.
    {
      const cd = await crear(Object.assign({}, USD, { montoOrigen: 1637, plazoMeses: 4, fechaInicio: '2026-06-05' })), cp = await crear(MORA);
      const intDe = id => estado(id).pays.filter(p => p.estadoPago === 'En Mora').reduce((a, p) => a + Math.round(p.interesPeriodo), 0);
      const vd = intDe(cd), vp = intDe(cp);
      await pedir('POST', '/api/loans/' + cd + '/condonar-intereses', { observaciones: '' }); await pedir('POST', '/api/loans/' + cp + '/condonar-intereses', { observaciones: '' });
      const nota = t => (/Se te condonaron ([^:]*?) de intereses: ya no están/.exec(t) || [, '(nada)'])[1].trim();
      const eD = estado(cd), eP = estado(cp), usdT = sinTags(S.fmtUSD(vd / 3681)), copT = sinTags(S.fmt(vp));
      const mixto = sinTags(emitir(() => S.generateReciboGeneral([eP.loan, eD.loan], eP.pays.concat(eD.pays), '', { hasta: HOY })));
      R.check('F7 «Se te condonaron …» dice lo condonado: en dólares, en pesos y en un cliente con las dos monedas',
        vd / 3681 > 100 && vp > 100000 && nota(general(cd).t) === usdT && nota(general(cp).t) === copT && nota(mixto) === copT + ' + ' + usdT,
        { dolares: [nota(general(cd).t), usdT], pesos: [nota(general(cp).t), copT], mixto: nota(mixto) });
    }
    R.check('F0 ANTI-VACIO: hubo adelantos, abonos a vencidas, dólares, pagos únicos y congelados (11 recibos revisados)',
      cuenta(g1.t).terms.length === 3 && cuenta(g4.t).terms.length === 3 && /USD/.test(cuenta(g3b.t).texto) && malas.length === 0);
  }

  // ═══ G. DETALLES DE REDACCION ═════════════════════════════════════════════════
  {
    R.seccion('G — detalles: sin «(s)» y la vigencia de hoy');
    // 1) Estado de liquidación con UNA cuota por vencer (congelado con mora: solo queda la de cierre) y con varias.
    const c1 = await crear(MORA); await pedir('POST', '/api/loans/' + c1 + '/congelar', { desde: '2026-12-10', perdonar: false, observaciones: '' });
    const e1 = estado(c1), liq1 = sinTags(emitir(() => S.generateEstadoLiquidacion(e1.loan, e1.pays, '', { hasta: HOY, incluyeProxMes: false })));
    const c2 = await alDia(), e2 = estado(c2), liq2 = sinTags(emitir(() => S.generateEstadoLiquidacion(e2.loan, e2.pays, '', { hasta: HOY, incluyeProxMes: false })));
    R.check('G1 el estado de liquidación dice «No se lista 1 cuota … queda cancelada» o «No se listan N cuotas … quedan canceladas»',
      /No se lista 1 cuota de vencimiento posterior al [^:]+: queda cancelada con esta liquidación/.test(liq1) &&
      /No se listan [2-9] cuotas de vencimiento posterior al [^:]+: quedan canceladas con esta liquidación/.test(liq2) && !/\(s\)/.test(liq1 + liq2),
      { liq1: (liq1.match(/No se list[^.]*\./) || [''])[0], liq2: (liq2.match(/No se list[^.]*\./) || [''])[0] });
    // 2) El mensaje del servidor cuando un cronograma nuevo dejaria sin lugar un pago parcial.
    const { abortarSiHuerfanos } = require('../backend/core/cobros.js');
    const msg = mapa => { try { abortarSiHuerfanos([], mapa); return ''; } catch (e) { return e.message; } };
    const uno = msg({ 3: { partialPaid: 100000 } });
    const dos = msg({ 3: { partialPaid: 100000 }, 4: { partialPaid: 50000 } });
    R.check('G2 el aviso del servidor por un pago parcial sin lugar va en singular o plural, sin «(s)»',
      /de un pago parcial ya recibido: cuota 3/.test(uno) && /no incluye esa cuota,/.test(uno) && /revierte ese pago parcial/.test(uno) &&
      /de pagos parciales ya recibidos: cuota 3 .*cuota 4/.test(dos) && /no incluye esas cuotas,/.test(dos) && /revierte esos pagos parciales/.test(dos) &&
      !/\(s\)/.test(uno + dos), { uno, dos });
    // 3) Un periodo irregular cuyos dias cobrados terminan hoy: «válido solo por hoy», no «hasta el [hoy]».
    const t1 = await crear({ fechaInicio: '2026-12-01', primerPago: '2027-02-15', primerPeriodo: 'proporcional', diaPago: 15 });
    const et = estado(t1), gT = sinTags(emitir(() => S.generateReciboGeneral([et.loan], et.pays, '', { hasta: HOY, interesMes: true })));
    const lT = sinTags(emitir(() => S.generateEstadoLiquidacion(et.loan, et.pays, '', { hasta: HOY, incluyeProxMes: true })));
    const cT = sinTags(emitir(() => S.generateCronogramaPDF(et.loan, et.pays, false, { incluyeProxMes: true })));
    // Recibo de pago de un credito cuya proxima cuota vence MANANA: lo de liquidar vale solo hoy.
    const m1 = await alDia({ fechaInicio: '2026-09-18', diaPago: 18 }), rc = await cobrar(m1, 100000), tR = sinTags(rc.html);
    const fHoy = S.fmtD(HOY);
    R.check('G3 una vigencia que termina hoy dice «solo por hoy» (recibo general, estado de liquidación, cronograma y recibo de pago)',
      /· válido solo por hoy\./.test(gT) && lT.indexOf('es válido solo por hoy, ' + fHoy + '.') !== -1 &&
      cT.indexOf('Válido solo por hoy, ' + fHoy + '.') !== -1 && /vale solo por hoy/.test(tR) && !/vale hasta el 17 dic/.test(tR) &&
      gT.indexOf('válido hasta el ' + S.rbCorta(HOY, '2026')) === -1 && lT.indexOf('válido hasta el ' + fHoy) === -1,
      { gT: (gT.match(/Debes hoy = [^\n]*?(?:válido|calculado)[^.]*\./) || [''])[0], lT: (lT.match(/Este valor[^.]*\./) || [''])[0],
        cT: (cT.match(/Válido[^.]*\./) || ['(nada)'])[0], tR: (tR.match(/Para cancelar todo hoy[^]{0,260}/) || ['(nada)'])[0] });
    // 4) La factura de una cuota vencida: la app no cobra interes de mora, asi que no lo anuncia (decision del PO).
    const fv = await crear(MORA), ef = estado(fv), cv1 = ef.pays.find(p => p.prestamoId === fv && p.cuotaN === 1);
    const tF = sinTags(emitir(() => S.generateFacturaCobro(cv1, ef.loan, ef.pays, '', {})));
    R.check('G4 la factura de una cuota vencida pide regularizarla sin anunciar «intereses de mora»',
      /el plazo de pago venció el [^.]+\. Regulariza esta cuota de inmediato\./.test(tF) && !/intereses de mora/i.test(tF),
      (tF.match(/Acción requerida:[^]{0,200}/) || ['(nada)'])[0]);
  }

  // ═══ H. ESTADO DE LIQUIDACION ═════════════════════════════════════════════════
  {
    R.seccion('H — estado de liquidación: el subtítulo de cada renglón explica su cifra');
    // Los renglones del desglose: rotulo, subtitulo y cifra impresa.
    const renglones = html => [...html.matchAll(/<div class="lq-d"><div><div class="t">([\s\S]*?)<\/div>(?:<div class="s">([\s\S]*?)<\/div>)?<\/div><div class="v"[^>]*>([\s\S]*?)<\/div>/g)]
      .map(m => ({ t: sinTags(m[1]), s: sinTags(m[2] || ''), v: sinTags(m[3]) }));
    // El papel de «Liquidar deuda»; con `monto` (o 'todo'), condonando en el mismo paso como lo hace la ventana.
    const liquidacion = (id, monto, o) => {
      const e = estado(id), op = Object.assign({ hasta: HOY, incluyeProxMes: false }, o || {}), L0 = S.computeLiquidacion(e.loan, e.pays, op);
      let loan = e.loan, pays = e.pays, L = L0, plan = null;
      if (monto) {
        plan = S.planCondonacion(e.pays.filter(p => p.estadoPago === 'En Mora' && !S.esAbono(p)), monto === 'todo' ? null : monto);
        loan = Object.assign({}, e.loan, { interesesCondonados: Math.round(+e.loan.interesesCondonados || 0) + plan.condonado });
        pays = S.aplicarCondonacion(e.pays, plan); L = S.computeLiquidacion(loan, pays, op);
        op.condonacion = { condonado: L0.total - L.total, sub: S.lqDetalleCondonacion(plan, S.fmt), L0, paysAntes: e.pays,
          por: plan.filas.reduce((a, f) => { if (f.condonar > 0) a[f.p.id] = f.condonar; return a; }, {}) };
      }
      const html = emitir(() => S.generateEstadoLiquidacion(loan, pays, '', op));
      return { e, L0, L, plan, html, t: sinTags(html), r: renglones(html) };
    };

    // 1) Condonar una cuota que ya traia un abono: el perdon la salda y su capital pasa a «devuelto», pero el
    //    desglose parte de lo que se debe HOY (Bug #111).
    const c1 = await crear(MORA); await pedir('POST', '/api/payments/' + cuota(c1, 1).id + '/partial', { monto: 900000, fecha: HOY, observaciones: '', montoUSD: 0 });
    const x1 = liquidacion(c1, 'todo');
    R.check('H1 ANTI-VACIO: el perdón salda la cuota 1 y con eso baja el capital del estado condonado', x1.L.capitalPendiente < x1.L0.capitalPendiente, [x1.L0.capitalPendiente, x1.L.capitalPendiente]);
    const malas = [];
    for (const [nom, x] of [['condonando todo', x1], ['sin condonar', liquidacion(c1)], ['condonando una parte', liquidacion(c1, 400000)]]) {
      const f = x.r.find(q => q.t === 'Capital pendiente'), n = (f.s.match(new RegExp(MONTO, 'g')) || []).map(aU), dev = n.length > 1 ? n[1] : 0;
      const tot = new RegExp('Capital amortizado a la fecha ' + MONTO).exec(x.t);
      if (n[0] - dev !== aU(f.v)) malas.push(nom + ': ' + f.s + ' no da ' + f.v);
      if (!tot || aU(tot[1]) !== dev) malas.push(nom + ': el respaldo suma ' + (tot && tot[1]) + ' de capital y el desglose dice ' + dev);
      if (x.r.reduce((s, q) => s + (/^−/.test(q.v) ? -1 : 1) * aU(q.v), 0) !== aU(new RegExp('Total a liquidar hoy .*? ' + MONTO).exec(x.t)[1])) malas.push(nom + ': los renglones no suman el total');
    }
    R.check('H1 lo prestado menos lo devuelto es el capital pendiente impreso, y es lo que suma el respaldo', malas.length === 0, malas);

    // 2) Las variantes, palabra por palabra (aprobadas por el PO el 2026-12-23).
    const N = s => String(s).replace(/\u00a0/g, ' '), MP = S.rbMoneda({ moneda: 'COP' }), $ = S.fmt;
    const at = (n, v, u, mod) => S.elqAtrasados({ modalidad: mod || 'Intereses' }, { moraCount: n, moraValorMes: v, moraUniforme: u }, $);
    const hoy = o => S.elqCuotaHoy(Object.assign({ venceHoy: true, desde: '2026-06-30', hasta: '2026-07-31' }, o || {}), '2026');
    const con = (por, max) => S.elqCondonados({ por, paysAntes: Object.keys(por).map(k => ({ id: k, cuotaN: +k.slice(1), interesPeriodo: 300000, fechaPago: '2026-01-' + String(+k.slice(1)).padStart(2, '0') })).reverse() }, false, $);
    const T3 = 300000, px = (o, L) => S.elqInteresProx(Object.assign({ tasaMensual: 10, prox: Object.assign({ desde: '2026-07-07', hasta: '2026-08-07', dias: 31, corridos: 24 }, o || {}) }, L || {}), '2026');
    const irr = (c, d) => px({}, { periodoIrregular: true, periodoDesde: '2026-06-30', periodoHasta: '2026-08-15', diasCobrados: c, diasPeriodo: d });
    const dv = o => S.elqDevengo(Object.assign({ dias: 14, congelados: 0, capital: 600000, interesDia: 600, abierto: 8400, neto: 0, pendiente: 8400 }, o), MP);
    const cola = ' y se cobra completo por adelantado, según lo acordado';
    const V = [
      [S.elqCapital(4000000, 2885494, $), 'De los $ 4.000.000 prestados ya se devolvieron $ 1.114.506'],
      [S.elqCapital(3000000, 3000000, $), 'Aún no se ha devuelto nada de los $ 3.000.000 prestados'],
      [S.elqCapital(3000000, 0, $), 'Ya se devolvieron los $ 3.000.000 prestados'],
      [at(1, 40000, true), '1 cuota vencida, con $ 40.000 de interés'],
      [at(5, T3, true), '5 cuotas vencidas, cada una con $ 300.000 de interés'],
      [at(2, 93550, false), '2 cuotas vencidas, con un promedio de $ 93.550 de interés cada una'],
      [at(1, T3, true, 'Pago Unico'), 'Es la ganancia pactada del pago único, que ya venció'],
      [con({ q4: T3 }), 'Se perdona todo el interés de la cuota #4'],
      [con({ q4: T3, q5: T3 }), 'Se perdona todo el interés de las cuotas #4 y #5'],
      [con({ q4: T3, q5: T3, q6: T3 }), 'Se perdona todo el interés de las cuotas #4 a #6'],
      [con({ q7: 14000 }), 'Se perdonan $ 14.000 del interés de la cuota #7'],
      [con({ q4: T3, q5: 225000 }), 'Se perdona todo el interés de la cuota #4 y $ 225.000 de la cuota #5'],
      [con({ q4: T3, q5: T3, q6: 30000 }), 'Se perdona todo el interés de las cuotas #4 y #5, y $ 30.000 de la cuota #6'],
      [con({ q4: T3, q5: T3, q6: T3, q7: 150000 }), 'Se perdona todo el interés de las cuotas #4 a #6 y $ 150.000 de la cuota #7'],
      [con({ q4: 180000, q5: T3, q6: T3, q7: T3, q8: 180000 }), 'Se perdona todo el interés de las cuotas #5 a #7, $ 180.000 de la cuota #4 y $ 180.000 de la cuota #8'],
      [con({ q23: 63000, q24: 10500 }), 'Se perdonan $ 63.000 del interés de la cuota #23 y $ 10.500 de la cuota #24'],
      [S.elqCondonados({ por: {} }, true, $), 'Se descuentan del interés acumulado'],
      [px(), 'Cubre del 7 jul al 7 ago (van 24 de 31 días)' + cola],
      [px({ corridos: 1 }), 'Cubre del 7 jul al 7 ago (va 1 de 31 días)' + cola],
      [px({ corridos: 0 }), 'Cubre del 7 jul al 7 ago (empieza hoy)' + cola],
      [px({ corridos: -7 }), 'Cubre del 7 jul al 7 ago (aún no empieza)' + cola],
      [px({ desde: '2026-12-14', hasta: '2027-01-14' }), 'Cubre del 14 dic al 14 ene 2027 (van 24 de 31 días)' + cola],
      [irr(31, 46), 'Cobra 31 de los 46 días del periodo, que va del 30 jun al 15 ago, según lo acordado'],
      [irr(46, 46), 'Cobra los 46 días del periodo, que va del 30 jun al 15 ago, por adelantado, según lo acordado'],
      [px({ cierre: true }, { cierreDias: 24 }), 'Son los 24 días que corrieron antes de congelar; vence el 7 ago y se cobra por adelantado, según lo acordado'],
      [px({ cierre: true }, { cierreDias: 1 }), 'Es el día que corrió antes de congelar; vence el 7 ago y se cobra por adelantado, según lo acordado'],
      [px({ cierre: true }, { cierreDias: 0 }), 'Vence el 7 ago y se cobra por adelantado, según lo acordado'],
      [S.elqInteresProx({ tasaMensual: 10, prox: null }, '2026'), 'Es un periodo de interés al 10% mensual sobre el capital, que se cobra por adelantado, según lo acordado'],
      [hoy(), 'Vence hoy y cubre el periodo completo, del 30 jun al 31 jul'],
      [hoy({ venceHoy: false }), 'Venció el 31 jul y cubre el periodo completo, del 30 jun al 31 jul'],
      [hoy({ cierre: true }), 'Vence hoy'], [hoy({ cierre: true, venceHoy: false }), 'Venció el 31 jul'],
      [hoy({ ganancia: true }), 'El pago único vence hoy'], [hoy({ ganancia: true, venceHoy: false }), 'El pago único venció el 31 jul'],
      [dv({}), '14 días de interés a $ 600 por día'], [dv({ dias: 1 }), '1 día de interés a $ 600 por día'],
      [dv({ congelados: 5 }), '14 días de interés a $ 600 por día, sin contar 5 días congelados'],
      [dv({ neto: 3000, pendiente: 11400 }), '14 días a $ 600 por día suman $ 8.400, más $ 3.000 que venían de antes'],
      [dv({ neto: -2000, pendiente: 6400 }), '14 días a $ 600 por día suman $ 8.400, menos $ 2.000 que se condonaron'],
      [dv({ neto: 3000, pendiente: 11400, congelados: 5 }), '14 días a $ 600 por día (sin contar 5 congelados) suman $ 8.400, más $ 3.000 que venían de antes'],
      [dv({ neto: -2000, pendiente: 6400, congelados: 1 }), '14 días a $ 600 por día (sin contar 1 congelado) suman $ 8.400, menos $ 2.000 que se condonaron'],
      [dv({ dias: 0, abierto: 0, pendiente: 0 }), 'Todavía no hay días de interés por cobrar'],
      [dv({ dias: 0, abierto: 0, pendiente: 0, congelados: 5 }), 'No hay días de interés por cobrar: hubo 5 días congelados'],
      [dv({ dias: 0, abierto: 0, neto: 3000, pendiente: 3000 }), 'Es lo que quedó por pagar en el último corte'],
      [dv({ dias: 0, abierto: 0, pendiente: 0, capital: 0 }), 'El capital ya se devolvió, así que no corre interés'],
    ];
    const distintas = V.filter(([d, q]) => N(d) !== q).map(([d, q]) => ({ dice: N(d), aprobado: q }));
    R.check('H2 las ' + V.length + ' variantes de los subtítulos dicen lo aprobado, palabra por palabra', distintas.length === 0, distintas);

    // 3) Los documentos de verdad, contra el servidor: cada renglon lleva su frase y ninguno pega pedazos con « · ».
    const enMemoria = (id, l) => { const e = estado(id); return renglones(emitir(() => S.generateEstadoLiquidacion(Object.assign({}, e.loan, l), e.pays, '', { hasta: HOY, incluyeProxMes: false }))); };
    const cHoy = await crear(VENCE_HOY), cInt = await crear(Object.assign({}, INTERESES, { fechaInicio: '2026-07-07', diaPago: 7 })), cAl = await alDia();
    const cIrr = await crear({ fechaInicio: '2026-12-01', primerPago: '2027-02-15', primerPeriodo: 'proporcional', diaPago: 15 });
    const cCon = await crear(MORA); await pedir('POST', '/api/loans/' + cCon + '/congelar', { desde: '2026-12-15', perdonar: false, observaciones: '' });
    const cPU = await crear({ modalidad: 'Pago Unico', tasaMensual: 0, montoOrigen: 2000000, gananciaFija: 300000, fechaInicio: '2026-10-17', fechaDevolucion: HOY, plazoMeses: 1 });
    const cDi = await crear({ modalidad: 'Interes Diario', tasaMensual: 3, plazoMeses: 0, fechaInicio: '2026-12-01' });
    const mes = { incluyeProxMes: true }, lista = [
      ['interés de la cuota que sigue', liquidacion(cAl, null, mes).r, /^Interés de la cuota \d+$/, /^Cubre del \d+ dic al \d+ ene 2027 \(van \d+ de 31 días\) y se cobra completo por adelantado, según lo acordado$/],
      ['cuota que vence hoy', liquidacion(cHoy, null, mes).r, /^Interés de la cuota 3$/, /^Vence hoy y cubre el periodo completo, del 17 nov al 17 dic$/],
      ['la que empieza hoy', liquidacion(cHoy, null, mes).r, /^Interés de la cuota 4$/, /\(empieza hoy\) y se cobra completo/],
      ['condonación con una en parte', liquidacion(cInt, 700000).r, /^Intereses condonados por acuerdo$/, /^Se perdona todo el interés de las cuotas #1 y #2, y \$ 100\.000 de la cuota #3$/],
      ['atrasados', liquidacion(cInt).r, /^Intereses atrasados$/, /^5 cuotas vencidas, cada una con \$ 300\.000 de interés$/],
      ['abono en vuelo', x1.r, /^Abonos parciales ya recibidos$/, /^Ya se pagaron, por eso se descuentan del total$/],
      ['periodo irregular', liquidacion(cIrr, null, Object.assign({ diasProxMes: 30 }, mes)).r, /^Interés de la cuota 1$/, /^Cobra 30 de los 76 días del periodo, que va del 1 dic al 15 feb 2027, según lo acordado$/],
      ['cuota de cierre', liquidacion(cCon, null, mes).r, /^Interés de la cuota de cierre$/, /^Son los 10 días que corrieron antes de congelar; vence el 5 ene 2027 y se cobra por adelantado, según lo acordado$/],
      ['ganancia de un pago único', liquidacion(cPU).r, /^Ganancia pactada$/, /^El pago único vence hoy$/],
      ['interés diario', liquidacion(cDi).r, /^Interés acumulado$/, /^16 días de interés a \$ 6\.000 por día$/],
      ['unificación', enMemoria(cAl, { cargaTrasladada: 90000, cargaCuotas: 3 }), /^Intereses de la unificación$/, /^Los traían los préstamos unificados y aún no se han cobrado$/],
      ['mora consolidada', enMemoria(cAl, { periodoIrregularN: 3, periodoIrregularDesde: '2026-12-05', periodoIrregularMora: 90000 }), /^Intereses atrasados consolidados$/, /^Vencieron antes del cambio de día de cobro y quedaron dentro de la cuota del /],
    ];
    const sin = lista.filter(([, r, t, s]) => !r.some(q => t.test(q.t) && s.test(q.s))).map(([n, r]) => ({ caso: n, renglones: r.map(q => q.t + ' → ' + q.s) }));
    R.check('H3 los documentos reales llevan esas frases (' + lista.length + ' casos contra el servidor)', sin.length === 0, sin);
    const pegados = lista.flatMap(([n, r]) => r.filter(q => !q.s || / · |—/.test(q.s) || !/^[A-ZÁÉÍÓÚ\d]/.test(q.s) || /\bdeudor\b/.test(q.s)).map(q => n + ': ' + q.t + ' → ' + q.s));
    R.check('H4 ningún renglón del desglose pega pedazos con « · », empieza en minúscula o le habla del «deudor»', pegados.length === 0, pegados);
  }

  // ═══ I. LA VENTANA DE LIQUIDAR DEUDA Y EL PAZ Y SALVO ════════════════════════
  {
    R.seccion('I — Liquidar deuda y Paz y salvo: cada renglón se explica con una frase');
    const N = s => String(s).replace(/\u00a0/g, ' '), MP = S.rbMoneda({ moneda: 'COP' }), $ = S.fmt, T3 = 300000, acuerdo = ', según lo acordado';
    const prox = (o, L) => Object.assign({ tasaMensual: 10, prox: Object.assign({ desde: '2026-07-07', hasta: '2026-08-07', dias: 31, corridos: 24 }, o || {}) }, L || {});
    const irr = (c, d) => prox({}, { periodoIrregular: true, periodoDesde: '2026-06-30', periodoHasta: '2026-08-15', diasCobrados: c, diasPeriodo: d });
    const cas = L => S.detalleInteresProx(L, '2026'), pz = (L, dias) => S.pzInteresProx(L, dias || 0, '2026');
    const at = (n, v, u, mod, cob) => S.pzAtrasados({ modalidad: mod || 'Intereses' }, { moraCount: n, moraValorMes: v, moraUniforme: u }, $, cob);
    const hoy = o => S.pzCuotaHoy(Object.assign({ venceHoy: true, desde: '2026-06-30', hasta: '2026-07-31' }, o || {}), '2026');
    const dv = (o, cn) => S.pzDevengo(Object.assign({ dias: 14, congelados: 0, capital: 600000, interesDia: 600, abierto: 8400, neto: 0, pendiente: 8400 }, o), MP, cn);
    const nota = (CN, diario) => { const q = S.pzCondonado(CN, diario, $); return q.b + '|' + q.t; }, c = (n, parte) => ({ n, parte: !!parte });
    const fin = ' No los pagaste ni los debes, por eso no están en el total recibido.';
    const rep = por => S.lqDetalleCondonacion({ filas: Object.keys(por).map(k => ({ p: { cuotaN: +k.slice(1) }, condonar: por[k], parcial: por[k] < T3 })) }, $);
    const V = [
      // La linea de la casilla (Liquidar deuda, Cobro, Cronograma y Recibo general).
      [cas(prox()), 'Cubre del 7 jul al 7 ago (van 24 de 31 días)'], [cas(prox({ corridos: 1 })), 'Cubre del 7 jul al 7 ago (va 1 de 31 días)'],
      [cas(prox({ corridos: 0 })), 'Cubre del 7 jul al 7 ago (empieza hoy)'], [cas(prox({ corridos: -7 })), 'Cubre del 7 jul al 7 ago (aún no empieza)'],
      [cas(irr(31, 46)), 'Cobra 31 de los 46 días del periodo, que va del 30 jun al 15 ago'], [cas(irr(46, 46)), 'Cobra los 46 días del periodo, que va del 30 jun al 15 ago'],
      [cas(prox({ cierre: true }, { cierreDias: 24 })), 'Son los 24 días que corrieron antes de congelar; vence el 7 ago'],
      [cas(prox({ cierre: true }, { cierreDias: 1 })), 'Es el día que corrió antes de congelar; vence el 7 ago'], [cas(prox({ cierre: true }, { cierreDias: 0 })), 'Vence el 7 ago'],
      // La misma cuota dentro de una frase (cronograma, Estado de liquidacion y recibo general): no cambio.
      [S.interesProxTxt(prox({ cuotaN: 8 }), '2026'), 'interés de la cuota 8 (del 7 jul al 7 ago)'], [S.interesProxTxt(prox({ cierre: true }, { cierreDias: 24 }), '2026'), 'interés de la cuota de cierre (24 días antes de congelar)'],
      [S.interesProxTxt(prox({ cierre: true }, { cierreDias: 1 }), '2026'), 'interés de la cuota de cierre (1 día antes de congelar)'], [S.interesProxTxt(prox({ cierre: true }, { cierreDias: 0 }), '2026'), 'interés de la cuota de cierre (vence el 7 ago)'],
      // El Paz y salvo.
      [S.pzCapital(4000000, 2885494, $), 'De los $ 4.000.000 prestados ya habías devuelto $ 1.114.506'],
      [S.pzCapital(3000000, 3000000, $), 'Devolviste completos los $ 3.000.000 prestados'], [S.pzCapital(3000000, 0, $), 'Ya habías devuelto los $ 3.000.000 prestados'],
      [at(1, 40000, true), '1 cuota vencida, con $ 40.000 de interés'], [at(5, T3, true), '5 cuotas vencidas, cada una con $ 300.000 de interés'],
      [at(2, 93550, false), '2 cuotas vencidas, con un promedio de $ 93.550 de interés cada una'],
      [at(1, T3, true, 'Pago Unico'), 'Es la ganancia pactada de tu pago único, que ya había vencido'],
      [at(9, T3, true, 0, [5, 6, 7, 8, 9, 10, 11, 12, 13].map(n => c(n))), 'Es el interés de las cuotas vencidas #5 a #13'], [at(1, T3, true, 0, [c(6)]), 'Es el interés de la cuota vencida #6'],
      [at(3, T3, true, 0, [c(7, 1), c(8), c(9)]), 'Es el interés de las cuotas vencidas #7 a #9; de la #7, solo lo que no se condonó'],
      [at(3, T3, true, 0, [c(4, 1), c(7, 1), c(9)]), 'Es el interés de las cuotas vencidas #4, #7 y #9; de las #4 y #7, solo lo que no se condonó'],
      [at(1, T3, true, 0, [c(7, 1)]), 'Es el interés de la cuota vencida #7 que no se condonó'],
      [hoy(), 'Vencía el día en que pagaste y cubre el periodo completo, del 30 jun al 31 jul'],
      [hoy({ venceHoy: false }), 'Había vencido el 31 jul y cubre el periodo completo, del 30 jun al 31 jul'], [hoy({ cierre: true }), 'Vencía el día en que pagaste'],
      [hoy({ ganancia: true }), 'Tu pago único vencía el día en que pagaste'], [hoy({ ganancia: true, venceHoy: false }), 'Tu pago único había vencido el 31 jul'],
      [dv({}), '14 días de interés a $ 600 por día'], [dv({ congelados: 5 }), '14 días de interés a $ 600 por día, sin contar 5 días congelados'],
      [dv({ neto: 3000, pendiente: 11400 }), '14 días a $ 600 por día suman $ 8.400, más $ 3.000 que venían de antes'],
      [dv({ neto: -2000, pendiente: 6400 }, true), '14 días a $ 600 por día suman $ 8.400, menos $ 2.000 que se condonaron'],
      [dv({ neto: 3000, pendiente: 11400 }, true), '14 días a $ 600 por día suman $ 8.400, más $ 3.000 que venían de antes, ya sin lo condonado'],
      [dv({ dias: 0, abierto: 0, neto: 3000, pendiente: 3000 }), 'Es lo que había quedado por pagar en el último corte'],
      [dv({ dias: 0, abierto: 0, neto: 3000, pendiente: 3000 }, true), 'Es lo que había quedado por pagar en el último corte, ya sin lo condonado'],
      [pz(prox()), 'Cubre del 7 jul al 7 ago y lo pagaste completo por adelantado' + acuerdo],
      [pz(irr(0, 46), 30), 'Cubre 30 de los 46 días del periodo, que va del 30 jun al 15 ago' + acuerdo],
      [pz(irr(0, 46), 46), 'Cubre los 46 días del periodo, del 30 jun al 15 ago, y lo pagaste por adelantado' + acuerdo],
      [pz(irr(0, 46)), 'Es interés del periodo que va del 30 jun al 15 ago y lo pagaste por adelantado' + acuerdo],
      [pz(prox({ cierre: true }, { cierreDias: 24 })), 'Son los 24 días que corrieron antes de congelar y los pagaste por adelantado' + acuerdo],
      [pz(prox({ cierre: true }, { cierreDias: 1 })), 'Es el día que corrió antes de congelar y lo pagaste por adelantado' + acuerdo],
      [pz(prox({ cierre: true }, { cierreDias: 0 })), 'Vencía el 7 ago y lo pagaste por adelantado' + acuerdo],
      [pz({ tasaMensual: 10, prox: null }), 'Es un periodo de interés al 10% mensual, que pagaste por adelantado' + acuerdo],
      // La nota de lo condonado.
      [rep({ q4: T3, q5: T3, q6: T3, q7: 150000 }), 'todo el interés de las cuotas #4 a #6 y $ 150.000 de la cuota #7'], [rep({ q4: T3, q5: T3, q6: 30000 }), 'todo el interés de las cuotas #4 y #5, y $ 30.000 de la cuota #6'],
      [rep({ q4: T3, q5: 225000 }), 'todo el interés de la cuota #4 y $ 225.000 de la cuota #5'], [rep({ q4: 180000, q5: T3, q6: T3, q7: 180000 }), 'todo el interés de las cuotas #5 y #6, $ 180.000 de la cuota #4 y $ 180.000 de la cuota #7'],
      [nota({ condonado: 1050000, sub: 'todo el interés de las cuotas #4 a #6 y $ 150.000 de la cuota #7' }), 'Por acuerdo se te condonaron $ 1.050.000 de intereses|: todo el interés de las cuotas #4 a #6 y $ 150.000 de la cuota #7.' + fin],
      [nota({ condonado: 150000, sub: '$ 150.000 de la cuota #4', soloDe: 4 }), 'Por acuerdo se te condonaron $ 150.000 del interés de la cuota #4.|' + fin],
      [nota({ condonado: 20000, sub: '' }, true), 'Por acuerdo se te condonaron $ 20.000 del interés acumulado.|' + fin],
    ];
    const distintas = V.filter(([d, q]) => N(d) !== q).map(([d, q]) => ({ dice: N(d), aprobado: q }));
    R.check('I1 las ' + V.length + ' variantes dicen lo aprobado, palabra por palabra', distintas.length === 0, distintas);

    // La ventana REAL, con la casilla (`mes`) y una condonacion (`monto`, como se escribe); su PDF; y, con lo que manda
    // al confirmar, el Paz y salvo como lo arma App (`_doAbono`).
    const abrir = (e, o) => {
      const vals = [!!o.mes, false, false, o.dias, !!o.monto, o.monto || ''], orig = X.useState; let i = 0, a, conf = null;
      X.useState = init => { const v = i < vals.length && vals[i] !== undefined ? vals[i] : (typeof init === 'function' ? init() : init); i++; return [v, () => {}]; };
      try { a = pintar({ type: X.LiquidarModal, props: { loan: e.loan, pays: e.pays, datosPago: '', onConfirm: (...z) => { conf = z; return Promise.resolve(); }, onClose: () => {} }, children: [] }); } finally { X.useState = orig; }
      const filas = nodos(a, 'div').filter(n => n.props.style && n.props.style.borderTop === '1px solid var(--bg3)' && n.props.style.display === 'flex')
        .map(n => ({ t: sinEsp(tx(n.kids[0].kids[0])), s: sinEsp(tx(n.kids[0].kids[1] || '')), v: sinEsp(tx(n.kids[1])) }));
      const [casilla, notaCas] = ['ci-periodo', 'ci-nota'].map(k => nodos(a, 'span').filter(n => n.props.className === k).map(n => sinEsp(tx(n)))[0] || '');
      const pulsa = re => nodos(a, 'button').filter(b => re.test(tx(b)))[0].props.onClick();
      const papel = [...emitir(() => pulsa(/Generar PDF/)).matchAll(/<div class="lq-d"><div><div class="t">([\s\S]*?)<\/div>(?:<div class="s">([\s\S]*?)<\/div>)?/g)].map(m => ({ t: sinTags(m[1]), s: sinTags(m[2] || '') }));
      pulsa(/Confirmar liquidación/);
      const [, monto, intExtra, ex] = conf, cn = ex.condonacion;
      const pre = { liq: cn ? S.computeLiquidacion(cn.loanD, cn.paysD, {}) : S.computeLiquidacion(e.loan, e.pays, {}) };
      const html = emitir(() => S.generateReciboAbono(Object.assign({}, e.loan, { estado: 'Finalizado' }), e.pays, { monto, fecha: HOY, liquidar: true, intExtra, diasProx: ex.diasProx, pre,
        condonacion: cn ? { condonado: cn.condonado, sub: cn.sub, soloDe: cn.soloDe, cobradas: cn.cobradas } : null }));
      const paz = [...html.matchAll(/<tr><td>([^<]*)(?:<span class="rc-sub">([\s\S]*?)<\/span>)?<\/td><td class="n">([\s\S]*?)<\/td>/g)].map(m => ({ t: sinTags(m[1]), s: sinTags(m[2] || ''), v: sinTags(m[3]) }));
      return { filas, casilla, notaCas, papel, paz, nota: sinTags((/<div class="r-tip">[\s\S]*?<span>([\s\S]*?)<\/span><\/div>/.exec(html) || [])[1] || ''),
        recibido: aU(new RegExp('Recibimos tu pago ' + MONTO).exec(sinTags(html))[1]) };
    };
    const enMemoria = (id, l) => { const e = estado(id); return { loan: Object.assign({}, e.loan, l), pays: e.pays }; };
    const cInt = await crear(Object.assign({}, INTERESES, { fechaInicio: '2026-07-07', diaPago: 7 })), cHoy = await crear(VENCE_HOY), cAl = await alDia();
    const cIrr = await crear({ fechaInicio: '2026-12-01', primerPago: '2027-02-15', primerPeriodo: 'proporcional', diaPago: 15 });
    const cCon = await crear(MORA); await pedir('POST', '/api/loans/' + cCon + '/congelar', { desde: '2026-12-15', perdonar: false, observaciones: '' });
    const cAb = await crear(MORA); await pedir('POST', '/api/payments/' + cuota(cAb, 1).id + '/partial', { monto: 200000, fecha: HOY, observaciones: '', montoUSD: 0 });
    const cPU = await crear({ modalidad: 'Pago Unico', tasaMensual: 0, montoOrigen: 2000000, gananciaFija: 300000, fechaInicio: '2026-10-17', fechaDevolucion: HOY, plazoMeses: 1 });
    const cPV = await crear({ modalidad: 'Pago Unico', tasaMensual: 0, montoOrigen: 2000000, gananciaFija: 300000, fechaInicio: '2026-10-01', fechaDevolucion: '2026-12-01', plazoMeses: 1 });
    const cDi = await crear({ modalidad: 'Interes Diario', tasaMensual: 3, plazoMeses: 0, fechaInicio: '2026-12-01' }), cU = await alDia(USD), cUm = await crear(Object.assign({}, USD, MORA));
    const F = (t, re) => x => x.filas.concat(x.paz).filter(q => q.t === t).some(q => re.test(q.s)), P = (t, re) => x => x.paz.some(q => q.t === t && re.test(q.s)), M = re => x => re.test(x.nota);
    const nPr = 'Interés de la cuota ' + (estado(cAl).pays.filter(p => p.estadoPago === 'Pagado').length + 1);
    const casos = [
      ['solo intereses, 5 vencidas', estado(cInt), {}, [F('Capital pendiente', /^Aún no se ha devuelto nada de los \$ 6\.000\.000 prestados$/), P('Aplicado a capital', /^Devolviste completos los \$ 6\.000\.000 prestados$/), P('Intereses atrasados cubiertos', /^5 cuotas vencidas, cada una con \$ 300\.000 de interés$/)]],
      ['condonando $ 700.000', estado(cInt), { monto: '700.000', mes: true }, [F('Intereses condonados', /^Se perdona todo el interés de las cuotas #1 y #2, y \$ 100\.000 de la cuota #3$/),
        P('Intereses atrasados cubiertos', /^Es el interés de las cuotas vencidas #3 a #5; de la #3, solo lo que no se condonó$/), M(/^Por acuerdo se te condonaron \$ 700\.000 de intereses ?: todo el interés de las cuotas #1 y #2, y \$ 100\.000 de la cuota #3\. No los pagaste/)]],
      ['condonando parte de una', estado(cInt), { monto: '100.000' }, [M(/^Por acuerdo se te condonaron \$ 100\.000 del interés de la cuota #1\. No los pagaste/)]],
      ['condonando una cuota entera', estado(cInt), { monto: '300.000' }, [M(/^Por acuerdo se te condonaron \$ 300\.000 de intereses ?: todo el interés de la cuota #1\. No los pagaste/)]],
      ['al día, con la casilla', estado(cAl), { mes: true }, [F('Capital pendiente', /^De los \$ 6\.000\.000 prestados ya se devolvieron \$ [\d.]+$/), P('Aplicado a capital', /^De los \$ 6\.000\.000 prestados ya habías devuelto \$ [\d.]+$/),
        F(nPr, /^Se cobra completo por adelantado, según lo acordado$/), P(nPr, /^Cubre del 5 dic al 5 ene 2027 y lo pagaste completo por adelantado, según lo acordado$/), x => x.casilla === 'Cubre del 5 dic al 5 ene 2027 (van 12 de 31 días)']],
      ['cuota que vence hoy', estado(cHoy), { mes: true }, [F('Interés de la cuota 3', /^Vence hoy y cubre el periodo completo, del 17 nov al 17 dic$/), P('Interés de la cuota 3', /^Vencía el día en que pagaste y cubre el periodo completo, del 17 nov al 17 dic$/)]],
      ['periodo irregular, 30 días', estado(cIrr), { mes: true, dias: 30 }, [F('Interés de la cuota 1', /^Cobra 30 de los 76 días del periodo, según lo acordado$/), P('Interés de la cuota 1', /^Cubre 30 de los 76 días del periodo, que va del 1 dic al 15 feb 2027, según lo acordado$/),
        x => x.casilla === 'Cobra 30 de los 76 días del periodo, que va del 1 dic al 15 feb 2027']],
      ['congelado, con la cuota de cierre', estado(cCon), { mes: true }, [F('Interés de la cuota de cierre', /^Se cobra por adelantado, según lo acordado$/), P('Interés de la cuota de cierre', /^Son los 10 días que corrieron antes de congelar y los pagaste por adelantado, según lo acordado$/),
        x => x.casilla === 'Son los 10 días que corrieron antes de congelar; vence el 5 ene 2027' && x.notaCas === 'Márcala solo si lo pactaste.']],
      ['abono en vuelo', estado(cAb), {}, [F('Abonos parciales', /^Ya se pagaron, por eso se descuentan del total$/), P('Abonos parciales ya recibidos', /^Ya los habías pagado, por eso se descontaron del total$/)]],
      ['pago único que vence hoy', estado(cPU), {}, [F('Ganancia pactada', /^El pago único vence hoy$/), P('Ganancia pactada', /^Tu pago único vencía el día en que pagaste$/)]],
      ['pago único vencido', estado(cPV), {}, [F('Intereses atrasados', /^Es la ganancia pactada del pago único, que ya venció$/), P('Intereses atrasados cubiertos', /^Es la ganancia pactada de tu pago único, que ya había vencido$/)]],
      ['interés diario', estado(cDi), {}, [F('Interés acumulado', /^16 días de interés a \$ 6\.000 por día$/), P('Interés acumulado cubierto', /^16 días de interés a \$ 6\.000 por día$/)]],
      ['interés diario, condonando', estado(cDi), { monto: '20.000' }, [F('Intereses condonados', /^Se descuentan del interés acumulado$/), P('Interés acumulado cubierto', /^16 días a \$ 6\.000 por día suman \$ 96\.000, menos \$ 20\.000 que se condonaron$/), M(/^Por acuerdo se te condonaron \$ 20\.000 del interés acumulado\. No los pagaste/)]],
      ['unificación', enMemoria(cAl, { cargaTrasladada: 90000, cargaCuotas: 3 }), {}, [F('Intereses de la unificación', /^Los traían los préstamos unificados y aún no se han cobrado$/), P('Intereses de la unificación', /^Los traían los préstamos unificados y aún no se habían cobrado$/)]],
      ['mora consolidada', enMemoria(cAl, { periodoIrregularN: 4, periodoIrregularDesde: '2026-12-05', periodoIrregularMora: 90000 }), {}, [F('Intereses atrasados consolidados', /^Vencieron antes del cambio de día de cobro y quedaron dentro de la cuota del /), P('Intereses atrasados consolidados', /^Vencieron antes del cambio de día de cobro y estaban dentro de la cuota del /)]],
      ['en dólares, al día', estado(cU), { mes: true }, [P('Aplicado a capital', /^De los USD \$1,600\.00 prestados ya habías devuelto USD \$[\d.,]+$/)]],
      ['en dólares, sin devolver nada', estado(cUm), {}, [P('Aplicado a capital', /^Devolviste completos los USD \$1,600\.00 prestados$/)]],
    ].map(([n, e, o, pide]) => ({ n, e, x: abrir(e, o), pide }));
    const faltan = casos.flatMap(({ n, x, pide }) => pide.map((f, i) => f(x) ? null : { caso: n, frase: i + 1, ventana: x.filas.map(q => q.t + ' → ' + q.s), paz: x.paz.map(q => q.t + ' → ' + q.s), casilla: x.casilla, nota: x.nota })).filter(Boolean);
    R.check('I2 la ventana, la casilla y el Paz y salvo reales llevan esas frases (' + casos.length + ' casos)', faltan.length === 0, faltan);
    // Lo que se ve es lo que se imprime: salvo el interes por adelantado (la casilla ya dice sus fechas), y en pesos.
    const otras = casos.filter(q => q.e.loan.moneda !== 'USD').flatMap(({ n, x }) => x.filas.length !== x.papel.length ? [n + ': ' + x.filas.length + ' renglones en la ventana y ' + x.papel.length + ' en el papel']
      : x.filas.filter((q, i) => q.s !== x.papel[i].s && !/por adelantado|^Cobra /.test(q.s)).map(q => n + ': ' + q.t + ' → ' + q.s));
    R.check('I3 la ventana dice las mismas frases que el Estado de liquidación que genera', otras.length === 0, otras);
    const pegados = casos.flatMap(({ n, x }) => x.filas.concat(x.paz, [{ t: 'casilla', s: x.casilla || 'X' }, { t: 'nota', s: x.nota || 'X' }])
      .filter(q => !q.s || / · |—/.test(q.s) || !/^[A-ZÁÉÍÓÚ\d]/.test(q.s) || /\bdeudor\b/.test(q.s)).map(q => n + ': ' + q.t + ' → ' + q.s));
    R.check('I4 ninguna pega pedazos con « · », empieza en minúscula o le habla del «deudor»', pegados.length === 0, pegados);
    const cuentas = casos.flatMap(({ n, x }) => { const f = x.paz[0], m = (f.s.match(new RegExp(MONTO, 'g')) || []).map(aU), malo = [];
      if (m[0] - (m[1] || 0) !== aU(f.v)) malo.push(n + ': ' + f.s + ' no da ' + f.v);
      if (x.paz.reduce((s, q) => s + (/^−/.test(q.v) ? -1 : 1) * aU(q.v), 0) !== x.recibido) malo.push(n + ': los renglones no suman lo recibido'); return malo; });
    R.check('I5 en el Paz y salvo, lo prestado menos lo devuelto da la cifra de al lado y los renglones suman lo recibido', cuentas.length === 0, cuentas);
  }

  await new Promise(ok => srv.close(() => ok()));
  process.exit(R.finalizar());
})().catch(e => { console.error(e && e.stack || e); process.exit(2); });
