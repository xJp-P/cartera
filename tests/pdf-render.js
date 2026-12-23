// tests/pdf-render.js — BASELINE DE REGRESION DE LOS GENERADORES DE PDF.
//
// Que hace: ejecuta los generadores REALES de `public/js/pdf/` (via cargarFrontend,
// que los evalua en un contexto `vm`) alimentados con datos REALES de una COPIA de la BD
// de produccion, captura el HTML que emiten por `window.electronAPI.printPDF` y comprueba
// que la ESTRUCTURA del documento no cambio.
//
// Que NO hace: no valida correccion financiera (de eso se ocupa props-dominio.js). Aca la
// pregunta es "¿el refactor movio el documento sin que nos enteremos?".
//
// Como se ejecuta:
//   ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron tests/pdf-render.js
//
// ── Tres decisiones de diseno que conviene entender antes de tocar este archivo ──────────
//
// 1. RELOJ CONGELADO. Los 5 generadores leen `new Date()` (fecha de emision, dias de
//    atraso, hero de la factura). Sin congelarlo, la huella cambiaria sola cada dia y el
//    golden master seria inservible. Se sustituye el `Date` del sandbox por una subclase
//    que devuelve un instante fijo cuando se construye sin argumentos. `new Date(iso)`
//    sigue funcionando igual.
//
// 2. EL GOLDEN NO GUARDA DATOS DE PRODUCCION. El repo es PUBLICO. Los importes y el
//    nombre de archivo (que lleva el nombre del deudor) se guardan como DIGESTO sha1, no
//    en claro; las etiquetas de seccion se normalizan reemplazando digitos por '#'. Lo que
//    queda en `tests/golden/` son literales del codigo y conteos, nunca plata ni personas.
//
// 3. LA BD DE PRODUCCION SE MUEVE. Si el usuario cobra una cuota, la huella de VALORES
//    cambia legitimamente. Por eso el golden guarda ademas un hash de la ENTRADA:
//      - entrada igual  -> se comparan estructura Y valores (comparacion fuerte);
//      - entrada distinta -> se compara solo la estructura (que es codigo, no datos) y los
//        valores se re-establecen, avisando en pantalla. Asi el paso del tiempo no produce
//        rojos falsos, pero un cambio de estructura sigue saltando.
//    Independiente del golden, cada caso se genera DOS VECES y se exige huella identica:
//    ese aserto vale aunque el golden se acabe de crear.
//
// ── Tres reglas que hacen que el golden no se pueda "ganar" borrandolo ────────────────────
// (agregadas tras la verificacion adversarial; cada una cierra un verde falso REPRODUCIDO)
//
// A. NUNCA se re-establece una linea base cuya comparacion acaba de FALLAR. Antes, la rama
//    de datos-cambiados reescribia el archivo con la huella NUEVA aunque la estructura
//    hubiera fallado: el fallo se reportaba una vez y la corrida siguiente salia verde con la
//    regresion ya absorbida. Verificado: renombrar una cabecera del cronograma daba rojo en
//    la 1a corrida y verde en la 2a.
//
// B. CREAR una linea base es un ACTO EXPLICITO (`PDF_GOLDEN_INIT=1`). Sin eso, un golden que
//    falta o esta corrupto es un FALLO, no un aviso: antes, `rm tests/golden/*` era la forma
//    mas rapida de poner la suite en verde (21 casos "creados", 0 comparados, exit 0).
//    Las lineas base SI se commitean —el comentario original afirmaba lo contrario, pero los
//    ficheros `pdf-*.json` estan trackeados—, de modo que un clone limpio compara desde la
//    primera corrida en vez de auto-establecerse en vacio. Al agregar un caso hay que crear
//    su linea base con PDF_GOLDEN_INIT=1 y commitearla junto al caso.
//
// C. La huella incluye un DIGESTO DEL TEXTO COMPLETO del documento. La extraccion por lista
//    de clases (`CLASES_ETIQUETA`) es un allowlist: todo lo que no este en la lista solo
//    estaba cubierto por el conteo de bytes. Verificado: cambiar el texto de un badge
//    ("Pagado" -> "PAGADO") o del hero de la factura por otro del MISMO largo pasaba con
//    246/246 OK.

const fs   = require('fs');
const path = require('path');
const crypto = require('crypto');

const LIB = path.join(__dirname, 'lib');
const { Reporter }        = require(path.join(LIB, 'report'));
const { copiaDeProduccion } = require(path.join(LIB, 'db'));
const { cargarFrontend }  = require(path.join(LIB, 'load-frontend'));
const { REPO }            = require(path.join(LIB, 'paths'));

const GOLDEN = path.join(__dirname, 'golden');
const R = new Reporter('pdf-render');

// Establecer lineas base tiene que ser un acto deliberado (regla B de la cabecera).
const INIT_GOLDEN = process.env.PDF_GOLDEN_INIT === '1';
const COMO_INICIAR =
  'Para establecer la linea base a proposito:\n' +
  '  PDF_GOLDEN_INIT=1 ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron tests/pdf-render.js';

// Salida dura para las condiciones que invalidan la suite entera. PROHIBIDO EL VERDE EN
// VACIO: si no se pudo afirmar nada, esto sale con codigo != 0 y dice por que.
function abortar(motivo) {
  console.log('\n########################################################################');
  console.log('ABORTADO — la suite no pudo afirmar nada:');
  console.log(String(motivo).split('\n').map(l => '  ' + l).join('\n'));
  console.log('########################################################################');
  process.exit(2);
}

// ── Carga de datos reales (COPIA de la BD; nunca la productiva) ──────────────────────────

let loans, pays, config;
try {
  const Database = require(path.join(REPO, 'node_modules', 'better-sqlite3'));
  const ruta = copiaDeProduccion('pdf-render');
  const db = new Database(ruta, { readonly: true });
  loans  = db.prepare('SELECT * FROM loans').all();
  pays   = db.prepare('SELECT * FROM payments').all();
  config = {};
  for (const r of db.prepare('SELECT * FROM config').all()) config[r.key] = r.value;
  db.close();
} catch (e) {
  abortar('No se pudo abrir la copia de la BD de produccion.\n' +
          'Recorda que better-sqlite3 esta compilado para el ABI de Electron:\n' +
          '  ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron tests/pdf-render.js\n' +
          (e && e.stack ? e.stack : e));
}
if (!loans || !loans.length || !pays || !pays.length) {
  abortar(`La BD copiada no trae datos (loans=${loans && loans.length}, payments=${pays && pays.length}).`);
}

// ── Carga del frontend real + reloj congelado ────────────────────────────────────────────

let FE;
try { FE = cargarFrontend({ silenciarConsola: true }); }
catch (e) { abortar('cargarFrontend() fallo:\n' + (e && e.stack ? e.stack : e)); }

const S   = FE.simbolos;
const CAP = FE.captura;

// `generateRecibo` (el recibo v1.x del boton "Pagó") se borro el 2026-12-11: ese boton emite ahora el
// recibo del cobro (`generateReciboCobro`), y sus casos son los `pago-boton-*`.
const GENERADORES = ['generateCronogramaPDF', 'generateReportePrestamosPDF',
                     'generateFacturaCobro', 'generateReciboAbono',
                     'generateEstadoLiquidacion', 'generateReciboCobro',
                     'generatePropuestaAbono', 'generateReciboGeneral',
                     // Los tres del credito abierto (golden desde el rediseño v4, 2026-11-13).
                     'generateEstadoCuentaDiario', 'generateReciboCorte', 'generateFacturaCobroDiario',
                     // La unificacion de prestamos (post-4.0.0): la propuesta y la constancia.
                     'generatePropuestaUnificacion', 'generateConstanciaUnificacion',
                     // La constancia de condonacion (post-4.1.5).
                     'generateConstanciaCondonacion'];
const faltantes = GENERADORES.filter(n => typeof S[n] !== 'function');
if (faltantes.length) {
  abortar('El frontend no expone estos generadores como funciones top-level: ' + faltantes.join(', ') +
          '\nSi el refactor los movio a un modulo, hay que actualizar tests/lib/load-frontend.js.');
}

// Reloj de referencia del arnes. Fijo a proposito (ver nota 1 de la cabecera).
const RelojReal = Date;
const INSTANTE_FIJO = new RelojReal(2026, 6, 31, 12, 0, 0);   // 31-jul-2026 12:00 local
class DateCongelado extends RelojReal {
  constructor(...args) { if (args.length === 0) super(INSTANTE_FIJO.getTime()); else super(...args); }
  static now() { return INSTANTE_FIJO.getTime(); }
}
FE.sandbox.Date = DateCongelado;

// generateReciboCobro / generateFacturaCobro / generateReciboAbono NO reciben el tema por
// parametro: lo leen de `document.documentElement`. Los otros dos si lo reciben.
function ponerTema(t) { FE.sandbox.document.documentElement.setAttribute('data-theme', t); }

// ── Datos de los casos ───────────────────────────────────────────────────────────────────

const L = id => loans.find(x => x.id === id);
// El credito abierto del fixture en dolares (copia en memoria, misma deuda en pesos) y su ultimo corte.
const TRM_DIARIO_USD = 4000;
const diarioUSD = () => { const b = L('fixture-diario-01'); return Object.assign({}, b, { moneda: 'USD', trmAcordada: TRM_DIARIO_USD, montoOrigen: b.montoOrigen / TRM_DIARIO_USD }); };
const ultimoCorteDiario = () => pays.filter(p => p.prestamoId === 'fixture-diario-01' && S.esCorte(p)).sort((a, b) => a.cuotaN - b.cuotaN).pop();
// El cronograma y el reporte reciben el tema por PARAMETRO (quien imprime les pasa el de la app):
// sus casos lo leen del sandbox, de modo que `generar` (que pone el tema del caso) produce el
// mismo golden de siempre y la seccion V4 y el volcado pueden renderizarlos de verdad en los dos temas.
const temaOscuro = () => FE.sandbox.document.documentElement.getAttribute('data-theme') === 'dark';
const cuota = (loanId, n, arr) => (arr || pays).find(p => p.prestamoId === loanId && p.cuotaN === n);

// Un PAGO PARCIAL EN VUELO (partialPaid > 0 sobre una cuota que sigue Pendiente) es el caso
// que el sprint v2.3.0 acaba de arreglar y el que mas facil se rompe en un refactor. Hoy la
// BD de produccion no tiene ninguno vivo (las 32 filas con partialPaid > 0 ya estan Pagadas),
// asi que se inyecta sobre una cuota REAL, en memoria y sobre una copia profunda del array:
// la BD no se toca y los demas casos no se contaminan.
const paysParcial = JSON.parse(JSON.stringify(pays));
const LOAN_PARCIAL = '17795544041379obc';                       // Nicolas Duarte, C+I COP
const cuotaParcial = cuota(LOAN_PARCIAL, 3, paysParcial);
if (!cuotaParcial) {
  abortar(`No se encontro la cuota 3 del prestamo ${LOAN_PARCIAL} para inyectar el parcial en vuelo.\n` +
          'Los datos de produccion cambiaron: elegi otra cuota Pendiente de un Capital + Intereses.');
}
cuotaParcial.partialPaid      = 300000;                         // interes del periodo: 209.459
cuotaParcial.montoCOPRecibido = 300000;                         // -> 90.541 imputados a capital
cuotaParcial.recibos          = '[{"fecha":"2026-07-28","cop":300000}]';

// Un parcial sobre una cuota PENDIENTE no alcanza: el Reporte de Activos descuenta lo abonado
// con helpers PROPIOS (`saldoMora` / `saldoMoraUSD`, Bugs #42 y #45) que solo corren sobre las
// sub-filas de cuotas EN MORA. Sin un parcial ahi, esa rama no se ejercita y una regresion que
// vuelva a cobrarle al deudor lo que ya pago pasa desapercibida (verificado: neutralizar
// `saldoMora` daba 246/246 OK). Se inyectan dos, para cubrir las dos monedas:
//   - COP: Ana Restrepo, modalidad Intereses (cuota de puro interes).
//   - USD: Elena Vargas, Capital + Intereses, con `montoUSDRecibido` para que `saldoMoraUSD` mida
//     dolares contra dolares en vez de reconvertir los COP (doctrina del Bug #23).
const moraParcialCOP = cuota('1773655076017', 4, paysParcial);
const moraParcialUSD = cuota('1782151590658w66y', 2, paysParcial);
if (!moraParcialCOP || !moraParcialUSD) {
  abortar('No se encontraron las cuotas En Mora sobre las que se inyecta el parcial\n' +
          '(1773655076017-4 en COP, 1782151590658w66y-2 en USD). Los datos de produccion\n' +
          'cambiaron: elegi otras dos cuotas En Mora, una COP y una USD.');
}
moraParcialCOP.partialPaid      = 120000;                       // cuota 300.000 -> faltan 180.000
moraParcialCOP.montoCOPRecibido = 120000;
moraParcialCOP.recibos          = '[{"fecha":"2026-07-26","cop":120000}]';

moraParcialUSD.partialPaid      = 700000;                       // cuota 1.472.407 COP / USD 400
moraParcialUSD.montoCOPRecibido = 700000;
moraParcialUSD.montoUSDRecibido = 190;                          // -> saldoMoraUSD = 400 - 190
moraParcialUSD.recibos          = '[{"fecha":"2026-07-27","cop":700000}]';

// ── El boton "Pagó" (2026-12-11, decision del PO) ──────────────────────────────────────────
// Emite el MISMO recibo del cobro en cascada, con UN paso (`pasoDePago`) sobre la cuota como quedo, y
// el estado de antes de `previoCobro`. Aqui se simula en memoria, sobre una copia, lo que /partial y
// PUT -> Pagado dejan persistido: la deuda extinguida (en dolares, a la TRM pactada; la cuota se salda
// con `cierraEnDolares`, la regla del backend), la caja aparte, el registro de pagos y la auto-mora de
// las cuotas que ya vencieron ese dia.
function pagoBoton(base, loanId, n, fecha, caja, usd) {
  const lp = JSON.parse(JSON.stringify(base));
  const loan = JSON.parse(JSON.stringify(L(loanId))), trm = +loan.trmAcordada || 1;
  const q = lp.find(p => p.prestamoId === loanId && p.cuotaN === n && p.id.indexOf('-ab-') === -1);
  const antes = JSON.parse(JSON.stringify(q));
  const falta = S.pendCuota(q);
  const salda = usd > 0 ? S.cierraEnDolares(q, usd, trm) : caja >= falta;
  const obl = salda ? falta : Math.min(falta, usd > 0 ? Math.round(usd * trm) : caja);
  q.partialPaid = salda ? q.cuotaTotal : (q.partialPaid || 0) + obl;
  q.montoCOPRecibido = (q.montoCOPRecibido || 0) + caja;
  q.montoUSDRecibido = (q.montoUSDRecibido || 0) + usd;
  const rec = JSON.parse(q.recibos || '[]');
  rec.push(usd > 0 ? { fecha, cop: caja, usd, obl } : { fecha, cop: caja });
  q.recibos = JSON.stringify(rec);
  if (salda) { q.estadoPago = 'Pagado'; q.fechaRecaudo = fecha; }
  lp.forEach(p => { if (p.prestamoId === loanId && p.estadoPago === 'Pendiente' && p.id.indexOf('-ab-') === -1 && p.fechaPago < fecha) p.estadoPago = 'En Mora'; });
  if (lp.filter(p => p.prestamoId === loanId && p.id.indexOf('-ab-') === -1).every(p => p.estadoPago === 'Pagado')) loan.estado = 'Finalizado';
  return { loan, pays: lp, cobro: { fecha, pasos: [S.pasoDePago(antes, q, caja, usd)], observaciones: '',
                                    pre: S.previoCobro(L(loanId), base.filter(p => p.prestamoId === loanId)) } };
}
function reciboBoton(base, loanId, n, fecha, caja, usd) {
  const b = pagoBoton(base, loanId, n, fecha, caja, usd);
  return S.generateReciboCobro(b.loan, b.pays, b.cobro);
}

// Replica de `_snapshotAbono` (funcion interna de App, no accesible desde aca). Devuelve el
// estado PREVIO al abono, que es lo que el recibo imprime como "Saldo anterior".
function snapshotPrevio(loan, arrPays, monto) {
  const lp = arrPays.filter(p => p.prestamoId === loan.id);
  const esUSD = loan.moneda === 'USD', trm = loan.trmAcordada || 1;
  const orig = esUSD ? Math.round(loan.montoOrigen * trm) : Math.round(loan.montoOrigen);
  const capPag = lp.filter(p => p.estadoPago === 'Pagado').reduce((s, p) => s + p.abonoCapital, 0);
  const pend = lp.filter(p => p.id.indexOf('-ab-') === -1 && p.estadoPago === 'Pendiente')
                 .sort((a, b) => a.cuotaN - b.cuotaN);
  return {
    saldo:     Math.max(0, orig - capPag) + monto,
    saldoCaja: S.saldoConCaja(loan, lp) + monto,
    cuota:     pend.length ? pend[0].cuotaTotal : 0,
    cuotas:    pend.length,
    intereses: pend.reduce((s, p) => s + p.interesPeriodo, 0),
    plazo:     loan.plazoMeses,
  };
}

// Arma el `opts` de una LIQUIDACION: el Paz y Salvo que sale tras confirmar "Liquidar deuda".
// Lo que lo separa de un abono normal son `liquidar:true` y `pre.liq` — el MISMO objeto de
// `computeLiquidacion` que `LiquidarModal` tenia en pantalla al cobrar. Sin el, el generador
// solo recibe `monto` (= capital pendiente) y titula con eso, callando los intereses de mora
// que el deudor SI pago. El `intExtra` va aparte porque es una decision del momento del cobro
// (el checkbox del mes en curso), no un dato del estado previo.
function optsLiquidacion(loan, arrPays, intExtra) {
  const liq = S.computeLiquidacion(loan, arrPays, {});
  return {
    monto: liq.capitalPendiente, fecha: '2026-07-31', liquidar: true, intExtra: intExtra || 0,
    pre: Object.assign(snapshotPrevio(loan, arrPays, liq.capitalPendiente), { liq }),
  };
}

// El prestamo tal como lo recibe el generador DESPUES del POST: la ruta `liquidar` deja
// `estado='Finalizado'`, y es eso lo que dispara la variante Paz y Salvo.
const finalizado = loan => Object.assign({}, loan, { estado: 'Finalizado' });

// Arma el argumento `cobro` del Recibo de Cobro usando el planificador REAL. Se cobra toda
// la mora mas una parte del capital amortizable, que es el caso que obliga al documento a
// explicar los dos tipos de movimiento. En USD la caja se aparta a proposito de la
// obligacion (TRM del dia por debajo de la pactada) para que el recibo declare ambas.
// Variante del anterior con el override `incluirInteresMes` activo. Existe porque el
// documento cambia de forma: aparece un paso "por adelantado" y un rubro propio, y el
// recibo NO debe llamar "vencida" a una cuota que aun no vence. En la prueba real que
// destapo el defecto, un cobro del 3 de sept declaraba atrasada una cuota del 19.
function cobroConInteresMes(loan, arrPays) {
  const esUSD = loan.moneda === 'USD';
  const cob = S.cobrableTotal(loan, arrPays);
  if (!(cob.interesMes > 0)) {
    abortar('cobroConInteresMes(' + loan.id + '): el credito no tiene interes del mes por cobrar. ' +
            'Sin eso este caso no ejercita nada: elegi otro prestamo.');
  }
  const objetivo = Math.round(cob.mora + cob.interesMes + Math.max(100000, cob.abonable * 0.2));
  const plan = S.planCascada(loan, arrPays, esUSD
    ? { obligacionUSD: Math.round(objetivo / loan.trmAcordada * 100) / 100,
        cajaCOP: Math.round(objetivo * 0.96), obligacionCOP: 0 }
    : { obligacionCOP: objetivo, cajaCOP: objetivo, obligacionUSD: 0 },
    { incluirInteresMes: true });
  if (!plan.ok || !plan.pasos.some(p => p.esInteresMes)) {
    abortar('cobroConInteresMes(' + loan.id + '): el plan no incluyo el paso del interes del mes (' +
            (plan.error || 'sin error') + ').');
  }
  const lp = arrPays.filter(p => p.prestamoId === loan.id);
  const pend = lp.filter(p => p.id.indexOf('-ab-') === -1 && p.estadoPago === 'Pendiente')
                 .sort((a, b) => a.cuotaN - b.cuotaN);
  return {
    fecha: '2026-07-20', pasos: plan.pasos, observaciones: 'Cobro con interes del mes',
    pre: { saldoCaja: S.saldoConCaja(loan, lp), cuota: pend.length ? pend[0].cuotaTotal : 0 },
  };
}

// La Propuesta de Abono necesita, ademas del plan, la PROYECCION que el modal dibuja:
// el preview del cronograma y el total por pagar. Se arma con los mismos helpers
// (`previewRecalculo`, `filasPreview`, `proyeccionCobro`), que es lo que el modal usa.
function propuestaDe(loan, arrPays) {
  const cob = S.cobrableTotal(loan, arrPays);
  const esUSD = loan.moneda === 'USD';
  const objetivo = Math.round(cob.mora + Math.max(100000, cob.abonable * 0.3));
  const plan = S.planCascada(loan, arrPays, esUSD
    ? { obligacionUSD: Math.round(objetivo / loan.trmAcordada * 100) / 100,
        cajaCOP: Math.round(objetivo * 0.97), obligacionCOP: 0 }
    : { obligacionCOP: objetivo, cajaCOP: objetivo, obligacionUSD: 0 }, {});
  if (!plan.ok || !plan.pasos.some(p => p.tipo === 'abono')) {
    abortar('propuestaDe(' + loan.id + '): el plan no produjo abono (' + (plan.error || 'sin error') +
            '). Sin abono no hay cronograma proyectado y el caso no probaria nada.');
  }
  const lp = arrPays.filter(p => p.prestamoId === loan.id);
  const pend = lp.filter(p => p.id.indexOf('-ab-') === -1 && p.estadoPago === 'Pendiente')
                 .sort((a, b) => a.cuotaN - b.cuotaN);
  const nAct = Math.max(0, (+loan.plazoMeses || 0) - plan.ctx.regularConsumed);
  const r = S._tasaPeriodo((+loan.tasaMensual || 0) / 100, loan.frecuencia || 'Mensual');
  const pv = S.previewRecalculo(plan.saldoTrasCascada, r, nAct, 'mantener', null);
  const filas = S.filasPreview(plan.saldoTrasCascada, r, pv.nCuotas, false, pv.cuota);
  filas.forEach((f, i) => { f.cuotaN = plan.ctx.regularConsumed + 1 + i;
                            f.fecha = pend[i] ? pend[i].fechaPago : null; });
  const proy = S.proyeccionCobro(loan, arrPays, plan, filas, pend);
  return {
    fecha: '2026-07-20', plan,
    cajaCOP: esUSD ? Math.round(objetivo * 0.97) : objetivo,
    proyeccion: { filas, n: pv.nCuotas, saldado: false,
                  totalAntes: proy.totalAntes, totalDespues: proy.totalDespues,
                  pendAntes: proy.pendAntes, pendDespues: proy.pendDespues,
                  abonadoProxima: proy.abonadoProxima,
                  capitalAntes: proy.capitalAntes, capitalDespues: proy.capitalDespues,
                  cuotaAntes: pend.length ? Math.round(pend[0].cuotaTotal) : 0 },
  };
}

// Variante con el interes del mes adelantado: es la UNICA forma de que la cuota proyectada
// quede con dinero encima, que es lo que dispara la sub-linea de la tabla. Sin este caso, esa
// rama no la ejercitaba nadie (verificado: la suite quedaba verde con la sub-linea intacta).
function propuestaConInteresMes(loan, arrPays, modo, valor) {
  const cob = S.cobrableTotal(loan, arrPays);
  if (!(cob.interesMes > 0 && cob.abonable > 0)) {
    abortar('propuestaConInteresMes(' + loan.id + '): el credito no tiene interes del mes y ' +
            'capital amortizable a la vez. Sin las dos cosas no hay abono NI sub-linea.');
  }
  const esUSD = loan.moneda === 'USD';
  const objetivo = Math.round(cob.mora + cob.interesMes + Math.max(100000, cob.abonable * 0.25));
  const plan = S.planCascada(loan, arrPays, esUSD
    ? { obligacionUSD: Math.round(objetivo / loan.trmAcordada * 100) / 100,
        cajaCOP: Math.round(objetivo * 0.97), obligacionCOP: 0 }
    : { obligacionCOP: objetivo, cajaCOP: objetivo, obligacionUSD: 0 },
    { incluirInteresMes: true });
  if (!plan.ok || !plan.pasos.some(p => p.esInteresMes) || !plan.pasos.some(p => p.tipo === 'abono')) {
    abortar('propuestaConInteresMes(' + loan.id + '): el plan necesita el paso del interes del ' +
            'mes Y un abono (' + (plan.error || 'sin error') + ').');
  }
  const lp = arrPays.filter(p => p.prestamoId === loan.id);
  const pend = lp.filter(p => p.id.indexOf('-ab-') === -1 && p.estadoPago === 'Pendiente')
                 .sort((a, b) => a.cuotaN - b.cuotaN);
  const nAct = Math.max(0, (+loan.plazoMeses || 0) - plan.ctx.regularConsumed);
  const r = S._tasaPeriodo((+loan.tasaMensual || 0) / 100, loan.frecuencia || 'Mensual');
  const pv = S.previewRecalculo(plan.saldoTrasCascada, r, nAct, modo || 'mantener',
                                (modo === 'modificarPlazo' || modo === 'fijarCuota') ? valor : null);
  const filas = S.filasPreview(plan.saldoTrasCascada, r, pv.nCuotas, false, pv.cuota);
  filas.forEach((f, i) => { f.cuotaN = plan.ctx.regularConsumed + 1 + i;
                            f.fecha = pend[i] ? pend[i].fechaPago : null; });
  const proy = S.proyeccionCobro(loan, arrPays, plan, filas, pend);
  if (!(Math.round(proy.abonadoProxima || 0) > 0)) {
    abortar('propuestaConInteresMes(' + loan.id + '): la proxima cuota no quedo con abono ' +
            'encima, que es justo lo que este caso viene a fijar.');
  }
  return {
    fecha: '2026-07-20', plan,
    cajaCOP: esUSD ? Math.round(objetivo * 0.97) : objetivo,
    proyeccion: { filas, n: pv.nCuotas, saldado: false,
                  totalAntes: proy.totalAntes, totalDespues: proy.totalDespues,
                  pendAntes: proy.pendAntes, pendDespues: proy.pendDespues,
                  abonadoProxima: proy.abonadoProxima, moraTras: proy.moraTras,
                  capitalAntes: proy.capitalAntes, capitalDespues: proy.capitalDespues,
                  cuotaAntes: pend.length ? Math.round(pend[0].cuotaTotal) : 0 },
  };
}

function cobroDe(loan, arrPays) {
  const esUSD = loan.moneda === 'USD';
  const cob = S.cobrableTotal(loan, arrPays);
  const objetivo = Math.round(cob.mora + Math.min(cob.abonable, Math.max(100000, cob.abonable * 0.2)));
  const plan = S.planCascada(loan, arrPays, esUSD
    ? { obligacionUSD: Math.round(objetivo / loan.trmAcordada * 100) / 100,
        cajaCOP: Math.round(objetivo * 0.96), obligacionCOP: 0 }
    : { obligacionCOP: objetivo, cajaCOP: objetivo, obligacionUSD: 0 });
  if (!plan.ok || !plan.pasos.length) {
    abortar('cobroDe(' + loan.id + '): planCascada no produjo pasos (' + (plan.error || 'sin error') + '). ' +
            'Los datos del fixture cambiaron: elegi otro prestamo para el caso del Recibo de Cobro.');
  }
  const lp = arrPays.filter(p => p.prestamoId === loan.id);
  const pend = lp.filter(p => p.id.indexOf('-ab-') === -1 && p.estadoPago === 'Pendiente')
                 .sort((a, b) => a.cuotaN - b.cuotaN);
  return {
    fecha: '2026-07-20', pasos: plan.pasos, observaciones: 'Cobro de prueba',
    pre: { saldoCaja: S.saldoConCaja(loan, lp), cuota: pend.length ? pend[0].cuotaTotal : 0 },
  };
}

// ── Definicion de los casos ──────────────────────────────────────────────────────────────
//
// `celdas`: cuantas celdas debe tener CADA <tr> del documento (contando colspan).
//           null = el documento no lleva tablas y no debe haber ningun <tr>.
//           [a, b] = tablas de anchos distintos: cada fila tiene a o b celdas.
// `contiene`: literales que DEBEN aparecer. Son la prueba de que el caso ejercito de verdad
//           la rama que dice ejercitar (un caso "USD" que no imprime dolares no cubre nada).

// Estado para el caso HERO: UNA sola cuota viva con un parcial encima que ya cubrio su
// interes. Se construye sobre una copia profunda (la BD y los demas casos no se tocan)
// marcando como Pagadas todas las cuotas regulares menos la ultima.
const LOAN_HERO = '1782151590658w66y';
const paysHero = JSON.parse(JSON.stringify(pays));
(function () {
  const reg = paysHero.filter(p => p.prestamoId === LOAN_HERO && p.id.indexOf('-ab-') === -1)
                      .sort((a, b) => a.cuotaN - b.cuotaN);
  if (reg.length < 2) {
    abortar(`El prestamo ${LOAN_HERO} ya no tiene 2+ cuotas regulares para armar el caso HERO.`);
  }
  const ultima = reg[reg.length - 1];
  reg.slice(0, -1).forEach(p => {
    p.estadoPago = 'Pagado';
    p.partialPaid = p.cuotaTotal;
    p.fechaRecaudo = p.fechaPago;
    p.montoCOPRecibido = p.cuotaTotal;
    p.recibos = JSON.stringify([{ fecha: p.fechaPago, cop: Math.round(p.cuotaTotal) }]);
  });
  // El parcial tiene que SUPERAR el interes del periodo: por debajo, `imputarCobros` no
  // llega a capital, el saldo no se mueve y la identidad que dispara el hero no se cumple.
  const abono = Math.round(ultima.interesPeriodo * 1.4);
  ultima.estadoPago = 'Pendiente';
  ultima.partialPaid = abono;
  ultima.montoCOPRecibido = abono;
  ultima.fechaRecaudo = null;
  ultima.recibos = JSON.stringify([{ fecha: '2026-07-28', cop: abono }]);
})();

// Los prestamos de la unificacion (los activos de dos deudores del fixture con varios creditos).
const UNIF_BRUNO = ['1773656401497', '1773656997026zqmp', '1782872189716p6cz'];
const UNIF_GABRIELA = ['1773657323435hkkb', '1782151590658w66y'];
const unifLoans = ids => ids.map(id => L(id));

