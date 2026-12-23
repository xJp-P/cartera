// tests/liquidar.js — LIQUIDAR DEUDA contra el server REAL.
//
// Liquidar cierra el prestamo de un golpe: el deudor entrega el TOTAL que calcula
// `computeLiquidacion` (el mismo de la ventana, del Estado de Liquidacion y del Paz y Salvo) y el
// backend lo reparte entre la fila del abono y las cuotas que cierra. Esta suite fija que ese
// reparto no pierda ni invente dinero:
//
//   A. Una cuota vencida que ya traia un abono parcial: su registro de caja (el ledger `recibos`)
//      conserva el abono en su fecha y suma lo que se pago al liquidar. Antes la cuota quedaba
//      Pagada con el ledger viejo, y como el ledger manda sobre `montoCOPRecibido`, "Cobros del
//      mes", el Flujo de caja y la Ganancia perdian lo que entro ese dia.
//   B. Una cuota POR VENCER con un abono parcial (p.ej. el interes del mes pagado por adelantado):
//      la liquidacion la borraba con su ledger. Ahora se cierra por lo abonado (la pieza del
//      cierre forzoso y de la unificacion) y la fila del abono registra solo lo que entra ese dia.
//   C. Lo mismo en dolares (la caja de cada pago con su TRM) y en un Pago unico.
//   D. Un credito de interes diario: hasta ahora respondia 400. Liquidar es UN corte con todo lo
//      devengado y el capital vivo; no se cobra el mes siguiente por adelantado; el papel es el
//      Paz y salvo, con el interes acumulado en su desglose.
//   E. Condonar intereses en el mismo paso (2026-12-10): la ventana arma el reparto con
//      `planCondonacion` y manda el total que mostro (`esperado`); el servidor condona y liquida en
//      UNA operacion (un movimiento en el Historial, un Deshacer). Lo condonado no es caja, las cuotas
//      perdonadas enteras quedan «Condonada», y el Estado de liquidacion y el Paz y salvo lo nombran.
//      Si el total cambio en el camino: 409 con la BD intacta. Tambien en dolares y en interes diario.
//   F. La cuota que vence HOY (2026-12-17, Bugs #106 y #107): su interes entra solo en el total, sin marcarla
//      en mora, y por eso el total de hoy es el de manana (cuando la auto-mora ya la marco) y el mismo de
//      toda la vigencia que anuncia. La casilla cobra el interes EXACTO de la cuota que sigue. Y la caja
//      que el servidor registra es ese total.
//
// Las propiedades, en cada liquidacion:
//   P1 ningun evento de caja anterior desaparece ni cambia de fecha o monto;
//   P2 lo que entra el dia de la liquidacion es EXACTAMENTE el total de `computeLiquidacion`;
//   P3 el capital recuperado es el capital prestado (ni doble conteo ni capital fantasma);
//   P4 en pesos no aparece "efecto TRM": cada fila reparte su caja en interes + capital;
//   P5 el prestamo queda Finalizado, sin cuotas Pendientes ni En Mora;
//   P6 deshacer devuelve el prestamo byte a byte.
//
// Se ejecuta:
//   ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron tests/liquidar.js

// ── RELOJ: calendario CONGELADO en la fecha de referencia del fixture (31-jul-2026) ──────────
// Misma tecnica que e2e-api: se congela `new Date()` y NO `Date.now()` (ids unicos).
// La seccion D lo mueve al 20-ago: el credito abierto del fixture tiene su ultimo corte el 31-jul,
// y ese dia no hay interes acumulado que liquidar.
const RelojReal = Date;
let INSTANTE_FIJO = new RelojReal(2026, 6, 31, 12, 0, 0);
global.Date = class extends RelojReal {
  constructor(...args) { if (args.length === 0) super(INSTANTE_FIJO.getTime()); else super(...args); }
  static now() { return RelojReal.now(); }
};
let HOY = '2026-07-31';

const path = require('path');
const { Reporter }          = require('./lib/report');
const { copiaDeProduccion } = require('./lib/db');
const { REPO }              = require('./lib/paths');
const createApp             = require('../backend/server');
const Database              = require(path.join(REPO, 'node_modules', 'better-sqlite3'));

const R = new Reporter('liquidar');

// Prestamos del fixture (anonimizado).
const INT_MORA = '1773655076017';       // Solo intereses, COP, cuotas vencidas
const CI_MORA  = '1773656997026zqmp';   // Capital + intereses, COP
const USD_MORA = '1782151590658w66y';   // Capital + intereses, USD, cuotas vencidas
const PU_COP   = '1783874778375ziu4';   // Pago unico, COP, una cuota por vencer
const DIARIO   = 'fixture-diario-01';   // Interes diario, COP

function arrancar(dbPath) {
  return new Promise((ok, mal) => {
    let app;
    try { app = createApp(dbPath); } catch (e) { return mal(e); }
    const srv = app.listen(0, '127.0.0.1', () => ok({ srv, base: 'http://127.0.0.1:' + srv.address().port, db: dbPath }));
    srv.on('error', mal);
  });
}
const cerrar = S => new Promise(ok => S.srv.close(() => ok()));
async function pedir(S, metodo, ruta, cuerpo) {
  const o = { method: metodo, headers: {} };
  if (cuerpo !== undefined) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(cuerpo); }
  const r = await fetch(S.base + ruta, o);
  const t = await r.text();
  let j = null; try { j = JSON.parse(t); } catch (_) {}
  return { status: r.status, json: j, text: t };
}
const leer = (S, fn) => { const d = new Database(S.db, { readonly: true }); try { return fn(d); } finally { d.close(); } };
const agregado = (S, id) => leer(S, d => JSON.stringify({
  loan: d.prepare('SELECT * FROM loans WHERE id = ?').get(id),
  pays: d.prepare('SELECT * FROM payments WHERE prestamoId = ? ORDER BY cuotaN, id').all(id),
}));

