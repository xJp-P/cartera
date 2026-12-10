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
  // mora consolidada y la carga de una unificacion.
  async function liquidar(S, id, incluyeProxMes) {
    const antes = await estado(S, id);
    const L = X.computeLiquidacion(antes.loan, antes.pays, { incluyeProxMes: !!incluyeProxMes, hasta: HOY });
    const agrAntes = agregado(S, id);
    const extra = (L.intExtra || 0) + Math.round(L.moraConsolidada || 0) + Math.round(L.cargaPendiente || 0);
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
    R.check(etq + ' titula con lo que entro', txt.indexOf('Total recibido ' + X.fmt(x.L.total).replace(/\u00a0/g, ' ')) !== -1, txt.slice(0, 400));
    R.check(etq + ' y su desglose nombra el interes acumulado cubierto',
      txt.indexOf('Interés acumulado cubierto') !== -1 && txt.indexOf(X.fmt(x.L.interesDevengado).replace(/\u00a0/g, ' ')) !== -1);
    await deshacer(etq, S, DIARIO, x);
  });

  process.exit(R.finalizar());
})().catch(e => { console.error(e); process.exit(1); });