// La condonacion EN MEMORIA, con el reparto del modal (planCondonacion + aplicarCondonacion; la suite
// condonacion fija que el endpoint reparte igual). Devuelve lo que la app le pasa a la constancia:
// el prestamo y sus cuotas YA condonados y `cond` (la respuesta del endpoint + la foto de antes).
function condonarEnMemoria(id, monto, hasta, obs) {
  const L0 = L(id);
  const lp = pays.filter(p => p.prestamoId === id).map(p => p.estadoPago === 'Pendiente' && p.fechaPago < hasta && S.esCuotaRegular(p)
    ? Object.assign({}, p, { estadoPago: 'En Mora' }) : p);
  if (S.esDiario(L0)) {
    const pend = Math.round(S.estadoDiario(L0, lp, hasta).interesPendiente);
    const c = monto == null ? pend : monto;
    return { loan: Object.assign({}, L0, { interesesCondonados: Math.round(+L0.interesesCondonados || 0) + c }), pays: lp,
      cond: { fecha: hasta, condonado: c, cuotas: [], observaciones: obs || '', pre: { loan: L0, pays: lp } } };
  }
  const plan = S.planCondonacion(lp.filter(p => p.estadoPago === 'En Mora' && S.esCuotaRegular(p)), monto);
  return { loan: Object.assign({}, L0, { interesesCondonados: Math.round(+L0.interesesCondonados || 0) + plan.condonado }),
    pays: S.aplicarCondonacion(lp, plan),
    cond: { fecha: hasta, condonado: plan.condonado, observaciones: obs || '', pre: { loan: L0, pays: lp },
      cuotas: plan.filas.filter(f => f.condonar > 0).map(f => ({ id: f.p.id, cuotaN: f.p.cuotaN, condonado: f.condonar, parcial: f.parcial, quedaDebiendo: f.quedaDebiendo })) } };
}
const CONDONAR_INT = '1773655076017';        // solo intereses, cuotas de $300.000, 5 vencidas al 31-jul
const CONDONAR_USD = '1782151590658w66y';    // C+I en dolares con una cuota vencida (interes + capital)
const CASOS = [
  // ── generateCronogramaPDF — 4 modalidades, COP y USD, mora, abono, parcial ────────────
  { nombre: 'crono-capint-cop-abono', gen: 'generateCronogramaPDF', tema: 'light', celdas: 7,
    entrada: () => ({ loanId: '1776205975507jkph', tema: 'light', dark: false }),
    ejecutar: () => S.generateCronogramaPDF(L('1776205975507jkph'), pays, temaOscuro()),
    contiene: ['badge-abono', 'ABONOS', 'Capital + Intereses', 'Valor de liquidación'],
    // Sin la opcion (3.1.0) el pie sigue siendo el de siempre: ni el interes del mes ni una
    // fecha de vigencia. Si alguno aparece, la opcion se filtro al camino por defecto.
    noContiene: ['interés de la cuota', 'por adelantado', 'Válido hasta', 'Valor calculado al'] },

  { nombre: 'crono-capint-usd-mora', gen: 'generateCronogramaPDF', tema: 'dark', celdas: 7,
    entrada: () => ({ loanId: '1782151590658w66y', tema: 'dark', dark: true }),
    ejecutar: () => S.generateCronogramaPDF(L('1782151590658w66y'), pays, temaOscuro()),
    // Rediseño v4: con la app en tema oscuro, el oscuro de la app (el #0d1117 viejo ya no aparece).
    contiene: ['badge-mora', 'USD $', '--r-bg:#000000'],
    noContiene: ['#0d1117'] },

  { nombre: 'crono-intereses-cop-mora', gen: 'generateCronogramaPDF', tema: 'light', celdas: 7,
    entrada: () => ({ loanId: '1773655076017', tema: 'light', dark: false }),
    ejecutar: () => S.generateCronogramaPDF(L('1773655076017'), pays, temaOscuro()),
    contiene: ['INTERESES PAGADOS', 'plazo indefinido'] },

  { nombre: 'crono-prestamo-cop', gen: 'generateCronogramaPDF', tema: 'light', celdas: 7,
    entrada: () => ({ loanId: '1782442889816wjhf', tema: 'light', dark: false }),
    ejecutar: () => S.generateCronogramaPDF(L('1782442889816wjhf'), pays, temaOscuro()),
    contiene: ['>Préstamo sin interés</span>'] },

  { nombre: 'crono-pagounico-usd', gen: 'generateCronogramaPDF', tema: 'dark', celdas: 7,
    entrada: () => ({ loanId: '1784667444678qsmr', tema: 'dark', dark: true }),
    ejecutar: () => S.generateCronogramaPDF(L('1784667444678qsmr'), pays, temaOscuro()),
    contiene: ['ganancia pactada', 'Pago único'] },

  { nombre: 'crono-capint-cop-parcial', gen: 'generateCronogramaPDF', tema: 'light', celdas: 7,
    entrada: () => ({ loanId: LOAN_PARCIAL, parcial: true, tema: 'light', dark: false }),
    ejecutar: () => S.generateCronogramaPDF(L(LOAN_PARCIAL), paysParcial, temaOscuro()),
    contiene: ['badge-parcial', 'Abonado'] },

  // ── 3.1.0 — el valor de liquidacion con el interes del mes en curso ──────────────────
  // La misma decision que la casilla de Liquidar deuda, tomada en CronogramaPdfModal. Las
  // cifras van literales: capital 2.885.494 + interes del mes 215.177 = 3.100.671, valido
  // hasta la proxima cuota (14-ago, sale de las filas guardadas). Es el aserto que se pone
  // rojo si la opcion deja de viajar hasta `computeLiquidacion`.
  { nombre: 'crono-capint-cop-con-mes', gen: 'generateCronogramaPDF', tema: 'light', celdas: 7,
    entrada: () => ({ loanId: '1776205975507jkph', tema: 'light', dark: false, incluyeProxMes: true }),
    ejecutar: () => S.generateCronogramaPDF(L('1776205975507jkph'), pays, temaOscuro(), { incluyeProxMes: true }),
    contiene: ['Valor de liquidación', 'interés de la cuota 4 (del 14 jul al 14 ago)', '215.177', '3.100.671',
               'Válido hasta el 14 de ago de 2026'],
    noContiene: ['Valor calculado al', 'en curso'] },

  // El mismo pie en dolares y en oscuro, sobre un credito CON mora: la linea del interes se
  // suma DETRAS de la mora, y la vigencia es la de su propia proxima cuota (19-ago). El interes es el de
  // esa cuota, USD 81,86 (Bug #107): hasta 4.3.4 salia USD 105,24, la tasa sobre TODO el capital,
  // incluido el de la cuota vencida, que ya no genera interes.
  { nombre: 'crono-capint-usd-con-mes', gen: 'generateCronogramaPDF', tema: 'dark', celdas: 7,
    entrada: () => ({ loanId: '1782151590658w66y', tema: 'dark', dark: true, incluyeProxMes: true }),
    ejecutar: () => S.generateCronogramaPDF(L('1782151590658w66y'), pays, temaOscuro(), { incluyeProxMes: true }),
    contiene: ['+ mora ', 'interés de la cuota 3 (del 19 jul al 19 ago) USD $81.86', 'USD $1,513.99', 'Válido hasta el 19 de ago de 2026', '--r-bg:#000000'],
    noContiene: ['#0d1117', 'USD $1,537.37'] },

  // ── generateReportePrestamosPDF — cartera completa, ambos temas ───────────────────────
  { nombre: 'reporte-activos-claro', gen: 'generateReportePrestamosPDF', tema: 'light', celdas: 8,
    entrada: () => ({ todos: true, tema: 'light', dark: false }),
    ejecutar: () => S.generateReportePrestamosPDF(loans, pays, temaOscuro()),
    contiene: ['Capital total en la calle', 'Referencia de estados', 'mora-sub', 'Total consolidado en pesos'] },

  // Este caso es el unico que ejercita `saldoMora`/`saldoMoraUSD`: los parciales inyectados
  // sobre cuotas EN MORA hacen que las sub-filas rojas anoten "abonado X de Y" y que tanto el
  // total vencido como su equivalente en dolares descuenten lo ya recibido.
  { nombre: 'reporte-activos-oscuro-parcial', gen: 'generateReportePrestamosPDF', tema: 'dark', celdas: 8,
    entrada: () => ({ todos: true, parcial: true, tema: 'dark', dark: true }),
    ejecutar: () => S.generateReportePrestamosPDF(loans, paysParcial, temaOscuro()),
    contiene: ['Capital total en la calle', '--r-bg:#000000', 'abonado ', ' + USD $', 'pesos y dólares por separado', 'Total consolidado en pesos'],
    noContiene: ['Incluye', '#0d1117'] },

  // ── El recibo del boton "Pagó" (2026-12-11): el del cobro, con UN paso (ver `pagoBoton`) ─────
  // Una cuota pagada el dia que vence: "vence el", no "venció", y la puntualidad.
  { nombre: 'pago-boton-completo-cop', gen: 'generateReciboCobro', tema: 'light', celdas: [3, 4, 5],
    entrada: () => ({ loanId: '1776205975507jkph', cuotaN: 4, cop: 393610, usd: 0, fecha: '2026-08-14', boton: true, tema: 'light' }),
    ejecutar: () => reciboBoton(pays, '1776205975507jkph', 4, '2026-08-14', 393610, 0),
    contiene: ['Recibo de pago', 'Cuota 4 · saldada', 'vence el 14 de agosto', 'Pagaste a tiempo', 'Intereses', 'Capital',
               // 2026-12-11 (version B del PO): que fue el pago, el avance, los tres caminos y las proximas cuotas.
               'Pago de tu cuota 4 de 14', 'Avance de tu préstamo', 'Llevas <b>4 de 14 cuotas</b> pagadas', 'Lo que te falta por pagar',
               'Si sigues con tus cuotas', 'Para cancelar todo hoy', 'solo tu capital pendiente', 'menos que si sigues con tus cuotas', 'Tus próximas cuotas', 'cada mes pagas menos intereses'],
    noContiene: ['venció el 14', 'Quedaste al día', 'Te falta por pagar', 'Así quedó tu crédito'] },

  // Un pago parcial sobre una cuota que ya traia otro: lo que falta y que todo fue a capital.
  { nombre: 'pago-boton-parcial-cop', gen: 'generateReciboCobro', tema: 'light', celdas: [3, 4, 5],
    entrada: () => ({ loanId: LOAN_PARCIAL, cuotaN: 3, cop: 100000, previo: 300000, parcial: true, boton: true, tema: 'light' }),
    ejecutar: () => reciboBoton(paysParcial, LOAN_PARCIAL, 3, '2026-07-31', 100000, 0),
    contiene: ['Cuota 3 · en parte', 'te faltan', 'Abono a tu cuota 3 de 10', 'Lo que te falta por pagar', 'ya abonaste', 'Tus próximas cuotas'],
    noContiene: ['Pagaste a tiempo', 'Cuota 3 · saldada', 'Así quedó tu crédito'] },

  // Cuota USD En Mora cobrada con MENOS pesos de los proyectados (TRM del dia por debajo de la
  // pactada): los dolares la cubren, asi que se salda (Bug #23), y el papel dice el retraso.
  { nombre: 'pago-boton-usd-oscuro', gen: 'generateReciboCobro', tema: 'dark', celdas: [3, 4, 5],
    entrada: () => ({ loanId: '1782151590658w66y', cuotaN: 2, cop: 1272258, usd: 400, boton: true, tema: 'dark' }),
    ejecutar: () => reciboBoton(pays, '1782151590658w66y', 2, '2026-07-31', 1272258, 400),
    datos: () => pagoBoton(pays, '1782151590658w66y', 2, '2026-07-31', 1272258, 400).pays,
    contiene: ['USD $400.00', 'Cuota 2 · saldada', 'venció el 19 de julio', '12 días de retraso', 'Quedaste al día', '--r-bg:#000000',
               'Pago de tu cuota 2 de 5', 'Si sigues con tus cuotas', 'Para cancelar todo hoy'],
    noContiene: ['Pagaste a tiempo'] },

  // Un PAGO UNICO no tiene cuotas: "Pago único", sin la columna Cuota, y lo que falta es lo que falta
  // para terminar el prestamo (pedido del PO sobre el pago parcial real que destapo el caso).
  { nombre: 'pago-boton-pago-unico-usd', gen: 'generateReciboCobro', tema: 'light', celdas: [3, 4, 5],
    entrada: () => ({ loanId: '1784667444678qsmr', cuotaN: 1, cop: 370935, usd: 120, fecha: '2026-08-07', boton: true, tema: 'light' }),
    ejecutar: () => reciboBoton(pays, '1784667444678qsmr', 1, '2026-08-07', 370935, 120),
    datos: () => pagoBoton(pays, '1784667444678qsmr', 1, '2026-08-07', 370935, 120).pays,
    contiene: ['Pago único · en parte', 'te faltan USD $130.00', 'terminar de pagar tu préstamo', 'Atraso', '6 días',
               'Abono de tu préstamo de pago único', 'Has devuelto'],
    // Un pago unico no tiene cuotas ni "cancelar hoy" (su ganancia es pactada).
    noContiene: ['Cuota 1', '<th>Cuota</th>', 'Total vencido', 'Para ponerte al día', 'Si sigues con tus cuotas', 'Para cancelar todo hoy',
                 'Tus próximas cuotas', 'cuotas pagadas'] },

  // ── generateFacturaCobro — mora / hoy / proximo, USD, transitoria y parcial ───────────
  { nombre: 'factura-mora-cop', gen: 'generateFacturaCobro', tema: 'light', celdas: null,
    entrada: () => ({ loanId: '1773655076017', cuotaN: 4, tema: 'light' }),
    ejecutar: () => S.generateFacturaCobro(cuota('1773655076017', 4), L('1773655076017'),
                                           pays, config.datos_pago, {}),
    contiene: ['Aviso de mora', 'Cómo pagar', 'FC-', 'Cuota #4', 'Desglose de la cuota', 'Valor de la cuota'] },

  { nombre: 'factura-usd-mora', gen: 'generateFacturaCobro', tema: 'dark', celdas: null,
    entrada: () => ({ loanId: '1782151590658w66y', cuotaN: 2, tema: 'dark' }),
    ejecutar: () => S.generateFacturaCobro(cuota('1782151590658w66y', 2), L('1782151590658w66y'),
                                           pays, config.datos_pago, {}),
    contiene: ['Aviso de mora', 'USD $', '--r-bg:#000000'] },

  { nombre: 'factura-hoy-pagounico', gen: 'generateFacturaCobro', tema: 'light', celdas: null,
    entrada: () => ({ loanId: '1783874778375ziu4', cuotaN: 1, tema: 'light' }),
    ejecutar: () => S.generateFacturaCobro(cuota('1783874778375ziu4', 1), L('1783874778375ziu4'),
                                           pays, config.datos_pago, {}),
    // 2026-12-11 (decision del PO): un prestamo de una sola cuota se cobra como «Pago único».
    contiene: ['Recordatorio', 'HOY', 'Pago único', 'Desglose del pago', 'Valor del pago', 'el día de tu pago', 'este pago vence'],
    noContiene: ['Cuota #', 'esta cuota', 'tu cuota'] },

  { nombre: 'factura-transitoria-proxima', gen: 'generateFacturaCobro', tema: 'light', celdas: null,
    entrada: () => ({ loanId: '1782872189716p6cz', cuotaN: 1, tema: 'light' }),
    ejecutar: () => S.generateFacturaCobro(cuota('1782872189716p6cz', 1), L('1782872189716p6cz'),
                                           pays, config.datos_pago, {}),
    contiene: ['Aviso de próximo vencimiento', 'Cuota Transitoria', 'Interés prorrateado'] },

  { nombre: 'factura-parcial-cop', gen: 'generateFacturaCobro', tema: 'light', celdas: null,
    entrada: () => ({ loanId: LOAN_PARCIAL, cuotaN: 3, parcial: true, tema: 'light' }),
    ejecutar: () => S.generateFacturaCobro(cuota(LOAN_PARCIAL, 3, paysParcial), L(LOAN_PARCIAL),
                                           paysParcial, config.datos_pago, {}),
    contiene: ['Desglose de lo que falta', 'Ya abonaste', 'Total pendiente'] },

  // ── generateReciboCobro — el RECIBO DE PAGO de un cobro en cascada ─────────────────────
  // post-4.1.6 (opcion A del PO sobre un prototipo con su cobro real): la gemela de la Propuesta.
  // Una cifra protagonista (lo que entro), "Como se aplico tu pago" en una TABLA (una fila por
  // movimiento, sin fila de total y sin columnas vacias), "Asi quedo tu credito" en tarjetas con
  // el valor de antes (capital, tu proxima cuota, lo que te falta), notas (al dia, ponerte al dia,
  // congelado) y la tabla de lo vencido (3 columnas). Golden RE-ESTABLECIDOS a proposito.
  // Los pasos se construyen con `planCascada` REAL sobre los datos del fixture: escribirlos a
  // mano fijaria una forma que podria dejar de ser la que el orquestador produce.
  // Que lo declarado cuadre al peso con el motor lo fijan las secciones G, H y J de
  // `cascada-cobro`, contra el server real.
  { nombre: 'cobro-cascada-usd-oscuro', gen: 'generateReciboCobro', tema: 'dark', celdas: [3, 4, 5],
    entrada: () => ({ loanId: '1782151590658w66y', cascada: true, tema: 'dark', dark: true }),
    ejecutar: () => S.generateReciboCobro(L('1782151590658w66y'), pays,
      cobroDe(L('1782151590658w66y'), pays)),
    // Solo dolares (3.7.0: sin la caja del dia en pesos ni la TRM debajo); mora + abono = dos frases
    // y la nota del orden de imputacion. El recibo viejo repetia la cifra en "Total aplicado": ya no existe.
    // Rediseño v4: con la app en tema oscuro, el oscuro de la app (el #0d1117 viejo ya no aparece).
    contiene: ['Recibo de pago', 'Recibimos tu pago', 'Cómo se aplicó tu pago', 'primero lo vencido, luego el capital',
               '· saldada', 'Abono a capital', 'class="r-a"', 'USD $', 'RC-', '--r-bg:#000000', 'Lo que te falta por pagar',
               'Si sigues con tus cuotas', 'Para cancelar todo hoy', 'Avance de tu préstamo', 'Tu próxima cuota', 'Para ponerte al día',
               'Lo que está vencido', 'Atraso', 'r-tar'],
    // post-4.1.6: la tabla de lo vencido lleva SOLO lo vencido; sin frases ni la barra del credito.
    noContiene: ['Total aplicado', 'TOTAL RECIBIDO', 'Intereses vencidos', 'Equivalen a', 'TRM', '#0d1117',
                 'Tus cuotas', 'Por vencer', 'Total por pagar', 'Así va tu crédito', 'De eso, capital', 'Saldamos', 'Cómo se imputa',
                 // Con cuotas vencidas manda su tabla: las proximas cuotas no se listan.
                 'Tus próximas cuotas', 'Te falta por pagar'] },

  // ── generatePropuestaAbono — el papel que se manda ANTES de cobrar ────────────────────
  // Lo que este caso fija: que el documento NO se presente como comprobante. Un papel con
  // el membrete de la app y cifras exactas que dijera "recibido" seria un registro falso
  // de dinero que nunca entro.
  { nombre: 'propuesta-usd-oscuro', gen: 'generatePropuestaAbono', tema: 'dark', celdas: [4, 6],
    entrada: () => ({ loanId: '1782151590658w66y', propuesta: true, tema: 'dark', dark: true }),
    ejecutar: () => S.generatePropuestaAbono(L('1782151590658w66y'), pays,
      propuestaDe(L('1782151590658w66y'), pays)),
    // post-4.1.6 (opcion A del PO): el monto va UNA vez (el titular) y el capital de antes se dice
    // en letra pequena, nunca tachado; sin el panel de rubros ni su total.
    contiene: ['Propuesta de abono', 'Si abonas', 'Cómo se aplicaría',
               'Así quedaría tu crédito', 'Si sigues con tus cuotas', 'Tu próxima cuota', 'Así quedarían tus cuotas',
               'no un comprobante', 'PA-', '--r-bg:#000000', 'r-tar'],
    noContiene: ['TOTAL RECIBIDO', 'Total recibido', 'certifica', 'Recibido el', 'line-through',
                 'Total que se aplicaría', 'Abono extraordinario'] },

  { nombre: 'propuesta-cop-claro', gen: 'generatePropuestaAbono', tema: 'light', celdas: [4, 6],
    entrada: () => ({ loanId: '1773655076017', propuesta: true, tema: 'light', dark: false }),
    ejecutar: () => S.generatePropuestaAbono(L('1773655076017'), pays,
      propuestaDe(L('1773655076017'), pays)),
    // En `Intereses` la Propuesta ya no titula un total: sus cuotas son de puro interes y
    // el capital vence fuera del cronograma. Este caso llego a emitir "Quedaria un solo
    // pago de 2.310.000" sobre un capital de 3.000.000, el mismo defecto que el recibo
    // cierra con su gate. Es inalcanzable desde la UI (el preview solo existe en C+I) pero
    // este arnes SI lo alcanza, asi que el gate vive en el generador y se fija aqui.
    // post-4.1.6: en `Intereses` lo que cambia es el interes de cada mes (y no hay cronograma: el
    // preview solo existe en C+I, asi que unas filas amortizadas describirian un credito que no existe).
    contiene: ['Propuesta de abono', 'Si abonas', 'Interés de cada mes', 'no un comprobante'],
    noContiene: ['TOTAL RECIBIDO', 'certifica', 'Si sigues con tus cuotas', 'Te faltaría por pagar', 'Quedaría un solo pago',
                 'Así quedarían tus cuotas', 'line-through'] },

  // La fila que YA TRAE DINERO ADENTRO lo dice en una sub-linea. Sin ella, el encabezado
  // anunciaba "a pagar 144.59" y la primera fila mostraba "500.00" para la MISMA fecha, sin
  // nada que las uniera: el lector concluia que el papel se contradice. `VALOR CUOTA` sigue
  // siendo la cuota entera porque es lo que sostiene la identidad con INTERES y ABONO A
  // CAPITAL; el neto va aparte. Y el titular ya no repite la resta: la explica la tabla.
  { nombre: 'propuesta-con-interes-adelantado', gen: 'generatePropuestaAbono', tema: 'light', celdas: [4, 6],
    entrada: () => ({ loanId: '1782151590658w66y', propuesta: true, interesMes: true, tema: 'light', dark: false }),
    ejecutar: () => S.generatePropuestaAbono(L('1782151590658w66y'), pays,
      propuestaConInteresMes(L('1782151590658w66y'), pays)),
    contiene: ['pa-ab', 'esta cuota quedaría con', 'a pagar', 'Así quedarían tus cuotas',
               'por adelantado', 'no un comprobante'],
    // El titular no vuelve a explicar la resta que la sub-linea ya explico.
    // 'ya abonado' es la frase exacta que llevaba el titular; 'menos' a secas seria un
    // aserto fragil, esa palabra puede aparecer en cualquier copy futuro sin ser el defecto.
    noContiene: ['ya abonado'] },

  // El HERO de la Propuesta: con UNA sola cuota proyectada el total y el proximo pago son
  // el mismo numero y las tarjetas colapsan en una. Su titular NO repite la resta —la
  // explica la sub-linea de la fila, que aqui tambien esta— y solo lleva la fecha.
  { nombre: 'propuesta-hero-un-solo-pago', gen: 'generatePropuestaAbono', tema: 'light', celdas: [4, 6],
    entrada: () => ({ loanId: '1782151590658w66y', propuesta: true, hero: true, tema: 'light', dark: false }),
    ejecutar: () => S.generatePropuestaAbono(L('1782151590658w66y'), pays,
      propuestaConInteresMes(L('1782151590658w66y'), pays, 'modificarPlazo', 1)),
    contiene: ['Quedaría un solo pago', 'esta cuota quedaría con', 'a pagar'],
    // Lo que el titular dejo de decir, porque la tabla ya lo dice; y ninguna tarjeta repite su cifra.
    noContiene: ['ya abonado', 'Si sigues con tus cuotas', 'Te faltaría por pagar', 'Tu próxima cuota'] },

  // El override `incluirInteresMes`: el paso se dice en otro tiempo verbal ("Adelantamos el
  // interes de tu cuota del..., que aun no vence") y su importe lleva su propia clase. Una
  // prueba real del PO destapo que el recibo viejo llamaba "vencida" a una cuota del 19 en un
  // cobro del 3.
  { nombre: 'cobro-con-interes-del-mes', gen: 'generateReciboCobro', tema: 'dark', celdas: [3, 4, 5],
    entrada: () => ({ loanId: '1782151590658w66y', cascada: 'interesMes', tema: 'dark', dark: true }),
    ejecutar: () => S.generateReciboCobro(L('1782151590658w66y'), pays,
      cobroConInteresMes(L('1782151590658w66y'), pays)),
    contiene: ['Interés de la cuota', 'por adelantado', 'class="r-m"', 'Lo que está vencido', 'Atraso'],
    noContiene: ['queda debiendo', 'Total aplicado', 'Por vencer', 'Total por pagar', 'aún no vence', 'Tus próximas cuotas'] },

  // Modalidad `Intereses`: varias cuotas vencidas saldadas van en UNA frase, y NO hay "Te falta
  // por pagar": sus cuotas son de puro interes y el capital vence fuera de ellas, asi que la suma
  // anunciaria MENOS deuda de la que hay (medido sobre este credito: 2.700.000 bajo un capital
  // de 3.000.000). Desde post-4.1.6 la tabla es solo lo vencido: sus cuotas por vencer son las 3 que
  // el sistema genera adelante, y sumarlas daba un "Total de estas cuotas" sin sentido.
  { nombre: 'cobro-cascada-cop-intereses', gen: 'generateReciboCobro', tema: 'light', celdas: [3, 4, 5],
    entrada: () => ({ loanId: '1773655076017', cascada: true, tema: 'light', dark: false }),
    ejecutar: () => S.generateReciboCobro(L('1773655076017'), pays,
      cobroDe(L('1773655076017'), pays)),
    contiene: ['· saldada', 'primero lo vencido, luego el capital', 'el capital se devuelve al final', 'Para cancelar todo hoy',
               'tu capital pendiente y los intereses vencidos', 'Tu próxima cuota', 'Lo que está vencido', 'Total vencido'],
    // Solo intereses: ni total de cuotas (anunciaria menos deuda), ni "0 %" devuelto, ni proximas cuotas.
    noContiene: ['Te falta por pagar', 'Si sigues con tus cuotas', 'Total por pagar', 'De eso, capital', 'Total de estas cuotas', 'Por vencer',
                 '(0 %)', 'Tus próximas cuotas'] },

  // Un cobro de UN solo paso: sin mora, la cascada degenera en un abono. Sin numeracion de
  // pasos ni nota de imputacion (no hay nada que repartir), y sin "Para ponerte al dia". Sin nada
  // vencido no hay tabla (post-4.1.6): la proxima esta en "Lo que sigue" y el total en la tarjeta.
  { nombre: 'cobro-un-solo-paso', gen: 'generateReciboCobro', tema: 'light', celdas: [3, 4, 5],
    entrada: () => ({ loanId: '17795544041379obc', cascada: true, unPaso: true, tema: 'light', dark: false }),
    ejecutar: () => S.generateReciboCobro(L('17795544041379obc'), pays,
      cobroDe(L('17795544041379obc'), pays)),
    contiene: ['Abono a capital', 'Tu próxima cuota', 'Si sigues con tus cuotas', 'Lo que te falta por pagar', 'Tus próximas cuotas',
               'Este pago bajó tu capital en'],
    noContiene: ['primero lo vencido', 'Para ponerte al día', 'Lo que está vencido', 'Por vencer', 'Quedaste al día', 'Te falta por pagar'] },

  // Una sola cuota viva con un parcial que ya cubrio su interes: lo que falta por pagar y el
  // capital son EL MISMO numero (es una identidad: cuota - abonado = capital + interes -
  // abonado), y ninguna cifra se repite: queda un solo saldo. La cuota a medias dice lo
  // abonado en "Tu proxima cuota" (sin nada vencido no hay tabla, post-4.1.6). El fixture no tiene
  // un credito en ese estado; se construye en memoria.
  { nombre: 'cobro-hero-un-solo-pago', gen: 'generateReciboCobro', tema: 'light', celdas: [3, 4, 5],
    entrada: () => ({ loanId: LOAN_HERO, hero: true, tema: 'light', dark: false }),
    ejecutar: () => S.generateReciboCobro(L(LOAN_HERO), paysHero, cobroDe(L(LOAN_HERO), paysHero)),
    // post-4.1.6: lo que falta, el capital y la proxima cuota son el MISMO numero: UNA tarjeta.
    contiene: ['Te falta un solo pago', 'ya abonaste'],
    noContiene: ['Te falta por pagar', 'Tu próxima cuota', '<div class="r-tar-l">Capital</div>', 'Para ponerte al día'] },

  // Variante PAZ Y SALVO. Es la unica que se alimenta de un paso sintetico: pdf-render no
  // escribe en la BD. Sin "Lo que sigue", sin credito ni tabla: no queda deuda que anunciar.
  { nombre: 'cobro-paz-y-salvo', gen: 'generateReciboCobro', tema: 'light', celdas: [3, 4, 5],
    entrada: () => ({ loanId: '1773652420812', cascada: true, sintetico: true, tema: 'light', dark: false }),
    ejecutar: () => S.generateReciboCobro(L('1773652420812'), pays, {
      fecha: '2026-07-20', pre: { saldoCaja: 200000, cuota: 0 },
      pasos: [{ tipo: 'abono', obligacionCOP: 200000, obligacionUSD: 0,
                interes: 0, capital: 200000, cajaCOP: 200000 }] }),
    contiene: ['PAZ Y SALVO', 'Paz y salvo', 'cancelada la totalidad', '¡Felicidades'],
    noContiene: ['Te falta por pagar', 'Tus cuotas', 'Lo que está vencido', 'Lo que sigue', 'Así quedó tu crédito',
                 'Avance de tu préstamo', 'Para cancelar todo hoy', 'Tus próximas cuotas'] },

  // ── generateReciboGeneral — el aviso de cobro con toda la deuda de un deudor (3.5.0) ──────
  // El prototipo aprobado por el PO usaba el credito ...jkph del fixture: al 31-jul esta al
  // dia, y al 2-nov (sin pagos nuevos) tiene 3 cuotas vencidas por $1.180.830. `hasta` es un
  // parametro del generador, asi que el corte no depende del reloj congelado.
  { nombre: 'general-un-credito-mora', gen: 'generateReciboGeneral', tema: 'light', celdas: 4,
    entrada: () => ({ loanIds: ['1776205975507jkph'], hasta: '2026-11-02', tema: 'light' }),
    ejecutar: () => S.generateReciboGeneral([L('1776205975507jkph')], pays, config.datos_pago, { hasta: '2026-11-02' }),
    // Post-4.0.0 (punto 4 del PO): "Tu deuda hoy" con sus tres cifras (Vencido · Debes hoy · Si sigues
    // con tus cuotas) reemplaza a "Tus opciones de pago"; las cifras del prototipo no cambiaron.
    contiene: ['Recibo de cobro general', 'Para ponerte al día', '3 cuotas vencidas', 'Tu deuda hoy', 'Si sigues con tus cuotas',
               '<span>-</span><div><b>Debes hoy</b> = capital', 'te ahorrarías', 'Lo que está vencido',
               'de eso, intereses', 'válido hasta el', 'Así va tu crédito', 'abono a capital', 'Cómo pagar', 'no certifica ningún pago', 'CG-'],
    // Sin la casilla no hay linea de "quedar al dia y..." (2026-12-17): lo vencido ya esta arriba.
    noContiene: ['Crédito 1', 'Recibimos tu pago', 'Estás al día', 'Tus opciones de pago', 'LO MÍNIMO', 'periodo en curso', 'por adelantado',
                 'Para quedar al día y', 'adelantar también', 'siguiente pago'] },

  // El mismo recibo CON la casilla del interes por adelantado (2026-12-17): la linea de adelantar dice que
  // cuota es, cuando vence, cuanto interes lleva y cuando seria el pago que sigue.
  { nombre: 'general-un-credito-con-interes', gen: 'generateReciboGeneral', tema: 'light', celdas: 4,
    entrada: () => ({ loanIds: ['1776205975507jkph'], hasta: '2026-11-02', interesMes: true, tema: 'light' }),
    ejecutar: () => S.generateReciboGeneral([L('1776205975507jkph')], pays, config.datos_pago, { hasta: '2026-11-02', interesMes: true }),
    contiene: ['<span>-</span><div>Para quedar al día y adelantar también la cuota ', ' del 14 nov (incluye $', ' de interés): <b>$',
               '</b>; así tu siguiente pago sería el 14 dic.', 'por adelantado', 'válido hasta el 14 nov'],
    noContiene: ['pagar también', 'lo siguiente vence', 'Crédito 1'] },

  // ── Unificacion de prestamos (post-4.0.0): los 3 de Bruno (pesos) y los 2 de Gabriela (dolares).
  { nombre: 'unif-propuesta-repartir', gen: 'generatePropuestaUnificacion', tema: 'light', celdas: [4, 6],
    entrada: () => ({ loanIds: UNIF_BRUNO, hasta: '2026-07-31', opc: 'corrido + repartir, 6 cuotas', tema: 'light' }),
    ejecutar: () => S.generatePropuestaUnificacion(S.planUnificacion(unifLoans(UNIF_BRUNO), pays, '2026-07-31', { corrido: true, nuevo: { plazo: 6 } }), 'Bruno Salgado', {}),
    contiene: ['Propuesta de unificación', 'Si unificamos tus 3 préstamos, pagarías', '6 cuotas de', 'Lo que se uniría', 'Tu préstamo nuevo sería',
               'Así quedaría tu cronograma', 'Cada cuota incluye', 'Esto es una propuesta', 'PU-Br-3107'],
    noContiene: ['Cómo pagar', 'Unificamos tus', 'NaN', 'undefined'] },
  { nombre: 'unif-constancia-primera', gen: 'generateConstanciaUnificacion', tema: 'dark', celdas: [4, 6],
    entrada: () => ({ loanIds: UNIF_BRUNO, hasta: '2026-07-31', opc: 'corrido + primera cuota, 6 cuotas', tema: 'dark' }),
    ejecutar: () => S.generateConstanciaUnificacion(S.planUnificacion(unifLoans(UNIF_BRUNO), pays, '2026-07-31', { corrido: true, destino: 'primera', nuevo: { plazo: 6 } }),
      'Bruno Salgado', { datosPago: config.datos_pago, nuevoId: 'fixture-unif-001' }),
    contiene: ['Constancia de unificación', 'Unificamos tus 3 préstamos: ahora pagas', 'la primera, del', 'La primera cuota incluye los', 'Cómo pagar',
               'quedaron cerrados y unificados', 'UN-Br-001-3107'],
    noContiene: ['Esto es una propuesta', 'NaN', 'undefined'] },
  { nombre: 'unif-propuesta-usd-capital', gen: 'generatePropuestaUnificacion', tema: 'light', celdas: [4, 6],
    entrada: () => ({ loanIds: UNIF_GABRIELA, hasta: '2026-07-31', opc: 'intereses al capital, 8 cuotas', tema: 'light' }),
    ejecutar: () => S.generatePropuestaUnificacion(S.planUnificacion(unifLoans(UNIF_GABRIELA), pays, '2026-07-31', { destino: 'capital', nuevo: { plazo: 8 } }), 'Gabriela Rios', {}),
    contiene: ['Si unificamos tus 2 préstamos, pagarías', 'USD $', 'de intereses que pasan a capital', 'PU-Ga-3107'],
    noContiene: ['NaN', 'undefined'] },

  // La constancia de condonacion (post-4.1.5): el soporte del acuerdo, armado con lo aplicado.
  { nombre: 'condonacion-intereses-parte', gen: 'generateConstanciaCondonacion', tema: 'light', celdas: 6,
    entrada: () => ({ loanIds: [CONDONAR_INT], hasta: '2026-07-31', opc: 'monto 1.000.000 (3 completas y 1 en parte)', tema: 'light' }),
    ejecutar: () => { const c = condonarEnMemoria(CONDONAR_INT, 1000000, '2026-07-31', 'Acuerdo de pago'); return S.generateConstanciaCondonacion(c.loan, c.pays, c.cond); },
    contiene: ['Constancia de condonación', 'Intereses condonados', 'No es un pago', 'Qué se condonó', 'todo el interés de 3 cuotas y parte del de 1 cuota', 'En parte',
               'Así queda tu crédito', 'Lo vencido', 'Debes hoy', 'sin cambios', 'Motivo del acuerdo', 'CD-El-017-3107'],
    noContiene: ['Recibimos', 'Cómo pagar', 'NaN', 'undefined'] },
  { nombre: 'condonacion-capint-usd', gen: 'generateConstanciaCondonacion', tema: 'dark', celdas: 6,
    entrada: () => ({ loanIds: [CONDONAR_USD], hasta: '2026-07-31', opc: 'todo el interes vencido', tema: 'dark' }),
    ejecutar: () => { const c = condonarEnMemoria(CONDONAR_USD, null, '2026-07-31'); return S.generateConstanciaCondonacion(c.loan, c.pays, c.cond); },
    contiene: ['Constancia de condonación', 'USD $', 'Queda el capital', 'CD-Ga-66y-3107'],
    noContiene: ['Motivo del acuerdo', 'NaN', 'undefined'] },
  { nombre: 'condonacion-diario', gen: 'generateConstanciaCondonacion', tema: 'light', celdas: null,
    entrada: () => ({ loanIds: ['fixture-diario-01'], hasta: '2026-08-31', opc: 'la mitad del devengo', tema: 'light' }),
    ejecutar: () => { const pend = Math.round(S.estadoDiario(L('fixture-diario-01'), pays.filter(p => p.prestamoId === 'fixture-diario-01'), '2026-08-31').interesPendiente);
      const c = condonarEnMemoria('fixture-diario-01', Math.floor(pend / 2), '2026-08-31'); return S.generateConstanciaCondonacion(c.loan, c.pays, c.cond); },
    contiene: ['Constancia de condonación', 'Interés devengado', 'Se condonó', 'Queda por pagar', 'CD-Ni--01-3108'],
    noContiene: ['Lo vencido', 'NaN', 'undefined'] },

  { nombre: 'general-al-dia', gen: 'generateReciboGeneral', tema: 'light', celdas: null,
    entrada: () => ({ loanIds: ['1776205975507jkph'], hasta: '2026-07-31', tema: 'light' }),
    ejecutar: () => S.generateReciboGeneral([L('1776205975507jkph')], pays, config.datos_pago, { hasta: '2026-07-31' }),
    contiene: ['Estás al día', 'Tu próxima cuota', 'Puedes adelantar cualquier valor', 'Gracias por estar al día', 'Tu deuda hoy',
               'no tienes cuotas vencidas', 'te ahorrarías'],
    noContiene: ['Lo que está vencido', 'LO MÍNIMO', 'Para ponerte al día', 'Tus opciones de pago'] },

  // VARIOS CREDITOS (decision del PO): el total consolidado arriba y el desglose por credito
  // debajo. La tabla de lo vencido gana la columna del credito (5 celdas) y "Tu deuda hoy" es una
  // tabla de 4 (credito · vencido · debes hoy · si sigues con tus cuotas), con su fila de total.
  { nombre: 'general-varios-usd-oscuro', gen: 'generateReciboGeneral', tema: 'dark', celdas: [4, 5],
    entrada: () => ({ loanIds: ['1773657323435hkkb', '1782151590658w66y'], hasta: '2026-11-02', tema: 'dark' }),
    ejecutar: () => S.generateReciboGeneral([L('1773657323435hkkb'), L('1782151590658w66y')], pays, config.datos_pago, { hasta: '2026-11-02' }),
    // Rediseño v4: con la app en tema oscuro, el oscuro de la app (el #0d1117 viejo ya no aparece).
    contiene: ['Crédito 1', 'Crédito 2', 'en 2 créditos', 'Tu deuda hoy', 'r-deuda', '<td>Total</td>',
               'USD $', '--r-bg:#000000', '-2C-'],
    noContiene: ['Así va tu crédito', '#0d1117', 'Tus opciones de pago', 'Liquidar tus créditos', 'Para quedar al día y'] },

  // `Intereses` con muchas cuotas vencidas: desde post-4.1.5 van TODAS cuota por cuota (hasta
  // entonces las mas viejas se resumian en una fila, "4 a 8 · 5 cuotas", que el cliente no sabia
  // leer), y no hay "lo que falta por pagar" (el capital vence fuera de las cuotas).
  // Corre sobre `paysParcial`, con un abono de 120.000 encima de una cuota vencida: liquidar
  // RESTA lo ya abonado (`computeLiquidacion`), y la tarjeta tiene que explicarlo sin tocar el
  // capital. Sin un parcial, omitir esa resta pasaba la suite en verde (verificado). Desde el 2026-12-17
  // el abono (todo interes, en esta modalidad) baja los "intereses vencidos": la nota parte del capital
  // que imprime el papel y ya no dice "lo ya abonado".
  { nombre: 'general-intereses-resumen', gen: 'generateReciboGeneral', tema: 'light', celdas: 4,
    entrada: () => ({ loanIds: ['1773655076017'], hasta: '2026-11-02', tema: 'light', parcial: true }),
    ejecutar: () => S.generateReciboGeneral([L('1773655076017')], paysParcial, '', { hasta: '2026-11-02' }),
    contiene: ['8 cuotas vencidas', 'Sin plazo fijo', 'cuando quieras', 'plazo indefinido', '<tr class="r-tot">',
               'capital ' + S.fmt(S.computeLiquidacion(L('1773655076017'), paysParcial, { hasta: '2026-11-02' }).capitalPendiente) + ' + intereses vencidos ' +
                 // La mora bruta del modelo (con las Pendientes ya vencidas a esa fecha) menos el abono.
                 S.fmt(S.modeloReciboGeneral([L('1773655076017')], paysParcial, { hasta: '2026-11-02' }).mods[0].liq.intMora - 120000) + ' ·'],
    noContiene: ['Te falta por pagar', 'Cómo pagar', ' cuotas</span>', '>hasta ', '<tfoot><tr><td colspan="3">Total vencido'] },

  // Un deudor con un credito en pesos y otro en dolares: los totales no se suman entre si, se
  // imprimen juntos. Y el credito abierto de interes diario no entra, pero se ANUNCIA (doctrina
  // "no silent caps"). El fixture no tiene ese deudor: se arma con creditos de otros.
  { nombre: 'general-mixto-con-diario', gen: 'generateReciboGeneral', tema: 'light', celdas: [4, 5],
    entrada: () => ({ loanIds: ['1776205975507jkph', '1782151590658w66y', 'fixture-diario-01'], hasta: '2026-11-02', tema: 'light' }),
    ejecutar: () => S.generateReciboGeneral([L('1776205975507jkph'), L('1782151590658w66y'), L('fixture-diario-01')], pays, config.datos_pago, { hasta: '2026-11-02' }),
    contiene: ['r-monto mixto', ' + USD $', 'Crédito 2', 'de interés diario no está en este documento', 'r-deuda'],
    noContiene: ['Crédito 3', 'Tus opciones de pago'] },

  // ── generateReciboAbono — el PAZ Y SALVO (2026-12-11: con la linea de los recibos) ──────────
  // Las variantes de un abono que no salda (impacto, cronograma actualizado, "Resumen") salieron: solo
  // las emitia `AbonoModal`, borrado en 4.1.4. Un abono que salda sin liquidar titula con el abono.
  { nombre: 'abono-paz-y-salvo', gen: 'generateReciboAbono', tema: 'light', celdas: [2],
    entrada: () => ({ loanId: '1773652420812', monto: 200000, mode: 'mantener', tema: 'light' }),
    ejecutar: () => S.generateReciboAbono(L('1773652420812'), pays, {
      monto: 200000, fecha: '2026-07-20', recalcMode: 'mantener',
      pre: snapshotPrevio(L('1773652420812'), pays, 200000) }),
    contiene: ['PAZ Y SALVO', 'Paz y salvo', 'Recibimos tu pago', 'Aplicado a capital', 'cancelada la totalidad', 'r-sello'],
    // Lo del recibo viejo que no vuelve: el titular del abono y su "Resumen".
    noContiene: ['Abono recibido a capital', 'Saldo anterior', 'Impacto del abono', 'Cronograma actualizado', 'class="ab-'] },

  // -- El Paz y Salvo de una LIQUIDACION declara la CAJA, no el capital --------------------
  // El defecto salio de produccion: un cierre por $1.473.036 se imprimio como "ABONO RECIBIDO
  // A CAPITAL $1.358.096", callando los $114.940 de mora que el cliente si pago. El capital
  // que envia `LiquidarModal` no es la caja NI ninguna fila persistida — el backend lo parte
  // entre la fila `-ab-` y las cuotas vencidas para no contarlo dos veces (Bug #35)—, asi que
  // titular con el era describir un movimiento que no existe.
  { nombre: 'abono-liquidacion-con-mora', gen: 'generateReciboAbono', tema: 'light', celdas: [2],
    entrada: () => ({ loanId: '1773656070840', liquidar: true, intExtra: 40000, tema: 'light' }),
    ejecutar: () => S.generateReciboAbono(finalizado(L('1773656070840')), pays,
      optsLiquidacion(L('1773656070840'), pays, 40000)),
    // Capital 400.000 + mora 40.000 + mes en curso 40.000 = 480.000 de caja. La cifra va
    // literal: es el aserto que se pone rojo si el hero vuelve a declarar solo el capital.
    contiene: ['Recibimos tu pago', '480.000', 'Cómo se aplicó tu pago',
               'Aplicado a capital', 'Intereses atrasados cubiertos',
               'Interés de la cuota 8', 'lo pagaste completo por adelantado, según lo acordado', 'PAZ Y SALVO'],
    // Lo que el titular dejo de decir. 'Saldo anterior' y 'Abono aplicado' son las dos filas
    // del Resumen viejo, que imprimian por tercera vez la misma cifra de capital y volvian a
    // insinuar que el capital fue todo lo que entro.
    noContiene: ['Abono recibido a capital', 'Saldo anterior', 'Abono aplicado'] },

  // El mismo documento en USD y en oscuro, parado SOBRE el borde de redondeo. En dolares cada
  // rubro se redondea por su cuenta y `round(a/t)+round(b/t)` no es `round((a+b)/t)`: sin
  // reconciliar, el desglose imprime 1.326,89 + 105,24 + 105,23 = 1.537,36 bajo un titular de
  // 1.537,37. Un centavo, pero es un desglose que no cuadra con su propio total — exactamente
  // el defecto que este documento viene a corregir. El capital absorbe el residuo (1.326,90),
  // igual que en las columnas del cronograma.
  //
  // El `intExtra` va puesto a mano (387.370, USD 105,23; no es lo que manda la casilla): con el valor
  // exacto las cifras cuadran por casualidad y el caso no probaria nada. Es el mismo recurso de `cobro-hero-un-solo-pago`, que arma en memoria un estado que
  // el fixture no tiene.
  { nombre: 'abono-liquidacion-usd-oscuro', gen: 'generateReciboAbono', tema: 'dark', celdas: [2],
    entrada: () => ({ loanId: '1782151590658w66y', liquidar: true, intExtra: 387370, tema: 'dark' }),
    ejecutar: () => S.generateReciboAbono(finalizado(L('1782151590658w66y')), pays,
      optsLiquidacion(L('1782151590658w66y'), pays, 387370)),
    contiene: ['Recibimos tu pago', 'USD $1,537.37', 'USD $1,326.90', 'USD $105.24', 'USD $105.23',
               'Cómo se aplicó tu pago', 'Intereses atrasados cubiertos',
               'Interés de la cuota 3', '--r-bg:#000000'],
    // 1.326,89 es lo que imprimiria el capital sin reconciliar: es el aserto que se pone rojo
    // si alguien vuelve a formatear cada rubro por separado.
    noContiene: ['Abono recibido a capital', 'USD $1,326.89'] },

  // ANTI-TRIVIAL de los dos anteriores: sin intereses el total ES el capital, asi que la tabla
  // tiene UNA fila, la del capital. Es lo que impide "arreglar" los de arriba imprimiendo las
  // filas de interes siempre: dibujarlas sin valor pone rojo este.
  { nombre: 'abono-liquidacion-sin-intereses', gen: 'generateReciboAbono', tema: 'light', celdas: [2],
    entrada: () => ({ loanId: '1782872189716p6cz', liquidar: true, intExtra: 0, tema: 'light' }),
    ejecutar: () => S.generateReciboAbono(finalizado(L('1782872189716p6cz')), pays,
      optsLiquidacion(L('1782872189716p6cz'), pays, 0)),
    contiene: ['PAZ Y SALVO', 'Recibimos tu pago', 'Aplicado a capital'],
    noContiene: ['Intereses atrasados cubiertos', 'Interés de la cuota', 'Abonos parciales ya recibidos', 'Abono recibido a capital'] },

  // ── generateEstadoLiquidacion — desglose + respaldo, con y sin el mes opcional ────────
  // `hasta` se pasa SIEMPRE fijo: el valor de liquidacion depende del dia, asi que sin
  // anclarlo el golden caducaria cada 24 h (por eso el generador lo recibe por parametro).
  { nombre: 'liq-capint-cop-con-mes', gen: 'generateEstadoLiquidacion', tema: 'light', celdas: 8,
    entrada: () => ({ loanId: '1776205975507jkph', incluye: true, tema: 'light' }),
    ejecutar: () => S.generateEstadoLiquidacion(L('1776205975507jkph'), pays, config.datos_pago,
      { incluyeProxMes: true, hasta: '2026-07-31' }),
    // Cobrando por adelantado el interes de la cuota 4, el deudor queda cubierto HASTA que vence (14-ago):
    // decir "solo por hoy" lo presionaria con un vencimiento que no existe.
    contiene: ['Estado de Liquidación', 'Total a liquidar hoy', 'Interés de la cuota 4', 'van 17 de 31 días',
               'válido hasta el 14 de ago de 2026', 'Incluye por adelantado el interés de la cuota 4 (del 14 jul al 14 ago)', 'LQ-'],
    noContiene: ['en curso'] },

  // Control del mismo prestamo SIN ese interes: el bloque no aparece y el disclaimer cambia de razon y de
  // fecha (2026-12-17): el 14-ago vence la cuota 4 y su interes se suma, asi que vale hasta el 13.
  { nombre: 'liq-capint-cop-sin-mes', gen: 'generateEstadoLiquidacion', tema: 'light', celdas: 8,
    entrada: () => ({ loanId: '1776205975507jkph', incluye: false, tema: 'light' }),
    ejecutar: () => S.generateEstadoLiquidacion(L('1776205975507jkph'), pays, config.datos_pago,
      { incluyeProxMes: false, hasta: '2026-07-31' }),
    contiene: ['Total a liquidar hoy', 'Respaldo', 'válido hasta el 13 de ago de 2026', 'El 14 de ago de 2026 vence la cuota 4 y su interés se suma'],
    noContiene: ['por adelantado'] },

  { nombre: 'liq-intereses-cop-mora', gen: 'generateEstadoLiquidacion', tema: 'light', celdas: 8,
    entrada: () => ({ loanId: '1773655076017', incluye: true, tema: 'light' }),
    ejecutar: () => S.generateEstadoLiquidacion(L('1773655076017'), pays, config.datos_pago,
      { incluyeProxMes: true, hasta: '2026-07-31' }),
    contiene: ['Intereses atrasados', 'Total a liquidar hoy'] },

  { nombre: 'liq-capint-usd-oscuro', gen: 'generateEstadoLiquidacion', tema: 'dark', celdas: 8,
    entrada: () => ({ loanId: '1782151590658w66y', incluye: true, tema: 'dark' }),
    ejecutar: () => S.generateEstadoLiquidacion(L('1782151590658w66y'), pays, config.datos_pago,
      { incluyeProxMes: true, hasta: '2026-07-31' }),
    // Rediseño v4: con la app en tema oscuro, el oscuro de la app (el #0d1117 viejo ya no aparece).
    contiene: ['USD $81.86', 'USD $1,513.99', '--r-bg:#000000', 'Total a liquidar hoy'],
    noContiene: ['#0d1117'] },

  // Rama propia del credito abierto: sin bloque de mora, con el devengo explicado en dias.
  { nombre: 'liq-diario-cop', gen: 'generateEstadoLiquidacion', tema: 'light', celdas: 5,
    entrada: () => ({ loanId: 'fixture-diario-01', incluye: false, tema: 'light' }),
    ejecutar: () => S.generateEstadoLiquidacion(L('fixture-diario-01'), pays, config.datos_pago,
      { incluyeProxMes: false, hasta: '2026-07-31' }),
    // El credito abierto SI caduca cada dia: aqui el disclaimer debe seguir siendo el
    // estricto. Es el control de que la rama nueva no se lo comio.
    contiene: ['Interés acumulado', 'por día', 'Corte', 'válido únicamente para el'] },

  // El parcial en vuelo TIENE que restarse del total y anunciarse en el respaldo.
  { nombre: 'liq-capint-parcial', gen: 'generateEstadoLiquidacion', tema: 'light', celdas: 8,
    entrada: () => ({ loanId: LOAN_PARCIAL, incluye: false, parcial: true, tema: 'light' }),
    ejecutar: () => S.generateEstadoLiquidacion(L(LOAN_PARCIAL), paysParcial, config.datos_pago,
      { incluyeProxMes: false, hasta: '2026-07-31' }),
    contiene: ['Abonos parciales ya recibidos', 'ya están descontados'] },

  // ── El credito abierto: sus tres documentos propios (golden desde el rediseño v4, 2026-11-13) ──
  // Hasta entonces solo los generaba la seccion N, sin linea base: un cambio de estructura pasaba sin
  // que nadie se enterara, y el rediseño necesita la regla D para probar que su texto no se mueve.
  // Cada uno en pesos (claro) y en dolares (oscuro). El de dolares es una COPIA en memoria del
  // diario del fixture con la misma deuda en pesos (la misma que usa N5); la BD no se toca.
  { nombre: 'cuenta-diario-cop', gen: 'generateEstadoCuentaDiario', tema: 'light', celdas: 5,
    entrada: () => ({ loanId: 'fixture-diario-01', hasta: '2026-07-31', tema: 'light' }),
    ejecutar: () => S.generateEstadoCuentaDiario(L('fixture-diario-01'), pays, { hasta: '2026-07-31' }),
    contiene: ['Estado de Cuenta', 'Cómo se generó el interés', 'Corte #', 'Total devengado', 'Valor para liquidar al'] },
  { nombre: 'cuenta-diario-usd-oscuro', gen: 'generateEstadoCuentaDiario', tema: 'dark', celdas: 5,
    entrada: () => ({ loanId: 'fixture-diario-01', usdTrm: TRM_DIARIO_USD, hasta: '2026-07-31', tema: 'dark' }),
    ejecutar: () => S.generateEstadoCuentaDiario(diarioUSD(), pays, { hasta: '2026-07-31' }),
    contiene: ['Estado de Cuenta', 'USD $', 'Total cobrado', '--r-bg:#000000'],
    noContiene: ['#0d1117'] },
  { nombre: 'corte-diario-cop', gen: 'generateReciboCorte', tema: 'light', celdas: [2, 3],
    entrada: () => ({ loanId: 'fixture-diario-01', corte: ultimoCorteDiario().id, tema: 'light' }),
    ejecutar: () => S.generateReciboCorte(L('fixture-diario-01'), pays, ultimoCorteDiario(), {}),
    // 2026-12-11: con la linea de los recibos (`rbCss`), como el recibo de «Cobrar».
    contiene: ['Recibo de corte', 'Recibimos tu pago', 'Cómo se aplicó tu pago', 'Así quedó tu crédito', 'Para cancelar tu crédito hoy', 'r-sello'],
    noContiene: ['Total recibido', 'Recibo de Corte', 'class="rc-row'] },
  { nombre: 'corte-diario-usd-oscuro', gen: 'generateReciboCorte', tema: 'dark', celdas: [2, 3],
    entrada: () => ({ loanId: 'fixture-diario-01', usdTrm: TRM_DIARIO_USD, corte: ultimoCorteDiario().id, tema: 'dark' }),
    ejecutar: () => S.generateReciboCorte(diarioUSD(), pays, ultimoCorteDiario(), {}),
    contiene: ['Recibo de corte', 'USD $', '--r-bg:#000000'],
    noContiene: ['#0d1117'] },
  { nombre: 'factura-diario-cop', gen: 'generateFacturaCobroDiario', tema: 'light', celdas: null,
    entrada: () => ({ loanId: 'fixture-diario-01', hasta: '2026-07-31', tema: 'light' }),
    ejecutar: () => S.generateFacturaCobroDiario(L('fixture-diario-01'), pays, config.datos_pago, { hasta: '2026-07-31' }),
    contiene: ['no tiene fecha de vencimiento', 'De dónde sale', 'Total a pagar', 'Si prefieres liquidar todo hoy', 'Cómo pagar'] },
  { nombre: 'factura-diario-usd-oscuro', gen: 'generateFacturaCobroDiario', tema: 'dark', celdas: null,
    entrada: () => ({ loanId: 'fixture-diario-01', usdTrm: TRM_DIARIO_USD, hasta: '2026-07-31', tema: 'dark' }),
    ejecutar: () => S.generateFacturaCobroDiario(diarioUSD(), pays, config.datos_pago, { hasta: '2026-07-31' }),
    contiene: ['no tiene fecha de vencimiento', 'USD $', '--r-bg:#000000'],
    noContiene: ['#0d1117'] },
];