(async function main() {
  const { cargarFrontend } = require('./lib/load-frontend');
  const FE = cargarFrontend({ silenciarConsola: true });
  const X = FE.sandbox;
  X.Date = Date;
  const esAbono = p => p.id.indexOf('-ab-') !== -1;
  const origDe = l => l.moneda === 'USD' ? Math.round(l.montoOrigen * l.trmAcordada) : Math.round(l.montoOrigen);

  async function estado(S, id) {
    const pays = (await pedir(S, 'GET', '/api/payments')).json.filter(p => p.prestamoId === id);
    const loan = (await pedir(S, 'GET', '/api/loans')).json.find(l => l.id === id);
    return { loan, pays };
  }
  // Los eventos de caja de un prestamo, como los ve la app (`cobrosDe`).
  const eventos = pays => pays.reduce((a, p) => a.concat(X.cobrosDe(p).map(e => e.fecha + '|' + Math.round(e.cop))), []);
  // Lo que `b` trae de mas sobre `a` (multiconjunto); `null` si a `b` le falta algo de `a`.
  function sobra(a, b) {
    const resto = b.slice();
    for (const x of a) { const i = resto.indexOf(x); if (i === -1) return null; resto.splice(i, 1); }
    return resto;
  }
  // Un abono parcial como lo registra la app.
  async function parcial(S, payId, monto, fecha, montoUSD) {
    const r = await pedir(S, 'POST', '/api/payments/' + payId + '/partial', { monto, fecha, montoUSD: montoUSD || 0, observaciones: 'parcial de prueba' });
    if (r.status !== 200) throw new Error('el parcial no entro: ' + r.text);
  }
  // Liquidar como lo hace la app: el total de la ventana, y `_doAbono` suma al interes del abono la
  // mora consolidada, la carga de una unificacion y el interes de la cuota que vence hoy (F0 lo vigila).
  async function liquidar(S, id, incluyeProxMes) {
    const antes = await estado(S, id);
    const L = X.computeLiquidacion(antes.loan, antes.pays, { incluyeProxMes: !!incluyeProxMes, hasta: HOY });
    const agrAntes = agregado(S, id);
    const extra = (L.intExtra || 0) + Math.round(L.moraConsolidada || 0) + Math.round(L.cargaPendiente || 0) + Math.round(L.interesHoy || 0);
    const r = await pedir(S, 'POST', '/api/loans/' + id + '/abono',
      { monto: L.capitalPendiente, fecha: HOY, observaciones: 'Liquidación total', liquidar: true, intExtra: extra, recalcMode: 'mantener' });
    const despues = await estado(S, id);
    return { antes, despues, L, r, agrAntes };
  }
  function propiedades(etq, S, id, x) {
    R.eq(etq + ' la liquidacion se acepta', x.r.status, 200);
    const evA = eventos(x.antes.pays), evD = eventos(x.despues.pays);
    const nuevos = sobra(evA, evD);
    R.check(etq + ' P1 ningun evento de caja anterior desaparece ni cambia', nuevos !== null,
      'antes: ' + JSON.stringify(evA) + '\ndespues: ' + JSON.stringify(evD));
    if (nuevos) {
      R.check(etq + ' P2 todo lo nuevo entra el dia de la liquidacion', nuevos.every(e => e.indexOf(HOY + '|') === 0), JSON.stringify(nuevos));
      R.eq(etq + ' P2 y suma exactamente el total de la ventana', nuevos.reduce((s, e) => s + +e.split('|')[1], 0), Math.round(x.L.total));
    }
    const capRec = x.despues.pays.filter(p => p.estadoPago === 'Pagado').reduce((s, p) => s + Math.round(p.abonoCapital), 0);
    R.eq(etq + ' P3 capital recuperado == capital prestado', capRec, origDe(x.despues.loan));
    if (x.despues.loan.moneda !== 'USD') {
      const ajuste = ps => ps.reduce((s, p) => s + X.imputarCobros(p).totales.ajuste, 0);
      R.eq(etq + ' P4 en pesos la liquidacion no crea efecto TRM', ajuste(x.despues.pays), ajuste(x.antes.pays));
    }
    R.eq(etq + ' P5 el prestamo queda Finalizado', x.despues.loan.estado, 'Finalizado');
    R.eq(etq + ' P5 sin cuotas Pendientes ni En Mora',
      x.despues.pays.filter(p => p.estadoPago === 'Pendiente' || p.estadoPago === 'En Mora').length, 0);
  }
  async function deshacer(etq, S, id, x) {
    const ult = (await pedir(S, 'GET', '/api/undo?scopeTipo=loan&scopeId=' + id)).json.find(e => e.estado === 'disponible');
    const r = await pedir(S, 'POST', '/api/undo/' + (ult && ult.id));
    R.eq(etq + ' P6 deshacer responde 200', r.status, 200);
    R.check(etq + ' P6 deshacer devuelve el prestamo byte a byte', agregado(S, id) === x.agrAntes);
  }
  async function conCopia(etq, fn) {
    const S = await arrancar(copiaDeProduccion('liquidar-' + etq));
    try { await pedir(S, 'GET', '/api/payments'); await fn(S); } finally { await cerrar(S); }
  }

  // ── A — cuota VENCIDA con un abono parcial ─────────────────────────────────
  R.seccion('A — cuota vencida con abono parcial: el ledger conserva el abono y suma lo de la liquidacion');
  for (const [etq, id, conMes] of [['A1 solo intereses', INT_MORA, false], ['A2 solo intereses + interes del mes', INT_MORA, true]]) {
    await conCopia(etq.split(' ')[0], async S => {
      const e0 = await estado(S, id);
      const vencida = e0.pays.filter(p => p.estadoPago === 'En Mora' && !esAbono(p)).sort((a, b) => a.cuotaN - b.cuotaN)[0];
      R.check(etq + ' ANTI-VACIO: hay una cuota vencida', !!vencida);
      await parcial(S, vencida.id, 50000, '2026-07-20');
      const x = await liquidar(S, id, conMes);
      R.check(etq + ' ANTI-VACIO: la ventana resta el abono parcial', x.L.partialPend === 50000, x.L.partialPend);
      propiedades(etq, S, id, x);
      const fila = x.despues.pays.find(p => p.id === vencida.id);
      R.eq(etq + ' la cuota queda Pagada', fila.estadoPago, 'Pagado');
      R.eq(etq + ' su caja: el abono del 20-jul y el resto el dia de la liquidacion',
        JSON.stringify(X.cobrosDe(fila).map(e => [e.fecha, Math.round(e.cop)])),
        JSON.stringify([['2026-07-20', 50000], [HOY, Math.round(vencida.cuotaTotal) - 50000]]));
      await deshacer(etq, S, id, x);
    });
  }

  // ── B — cuota POR VENCER con un abono parcial ──────────────────────────────
  R.seccion('B — cuota por vencer con abono parcial: se cierra por lo abonado, no se borra');
  for (const [etq, id, conMes, monto] of [
    ['B1 capital + intereses + interes del mes', CI_MORA, true, 30000],
    ['B2 capital + intereses sin el interes del mes', CI_MORA, false, 30000],
    ['B3 solo intereses + interes del mes', INT_MORA, true, 40000],
    ['B4 solo intereses sin el interes del mes', INT_MORA, false, 40000],
  ]) {
    await conCopia(etq.split(' ')[0], async S => {
      const e0 = await estado(S, id);
      const prox = e0.pays.filter(p => p.estadoPago === 'Pendiente' && !esAbono(p)).sort((a, b) => a.cuotaN - b.cuotaN)[0];
      R.check(etq + ' ANTI-VACIO: hay una cuota por vencer', !!prox);
      await parcial(S, prox.id, monto, '2026-07-25');
      const x = await liquidar(S, id, conMes);
      propiedades(etq, S, id, x);
      const fila = x.despues.pays.find(p => p.id === prox.id);
      R.check(etq + ' la cuota con el abono sigue existiendo, Pagada por lo abonado',
        !!fila && fila.estadoPago === 'Pagado' && Math.round(fila.cuotaTotal) === monto, fila && [fila.estadoPago, fila.cuotaTotal]);
      if (fila) {
        const imp = X.imputarCobros(fila).totales;
        // El abono cubre primero el interes que la liquidacion SI cobra (el del mes, si se marco);
        // lo demas es capital: el interes de un periodo que no se cobra no es interes.
        const intEsperado = conMes ? Math.min(monto, Math.round(prox.interesPeriodo), x.L.intExtra) : 0;
        R.eq(etq + ' su interes es el que la liquidacion cobra (el resto es capital)', imp.interes, intEsperado);
      }
      await deshacer(etq, S, id, x);
    });
  }

  // ── C — dolares y pago unico ────────────────────────────────────────────────
  R.seccion('C — en dolares y en un pago unico');
  await conCopia('C1', async S => {
    const etq = 'C1 dolares, cuota vencida con abono';
    const e0 = await estado(S, USD_MORA);
    const trm = e0.loan.trmAcordada;
    const vencida = e0.pays.filter(p => p.estadoPago === 'En Mora' && !esAbono(p)).sort((a, b) => a.cuotaN - b.cuotaN)[0];
    R.check(etq + ' ANTI-VACIO: hay una cuota vencida en dolares', !!vencida);
    // USD 100 a una TRM 200 pesos mas baja que la pactada: entran menos pesos que la deuda que extingue.
    await parcial(S, vencida.id, Math.round(100 * (trm - 200)), '2026-07-20', 100);
    const antes = await estado(S, USD_MORA);
    const filaA = antes.pays.find(p => p.id === vencida.id);
    const x = await liquidar(S, USD_MORA, false);
    propiedades(etq, S, USD_MORA, x);
    const fila = x.despues.pays.find(p => p.id === vencida.id);
    const ev = X.cobrosDe(fila);
    R.eq(etq + ' el abono conserva sus dolares', ev[0] && ev[0].usd, 100);
    R.eq(etq + ' la caja de la cuota = los pesos del abono + lo que faltaba de la deuda',
      Math.round(fila.montoCOPRecibido), Math.round(filaA.montoCOPRecibido) + Math.round(filaA.cuotaTotal - filaA.partialPaid));
    R.eq(etq + ' el efecto TRM del abono sigue siendo suyo',
      X.imputarCobros(fila).eventos[0].ajuste, Math.round(100 * (trm - 200)) - Math.round(100 * trm));
    await deshacer(etq, S, USD_MORA, x);
  });
  await conCopia('C2', async S => {
    const etq = 'C2 pago unico por vencer con abono';
    const e0 = await estado(S, PU_COP);
    const cuota = e0.pays.find(p => !esAbono(p));
    await parcial(S, cuota.id, 100000, '2026-07-25');
    const x = await liquidar(S, PU_COP, false);
    propiedades(etq, S, PU_COP, x);
    await deshacer(etq, S, PU_COP, x);
  });
  // Pago unico VENCIDO con abono: la limpieza de una sola cuota pasa su capital a la fila del abono y
  // le deja la ganancia pactada. El abono cubre primero la ganancia; lo que pasa de ella es capital
  // que ya entro (y sale de la fila del abono).
  for (const [etq, monto] of [['C3 pago unico vencido, abono menor que la ganancia', 20000], ['C4 pago unico vencido, abono mayor que la ganancia', 100000]]) {
    await conCopia(etq.split(' ')[0], async S => {
      const e0 = await estado(S, PU_COP);
      const cuota = e0.pays.find(p => !esAbono(p));
      const rM = await pedir(S, 'PUT', '/api/payments/' + cuota.id, { estadoPago: 'En Mora', observaciones: '' });
      R.eq(etq + ' ANTI-VACIO: la cuota queda vencida', rM.status, 200);
      await parcial(S, cuota.id, monto, '2026-07-25');
      const x = await liquidar(S, PU_COP, false);
      R.check(etq + ' ANTI-VACIO: la ventana cobra la ganancia de la cuota vencida', x.L.intMora > 0, x.L.intMora);
      propiedades(etq, S, PU_COP, x);
      const fila = x.despues.pays.find(p => p.id === cuota.id);
      R.eq(etq + ' la cuota reconoce como interes lo que el abono cubrio de la ganancia (y el resto al liquidar)',
        X.imputarCobros(fila).totales.interes, Math.round(cuota.interesPeriodo));
      await deshacer(etq, S, PU_COP, x);
    });
  }

  // ── D — interes diario ─────────────────────────────────────────────────────
  R.seccion('D — un credito de interes diario se liquida con un corte de cierre');
  INSTANTE_FIJO = new RelojReal(2026, 7, 20, 12, 0, 0); HOY = '2026-08-20';
  await conCopia('D1', async S => {
    const etq = 'D1 interes diario';
    const e0 = await estado(S, DIARIO);
    const L0 = X.computeLiquidacion(e0.loan, e0.pays, { hasta: HOY });
    R.check(etq + ' ANTI-VACIO: hay interes acumulado y capital vivo', L0.interesDevengado > 0 && L0.capitalPendiente > 0,
      [L0.interesDevengado, L0.capitalPendiente]);
    const conMes = X.computeLiquidacion(e0.loan, e0.pays, { hasta: HOY, incluyeProxMes: true });
    R.check(etq + ' no se cobra el mes siguiente por adelantado (aunque se pida)', conMes.intExtra === 0 && conMes.total === L0.total,
      [conMes.intExtra, conMes.total, L0.total]);
    // El capital que la ventana mostro tiene que ser el vivo: con otro, rechazo y BD intacta.
    const agr0 = agregado(S, DIARIO);
    const rViejo = await pedir(S, 'POST', '/api/loans/' + DIARIO + '/abono',
      { monto: L0.capitalPendiente - 1000, fecha: HOY, liquidar: true, intExtra: 0, observaciones: 'Liquidación total' });
    R.check(etq + ' un capital que no es el vivo se rechaza (4xx)', rViejo.status >= 400 && rViejo.status < 500, rViejo.text.slice(0, 160));
    R.check(etq + ' y el rechazo deja la BD intacta', agregado(S, DIARIO) === agr0);
    const rAb = await pedir(S, 'POST', '/api/loans/' + DIARIO + '/abono', { monto: 100000, fecha: HOY, observaciones: 'abono' });
    R.check(etq + ' un abono que no liquida se sigue rechazando: va por corte', rAb.status === 400 && /CORTE/.test(rAb.text), rAb.text.slice(0, 120));

    const x = await liquidar(S, DIARIO, true);
    propiedades(etq, S, DIARIO, x);
    const cortes = x.despues.pays.filter(p => p.id.indexOf('-ct-') !== -1);
    const ult = cortes.sort((a, b) => a.cuotaN - b.cuotaN)[cortes.length - 1];
    R.eq(etq + ' un solo corte nuevo, el de cierre', cortes.length, x.antes.pays.filter(p => p.id.indexOf('-ct-') !== -1).length + 1);
    R.eq(etq + ' el corte cobra todo el interes acumulado', Math.round(ult.interesPeriodo), Math.round(x.L.interesDevengado));
    R.eq(etq + ' y todo el capital vivo', Math.round(ult.abonoCapital), Math.round(x.L.capitalPendiente));
    const ed = X.estadoDiario(x.despues.loan, x.despues.pays, HOY);
    R.check(etq + ' el motor no deja nada pendiente', ed.capitalVivo === 0 && ed.interesPendiente === 0, [ed.capitalVivo, ed.interesPendiente]);
    const hist = (await pedir(S, 'GET', '/api/activity')).json[0];
    R.check(etq + ' el Historial dice que se liquido, cuanto entro y como se reparte',
      /^Liquidaste el préstamo de .+: entraron \$[\d.]+ \(capital \$[\d.]+ \+ intereses \$[\d.]+\) — SALDADO$/.test(hist.mensaje), hist.mensaje);

    // El Paz y salvo de la app, con el MISMO `pre.liq` que arma `_snapshotAbono`.
    FE.captura.pdfs.length = 0;
    X.generateReciboAbono(x.despues.loan, x.despues.pays, { monto: x.L.capitalPendiente, fecha: HOY, liquidar: true, intExtra: 0,
      observaciones: 'Liquidación total', pre: { liq: X.computeLiquidacion(x.antes.loan, x.antes.pays, { hasta: HOY }) } });
    const pdf = FE.captura.pdfs[0];
    const txt = pdf ? pdf.html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\u00a0/g, ' ').replace(/\s+/g, ' ') : '';
    R.check(etq + ' el Paz y salvo se emite', !!pdf && /PAZ Y SALVO/.test(txt));
    R.check(etq + ' titula con lo que entro', txt.indexOf('Recibimos tu pago ' + X.fmt(x.L.total).replace(/\u00a0/g, ' ')) !== -1, txt.slice(0, 400));
    R.check(etq + ' y su desglose nombra el interes acumulado cubierto',
      txt.indexOf('Interés acumulado cubierto') !== -1 && txt.indexOf(X.fmt(x.L.interesDevengado).replace(/\u00a0/g, ' ')) !== -1);
    await deshacer(etq, S, DIARIO, x);
  });

  // ── E — condonar en el mismo paso ─────────────────────────────────────────
  // El acuerdo "liquidame y te perdono parte de los intereses vencidos" (2026-12-10): la ventana arma el
  // reparto con `planCondonacion` (el de «Condonar intereses»), calcula el total sobre el estado ya
  // condonado y manda ese total como `esperado`. El servidor repite la cuenta, condona y liquida en
  // UNA operacion: un movimiento en el Historial, un Deshacer, y lo condonado nunca es caja.
  R.seccion('E — condonar intereses al liquidar: una operacion, lo condonado no es caja');
  const pesos = x => '$' + Math.round(x).toLocaleString('es-CO');
  const plano = html => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;| /g, ' ').replace(/&minus;/g, '−').replace(/&middot;/g, '·').replace(/\s+/g, ' ');
  const fmtP = x => X.fmt(x).replace(/ /g, ' ');
  // Lo que hace la ventana: el plan, el "despues" y el total; `cond` = {monto, cuotas} (sin campos = todo).
  function ventana(antes, cond) {
    const diario = antes.loan.modalidad === 'Interes Diario';
    let plan = null, condonado, paysD = antes.pays, cuotas = null;
    if (diario) {
      condonado = cond.monto != null ? cond.monto : Math.round(X.estadoDiario(antes.loan, antes.pays, HOY).interesPendiente);
    } else {
      const mora = antes.pays.filter(p => p.estadoPago === 'En Mora' && !esAbono(p));
      const eleg = cond.cuotas ? mora.filter(p => cond.cuotas.indexOf(p.id) !== -1) : mora;
      plan = X.planCondonacion(eleg, cond.monto != null ? cond.monto : null);
      condonado = plan.condonado;
      paysD = X.aplicarCondonacion(antes.pays, plan);
      cuotas = eleg.map(p => p.id);
    }
    const loanD = Object.assign({}, antes.loan, { interesesCondonados: Math.round(+antes.loan.interesesCondonados || 0) + condonado });
    const L0 = X.computeLiquidacion(antes.loan, antes.pays, { hasta: HOY });
    const L = X.computeLiquidacion(loanD, paysD, { hasta: HOY });
    return { plan, condonado, loanD, paysD, L0, L, condonar: diario ? { monto: condonado } : { monto: condonado, cuotas } };
  }
  async function liquidarCond(S, id, cond, esperadoForzado) {
    const antes = await estado(S, id);
    const v = ventana(antes, cond);
    const agrAntes = agregado(S, id);
    const nAct = (await pedir(S, 'GET', '/api/activity?todo=1')).json.length;
    const extra = (v.L.intExtra || 0) + Math.round(v.L.moraConsolidada || 0) + Math.round(v.L.cargaPendiente || 0) + Math.round(v.L.interesHoy || 0);
    const r = await pedir(S, 'POST', '/api/loans/' + id + '/abono', { monto: v.L.capitalPendiente, fecha: HOY,
      observaciones: 'Liquidación total', liquidar: true, intExtra: extra, recalcMode: 'mantener',
      condonar: v.condonar, esperado: esperadoForzado !== undefined ? esperadoForzado : v.L.total });
    const despues = await estado(S, id);
    const act = (await pedir(S, 'GET', '/api/activity?todo=1')).json;
    return Object.assign(v, { antes, despues, r, agrAntes, nuevas: act.length - nAct, hist: act[0] });
  }

  INSTANTE_FIJO = new RelojReal(2026, 6, 31, 12, 0, 0); HOY = '2026-07-31';
  await conCopia('E1', async S => {
    const etq = 'E1 solo intereses, $1.000.000 de cinco cuotas vencidas';
    const e0 = await estado(S, INT_MORA);
    const mora = e0.pays.filter(p => p.estadoPago === 'En Mora' && !esAbono(p)).sort((a, b) => a.cuotaN - b.cuotaN);
    R.check(etq + ' ANTI-VACIO: cinco cuotas vencidas de $300.000 de puro interes',
      mora.length === 5 && mora.every(p => Math.round(p.interesPeriodo) === 300000 && Math.round(p.abonoCapital) === 0), mora.map(p => [p.cuotaN, p.interesPeriodo]));

    // El Estado de liquidacion que se le manda ANTES, con la condonacion acordada.
    const v0 = ventana(e0, { monto: 1000000 });
    const por = {}; v0.plan.filas.forEach(f => { if (f.condonar > 0) por[f.p.id] = f.condonar; });
    const sub = X.lqDetalleCondonacion(v0.plan, X.fmt);
    FE.captura.pdfs.length = 0;
    X.generateEstadoLiquidacion(v0.loanD, v0.paysD, '', { hasta: HOY, condonacion: { condonado: 1000000, sub, L0: v0.L0, paysAntes: e0.pays, por } });
    X.generateEstadoLiquidacion(e0.loan, e0.pays, '', { hasta: HOY });
    const [lqCon, lqSin] = FE.captura.pdfs.map(p => plano(p.html));
    R.check(etq + ' Estado de liquidacion: los intereses atrasados completos y la linea que resta lo condonado',
      !!lqCon && lqCon.indexOf(fmtP(1500000)) !== -1 && /Intereses condonados por acuerdo .{0,200}− \$ 1\.000\.000/.test(lqCon), lqCon && lqCon.slice(0, 900));
    R.check(etq + ' Estado de liquidacion: el total a liquidar es el de la ventana, ya sin lo condonado',
      lqCon.indexOf(fmtP(v0.L.total)) !== -1 && lqCon.indexOf('Con esta liquidación se condonan ' + fmtP(1000000)) !== -1);
    R.check(etq + ' Estado de liquidacion: el respaldo dice cuanto se condona de cada cuota',
      (lqCon.match(/se condona \$ 300\.000/g) || []).length === 3 && (lqCon.match(/se condona \$ 100\.000/g) || []).length === 1);
    R.check(etq + ' ANTI-TRIVIAL: sin la condonacion el Estado no nombra nada de eso',
      !!lqSin && lqSin.indexOf('condonados por acuerdo') === -1 && lqSin.indexOf('se condona ') === -1 && lqSin.indexOf(fmtP(v0.L0.total)) !== -1);

    const x = await liquidarCond(S, INT_MORA, { monto: 1000000 });
    R.eq(etq + ' ANTI-VACIO: la ventana reparte 3 completas y $100.000 de la cuarta',
      x.plan.filas.map(f => f.condonar), [300000, 300000, 300000, 100000, 0]);
    R.eq(etq + ' el total de la ventana baja exactamente lo condonado', x.L.total, x.L0.total - 1000000);
    propiedades(etq, S, INT_MORA, x);
    R.eq(etq + ' el prestamo acumula lo condonado', Math.round(x.despues.loan.interesesCondonados) - Math.round(+x.antes.loan.interesesCondonados || 0), 1000000);
    const fila = p => x.despues.pays.find(q => q.id === p.id);
    R.check(etq + ' las tres cuotas perdonadas enteras: «Condonada», sin caja',
      mora.slice(0, 3).every(p => X.esCondonada(fila(p)) && X.condonadoDe(fila(p)) === 300000 && X.cobrosDe(fila(p)).length === 0),
      mora.slice(0, 3).map(p => [fila(p).estadoPago, fila(p).interesCondonado, X.cobrosDe(fila(p))]));
    const f4 = fila(mora[3]), f5 = fila(mora[4]);
    R.check(etq + ' la cuarta, condonada en parte: entran los $200.000 que quedaron, como interes',
      X.condonadoDe(f4) === 100000 && f4.estadoPago === 'Pagado' && !X.esCondonada(f4) &&
      JSON.stringify(X.cobrosDe(f4).map(e => [e.fecha, Math.round(e.cop)])) === JSON.stringify([[HOY, 200000]]) &&
      X.imputarCobros(f4).totales.interes === 200000, [f4.interesCondonado, f4.estadoPago, X.cobrosDe(f4)]);
    R.check(etq + ' la quinta, a la que no llego el monto, se cobra entera',
      X.condonadoDe(f5) === 0 && JSON.stringify(X.cobrosDe(f5).map(e => Math.round(e.cop))) === '[300000]');
    R.check(etq + ' las observaciones de la cuota dicen que se condono al liquidar',
      /Intereses condonados: \$100\.000 de \$300\.000 \(2026-07-31\) — al liquidar/.test(f4.observaciones || ''), f4.observaciones);

    R.eq(etq + ' UN solo movimiento en el Historial', x.nuevas, 1);
    const capital = x.L.total - 500000;
    R.check(etq + ' ANTI-VACIO: las cinco cuotas vencidas son seguidas', mora.every((p, i) => i === 0 || p.cuotaN === mora[i - 1].cuotaN + 1), mora.map(p => p.cuotaN));
    // 2026-12-23 (Bug #108): el Historial dice de que cuotas se cobro el interes y cuales se condonaron.
    R.eq(etq + ' el Historial: lo que entro, como se reparte, las cuotas cobradas y lo condonado (en las mismas palabras que la ventana)', x.hist.mensaje,
      'Liquidaste el préstamo de ' + x.antes.loan.nombre + ': entraron ' + pesos(x.L.total) + ' (capital ' + pesos(capital) +
      ' + intereses ' + pesos(500000) + ') — cobraste los intereses vencidos de las cuotas #' + mora[3].cuotaN + ' y #' + mora[4].cuotaN +
      ' — condonaste ' + pesos(1000000) + ' de intereses (' + X.lqDetalleCondonacion(x.plan, pesos) + ') — SALDADO');
    R.eq(etq + ' la frase de la ventana nombra las cuotas condonadas', X.lqDetalleCondonacion(x.plan, pesos),
      'todo el interés de las cuotas #' + mora[0].cuotaN + ' a #' + mora[2].cuotaN + ' y $100.000 de la cuota #' + mora[3].cuotaN);
    const cobE1 = X.moraCobradaTrasCondonar(x.paysD, x.plan, INT_MORA);
    R.eq(etq + ' las cuotas cobradas: la cuarta (lo que quedo) y la quinta', cobE1, [{ n: mora[3].cuotaN, parte: true }, { n: mora[4].cuotaN, parte: false }]);

    // El Paz y salvo de la app: `pre.liq` sobre el estado condonado y la condonacion aparte.
    FE.captura.pdfs.length = 0;
    const optsPaz = { monto: x.L.capitalPendiente, fecha: HOY, liquidar: true, intExtra: 0, observaciones: 'Liquidación total', pre: { liq: x.L } };
    X.generateReciboAbono(x.despues.loan, x.despues.pays, Object.assign({}, optsPaz, { condonacion: { condonado: 1000000, sub, cobradas: cobE1 } }));
    X.generateReciboAbono(x.despues.loan, x.despues.pays, optsPaz);
    const [paz, pazSin] = FE.captura.pdfs.map(p => plano(p.html));
    R.check(etq + ' Paz y salvo: titula con lo que entro', !!paz && /PAZ Y SALVO/.test(paz) && paz.indexOf('Recibimos tu pago ' + fmtP(x.L.total)) !== -1, paz && paz.slice(0, 500));
    R.check(etq + ' Paz y salvo: nombra lo condonado fuera del total recibido, con las cuotas',
      paz.indexOf('Por acuerdo se te condonaron ' + fmtP(1000000) + ' de intereses : ' + plano(sub) + '. No los pagaste ni los debes, por eso no están en el total recibido.') !== -1,
      paz.slice(0, 1600));
    R.check(etq + ' Paz y salvo: los intereses cubiertos son los de las cuotas cobradas, y de la cuarta lo que quedo',
      paz.indexOf('Intereses atrasados cubiertos Es el interés de las cuotas vencidas #' + mora[3].cuotaN + ' y #' + mora[4].cuotaN + '; de la #' + mora[3].cuotaN +
        ', solo lo que no se condonó ' + fmtP(500000)) !== -1, paz.slice(0, 1600));
    R.check(etq + ' ANTI-TRIVIAL: sin la condonacion el Paz y salvo no la nombra', !!pazSin && pazSin.indexOf('se te condonaron') === -1);

    // Un solo Deshacer devuelve todo: la condonacion y la liquidacion.
    await deshacer(etq, S, INT_MORA, x);
  });

  await conCopia('E2', async S => {
    const etq = 'E2 dolares, capital + intereses, todo el interes vencido';
    const x = await liquidarCond(S, USD_MORA, {});
    const venc = x.antes.pays.filter(p => p.estadoPago === 'En Mora' && !esAbono(p));
    R.check(etq + ' ANTI-VACIO: hay cuotas vencidas con interes y capital', venc.length > 0 && venc.every(p => p.interesPeriodo > 0 && p.abonoCapital > 0));
    R.eq(etq + ' se condona todo su interes', x.condonado, venc.reduce((s, p) => s + Math.round(p.interesPeriodo), 0));
    propiedades(etq, S, USD_MORA, x);
    R.check(etq + ' cada cuota vencida se cobra solo por su capital: ningun interes entra',
      venc.every(p => { const f = x.despues.pays.find(q => q.id === p.id); return X.condonadoDe(f) === Math.round(p.interesPeriodo) && X.imputarCobros(f).totales.interes === 0; }));
    R.check(etq + ' el Historial en dolares', /— condonaste USD \$[\d,]+\.\d\d de intereses \(.+\) — SALDADO$/.test(x.hist.mensaje), x.hist.mensaje);
    R.check(etq + ' sin interes que entre, el Historial dice «(todo capital)»', / \(todo capital\) — condonaste /.test(x.hist.mensaje), x.hist.mensaje);
    await deshacer(etq, S, USD_MORA, x);
  });
  await conCopia('E2b', async S => {
    const etq = 'E2b dolares, unos USD 100 de la primera cuota vencida';
    const e0 = await estado(S, USD_MORA);
    // Un monto (unos USD 100, peso a peso: escrito en dolares la fraccion de centavo casi no se mueve)
    // donde convertir el capital por separado se iria un centavo: el caso que la reconciliacion arregla.
    const trm = e0.loan.trmAcordada, cents = v => Math.round(v / trm * 100);
    let m = Math.round(100 * trm);
    for (; m <= Math.round(100 * trm) + 80; m++) {
      const v = ventana(e0, { monto: m });
      if (cents(v.L.total) - cents(v.L.intMora) !== cents(v.L.total - v.L.intMora)) break;
    }
    R.check(etq + ' ANTI-VACIO: hay un monto donde convertir el capital por separado descuadra un centavo', m <= Math.round(100 * trm) + 80, m);
    const x = await liquidarCond(S, USD_MORA, { monto: m });
    R.check(etq + ' ANTI-VACIO: queda interes por cobrar', x.L.intMora > 0, x.L.intMora);
    propiedades(etq, S, USD_MORA, x);
    // En dolares el capital del Historial se reconcilia como en el Paz y salvo: capital + intereses = lo que entro, al centavo.
    const usdDe = t => Math.round(+t.replace(/[^\d.]/g, '') * 100);
    const mH = x.hist.mensaje.match(/entraron (USD \$[\d,.]+) \(capital (USD \$[\d,.]+) \+ intereses (USD \$[\d,.]+)\)/);
    R.check(etq + ' el Historial suma al centavo: capital + intereses = lo que entro', !!mH && usdDe(mH[2]) + usdDe(mH[3]) === usdDe(mH[1]), x.hist.mensaje);
    const cu = 'USD $' + (Math.round(m / trm * 100) / 100).toFixed(2);
    R.check(etq + ' y nombra lo condonado en dolares', x.hist.mensaje.indexOf('— condonaste ' + cu + ' de intereses (' + cu + ' de la cuota #') !== -1, x.hist.mensaje);
    await deshacer(etq, S, USD_MORA, x);
  });

  await conCopia('E3', async S => {
    const etq = 'E3 rechazos';
    const agr = id => agregado(S, id);
    const prueba = async (txt, id, cuerpo, status, re) => {
      const a = agr(id);
      const r = await pedir(S, 'POST', '/api/loans/' + id + '/abono', cuerpo);
      R.check(etq + ' ' + txt + ': ' + status, r.status === status && (!re || re.test(r.text)), r.status + ' ' + r.text.slice(0, 200));
      R.check(etq + ' ' + txt + ': la BD queda intacta', agr(id) === a);
    };
    const e0 = await estado(S, INT_MORA);
    const v = ventana(e0, { monto: 1000000 });
    const base = { monto: v.L.capitalPendiente, fecha: HOY, liquidar: true, intExtra: 0, recalcMode: 'mantener', observaciones: 'Liquidación total' };
    await prueba('si el total ya no es el que mostro la ventana', INT_MORA,
      Object.assign({}, base, { condonar: v.condonar, esperado: v.L.total + 1000 }), 409, /cambió/);
    await prueba('sin condonar, tambien se exige el total de la ventana', INT_MORA,
      Object.assign({}, base, { esperado: v.L0.total - 1 }), 409, /cambió/);
    await prueba('un monto mayor que lo condonable', INT_MORA,
      Object.assign({}, base, { condonar: { monto: 99999999 }, esperado: 0 }), 400, /solo tienen/);
    await prueba('un monto en cero', INT_MORA, Object.assign({}, base, { condonar: { monto: 0 } }), 400, /mayor que cero/);
    const ajena = (await estado(S, USD_MORA)).pays.find(p => p.estadoPago === 'En Mora');
    await prueba('una cuota de otro prestamo', INT_MORA, Object.assign({}, base, { condonar: { cuotas: [ajena.id] } }), 400, /no están En Mora/);
    await prueba('condonar sin liquidar', INT_MORA, { monto: 100000, fecha: HOY, recalcMode: 'mantener', condonar: { monto: 1000 } }, 400, /solo aplica al liquidar/);
    const pu = await estado(S, PU_COP);
    const Lpu = X.computeLiquidacion(pu.loan, pu.pays, { hasta: HOY });
    await prueba('en un pago unico', PU_COP, { monto: Lpu.capitalPendiente, fecha: HOY, liquidar: true, intExtra: 0, condonar: {} }, 400, /no aplica a la modalidad Pago Unico/);
    const ci = await estado(S, CI_MORA);
    R.check(etq + ' ANTI-VACIO: el C+I de prueba no tiene cuotas vencidas', ci.pays.every(p => p.estadoPago !== 'En Mora'));
    const Lci = X.computeLiquidacion(ci.loan, ci.pays, { hasta: HOY });
    await prueba('sin cuotas vencidas no hay que condonar', CI_MORA, { monto: Lci.capitalPendiente, fecha: HOY, liquidar: true, intExtra: 0, condonar: {} }, 400, /no tiene cuotas en mora/);
  });

  INSTANTE_FIJO = new RelojReal(2026, 7, 20, 12, 0, 0); HOY = '2026-08-20';
  await conCopia('E4', async S => {
    const etq = 'E4 interes diario, la mitad del interes acumulado';
    const e0 = await estado(S, DIARIO);
    const dev = X.estadoDiario(e0.loan, e0.pays, HOY);
    const mitad = Math.floor(dev.interesPendiente / 2);
    R.check(etq + ' ANTI-VACIO: hay interes acumulado', mitad > 0, dev.interesPendiente);
    const a0 = agregado(S, DIARIO);
    const vX = ventana(e0, { monto: mitad });
    const rEx = await pedir(S, 'POST', '/api/loans/' + DIARIO + '/abono', { monto: vX.L.capitalPendiente, fecha: HOY, liquidar: true, intExtra: 0,
      condonar: { monto: Math.round(dev.interesPendiente) + 1 } });
    R.check(etq + ' mas que el interes acumulado se rechaza, BD intacta', rEx.status === 400 && /solo tiene/.test(rEx.text) && agregado(S, DIARIO) === a0, rEx.text.slice(0, 160));
    const rEsp = await pedir(S, 'POST', '/api/loans/' + DIARIO + '/abono', { monto: vX.L.capitalPendiente, fecha: HOY, liquidar: true, intExtra: 0,
      condonar: vX.condonar, esperado: vX.L.total + 1 });
    R.check(etq + ' un total distinto del de la ventana: 409, BD intacta', rEsp.status === 409 && agregado(S, DIARIO) === a0, rEsp.status + ' ' + rEsp.text.slice(0, 160));

    const x = await liquidarCond(S, DIARIO, { monto: mitad });
    R.eq(etq + ' el total de la ventana baja exactamente lo condonado', x.L.total, x.L0.total - mitad);
    propiedades(etq, S, DIARIO, x);
    const cortes = x.despues.pays.filter(p => p.id.indexOf('-ct-') !== -1).sort((a, b) => a.cuotaN - b.cuotaN);
    const ult = cortes[cortes.length - 1];
    R.eq(etq + ' el corte de cierre cobra el interes que quedo', Math.round(ult.interesPeriodo), Math.round(dev.interesPendiente) - mitad);
    R.eq(etq + ' y todo el capital', Math.round(ult.abonoCapital), Math.round(dev.capitalVivo));
    R.eq(etq + ' el prestamo acumula lo condonado', Math.round(x.despues.loan.interesesCondonados) - Math.round(+e0.loan.interesesCondonados || 0), mitad);
    const ed = X.estadoDiario(x.despues.loan, x.despues.pays, HOY);
    R.check(etq + ' el motor no deja nada pendiente', ed.capitalVivo === 0 && ed.interesPendiente === 0, [ed.capitalVivo, ed.interesPendiente]);
    R.eq(etq + ' UN solo movimiento en el Historial', x.nuevas, 1);
    R.check(etq + ' el Historial nombra lo condonado del interes acumulado',
      x.hist.mensaje.indexOf(' — condonaste ' + pesos(mitad) + ' de intereses (del interés acumulado) — SALDADO') !== -1, x.hist.mensaje);
    await deshacer(etq, S, DIARIO, x);
  });

  // ── E5 — el caso que vio el PO (2026-12-17, Bug #108) ─────────────────────
  // Capital + intereses con cinco cuotas vencidas y todo el interes de las TRES MAS NUEVAS condonado. En
  // C+I una cuota condonada entera sigue En Mora (con su capital) e interes 0, y el Paz y salvo contaba
  // las cinco: «5 cuotas vencidas · lo que quedó tras la condonación» por el interes de solo dos. Y ni el
  // papel ni el Historial decian que cuotas se condonaron.
  const util = require('../backend/core/util');
  for (const ns of [[], [5], [4, 5], [4, 5, 6], [2, 6, 7, 8, 10], [9, 1, 3, 2], [3, 3, 4], [1, 2, 4, 5]]) {
    R.eq('E5 la lista de cuotas sale igual en la ventana y en el Historial: ' + JSON.stringify(ns), X.listaCuotas(ns), util.listaCuotas(ns));
  }
  R.eq('E5 ANTI-VACIO: tres o mas seguidas van en rango, dos seguidas no', X.listaCuotas([2, 6, 7, 8, 10, 11]), '#2, #6 a #8, #10 y #11');
  INSTANTE_FIJO = new RelojReal(2026, 11, 31, 12, 0, 0); HOY = '2026-12-31';
  await conCopia('E5', async S => {
    const etq = 'E5 capital + intereses, cinco vencidas y todo el interes de las tres mas nuevas';
    const e0 = await estado(S, CI_MORA);
    const mora = e0.pays.filter(p => p.estadoPago === 'En Mora' && !esAbono(p)).sort((a, b) => a.cuotaN - b.cuotaN);
    R.check(etq + ' ANTI-VACIO: cinco cuotas vencidas seguidas, con interes y capital',
      mora.length === 5 && mora.every((p, i) => p.interesPeriodo > 0 && p.abonoCapital > 0 && (i === 0 || p.cuotaN === mora[i - 1].cuotaN + 1)),
      mora.map(p => [p.cuotaN, p.estadoPago, p.interesPeriodo]));
    const viejas = mora.slice(0, 2), nuevas = mora.slice(2);
    const x = await liquidarCond(S, CI_MORA, { cuotas: nuevas.map(p => p.id) });
    R.eq(etq + ' se condona todo el interes de las tres', x.condonado, nuevas.reduce((s, p) => s + Math.round(p.interesPeriodo), 0));
    propiedades(etq, S, CI_MORA, x);
    const cob = X.moraCobradaTrasCondonar(x.paysD, x.plan, CI_MORA);
    R.check(etq + ' ANTI-VACIO (el defecto): tras condonar siguen vencidas las cinco, pero solo dos con interes',
      x.L.moraCount === 5 && x.L.intMora === viejas.reduce((s, p) => s + Math.round(p.interesPeriodo), 0), [x.L.moraCount, x.L.intMora]);
    R.eq(etq + ' las cuotas cobradas son las dos mas viejas, enteras', cob, viejas.map(p => ({ n: p.cuotaN, parte: false })));
    const frase = 'todo el interés de las cuotas #' + nuevas[0].cuotaN + ' a #' + nuevas[2].cuotaN;
    R.eq(etq + ' la ventana nombra las cuotas condonadas', X.lqDetalleCondonacion(x.plan, pesos), frase);
    R.eq(etq + ' UN solo movimiento en el Historial', x.nuevas, 1);
    R.eq(etq + ' el Historial: las cuotas cobradas y las condonadas, por su numero', x.hist.mensaje,
      'Liquidaste el préstamo de ' + x.antes.loan.nombre + ': entraron ' + pesos(x.L.total) + ' (capital ' + pesos(x.L.total - x.L.intMora) +
      ' + intereses ' + pesos(x.L.intMora) + ') — cobraste los intereses vencidos de las cuotas #' + viejas[0].cuotaN + ' y #' + viejas[1].cuotaN +
      ' — condonaste ' + pesos(x.condonado) + ' de intereses (' + frase + ') — SALDADO');

    // El Estado de liquidacion que se manda ANTES: la linea de lo condonado nombra las cuotas.
    const sub = X.lqDetalleCondonacion(x.plan, X.fmt);
    const por = {}; x.plan.filas.forEach(f => { if (f.condonar > 0) por[f.p.id] = f.condonar; });
    FE.captura.pdfs.length = 0;
    X.generateEstadoLiquidacion(x.loanD, x.paysD, '', { hasta: HOY, condonacion: { condonado: x.condonado, sub, L0: x.L0, paysAntes: x.antes.pays, por } });
    const lq = plano(FE.captura.pdfs[0].html);
    R.check(etq + ' Estado de liquidacion: la linea de lo condonado nombra las cuotas', lq.indexOf('Se perdona ' + frase + ' ') !== -1, lq.slice(0, 1600));

    // El Paz y salvo: cuenta y nombra las cuotas cobradas; lo condonado aparte, tambien por su numero.
    FE.captura.pdfs.length = 0;
    const optsPaz = { monto: x.L.capitalPendiente, fecha: HOY, liquidar: true, intExtra: 0, observaciones: 'Liquidación total', pre: { liq: x.L } };
    X.generateReciboAbono(x.despues.loan, x.despues.pays, Object.assign({}, optsPaz, { condonacion: { condonado: x.condonado, sub, cobradas: cob } }));
    X.generateReciboAbono(x.despues.loan, x.despues.pays, Object.assign({}, optsPaz, { condonacion: { condonado: x.condonado, sub } }));
    const [paz, pazSinCuotas] = FE.captura.pdfs.map(p => plano(p.html));
    R.check(etq + ' Paz y salvo: «las cuotas vencidas #a y #b» con el interes de esas dos, sin «solo lo que no se condonó»',
      paz.indexOf('Intereses atrasados cubiertos Es el interés de las cuotas vencidas #' + viejas[0].cuotaN + ' y #' + viejas[1].cuotaN + ' ' + fmtP(x.L.intMora)) !== -1 &&
      paz.indexOf('5 cuotas vencidas') === -1, paz.slice(0, 1600));
    R.check(etq + ' Paz y salvo: lo condonado, con las cuotas', paz.indexOf('Por acuerdo se te condonaron ' + fmtP(x.condonado) + ' de intereses : ' + frase + '.') !== -1,
      paz.slice(0, 1600));
    R.check(etq + ' ANTI-TRIVIAL: sin las cuotas cobradas el papel vuelve a decir «5 cuotas vencidas» (el defecto)',
      pazSinCuotas.indexOf('5 cuotas vencidas, ') !== -1);
    await deshacer(etq, S, CI_MORA, x);
  });

  // ── F — la cuota que vence hoy ────────────────────────────────────────────
  R.seccion('F — la cuota que vence hoy entra sola en el total, y la casilla cobra el interés exacto de la que sigue');
  const fijar = iso => { HOY = iso; const [a, m, d] = iso.split('-').map(Number); INSTANTE_FIJO = new RelojReal(a, m - 1, d, 12, 0, 0); };
  fijar('2026-07-31');
  {
    const appSrc = require('fs').readFileSync(path.join(REPO, 'public', 'js', 'app.js'), 'utf8');
    R.check('F0 el cable: `_doAbono` saca el interés de la cuota de hoy de `pre.liq` (lo que vio la ventana) y lo suma a la petición',
      /var intHoy=\(liquidar&&pre\.liq\)\?Math\.max\(0,Math\.round\(pre\.liq\.interesHoy\|\|0\)\):0;/.test(appSrc) && /moraCons\+=intHoy;/.test(appSrc));
    R.check('F0 y al Paz y salvo le pasa solo el interés de la casilla: la cuota de hoy ya va dentro de `pre.liq`',
      /liquidar:!!liquidar,intExtra:intExtra\|\|0,/.test(appSrc) && /intExtra:\(intExtra\|\|0\)\+moraCons,/.test(appSrc));
  }
  // Un prestamo con la cuota 1 vencida (30-jun), la 2 que vence hoy (31-jul) y las siguientes por venir.
  const nuevoF = async (S, extra) => {
    const r = await pedir(S, 'POST', '/api/loans', Object.assign({ nombre: 'ZZ Vence Hoy', cedula: '', telefono: '', moneda: 'COP', trmAcordada: 0,
      montoOrigen: 3000000, montoCOP: 3000000, tasaMensual: 5, plazoMeses: 6, modalidad: 'Capital + Intereses', frecuencia: 'Mensual',
      fechaInicio: '2026-05-31', diaPago: 31, estado: 'Activo', notas: '' }, extra));
    if (!r.json || !r.json.id) throw new Error('no se creo el prestamo: ' + r.text);
    await pedir(S, 'GET', '/api/payments');
    return r.json.id;
  };
  const casosF = [
    ['F1 capital + intereses', {}, 0, true],
    ['F2 solo intereses', { modalidad: 'Intereses', plazoMeses: 0 }, 0, true],
    ['F3 en dólares', { moneda: 'USD', montoOrigen: 1600, trmAcordada: 3681, montoCOP: 1600 * 3681 }, 0, true],
    ['F4 con un abono encima de la cuota de hoy', {}, 60000, true],
    ['F5 pago único (la ganancia pactada)', { modalidad: 'Pago Unico', tasaMensual: 0, plazoMeses: 1, gananciaFija: 240000, fechaDevolucion: '2026-07-31' }, 0, false],
    ['F6 la última cuota vence hoy', { plazoMeses: 2 }, 0, true],
  ];
  for (const [etq, extra, abono, conMora] of casosF) {
    await conCopia(etq.split(' ')[0], async S => {
      fijar('2026-07-31');
      const id = await nuevoF(S, extra);
      let e0 = await estado(S, id);
      const deHoy = e0.pays.filter(p => p.fechaPago === HOY && !esAbono(p))[0];
      if (abono) { await parcial(S, deHoy.id, abono, HOY, 0); e0 = await estado(S, id); }
      R.check(etq + ' ANTI-VACIO: una cuota vence hoy y sigue Pendiente' + (conMora ? ', con otra vencida antes' : ''),
        !!deHoy && deHoy.estadoPago === 'Pendiente' && Math.round(deHoy.interesPeriodo) > 0 && e0.pays.some(p => p.estadoPago === 'En Mora') === conMora, deHoy);
      const L = X.computeLiquidacion(e0.loan, e0.pays, { hasta: HOY });
      const mora = e0.pays.filter(p => p.estadoPago === 'En Mora').reduce((s, p) => s + Math.round(p.interesPeriodo), 0);
      const base = origDe(e0.loan) + mora + Math.round(deHoy.interesPeriodo) - abono;
      R.eq(etq + ' el total = capital + lo vencido + el interés de la cuota de hoy − lo abonado', Math.round(L.total), base);
      R.check(etq + ' la nombra aparte (no es mora): cuota ' + deHoy.cuotaN + ', vence hoy', L.cuotasHoy.length === 1 && L.cuotasHoy[0].cuotaN === deHoy.cuotaN &&
        L.cuotasHoy[0].venceHoy === true && L.intMora === mora && L.interesHoy === Math.round(deHoy.interesPeriodo), L.cuotasHoy);

      // La casilla: el interes de la cuota que SIGUE, tal como lo trae su fila.
      const sig = e0.pays.filter(p => p.estadoPago === 'Pendiente' && p.fechaPago > HOY).sort((a, b) => a.cuotaN - b.cuotaN)[0];
      const Lc = X.computeLiquidacion(e0.loan, e0.pays, { hasta: HOY, incluyeProxMes: true });
      if (sig && etq.indexOf('F5') === -1) {
        R.eq(etq + ' la casilla cobra el interés exacto de la cuota ' + sig.cuotaN, Math.round(Lc.total - L.total), Math.round(sig.interesPeriodo));
        R.eq(etq + ' y la nombra con sus fechas', JSON.stringify([Lc.prox.cuotaN, Lc.prox.desde, Lc.prox.hasta]), JSON.stringify([sig.cuotaN, deHoy.fechaPago, sig.fechaPago]));
        if (conMora && e0.loan.modalidad === 'Capital + Intereses') {
          const vieja = Math.round(L.capitalPendiente * 0.05);
          R.check(etq + ' ANTI-VACIO: la fórmula vieja (tasa sobre todo el capital) cobraba de más', vieja > Math.round(sig.interesPeriodo), [vieja, sig.interesPeriodo]);
        }
      } else R.check(etq + ' no hay otra cuota: la casilla no cobra nada', Math.round(Lc.total) === Math.round(L.total) && !L.prox, [Lc.total, L.prox]);

      // Cada dia de la vigencia que anuncia, la app (con su auto-mora) pide lo mismo; al dia siguiente, mas.
      const total = Math.round(L.total), totalC = Math.round(Lc.total), vale = L.valeHasta, valeC = Lc.valeHasta;
      R.eq(etq + ' vigencia sin la casilla: la víspera de la próxima cuota', vale, sig ? X.sumarDiasISO(sig.fechaPago, -1) : null);
      R.eq(etq + ' vigencia con la casilla: hasta que vence', valeC, sig ? sig.fechaPago : null);
      const totalEl = async (dia, incl) => { fijar(dia); const e = await estado(S, id); return Math.round(X.computeLiquidacion(e.loan, e.pays, { hasta: dia, incluyeProxMes: incl }).total); };
      R.eq(etq + ' mañana (ya marcada en mora) el total es el de hoy', await totalEl('2026-08-01', false), total);
      if (sig) {
        R.eq(etq + ' el último día de la vigencia, también', await totalEl(vale, false), total);
        R.check(etq + ' ANTI-VACIO: el día que vence la siguiente, sube', await totalEl(sig.fechaPago, false) > total);
        R.eq(etq + ' y ese día es justo lo que se pagó con la casilla', await totalEl(sig.fechaPago, false), totalC);
      }
    });
    // Y en otra copia, se liquida el mismo dia: la caja es el total de la ventana.
    for (const incl of (etq.indexOf('F5') === 0 || etq.indexOf('F6') === 0 ? [false] : [false, true])) {
      await conCopia(etq.split(' ')[0] + (incl ? 'c' : 'd'), async S => {
        fijar('2026-07-31');
        const id = await nuevoF(S, extra);
        const p0 = (await estado(S, id)).pays.filter(p => p.fechaPago === HOY && !esAbono(p))[0];
        if (abono) await parcial(S, p0.id, abono, HOY, 0);
        const x = await liquidar(S, id, incl);
        const e2 = etq + (incl ? ' + la casilla,' : ',') + ' al liquidar hoy:';
        propiedades(e2, S, id, x);
        const imp = x.despues.pays.reduce((s, p) => s + X.imputarCobros(p).totales.interes, 0);
        R.eq(e2 + ' el interés registrado es el de las cuotas cobradas', imp, Math.round(x.L.intMora + x.L.interesHoy + x.L.intExtra));
        // Los dos papeles: el de antes (Estado de liquidacion) y el de despues (Paz y salvo). El segundo, como
        // lo emite la app: `pre.liq` sin la casilla y el interes por adelantado aparte.
        FE.captura.pdfs.length = 0;
        X.generateEstadoLiquidacion(x.antes.loan, x.antes.pays, '', { hasta: HOY, incluyeProxMes: incl });
        X.generateReciboAbono(x.despues.loan, x.despues.pays, { monto: x.L.capitalPendiente, fecha: HOY, liquidar: true, intExtra: x.L.intExtra, observaciones: 'Liquidación total',
          pre: { liq: X.computeLiquidacion(x.antes.loan, x.antes.pays, { hasta: HOY }) } });
        const plF = h => h.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\u00a0/g, ' ').replace(/&middot;/g, '·').replace(/\s+/g, ' ');
        const usdF = x.antes.loan.moneda === 'USD', trmF = +x.antes.loan.trmAcordada;
        const fmF = c => plF(usdF ? X.fmtUSD(Math.round(c / trmF * 100) / 100) : X.fmt(c)).trim();
        const [estF, pazF] = FE.captura.pdfs.map(p => p.html);
        const nomF = x.L.cuotasHoy[0].ganancia ? 'Ganancia pactada' : 'Interés de la cuota ' + x.L.cuotasHoy[0].cuotaN;
        R.check(e2 + ' el Estado de liquidación nombra la cuota de hoy y su total es el de la ventana',
          !!estF && plF(estF).indexOf(nomF) !== -1 && /[Vv]ence hoy/.test(plF(estF)) && plF(estF).indexOf(fmF(x.L.total)) !== -1, estF && plF(estF).slice(0, 1200));
        const valF = t => usdF ? Math.round(parseFloat(t.replace(/[^0-9.]/g, '')) * 100) : parseInt(t.replace(/[^0-9]/g, ''), 10);
        const filF = ((/Cómo se aplicó tu pago[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/.exec(pazF || '') || [])[1] || '').split('</tr>').filter(t => t.indexOf('<td') !== -1)
          .map(t => { const v = plF(t.slice(t.indexOf('class="n"'))).replace('class="n">', '').trim(); return { c: plF(t).trim(), v: (/[−-]/.test(v) ? -1 : 1) * valF(v) }; });
        const uTot = usdF ? Math.round(x.L.total / trmF * 100) : Math.round(x.L.total);
        R.check(e2 + ' el Paz y salvo: titula con lo que entró, nombra la cuota de hoy («vencía el día en que pagaste») y sus renglones suman el titular',
          !!pazF && plF(pazF).indexOf('Recibimos tu pago ' + fmF(x.L.total)) !== -1 && filF.some(r => r.c.indexOf(nomF + (x.L.cuotasHoy[0].ganancia ? ' Tu pago único vencía el día en que pagaste' : ' Vencía el día en que pagaste y cubre el periodo completo, del ')) === 0) &&
          filF.reduce((s, r) => s + r.v, 0) === uTot, { filas: filF, total: uTot });
        await deshacer(e2, S, id, x);
      });
    }
  }
  fijar('2026-07-31');

  process.exit(R.finalizar());
})().catch(e => { console.error(e); process.exit(1); });