// ── Extraccion de la huella ──────────────────────────────────────────────────────────────

const TOKENS_PROHIBIDOS = ['undefined', 'NaN', '[object Object]', 'Infinity'];

// Importes tal como los formatean fmt/fmtUSD: "$ 3.445.494" (espacio duro U+00A0 de Intl)
// y "USD $1,326.89".
const RE_MONTO = /(?:USD[\s ]*)?\$[\s ]*\d[\d.,]*/g;

// Clases cuyo contenido es una ETIQUETA del documento (literal del codigo, nunca un dato del
// cliente). Deliberadamente NO se incluyen `.value`, `.rc-val`, `.ab-val`, `.rc-deudor-name`
// ni `.ab-name`: ahi viven los importes y los nombres de las personas.
const CLASES_ETIQUETA = ['section-title', 'label', 'rc-stitle', 'rc-lab', 'rc-doc-type',
                         'rc-hero-label', 'rc-total-label', 'rc-tdate-lab', 'ab-st', 'ab-lab',
                         'ab-cl', 'ab-tl', 'ab-type', 'ab-liq-q', 'ab-paz-t',
                         // Los recibos de 3.5.0 (`recibo-estilo.js`): titulos de seccion y de tarjeta.
                         'r-sec-t', 'r-tar-l'];

const MESES = 'enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|ene|feb|mar|abr|may|jun|jul|ago|sept|sep|oct|nov|dic';

function sinTags(s) {
  return String(s).replace(/<[^>]*>/g, ' ').replace(/&[a-zA-Z]+;/g, ' ').replace(/\s+/g, ' ').trim();
}

// Normaliza una etiqueta: fuera digitos y nombres de mes. Cumple dos funciones — deja la
// huella inmune al paso del tiempo, y garantiza que no se filtre ningun dato a `tests/golden/`.
function normEtiqueta(s) {
  return sinTags(s)
    .replace(/\d+/g, '#')
    .replace(new RegExp('\\b(' + MESES + ')\\b', 'gi'), 'M')
    .replace(/\s+/g, ' ').trim();
}

function todos(re, txt) {
  const out = []; let m;
  while ((m = re.exec(txt)) !== null) out.push(sinTags(m[1]));
  return out;
}

function etiquetasDe(html) {
  const halladas = [];
  for (const clase of CLASES_ETIQUETA) {
    // El contenido de estas clases es texto plano (a lo sumo con una entidad), asi que un
    // cierre no-goloso basta; el limite de 400 caracteres evita que un fallo de cierre se
    // trague medio documento.
    const re = new RegExp('<[a-z0-9]+[^>]*class="' + clase + '"[^>]*>([\\s\\S]{0,400}?)</[a-z0-9]+>', 'g');
    let m;
    while ((m = re.exec(html)) !== null) halladas.push([m.index, normEtiqueta(m[1])]);
  }
  // Orden documental: asi la huella tambien detecta que una seccion se haya movido de sitio.
  return halladas.sort((a, b) => a[0] - b[0]).map(x => x[1]);
}

function celdasDeFila(tr) {
  let n = 0, m;
  const re = /<(?:th|td)\b([^>]*)>/g;
  while ((m = re.exec(tr)) !== null) {
    const cs = /colspan="(\d+)"/.exec(m[1]);
    n += cs ? +cs[1] : 1;
  }
  return n;
}

function sha1(s) { return crypto.createHash('sha1').update(String(s), 'utf8').digest('hex'); }

// Valores distintos del atributo `class` presentes en el documento. Son literales del codigo
// (`badge badge-mora`, `rc-hero-label`, `tran-sub`...), asi que renombrar, agregar o dejar de
// emitir una clase se ve aca aunque el texto y los importes no se muevan. Va en `valores` y no
// en `estructura` porque QUE clases aparecen depende en parte de los datos (que prestamos estan
// en mora, si hay un abono intercalado...).
function clasesDe(html) {
  const s = new Set(); let m;
  const re = /class="([^"]*)"/g;
  while ((m = re.exec(html)) !== null) s.add(m[1]);
  return [...s].sort();
}

function huellaDe(html, fname) {
  const sinCss  = html.replace(/<style[\s\S]*?<\/style>/gi, '');
  const trs     = html.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) || [];
  const celdas  = trs.map(celdasDeFila);
  const montos  = sinCss.match(RE_MONTO) || [];
  return {
    estructura: {
      docTitle:  sinTags((/<title>([\s\S]*?)<\/title>/i.exec(html) || [, ''])[1]),
      h1:        todos(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, sinCss),
      cabeceras: todos(/<th[^>]*>([\s\S]*?)<\/th>/gi, sinCss),
      etiquetas: etiquetasDe(sinCss),
    },
    valores: {
      bytes:       html.length,
      nFilas:      trs.length,
      nCeldas:     celdas.reduce((a, b) => a + b, 0),
      celdasPorTr: celdas,
      nMontos:     montos.length,
      // Digesto, NO los importes: el repo es publico (ver nota 2 de la cabecera).
      hashMontos:  sha1(montos.join('|')),
      hashFname:   sha1(String(fname)),
      // Regla C: digesto del TEXTO COMPLETO (sin tags, digitos -> '#', meses -> 'M').
      // `etiquetasDe` es un allowlist de clases; todo lo que queda fuera —el texto de los
      // badges, los mensajes del hero, las notas al pie— solo estaba cubierto por `bytes`, que
      // no ve un cambio de palabra del mismo largo. Esto lo ve. Sigue siendo un sha1: no se
      // filtra ni un importe ni un nombre a `tests/golden/`.
      hashTexto:   sha1(normEtiqueta(sinCss)),
      clases:      clasesDe(sinCss),
    },
    // Solo para el diagnostico en pantalla; no se guarda en el golden.
    _montos: montos,
  };
}

// ── Protocolo del golden master ──────────────────────────────────────────────────────────

function rutaGolden(caso) { return path.join(GOLDEN, 'pdf-' + caso + '.json'); }

function leerGolden(caso) {
  const f = rutaGolden(caso);
  if (!fs.existsSync(f)) return null;
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); }
  catch (e) { return { _corrupto: String(e.message) }; }
}

function escribirGolden(caso, obj) {
  if (!fs.existsSync(GOLDEN)) fs.mkdirSync(GOLDEN, { recursive: true });
  fs.writeFileSync(rutaGolden(caso), JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

// ── Corrida ──────────────────────────────────────────────────────────────────────────────

// Los recibos de 3.5.0 envuelven el documento en una tabla cuyo thead/tfoot repite el margen en
// cada hoja impresa (`RB_MARCO_*` en recibo-estilo.js). Es MAQUETACION, no contenido: se quita
// antes de medir, o su fila de una celda contaria como una fila mas de cada documento.
function sinMarco(html) {
  const abre = S.RB_MARCO_ABRE, cierra = S.RB_MARCO_CIERRA;
  if (!abre || html.indexOf(abre) === -1) return html;
  const sin = html.replace(abre, ''), k = sin.lastIndexOf(cierra);
  return sin.slice(0, k) + sin.slice(k + cierra.length);
}

// Ejecuta un caso y devuelve { html, fname } o lanza si no emitio exactamente un PDF.
function generar(caso) {
  ponerTema(caso.tema);
  CAP.pdfs.length = 0;
  caso.ejecutar();
  if (CAP.pdfs.length !== 1) {
    throw new Error(`emitio ${CAP.pdfs.length} documento(s) por electronAPI.printPDF, se esperaba 1`);
  }
  return { html: sinMarco(CAP.pdfs[0].html), fname: CAP.pdfs[0].fname, crudo: CAP.pdfs[0].html };
}

// VOLCADO (rediseño v4 de los documentos, 2026-11-13): con `PDF_VOLCAR=<carpeta>`, cada caso
// deja el HTML TAL CUAL lo recibe la capa nativa (con el marco) y un `casos.json` con su
// generador, tema y nombre de archivo. Lo usa el arnes que compara el antes y el despues de un
// cambio de diseño: los mismos casos, los mismos datos, otro codigo. La carpeta va fuera del
// repo (los documentos llevan nombres del fixture y el repo es publico).
const VOLCAR = process.env.PDF_VOLCAR || '';
const volcados = [];
if (VOLCAR) fs.mkdirSync(VOLCAR, { recursive: true });

// Regla D (rediseño v4 de los documentos, 2026-11-13): `PDF_GOLDEN_DISENO=1` re-establece una
// linea base cuando cambia SOLO la presentacion. Puede mover el tamaño del HTML (`bytes`), las
// clases y el digesto del texto (`hashTexto`: el logo deja su letra "C"); todo lo demas tiene que
// quedar IDENTICO —la estructura entera (titulo, h1, cabeceras, rotulos), los importes, las filas,
// las celdas, el nombre de archivo y la entrada—, o el caso sale en rojo y NO se reescribe (regla
// A). Que el texto no cambio, salvo esa letra, lo prueba aparte la comparacion EXACTA del arnes
// de diseño (sin normalizar digitos ni meses), que el digesto no puede dar.
const DISENO_GOLDEN = process.env.PDF_GOLDEN_DISENO === '1';
const LIBRES_DE_DISENO = ['bytes', 'clases', 'hashTexto'];
function sinLibres(v) {
  const o = {};
  for (const k of Object.keys(v)) if (LIBRES_DE_DISENO.indexOf(k) === -1) o[k] = v[k];
  return o;
}

console.log('[pdf-render] frontend: ' + FE.meta.origen + ' (lineas ' + FE.meta.lineas + ', ' +
            FE.meta.nSimbolos + ' simbolos)  ·  BD: ' + loans.length + ' loans / ' + pays.length + ' payments');
console.log('[pdf-render] reloj congelado en ' + INSTANTE_FIJO.toISOString() + ' (huella estable)');

const generadoresVistos = new Set();
const bytesPorCaso = [];
const nombresPorCaso = [];   // punto 5: el nombre de archivo de cada caso (seccion de nombres)
let nCreados = 0, nEstrictos = 0, nRebaseline = 0, nCasosOK = 0, nSinBase = 0, nDriftRoto = 0, nDiseno = 0;

for (const caso of CASOS) {
  R.seccion(caso.nombre + '  [' + caso.gen + ' · tema ' + caso.tema + ']');

  let salida1, salida2;
  try {
    salida1 = generar(caso);
    salida2 = generar(caso);        // segunda corrida: la huella debe ser identica
  } catch (e) {
    R.check('el generador produjo un PDF', false, String(e && e.message ? e.message : e));
    continue;
  }
  generadoresVistos.add(caso.gen);
  nCasosOK++;
  if (VOLCAR) {
    fs.writeFileSync(path.join(VOLCAR, caso.nombre + '.html'), salida1.crudo);
    // Ademas, el MISMO caso en los dos temas de la app (`<caso>.light.html` / `<caso>.dark.html`):
    // los documentos siguen el tema, y un cambio de diseño se revisa en los dos.
    for (const t of ['light', 'dark']) {
      const otro = t === caso.tema ? salida1 : generar(Object.assign({}, caso, { tema: t }));
      fs.writeFileSync(path.join(VOLCAR, caso.nombre + '.' + t + '.html'), otro.crudo);
    }
    volcados.push({ caso: caso.nombre, gen: caso.gen, tema: caso.tema, fname: salida1.fname });
  }

  const html = salida1.html, fname = salida1.fname;
  bytesPorCaso.push({ caso: caso.nombre, bytes: html.length });
  nombresPorCaso.push({ caso: caso, gen: caso.gen, fname: fname, html: html });

  // 1 — el documento existe y esta completo
  R.check('emitio exactamente 1 documento', true);
  R.check('abre con <!DOCTYPE html>', html.slice(0, 15) === '<!DOCTYPE html>', html.slice(0, 40));
  R.check('cierra con </body></html>', html.trim().endsWith('</body></html>'), JSON.stringify(html.slice(-40)));
  R.check('tamano razonable (>1500 bytes)', html.length > 1500, 'bytes=' + html.length);

  // 2 — ningun rastro de valor perdido en el camino (la regresion tipica de un refactor)
  const sucios = TOKENS_PROHIBIDOS.filter(t => html.indexOf(t) !== -1);
  R.check('sin undefined/NaN/[object Object]/Infinity', sucios.length === 0,
          sucios.length ? ('aparecen: ' + sucios.join(', ')) : undefined);

  // 3 — nombre de archivo
  R.check('fname no vacio y sin undefined',
          typeof fname === 'string' && fname.trim().length > 0 &&
          fname.indexOf('undefined') === -1 && fname.indexOf('NaN') === -1,
          JSON.stringify(fname));

  // 4 — conteo de columnas
  const trs = html.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) || [];
  if (caso.celdas === null) {
    R.check('documento sin tablas (0 <tr>)', trs.length === 0, 'trs=' + trs.length);
  } else if (Array.isArray(caso.celdas)) {
    // Un documento con tablas de anchos distintos (la unificacion: lo que se une y el cronograma).
    const malL = trs.map((t, i) => [i, celdasDeFila(t)]).filter(x => caso.celdas.indexOf(x[1]) === -1);
    R.check(`las ${trs.length} filas tienen ${caso.celdas.join(' o ')} celdas (colspan incluido)`,
            trs.length > 0 && malL.length === 0,
            malL.length ? ('filas fuera de rango: ' + JSON.stringify(malL)) : 'no hay ninguna fila');
  } else {
    const mal = trs.map((t, i) => [i, celdasDeFila(t)]).filter(x => x[1] !== caso.celdas);
    R.check(`las ${trs.length} filas tienen ${caso.celdas} celdas (colspan incluido)`,
            trs.length > 0 && mal.length === 0,
            mal.length ? ('filas fuera de rango: ' + JSON.stringify(mal)) : 'no hay ninguna fila');
  }

  // 4b — las 7 columnas universales del cronograma, por nombre y en orden
  if (caso.gen === 'generateCronogramaPDF') {
    const ths = todos(/<th[^>]*>([\s\S]*?)<\/th>/gi, html);
    R.eq('7 columnas universales del cronograma', ths,
         ['#', 'Vence', 'Interés', 'Abono a capital', 'Valor cuota', 'Saldo', 'Estado']);
  }

  // 5 — el caso ejercito de verdad la rama que dice ejercitar
  const ausentes = (caso.contiene || []).filter(t => html.indexOf(t) === -1);
  R.check('contiene los marcadores de su escenario', ausentes.length === 0,
          ausentes.length ? ('faltan: ' + JSON.stringify(ausentes)) : undefined);

  // 5b — marcadores que NO deben aparecer. El golden fija la forma, pero no dice nada
  // sobre un texto que seria INCORRECTO emitir: un recibo que llame "vencida" a una
  // cuota que aun no vence tiene la misma estructura que uno correcto.
  if (caso.noContiene && caso.noContiene.length) {
    const presentes = caso.noContiene.filter(t => html.indexOf(t) !== -1);
    R.check('no dice lo que no debe decir', presentes.length === 0,
            presentes.length ? ('aparecen y no deberian: ' + JSON.stringify(presentes)) : undefined);
  }

  // 6 — determinismo: dos corridas seguidas, misma huella
  const h1 = huellaDe(salida1.html, salida1.fname);
  const h2 = huellaDe(salida2.html, salida2.fname);
  delete h1._montos; const montosVivos = h2._montos; delete h2._montos;
  R.eq('dos corridas seguidas dan la misma huella',
       { e: h1.estructura, v: h1.valores }, { e: h2.estructura, v: h2.valores });

  // 7 — golden master
  const entradaHash = sha1(JSON.stringify(caso.entrada()) + '|' +
                           JSON.stringify(loans) + '|' +
                           JSON.stringify(caso.entrada().parcial ? paysParcial : pays));
  // `version` es el formato de la HUELLA. Si cambia lo que se mide (una clave nueva en
  // `valores`), una linea base vieja no es comparable: se declara ausente en vez de fallar con
  // un diff ilegible o, peor, de compararse a medias.
  const VERSION_HUELLA = 2;
  const actual = { version: VERSION_HUELLA, caso: caso.nombre, generador: caso.gen, tema: caso.tema,
                   entradaHash, estructura: h1.estructura, valores: h1.valores };
  let prev = leerGolden(caso.nombre);
  if (prev && !prev._corrupto && prev.version !== VERSION_HUELLA) {
    prev = { _corrupto: 'formato de huella v' + prev.version + ', el arnes usa v' + VERSION_HUELLA };
  }

  if (!prev || prev._corrupto) {
    // Regla B: sin linea base no se compara NADA. Eso no puede ser un aviso verde, porque
    // convierte `rm tests/golden/*` en la via rapida para acallar la suite.
    const motivo = prev && prev._corrupto
      ? 'esta CORRUPTA (' + prev._corrupto + ')'
      : 'no existe';
    if (INIT_GOLDEN) {
      escribirGolden(caso.nombre, actual);
      nCreados++;
      console.log('  linea base ESTABLECIDA (' + motivo + ') en tests/golden/pdf-' + caso.nombre + '.json');
    } else {
      nSinBase++;
      R.check('golden · hay una linea base contra la cual comparar', false,
              'La linea base de "' + caso.nombre + '" ' + motivo + ', asi que este caso no\n' +
              'comparo ni estructura ni valores.\n' + COMO_INICIAR);
    }
  } else if (prev.entradaHash === entradaHash && DISENO_GOLDEN) {
    // Regla D: solo la presentacion puede moverse.
    nEstrictos++;
    const okE = R.eq('golden (diseño) · estructura del documento, idéntica', actual.estructura, prev.estructura);
    const okV = R.eq('golden (diseño) · importes, filas, celdas y nombre de archivo, idénticos',
                     sinLibres(actual.valores), sinLibres(prev.valores));
    const movio = LIBRES_DE_DISENO.filter(k => JSON.stringify(actual.valores[k]) !== JSON.stringify(prev.valores[k]));
    if (okE && okV && movio.length) {
      nDiseno++;
      escribirGolden(caso.nombre, actual);
      console.log('  re-establecida por DISEÑO (se movio: ' + movio.join(', ') + ')');
    } else if (!(okE && okV)) {
      nDriftRoto++;
      console.log('  la linea base NO se re-establecio: cambio algo mas que la presentacion.');
    }
  } else if (prev.entradaHash === entradaHash) {
    nEstrictos++;
    R.eq('golden · estructura del documento', actual.estructura, prev.estructura);
    const okValores = R.eq('golden · valores (filas, celdas, importes, texto, bytes)', actual.valores, prev.valores);
    if (!okValores) {
      console.log('        importes de esta corrida (' + montosVivos.length + '): ' +
                  montosVivos.slice(0, 12).join(' ') + (montosVivos.length > 12 ? ' ...' : ''));
    }
  } else {
    // Los datos de produccion se movieron (un cobro, un abono...). La estructura —que sale
    // del codigo, no de la BD— se sigue exigiendo; los valores se re-establecen.
    const ok = R.eq('golden · estructura del documento (datos cambiados)', actual.estructura, prev.estructura);
    if (ok) {
      nRebaseline++;
      escribirGolden(caso.nombre, actual);
      console.log('  AVISO  los datos de produccion cambiaron desde la ultima linea base:' +
                  ' se re-establecieron los VALORES de pdf-' + caso.nombre + '.json.');
    } else {
      // Regla A: NO se reescribe. Si se reescribiera, la huella nueva (con la regresion
      // adentro) pasaria a ser la referencia y la corrida siguiente saldria verde — el fallo
      // se reportaria UNA vez y se absorberia para siempre. Reproducido antes de esta guarda.
      nDriftRoto++;
      console.log('  la linea base NO se re-establecio: la estructura cambio y eso no lo explican');
      console.log('  los datos. Revisa el codigo. Si de verdad fue un cambio buscado, rehace la');
      console.log('  linea base a mano:');
      console.log('        ' + COMO_INICIAR.split('\n')[1].trim() +
                  '   (tras borrar tests/golden/pdf-' + caso.nombre + '.json)');
    }
  }
}

// ── V4 — los documentos ya rediseñados con el sistema de la app (2026-11-13) ──────────────
// Se migran por familias (decision del PO); esta lista crece con cada una. Lo que garantiza que
// un documento quedo en v4, en TODOS sus casos y en LOS DOS temas de la app: pide la letra Inter (la
// incrusta desktop/pdf.js, ver pdf-nativo), lleva el logo nuevo (el maletin; la "C" vieja era el
// unico texto que cambiaba), pinta el papel del TEMA (blanco en claro, el negro de la app en oscuro:
// el PO revirtio el "siempre en claro" el mismo dia) y no deja colores del tema oscuro viejo. Que el
// texto, las cifras y las filas no se movieron lo prueba el golden (regla D al rediseñar).
const GENERADORES_V4 = ['generateReciboCobro', 'generateReciboGeneral',
                        'generateFacturaCobro', 'generateReciboAbono', 'generatePropuestaAbono',
                        'generateEstadoLiquidacion', 'generateEstadoCuentaDiario', 'generateReciboCorte',
                        'generateFacturaCobroDiario', 'generateCronogramaPDF', 'generateReportePrestamosPDF',
                        'generatePropuestaUnificacion', 'generateConstanciaUnificacion', 'generateConstanciaCondonacion'];
R.seccion('V4 · los documentos rediseñados: Inter, el logo de la app y el papel del tema');
{
  const casosV4 = CASOS.filter(c => GENERADORES_V4.indexOf(c.gen) !== -1);
  R.check('V0 cada generador v4 tiene casos (y alguno en tema oscuro)',
          GENERADORES_V4.every(g => casosV4.some(c => c.gen === g)) && casosV4.some(c => c.tema === 'dark'),
          casosV4.map(c => c.nombre + ':' + c.tema));
  for (const caso of casosV4) {
    for (const tema of ['light', 'dark']) {
      let html;
      try { html = generar(Object.assign({}, caso, { tema: tema })).html; }
      catch (e) { R.check(caso.nombre + ' (' + tema + '): genera', false, String(e && e.message)); continue; }
      const fallas = [];
      if (html.indexOf("font-family:'Inter'") === -1) fallas.push('no pide la letra Inter');
      if (!/<div class="[a-z]+-logo"><svg[^>]*>[\s\S]*?<\/svg><\/div>/.test(html)) fallas.push('sin el logo de la app');
      if (/<div class="r-logo">C<\/div>|<text[^>]*>C<\/text>/.test(html)) fallas.push('conserva la "C" vieja');
      const fondo = tema === 'dark' ? '--r-bg:#000000' : '--r-bg:#ffffff';
      if (html.indexOf(fondo) === -1) fallas.push('no pinta el papel del tema (' + fondo + ')');
      if (/#0d1117|#161b22|#e6edf3/i.test(html)) fallas.push('deja colores del tema oscuro viejo');
      if (/font-weight:\s*(?:800|900|650)/.test(html)) fallas.push('pide un peso que no se incrusta (solo 400, 500, 600 y 700)');
      R.check('V1 ' + caso.nombre + ' (tema ' + tema + ' en la app): documento v4', fallas.length === 0, fallas.join(' · '));
    }
  }
}

// ── 3.7.0 — un credito en dolares se imprime SOLO en dolares (decision del PO) ───────────
// "A los clientes que pagan en USD no les interesa ver el valor en COP": todo documento cuyos
// creditos son TODOS en dolares no puede llevar ni una cifra en pesos — ni equivalencias, ni la
// TRM, ni el monto original convertido, ni la palabra "pesos". Se mira el TEXTO VISIBLE (sin CSS
// ni etiquetas) y el nombre del archivo. Lo que delata un peso:
//   - el formato de `fmt`: "$" + espacio + digitos ("$ 17.640.000", "$ 0"). `fmt` pone un espacio
//     duro, pero `sinTags` lo normaliza a uno comun: por eso se busca CUALQUIER espacio. Un dolar
//     nunca lo lleva ("USD $1,234.56", "$1,234.56" en las tablas);
//   - un importe con miles en punto y SIN centavos ("17.640.000", "$1.234.567" de un nombre de
//     archivo), que es el formato es-CO de los pesos y de la TRM; un dolar siempre trae ".dd";
//   - las palabras COP, pesos y TRM.
//   (una tasa como "7.931%" no es un importe: el numero seguido de % se excluye).
// N1 recorre los casos golden cuyos creditos son todos en dolares; N3 el Reporte de Activos (las filas
// en dolares van solo en dolares, y una cartera solo en dolares no lee ni un peso, tampoco en los totales);
// N6 sus totales, separados por moneda (decision del PO), son la suma EXACTA de las filas impresas;
// N4 el Recibo general de deudores solo en dolares, tambien al dia (sin un "$ 0" de rbMixto); N5 los
// tres documentos del credito abierto, sobre una copia en dolares del credito diario del fixture.
// N2 es el anti-vacio: los casos USD existen, cubren 8 generadores y de verdad imprimen dolares.
const RE_PESO = [
  [/\$\s\d/, 'importe con el formato de fmt ($ + espacio)'],
  [/(^|[^\d.,])\d{1,3}(?:\.\d{3})+(?![\d.,]*\d)(?!\s*%)/, 'importe con miles en punto y sin centavos'],
  [/\bCOP\b/, 'la palabra COP'],
  [/\bpesos\b/i, 'la palabra pesos'],
  [/\bTRM\b/, 'la TRM'],
];
function pesosEn(texto) {
  const halladas = [];
  for (const [re, que] of RE_PESO) {
    const g = new RegExp(re.source, re.flags.indexOf('g') === -1 ? re.flags + 'g' : re.flags);
    let m;
    while ((m = g.exec(texto)) !== null) {
      halladas.push(que + ': «…' + texto.slice(Math.max(0, m.index - 40), m.index + m[0].length + 25) + '…»');
      if (halladas.length > 12) return halladas;
    }
  }
  return halladas;
}
function loansDelCaso(caso) {
  const e = caso.entrada();
  return (e.loanIds || (e.loanId ? [e.loanId] : [])).map(L).filter(Boolean);
}
{
  R.seccion('creditos en dolares · el documento no imprime ni una cifra en pesos (3.7.0)');
  const usdCasos = CASOS.filter(c => { const ls = loansDelCaso(c); return ls.length && ls.every(l => l.moneda === 'USD'); });
  const gensUSD = new Set();
  for (const caso of usdCasos) {
    let out;
    try { out = generar(caso); } catch (e) { R.check(caso.nombre + ' · el generador produjo un PDF', false, String(e.message || e)); continue; }
    gensUSD.add(caso.gen);
    const visible = sinTags(out.html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<title>[\s\S]*?<\/title>/gi, ''));
    const titulo = sinTags((/<title>([\s\S]*?)<\/title>/i.exec(out.html) || [, ''])[1]);
    const malas = pesosEn(visible + ' ¦ ' + titulo + ' ¦ ' + out.fname);
    R.check('N1 ' + caso.nombre + ' · solo dolares', malas.length === 0, malas.slice(0, 6).join('\n      '));
    R.check('N2 ' + caso.nombre + ' · imprime dolares', /\d,?\d*\.\d{2}\b/.test(visible) && /US\$|USD/.test(visible), 'no se encontro ningun importe en dolares');
  }
  const GENS_USD = ['generateCronogramaPDF', 'generateFacturaCobro', 'generateReciboAbono', 'generateReciboCobro',
                    'generatePropuestaAbono', 'generateReciboGeneral', 'generateEstadoLiquidacion'];
  R.check('N2 los casos golden en dolares cubren ' + GENS_USD.length + ' generadores', GENS_USD.every(g => gensUSD.has(g)),
          'faltan: ' + GENS_USD.filter(g => !gensUSD.has(g)).join(', '));

  // Un documento emitido fuera de los casos golden: devuelve el texto visible + titulo + archivo.
  function emitir(fn) {
    CAP.pdfs.length = 0; fn();
    if (CAP.pdfs.length !== 1) throw new Error('emitio ' + CAP.pdfs.length + ' documento(s), se esperaba 1');
    const html = sinMarco(CAP.pdfs[0].html);
    return { html, fname: CAP.pdfs[0].fname,
             texto: sinTags(html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<title>[\s\S]*?<\/title>/gi, '')) + ' ¦ ' +
                    sinTags((/<title>([\s\S]*?)<\/title>/i.exec(html) || [, ''])[1]) + ' ¦ ' + CAP.pdfs[0].fname };
  }

  // N3 — Reporte de Activos: cada fila (principal, mora y transitoria) de un prestamo en dolares.
  ponerTema('light');
  const usdActivos = loans.filter(l => l.estado === 'Activo' && l.moneda === 'USD');
  for (const [etq, arr] of [['datos del fixture', pays], ['con un parcial sobre mora', paysParcial]]) {
    const rep = emitir(() => S.generateReportePrestamosPDF(usdActivos, arr, false));
    const filas = rep.html.match(/<tr class="(?:loan-row|mora-sub|tran-sub)[\s\S]*?<\/tr>/g) || [];
    const malas = filas.map(tr => pesosEn(sinTags(tr))).filter(x => x.length).map(x => x[0]);
    R.check('N3 reporte de activos (' + etq + ') · las ' + filas.length + ' filas de prestamos en dolares van solo en dolares',
            filas.length >= usdActivos.length && malas.length === 0, malas.slice(0, 4).join('\n      '));
    if (etq !== 'datos del fixture') {
      R.check('N3 reporte de activos · un parcial en mora se explica en dolares ("abonado USD $X de USD $Y")',
              /abonado USD \$[\d,]+\.\d{2} de USD \$[\d,]+\.\d{2}/.test(sinTags(rep.html)), 'sin la nota del abono en dolares');
    }
    R.check('N3 reporte de una cartera solo en dolares (' + etq + ') · ni un peso en todo el documento, totales incluidos',
            pesosEn(rep.texto).length === 0, pesosEn(rep.texto).slice(0, 3).join('\n      '));
  }
  // Una cartera en dolares SIN mora: el total vencido es cero, y `rbMixto` lo escribiria "$ 0".
  const usdAlDia = usdActivos.filter(l => !pays.some(p => p.prestamoId === l.id && p.estadoPago === 'En Mora'));
  R.check('N3 ANTI-VACIO: el fixture tiene un prestamo en dolares al dia', usdAlDia.length >= 1, usdAlDia.length);
  const repAlDia = emitir(() => S.generateReportePrestamosPDF(usdAlDia, pays, false));
  R.check('N3 reporte de una cartera en dolares al dia · el total vencido es "USD $0.00", no "$ 0"',
          /Total vencido: USD \$0\.00/.test(repAlDia.texto) && pesosEn(repAlDia.texto).length === 0,
          (/Total vencido:[^·]{0,30}/.exec(repAlDia.texto) || [''])[0]);

  // N6 — los totales del reporte MIXTO, separados por moneda: cada uno es la suma exacta de sus filas.
  const pesoDe = t => { const m = /\$\s?([\d.]+)(?![\d,]*\.\d{2})/.exec(t); return m ? +m[1].replace(/\./g, '') : 0; };
  const centDe = t => { const m = /USD \$([\d,]+\.\d{2})/.exec(t); return m ? Math.round(parseFloat(m[1].replace(/,/g, '')) * 100) : 0; };
  for (const [etq, arr] of [['datos del fixture', pays], ['con un parcial sobre mora', paysParcial]]) {
    const rep = emitir(() => S.generateReportePrestamosPDF(loans, arr, false));
    const filas = rep.html.match(/<tr class="loan-row[\s\S]*?<\/tr>/g) || [];
    const saldos = filas.map(tr => sinTags((tr.match(/<td[^>]*>[\s\S]*?<\/td>/g) || [])[6] || ''));
    const moras = (rep.html.match(/<tr class="mora-sub">[\s\S]*?<\/tr>/g) || []).map(tr => sinTags((/<strong>([^<]*)<\/strong>/.exec(tr) || [, ''])[1]));
    const suma = arr2 => ({ cop: arr2.filter(t => !/USD/.test(t)).reduce((a, t) => a + pesoDe(t), 0),
                            usd: arr2.filter(t => /USD/.test(t)).reduce((a, t) => a + centDe(t), 0) });
    const sS = suma(saldos), sV = suma(moras);
    const totV = sinTags((/Total vencido: <strong>([^<]*)<\/strong>/.exec(rep.html) || [, ''])[1]);
    const totS = sinTags((/font-size:24px;[^"]*">([^<]*)<\/div>/.exec(rep.html) || [, ''])[1]);
    R.check('N6 reporte mixto (' + etq + ') · ANTI-VACIO: hay filas en pesos y en dolares, y mora en las dos monedas',
            sS.cop > 0 && sS.usd > 0 && sV.cop > 0 && sV.usd > 0, JSON.stringify({ sS, sV }));
    R.eq('N6 reporte mixto (' + etq + ') · capital en la calle = suma de las ' + filas.length + ' filas, cada moneda por su lado',
         { cop: pesoDe(totS), usd: centDe(totS), texto: / \+ USD \$/.test(totS) }, { cop: sS.cop, usd: sS.usd, texto: true });
    R.eq('N6 reporte mixto (' + etq + ') · total vencido = suma de las ' + moras.length + ' cuotas en mora, cada moneda por su lado',
         { cop: pesoDe(totV), usd: centDe(totV) }, { cop: sV.cop, usd: sV.usd });
    R.check('N6 reporte mixto (' + etq + ') · avisa que van por separado y que abajo va todo en pesos, y ya no dice "Incluye"',
            /pesos y dólares por separado; abajo, todo en pesos/.test(rep.texto) && !/Incluye/.test(rep.texto), totS);
  }
  // Una cartera solo en pesos queda como siempre: un solo total, sin el aviso de las dos monedas.
  const repCOP = emitir(() => S.generateReportePrestamosPDF(loans.filter(l => l.moneda !== 'USD'), pays, false));
  R.check('N6 una cartera solo en pesos: totales en pesos, sin "+ USD" ni el aviso',
          /Total vencido: \$\s[\d.]+ /.test(repCOP.texto) && !/USD/.test(repCOP.texto) && !/por separado/.test(repCOP.texto),
          (/Total vencido:[^·]{0,30}/.exec(repCOP.texto) || [''])[0]);

  // N7 — el total consolidado en pesos (2026-12-11, decision del PO sobre una maqueta). Los dolares van a la
  // TRM PACTADA de cada prestamo: es el saldo en pesos de su fila, asi que el consolidado es el "En la calle"
  // del Resumen mas el interes devengado de los creditos abiertos (que su fila suma, regla de 2.5.0). Se lee
  // del documento impreso y se compara con los totales separados de arriba.
  const numTxt = t => +String(t).replace(/[^\d]/g, '');
  for (const [etq, arr] of [['datos del fixture', pays], ['con un parcial sobre mora', paysParcial]]) {
    const rep = emitir(() => S.generateReportePrestamosPDF(loans, arr, false));
    const totS = sinTags((/font-size:24px;[^"]*">([^<]*)<\/div>/.exec(rep.html) || [, ''])[1]);
    const cons = numTxt((/class="ra-cons-v"[^>]*>([^<]*)</.exec(rep.html) || [, ''])[1]);
    const lCOP = /Préstamos en pesos \((\d+)\)<\/span><span[^>]*>([^<]*)</.exec(rep.html) || [];
    const lUSD = /Préstamos en dólares \((\d+)\) &middot; (USD \$[\d,]+\.\d{2})<\/span><span[^>]*>([^<]*)</.exec(rep.html) || [];
    const det = [...rep.html.matchAll(/class="ra-cons-usd"[^>]*><span>([^<]*) &middot; (USD \$[\d,]+\.\d{2}) a TRM \$ ([\d.,]+)<\/span><span[^>]*>([^<]*)</g)]
      .map(m => ({ nombre: m[1], usd: centDe(m[2]), trm: +m[3].replace(/\./g, '').replace(',', '.'), cop: numTxt(m[4]) }));
    const usdAct = loans.filter(l => l.estado === 'Activo' && l.moneda === 'USD');
    R.check('N7 consolidado (' + etq + ') · ANTI-VACIO: el bloque trae su total, las dos lineas y un renglon por prestamo en dolares',
            cons > 0 && lCOP.length === 3 && lUSD.length === 4 && det.length === usdAct.length && usdAct.length >= 2,
            JSON.stringify({ cons, lCOP: lCOP.length, lUSD: lUSD.length, det: det.length, usd: usdAct.length }));
    R.eq('N7 consolidado (' + etq + ') · total = pesos + dolares en pesos, y cada linea repite su total de arriba',
         { total: cons, pesos: numTxt(lCOP[2]), usd: centDe(lUSD[2] || ''), nCOP: +lCOP[1], nUSD: +lUSD[1] },
         { total: numTxt(lCOP[2]) + numTxt(lUSD[3]), pesos: pesoDe(totS), usd: centDe(totS),
           nCOP: loans.filter(l => l.estado === 'Activo' && l.moneda !== 'USD').length, nUSD: usdAct.length });
    R.eq('N7 consolidado (' + etq + ') · los renglones de cada prestamo en dolares suman la linea de dolares, en pesos y en dolares',
         { cop: det.reduce((a, d) => a + d.cop, 0), usd: det.reduce((a, d) => a + d.usd, 0) }, { cop: numTxt(lUSD[3]), usd: centDe(totS) });
    // Cada renglon: su TRM es la pactada del prestamo y sus pesos son el saldo de la app (`saldoConCaja`);
    // los dolares impresos por esa TRM dan esos pesos con a lo mas medio centavo de diferencia.
    const malos = det.filter(d => {
      const l = usdAct.find(x => x.nombre === d.nombre && x.trmAcordada === d.trm && Math.round(S.saldoConCaja(x, arr.filter(p => p.prestamoId === x.id))) === d.cop);
      return !l || Math.abs(d.usd * d.trm / 100 - d.cop) > d.trm / 200;
    });
    R.check('N7 consolidado (' + etq + ') · cada prestamo en dolares va a SU TRM pactada, con el saldo en pesos de la app',
            malos.length === 0, JSON.stringify(malos));
    const M7 = S.modeloResumen(loans, arr, '2026-07-31');
    R.eq('N7 consolidado (' + etq + ') · es el "En la calle" del Resumen mas lo devengado en creditos abiertos', cons, M7.vivo + M7.devengo);
    R.check('N7 consolidado (' + etq + ') · la caja verde y el consolidado van juntos (no se separan entre hojas)',
            /<div class="ra-totales" style="break-inside:avoid"><div style="margin-top:18px;[^"]*">[\s\S]*?<div class="ra-cons"/.test(rep.html), '');
  }
  // Al 31-jul el credito abierto del fixture no trae devengo, asi que la igualdad de arriba no distingue si el
  // consolidado lo suma: se repite en una fecha posterior, con el reloj del sandbox movido solo para esto.
  const conReloj = (iso, fn) => {
    const fijo = new RelojReal(iso + 'T12:00:00');
    class D extends RelojReal { constructor(...a) { if (a.length === 0) super(fijo.getTime()); else super(...a); } static now() { return fijo.getTime(); } }
    FE.sandbox.Date = D;
    try { return fn(); } finally { FE.sandbox.Date = DateCongelado; }
  };
  const M8 = S.modeloResumen(loans, pays, '2026-08-20');
  R.check('N7 ANTI-VACIO: al 20-ago el credito abierto trae interes devengado', M8.devengo > 0, M8.devengo);
  const rep8 = conReloj('2026-08-20', () => emitir(() => S.generateReportePrestamosPDF(loans, pays, false)));
  R.eq('N7 consolidado al 20-ago · el "En la calle" del Resumen mas lo devengado en creditos abiertos',
       numTxt((/class="ra-cons-v"[^>]*>([^<]*)</.exec(rep8.html) || [, ''])[1]), M8.vivo + M8.devengo);
  // Con una sola moneda no hay consolidado: en pesos repetiria el total, y en dolares se sigue imprimiendo solo en dolares.
  const repUSDsolo = emitir(() => S.generateReportePrestamosPDF(loans.filter(l => l.estado === 'Activo' && l.moneda === 'USD'), pays, false));
  R.check('N7 una cartera de una sola moneda (pesos, o solo dolares) no lleva el consolidado',
          !/consolidado|ra-cons|ra-totales/.test(repCOP.html + repUSDsolo.html), '');

  // N4 — Recibo general de cada deudor con creditos SOLO en dolares, con mora y al dia.
  const porDeudor = {};
  loans.filter(l => l.estado === 'Activo').forEach(l => { (porDeudor[l.nombre] = porDeudor[l.nombre] || []).push(l); });
  const soloUSD = Object.values(porDeudor).filter(ls => ls.every(l => l.moneda === 'USD') && ls.some(l => !S.esDiario(l)));
  for (const ls of soloUSD) {
    for (const hasta of ['2026-07-31', '2026-11-02']) {
      const g = emitir(() => S.generateReciboGeneral(ls, pays, config.datos_pago, { hasta }));
      const malas = pesosEn(g.texto);
      R.check('N4 recibo general de un deudor en dolares (' + ls.length + ' credito(s), al ' + hasta + ') · solo dolares',
              malas.length === 0, malas.slice(0, 4).join('\n      '));
    }
  }
  R.check('N4 anti-vacio: el fixture tiene deudores solo en dolares', soloUSD.length >= 2, soloUSD.length);
  // N4b — el total en CERO: rbMixto imprime los pesos cuando no hay dolares que sumar, asi que un deudor
  // en dolares que ya devolvio TODO el capital y aun debe intereses vencidos leia "capital $ 0" en la
  // tarjeta de liquidar. El fixture no tiene ese estado: se arma en memoria con el credito de Intereses
  // en mora, pasado a dolares (misma deuda en pesos) y con un abono por todo el capital.
  const iBase = L('1773655076017');
  if (!iBase) abortar('el fixture ya no tiene el credito 1773655076017 (lo usa la seccion N4b).');
  const origI = Math.round(iBase.montoOrigen);
  const iUSD = Object.assign({}, iBase, { id: 'n4b-usd-intereses', moneda: 'USD', trmAcordada: 4000, montoOrigen: iBase.montoOrigen / 4000 });
  const lpI = pays.filter(p => p.prestamoId === iBase.id).map(p => Object.assign({}, p, { prestamoId: iUSD.id }));
  lpI.push({ id: iUSD.id + '-ab-1', prestamoId: iUSD.id, nombreCliente: iUSD.nombre, cuotaN: 99, fechaPago: '2026-07-01',
             saldoInicial: origI, interesPeriodo: 0, abonoCapital: origI, cuotaTotal: origI, saldoFinal: 0, estadoPago: 'Pagado',
             fechaRecaudo: '2026-07-01', montoCOPRecibido: origI, montoUSDRecibido: origI / 4000, partialPaid: origI, recibos: '[]', observaciones: '' });
  ponerTema('light');
  const g0 = emitir(() => S.generateReciboGeneral([iUSD], lpI, config.datos_pago, { hasta: '2026-11-02' }));
  // Post-4.0.0: lo que se liquida hoy se explica en la nota de "Debes hoy" (antes, una tarjeta de liquidar).
  const tarjetaLiq = (/Debes hoy = capital[^·]{0,120}/.exec(g0.texto) || [''])[0];
  R.check('N4b ANTI-VACIO: la nota de "Debes hoy" lleva el capital en cero', /capital USD \$0\.00/.test(tarjetaLiq), tarjetaLiq);
  R.check('N4b recibo general de un deudor en dolares con el capital en cero · solo dolares', pesosEn(g0.texto).length === 0,
          pesosEn(g0.texto).slice(0, 3).join('\n      '));

  // N5 — el credito abierto en dolares: una COPIA del diario del fixture, con la misma deuda en pesos.
  const dBase = L('fixture-diario-01');
  if (!dBase) abortar('el fixture ya no tiene fixture-diario-01 (lo usa la seccion N5).');
  const TRM_N5 = 4000;
  const dUSD = Object.assign({}, dBase, { moneda: 'USD', trmAcordada: TRM_N5, montoOrigen: dBase.montoOrigen / TRM_N5 });
  const lpD = pays.filter(p => p.prestamoId === dBase.id);
  const corteD = lpD.filter(p => S.esCorte(p)).sort((a, b) => a.cuotaN - b.cuotaN).pop();
  if (!corteD) abortar('fixture-diario-01 no tiene cortes (los usa la seccion N5).');
  ponerTema('dark');
  for (const [etq, fn] of [
    ['estado de cuenta', () => S.generateEstadoCuentaDiario(dUSD, lpD, { hasta: '2026-07-31' })],
    ['recibo de corte', () => S.generateReciboCorte(dUSD, lpD, corteD, {})],
    ['factura de interes', () => S.generateFacturaCobroDiario(dUSD, lpD, config.datos_pago, { hasta: '2026-07-31' })],
  ]) {
    const d = emitir(fn);
    const malas = pesosEn(d.texto);
    R.check('N5 credito abierto en dolares · ' + etq + ' · solo dolares', malas.length === 0, malas.slice(0, 4).join('\n      '));
    R.check('N5 credito abierto en dolares · ' + etq + ' · imprime dolares', /USD \$[\d,]+\.\d{2}/.test(d.texto), 'sin importes en dolares');
  }
}

// ── 3.1.0 — CronogramaPdfModal: compuerta, modal real, coherencia y cable ────────────────
// Los dos casos golden `crono-*-con-mes` fijan el DOCUMENTO. Esto fija lo que lo rodea:
//   M1 la compuerta: el modal solo se abre donde la pregunta tiene respuesta.
//   M2 el modal REAL: la casilla viaja hasta el PDF (sembrando su useState por posicion,
//      el mismo metodo de la seccion H de cascada-cobro).
//   M3 coherencia: para la misma decision, el cronograma y el Estado de Liquidacion
//      imprimen el mismo total y la misma fecha de vigencia.
//   M4 el cable: el perfil y el alta de prestamo abren el modal en vez del PDF directo.
{
  R.seccion('cronograma · valor de liquidacion con el interes del mes (3.1.0)');
  const ID_M = '1776205975507jkph';
  const lM = L(ID_M);
  const liqSin = S.computeLiquidacion(lM, pays, {});
  const liqCon = S.computeLiquidacion(lM, pays, { incluyeProxMes: true });
  R.check('M ANTI-TRIVIAL: el interes del mes mueve el total (y solo por el interes)',
          liqCon.intExtra > 0 && liqCon.total === liqSin.total + liqCon.intExtra,
          JSON.stringify({ sin: liqSin.total, con: liqCon.total, extra: liqCon.intExtra }));

  // M1 — compuerta. El fixture solo trae `Prestamo` finalizados, y ahi la compuerta diria que
  // no por falta de capital, no por la modalidad: se reabren sus cuotas en memoria para que el
  // "no" se deba a la regla que se quiere probar.
  R.check('M1 un C+I activo con capital SI pregunta', S.preguntaInteresMes(lM, pays) === true);
  const reabrir = (l) => pays.map(p => p.prestamoId === l.id
    ? Object.assign({}, p, { estadoPago: 'Pendiente', partialPaid: 0 }) : p);
  const prest = loans.find(l => l.modalidad === 'Prestamo');
  const paysPrest = reabrir(prest);
  R.check('M1 ANTI-TRIVIAL: el Prestamo reabierto tiene capital vivo',
          S.computeLiquidacion(prest, paysPrest, {}).capitalPendiente > 0);
  R.check('M1 un Prestamo con capital vivo NO pregunta (0% interes)', S.preguntaInteresMes(prest, paysPrest) === false);
  const puVivo = loans.find(l => l.modalidad === 'Pago Unico' && l.estado === 'Activo');
  R.check('M1 ANTI-TRIVIAL: hay un Pago Unico activo con capital',
          !!puVivo && S.computeLiquidacion(puVivo, pays, {}).capitalPendiente > 0);
  R.check('M1 un Pago Unico con capital NO pregunta (ganancia fija)', !!puVivo && S.preguntaInteresMes(puVivo, pays) === false);
  const diario = loans.find(l => l.modalidad === 'Interes Diario');
  R.check('M1 Interes Diario NO pregunta (su boton imprime el Estado de Cuenta)', !!diario && S.preguntaInteresMes(diario, pays) === false);
  R.check('M1 un C+I con tasa 0 NO pregunta', S.preguntaInteresMes(Object.assign({}, lM, { tasaMensual: 0 }), pays) === false);
  const ciCerrado = loans.find(l => l.modalidad === 'Capital + Intereses' && l.estado === 'Finalizado');
  R.check('M1 un credito saldado NO pregunta (sin capital no hay liquidacion)', !!ciCerrado && S.preguntaInteresMes(ciCerrado, pays) === false);

  // M2 — el componente REAL.
  const useStateOrig = FE.sandbox.useState;
  const sembrar = (vals) => {
    let i = 0;
    FE.sandbox.useState = (init) => {
      const v = (i < vals.length && vals[i] !== undefined) ? vals[i] : (typeof init === 'function' ? init() : init);
      i++;
      return [v, () => {}];
    };
  };
  const pintar = (n) => {
    if (n === null || n === undefined || typeof n === 'boolean') return null;
    if (typeof n === 'string' || typeof n === 'number') return String(n);
    if (Array.isArray(n)) return n.map(pintar).filter(x => x !== null);
    if (typeof n.type === 'function') return pintar(n.type(Object.assign({}, n.props, { children: n.children })));
    return { tag: n.type, props: n.props, kids: (n.children || []).map(pintar).filter(x => x !== null) };
  };
  const textos = (n, out) => {
    out = out || [];
    if (typeof n === 'string') { out.push(n); return out; }
    if (Array.isArray(n)) { n.forEach(x => textos(x, out)); return out; }
    if (n && n.kids) n.kids.forEach(x => textos(x, out));
    return out;
  };
  const nodos = (n, tag, out) => {
    out = out || [];
    if (Array.isArray(n)) { n.forEach(x => nodos(x, tag, out)); return out; }
    if (n && n.kids) { if (n.tag === tag) out.push(n); n.kids.forEach(x => nodos(x, tag, out)); }
    return out;
  };
  const usar = (marcada) => {
    ponerTema('light');
    sembrar([marcada, false]);           // orden de useState en el modal: [incluyeProxMes, busy]
    let cierres = 0;
    const arbol = pintar({ type: S.CronogramaPdfModal, props: { loan: lM, pays: pays, onClose: () => { cierres++; } }, children: [] });
    const pantalla = textos(arbol).join(' ');
    const casilla = nodos(arbol, 'input').filter(n => n.props && n.props.type === 'checkbox')[0];
    const boton = nodos(arbol, 'button').filter(b => textos(b).join('').indexOf('Descargar PDF') !== -1)[0];
    CAP.pdfs.length = 0;
    if (boton) boton.props.onClick();
    return { pantalla, casilla, boton, docs: CAP.pdfs.slice(), cierres: () => cierres };
  };
  let conMes, sinMes;
  try { conMes = usar(true); sinMes = usar(false); }
  finally { FE.sandbox.useState = useStateOrig; }

  R.check('M2 el modal REAL se cargo y tiene su boton "Descargar PDF"', typeof S.CronogramaPdfModal === 'function' && !!conMes.boton);
  R.check('M2 la casilla compartida aparece, marcada segun su estado',
          !!conMes.casilla && conMes.casilla.props.checked === true && !!sinMes.casilla && sinMes.casilla.props.checked === false);
  R.check('M2 la casilla usa el texto de Liquidar deuda: la cuota, sus fechas, sus dias y el mes completo', conMes.pantalla.indexOf('Cobrar el interés de la cuota 4') !== -1 &&
          conMes.pantalla.indexOf('Cubre del 14 jul al 14 ago (van 17 de 31 días)') !== -1 && conMes.pantalla.indexOf('Se cobra el mes completo. Márcala solo si lo pactaste.') !== -1, conMes.pantalla.slice(0, 500));
  R.check('M2 la pantalla muestra la cifra que va a imprimir (marcada)', conMes.pantalla.indexOf(S.fmt(liqCon.total)) !== -1, conMes.pantalla.slice(0, 400));
  R.check('M2 la pantalla muestra la cifra que va a imprimir (desmarcada)', sinMes.pantalla.indexOf(S.fmt(liqSin.total)) !== -1, sinMes.pantalla.slice(0, 400));
  R.check('M2 marcada: emite 1 PDF CON el interes del mes y su vigencia',
          conMes.docs.length === 1 && conMes.docs[0].html.indexOf('interés de la cuota 4 (del 14 jul al 14 ago)') !== -1 &&
          conMes.docs[0].html.indexOf('3.100.671') !== -1 && conMes.docs[0].html.indexOf('Válido hasta el 14 de ago de 2026') !== -1,
          conMes.docs.length ? '' : 'no se emitio documento');
  R.check('M2 desmarcada: emite 1 PDF SIN el interes del mes, con el total de siempre',
          sinMes.docs.length === 1 && sinMes.docs[0].html.indexOf('interés de la cuota') === -1 &&
          sinMes.docs[0].html.indexOf('Válido hasta') === -1 && sinMes.docs[0].html.indexOf('2.885.494') !== -1);
  R.check('M2 tras descargar, el modal se cierra (el perfil vuelve)', conMes.cierres() === 1 && sinMes.cierres() === 1);

  // M3 — el cronograma y el Estado de Liquidacion, misma decision, mismas cifras.
  CAP.pdfs.length = 0;
  S.generateEstadoLiquidacion(lM, pays, '', { incluyeProxMes: true, hasta: S.nowStr() });
  const estado = CAP.pdfs[0] ? CAP.pdfs[0].html : '';
  const fechaVig = S.fmtD(liqCon.valeHasta);
  const cronoCon = conMes.docs[0] ? conMes.docs[0].html : '';
  R.check('M3 el Estado de Liquidacion imprime el mismo total que el cronograma',
          estado.indexOf('3.100.671') !== -1 && cronoCon.indexOf('3.100.671') !== -1);
  R.check('M3 y la misma fecha de vigencia (' + fechaVig + ')',
          estado.indexOf(fechaVig) !== -1 && cronoCon.indexOf(fechaVig) !== -1);
  CAP.pdfs.length = 0;
  S.generateEstadoLiquidacion(lM, pays, '', { incluyeProxMes: false, hasta: S.nowStr() });
  R.check('M3 ANTI-TRIVIAL: sin la opcion el Estado de Liquidacion NO imprime ese total',
          !!CAP.pdfs[0] && CAP.pdfs[0].html.indexOf('3.100.671') === -1);

  // M4 — el cable. El comportamiento del modal ya esta probado; esto fija que los DOS puntos de
  // entrada lo abren (la leccion de la seccion K de cascada-cobro: un arnes que arma sus propios
  // argumentos no ve si el cable real se corta).
  const leer = (rel) => fs.readFileSync(path.join(REPO, 'public', 'js', rel), 'utf8');
  // 3.5.0: el perfil del deudor paso de modal (DebtorModal) a panel lateral (DeudorPanel).
  const srcPanel = leer('componentes/DeudorPanel.js'), srcApp = leer('app.js'), srcLiq = leer('modales/LiquidarModal.js');
  R.check('M4 panel del deudor: "Cronograma PDF" pasa por la compuerta y abre el modal',
          /else if \(preguntaInteresMes\(l, m\.lp\)\) setCronoPdf\(l\.id\);/.test(srcPanel) &&
          /cronoPdf && h\(CronogramaPdfModal,/.test(srcPanel));
  R.check('M4 alta de prestamo: pasa por la compuerta y abre el modal',
          /if\(pNuevo\.length&&preguntaInteresMes\(lNuevo,pNuevo\)\)\{\s*setCronoPdfModal\(/.test(srcApp) &&
          /cronoPdfModal&&h\(CronogramaPdfModal,/.test(srcApp));
  R.check('M4 Liquidar deuda usa la MISMA casilla (sin copia inline del texto)',
          /h\(CheckInteresMes,/.test(srcLiq) && srcLiq.indexOf("'Cobrar el '") === -1);
}

{
  // Post-4.0.0 (punto 4 del PO): "Tu deuda hoy" del recibo general, en TODOS los deudores con creditos
  // de cuotas activos (de una sola moneda), a dos fechas de corte y con o sin el interes del periodo en
  // curso. Lo que vale liquidar se recalcula APARTE con `computeLiquidacion` (la de Liquidar deuda), con
  // la auto-mora del backend aplicada a la fecha; lo vencido y lo que queda, con `pendCuota`.
  R.seccion('recibo general · "Tu deuda hoy" cuadra con Liquidar deuda y con sus filas (post-4.0.0)');
  const porNombre = {};
  loans.filter(l => l.estado === 'Activo' && !S.esDiario(l)).forEach(l => { (porNombre[l.nombre] = porNombre[l.nombre] || []).push(l); });
  const celdasO = tr => (tr.match(/<td[^>]*>[\s\S]*?<\/td>/g) || []).map(sinTags);
  // El fixture no trae un abono en vuelo en un deudor de varios creditos, y sin el, imprimir una fila
  // sin restar lo ya abonado pasaba en verde (verificado): se arma en memoria sobre la primera cuota sin
  // pagar del primer credito de un deudor de varios creditos en pesos.
  const multiCOP = Object.values(porNombre).filter(ls => ls.length > 1 && ls.every(l => l.moneda !== 'USD'))[0];
  const cuotaAb = multiCOP && pays.filter(p => p.prestamoId === multiCOP[0].id && S.esCuotaRegular(p) && p.estadoPago !== 'Pagado')
    .sort((a, b) => a.cuotaN - b.cuotaN)[0];
  const abO = cuotaAb ? Math.min(100000, Math.round(cuotaAb.cuotaTotal / 2)) : 0;
  const paysAb = pays.map(p => p === cuotaAb ? Object.assign({}, p, { partialPaid: abO, montoCOPRecibido: abO,
    recibos: JSON.stringify([{ fecha: '2026-07-20', cop: abO }]) }) : p);
  let nO = 0, nTabla = 0, nMueve = 0, nAbono = 0; const malasO = [];
  ponerTema('light');
  for (const ls of Object.values(porNombre)) {
    const usd = ls.every(l => l.moneda === 'USD');
    if (!usd && !ls.every(l => l.moneda !== 'USD')) continue;
    const enU = (l, cop) => usd ? S.rbMoneda(l).uni(cop) : Math.round(cop);
    const fmtT = u => sinTags(usd ? S.fmtUSD(u / 100) : S.fmt(u));
    const aNum = t => { const d = (t.match(usd ? /[\d,]+\.\d\d/ : /\$\s?[\d.]+/) || [''])[0]; return d ? (usd ? Math.round(+d.replace(/,/g, '') * 100) : +d.replace(/\D/g, '')) : 0; };
    for (const P of (ls === multiCOP ? [pays, paysAb] : [pays])) for (const hasta of ['2026-07-31', '2026-11-02']) for (const incl of [false, true]) {
      const lpDe = l => P.filter(p => p.prestamoId === l.id)
        .map(p => (S.esCuotaRegular(p) && p.estadoPago === 'Pendiente' && p.fechaPago < hasta) ? Object.assign({}, p, { estadoPago: 'En Mora' }) : p);
      const Ls = ls.map(l => S.computeLiquidacion(l, lpDe(l), { hasta, incluyeProxMes: incl }));
      // 4.1.4 (decision del PO): lo vencido es la SUMA de sus cuotas ya convertidas, como sus filas, y
      // "Debes hoy" = ese vencido + el resto de la liquidacion convertido una vez. En pesos es exactamente
      // el total de Liquidar deuda (L1 abajo); en dolares puede diferir de el en un centavo por cuota vencida.
      const vencDe = l => lpDe(l).filter(p => S.esCuotaRegular(p) && p.estadoPago === 'En Mora' && S.pendCuota(p) > 0);
      const vencU = l => vencDe(l).reduce((a, p) => a + enU(l, S.pendCuota(p)), 0);
      const vencCOP = l => vencDe(l).reduce((a, p) => a + S.pendCuota(p), 0);
      // 2026-12-23: y si en dolares lo que se debe es SOLO capital (con algo por vencer), es el total convertido una vez.
      const soloCap = (l, L) => usd && L.total > vencCOP(l) && Math.round(L.total) === Math.round(S.saldoConCaja(l, lpDe(l))) &&
        !lpDe(l).some(p => S.esCuotaRegular(p) && p.estadoPago === 'En Mora' && S.pendienteDeCuota(p).interes > 0);
      const liqU = ls.map((l, i) => soloCap(l, Ls[i]) ? enU(l, Ls[i].total) : vencU(l) + enU(l, Ls[i].total - vencCOP(l)));
      const liqT = liqU.reduce((s, x) => s + x, 0);
      const vencT = ls.reduce((s, l) => s + vencU(l), 0);
      ls.forEach((l, i) => {
        if (!usd && liqU[i] !== Math.round(Ls[i].total)) malasO.push(ls[0].nombre.slice(0, 2) + '… ' + hasta + ': en pesos "Debes hoy" no es el total de Liquidar deuda');
        if (usd && Math.abs(liqU[i] - enU(l, Ls[i].total)) > vencDe(l).length) malasO.push(ls[0].nombre.slice(0, 2) + '… ' + hasta + ': en dolares "Debes hoy" se aleja de Liquidar deuda mas de un centavo por cuota vencida');
      });
      const conMes = Ls.some(L => L.incluyeProxMes && L.intExtra > 0);
      if (incl && conMes) nMueve++;
      if (ls.length > 1 && Ls.some(L => L.partialPend > 0)) nAbono++;
      CAP.pdfs.length = 0;
      S.generateReciboGeneral(ls, P, '', { hasta, interesMes: incl });
      const html = CAP.pdfs.length === 1 ? sinMarco(CAP.pdfs[0].html) : '';
      const vis = sinTags(html.replace(/<style[\s\S]*?<\/style>/gi, ''));
      const etq = ls[0].nombre.slice(0, 2) + '… ' + hasta + (incl ? ' con interés' : '') + (P === paysAb ? ' con abono' : '');
      nO++;
      if (vis.indexOf('Debes hoy') === -1 || vis.indexOf(fmtT(liqT)) === -1) malasO.push(etq + ': "Debes hoy" no imprime ' + fmtT(liqT));
      // Ninguna cifra negativa (4.1.4): la nota del ahorro llego a imprimir "USD $-0.01".
      if (/\$\s?-\d/.test(vis)) malasO.push(etq + ': imprime una cifra negativa');
      // 2026-12-17: cada interes por adelantado va con su cuota y sus fechas.
      if (conMes !== /interés de la cuota \d+ \((\d+ de \d+ días, )?del \d+ [a-z]+( \d{4})? al \d+ [a-z]+( \d{4})?\)/.test(vis)) malasO.push(etq + ': el interés por adelantado ' + (conMes ? 'no se nombra con su cuota y sus fechas' : 'aparece sin marcarlo'));
      if (vis.indexOf('periodo en curso') !== -1) malasO.push(etq + ': vuelve a decir "periodo en curso"');
      if (ls.length > 1) {
        const tabla = (/<table class="r-t r-deuda">[\s\S]*?<\/table>/.exec(html) || [''])[0];
        const filas = ((/<tbody>([\s\S]*?)<\/tbody>/.exec(tabla) || [, ''])[1].match(/<tr>[\s\S]*?<\/tr>/g) || []).map(celdasO);
        const total = celdasO((/<tfoot>([\s\S]*?)<\/tfoot>/.exec(tabla) || [, ''])[1]);
        if (!tabla || filas.length !== ls.length || total.length !== 4) { malasO.push(etq + ': sin la tabla de 4 columnas'); continue; }
        nTabla++;
        filas.forEach((f, i) => { if (aNum(f[2]) !== liqU[i]) malasO.push(etq + ': fila ' + (i + 1) + ' "Debes hoy" ' + f[2] + ' != ' + fmtT(liqU[i])); });
        [1, 2, 3].forEach(c => {
          if (/sin plazo fijo|—/.test(total[c]) && c === 3) return;
          const sumaF = filas.reduce((s, f) => s + aNum(f[c]), 0);
          if (aNum(total[c]) !== sumaF) malasO.push(etq + ': el total de la columna ' + c + ' (' + total[c] + ') no es la suma de sus filas');
        });
        if (aNum(total[1]) !== vencT) malasO.push(etq + ': el total vencido ' + total[1] + ' != ' + fmtT(vencT));
      }
    }
  }
  R.check('O1 ANTI-VACIO: deudores con varios creditos (tabla), casos donde el interés en curso cambia el total y una tabla con un abono en vuelo',
          nO >= 16 && nTabla >= 4 && nMueve >= 4 && nAbono >= 2, { casos: nO, tablas: nTabla, conInteres: nMueve, conAbono: nAbono });
  R.check('O2 "Debes hoy" = Liquidar deuda (en pesos exacto; en dolares, lo vencido tal como se imprime + el resto), cada fila y el total de cada columna = la suma de sus filas',
          malasO.length === 0, malasO.slice(0, 8).join('\n      '));

  // O3 (2026-12-17) — HASTA CUANDO VALE "DEBES HOY". Prometia el dia en que vence la proxima cuota, y ese dia
  // la cifra ya es otra: se suma su interes. Ahora vale hasta la vispera y avisa que cuota vence; con la casilla
  // marcada, hasta el vencimiento. Se comprueba contra el propio modelo, dia por dia, en todos los deudores.
  const diaMas = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  const malasV = [], malasK = []; let nV = 0, nMarc = 0, nHoyV = 0;
  for (const ls of Object.values(porNombre)) for (const hasta of ['2026-07-31', '2026-08-01', '2026-11-02']) {
    const total = (dia, im) => { const t = S.modeloReciboGeneral(ls, pays, { hasta: dia, interesMes: im }).liqT; return t.cop + '|' + t.usd; };
    const Mo = S.modeloReciboGeneral(ls, pays, { hasta }), v = S.vigenciaGeneral(Mo);
    const etq = ls[0].nombre.slice(0, 2) + '… ' + hasta;
    if (Mo.liqHoyT.cop || Mo.liqHoyT.usd) nHoyV++;
    // El detalle de "Debes hoy" cuadra con su total, y su "capital" es el capital pendiente: el interes de la
    // cuota que vence hoy va en su propio renglon. En pesos, exacto; en dolares el capital absorbe el redondeo.
    [undefined, true].forEach(im => S.modeloReciboGeneral(ls, pays, { hasta, interesMes: im }).mods.forEach(m => {
      if (m.liqCapU + m.liqIntU + m.liqHoyU + m.liqMesU - m.liqParcU !== m.liqU) malasK.push(etq + ': el detalle no suma el total');
      const cap = m.mon.uni(m.liq.capitalPendiente);
      if (Math.abs(m.liqCapU - cap) > (m.mon.esUSD ? m.venc.length + 3 : 0)) malasK.push(etq + ': el capital del detalle (' + m.liqCapU + ') no es el pendiente (' + cap + ')');
    }));
    if (!v) { if (Mo.mods.some(m => m.prox && m.prox.fechaPago > hasta)) malasV.push(etq + ': hay cuotas por vencer y no dice hasta cuándo vale'); continue; }
    nV++;
    if (total(v.fecha) !== total(hasta)) malasV.push(etq + ': el ' + v.fecha + ' ya no vale lo mismo (' + total(hasta) + ' -> ' + total(v.fecha) + ')');
    if (v.motivo && total(diaMas(v.fecha, 1)) === total(hasta)) malasV.push(etq + ': dice que el ' + diaMas(v.fecha, 1) + ' sube, y no sube');
    const marcables = Mo.conMes.map(m => m.l.id);
    if (ls.length === 1 && marcables.length === 1) {
      const Mm = S.modeloReciboGeneral(ls, pays, { hasta, interesMes: true }), vm = S.vigenciaGeneral(Mm);
      nMarc++;
      if (!vm || vm.fecha !== Mm.mods[0].liq.prox.hasta) malasV.push(etq + ': marcada, no vale hasta que vence la cuota');
      else if (total(vm.fecha) !== total(hasta, true)) malasV.push(etq + ': marcada, el total no es lo que se debera el ' + vm.fecha + ' (' + total(hasta, true) + ' != ' + total(vm.fecha) + ')');
    }
  }
  R.check('O3 ANTI-VACIO: deudores con vigencia, con la casilla marcada y con una cuota que vence hoy', nV >= 15 && nMarc >= 6 && nHoyV >= 1, { vigencias: nV, marcadas: nMarc, venceHoy: nHoyV });
  R.check('O3 el detalle de «Debes hoy» suma su total y su capital es el capital pendiente, también el día en que vence una cuota', malasK.length === 0, malasK.slice(0, 8).join('\n      '));
  R.check('O3 «Debes hoy» vale lo mismo todos los días que promete, y sube justo después; marcada, es lo que se deberá ese día', malasV.length === 0, malasV.slice(0, 8).join('\n      '));

  // O4 (2026-12-17, reglas del PO) — LAS NOTAS. Cada punto va con su guion, como una lista; y "quedar al dia
  // y adelantar la cuota que sigue" solo se dice si se marco cobrar su interes por adelantado. Lo que esa
  // linea promete se comprueba PAGANDO: con esas cuotas saldadas, el total es lo que se pago y la proxima
  // cuota del deudor es la que la linea anuncia. Casillas: ninguna, todas y, con varios creditos, una sola.
  const notasDe = html => ((/<div class="r-notas">([\s\S]*?)<\/div><\/div><\/div><\/div>/.exec(html) || [, ''])[1] + '</div></div>');
  const itemsDe = html => (notasDe(html).match(/<div class="r-nota( r-orden)?"><span>-<\/span><div>[\s\S]*?<\/div><\/div>/g) || []);
  const cortaO = (iso, ref) => S.rbCorta(iso, ref.slice(0, 4));
  const malasN = []; let nSin = 0, nCon = 0, nParte = 0, nHoyN = 0, nFin = 0, nAbAd = 0, nSoloInt = 0;
  const probarNotas = (ls, P, hasta, im, etq) => {
    CAP.pdfs.length = 0;
    S.generateReciboGeneral(ls, P, '', { hasta, interesMes: im });
    const html = CAP.pdfs.length === 1 ? sinMarco(CAP.pdfs[0].html) : '';
    const items = itemsDe(html);
    // Nada fuera de la lista: quitar los puntos deja el bloque vacio.
    const resto = items.reduce((t, x) => t.replace(x, ''), notasDe(html)).replace(/<\/div>/g, '').trim();
    if (items.length < 2 || resto) malasN.push(etq + ': las notas no son una lista con guiones (' + items.length + ' puntos, fuera: ' + resto.slice(0, 80) + ')');
    const vis = items.map(sinTags), ad = vis.filter(t => /adelantar (también )?la cuota/.test(t));
    if (vis.some(t => /pagar también|lo siguiente vence/.test(t))) malasN.push(etq + ': vuelve la línea vieja');
    const marcado = l => im === true || !!(im && im[l.id]);
    const Mn = S.modeloReciboGeneral(ls, P, { hasta, interesMes: im });
    const marcas = Mn.mods.filter(m => marcado(m.l) && m.liqMesU > 0);
    if (!marcas.length) {
      nSin++;
      if (ad.length || vis.some(t => /Para quedar al día|siguiente pago/.test(t))) malasN.push(etq + ': sin la casilla no debe decir cuánto cuesta adelantar: ' + ad.join(' | '));
      return;
    }
    nCon++;
    if (marcas.length < Mn.mods.length) nParte++;
    if (ad.length !== 1) { malasN.push(etq + ': con la casilla debe haber UNA línea de adelantar (' + ad.length + ')'); return; }
    // Las cuotas que se pagan, buscadas en las filas: lo vencido, lo que vence hoy y la que se adelanta.
    const ids = new Set(), tot = { cop: 0, usd: 0 };
    const paga = (l, p) => { ids.add(p.id); tot[l.moneda === 'USD' ? 'usd' : 'cop'] += S.rbMoneda(l).uni(S.pendCuota(p)); };
    ls.forEach(l => {
      const vivas = P.filter(p => p.prestamoId === l.id && S.esCuotaRegular(p) && p.estadoPago !== 'Pagado' && S.pendCuota(p) > 0)
        .sort((a, b) => a.fechaPago < b.fechaPago ? -1 : 1);
      vivas.filter(p => p.fechaPago <= hasta || p.estadoPago === 'En Mora').forEach(p => { paga(l, p); if (p.fechaPago === hasta) { nHoyN++;
        if (ad[0].indexOf('que vence hoy') === -1) malasN.push(etq + ': no nombra la cuota que vence hoy'); } });
      const sig = vivas.filter(p => p.fechaPago > hasta && p.estadoPago !== 'En Mora')[0];
      if (marcas.some(m => m.l === l)) {
        paga(l, sig);
        const M = S.rbMoneda(l).money, inter = S.pendienteDeCuota(sig).interes, ab = Math.round(sig.partialPaid || 0);
        if (ab > 0) nAbAd++; else if (inter >= S.pendCuota(sig)) nSoloInt++;
        const dice = 'la cuota ' + sig.cuotaN + (ls.length > 1 ? ' del crédito ' + (Mn.activos.indexOf(l) + 1) + ',' : '') + ' del ' + cortaO(sig.fechaPago, hasta) + ' (' +
          (ab > 0 ? 'ya abonaste ' + sinTags(M(ab)) + (inter > 0 ? '; lo que falta incluye ' + sinTags(M(inter)) + ' de interés' : ' y su interés ya está pagado') : inter >= S.pendCuota(sig) ? 'solo interés: ' + sinTags(M(inter)) : 'incluye ' + sinTags(M(inter)) + ' de interés');
        if (ad[0].indexOf(dice) === -1) malasN.push(etq + ': no dice «' + dice + '»: ' + ad[0]);
      }
    });
    if (ad[0].indexOf(sinTags(Mn.monto(tot))) === -1) malasN.push(etq + ': el total no es ' + sinTags(Mn.monto(tot)) + ': ' + ad[0]);
    // Se pagan: la proxima cuota del deudor es la que la linea anuncia (o no queda ninguna).
    const P2 = P.map(p => ids.has(p.id) ? Object.assign({}, p, { estadoPago: 'Pagado', partialPaid: p.cuotaTotal }) : p);
    const M2 = S.modeloReciboGeneral(ls, P2, { hasta });
    if (M2.vencT.cop || M2.vencT.usd) malasN.push(etq + ': pagando eso no queda al día');
    const prim = M2.mods.filter(m => m.prox).sort((a, b) => a.prox.fechaPago < b.prox.fechaPago ? -1 : a.prox.fechaPago > b.prox.fechaPago ? 1 : a.i - b.i)[0], sig2 = prim && prim.prox.fechaPago;
    // Sin mas cuotas: se termina el credito, salvo en solo intereses (el capital se sigue debiendo; en la
    // app siempre hay cuotas por delante, el fixture no las trae a esta fecha).
    if (!sig2) { const queda = ls.some(l => l.modalidad === 'Intereses'); if (!queda) nFin++;
      if ((ad[0].indexOf('con eso terminarías de pagar') !== -1) === queda || ad[0].indexOf('siguiente pago') !== -1) malasN.push(etq + ': no queda ninguna cuota: ' + ad[0]); }
    else if (ad[0].indexOf('así tu siguiente pago sería el ' + cortaO(sig2, hasta) + (ls.length > 1 ? ' (crédito ' + (prim.i + 1) + ')' : '') + '.') === -1) malasN.push(etq + ': el siguiente pago es el ' + sig2 + ': ' + ad[0]);
  };
  for (const ls of Object.values(porNombre)) for (const P of (ls === multiCOP ? [pays, paysAb] : [pays])) for (const hasta of ['2026-07-31', '2026-08-01', '2026-11-02']) {
    const etq = ls[0].nombre.slice(0, 2) + '… ' + hasta + (P === paysAb ? ' con abono' : '');
    probarNotas(ls, P, hasta, undefined, etq + ' sin marcar');
    probarNotas(ls, P, hasta, true, etq + ' marcado');
    if (ls.length > 1) ls.forEach(l => probarNotas(ls, P, hasta, { [l.id]: true }, etq + ' marcado solo ' + l.id.slice(-3)));
  }
  // Los bordes que el fixture no trae: el dia en que vence una cuota, la ULTIMA cuota del credito y una
  // cuota por adelantar que ya tiene un abono (menor y mayor que su interes).
  {
    const l = L('1776205975507jkph');
    const reg = pays.filter(p => p.prestamoId === l.id && S.esCuotaRegular(p)).sort((a, b) => a.cuotaN - b.cuotaN);
    const ult = reg[reg.length - 1], antes = reg[reg.length - 2];
    probarNotas([l], pays, antes.fechaPago, true, 'la última cuota, y hoy vence la anterior');
    const sig = reg.filter(p => p.estadoPago === 'Pendiente' && p.fechaPago > '2026-11-02')[0];
    [0.5, 1.2].forEach(k => { const ab = Math.round(sig.interesPeriodo * k);
      probarNotas([l], pays.map(p => p === sig ? Object.assign({}, p, { partialPaid: ab, montoCOPRecibido: ab, recibos: JSON.stringify([{ fecha: '2026-10-20', cop: ab }]) }) : p),
        '2026-11-02', true, 'por adelantar con un abono de ' + k + ' veces su interés'); });
    R.check('O4 el caso de la última cuota existe', !!ult && ult.fechaPago > antes.fechaPago, [antes && antes.fechaPago, ult && ult.fechaPago]);
  }
  R.check('O4 ANTI-VACIO: sin marcar, marcados, marcado uno de varios, cuota que vence hoy, última cuota, con un abono encima y solo interés',
          nSin >= 15 && nCon >= 15 && nParte >= 2 && nHoyN >= 2 && nFin >= 1 && nAbAd >= 2 && nSoloInt >= 1,
          { sinMarcar: nSin, marcados: nCon, unoDeVarios: nParte, venceHoy: nHoyN, ultima: nFin, conAbono: nAbAd, soloInteres: nSoloInt });
  R.check('O4 las notas son una lista con guiones; la línea de adelantar sale solo con la casilla, dice qué cuota, su fecha y su interés, y pagar ese total deja al día hasta la fecha que anuncia',
          malasN.length === 0, malasN.slice(0, 8).join('\n      '));
}

{
  // post-4.1.5 (pedido del PO con un recibo real): condonar escribiendo un monto, el rotulo
  // «Condonada» y lo vencido cuota por cuota. Se condona EN MEMORIA con el mismo reparto del
  // modal (`planCondonacion` + `aplicarCondonacion`; la suite condonacion fija que el endpoint
  // reparte igual). El caso es el credito de solo intereses del fixture con cuotas de $300.000.
  R.seccion('S — condonación con monto, «Condonada» y lo vencido cuota por cuota (post-4.1.5)');
  const ID = '1773655076017', hasta = '2026-11-02';
  const L0 = L(ID);
  const emitir = fn => { CAP.pdfs.length = 0; fn(); return CAP.pdfs.length === 1 ? sinMarco(CAP.pdfs[0].html) : ''; };
  // `sinTags` deja el espacio duro de `fmt` como espacio comun: se compara con la cifra normalizada igual.
  const visible = h => sinTags(h.replace(/<style[\s\S]*?<\/style>/gi, '')).replace(/\u00a0/g, ' ');
  const pesos = n => S.fmt(n).replace(/\u00a0/g, ' ');
  const filasVenc = h => { const t = (/<div class="r-sec r-venc">[\s\S]*?<\/table>/.exec(h) || [''])[0];
    return { tabla: t, filas: (t.match(/<tr>[\s\S]*?<\/tr>/g) || []).filter(f => f.indexOf('<td') !== -1), tot: (t.match(/<tr class="r-tot">/g) || []).length }; };
  // Las vencidas al corte quedan En Mora (la auto-mora de la app, ese dia).
  const P1 = pays.map(p => p.prestamoId === ID && p.estadoPago === 'Pendiente' && p.fechaPago < hasta ? Object.assign({}, p, { estadoPago: 'En Mora' }) : p);
  const mora = P1.filter(p => p.prestamoId === ID && p.estadoPago === 'En Mora');
  ponerTema('light');

  // Sin condonar: las 8 vencidas, una fila cada una, y el total UNA vez al final.
  const h0 = emitir(() => S.generateReciboGeneral([L0], P1, '', { hasta }));
  const v0 = filasVenc(h0);
  R.check('S0 ANTI-VACIO: 8 cuotas vencidas de $300.000', mora.length === 8 && mora.every(p => Math.round(p.cuotaTotal) === 300000), mora.length);
  R.check('S1 cuota por cuota: una fila por cada vencida, sin filas agrupadas ("4 a 8")', v0.filas.length === 8 && !/\d+ a \d+/.test(visible(v0.tabla)), v0.filas.length);
  R.check('S1 el total va UNA vez, al final y no en un <tfoot> (Chromium lo repetia al pie de cada hoja)', v0.tot === 1 && v0.tabla.indexOf('<tfoot>') === -1, v0.tot);

  // Condonar $1.700.000: las 5 mas viejas enteras y $200.000 de la sexta.
  const plan = S.planCondonacion(mora, 1700000);
  R.eq('S2 el monto se reparte de la cuota mas vieja a la mas nueva; la ultima, en parte',
    plan.filas.map(f => f.condonar), [300000, 300000, 300000, 300000, 300000, 200000, 0, 0]);
  const P2 = S.aplicarCondonacion(P1, plan);
  const L2 = Object.assign({}, L0, { interesesCondonados: 1700000 });
  const h2 = emitir(() => S.generateReciboGeneral([L2], P2, '', { hasta }));
  const t2 = visible(h2), v2 = filasVenc(h2);
  R.check('S3 lo vencido: 3 cuotas ($100.000 + $300.000 + $300.000), y la que quedo en parte dice cuanto se condono',
    v2.filas.length === 3 && /se condonó \$\s200\.000/.test(visible(v2.filas[0])) && visible(v2.filas[0]).indexOf(pesos(100000)) !== -1 &&
    t2.indexOf('3 cuotas vencidas') !== -1 && visible(v2.tabla).indexOf('Total vencido') !== -1 && visible(v2.tabla).indexOf(pesos(700000)) !== -1, visible(v2.tabla));
  R.check('S4 la leyenda cuenta las condonadas aparte de las pagadas', /3 pagadas/.test(t2) && /5 condonadas/.test(t2) && /3 vencidas/.test(t2), (/\d+ pagadas[^.]{0,80}/.exec(t2) || [''])[0]);
  R.check('S5 el papel le dice al cliente lo que ya se le condono', t2.indexOf('Se te condonaron ' + pesos(1700000) + ' de intereses') !== -1);
  R.check('S6 "Debes hoy" = Liquidar deuda despues de condonar (capital + lo que queda vencido)',
    S.computeLiquidacion(L2, P2.filter(p => p.prestamoId === ID), { hasta }).total === 3700000 && t2.indexOf(pesos(3700000)) !== -1);

  // El cronograma PDF: la columna Estado dice «Condonada» y el interes lleva lo condonado.
  const c2 = emitir(() => S.generateCronogramaPDF(L2, P2.filter(p => p.prestamoId === ID), false));
  R.check('S7 cronograma: 5 cuotas «Condonada» y lo condonado bajo su interes (también la que quedo en parte)',
    (c2.match(/badge-condonada">Condonada</g) || []).length === 5 && (c2.match(/Condonado \$\s300\.000/g) || []).length === 5 &&
    (c2.match(/Condonado \$\s200\.000/g) || []).length === 1, (c2.match(/badge-condonada/g) || []).length);

  // Cuotas de dos años distintos: las fechas llevan el año (sin el, "7 de marzo" saldria dos veces).
  const h3 = emitir(() => S.generateReciboGeneral([L0], P1, '', { hasta: '2027-01-20' }));
  R.check('S8 si alguna vencida es de otro año, las fechas lo dicen', visible(filasVenc(h3).tabla).indexOf('7 de marzo de 2026') !== -1 &&
    visible(h3).indexOf('la más antigua del 7 de marzo de 2026') !== -1, visible(filasVenc(h3).tabla).slice(0, 200));
  R.check('S8 y si todas son del año del corte, no (como siempre)', visible(v0.tabla).indexOf('de 2026') === -1);

  // El recibo de pago: ninguna fila «Vencidas» agrupada en sus casos.
  const cobros = CASOS.filter(c => c.gen === 'generateReciboCobro').map(c => generar(c).html);
  R.check('S9 el recibo de pago tampoco agrupa lo vencido, y su total va una vez',
    cobros.every(h => {
      if (h.indexOf('chip venc">Vencidas<') !== -1) return false;
      const t = (/<div class="r-sec r-venc">[\s\S]*?<\/table>/.exec(h) || [''])[0];
      if (!t) return true;
      const n = (t.match(/<tr>/g) || []).length - 1;   // menos la fila de los titulos
      return (t.match(/<tr class="r-tot">/g) || []).length === (n > 1 ? 1 : 0);
    }), cobros.length);
}

{
  // post-4.1.5: la constancia de condonacion. Cuenta lo APLICADO (la respuesta del endpoint y el
  // cronograma ya condonado), y sus cifras salen de los helpers de siempre.
  R.seccion('T — la constancia de condonación: lo aplicado, cuota por cuota (post-4.1.5)');
  const vis = h => sinTags(h.replace(/<style[\s\S]*?<\/style>/gi, '')).replace(/\u00a0/g, ' ');
  const pesos = n => S.fmt(n).replace(/\u00a0/g, ' ');
  const c1 = condonarEnMemoria(CONDONAR_INT, 1000000, '2026-07-31', 'Acuerdo <pago> & cia');
  const d1 = S.htmlConstanciaCondonacion(c1.loan, c1.pays, c1.cond, { dark: false });
  const tabla = (/<div class="r-sec cd-cuotas">[\s\S]*?<\/table>/.exec(d1.html) || [''])[0];
  const filas = (tabla.match(/<tr>[\s\S]*?<\/tr>/g) || []).filter(f => f.indexOf('<td') !== -1);
  const tot = vis((/<tr class="r-tot">[\s\S]*?<\/tr>/.exec(tabla) || [''])[0]);
  R.check('T0 ANTI-VACIO: 5 cuotas vencidas de $300.000 y $1.000.000 condonados (3 completas y 1 en parte)',
    c1.cond.cuotas.length === 4 && c1.cond.cuotas.filter(c => c.parcial).length === 1 && c1.cond.condonado === 1000000, c1.cond.cuotas);
  R.check('T1 una fila por cuota condonada, en el orden en que vencieron: 3 «Condonada» y 1 «En parte»',
    filas.length === 4 && (tabla.match(/>Condonada</g) || []).length === 3 && (tabla.match(/chip parte/g) || []).length === 1 &&
    filas.map(f => vis(f).split(' ')[0]).join(',') === c1.cond.cuotas.map(c => c.cuotaN).join(','), filas.map(vis));
  R.check('T2 el total: interés $1.200.000, se condonó $1.000.000 y queda $200.000 (la cuota en parte)',
    tot.indexOf(pesos(1200000)) !== -1 && tot.indexOf(pesos(1000000)) !== -1 && tot.indexOf(pesos(200000)) !== -1, tot);
  R.eq('T2 la cifra grande es lo condonado', vis((/<div class="r-monto">([\s\S]*?)<\/div>/.exec(d1.html) || [, ''])[1]), pesos(1000000));
  const lp0 = c1.cond.pre.pays, liqA = S.computeLiquidacion(c1.cond.pre.loan, lp0, { hasta: '2026-07-31' }), liqD = S.computeLiquidacion(c1.loan, c1.pays, { hasta: '2026-07-31' });
  const t1 = vis(d1.html);
  R.check('T3 "Así queda": lo vencido baja a $500.000 (antes $1.500.000) y "Debes hoy" baja exactamente lo condonado',
    t1.indexOf('Lo vencido ' + pesos(500000)) !== -1 && t1.indexOf('antes ' + pesos(1500000)) !== -1 &&
    liqA.total - liqD.total === 1000000 && t1.indexOf('Debes hoy ' + pesos(liqD.total)) !== -1 && t1.indexOf('antes ' + pesos(liqA.total)) !== -1, t1.slice(t1.indexOf('Así queda'), t1.indexOf('Así queda') + 260));
  R.check('T4 el capital no cambia, y el papel lo dice', t1.indexOf('Capital ' + pesos(liqA.capitalPendiente) + ' sin cambios') !== -1 && liqA.capitalPendiente === liqD.capitalPendiente);
  R.check('T5 dice que no es un pago y escapa el motivo', t1.indexOf('No es un pago') !== -1 && t1.indexOf('no entró dinero') !== -1 &&
    d1.html.indexOf('Acuerdo &lt;pago&gt; &amp; cia') !== -1 && d1.html.indexOf('<pago>') === -1);
  R.eq('T6 el nombre de archivo: documento, cliente, lo condonado y la fecha', d1.fname, 'Constancia de condonación - Elena Vargas - $1.000.000 - 2026-07-31');
  // En dolares: solo dolares, tambien en el nombre; todo el interes de una cuota de capital + intereses.
  const c2 = condonarEnMemoria(CONDONAR_USD, null, '2026-07-31');
  const d2 = S.htmlConstanciaCondonacion(c2.loan, c2.pays, c2.cond, { dark: true });
  R.check('T7 en dolares: «Queda el capital» y el nombre en dolares', c2.cond.cuotas.length === 1 && d2.html.indexOf('Queda el capital') !== -1 &&
    /^Constancia de condonación - .* - USD \$[\d,]+\.\d\d - 2026-07-31$/.test(d2.fname), d2.fname);
  // Credito abierto: el devengo antes, lo condonado y lo que queda (antes - condonado).
  const lpD = pays.filter(p => p.prestamoId === 'fixture-diario-01');
  const pend = Math.round(S.estadoDiario(L('fixture-diario-01'), lpD, '2026-08-31').interesPendiente);
  const c3 = condonarEnMemoria('fixture-diario-01', Math.floor(pend / 2), '2026-08-31');
  const t3 = vis(S.htmlConstanciaCondonacion(c3.loan, c3.pays, c3.cond, { dark: false }).html);
  R.check('T8 credito abierto: devengo ' + pend + ', se condona la mitad y queda el resto (el devengo descuenta lo condonado)',
    pend > 0 && t3.indexOf('Interés devengado ' + pesos(pend)) !== -1 && t3.indexOf('Se condonó ' + pesos(Math.floor(pend / 2))) !== -1 &&
    t3.indexOf('Queda por pagar ' + pesos(pend - Math.floor(pend / 2))) !== -1, t3.slice(t3.indexOf('Qué se condonó'), t3.indexOf('Qué se condonó') + 200));
}

{
  // post-4.1.6 (decision del PO tras la primera condonacion con monto en produccion): el recibo de
  // pago lista SOLO lo vencido ("Lo que esta vencido"), con un solo formato de fecha, y cuando el
  // cobro salda una cuota condonada en parte dice cuanto faltaba y cuanto se condono. Se arma el
  // caso real en memoria: el credito de solo intereses del fixture, condonado en $1.700.000.
  R.seccion('U — recibo de pago: solo lo vencido, un formato de fecha, la cuota condonada en parte (post-4.1.6)');
  const ID = '1773655076017', hasta = '2026-11-02';
  const vis = h => sinTags(h.replace(/<style[\s\S]*?<\/style>/gi, '')).replace(/\u00a0/g, ' ');
  const pesos = n => S.fmt(n).replace(/\u00a0/g, ' ');
  const emitir = fn => { CAP.pdfs.length = 0; fn(); return CAP.pdfs.length === 1 ? sinMarco(CAP.pdfs[0].html) : ''; };
  const tablaDe = h => (/<div class="r-sec r-venc">[\s\S]*?<\/table>/.exec(h) || [''])[0];
  const filasDe = t => (t.match(/<tr>[\s\S]*?<\/tr>/g) || []).filter(f => f.indexOf('<td') !== -1);
  const P1 = pays.map(p => p.prestamoId === ID && p.estadoPago === 'Pendiente' && p.fechaPago < hasta ? Object.assign({}, p, { estadoPago: 'En Mora' }) : p);
  const mora = P1.filter(p => p.prestamoId === ID && p.estadoPago === 'En Mora');
  const P2 = S.aplicarCondonacion(P1, S.planCondonacion(mora, 1700000));
  const L2 = Object.assign({}, L(ID), { interesesCondonados: 1700000 });
  const lp2 = P2.filter(p => p.prestamoId === ID);
  // Cobrar `monto` sobre el estado condonado: el plan es el del motor y el "despues" salda las
  // cuotas que el plan salda (lo que haria /partial).
  const cobrar = monto => {
    const plan = S.planCascada(L2, lp2, { obligacionCOP: monto, cajaCOP: monto, obligacionUSD: 0 });
    const salda = {}; plan.pasos.forEach(p => { if (p.salda && p.payId) salda[p.payId] = true; });
    const post = P2.map(p => salda[p.id] ? Object.assign({}, p, { estadoPago: 'Pagado', partialPaid: p.cuotaTotal, montoCOPRecibido: p.cuotaTotal }) : p);
    return { plan, post };
  };
  ponerTema('light');
  const vivas = lp2.filter(p => p.estadoPago === 'En Mora');
  R.check('U0 ANTI-VACIO: tras condonar $1.700.000 quedan 3 vencidas ($100.000 + $300.000 + $300.000)',
    vivas.length === 3 && vivas.map(S.pendCuota).join(',') === '100000,300000,300000', vivas.map(S.pendCuota));

  // Paga todo lo vencido: no queda tabla (la proxima esta en "Lo que sigue").
  const c1 = cobrar(700000);
  const h1 = emitir(() => S.generateReciboCobro(L2, c1.post, { fecha: hasta, pasos: c1.plan.pasos, pre: {} }));
  const t1 = vis(h1);
  R.check('U1 sin nada vencido no hay tabla de lo vencido: ni "Tus cuotas", ni "Por vencer", ni el total de las 3 cuotas generadas adelante',
    c1.plan.pasos.length === 3 && tablaDe(h1) === '' && t1.indexOf('Tus cuotas') === -1 && t1.indexOf('Por vencer') === -1 &&
    t1.indexOf('Total de estas cuotas') === -1 && t1.indexOf('Tu próxima cuota') !== -1 && t1.indexOf('Quedaste al día') !== -1, c1.plan.pasos.length);
  // post-4.1.6 (opcion A): la fila de la cuota condonada en parte dice cuanto se condono, y su interes es lo cobrado.
  const filasAp = (/Cómo se aplicó tu pago[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/.exec(h1) || [, ''])[1].match(/<tr>[\s\S]*?<\/tr>/g) || [];
  R.check('U2 la cuota condonada en parte: su fila dice cuanto se condono y su interes es lo que faltaba ($100.000)',
    filasAp.length === 3 && vis(filasAp[0]).indexOf(pesos(200000) + ' de intereses se condonaron') !== -1 && vis(filasAp[0]).indexOf(pesos(100000)) !== -1,
    filasAp.map(vis));
  const ri = (h1.match(/<span class="r-i">[^<]*<\/span>/g) || []).map(x => +vis(x).replace(/[^\d]/g, ''));
  R.check('U2 y esa cifra no se suma dos veces: el interes declarado sigue siendo lo cobrado ($700.000)',
    ri.length === 3 && ri.reduce((a, b) => a + b, 0) === 700000, ri);
  // Bug #105 (2026-12-13): una cuota condonada (saldada por el perdon, sin dinero) NO es una cuota pagada.
  // La version B decia "Llevas 11 cuotas pagadas": 6 con dinero (1-3 y las 3 de este pago) y las 5 condonadas.
  const regs1 = c1.post.filter(p => p.prestamoId === ID && S.esCuotaRegular(p));
  const nPag1 = regs1.filter(p => p.estadoPago === 'Pagado' && !S.esCondonada(p)).length, nCond1 = regs1.filter(S.esCondonada).length;
  R.check('U7 ANTI-VACIO: tras este pago hay 6 cuotas pagadas con dinero y 5 condonadas, todas guardadas «Pagado»',
    nPag1 === 6 && nCond1 === 5 && regs1.filter(p => p.estadoPago === 'Pagado').length === 11, [nPag1, nCond1]);
  R.check('U7 el avance cuenta las condonadas APARTE: «6 cuotas pagadas y 5 condonadas por acuerdo» (antes «11 cuotas pagadas»)',
    h1.indexOf('Llevas <b>6 cuotas pagadas</b> y <b>5 condonadas</b> por acuerdo.') !== -1 && t1.indexOf('11 cuotas pagadas') === -1,
    (/Llevas[^.]*\./.exec(t1) || [''])[0]);
  R.check('U7 y dice cuantos intereses se condonaron (5 x $300.000 + $200.000 de la novena)',
    /Intereses condonados por acuerdo\s*\$\s1\.700\.000/.test(t1), (/Intereses condonados[^$]*\$\s[\d.]+/.exec(t1) || [''])[0]);
  // La barra: con `condonadas` una cuota condonada va en gris; sin la opcion (el recibo general) nada cambia.
  const conC = S.rbBarraCuotas(regs1, null, { condonadas: true }), sinC = S.rbBarraCuotas(regs1, null);
  R.check('U8 la barra pinta las condonadas en gris (clase «condonada») y no en verde; sin la opcion, como antes',
    (conC.match(/class="condonada"/g) || []).length === 5 && (conC.match(/class="pagada"/g) || []).length === 6 &&
    sinC.indexOf('condonada') === -1 && (sinC.match(/class="pagada"/g) || []).length === 11, [(conC.match(/class="condonada"/g) || []).length]);

  // Paga solo las dos mas viejas: la tabla lleva SOLO la que sigue vencida, con su total.
  const c2 = cobrar(400000);
  const h2 = emitir(() => S.generateReciboCobro(L2, c2.post, { fecha: hasta, pasos: c2.plan.pasos, pre: {} }));
  const tb2 = tablaDe(h2), f2 = filasDe(tb2);
  R.check('U3 "Lo que está vencido": una fila por cuota vencida con su atraso, sin la proxima ni las por venir; con una sola, sin total',
    f2.length === 1 && vis(tb2).indexOf('Lo que está vencido') !== -1 && vis(tb2).indexOf('Total vencido') === -1 &&
    vis(f2[0]).indexOf(pesos(300000)) !== -1 && / \d+ días? /.test(' ' + vis(f2[0]) + ' ') &&
    tb2.indexOf('chip prox') === -1 && tb2.indexOf('Por vencer') === -1 && vis(h2).indexOf('Tus cuotas') === -1, vis(tb2));
  R.check('U3 las fechas del mismo año que el recibo, sin el año', vis(tb2).indexOf(' de 2026') === -1, vis(tb2));

  // Una vencida de otro año: TODAS las fechas de la tabla llevan el año (un solo formato).
  const ant = lp2.filter(p => p.estadoPago === 'Pagado' && p.fechaPago < '2026-01-01' && !(S.condonadoDe(p) > 0))[0];
  const post3 = c2.post.map(p => ant && p.id === ant.id ? Object.assign({}, p, { estadoPago: 'En Mora', partialPaid: 0, montoCOPRecibido: 0 }) : p);
  const h3 = emitir(() => S.generateReciboCobro(L2, post3, { fecha: hasta, pasos: c2.plan.pasos, pre: {} }));
  const f3 = filasDe(tablaDe(h3)).map(vis);
  R.check('U4 si una fila es de otro año, todas llevan el año (antes: "7 de diciembre" junto a "7 ene 2027")',
    !!ant && f3.length === 2 && f3.every(f => / de 20\d\d /.test(f + ' ')), f3);

  // Anti-trivial de la nota: un cobro sin condonacion no la lleva.
  const sinCond = CASOS.filter(c => c.gen === 'generateReciboCobro').map(c => generar(c).html);
  R.check('U5 sin cuotas condonadas, la nota no aparece', sinCond.every(h => h.indexOf('se condonaron') === -1), sinCond.length);
  R.check('U5 ni el avance habla de condonadas, ni la barra trae su regla de CSS (las lineas base no se mueven)',
    sinCond.every(h => h.indexOf('por acuerdo') === -1 && h.indexOf('.r-av .condonada') === -1), sinCond.length);
  R.check('U6 la tabla de lo vencido no lista cuotas por venir y ningun recibo agrupa filas ("10 a 12")',
    sinCond.every(h => { const tv = tablaDe(h); return tv.indexOf('Por vencer') === -1 && tv.indexOf('chip prox') === -1 && h.indexOf('Por vencer') === -1 && !/<td>\d+ a \d+<\/td>/.test(h); }), sinCond.length);
}

{
  // post-4.1.6 (opcion A del PO): el recibo de pago es la gemela de la propuesta. "Como se aplico tu
  // pago" es una tabla sin fila de total: sus filas (intereses + capital) suman EXACTAMENTE lo que
  // dice el titular, en la moneda visible; y no imprime una columna que ninguna fila usa.
  R.seccion('recibo de pago · la tabla «Cómo se aplicó tu pago» (post-4.1.6, opción A)');
  const aU = t => /USD/.test(t) ? Math.round(+t.replace(/[^\d.]/g, '') * 100) : +t.replace(/[^\d]/g, '');
  let nRC = 0, nRCusd = 0; const malasRC = [];
  for (const caso of CASOS.filter(c => c.gen === 'generateReciboCobro')) {
    const html = sinMarco(generar(caso).html);
    const hero = (/<div class="r-monto">([^<]+)<\/div>/.exec(html) || [, ''])[1];
    const tabla = (/Cómo se aplicó tu pago[^<]*<\/div>(?:<div class="r-sec-d">[^<]*<\/div>)?<table class="r-t">([\s\S]*?)<\/table>/.exec(html) || [, ''])[1];
    if (!hero || !tabla) { malasRC.push(caso.nombre + ': sin titular o sin tabla'); continue; }
    nRC++; if (/USD/.test(hero)) nRCusd++;
    const montos = (tabla.match(/<span class="r-[imka]">[^<]*<\/span>/g) || []).map(x => aU(x.replace(/<[^>]+>/g, '')));
    const suma = montos.reduce((a, b) => a + b, 0);
    if (suma !== aU(hero)) malasRC.push(caso.nombre + ': titular ' + hero + ', las filas suman ' + suma);
    const conInt = /<th class="n">Intereses<\/th>/.test(tabla), conCap = /<th class="n">Capital<\/th>/.test(tabla);
    if (conInt !== /class="r-[im]"/.test(tabla)) malasRC.push(caso.nombre + ': columna Intereses ' + (conInt ? 'vacia' : 'que falta'));
    if (conCap !== /class="r-[ka]"/.test(tabla)) malasRC.push(caso.nombre + ': columna Capital ' + (conCap ? 'vacia' : 'que falta'));
    if (/<tr class="r-tot">/.test(tabla)) malasRC.push(caso.nombre + ': la tabla de lo aplicado lleva fila de total');
  }
  R.check('RC1 ANTI-VACIO: los recibos de pago tienen su tabla, en pesos y en dolares', nRC >= 6 && nRCusd >= 2 && nRC > nRCusd, { nRC, nRCusd });
  R.check('RC2 las filas suman la cifra del titular, sin fila de total y sin columnas vacias', malasRC.length === 0, malasRC.join('\n      '));
}

{
  // 2026-12-11: "antes $X" bajo la proxima cuota es lo que valia ESA cuota antes de que un abono la
  // regenerara. Al saldar la penultima cuota (176.856) la que sigue es la ultima (162.000): el recibo
  // decia "antes $ 176.856", el valor de la cuota que se acababa de pagar.
  R.seccion('recibo de pago · el «antes» de la próxima cuota es de esa misma cuota (2026-12-11)');
  const vis = h => sinTags(h.replace(/<style[\s\S]*?<\/style>/gi, '')).replace(/\u00a0/g, ' ');
  const emitir = fn => { CAP.pdfs.length = 0; fn(); return CAP.pdfs.length === 1 ? sinMarco(CAP.pdfs[0].html) : ''; };
  const ID = '1773656401497', q9 = pays.find(p => p.prestamoId === ID && p.cuotaN === 9), q10 = pays.find(p => p.prestamoId === ID && p.cuotaN === 10);
  R.check('AN0 ANTI-VACIO: la cuota 9 y la 10 del caso valen distinto (176.856 y 162.000)', q9 && q10 && q9.cuotaTotal === 176856 && q10.cuotaTotal === 162000,
    [q9 && q9.cuotaTotal, q10 && q10.cuotaTotal]);
  ponerTema('light');
  const t1 = vis(emitir(() => reciboBoton(pays, ID, 9, '2026-08-15', 176856, 0)));
  R.check('AN1 al saldar la cuota 9 la proxima (la 10) no dice "antes" con el valor de la 9',
    t1.indexOf('162.000') !== -1 && t1.indexOf('antes $ 176.856') === -1, t1.slice(t1.indexOf('Así quedó'), t1.indexOf('Así quedó') + 400));
  // Control: sin `cuotaN` en el estado de antes (llamador viejo) tampoco, porque el pago no trae abono.
  const b2 = pagoBoton(pays, ID, 9, '2026-08-15', 176856, 0); delete b2.cobro.pre.cuotaN;
  const t2 = vis(emitir(() => S.generateReciboCobro(b2.loan, b2.pays, b2.cobro)));
  R.check('AN2 un estado de antes sin cuotaN: sin abono no hay "antes" de la cuota', t2.indexOf('162.000') !== -1 && t2.indexOf('antes $ 176.856') === -1);
  // Anti-trivial: un abono que REGENERA la misma cuota si lo dice. pdf-render no ejecuta el abono, asi que el
  // estado de antes se arma: la misma cuota (3) valia 514.380 antes del abono y hoy vale 450.000.
  const IDA = '17795544041379obc', cA = cobroDe(L(IDA), pays);
  cA.pre = Object.assign({}, cA.pre, { cuota: 514380, cuotaN: 3 });
  const tA = vis(emitir(() => S.generateReciboCobro(L(IDA), pays, cA)));
  const iA = tA.indexOf('Tu próxima cuota');
  R.check('AN3 ANTI-TRIVIAL: un abono que regenera la proxima cuota sigue diciendo su "antes"',
    iA !== -1 && tA.slice(iA, iA + 120).indexOf('antes $ 514.380') !== -1, tA.slice(iA, iA + 120));
  cA.pre.cuotaN = 4;
  const tA2 = vis(emitir(() => S.generateReciboCobro(L(IDA), pays, cA)));
  R.check('AN3 y si el valor de antes era de OTRA cuota, no', tA2.indexOf('Tu próxima cuota') !== -1 && tA2.indexOf('antes $ 514.380') === -1);
  // El cierre del recibo (2026-12-11): la ultima seccion, las observaciones y el pie van en UN bloque que no
  // se parte (`rc-final`), asi el pie nunca queda solo en una hoja. pdf-nativo lo imprime de verdad.
  const recibosCI = CASOS.filter(c => c.gen === 'generateReciboCobro').map(c => ({ c, h: sinMarco(generar(c).html) }));
  const cierreDe = h => { const i = h.indexOf('<div class="rc-final">'); return i === -1 ? '' : h.slice(i); };
  const malCI = recibosCI.filter(x => { const k = cierreDe(x.h); return !k || k.indexOf('class="r-pie"') === -1 ||
    (x.h.indexOf('r-sec r-venc') !== -1 && k.indexOf('r-sec r-venc') === -1) ||
    (x.h.indexOf('r-sec r-venc') === -1 && x.h.indexOf('PAZ Y SALVO') === -1 && k.indexOf('class="r-sec"') === -1); }).map(x => x.c.nombre);
  R.check('CI el pie va en el cierre con la ultima seccion (lo vencido, si hay), en todos los recibos de pago',
    malCI.length === 0 && recibosCI.some(x => cierreDe(x.h).indexOf('r-sec r-venc') !== -1), malCI);
  R.check('CI el cierre no se parte entre hojas', recibosCI.length > 0 && recibosCI[0].h.indexOf('.rc-final{break-inside:avoid}') !== -1);
  // post-4.3.2 (decision del PO): el avance NO lleva el acumulado de intereses pagados, en ninguna modalidad
  // ni moneda. Conserva la frase, la barra, cuanto bajo el capital y el capital pendiente.
  const conAvance = recibosCI.filter(x => vis(x.h).indexOf('Avance de tu préstamo') !== -1);
  const conIntPag = recibosCI.filter(x => /intereses pagados/i.test(vis(x.h))).map(x => x.c.nombre);
  R.check('AV1 ningun recibo de pago dice «Intereses pagados hasta hoy»', conIntPag.length === 0, conIntPag);
  R.check('AV1 ANTI-TRIVIAL: el avance sigue en los recibos, en pesos y en dolares',
    conAvance.length >= 8 && conAvance.some(x => /USD/.test(vis(x.h))) && conAvance.some(x => !/USD/.test(vis(x.h))),
    conAvance.map(x => x.c.nombre));
  // 2026-12-23 (decision del PO): el capital pendiente va SIEMPRE. Se callaba si «Para cancelar todo hoy» era
  // la misma cifra (todo cliente al dia) y «Este pago bajó tu capital en» quedaba solo.
  const sinCapPend = conAvance.filter(x => !/<div class="rc-av-cif">(?:<div><span>Este pago bajó tu capital en<\/span><b>[^<]+<\/b><\/div>)?<div><span>Capital pendiente<\/span><b>[^<]+<\/b><\/div>/.test(x.h)).map(x => x.c.nombre);
  R.check('AV2 el capital pendiente sale en todos los recibos con avance, al lado de lo que bajó', sinCapPend.length === 0, sinCapPend);
  R.check('AV2 ANTI-TRIVIAL: hay recibos donde es la misma cifra de «Para cancelar todo hoy», y otros que dicen cuánto bajó',
    conAvance.filter(x => vis(x.h).indexOf('solo tu capital pendiente') !== -1).length >= 3 &&
    conAvance.some(x => vis(x.h).indexOf('Este pago bajó tu capital en') !== -1));
}

{
  // post-4.1.6 (opcion A del PO): el monto del abono va UNA vez, arriba ("Si abonas"), y la tabla
  // "Como se aplicaria" no lleva fila de total: sus filas (intereses + capital) suman EXACTAMENTE esa
  // cifra en la moneda visible. En dolares cada fila son los dolares del paso (los que el cliente entrega).
  R.seccion('propuesta · las filas de «Cómo se aplicaría» suman la cifra del titular (post-4.1.6)');
  const aUnidades = t => /USD/.test(t) ? Math.round(+t.replace(/[^\d.]/g, '') * 100) : +t.replace(/[^\d]/g, '');
  let nPA = 0, nPAusd = 0; const malasPA = [];
  for (const caso of CASOS.filter(c => c.gen === 'generatePropuestaAbono')) {
    const html = sinMarco(generar(caso).html);
    const hero = (/<div class="r-monto">([^<]+)<\/div>/.exec(html) || [, ''])[1];
    const tabla = (/Cómo se aplicaría[^<]*<\/div><table class="r-t">[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/.exec(html) || [, ''])[1];
    if (!hero || !tabla) continue;
    nPA++; if (/USD/.test(hero)) nPAusd++;
    const celdas = tabla.match(/<td class="n">([^<]*)<\/td>/g) || [];
    const suma = celdas.reduce((t, c) => { const v = c.replace(/<[^>]+>/g, ''); return t + (/\d/.test(v) ? aUnidades(v) : 0); }, 0);
    if (suma !== aUnidades(hero)) malasPA.push(caso.nombre + ': titular ' + hero + ', las filas suman ' + suma);
    const veces = html.split(hero).length - 1;
    if (veces !== 1) malasPA.push(caso.nombre + ': el monto ' + hero + ' aparece ' + veces + ' veces');
  }
  R.check('PA1 ANTI-VACIO: propuestas con tabla, en pesos y en dolares', nPA >= 3 && nPAusd >= 2 && nPA > nPAusd, { nPA, nPAusd });
  R.check('PA2 las filas suman la cifra del titular, que aparece una sola vez en el documento', malasPA.length === 0, malasPA.join('\n      '));
}

{
  // 4.1.4 (bloque 4): en dolares, el TOTAL POR PAGAR del recibo de pago y de la propuesta es la suma de
  // sus filas ya convertidas. Hasta 4.1.3 se convertia la suma en pesos y el pie decia USD 1,600.01
  // bajo cuatro cuotas de USD 400.00. Se lee el papel tal como se imprime.
  R.seccion('dolares · el total por pagar es la suma de las filas impresas (4.1.4)');
  const centavos = t => Math.round(+String(t).replace(/[^\d.]/g, '') * 100);
  const montosB = h => (h.match(/<b>USD \$[\d,]+\.\d\d<\/b>/g) || []).map(x => centavos(x.replace(/<[^>]+>|USD \$|,/g, '')));
  let nRec = 0, nProp = 0, nPropTot = 0, descuadreViejo = 0; const malasQ = [];
  for (const caso of CASOS.filter(c => (c.gen === 'generateReciboCobro' || c.gen === 'generatePropuestaAbono') &&
                                       loansDelCaso(c).every(l => l.moneda === 'USD') && loansDelCaso(c).length)) {
    const html = sinMarco(generar(caso).html);
    if (caso.gen === 'generateReciboCobro') {
      // post-4.1.6 la tabla es solo lo vencido: su pie suma sus filas, y "Te falta por pagar" suma
      // lo que queda de CADA cuota viva ya convertida (las filas persistidas que el recibo leyo).
      const L0 = loansDelCaso(caso)[0];
      const datos = caso.nombre === 'cobro-hero-un-solo-pago' ? paysHero : caso.datos ? caso.datos() : pays;
      const quedan = datos.filter(p => L0 && p.prestamoId === L0.id && S.esCuotaRegular(p) && p.estadoPago !== 'Pagado' && S.pendCuota(p) > 0);
      const sumaU = quedan.reduce((s2, p) => s2 + Math.round(S.pendCuota(p) / L0.trmAcordada * 100), 0);
      const t = (/<div class="r-sec r-venc">[\s\S]*?<\/table>/.exec(html) || [''])[0];
      const falta = centavos((/(?:Si sigues con tus cuotas|Te falta por pagar|Te falta un solo pago)<\/div><div class="r-tar-v">USD \$([\d,.]+)/.exec(html) || [, '0'])[1].replace(/,/g, ''));
      if (!t && !falta) continue;
      nRec++;
      if (t) {
        const filas = ((/<tbody>([\s\S]*?)<\/tbody>/.exec(t) || [, ''])[1].match(/<tr>[\s\S]*?<\/tr>/g) || []);
        const suma = filas.reduce((s, f) => { const m = montosB(f); return s + (m.length ? m[m.length - 1] : 0); }, 0);
        const pie = centavos(sinTags((/<tr class="r-tot">([\s\S]*?)<\/tr>/.exec(t) || [, ''])[1]).replace(/^[^\d]*/, ''));
        // Con una sola fila no hay pie (repetiria su cifra, 2026-12-11).
        if (filas.length > 1 ? pie !== suma : pie !== 0) malasQ.push(caso.nombre + ': el pie ' + pie / 100 + ' no es la suma de las filas ' + suma / 100);
      }
      if (falta && falta !== sumaU) malasQ.push(caso.nombre + ': "Si sigues con tus cuotas" ' + falta / 100 + ' != la suma de lo que queda ' + sumaU / 100);
      // Lo que la regla VIEJA imprimia: la conversion de la suma en pesos (anti-vacio).
      if (falta) {
        const cop = quedan.reduce((s2, p) => s2 + S.pendCuota(p), 0);
        if (Math.round(cop / L0.trmAcordada * 100) !== sumaU) descuadreViejo++;
      }
    } else {
      nProp++;
      const tot = (/Si sigues con tus cuotas<\/div><div class="r-tar-v">USD \$([\d,.]+)/.exec(html) || [, ''])[1];
      const filas = (/Así quedarían tus cuotas<\/div><table class="r-t">[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/.exec(html) || [, ''])[1].match(/<tr>[\s\S]*?<\/tr>/g) || [];
      const sub = /a pagar <b>USD \$([\d,.]+)<\/b>/.exec(html);
      if (!tot || !filas.length) continue;
      const valor = f => montosB(f)[0];
      const suma = filas.reduce((s, f, i) => s + (i === 0 && sub ? centavos(sub[1].replace(/,/g, '')) : valor(f)), 0);
      if (centavos(tot.replace(/,/g, '')) !== suma) malasQ.push(caso.nombre + ': "Si sigues con tus cuotas" ' + tot + ' no es la suma de lo que falta de cada cuota ' + suma / 100);
      nPropTot++;
    }
  }
  R.check('Q1 ANTI-VACIO: recibos y propuestas en dolares, y al menos uno donde convertir la suma en pesos daba otra cifra',
          nRec >= 2 && nProp >= 2 && nPropTot >= 2 && descuadreViejo >= 1, { recibos: nRec, propuestas: nProp, propuestasConTotal: nPropTot, descuadreViejo: descuadreViejo });
  R.check('Q2 el pie = la suma de sus filas, y «Si sigues con tus cuotas» = la suma de lo que queda de cada cuota, en el recibo y en la propuesta', malasQ.length === 0, malasQ.join('\n      '));
  // El recibo del boton Pago, en el SEGUNDO pago de una cuota en dolares: si los dolares cubren lo que
  // falta, la cuota se salda (misma regla del backend, `cierraEnDolares`) y el papel lo dice. Antes solo
  // miraba si ESE pago cubria la cuota entera y lo titulaba "Recibo de Abono Parcial". Se arma en memoria
  // una cuota cuyo valor en dolares cae pasado el medio centavo, donde la regla vieja fallaba. Desde
  // 2026-12-11 el recibo es el del cobro (`pagoBoton`): la cuota tiene que salir "saldada".
  {
    const lU = L('1782151590658w66y'), trm = +lU.trmAcordada, js = x => Math.floor(x + 0.5);
    // Se busca una cuota (en pesos, cerca de USD 400) y un primer pago con los que la regla vieja dejaba
    // la cuota abierta: la cuota en dolares redondea hacia arriba y lo que falta, hacia abajo.
    let u1 = 0, C = 0;
    for (let k = js(400 * trm); k < js(401 * trm) && !u1; k++) {
      for (let c = 10000; c < 10200 && !u1; c++) {
        const P0 = js(c / 100 * trm), falta = S.faltaUSD({ cuotaTotal: k, partialPaid: P0 }, trm);
        if (P0 + js(falta * trm) < k && c / 100 + falta < Math.round(k / trm * 100) / 100 - 0.005) { u1 = c / 100; C = k; }
      }
    }
    const base = Object.assign({}, cuota('1782151590658w66y', 2), { cuotaTotal: C, estadoPago: 'Pendiente' });
    const conAbono = Object.assign({}, base, { partialPaid: js(u1 * trm), montoUSDRecibido: u1, montoCOPRecibido: js(u1 * trm) });
    const falta = S.faltaUSD(conAbono, trm);
    const baseQ3 = pays.map(p => p.id === conAbono.id ? conAbono : p);
    CAP.pdfs.length = 0;
    reciboBoton(baseQ3, '1782151590658w66y', 2, '2026-07-31', js(falta * trm), falta);
    const h = CAP.pdfs.length ? CAP.pdfs[0].html : '';
    R.check('Q3 ANTI-VACIO: hay un primer pago con el que la regla vieja dejaba la cuota abierta', u1 > 0, u1);
    R.check('Q3 el recibo del segundo pago, por lo que falta en dolares, dice que la cuota quedo saldada',
      h.indexOf('Cuota 2 · saldada') !== -1 && h.indexOf('Cuota 2 · en parte') === -1, sinTags(h).slice(0, 300));
  }
}

{
  // Punto 5 (post-4.0.0): el NOMBRE DE ARCHIVO de cada documento. Regla: `Documento - Cliente -
  // detalle - fecha`, armado SOLO por `nombrePdf` (pdf/nombres.js) y limpiado otra vez por la capa
  // nativa (desktop/nombre-archivo.js) antes de armar la ruta.
  R.seccion('nombres de archivo · Documento - Cliente - detalle - fecha (punto 5)');
  const PROHIBIDO = /[\\/:*?"<>|\u0000-\u001f ]/;
  const ROTULOS = Object.keys(S.PDF_DOCUMENTOS).map(k => S.PDF_DOCUMENTOS[k]);
  const malosP = [];
  nombresPorCaso.forEach(n => {
    const f = n.fname, et = n.caso.nombre + ': "' + f + '"';
    if (PROHIBIDO.test(f) || /  /.test(f) || /[. ]$/.test(f) || f.length > 150) malosP.push(et + ' (caracter o forma invalida)');
    if (!ROTULOS.some(r => f.indexOf(r + ' - ') === 0)) malosP.push(et + ' (no empieza por el nombre de un documento)');
    if (!/\d{4}-\d{2}-\d{2}$/.test(f)) malosP.push(et + ' (no termina en la fecha)');
    const ls = loansDelCaso(n.caso);
    if (n.gen !== 'generateReportePrestamosPDF' && n.gen.indexOf('Unificacion') === -1 && ls.length &&
        !ls.some(l => f.indexOf(' - ' + l.nombre + ' - ') !== -1)) malosP.push(et + ' (no nombra al cliente del caso)');
  });
  R.check('P1 los ' + nombresPorCaso.length + ' casos: nombre válido en Windows y Mac, empieza por el documento, nombra al cliente y termina en la fecha',
          nombresPorCaso.length === CASOS.length && malosP.length === 0, malosP.slice(0, 8).join('\n      '));
  // P2 — el "Recibo de pago" (2026-12-11: el mismo de los dos botones) nombra las CUOTAS que el pago toco
  // (pedido del PO) y el MONTO. Un pago unico no tiene cuotas, y un cobro que solo abona a capital no toca
  // ninguna. (Un "Paz y salvo" del mismo prestamo y el mismo dia SI es el mismo documento: un prestamo se
  // salda una sola vez.)
  const rp = nombresPorCaso.filter(n => n.fname.indexOf('Recibo de pago - ') === 0);
  // Lleva cuotas si su tabla "Cómo se aplicó tu pago" tiene una fila de cuota (vencida, a medias o el
  // interes del mes por adelantado); un pago unico dice "Pago único" en su lugar.
  const conCuotas = n => /<td>(Cuota \d+ · |Interés de la cuota \d+)/.test(n.html);
  const rpMal = rp.filter(n => !/^Recibo de pago - .+ - (cuotas? [\d, ya]+ - )?(USD )?\$[\d.,]+ - \d{4}-\d{2}-\d{2}$/.test(n.fname) ||
    (conCuotas(n) !== / - cuotas? \d/.test(n.fname)));
  R.check('P2 el "Recibo de pago" nombra las cuotas que el pago tocó (y un pago único o un abono, ninguna) y el monto',
          rp.some(n => n.caso.nombre.indexOf('pago-boton-') === 0) && rp.some(n => n.caso.nombre.indexOf('cobro-') === 0) && rpMal.length === 0,
          rpMal.map(n => n.fname).join(' | '));
  // P3 — uno por generador, LITERAL: lo que vería el usuario en la ventana de guardar.
  const esperados = {
    'crono-capint-cop-abono': 'Cronograma - Karina Lozano - préstamo $4.000.000 - 2026-07-31',
    'crono-capint-usd-mora': 'Cronograma - Gabriela Rios - préstamo USD $1,600.00 - 2026-07-31',
    'reporte-activos-claro': 'Reporte de préstamos activos - 2026-07-31',
    'factura-mora-cop': 'Factura de cobro - Elena Vargas - cuota 4 - vence 2026-03-07',
    'factura-hoy-pagounico': 'Factura de cobro - ' + L('1783874778375ziu4').nombre + ' - vence ' + cuota('1783874778375ziu4', 1).fechaPago,
    'pago-boton-completo-cop': 'Recibo de pago - ' + L('1776205975507jkph').nombre + ' - cuota 4 - $393.610 - 2026-08-14',
    'pago-boton-pago-unico-usd': 'Recibo de pago - ' + L('1784667444678qsmr').nombre + ' - USD $120.00 - 2026-08-07',
    'cobro-paz-y-salvo': 'Paz y salvo - Bruno Salgado - préstamo $400.000 - 2026-07-20',
    'general-varios-usd-oscuro': 'Recibo de cobro general - Gabriela Rios - 2026-11-02',
  };
  const vistos = {};
  nombresPorCaso.forEach(n => { vistos[n.caso.nombre] = n.fname; });
  const faltan = Object.keys(esperados).filter(k => !(k in vistos));
  R.check('P3 ANTI-VACIO: los casos de referencia existen', faltan.length === 0, faltan.join(', '));
  R.eq('P3 los nombres de referencia, literales', Object.keys(esperados).map(k => vistos[k]), Object.keys(esperados).map(k => esperados[k]));
  // P3b — la factura de un pago único cambió el texto, NO el código FC: se recalcula al imprimir y al
  // buscar, así que cambiarlo dejaría sin encontrar las facturas ya entregadas (doctrina de 3.7.0).
  const fPU = nombresPorCaso.filter(n => n.caso.nombre === 'factura-hoy-pagounico')[0];
  const codPU = S.facturaCode(cuota('1783874778375ziu4', 1));
  R.check('P3b la factura de un pago único conserva su código FC de cuota 01 (' + codPU + ')',
          !!fPU && /^FC-.+-01$/.test(codPU) && fPU.html.indexOf(codPU) !== -1, codPU);
  // Cada generador por su rotulo (los 14), sobre los casos.
  const rotuloDe = { generateCronogramaPDF: ['Cronograma'], generateReportePrestamosPDF: ['Reporte de préstamos activos'],
    generateFacturaCobro: ['Factura de cobro'], generateFacturaCobroDiario: ['Factura de cobro'],
    generateReciboAbono: ['Recibo de abono', 'Paz y salvo'], generateReciboCobro: ['Recibo de pago', 'Paz y salvo'],
    generateReciboCorte: ['Recibo de corte', 'Paz y salvo'], generateReciboGeneral: ['Recibo de cobro general'],
    generateEstadoLiquidacion: ['Estado de liquidación'], generateEstadoCuentaDiario: ['Estado de cuenta'],
    generatePropuestaAbono: ['Propuesta de abono'], generatePropuestaUnificacion: ['Propuesta de unificación'],
    generateConstanciaUnificacion: ['Constancia de unificación'], generateConstanciaCondonacion: ['Constancia de condonación'] };
  const gens = new Set(nombresPorCaso.map(n => n.gen));
  const malRot = nombresPorCaso.filter(n => !(rotuloDe[n.gen] || []).some(r => n.fname.indexOf(r + ' - ') === 0)).map(n => n.caso.nombre + ': ' + n.fname);
  R.check('P4 cada generador nombra su documento (' + gens.size + ' generadores en los casos)', gens.size === 14 && malRot.length === 0,
          'generadores: ' + gens.size + ' · ' + malRot.slice(0, 4).join(' | '));
  // P5 — el recibo de corte lleva su propio codigo (CT-), ya no el RC- del recibo del cobro.
  const cortes = nombresPorCaso.filter(n => n.gen === 'generateReciboCorte');
  R.check('P5 el recibo de corte se codifica CT- (RC- es el del cobro en cascada)', cortes.length > 0 &&
          cortes.every(n => /CT-[A-Za-zÁÉÍÓÚÑáéíóúñ]+-[\w-]{3}-\d{2}/.test(n.html) && n.html.indexOf('RC-') === -1));
  // P6 — un cliente con un nombre tramposo, por los generadores que lo toman del prestamo.
  const truco = 'Ana / Ruiz: ¿Sí? *"<x>|';
  const lT = Object.assign({}, L('1776205975507jkph'), { nombre: truco });
  const pT = pays.map(p => p.prestamoId === lT.id ? Object.assign({}, p, { nombreCliente: truco }) : p);
  const lpT = pT.filter(p => p.prestamoId === lT.id);
  const emitidos = [];
  const atrapa = fn => { CAP.pdfs.length = 0; fn(); if (CAP.pdfs.length === 1) emitidos.push(CAP.pdfs[0].fname); };
  ponerTema('light');
  atrapa(() => S.generateCronogramaPDF(lT, lpT, false));
  atrapa(() => S.generateFacturaCobro(lpT.find(p => p.estadoPago !== 'Pagado' && S.esCuotaRegular(p)), lT, pT, '', {}));
  atrapa(() => S.generateReciboGeneral([lT], pT, '', { hasta: '2026-11-02' }));
  atrapa(() => S.generateEstadoLiquidacion(lT, lpT, '', { hasta: '2026-07-31' }));
  R.check('P6 un cliente "' + truco + '": los 4 documentos salen con un nombre válido y el cliente legible',
          emitidos.length === 4 && emitidos.every(f => !PROHIBIDO.test(f) && f.indexOf(' - Ana - Ruiz- ¿Sí- -') !== -1),
          emitidos.join(' | '));
  // P7 — la limpieza del frontend y la de la capa nativa dan lo mismo.
  const nativo = require(path.join(__dirname, '..', 'desktop', 'nombre-archivo.js'));
  const tramposos = [truco, 'Ana Ruiz', '  dos   espacios  ', 'fin con punto.', 'fin con puntos y espacio. . ', 'CON', 'lpt1', 'a//b\\\\c', 'tab\tcontrol\u0007',
    'José', 'José (NFD)', 'x'.repeat(220), '', null, undefined, 'Recibo de pago - Ana - $1.000 - 2026-01-01', '﻿BOM', 'emoji 🙂 ok'];
  const difieren = tramposos.filter(t => S.limpiarNombreArchivo(t) !== nativo.limpiarNombreArchivo(t));
  R.check('P7 la limpieza del frontend y la de desktop/nombre-archivo.js coinciden en ' + tramposos.length + ' nombres tramposos', difieren.length === 0, difieren);
  R.check('P7 la limpieza: sin prohibidos, sin espacio duro, sin punto final, NFC, nombres reservados y tope',
          S.limpiarNombreArchivo('Ana Ruiz') === 'Ana Ruiz' && S.limpiarNombreArchivo('fin con puntos y espacio. . ') === 'fin con puntos y espacio' &&
          S.limpiarNombreArchivo('CON') === '_CON' && S.limpiarNombreArchivo('José') === 'José' && S.limpiarNombreArchivo('') === 'documento' &&
          S.limpiarNombreArchivo('x'.repeat(220)).length === 150 && S.limpiarNombreArchivo('a//b') === 'a-b');
  R.check('P7 un nombre largo recorta SOLO al cliente: el documento, el detalle y la fecha quedan',
          (n => n.length <= 120 && /^Recibo de cobro general - x+ - 2026-11-02$/.test(n))(S.nombrePdf('cobroGeneral', 'x'.repeat(200), ['2026-11-02'])));
  // P8 — ningun generador arma el nombre a mano, y la capa nativa limpia antes de armar la ruta.
  const dirPdf = path.join(__dirname, '..', 'public', 'js', 'pdf');
  const aMano = fs.readdirSync(dirPdf).filter(f => /\.js$/.test(f) && ['recibo-estilo.js', 'nombres.js'].indexOf(f) === -1).filter(f => {
    const src = fs.readFileSync(path.join(dirPdf, f), 'utf8');
    const emite = /printPDF\(|rbEmitir\(|fname:/.test(src);
    return emite && (src.indexOf('nombrePdf(') === -1 || /'(Paz y Salvo|RC|AB|FC|CG|Propuesta|Liquidación|Cronograma) '\s*\+/.test(src));
  });
  R.check('P8 los generadores piden el nombre a nombrePdf (ninguno lo arma a mano)', aMano.length === 0, aMano.join(', '));
  const mainJs = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'main.js'), 'utf8');
  R.check('P8 print-pdf limpia el nombre con desktop/nombre-archivo.js antes de armar la ruta',
          /defaultPath: path\.join\(app\.getPath\('documents'\), require\('\.\/nombre-archivo'\)\.limpiarNombreArchivo\(filename\) \+ '\.pdf'\)/.test(mainJs));
}

// Documentos con tarjetas que no son un caso golden (los recoge la seccion Y).
const otrasTarjetas = [];
{
  // ── V — CONGELAR PRESTAMO EN LOS DOCUMENTOS (post-4.1.6, Fase 1) ──────────────────────
  // Un credito congelado sigue activo y sus papeles lo dicen: el cronograma (la cuota de cierre y la
  // nota del congelamiento), el reporte de activos (la marca) y el recibo general (no anuncia "si
  // sigues con tus cuotas": sumaria solo la de cierre y diria MENOS deuda). Los estados se arman en
  // memoria con el espejo de los modales; sin congelamientos los documentos no cambian (los golden).
  R.seccion('V — congelar: el cronograma, el reporte de activos y el recibo general lo dicen');
  const emitir = fn => { CAP.pdfs.length = 0; fn(); return CAP.pdfs.length === 1 ? sinMarco(CAP.pdfs[0].html) : ''; };
  const vis = h => sinTags(h.replace(/<style[\s\S]*?<\/style>/gi, '')).replace(/ /g, ' ');
  const pesos = n => S.fmt(n).replace(/ /g, ' ');
  ponerTema('light');
  const ID = '1773655076017', IDC = '1776205975507jkph', HOYV = '2026-07-31';
  const pE = S.cgPlanCongelar(L(ID), pays, '2026-07-20', false, HOYV);
  const pC = S.cgPlanCongelar(L(IDC), pays, '2026-07-25', false, HOYV);
  R.check('V0 ANTI-VACIO: los dos planes congelan con cuota de cierre', pE.ok && pC.ok && !!pE.cierre && !!pC.cierre, [pE.error, pC.error]);
  const paysV = pays.filter(p => p.prestamoId !== ID && p.prestamoId !== IDC).concat(pE.paysN, pC.paysN);
  const loansV = loans.map(l => l.id === ID ? pE.loanN : l.id === IDC ? pC.loanN : l);
  const hE = emitir(() => S.generateCronogramaPDF(pE.loanN, paysV, false));
  const tE = vis(hE);
  R.check('V1 cronograma (solo intereses): la cuota de cierre aparece aunque este por vencer, con su insignia y sus dias',
    /<span class="badge badge-abono">Cierre<\/span>/.test(hE) && tE.indexOf('cierre: 13 días de interés') !== -1 && tE.indexOf(pesos(130000)) !== -1, tE.slice(0, 300));
  // post-4.1.6 (pruebas del PO): en solo intereses la nota de plazo indefinido y la del congelamiento
  // son UNA; antes, «los pagos de intereses continuarán» quedaba encima de «no corren intereses».
  R.check('V1 y UNA nota: congelado desde…, plazo indefinido, no corren intereses mientras siga congelado, y qué pasa al descongelar',
    /<div class="nota nota-hielo"><strong>Congelado desde el [^<]+\.<\/strong> Este préstamo es de plazo indefinido y se muestran las cuotas generadas hasta la fecha\. Mientras siga congelado no corren intereses ni se generan cuotas; lo vencido y el capital se siguen debiendo\. Al descongelarlo, los intereses vuelven a correr hasta que el capital sea devuelto, al final del acuerdo o mediante abonos a capital\.<\/div>/.test(hE) &&
    hE.indexOf('.nota-hielo{') !== -1 && hE.indexOf('<strong>Nota:</strong>') === -1 && hE.indexOf('Los pagos de intereses continuarán') === -1);
  R.check('V1 el cierre del documento (notas, valor de liquidación y pie) va junto y no se parte entre hojas',
    /<div class="cr-final">\s*<div class="nota nota-hielo">[\s\S]*Valor de liquidación[\s\S]*<div class="footer">/.test(hE) && hE.indexOf('.cr-final{break-inside:avoid}') !== -1);
  const hC = emitir(() => S.generateCronogramaPDF(pC.loanN, paysV, false));
  R.check('V2 cronograma (capital + intereses): la fecha de finalización queda «En pausa (congelado)»', vis(hC).indexOf('Fecha de finalización En pausa (congelado)') !== -1, vis(hC).slice(0, 500));
  const hN = emitir(() => S.generateCronogramaPDF(L(ID), pays, false));
  R.check('V2 ANTI-TRIVIAL: sin congelar, ni la nota ni su estilo (y la de plazo indefinido sigue)', hN.indexOf('nota-hielo') === -1 && hN.indexOf('>Cierre<') === -1 &&
    hN.indexOf('<strong>Nota:</strong> Este préstamo es de plazo indefinido.') !== -1);
  R.check('V2 en capital + intereses la nota del congelamiento sigue siendo la corta',
    hC.indexOf('No corren intereses ni se generan cuotas; lo vencido y el capital se siguen debiendo.</div>') !== -1 && hC.indexOf('plazo indefinido') === -1);
  const pD = S.cgPlanDescongelar(pE.loanN, paysV.filter(p => p.prestamoId === ID), HOYV, null, HOYV);
  const hD = emitir(() => S.generateCronogramaPDF(pD.loanN, paysV.filter(p => p.prestamoId !== ID).concat(pD.paysN), false));
  R.check('V3 descongelado: la nota dice cuanto estuvo congelado (y la cuota de cierre sigue)', pD.ok &&
    vis(hD).indexOf('Estuvo congelado del') !== -1 && vis(hD).indexOf('(11 días): en ese tiempo no corrieron intereses.') !== -1 && />Cierre</.test(hD), vis(hD).slice(-600));
  const hR = emitir(() => S.generateReportePrestamosPDF(loansV, paysV, false));
  R.check('V4 reporte de activos: los dos congelados con su marca, y su estilo', (hR.match(/<span class="badge badge-hielo">Congelado<\/span>/g) || []).length === 2 && hR.indexOf('.badge-hielo{') !== -1);
  const hRN = emitir(() => S.generateReportePrestamosPDF(loans, pays, false));
  R.check('V4 ANTI-TRIVIAL: sin congelados, ni la marca ni su estilo', hRN.indexOf('badge-hielo') === -1);
  const hG = emitir(() => S.generateReciboGeneral([pC.loanN], paysV, '', { hasta: HOYV }));
  const tG = vis(hG);
  R.check('V5 recibo general: «Si sigues con tus cuotas» dice «Congelado» (no la suma de la cuota de cierre) y la nota lo explica',
    /Si sigues con tus cuotas\s*Congelado/.test(tG) && tG.indexOf('Tu crédito está congelado desde el') !== -1 &&
    // Sin cuotas vencidas, no habla de "lo vencido" (2026-12-17).
    /Tu capital \(\$ ?[\d.]+\) se sigue debiendo/.test(tG) && tG.indexOf('Lo vencido y el capital') === -1, tG.slice(0, 700));
  // Con varios creditos (Bruno, tres de capital + intereses, uno congelado): el total de «Si sigues con
  // tus cuotas» suma solo los que siguen corriendo, y la nota dice que el congelado no esta.
  const IDB = '1773656401497';
  const pB = S.cgPlanCongelar(L(IDB), pays, '2026-07-22', false, HOYV);
  const paysB = pays.filter(p => p.prestamoId !== IDB).concat(pB.paysN);
  const delB = loans.filter(l => l.nombre === L(IDB).nombre).map(l => l.id === IDB ? pB.loanN : l);
  const MoB = S.modeloReciboGeneral(delB, paysB, { hasta: HOYV });
  const otros = MoB.mods.filter(m => !m.cong);
  const hB = emitir(() => S.generateReciboGeneral(delB, paysB, '', { hasta: HOYV }));
  const pieB = (/<tfoot>[\s\S]*?<\/tfoot>/.exec(hB) || [''])[0];
  R.check('V6 varios creditos: el congelado dice «congelado» y el total de «Si sigues» suma SOLO los demas (con la nota)',
    pB.ok && MoB.mods.length === 3 && MoB.mods.filter(m => m.cong).length === 1 && MoB.mods.find(m => m.cong).faltaU === null &&
    MoB.faltaT.cop === otros.reduce((t, m) => t + m.faltaU, 0) && vis(pieB).indexOf(MoB.monto(MoB.faltaT).replace(/ /g, ' ')) !== -1 &&
    /<span class="sub">congelado<\/span>/.test(hB) && vis(hB).indexOf('no incluye tu crédito congelado') !== -1, vis(pieB));
  const hGN = emitir(() => S.generateReciboGeneral([L(IDC)], pays, '', { hasta: HOYV }));
  R.check('V5 ANTI-TRIVIAL: sin congelar, el recibo general no dice «congelado»', vis(hGN).toLowerCase().indexOf('congelad') === -1);

  // ── El credito abierto (Fase 2) ──
  // El diario del fixture sin su corte del 31-jul (1.000 por dia, ultimo corte el 16-jul), congelado el 21-jul.
  const DIA = 'fixture-diario-01';
  const paysDi = pays.filter(p => p.id !== DIA + '-ct-2');
  const pDi = S.cgPlanCongelar(L(DIA), paysDi, '2026-07-21', false, HOYV);
  const lDiC = pDi.loanN;
  const hEC = emitir(() => S.generateEstadoCuentaDiario(lDiC, paysDi, { hasta: HOYV }));
  const tEC = vis(hEC);
  R.check('V7 estado de cuenta: el tramo congelado se rotula «Congelado» y va DESPUÉS del corte del 16-jul; el total cuenta 20 días con interés',
    pDi.ok && /<tr class="cg"><td>[^<]+<\/td><td>[^<]+<\/td><td class="n">10<\/td><td class="n">[^<]+<\/td><td class="n">Congelado<\/td><\/tr>/.test(hEC) &&
    hEC.indexOf('Corte #1') !== -1 && hEC.indexOf('Corte #1') < hEC.indexOf('class="cg"') && tEC.indexOf('20 días con interés') !== -1 &&
    hEC.indexOf('tr.cg td{') !== -1, tEC.slice(0, 900));
  R.check('V7 y lo dice: la fila «Congelado desde el …», los días sin los congelados y la nota de que el valor no cambia',
    tEC.indexOf('Congelado desde el ') !== -1 && tEC.indexOf('5 días x ' + pesos(1000) + '/día desde el último corte') !== -1 &&
    tEC.indexOf('sin 10 días congelados') !== -1 && tEC.indexOf('Mientras siga congelado no corre el interés') !== -1 &&
    tEC.indexOf('Los tramos congelados no generan interés.') !== -1, tEC.slice(-900));
  const corte25 = { id: DIA + '-ct-9', prestamoId: DIA, nombreCliente: L(DIA).nombre, cuotaN: 9, fechaPago: '2026-07-25', saldoInicial: 1000000,
    interesPeriodo: 5000, abonoCapital: 0, cuotaTotal: 5000, saldoFinal: 1000000, estadoPago: 'Pagado', fechaRecaudo: '2026-07-25', partialPaid: 5000,
    montoCOPRecibido: 5000, recibos: JSON.stringify([{ fecha: '2026-07-25', cop: 5000 }]), observaciones: '' };
  const hEC2 = emitir(() => S.generateEstadoCuentaDiario(lDiC, paysDi.concat([corte25]), { hasta: HOYV }));
  const ordEC = (hEC2.match(/Corte #\d+|class="cg"|<tr><td>/g) || []).map(x => x === 'class="cg"' ? 'cong' : x === '<tr><td>' ? 'corre' : x);
  R.eq('V7b con un corte DURANTE el congelamiento: corre, corte #1, corre, congelado, corte #9 (tras el pedazo que termina ese día), congelado',
    ordEC, ['corre', 'Corte #1', 'corre', 'cong', 'Corte #9', 'cong']);
  const hECN = emitir(() => S.generateEstadoCuentaDiario(L(DIA), paysDi, { hasta: HOYV }));
  R.check('V7 ANTI-TRIVIAL: sin congelar, ni la fila, ni el estilo, ni la nota', hECN.indexOf('class="cg"') === -1 && hECN.indexOf('tr.cg') === -1 &&
    vis(hECN).toLowerCase().indexOf('congelad') === -1 && vis(hECN).indexOf('15 días x ') !== -1);
  const hFD = emitir(() => S.generateFacturaCobroDiario(lDiC, paysDi, config.datos_pago, { hasta: HOYV }));
  const tFD = vis(hFD);
  R.check('V8 la factura del crédito abierto: «congelado desde el …», el interés por día en pausa y 5 días (sin los 10 congelados)',
    tFD.indexOf('Crédito abierto congelado desde el ') !== -1 && tFD.indexOf('Interés por día En pausa (congelado)') !== -1 &&
    / · sin 10 días congelados 5 /.test(tFD + ' ') && tFD.indexOf(pesos(5000)) !== -1, tFD.slice(0, 900));
  const hRC = emitir(() => S.generateReciboCorte(lDiC, paysDi.concat([corte25]), corte25, {}));
  const tRC = vis(hRC);
  R.check('V9 el recibo de un corte durante el congelamiento: 5 días (sin los 4 congelados) y «Congelado … En pausa»',
    tRC.indexOf('5 días x ' + pesos(1000) + '/día desde ') !== -1 && tRC.indexOf('sin 4 días congelados') !== -1 &&
    tRC.indexOf('- no genera interés hasta que se descongele') !== -1 && tRC.indexOf('- después, ' + pesos(1000) + '/día') !== -1 && tRC.indexOf('En pausa') !== -1 && tRC.indexOf('Desde mañana genera') === -1, tRC.slice(0, 900));
  otrasTarjetas.push({ gen: 'generateReciboCorte', nombre: 'corte congelado', h: hRC });
  const hLQ = emitir(() => S.generateEstadoLiquidacion(lDiC, paysDi, config.datos_pago, { incluyeProxMes: false, hasta: HOYV }));
  const tLQ = vis(hLQ);
  R.check('V10 el estado de liquidación: el valor no cambia mientras siga congelado, y el interés acumulado son 5 días (sin 10 congelados)',
    tLQ.indexOf('Este valor no cambia mientras el crédito siga congelado.') !== -1 && tLQ.indexOf('5 días de interés a ' + pesos(1000) + ' por día, sin contar 10 días congelados') !== -1 &&
    tLQ.indexOf('válido únicamente para el') === -1 && tLQ.indexOf(pesos(1005000)) !== -1, tLQ.slice(0, 900));

  // ── El recibo de pago de un préstamo congelado (post-4.1.6, hallado en las pruebas del PO) ──
  // Decía «se paga al final; cada mes pagas los intereses» y no mencionaba el congelamiento. Ahora lo
  // dice con su fecha, muestra el capital como saldo y nombra la cuota de cierre.
  const cobroCg = (loan, lp, objetivo) => {
    const plan = S.planCascada(loan, lp, { obligacionCOP: objetivo, cajaCOP: objetivo, obligacionUSD: 0 });
    return { ok: plan.ok && plan.pasos.length > 0, cobro: { fecha: HOYV, pasos: plan.pasos, observaciones: '',
      pre: { saldoCaja: S.saldoConCaja(loan, lp.filter(p => p.prestamoId === loan.id)) } } };
  };
  // Solo intereses, cobrando los días: la de cierre (7-ago) sigue por vencer y lo vencido se cobra en parte.
  const lpE = paysV.filter(p => p.prestamoId === ID);
  const cE = cobroCg(pE.loanN, lpE, 600000);
  const hRE = emitir(() => S.generateReciboCobro(pE.loanN, paysV, cE.cobro));
  const tRE = vis(hRE);
  // 2026-12-13 (maqueta aprobada por el PO): el congelamiento va en una franja bajo la cifra (no en una nota al
  // final), con lo que vuelve a costar el mes al descongelar; la de cierre dice sus dias.
  const franja = (t, fecha) => new RegExp('PRÉSTAMO CONGELADO desde el ' + fecha + '\\s*: no corren intereses ni se generan cuotas\\.').test(t);
  R.check('V11 recibo de pago congelado (solo intereses): la franja con su fecha y lo que cuesta el mes al descongelar, la cuota de cierre con sus días',
    cE.ok && franja(tRE, '20 de julio de 2026') && tRE.indexOf('Al descongelarlo vuelven a correr: ' + pesos(300000) + ' al mes sobre tu capital de hoy.') !== -1 &&
    tRE.indexOf('Tu cuota de cierre') !== -1 && tRE.indexOf('13 días de interés antes de congelar') !== -1 &&
    tRE.indexOf('cada mes pagas los intereses') === -1 && tRE.indexOf('plazo indefinido') === -1, tRE.slice(0, 1500));
  R.check('V11 y la barra vuelve: las cuotas que existen y una cola rayada «congelado desde el 20 jul» (solo intereses no tiene plazo)',
    (hRE.match(/class="pausa cola"/g) || []).length === 1 && hRE.indexOf('class="pausa"') === -1 &&
    /3 pagadas\s*5 vencidas\s*la de cierre\s*congelado desde el 20 jul/.test(tRE), (/Avance de tu préstamo[\s\S]{0,240}/.exec(tRE) || [''])[0]);
  // El caso de las pruebas del PO: días perdonados (no queda ninguna cuota) y todo lo vencido pagado.
  const pP = S.cgPlanCongelar(L(ID), pays, '2026-07-20', true, HOYV);
  const lpP = pP.paysN.filter(p => p.prestamoId === ID);
  const cP = cobroCg(pP.loanN, lpP, 1500000);
  const lpPdesp = lpP.map(p => p.estadoPago === 'En Mora' ? Object.assign({}, p, { estadoPago: 'Pagado', partialPaid: p.cuotaTotal, montoCOPRecibido: p.cuotaTotal,
    fechaRecaudo: HOYV, recibos: JSON.stringify([{ fecha: HOYV, cop: p.cuotaTotal }]) }) : p);
  const hRP = emitir(() => S.generateReciboCobro(pP.loanN, pays.filter(p => p.prestamoId !== ID).concat(lpPdesp), cP.cobro));
  const tRP = vis(hRP);
  R.check('V11 días perdonados y todo pagado (el caso de las pruebas del PO): el capital «se sigue debiendo», sin «Lo que sigue» ni intereses mensuales',
    pP.ok && cP.ok && franja(tRP, '20 de julio de 2026') &&
    /Para cancelar todo hoy\s*\$\s3\.000\.000\s*solo tu capital pendiente/.test(tRP) && /Capital pendiente\s*\$\s3\.000\.000/.test(tRP) && (tRP.match(/3\.000\.000/g) || []).length === 2 &&
    tRP.indexOf('el capital se devuelve al final') !== -1 && tRP.indexOf('Quedaste al día') !== -1 && tRP.indexOf('Tu próxima cuota') === -1 &&
    tRP.indexOf('paga los intereses') === -1 && tRP.indexOf('Lo vencido se sigue debiendo') === -1, tRP.slice(0, 1500));
  // Capital + intereses: no suma las cuotas que quedan (solo la de cierre: anunciaría MENOS deuda).
  const lpC = paysV.filter(p => p.prestamoId === IDC);
  const cC = cobroCg(pC.loanN, lpC, 300000);
  const hRC2 = emitir(() => S.generateReciboCobro(pC.loanN, paysV, cC.cobro)), tRC2 = vis(hRC2);
  // 2026-12-11: el capital va en «Para cancelar todo hoy» (o en el avance); sin la suma de las cuotas y sin la barra.
  R.check('V12 recibo de pago congelado (capital + intereses): el capital y la cuota de cierre, sin «Si sigues con tus cuotas» ni las próximas',
    cC.ok && /Para cancelar todo hoy\s*\$\s2\.885\.494/.test(tRC2) && tRC2.indexOf('Tu cuota de cierre') !== -1 &&
    tRC2.indexOf('Si sigues con tus cuotas') === -1 && tRC2.indexOf('Te falta por pagar') === -1 && tRC2.indexOf('Tus próximas cuotas') === -1 &&
    franja(tRC2, '25 de julio de 2026') && tRC2.indexOf('Al descongelarlo') === -1 && tRC2.indexOf('por venir') === -1, tRC2.slice(0, 1500));
  // La barra: 3 pagadas + la de cierre + 11 en pausa = 15 = las 14 del plazo + la de cierre (que no amortiza).
  R.check('V12 la barra vuelve con las cuotas que el congelamiento quitó, rayadas: «11 en pausa hasta que se descongele»; la de cierre sin «cuota 4 de 14»',
    (hRC2.match(/class="pausa"/g) || []).length === 11 && (hRC2.match(/<div class="(pagada|proxima)"><\/div>/g) || []).length === 4 &&
    /3 pagadas\s*la de cierre\s*11 en pausa hasta que se descongele/.test(tRC2) &&
    tRC2.indexOf('11 días de interés antes de congelar') !== -1 && tRC2.indexOf('cuota 4 de 14') === -1, (/Avance de tu préstamo[\s\S]{0,240}/.exec(tRC2) || [''])[0]);
  R.check('V19 la nota del final ya no repite el congelamiento (lo dice la franja)',
    [tRE, tRP, tRC2].every(t => t.indexOf('Tu crédito está congelado') === -1 && (t.match(/PRÉSTAMO CONGELADO/g) || []).length === 1));
  // Quincenal: la franja dice el interes de la QUINCENA (la regla de la Propuesta de abono).
  const tRQz = vis(emitir(() => S.generateReciboCobro(Object.assign({}, pE.loanN, { frecuencia: 'Quincenal' }), paysV, cE.cobro)));
  R.check('V19 en un quincenal la franja dice lo que cuesta la quincena: $ 150.000 a la quincena',
    tRQz.indexOf('Al descongelarlo vuelven a correr: ' + pesos(150000) + ' a la quincena sobre tu capital de hoy.') !== -1, (/PRÉSTAMO CONGELADO[^.]*\.[^.]*\./.exec(tRQz) || [''])[0]);
  // Congelado y condonado (el caso del PO): las condonadas van aparte en el avance y en gris en la barra.
  const moraQ = lpP.filter(p => p.estadoPago === 'En Mora').sort((a, b) => a.fechaPago.localeCompare(b.fechaPago));
  const lpQ = S.aplicarCondonacion(lpP, S.planCondonacion(moraQ, 1000000));
  const loanQ = Object.assign({}, pP.loanN, { interesesCondonados: 1000000 });
  const cQ = cobroCg(loanQ, lpQ, 500000);
  const saldaQ = {}; cQ.cobro.pasos.forEach(p => { if (p.salda && p.payId) saldaQ[p.payId] = true; });
  const lpQd = lpQ.map(p => saldaQ[p.id] ? Object.assign({}, p, { estadoPago: 'Pagado', partialPaid: p.cuotaTotal, montoCOPRecibido: p.cuotaTotal,
    fechaRecaudo: HOYV, recibos: JSON.stringify([{ fecha: HOYV, cop: p.cuotaTotal }]) }) : p);
  const hQ = emitir(() => S.generateReciboCobro(loanQ, pays.filter(p => p.prestamoId !== ID).concat(lpQd), cQ.cobro));
  const tQ = vis(hQ);
  R.check('V19 congelado y condonado: «5 cuotas pagadas y 3 condonadas por acuerdo», 3 en gris en la barra, su leyenda y lo condonado',
    cQ.ok && Object.keys(saldaQ).length === 2 && hQ.indexOf('Llevas <b>5 cuotas pagadas</b> y <b>3 condonadas</b> por acuerdo.') !== -1 &&
    (hQ.match(/class="condonada"/g) || []).length === 3 && (hQ.match(/class="pagada"/g) || []).length === 5 && hQ.indexOf('class="pausa cola"') !== -1 &&
    /5 pagadas\s*3 condonadas\s*congelado desde el 20 jul/.test(tQ) && /Intereses condonados por acuerdo\s*\$\s1\.000\.000/.test(tQ) &&
    hQ.indexOf('.r-av .condonada{') !== -1 && hQ.indexOf('.r-av .pausa{') !== -1, (/Avance de tu préstamo[\s\S]{0,300}/.exec(tQ) || [''])[0]);
  const cN = cobroCg(L(ID), pays.filter(p => p.prestamoId === ID), 600000);
  const hRN2 = emitir(() => S.generateReciboCobro(L(ID), pays, cN.cobro)), tRN = vis(hRN2);
  R.check('V12 ANTI-TRIVIAL: sin congelar, el mismo recibo no dice «congelado» y si dice que cada cuota paga los intereses',
    cN.ok && tRN.toLowerCase().indexOf('congelad') === -1 && tRN.indexOf('cada cuota paga los intereses del periodo') !== -1 && tRN.indexOf('Tu próxima cuota') !== -1);
  R.check('V19 ANTI-TRIVIAL: sin congelar, ni franja, ni barra (solo intereses), ni su CSS (las líneas base de los demás no se mueven)',
    hRN2.indexOf('r-hielo') === -1 && hRN2.indexOf('pausa') === -1 && hRN2.indexOf('class="r-av') === -1 &&
    hRE.indexOf('.r-hielo{') !== -1 && hRE.indexOf('.r-av .pausa{') !== -1);

  // ── El estado de liquidación (post-4.1.6, pruebas del PO) ──
  // El caso del PO: congelado perdonando los días y condonado con un monto. Las condonadas decían «Pagado»,
  // no se decía cuánto se condonó, y la vigencia pedía un documento nuevo aunque congelado el valor no cambia.
  const moraP = lpP.filter(p => p.estadoPago === 'En Mora').sort((a, b) => a.fechaPago.localeCompare(b.fechaPago));
  const lpPC = S.aplicarCondonacion(lpP, S.planCondonacion(moraP, 1000000));
  const loanPC = Object.assign({}, pP.loanN, { interesesCondonados: 1000000 });
  const paysPC = pays.filter(p => p.prestamoId !== ID).concat(lpPC);
  const hLC = emitir(() => S.generateEstadoLiquidacion(loanPC, paysPC, config.datos_pago, { incluyeProxMes: false, hasta: HOYV }));
  const tLC = vis(hLC);
  R.check('V13 estado de liquidación: las cuotas que el perdón saldó dicen «Condonada» (3), las pagadas «Pagado» (3) y las que siguen debiéndose «En mora» (2)',
    moraP.length === 5 && (hLC.match(/<span class="bdg b-cond">Condonada<\/span>/g) || []).length === 3 && hLC.indexOf('.b-cond{') !== -1 &&
    (hLC.match(/<span class="bdg b-ok">Pagado<\/span>/g) || []).length === 3 && (hLC.match(/<span class="bdg b-mora">En mora<\/span>/g) || []).length === 2, tLC.slice(0, 400));
  R.check('V13 bajo el interés va lo condonado (3 completas y 1 en parte) y bajo el total, cuánto se condonó',
    (tLC.match(new RegExp('se condonó ' + pesos(300000).replace(/[$.]/g, m => '\\' + m), 'g')) || []).length === 3 &&
    (tLC.match(new RegExp('se condonó ' + pesos(100000).replace(/[$.]/g, m => '\\' + m), 'g')) || []).length === 1 &&
    tLC.indexOf('Se condonaron ' + pesos(1000000) + ' de intereses por acuerdo: ya no están en este valor.') !== -1, tLC.slice(0, 1800));
  R.check('V14 congelado (días perdonados): la vigencia dice que el valor no cambia mientras siga congelado, y las condiciones lo nombran',
    tLC.indexOf('Este valor no cambia mientras el crédito siga congelado.') !== -1 && tLC.indexOf('Está congelado desde el 20 de jul de 2026') !== -1 &&
    tLC.indexOf('Congelado desde el 20 de jul de 2026') !== -1 && tLC.indexOf('solicita un documento actualizado') === -1 && tLC.indexOf('vence la cuota de cierre') === -1, tLC.slice(0, 900));
  // Con la cuota de cierre por vencer: sin incluirla, el valor vale hasta la vispera (el dia que vence, su
  // interes se suma solo, 2026-12-17); incluida, no cambia.
  const lpEsolo = paysV.filter(p => p.prestamoId === ID);
  const tLE = vis(emitir(() => S.generateEstadoLiquidacion(pE.loanN, paysV, config.datos_pago, { incluyeProxMes: false, hasta: HOYV })));
  const tLEi = vis(emitir(() => S.generateEstadoLiquidacion(pE.loanN, paysV, config.datos_pago, { incluyeProxMes: true, hasta: HOYV })));
  R.check('V14 con la cuota de cierre por vencer: sin incluirla, «no cambia … y hasta el 06 de ago» (vence el 07); incluida, sin fecha límite',
    lpEsolo.length > 0 && tLE.indexOf('Este valor no cambia mientras el crédito siga congelado y hasta el 06 de ago de 2026.') !== -1 &&
    tLE.indexOf('El 07 de ago de 2026 vence la cuota de cierre') !== -1 && tLEi.indexOf('Este valor no cambia mientras el crédito siga congelado.') !== -1 &&
    tLEi.indexOf('vence la cuota de cierre') === -1, [tLE.slice(0, 400), tLEi.slice(0, 400)]);
  R.check('V15 la frase de las filas azules solo con abonos a la vista; «Cómo pagar» no se parte entre hojas',
    tLC.indexOf('Las filas azules') === -1 && /\.lq-pagar\{[^}]*break-inside:avoid/.test(hLC) &&
    vis(emitir(() => S.generateEstadoLiquidacion(L('1776205975507jkph'), pays, config.datos_pago, { incluyeProxMes: false, hasta: HOYV }))).indexOf('Las filas azules son abonos a capital') !== -1);
  const tLN = vis(emitir(() => S.generateEstadoLiquidacion(L(ID), pays, config.datos_pago, { incluyeProxMes: false, hasta: HOYV })));
  R.check('V15 ANTI-TRIVIAL: sin congelar ni condonar, ni «Condonada», ni «congelado», ni lo condonado',
    tLN.toLowerCase().indexOf('congelad') === -1 && tLN.indexOf('Condonada') === -1 && tLN.indexOf('se condonó') === -1 && tLN.indexOf('Se condonaron') === -1);
  // ── La propuesta de abono de un crédito congelado (P.D. 4 del PO) ──
  // Congelado y sin cuotas, «Así quedaría tu crédito» salía VACÍO. Ahora lleva el saldo de capital
  // (antes → después) y el aviso no habla de cuotas que vencen cuando no queda ninguna.
  const planPA = S.planCascada(pP.loanN, lpP, { obligacionCOP: 2500000, cajaCOP: 2500000, obligacionUSD: 0 });
  const proyPA = S.proyeccionCobro(pP.loanN, pays.filter(p => p.prestamoId !== ID).concat(lpP), planPA, null, []);
  const tPA = vis(emitir(() => S.generatePropuestaAbono(pP.loanN, pays.filter(p => p.prestamoId !== ID).concat(lpP), {
    fecha: HOYV, plan: planPA, cajaCOP: 2500000,
    proyeccion: { filas: [], n: 0, saldado: false, totalAntes: proyPA.totalAntes, totalDespues: proyPA.totalDespues,
      pendAntes: proyPA.pendAntes, pendDespues: proyPA.pendDespues, abonadoProxima: proyPA.abonadoProxima,
      capitalAntes: proyPA.capitalAntes, capitalDespues: proyPA.capitalDespues, cuotaAntes: 0 } })));
  R.check('V16 propuesta congelada: «Así quedaría tu crédito» ya no sale vacío: Capital $ 2.000.000, antes $ 3.000.000',
    planPA.ok && planPA.pasos.some(p => p.tipo === 'abono') && proyPA.capitalAntes === 3000000 && proyPA.capitalDespues === 2000000 &&
    /Así quedaría tu crédito\s*Capital\s*\$\s2\.000\.000\s*antes \$\s3\.000\.000/.test(tPA), tPA.slice(0, 900));
  R.check('V16 y el aviso no promete que una cuota vaya a vencer (no queda ninguna)',
    tPA.indexOf('Los valores corresponden al 31 de julio de 2026.') !== -1 && tPA.indexOf('si vence una cuota') === -1, tPA.slice(-500));
  // Opcion A del PO (post-4.1.6): el monto del abono sale UNA vez (antes, cuatro); lo vencido va en una
  // tabla corta sin total y, si todo va a capital, una frase sin cifras; el capital y el interes de cada
  // mes dicen el de antes en letra pequena (nada tachado); el congelamiento se dice.
  const vecesPA = (tPA.match(/\$\s2\.500\.000/g) || []).length;
  R.check('V17 propuesta con lo vencido: el monto del abono aparece UNA sola vez y lo vencido va en la tabla, sin fila de total',
    vecesPA === 1 && /Concepto\s*Intereses\s*Capital\s*Cuota \d+ · se salda/.test(tPA) && tPA.indexOf('Abono a capital') !== -1 &&
    !/Total/.test(tPA.split('Cómo se aplicaría')[1].split('Así quedaría')[0]), [vecesPA, tPA.slice(0, 900)]);
  const lpPpag = lpP.map(p => p.estadoPago === 'En Mora' ? Object.assign({}, p, { estadoPago: 'Pagado', partialPaid: p.cuotaTotal, montoCOPRecibido: p.cuotaTotal,
    fechaRecaudo: HOYV, recibos: JSON.stringify([{ fecha: HOYV, cop: p.cuotaTotal }]) }) : p);
  const paysPB = pays.filter(p => p.prestamoId !== ID).concat(lpPpag);
  const planPB = S.planCascada(pP.loanN, lpPpag, { obligacionCOP: 1000000, cajaCOP: 1000000, obligacionUSD: 0 });
  const proyPB = S.proyeccionCobro(pP.loanN, paysPB, planPB, null, []);
  const hPB = emitir(() => S.generatePropuestaAbono(pP.loanN, paysPB, { fecha: HOYV, plan: planPB, cajaCOP: 1000000,
    proyeccion: { filas: [], n: 0, saldado: false, totalAntes: proyPB.totalAntes, totalDespues: proyPB.totalDespues, pendAntes: proyPB.pendAntes,
      pendDespues: proyPB.pendDespues, abonadoProxima: proyPB.abonadoProxima, moraTras: proyPB.moraTras,
      capitalAntes: proyPB.capitalAntes, capitalDespues: proyPB.capitalDespues, cuotaAntes: 0 } }));
  const tPB = vis(hPB);
  R.check('V17 el caso de las pruebas del PO (todo a capital): una frase sin cifras, sin tabla, el monto UNA vez y nada tachado',
    planPB.ok && planPB.pasos.length === 1 && /Cómo se aplicaría\s*Todo iría a\s*abono de capital\s*: no tienes cuotas vencidas\./.test(tPB) &&
    tPB.indexOf('Concepto') === -1 && (tPB.match(/\$\s1\.000\.000/g) || []).length === 1 && hPB.indexOf('line-through') === -1, tPB.slice(0, 700));
  R.check('V17 Capital $ 2.000.000 (antes $ 3.000.000), el interés de cada mes cuando se descongele y el congelamiento',
    /Capital\s*\$\s2\.000\.000\s*antes \$\s3\.000\.000/.test(tPB) &&
    /Interés de cada mes\s*\$\s200\.000\s*-\s*cuando se descongele\s*-\s*antes \$\s300\.000/.test(tPB) &&
    /Tu crédito está\s*congelado\s*desde el 20 de julio de 2026: mientras siga así no corren intereses ni se generan cuotas; tu capital se sigue debiendo\./.test(tPB), tPB.slice(0, 900));
  // Todo a capital PASANDO POR ALTO lo vencido (`omitirMora`, el acuerdo del art. 1653): la frase no puede
  // decir «no tienes cuotas vencidas», y la nota dice cuanto seguiria vencido.
  const planPC = S.planCascada(pP.loanN, lpP, { obligacionCOP: 1000000, cajaCOP: 1000000, obligacionUSD: 0 }, { omitirMora: true });
  const proyPC = S.proyeccionCobro(pP.loanN, pays.filter(p => p.prestamoId !== ID).concat(lpP), planPC, null, []);
  const tPC = vis(emitir(() => S.generatePropuestaAbono(pP.loanN, pays.filter(p => p.prestamoId !== ID).concat(lpP), { fecha: HOYV, plan: planPC, cajaCOP: 1000000,
    proyeccion: { filas: [], n: 0, saldado: false, totalAntes: proyPC.totalAntes, totalDespues: proyPC.totalDespues, pendAntes: proyPC.pendAntes,
      pendDespues: proyPC.pendDespues, abonadoProxima: proyPC.abonadoProxima, moraTras: proyPC.moraTras,
      capitalAntes: proyPC.capitalAntes, capitalDespues: proyPC.capitalDespues, cuotaAntes: 0 } })));
  R.check('V17 todo a capital dejando lo vencido: no dice «no tienes cuotas vencidas» y dice cuánto seguiría vencido',
    planPC.ok && planPC.pasos.length === 1 && proyPC.moraTras > 0 && tPC.indexOf('no tienes cuotas vencidas') === -1 &&
    /Todo iría a\s*abono de capital\s*\. Tus cuotas vencidas no se tocarían: se siguen debiendo\./.test(tPC) &&
    /Seguirían vencidos\s*\$\s1\.500\.000\s*: se siguen debiendo\./.test(tPC), tPC.slice(0, 900));
  // El preview marca `saldado` cuando no queda capital por amortizar en cuotas FUTURAS, aunque una cuota
  // vencida quede a medias (todo el capital estaba en cuotas vencidas). La propuesta decia «quedaria
  // totalmente pagado» con USD 100 por deber (hallado en la app real). Solo lo dice con capital 0 y nada vencido.
  const GQ = L('1782151590658w66y'), lpG = pays.filter(p => p.prestamoId === GQ.id);
  const moraG = lpG.filter(p => p.estadoPago === 'En Mora').reduce((t, p) => t + Math.max(0, Math.round(p.cuotaTotal) - Math.round(p.partialPaid || 0)), 0);
  const planGQ = S.planCascada(GQ, lpG, { obligacionUSD: Math.round(moraG / GQ.trmAcordada / 2 * 100) / 100, cajaCOP: Math.round(moraG / 2), obligacionCOP: 0 });
  const proyGQ = S.proyeccionCobro(GQ, pays, planGQ, null, []);
  const propGQ = (cap, mora) => vis(emitir(() => S.generatePropuestaAbono(GQ, pays, { fecha: HOYV, plan: planGQ, cajaCOP: Math.round(moraG / 2),
    proyeccion: { filas: [], n: 0, saldado: true, totalAntes: proyGQ.totalAntes, totalDespues: null, pendAntes: proyGQ.pendAntes, pendDespues: null,
      abonadoProxima: 0, moraTras: mora, capitalAntes: proyGQ.capitalAntes, capitalDespues: cap, cuotaAntes: 0 } })));
  const tGQ = propGQ(proyGQ.capitalDespues, proyGQ.moraTras), tGQ0 = propGQ(0, 0);
  R.check('V18 con una cuota vencida a medias la propuesta no dice que el crédito quede pagado (aunque el preview marque «saldado»)',
    planGQ.ok && proyGQ.moraTras > 0 && proyGQ.capitalDespues > 0 && tGQ.indexOf('totalmente pagado') === -1 && tGQ.indexOf('Seguirían vencidos') !== -1, tGQ.slice(0, 700));
  R.check('V18 ANTI-TRIVIAL: con capital 0 y nada vencido, sí lo dice', /Con este abono tu crédito quedaría\s*totalmente pagado\s*\./.test(tGQ0), tGQ0.slice(0, 700));
}

{
  // post-4.1.7 (regla del PO): en el Estado de Liquidacion de un credito en dolares, la columna «Pagado» dice los
  // DOLARES que entrego el cliente (o, si no se registraron, la deuda que ese pago saldo, a la TRM pactada) y el
  // total es la suma de la columna tal como se imprime. Antes dividia los pesos que entraron entre la TRM pactada:
  // con la TRM a la baja, un pago de USD 460 salia «$404.62».
  R.seccion('W — Estado de Liquidación en dólares: «Pagado» es lo que entregó el cliente (post-4.1.7)');
  const emitirW = fn => { CAP.pdfs.length = 0; fn(); return CAP.pdfs.length === 1 ? sinMarco(CAP.pdfs[0].html) : ''; };
  const filasRespaldo = html => {
    const tabla = (/<th class="n">Pagado<\/th>[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/.exec(html) || [, ''])[1];
    return (tabla.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) || []).map(tr => (tr.match(/<td[^>]*>[\s\S]*?<\/td>/g) || [])
      .map(td => sinTags(td.replace(/<span class="lq-cd">[\s\S]*?<\/span>/g, '').replace(/&mdash;/g, '—')).trim()));
  };
  const usdT = u => '$' + new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(u);
  ponerTema('light');
  // 1) El fixture: cada celda «Pagado» = dolaresPagadosFila, y el total = la suma de la columna.
  const IDW = '1782151590658w66y', lW = L(IDW), trmW = lW.trmAcordada;
  const hW = emitirW(() => S.generateEstadoLiquidacion(lW, pays, config.datos_pago, { hasta: '2026-07-31' }));
  const frW = filasRespaldo(hW), cuotasW = frW.filter(f => f.length === 8), totW = frW.filter(f => f.length === 4);
  const filasW = pays.filter(p => p.prestamoId === IDW && !S.esCorte(p))
    .filter(p => String(p.fechaPago) <= '2026-07-31' || S.imputarCobros(p).totales.cobrado > 0)
    .sort((a, b) => String(a.fechaPago).localeCompare(String(b.fechaPago)) || ((a.cuotaN || 0) - (b.cuotaN || 0)));
  const espW = filasW.map(p => S.imputarCobros(p).totales.cobrado > 0 ? usdT(S.dolaresPagadosFila(p, trmW)) : '—');
  const viejasW = filasW.filter(p => { const c = S.imputarCobros(p).totales.cobrado; return c > 0 && usdT(c / trmW) !== usdT(S.dolaresPagadosFila(p, trmW)); });
  const centW = filasW.reduce((s, p) => s + Math.round(S.dolaresPagadosFila(p, trmW) * 100), 0);
  R.check('W1 ANTI-VACIO: el respaldo trae sus filas y al menos una donde pesos / TRM pactada daba otra cifra',
    cuotasW.length === filasW.length && cuotasW.length > 0 && viejasW.length > 0, [cuotasW.length, filasW.length, viejasW.length]);
  R.check('W2 cada celda «Pagado» son los dolares que pago el cliente (dolaresPagadosFila)',
    cuotasW.every((f, i) => f[5] === espW[i]), cuotasW.map((f, i) => [f[5], espW[i]]));
  R.check('W3 «Total recibido» es la suma de la columna tal como se imprime (' + usdT(centW / 100) + ')',
    totW.length === 1 && totW[0][2] === usdT(centW / 100), totW);
  // 2) En memoria, TRM pactada 3.675: un pago de USD 460 que dejo $1.486.982 (TRM a la baja), uno igual pero SIN
  //    los dolares registrados (va la deuda que salda: la cuota entera) y un abono en vuelo sin dolares (lo abonado).
  const lM = Object.assign({}, lW, { id: 'usd-liq-w', nombre: 'Prueba Liquidacion', trmAcordada: 3675, montoOrigen: 4800, montoCOP: 17640000, cuotaFijaPactada: 0 });
  const fM = (n, extra) => Object.assign({ id: 'usd-liq-w-' + n, prestamoId: lM.id, nombreCliente: lM.nombre, cuotaN: n,
    fechaPago: '2026-0' + (3 + n) + '-15', saldoInicial: 17640000, interesPeriodo: 300000, abonoCapital: 1390485, cuotaTotal: 1690485,
    saldoFinal: 16249515, estadoPago: 'Pagado', fechaRecaudo: '2026-0' + (3 + n) + '-15', observaciones: '', montoCOPRecibido: 1486982,
    montoUSDRecibido: 0, partialPaid: 1690485, paidAt: null, recibos: '[]', extraConsolidado: 0 }, extra);
  const pM = [
    fM(1, { montoUSDRecibido: 460, recibos: '[{"fecha":"2026-04-15","cop":1486982}]' }),
    fM(2, { recibos: '[{"fecha":"2026-05-15","cop":1486982}]' }),
    fM(3, { estadoPago: 'En Mora', fechaRecaudo: null, montoCOPRecibido: 520000, partialPaid: 600000, recibos: '[{"fecha":"2026-07-01","cop":520000}]' })
  ];
  const hM = emitirW(() => S.generateEstadoLiquidacion(lM, pM, config.datos_pago, { hasta: '2026-07-31' }));
  const frM = filasRespaldo(hM), cuotasM = frM.filter(f => f.length === 8), totM = frM.filter(f => f.length === 4);
  R.check('W4 un pago de USD 460 con la TRM a la baja dice $460.00 (no 1.486.982 / 3.675 = $404.62)',
    cuotasM.length === 3 && cuotasM[0][5] === '$460.00', cuotasM.map(f => f[5]));
  R.check('W5 sin los dolares registrados, la deuda que pago: la cuota entera ($460.00) y lo abonado en vuelo ($163.27 = 600.000 / 3.675)',
    cuotasM[1] && cuotasM[1][5] === '$460.00' && cuotasM[2] && cuotasM[2][5] === '$163.27', cuotasM.map(f => f[5]));
  R.check('W6 el total suma las filas impresas ($1,083.27) y ninguna celda divide los pesos de caja ($404.62, $141.50)',
    totM.length === 1 && totM[0][2] === '$1,083.27' && !/404\.62|141\.50/.test(sinTags(hM)), [totM, cuotasM.map(f => f[5])]);
  // 3) En pesos nada cambia: la columna sigue siendo la caja.
  const IDP = '1776205975507jkph', hP = emitirW(() => S.generateEstadoLiquidacion(L(IDP), pays, config.datos_pago, { hasta: '2026-07-31' }));
  const cuotasP = filasRespaldo(hP).filter(f => f.length === 8);
  const filasP = pays.filter(p => p.prestamoId === IDP && !S.esCorte(p))
    .filter(p => String(p.fechaPago) <= '2026-07-31' || S.imputarCobros(p).totales.cobrado > 0)
    .sort((a, b) => String(a.fechaPago).localeCompare(String(b.fechaPago)) || ((a.cuotaN || 0) - (b.cuotaN || 0)));
  R.check('W7 ANTI-TRIVIAL: en un credito en pesos «Pagado» sigue siendo lo que entro en caja',
    cuotasP.length === filasP.length && cuotasP.length > 0 && cuotasP.every((f, i) => { const c = S.imputarCobros(filasP[i]).totales.cobrado;
      return f[5] === (c > 0 ? sinTags(S.fmt(c)).trim() : '—'); }), cuotasP.map((f, i) => [f[5], S.imputarCobros(filasP[i]).totales.cobrado]));
}

{
  // ── Y — LAS TARJETAS: CADA DATO EN SU RENGLON (2026-12-23, decision del PO sobre una maqueta) ──────
  // Lo que explica la cifra de una tarjeta eran varios datos seguidos, separados por un punto medio muy tenue.
  // Ahora cada uno va en su renglon, con su guion; si hay uno solo no hay nada que separar y va sin guion.
  R.seccion('Y — las tarjetas: cada dato en su renglón, con su guion');
  const vistasY = otrasTarjetas.slice(), malasY = [], conVin = {}; let unDato = 0;
  for (const c of CASOS) for (const tema of ['light', 'dark']) vistasY.push({ gen: c.gen, nombre: c.nombre + ' ' + tema, h: generar(Object.assign({}, c, { tema })).html });
  for (const { gen, nombre, h } of vistasY) {
    const cuerpo = h.replace(/<style[\s\S]*?<\/style>/gi, '');
    for (const m of cuerpo.matchAll(/<div class="r-tar-s( r-vin)?">([\s\S]*?)<\/div>/g)) {
      const datos = [...m[2].matchAll(/<p><span>-<\/span>([\s\S]*?)<\/p>/g)].map(x => sinTags(x[1]).trim());
      if (/ · |&middot;|;\s/.test(sinTags(m[2]).replace(/&nbsp;/g, ' '))) malasY.push(nombre + ': datos seguidos en ' + sinTags(m[2]));
      if (m[1]) {
        conVin[gen] = (conVin[gen] || 0) + 1;
        if (datos.length < 2 || datos.some(d => !d) || m[2].replace(/<p>[\s\S]*?<\/p>/g, '') !== '') malasY.push(nombre + ': lista mal armada: ' + m[2]);
      } else { unDato++; if (/<p>|<span>-/.test(m[2])) malasY.push(nombre + ': un solo dato con guion: ' + m[2]); }
    }
    // Las reglas viajan solo en el documento que las usa.
    if (/\.r-vin\{/.test(h) !== (cuerpo.indexOf('r-vin') !== -1)) malasY.push(nombre + ': las reglas de las viñetas ' + (/\.r-vin\{/.test(h) ? 'sobran' : 'faltan'));
  }
  R.check('Y1 ninguna tarjeta lleva datos seguidos: dos o más van en renglones con guion, uno solo va sin guion', malasY.length === 0, malasY.join('\n'));
  R.check('Y2 ANTI-VACIO: los cinco documentos con tarjetas de varios datos, y tarjetas de un solo dato',
    ['generateReciboCobro', 'generatePropuestaAbono', 'generateReciboGeneral', 'generateConstanciaCondonacion', 'generateReciboCorte'].every(g => conVin[g] >= 1) && unDato >= 10, { conVin, unDato });
  const hY = generar(CASOS.find(c => c.nombre === 'pago-boton-completo-cop')).html;
  const deY = t => { const m = new RegExp('<div class="r-tar-l">' + t + '</div><div class="r-tar-v">[^<]*</div><div class="r-tar-s r-vin">([\\s\\S]*?)</div>').exec(hY);
    return m ? [...m[1].matchAll(/<p><span>-<\/span>([\s\S]*?)<\/p>/g)].map(x => sinTags(x[1]).replace(/\u00a0/g, ' ').trim()) : []; };
  const pr = deY('Tu próxima cuota'), sg = deY('Si sigues con tus cuotas'), ca = deY('Para cancelar todo hoy');
  R.check('Y3 las tres tarjetas del recibo de pago, dato por dato',
    pr.length === 2 && /^cuota \d+ de \d+$/.test(pr[0]) && /^vence el /.test(pr[1]) &&
    sg.length === 2 && /^capital \$ ?[\d.]+ \+ intereses \$ ?[\d.]+$/.test(sg[0]) && /^\d+ cuotas, la última el /.test(sg[1]) &&
    ca.length === 3 && ca[0] === 'solo tu capital pendiente' && /^pagarías \$ ?[\d.]+ menos que si sigues con tus cuotas$/.test(ca[1]) && /^vale hasta el /.test(ca[2]), { pr, sg, ca });
}

// ── Guardas anti "verde en vacio" ────────────────────────────────────────────────────────

R.seccion('cobertura de la suite');
R.check('se ejercitaron al menos 8 casos', nCasosOK >= 8, 'casos con salida: ' + nCasosOK + ' de ' + CASOS.length);
R.check('los ' + CASOS.length + ' casos definidos produjeron documento', nCasosOK === CASOS.length,
        'con salida: ' + nCasosOK + ' / definidos: ' + CASOS.length);
// El conteo se DERIVA de la lista (leccion del Bug #48: un numero escrito a mano en el
// titulo se desincroniza y la suite acaba mintiendo sobre su propia cobertura).
R.eq('los ' + GENERADORES.length + ' generadores fueron ejercitados',
     GENERADORES.filter(g => generadoresVistos.has(g)).sort(), GENERADORES.slice().sort());

// Cobertura declarada en el encargo: las 5 modalidades, ambas monedas, mora, parcial, 2 temas.
const modsCubiertas = new Set();
const monedas = new Set();
for (const c of CASOS) {
  const e = c.entrada();
  if (!e.loanId) continue;
  const l = L(e.loanId);
  if (l) { modsCubiertas.add(l.modalidad); monedas.add(l.moneda); }
}
// 'Interes Diario' entra aqui con el Estado de Liquidacion: es el primer caso de
// pdf-render que ejercita la 5a modalidad. Los 3 generadores propios del credito abierto
// (estado de cuenta, recibo de corte y factura de interes) tienen golden desde el rediseño v4
// (2026-11-13); la seccion N los renderiza ademas en dolares y exige que no impriman pesos.
const MODALIDADES = ['Capital + Intereses', 'Interes Diario', 'Intereses', 'Pago Unico', 'Prestamo'];
R.eq('las ' + MODALIDADES.length + ' modalidades estan cubiertas', [...modsCubiertas].sort(), MODALIDADES);
R.eq('COP y USD cubiertos', [...monedas].sort(), ['COP', 'USD']);
R.eq('temas claro y oscuro cubiertos', [...new Set(CASOS.map(c => c.tema))].sort(), ['dark', 'light']);
R.check('hay un caso con pago PARCIAL en vuelo', CASOS.some(c => c.entrada().parcial === true));
R.check('el parcial inyectado sigue Pendiente (parcial en vuelo, no cuota saldada)',
        cuotaParcial.estadoPago === 'Pendiente' && cuotaParcial.partialPaid > 0 &&
        cuotaParcial.partialPaid < cuotaParcial.cuotaTotal,
        JSON.stringify({ estado: cuotaParcial.estadoPago, partial: cuotaParcial.partialPaid, cuota: cuotaParcial.cuotaTotal }));
R.check('hay al menos un caso con cuotas En Mora',
        pays.some(p => p.estadoPago === 'En Mora' && p.id.indexOf('-ab-') === -1));
// Sin esto, la rama `saldoMora`/`saldoMoraUSD` del Reporte (Bugs #42 y #45) queda sin cubrir:
// son los unicos consumidores de `partialPaid` sobre una cuota EN MORA.
R.check('hay un parcial en vuelo sobre una cuota EN MORA (COP y USD)',
        moraParcialCOP.estadoPago === 'En Mora' && moraParcialCOP.partialPaid > 0 &&
        moraParcialCOP.partialPaid < moraParcialCOP.cuotaTotal &&
        moraParcialUSD.estadoPago === 'En Mora' && moraParcialUSD.partialPaid > 0 &&
        moraParcialUSD.partialPaid < moraParcialUSD.cuotaTotal &&
        moraParcialUSD.montoUSDRecibido > 0,
        JSON.stringify({ cop: { e: moraParcialCOP.estadoPago, p: moraParcialCOP.partialPaid },
                         usd: { e: moraParcialUSD.estadoPago, p: moraParcialUSD.partialPaid,
                                usd: moraParcialUSD.montoUSDRecibido } }));

// ── Resumen ──────────────────────────────────────────────────────────────────────────────

console.log('\n-- tamano de cada documento (bytes)');
for (const b of bytesPorCaso) console.log('   ' + String(b.bytes).padStart(6) + '  ' + b.caso);
console.log('   ' + String(bytesPorCaso.reduce((s, b) => s + b.bytes, 0)).padStart(6) + '  TOTAL (' + bytesPorCaso.length + ' documentos)');
console.log('\n-- golden master: ' + nEstrictos + ' comparados en estricto · ' +
            nRebaseline + ' re-establecidos por cambio de datos · ' + nCreados + ' creados · ' +
            nSinBase + ' SIN linea base · ' + nDriftRoto + ' con estructura rota (no re-establecidos)' +
            (DISENO_GOLDEN ? ' · ' + nDiseno + ' re-establecidos por DISEÑO (regla D)' : ''));
if (VOLCAR) {
  fs.writeFileSync(path.join(VOLCAR, 'casos.json'), JSON.stringify(volcados, null, 2));
  console.log('-- volcados ' + volcados.length + ' documentos en ' + VOLCAR);
}

if (nCasosOK < 8) {
  abortar(`Solo ${nCasosOK} casos produjeron documento (minimo exigido: 8). La suite no cubre nada.`);
}
if (R.ok + R.fallos === 0) {
  abortar('La suite no ejecuto ni un solo aserto.');
}
// Ultima red contra el verde en vacio del golden: una corrida donde NINGUN caso llego a
// compararse contra una linea base no vale como baseline, por muchos asertos genericos que
// haya sumado. En modo INIT eso es lo esperado y se dice sin disfrazarlo de exito.
if (nEstrictos + nRebaseline + nDriftRoto === 0) {
  if (INIT_GOLDEN) {
    console.log('\nMODO INIT: se establecieron ' + nCreados + ' lineas base y NO se comparo ninguna.\n' +
                'Corre la suite otra vez SIN PDF_GOLDEN_INIT para que el baseline valga.');
    process.exit(R.fallos === 0 ? 3 : 1);
  }
  abortar('Ningun caso se comparo contra una linea base: la capa de golden no afirmo nada.\n' + COMO_INICIAR);
}

process.exit(R.finalizar());
