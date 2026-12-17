// tests/props-dominio.js — PRUEBAS DE PROPIEDADES sobre los helpers de dominio REALES.
//
// Que es esto: no verifica "casos de ejemplo", verifica INVARIANTES. Cada seccion toma el
// helper REAL extraido de `public/index.html` (via cargarFrontend, que lo EJECUTA en un
// contexto vm) y lo corre contra las 157 filas de `payments` y los 26 `loans` de una COPIA
// de la BD de produccion, comprobando propiedades que deben valer para TODA fila.
//
// Por que importa: la doctrina de la Fase 1-3 (imputacion en cascada interes -> capital,
// ledger `recibos` con fallback excluyente, los DOS saldos) no esta expresada en ningun
// tipo ni en ninguna firma. Vive en comentarios. Este archivo la convierte en algo que
// falla si alguien la rompe durante el refactor.
//
// ANTI-VERDE-EN-VACIO (regla 4 del blueprint): no basta con "0 violaciones". Una propiedad
// sobre 0 filas es un verde mentiroso. Por eso cada seccion:
//   (a) cuenta cuantas filas/eventos EVALUO y lo imprime;
//   (b) asserta un PISO de cobertura -> si la fuente de datos se vacia, la suite falla;
//   (c) cuando la propiedad NO tiene testigos en produccion, se construyen CASOS DERIVADOS
//       a partir de filas reales (seccion 3) en vez de dejar el assert vacio.
//
// Dos invariantes resultaron VACUOS sobre la cartera real y se documentan como tales:
//   - La cascada interes -> capital: los 79 eventos de caja de produccion cubren siempre el
//     interes completo de su cuota, asi que NINGUNO ejerce la rama "capital debe ser 0".
//   - La resta de parciales en curso en computeLiquidacion: las 32 filas con partialPaid>0
//     estan TODAS en estado Pagado, asi que `partialPend` es 0 en los 12 activos.
// Ambos se cubren con casos derivados (secciones 3 y 7b) que perturban filas reales
// imitando lo que escribe `POST /payments/:id/partial`.
//
// Correr:
//   ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron tests/props-dominio.js

const path = require('path');
const { Reporter }          = require('./lib/report');
const { copiaDeProduccion } = require('./lib/db');
const { cargarFrontend }    = require('./lib/load-frontend');
const { REPO }              = require('./lib/paths');

const R = new Reporter('props-dominio');

// ── Tolerancias, explicitas y justificadas ───────────────────────────────────
//
// TOL_IDENTIDAD = 0 (EXACTO). No es optimismo: `imputarCobros` calcula
// `ajuste = cop - interes - capital` sobre enteros (cop viene de Math.round, interes y
// capital son Math.min de enteros), asi que la identidad es aritmetica entera y cualquier
// desvio de 1 peso es un bug real, no ruido. Aceptar 0.5 aqui seria tapar justo la clase
// de fallo que el helper existe para impedir.
const TOL_IDENTIDAD = 0;
//
// TOL_REDONDEO = 5 pesos. Absorbe el residuo legacy del Bug #43 (buildSchedule calculaba a
// 2 decimales y persistia enteros): medido sobre la cartera real son 1-3 pesos en 4
// prestamos. Se usa SOLO donde se compara la composicion del motor contra si misma
// (`abonoCapital` vs `cuotaTotal - interesPeriodo`), NUNCA para la identidad de caja.
const TOL_REDONDEO = 5;

// Pisos de cobertura. Son floors, no igualdades: la BD del usuario crece con el uso y una
// igualdad exacta convertiria cada cobro nuevo en un falso rojo. Si la cifra real cae por
// DEBAJO del piso, la suite falla: significa que el test dejo de estar mirando datos.
const PISO = {
  payments: 100, loans: 20, eventos: 40, conLedger: 10, conFallback: 30,
  saldadasConEventos: 40, loansConFlujo: 15, filasFlujo: 40, activos: 5,
  // Interes Diario: el credito sintetico de tests/fixture/credito-diario.js. Es un PISO
  // y no un "si existe, comprueba" A PROPOSITO — sin el, toda la seccion 8 daria VERDE EN
  // VACIO, que es peor que fallar: pareceria que los invariantes del corte estan
  // protegidos cuando en realidad no se evaluo ni una fila.
  loansDiarios: 1, cortes: 2,
};

function main() {
  // ── Carga ────────────────────────────────────────────────────────────────
  R.seccion('0. Carga del instrumental (guardas anti-vacio)');

  const dbPath = copiaDeProduccion('props');
  // better-sqlite3 esta compilado para el ABI de Electron; por eso esto corre bajo
  // ELECTRON_RUN_AS_NODE. Se abre READONLY sobre la COPIA: doble red de seguridad.
  const Database = require(path.join(REPO, 'node_modules', 'better-sqlite3'));
  const db = new Database(dbPath, { readonly: true });

  const loans = db.prepare('SELECT * FROM loans').all();
  const pays  = db.prepare('SELECT * FROM payments').all();
  const byLoan = {};
  loans.forEach(function (l) { byLoan[String(l.id)] = l; });
  const paysDe = function (l) {
    return pays.filter(function (p) { return String(p.prestamoId) === String(l.id); });
  };

  const { simbolos, meta, sandbox } = cargarFrontend({ silenciarConsola: true });
  // El calendario, en la fecha de referencia del fixture (31-jul-2026), como las demas suites: desde
  // 2026-12-17 la liquidacion suma la cuota que vence HOY, y con el reloj real las Pendientes de estos
  // meses (que la app ya habria pasado a mora) entrarian todas.
  sandbox.Date = class extends Date {
    constructor(...args) { if (args.length === 0) super(2026, 6, 31, 12, 0, 0); else super(...args); }
  };
  const H = {};
  const NECESARIOS = ['cobrosDe', 'imputarCobros', 'saldoConCaja', 'pendienteDeCuota',
                      'pendCuota', 'flujoCajaDe', 'computeLiquidacion',
                      // Predicados de clasificacion (core/ids.js). Se exigen aqui para que
                      // la seccion 8 no pueda "pasar" por no haberlos encontrado.
                      'esAbono', 'esCorte', 'esCuotaRegular',
                      // Espejo del motor de devengo (Etapa 4). Se exigen aqui para que la
                      // comprobacion de equivalencia no pueda "pasar" por no encontrarlos.
                      'devengoDiario', 'estadoDiario', 'esDiario', 'progresoCapital',
                      // Ganancia real (regla del PO, 2026-09-13): tablero y Rendimiento.
                      'gananciaDe', 'gananciaDePrestamo',
                      // Dolares por pago (post-4.1.4): flujo de caja y "Total recibido" en dolares.
                      'dolaresPorPago', 'dolaresRecibidos',
                      // La nota bajo la ganancia en pesos (post-4.1.7: dice lo que la TRM dejo a favor).
                      'notaCOPGanancia'];
  const faltantes = [];
  NECESARIOS.forEach(function (n) {
    if (typeof simbolos[n] === 'function') H[n] = simbolos[n];
    else faltantes.push(n);
  });

  console.log(`   frontend: ${meta.origen} lineas ${meta.lineas}, ${meta.nSimbolos} simbolos top-level`);
  console.log(`   BD copia: loans=${loans.length}  payments=${pays.length}`);

  R.check(`los ${NECESARIOS.length} helpers de dominio se cargaron como funciones`,
    faltantes.length === 0, faltantes.length ? `faltan: ${faltantes.join(', ')}` : undefined);
  // Si falta un helper no tiene sentido seguir: todo lo demas seria verde en vacio.
  if (faltantes.length) return R.finalizar();

  R.check(`la BD trae al menos ${PISO.payments} payments (real: ${pays.length})`, pays.length >= PISO.payments);
  R.check(`la BD trae al menos ${PISO.loans} loans (real: ${loans.length})`, loans.length >= PISO.loans);
  if (pays.length === 0 || loans.length === 0) return R.finalizar();

  // Helper local: parsea el ledger crudo tal como lo hace produccion.
  const ledgerDe = function (p) {
    let arr = null;
    try { arr = JSON.parse(p.recibos || 'null'); } catch (_) { arr = null; }
    return Array.isArray(arr) && arr.length ? arr : null;
  };
  const esAbono = function (p) { return String(p.id).indexOf('-ab-') !== -1; };
  const origCOPDe = function (l) {
    return l.moneda === 'USD' ? Math.round(l.montoOrigen * l.trmAcordada) : Math.round(l.montoOrigen);
  };
  // Formatea una lista de violaciones para el detalle del fallo, sin volcar 157 filas.
  const muestra = function (arr, n) {
    return JSON.stringify(arr.slice(0, n || 6), null, 2) + (arr.length > (n || 6) ? `\n… y ${arr.length - (n || 6)} mas` : '');
  };

  // ══════════════════════════════════════════════════════════════════════════
  R.seccion('1. cobrosDe(p) — eventos de caja: ledger O fallback, NUNCA ambos');
  // ══════════════════════════════════════════════════════════════════════════
  {
    const malFormato = [], copInvalido = [], ledgerNoFiel = [], fallbackNoFiel = [], dobleConteo = [];
    let conLedger = 0, conFallback = 0, sinEventos = 0, totalEventos = 0, observables = 0;
    const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;

    pays.forEach(function (p) {
      const ev = H.cobrosDe(p);
      if (!Array.isArray(ev)) { malFormato.push({ id: p.id, motivo: 'no devolvio array' }); return; }
      totalEventos += ev.length;

      ev.forEach(function (e) {
        if (!e || typeof e.fecha !== 'string' || !RE_FECHA.test(e.fecha) ||
            isNaN(new Date(e.fecha + 'T12:00:00').getTime())) {
          malFormato.push({ id: p.id, fecha: e && e.fecha });
        }
        if (!Number.isFinite(e && e.cop) || e.cop < 0) copInvalido.push({ id: p.id, cop: e && e.cop });
      });

      const led = ledgerDe(p);
      if (led) {
        conLedger++;
        // EXCLUSIVIDAD: el resultado debe ser EXACTAMENTE el ledger (filtrado a cop>0),
        // nunca el ledger MAS el evento de fallback.
        const esperado = led.filter(function (r) { return r && r.fecha && (+r.cop) > 0; })
                            .map(function (r) { return { fecha: String(r.fecha), cop: Math.round(+r.cop) }; });
        if (JSON.stringify(ev) !== JSON.stringify(esperado)) {
          ledgerNoFiel.push({ id: p.id, obtenido: ev, esperado: esperado });
        }
        // Doble conteo OBSERVABLE: esta fila tambien califica para el fallback
        // (Pagado + fechaRecaudo). Si el helper sumara ambas fuentes se veria aqui.
        if (p.estadoPago === 'Pagado' && p.fechaRecaudo) {
          observables++;
          const sumLedger = esperado.reduce(function (s, e) { return s + e.cop; }, 0);
          const fallback  = Math.round(p.montoCOPRecibido || p.cuotaTotal);
          const sumReal   = ev.reduce(function (s, e) { return s + e.cop; }, 0);
          if (sumReal !== sumLedger || ev.length !== esperado.length) {
            dobleConteo.push({ id: p.id, sumReal, sumLedger, fallback, nEv: ev.length, nLedger: esperado.length });
          }
        }
      } else if (ev.length) {
        conFallback++;
        // FALLBACK: exactamente un evento, en fechaRecaudo, por montoCOPRecibido||cuotaTotal.
        const okUno = ev.length === 1;
        const okFec = okUno && ev[0].fecha === p.fechaRecaudo;
        const okCop = okUno && ev[0].cop === Math.round(p.montoCOPRecibido || p.cuotaTotal);
        if (!okUno || !okFec || !okCop) fallbackNoFiel.push({ id: p.id, ev, fechaRecaudo: p.fechaRecaudo });
      } else {
        sinEventos++;
      }
    });

    console.log(`   filas: ${pays.length} | con ledger: ${conLedger} | por fallback: ${conFallback} | sin caja: ${sinEventos}`);
    console.log(`   eventos de caja emitidos: ${totalEventos} | filas donde el doble conteo seria observable: ${observables}`);

    R.check(`toda fecha con formato YYYY-MM-DD valido (${totalEventos} eventos)`, malFormato.length === 0, muestra(malFormato));
    R.check(`todo cop finito y >= 0 (${totalEventos} eventos)`, copInvalido.length === 0, muestra(copInvalido));
    R.check(`las ${conLedger} filas con ledger devuelven EXACTAMENTE el ledger`, ledgerNoFiel.length === 0, muestra(ledgerNoFiel, 3));
    R.check(`las ${conFallback} filas sin ledger devuelven 1 evento en fechaRecaudo`, fallbackNoFiel.length === 0, muestra(fallbackNoFiel, 3));
    R.check(`SIN DOBLE CONTEO en las ${observables} filas con ledger que ademas califican para fallback`,
      dobleConteo.length === 0, muestra(dobleConteo, 3));
    R.check(`cobertura: >= ${PISO.conLedger} filas con ledger (real: ${conLedger})`, conLedger >= PISO.conLedger);
    R.check(`cobertura: >= ${PISO.conFallback} filas por fallback (real: ${conFallback})`, conFallback >= PISO.conFallback);
    R.check(`cobertura: >= ${PISO.eventos} eventos de caja evaluados (real: ${totalEventos})`, totalEventos >= PISO.eventos);

    // ── CASOS DERIVADOS: bordes del contrato que produccion NO ejerce ──────────
    // Medido sobre la cartera: 0 filas con un evento de ledger en cop <= 0 y 0 filas
    // NO-Pagadas que arrastren fechaRecaudo. Sin estos casos, dos regresiones tipicas de
    // refactor pasan inadvertidas (ambas verificadas con mutacion sobre el codigo real):
    // aflojar el filtro `(+r.cop)>0` a `>=0`, y quitar el gate `estadoPago==='Pagado'` del
    // fallback — que emitiria caja por una cuota En Mora y la contaria como cobrada.
    const baseLed = pays.find(function (p) { return ledgerDe(p); });
    const basePag = pays.find(function (p) { return p.estadoPago === 'Pagado' && p.fechaRecaudo && !ledgerDe(p); });
    R.check('existen filas reales como base de los bordes de cobrosDe', !!baseLed && !!basePag,
      `conLedger=${!!baseLed} conFallback=${!!basePag}`);

    if (baseLed && basePag) {
      const conCero = Object.assign({}, baseLed, { recibos: JSON.stringify([
        { fecha: '2026-06-01', cop: 0 }, { fecha: '2026-06-02', cop: 12345 }, { fecha: '2026-06-03', cop: -500 },
      ]) });
      R.eq('un evento de ledger en cop 0 (o negativo) NO se emite',
        H.cobrosDe(conCero), [{ fecha: '2026-06-02', cop: 12345 }]);

      R.eq('el fallback EXIGE estadoPago Pagado: una fila En Mora con fechaRecaudo no emite caja',
        H.cobrosDe(Object.assign({}, basePag, { estadoPago: 'En Mora' })), []);
      R.eq('idem con una fila Pendiente que arrastra fechaRecaudo',
        H.cobrosDe(Object.assign({}, basePag, { estadoPago: 'Pendiente' })), []);
      R.eq('sin fechaRecaudo tampoco hay fallback',
        H.cobrosDe(Object.assign({}, basePag, { fechaRecaudo: null })), []);
      // Todos los cop del ledger real ya son enteros, asi que perder el Math.round no se nota
      // sobre la cartera; pero un cop fraccionario se propaga a TODOS los KPIs de caja.
      R.eq('el cop del ledger se redondea a pesos enteros',
        H.cobrosDe(Object.assign({}, baseLed, { recibos: JSON.stringify([{ fecha: '2026-06-02', cop: 12345.6 }]) })),
        [{ fecha: '2026-06-02', cop: 12346 }]);

      // El ledger manda aunque la fila NO este Pagada: asi es como vive un parcial en curso
      // (/partial escribe partialPaid + recibos y NO toca estadoPago — Bug #39).
      R.eq('una fila NO pagada CON ledger si emite sus eventos (parcial en curso)',
        H.cobrosDe(Object.assign({}, basePag, { estadoPago: 'Pendiente',
          recibos: JSON.stringify([{ fecha: '2026-06-05', cop: 7777 }]) })),
        [{ fecha: '2026-06-05', cop: 7777 }]);
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  R.seccion('2. imputarCobros(pay) — NUCLEO: cascada interes -> capital');
  // ══════════════════════════════════════════════════════════════════════════

  // Base de capital tal como la documenta el helper: se ancla a `abonoCapital` (misma base
  // que la formula canonica de saldo) y solo cae a la reconciliacion `cuotaTotal - interes`
  // cuando la columna viene en 0 con cuota viva (capital fantasma legacy, Bugs #30/#34).
  const capBaseDe = function (p) {
    const intTot = Math.round(p.interesPeriodo || 0);
    let cap = Math.round(p.abonoCapital || 0);
    const reconc = Math.round(p.cuotaTotal || 0) - intTot;
    if (cap <= 0 && reconc > 0) cap = reconc;
    return cap < 0 ? 0 : cap;
  };

  // Verificador de propiedades reutilizable: se aplica a las filas REALES (seccion 2) y a
  // los CASOS DERIVADOS (seccion 3). Devuelve la lista de invariantes violados.
  const propiedadesImputacion = function (p, etiqueta) {
    const v = [];
    const imp = H.imputarCobros(p);
    const intTot = Math.round(p.interesPeriodo || 0);
    const capTot = capBaseDe(p);
    let ci = 0, cc = 0, ccop = 0;

    imp.eventos.forEach(function (e, i) {
      // (1) IDENTIDAD POR EVENTO — exacta.
      if (Math.abs(e.cop - e.interes - e.capital - e.ajuste) > TOL_IDENTIDAD) {
        v.push({ id: p.id, etiqueta, inv: 'identidad', i, e });
      }
      if (e.interes < 0 || e.capital < 0) v.push({ id: p.id, etiqueta, inv: 'rubro negativo', i, e });

      const ciPrev = ci, ccPrev = cc, ccopPrev = ccop;
      ci += e.interes; cc += e.capital; ccop += e.cop;

      // (2) CASCADA: mientras el interes acumulado no cubra interesPeriodo, capital = 0.
      if (ci < intTot && cc !== 0) {
        v.push({ id: p.id, etiqueta, inv: 'cascada', i, ciAcum: ci, intTot, ccAcum: cc });
      }
      // (5) MONOTONIA: los acumulados nunca decrecen.
      if (ci < ciPrev || cc < ccPrev || ccop < ccopPrev) {
        v.push({ id: p.id, etiqueta, inv: 'monotonia', i });
      }
    });

    // (3) NO SOBRE-IMPUTA.
    if (imp.totales.interes > intTot) v.push({ id: p.id, etiqueta, inv: 'interes > interesPeriodo', t: imp.totales.interes, intTot });
    if (imp.totales.capital > capTot) v.push({ id: p.id, etiqueta, inv: 'capital > base de capital', t: imp.totales.capital, capTot });
    // Forma estricta del enunciado, valida donde la columna del motor es utilizable.
    if (Math.round(p.abonoCapital || 0) > 0 && imp.totales.capital > Math.round(p.abonoCapital)) {
      v.push({ id: p.id, etiqueta, inv: 'capital > abonoCapital', t: imp.totales.capital, ac: p.abonoCapital });
    }
    // Coherencia de totales con los eventos.
    if (imp.totales.interes !== ci || imp.totales.capital !== cc || imp.totales.cobrado !== ccop) {
      v.push({ id: p.id, etiqueta, inv: 'totales != suma de eventos' });
    }
    return { violaciones: v, imp, intTot, capTot };
  };

  {
    const viol = [], reconcMal = [], pagadasSinEventos = [], ajusteRaro = [], sinLedgerMal = [];
    let filasConEventos = 0, eventosEval = 0, saldadasConEventos = 0, conAjuste = 0, usaronFallbackCap = 0;
    let cajaSuperaParcial = 0;

    pays.forEach(function (p) {
      const r = propiedadesImputacion(p, 'real');
      viol.push.apply(viol, r.violaciones);
      if (r.imp.eventos.length) { filasConEventos++; eventosEval += r.imp.eventos.length; }

      // `sinLedger` = dinero en partialPaid que NINGUN evento representa (filas legacy previas
      // al ledger v1.11.4). Es un MAXIMO CON 0: en las 19 filas con ledger la caja supera al
      // partialPaid, asi que sin el clamp saldria negativo y el consumidor lo leeria como
      // "falta registrar plata" al reves. Nadie lo verificaba.
      if (!(r.imp.sinLedger >= 0)) sinLedgerMal.push({ id: p.id, sinLedger: r.imp.sinLedger });
      if (r.imp.totales.cobrado > Math.round(p.partialPaid || 0)) cajaSuperaParcial++;
      if (Math.round(p.abonoCapital || 0) <= 0 && r.capTot > 0 && r.imp.eventos.length) usaronFallbackCap++;

      // (4) RECONCILIACION EN CUOTAS SALDADAS.
      if (p.estadoPago === 'Pagado') {
        if (!r.imp.eventos.length) {
          // Una cuota Pagada sin ningun evento de caja haria que saldoConCaja QUEDE POR
          // ENCIMA del saldo del motor (seccion 3): el capital cobrado no se veria.
          pagadasSinEventos.push({ id: p.id, fechaRecaudo: p.fechaRecaudo, recibos: p.recibos });
        } else {
          saldadasConEventos++;
          if (r.imp.totales.interes !== r.intTot || r.imp.totales.capital !== r.capTot) {
            reconcMal.push({ id: p.id, int: r.imp.totales.interes, intTot: r.intTot,
                             cap: r.imp.totales.capital, capTot: r.capTot });
          }
        }
      }

      // Taxonomia del `ajuste`: el helper documenta DOS origenes legitimos — el efecto
      // cambiario en USD y el residuo de redondeo del Bug #43 en COP. Un hueco grande en
      // un prestamo COP no tiene explicacion y seria un bug.
      r.imp.eventos.forEach(function (e) {
        if (e.ajuste === 0) return;
        conAjuste++;
        const l = byLoan[String(p.prestamoId)];
        if (Math.abs(e.ajuste) > TOL_REDONDEO && !(l && l.moneda === 'USD')) {
          ajusteRaro.push({ id: p.id, ajuste: e.ajuste, moneda: l && l.moneda });
        }
      });
    });

    console.log(`   filas evaluadas: ${pays.length} | con eventos: ${filasConEventos} | eventos imputados: ${eventosEval}`);
    console.log(`   saldadas con eventos: ${saldadasConEventos} | eventos con ajuste!=0: ${conAjuste} | filas que usaron el fallback de capital: ${usaronFallbackCap}`);

    const porInv = function (nombre) { return viol.filter(function (x) { return x.inv === nombre; }); };
    R.check(`(1) identidad interes+capital+ajuste === cop en los ${eventosEval} eventos (tolerancia ${TOL_IDENTIDAD}, exacta)`,
      porInv('identidad').length === 0, muestra(porInv('identidad')));
    R.check('(2) cascada: capital = 0 mientras el interes acumulado no cubra interesPeriodo',
      porInv('cascada').length === 0, muestra(porInv('cascada')));
    R.check('(3a) el interes imputado nunca supera interesPeriodo',
      porInv('interes > interesPeriodo').length === 0, muestra(porInv('interes > interesPeriodo')));
    R.check('(3b) el capital imputado nunca supera la base de capital de la cuota',
      porInv('capital > base de capital').length === 0, muestra(porInv('capital > base de capital')));
    R.check('(3c) el capital imputado nunca supera abonoCapital (filas con abonoCapital > 0)',
      porInv('capital > abonoCapital').length === 0, muestra(porInv('capital > abonoCapital')));
    R.check(`(4) las ${saldadasConEventos} cuotas Pagadas reconcilian EXACTO con interesPeriodo/abonoCapital`,
      reconcMal.length === 0, muestra(reconcMal));
    R.check('(5) los acumulados de interes/capital/cobrado nunca decrecen',
      porInv('monotonia').length === 0, muestra(porInv('monotonia')));
    R.check('los totales devueltos coinciden con la suma de los eventos',
      porInv('totales != suma de eventos').length === 0, muestra(porInv('totales != suma de eventos')));
    R.check('ningun rubro imputado es negativo',
      porInv('rubro negativo').length === 0, muestra(porInv('rubro negativo')));
    R.check('toda cuota Pagada tiene al menos un evento de caja (premisa de saldoConCaja <= motor)',
      pagadasSinEventos.length === 0, muestra(pagadasSinEventos));
    R.check(`taxonomia del ajuste: todo hueco > ${TOL_REDONDEO} pesos ocurre en un prestamo USD (efecto TRM)`,
      ajusteRaro.length === 0, muestra(ajusteRaro));
    R.check(`sinLedger nunca negativo (${cajaSuperaParcial} filas donde la caja supera a partialPaid)`,
      sinLedgerMal.length === 0, muestra(sinLedgerMal));
    R.check('cobertura: hay filas donde la caja supera a partialPaid (el clamp de sinLedger muerde)',
      cajaSuperaParcial >= 5, `real: ${cajaSuperaParcial}`);
    R.check(`cobertura: >= ${PISO.saldadasConEventos} cuotas saldadas evaluadas (real: ${saldadasConEventos})`,
      saldadasConEventos >= PISO.saldadasConEventos);
    R.check(`cobertura: >= ${PISO.eventos} eventos imputados (real: ${eventosEval})`, eventosEval >= PISO.eventos);
  }

  // ══════════════════════════════════════════════════════════════════════════
  R.seccion('3. imputarCobros — CASOS DERIVADOS (la cascada no tiene testigos en produccion)');
  // ══════════════════════════════════════════════════════════════════════════
  //
  // HONESTIDAD DEL ARNES: sobre la cartera real, los 79 eventos de caja cubren SIEMPRE el
  // interes completo de su cuota, asi que la rama "capital debe seguir en 0" de la cascada
  // NUNCA se ejecuta. Un assert sobre 0 testigos es exactamente el verde en vacio que este
  // instrumental existe para evitar. Aqui se construyen parciales a partir de una fila REAL,
  // imitando lo que escribe `POST /payments/:id/partial` (partialPaid + ledger `recibos`,
  // sin tocar estadoPago), y se corre el MISMO verificador de propiedades.
  {
    const base = pays.find(function (p) {
      return p.estadoPago === 'Pagado' && !esAbono(p) &&
             Math.round(p.interesPeriodo) > 1000 && Math.round(p.abonoCapital) > 1000;
    });
    R.check('existe una fila real usable como base de los casos derivados', !!base,
      'se necesita una cuota Pagada, no-abono, con interes y capital > 1000');

    if (base) {
      const intTot = Math.round(base.interesPeriodo);
      const cuota  = Math.round(base.cuotaTotal);
      console.log(`   base real: ${base.id}  interes=${intTot}  capital=${Math.round(base.abonoCapital)}  cuota=${cuota}`);

      // Un parcial en curso que NO alcanza a cubrir el interes del periodo.
      const mitad = Math.floor(intTot / 2);
      const d1 = Object.assign({}, base, {
        estadoPago: 'Pendiente', fechaRecaudo: null, montoCOPRecibido: 0, paidAt: null,
        partialPaid: mitad, recibos: JSON.stringify([{ fecha: '2026-07-10', cop: mitad }]),
      });
      // Tres parciales que juntos completan la cuota (la cascada cruza el limite del interes
      // DENTRO del tercer evento).
      const d2 = Object.assign({}, base, {
        estadoPago: 'Pendiente', fechaRecaudo: null, montoCOPRecibido: 0, paidAt: null,
        partialPaid: cuota, recibos: JSON.stringify([
          { fecha: '2026-07-10', cop: mitad },
          { fecha: '2026-07-20', cop: mitad },
          { fecha: '2026-07-25', cop: cuota - 2 * mitad },
        ]),
      });
      // El mismo escalonado pero con la cuota ya SALDADA: ejerce el anclaje del remanente
      // de composicion al ultimo evento.
      const d3 = Object.assign({}, d2, { estadoPago: 'Pagado', fechaRecaudo: '2026-07-25' });

      const derivados = [['parcial < interes', d1], ['3 parciales que completan', d2], ['escalonado ya saldado', d3]];
      let violD = [], eventosD = 0, testigosCascada = 0;

      derivados.forEach(function (par) {
        const r = propiedadesImputacion(par[1], par[0]);
        violD = violD.concat(r.violaciones);
        eventosD += r.imp.eventos.length;
        // Testigo de cascada: evento con capital 0 porque el interes aun no se cubrio.
        let ci = 0;
        r.imp.eventos.forEach(function (e) { ci += e.interes; if (ci < r.intTot && e.capital === 0) testigosCascada++; });
      });

      const i1 = H.imputarCobros(d1).totales;
      const i2 = H.imputarCobros(d2).totales;

      console.log(`   derivados: ${derivados.length} | eventos generados: ${eventosD} | testigos reales de la cascada: ${testigosCascada}`);

      R.check(`los ${derivados.length} casos derivados cumplen TODAS las propiedades de la seccion 2`,
        violD.length === 0, muestra(violD));
      R.check('un parcial menor al interes imputa 100% a interes y 0 a capital',
        i1.interes === mitad && i1.capital === 0 && i1.cobrado === mitad,
        JSON.stringify(i1));
      R.eq('tres parciales que completan la cuota reconcilian el interes del motor', i2.interes, intTot);
      R.check('tres parciales que completan la cuota reconcilian el capital del motor',
        Math.abs(i2.capital - capBaseDe(d2)) <= TOL_IDENTIDAD,
        `capital=${i2.capital} base=${capBaseDe(d2)}`);
      R.check('los casos derivados SI ejercen la rama de cascada que produccion no cubre',
        testigosCascada >= 2, `testigos: ${testigosCascada}`);
      R.check('un parcial en curso NO se cuenta como cuota saldada (sigue habiendo pendiente)',
        H.pendienteDeCuota(d1).interes > 0, JSON.stringify(H.pendienteDeCuota(d1)));

      // ── ANCLAJE DEL REMANENTE: al ULTIMO evento, no al primero ────────────────
      // Cuando la caja no alcanza a cubrir interes+capital (tipico en USD con la TRM a la baja)
      // la cuota saldada ancla el faltante al ultimo evento, y el desfase queda visible como
      // `ajuste` en la fecha en que realmente se cerro. Anclarlo al primero fecharia el efecto
      // cambiario ANTES de que ocurriera. Produccion no tiene ninguna saldada multi-evento con
      // remanente, asi que sin este caso el anclaje no se distingue de cualquier otro.
      const CAJA = 2 * Math.floor(intTot / 2 * 1.2);
      const d4 = Object.assign({}, base, {
        estadoPago: 'Pagado', fechaRecaudo: '2026-07-20', montoCOPRecibido: CAJA, paidAt: null, partialPaid: 0,
        recibos: JSON.stringify([{ fecha: '2026-07-10', cop: CAJA / 2 }, { fecha: '2026-07-20', cop: CAJA / 2 }]),
      });
      const i4 = H.imputarCobros(d4);
      const rem = (intTot + capBaseDe(d4)) - CAJA;
      R.check('el caso derivado del anclaje deja un remanente real que cubrir', rem > 0, `rem=${rem}`);
      R.eq('la cuota saldada reconcilia el INTERES del motor aunque la caja no alcance', i4.totales.interes, intTot);
      R.eq('...y el CAPITAL del motor', i4.totales.capital, capBaseDe(d4));
      R.eq('el remanente se ancla al ULTIMO evento (el ajuste negativo cae alli, no antes)',
        i4.eventos.map(function (e) { return e.ajuste; }), [0, -rem]);

      // ── CAPITAL FANTASMA LEGACY (Bugs #30/#34) ────────────────────────────────
      // Filas historicas de modalidad `Prestamo` con abonoCapital 0 y cuota viva. Hoy quedan 0
      // en la BD (la migracion de v1.18.2 las saneo), asi que el fallback del helper no tiene
      // testigos: quitarlo pasa inadvertido y esas filas dejarian de amortizar capital.
      const dFant = Object.assign({}, base, {
        estadoPago: 'Pagado', fechaRecaudo: '2026-07-20', montoCOPRecibido: cuota, paidAt: null,
        partialPaid: 0, interesPeriodo: 0, abonoCapital: 0, recibos: '[]',
      });
      const iFant = H.imputarCobros(dFant);
      R.eq('con abonoCapital 0 y cuota viva, el capital se reconcilia desde cuotaTotal',
        iFant.totales.capital, cuota);
      R.eq('y no queda nada colgando en ajuste', iFant.totales.ajuste, 0);
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  R.seccion('4. saldoConCaja(loan, pays) — el saldo que se MUESTRA');
  // ══════════════════════════════════════════════════════════════════════════
  {
    const negativos = [], sobreOriginal = [], sobreMotor = [], finNoCero = [], canonMal = [];
    let evaluados = 0, finalizadosTodoPagado = 0, bajaronPorCaja = 0, evaluadosUSD = 0;

    loans.forEach(function (l) {
      const lp = paysDe(l);
      const sc = H.saldoConCaja(l, pays);
      const orig = origCOPDe(l);
      evaluados++;
      if (l.moneda === 'USD') evaluadosUSD++;

      // FORMULA CANONICA DEL CAPITAL ORIGINAL, fijada donde no puede esconderse. El helper la
      // reimplementa por dentro (USD -> round(montoOrigen*trmAcordada)); si alguien la rompe,
      // los asserts de arriba NO lo ven: un origCOP demasiado chico hace que el saldo se cape
      // en 0 y siga cumpliendo "no negativo", "<= original" y "<= motor". Sin pays no hay caja
      // que aplicar, asi que el helper tiene que devolver el capital original exacto.
      const solo = H.saldoConCaja(l, []);
      if (solo !== orig) canonMal.push({ id: l.id, nombre: l.nombre, moneda: l.moneda,
                                         obtenido: solo, canonico: orig });

      if (!(sc >= 0)) negativos.push({ id: l.id, nombre: l.nombre, sc });
      if (sc > orig) sobreOriginal.push({ id: l.id, nombre: l.nombre, sc, orig });

      // Saldo del MOTOR: originalCOP - suma abonoCapital de Pagadas. Gobierna decisiones
      // (techo del abono, liquidacion, recalculo del PMT) y NO se mueve por un parcial.
      // Aplicar caja solo puede BAJAR el saldo mostrado o dejarlo igual: nunca subirlo.
      const motor = Math.max(0, orig - lp.filter(function (p) { return p.estadoPago === 'Pagado'; })
                                          .reduce(function (s, p) { return s + p.abonoCapital; }, 0));
      if (sc > motor) sobreMotor.push({ id: l.id, nombre: l.nombre, saldoConCaja: sc, motor, delta: sc - motor });
      if (sc < motor) bajaronPorCaja++;

      // Finalizado con todas las cuotas regulares Pagadas -> el saldo mostrado debe ser 0.
      const regs = lp.filter(function (p) { return !esAbono(p); });
      const todoPagado = regs.length > 0 && regs.every(function (p) { return p.estadoPago === 'Pagado'; });
      if (l.estado === 'Finalizado' && todoPagado) {
        finalizadosTodoPagado++;
        if (sc !== 0) finNoCero.push({ id: l.id, nombre: l.nombre, sc });
      }
    });

    console.log(`   prestamos evaluados: ${evaluados} | finalizados con todo pagado: ${finalizadosTodoPagado} | con saldo por debajo del motor: ${bajaronPorCaja}`);

    R.check(`nunca negativo (${evaluados} prestamos)`, negativos.length === 0, muestra(negativos));
    R.check('nunca mayor que el capital original canonico', sobreOriginal.length === 0, muestra(sobreOriginal));
    R.check('SIEMPRE <= el saldo del MOTOR (aplicar caja solo puede bajarlo)',
      sobreMotor.length === 0, muestra(sobreMotor));
    R.check(`los ${finalizadosTodoPagado} finalizados con todo pagado quedan en 0`, finNoCero.length === 0, muestra(finNoCero));
    R.check(`sin caja que aplicar devuelve el capital original CANONICO (${evaluadosUSD} de ${evaluados} en USD)`,
      canonMal.length === 0, muestra(canonMal));
    R.check(`cobertura: >= ${PISO.loans} prestamos evaluados (real: ${evaluados})`, evaluados >= PISO.loans);
    R.check(`cobertura: hay prestamos USD donde la conversion por TRM se ejerce (real: ${evaluadosUSD})`,
      evaluadosUSD >= 1);
    R.check('cobertura: hay al menos 1 finalizado con todo pagado que verificar', finalizadosTodoPagado >= 1);

    // ── CLAMP: el capital imputado nunca puede producir un saldo negativo ───────
    // Sobre la cartera real el capital imputado JAMAS supera al original, asi que quitar el
    // `Math.max(0, ...)` sobrevive a toda la seccion. Se fuerza el borde encogiendo el capital
    // original de un prestamo real y dejandole su caja verdadera.
    const conCap = loans.find(function (l) {
      return paysDe(l).reduce(function (s, p) { return s + H.imputarCobros(p).totales.capital; }, 0) > 100000;
    });
    R.check('existe un prestamo con capital imputado suficiente para probar el clamp', !!conCap);
    if (conCap) {
      const enano = Object.assign({}, conCap, { moneda: 'COP', montoOrigen: 1000, trmAcordada: 1 });
      R.eq('el saldo se capa en 0 cuando el capital cobrado supera al original',
        H.saldoConCaja(enano, pays), 0);
    }

    // ── CASO DERIVADO: sin parciales en curso, saldoConCaja == motor SIEMPRE ────
    // Los asserts de arriba pasan igual si alguien reemplaza el helper por la formula del
    // motor: sobre esta cartera las dos cifras coinciden en los 26 prestamos (0 con saldo
    // por debajo del motor). Lo verifico con mutacion: un helper que reste `partialPaid`
    // CRUDO —el bug exacto que la doctrina prohibe— sobrevive a la seccion entera.
    // Aqui se inyecta un parcial en curso sobre una cuota real y se fija la diferencia:
    // solo el CAPITAL imputado baja el saldo; el interes cobrado NO lo mueve.
    const cand = loans.find(function (l) {
      return l.estado === 'Activo' && paysDe(l).some(function (p) {
        return p.estadoPago !== 'Pagado' && !esAbono(p) &&
               Math.round(p.interesPeriodo) > 0 && capBaseDe(p) > 1000;
      });
    });
    R.check('existe un activo real con cuota pendiente para derivar el parcial en curso', !!cand);

    if (cand) {
      const objetivo = paysDe(cand).find(function (p) {
        return p.estadoPago !== 'Pagado' && !esAbono(p) &&
               Math.round(p.interesPeriodo) > 0 && capBaseDe(p) > 1000;
      });
      const intTot = Math.round(objetivo.interesPeriodo);
      const motor = H.saldoConCaja(cand, pays); // sin parciales == saldo del motor
      const conParcial = function (monto) {
        const mut = pays.map(function (p) {
          return p.id === objetivo.id
            ? Object.assign({}, p, { partialPaid: monto, recibos: JSON.stringify([{ fecha: '2026-07-15', cop: monto }]) })
            : p;
        });
        return H.saldoConCaja(cand, mut);
      };
      const EXTRA = 50000;
      const soloInteres = conParcial(intTot);
      const masCapital  = conParcial(intTot + EXTRA);
      console.log(`   derivado: ${cand.nombre} cuota ${objetivo.id} interes=${intTot} | saldo base ${motor} | parcial solo-interes ${soloInteres} | +${EXTRA} de capital ${masCapital}`);

      R.eq('un parcial que solo cubre el INTERES no mueve el saldo (cascada)', soloInteres, motor);
      R.eq('un parcial que ademas cubre capital baja el saldo exactamente ese capital', masCapital, motor - EXTRA);
      R.check('el saldo con caja queda por DEBAJO del motor cuando hay capital imputado',
        masCapital < motor, `motor=${motor} conCaja=${masCapital}`);
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  R.seccion('5. pendienteDeCuota(pay) / pendCuota(p) — lo que AUN se debe');
  // ══════════════════════════════════════════════════════════════════════════
  {
    const neg = [], sumaMayor = [], saldadaConResiduo = [], pcFuera = [], pcIdentidad = [], intMayorCuota = [];
    let evaluados = 0, conParcial = 0, residuoTolerado = 0;

    pays.forEach(function (p) {
      evaluados++;
      const q = H.pendienteDeCuota(p);
      const cuota = Math.round(p.cuotaTotal || 0);
      const intTot = Math.round(p.interesPeriodo || 0);

      if (q.interes < 0 || q.capital < 0) neg.push({ id: p.id, q });
      if (q.interes + q.capital > cuota + TOL_IDENTIDAD) sumaMayor.push({ id: p.id, q, cuota });
      if (intTot > cuota) intMayorCuota.push({ id: p.id, intTot, cuota });

      // Una cuota saldada no debe seguir exigiendo nada. El unico residuo aceptable es el
      // legacy del Bug #43: `abonoCapital` persistido difiere de `cuotaTotal - interes` en
      // 1-3 pesos. Se tolera con TOL_REDONDEO y se CUENTA, no se esconde.
      if (p.estadoPago === 'Pagado') {
        const resto = q.interes + q.capital;
        if (resto > 0) {
          if (resto <= TOL_REDONDEO) { residuoTolerado++; saldadaConResiduo.push({ id: p.id, resto }); }
          else neg.push({ id: p.id, inv: 'saldada sigue debiendo', resto });
        }
      }

      // pendCuota: caja bruta, sin imputacion.
      const pc = H.pendCuota(p);
      const pp = Math.round(p.partialPaid || 0);
      if (pc < 0 || pc > cuota) pcFuera.push({ id: p.id, pc, cuota });
      if (Math.abs(pc - Math.max(0, cuota - pp)) > TOL_IDENTIDAD) pcIdentidad.push({ id: p.id, pc, cuota, pp });
      if (pp > 0) conParcial++;
    });

    console.log(`   filas evaluadas: ${evaluados} | con partialPaid > 0: ${conParcial} | saldadas con residuo legacy tolerado: ${residuoTolerado}`);
    if (saldadaConResiduo.length) {
      console.log(`   residuo Bug #43 (<= ${TOL_REDONDEO} pesos) en: ` +
        saldadaConResiduo.map(function (x) { return `${x.id}(${x.resto})`; }).join(', '));
    }

    R.check(`pendienteDeCuota nunca negativo (${evaluados} filas)`, neg.length === 0, muestra(neg));
    R.check('pendienteDeCuota nunca suma mas que cuotaTotal', sumaMayor.length === 0, muestra(sumaMayor));
    R.check('ninguna fila tiene interesPeriodo > cuotaTotal (premisa del reparto)',
      intMayorCuota.length === 0, muestra(intMayorCuota));
    R.check(`pendCuota dentro de [0, cuotaTotal] (${evaluados} filas)`, pcFuera.length === 0, muestra(pcFuera));
    R.check('pendCuota === max(0, cuotaTotal - partialPaid) — coherente con partialPaid',
      pcIdentidad.length === 0, muestra(pcIdentidad));
    R.check(`cobertura: >= 10 filas con partialPaid > 0 (real: ${conParcial})`, conParcial >= 10);

    // ── CASO DERIVADO: sobrepago ───────────────────────────────────────────────
    // Ninguna de las 157 filas tiene partialPaid > cuotaTotal, asi que el `Math.max(0, ...)`
    // de pendCuota nunca se ejerce y quitarlo sobrevive a la seccion entera. Un pendiente
    // negativo se propagaria a las facturas prospectivas como un cobro en negativo.
    const baseP = pays.find(function (p) { return Math.round(p.cuotaTotal || 0) > 10000; });
    R.check('existe una fila real con cuota > 10.000 para probar el clamp de pendCuota', !!baseP);
    if (baseP) {
      R.eq('pendCuota se capa en 0 ante un sobrepago',
        H.pendCuota(Object.assign({}, baseP, { partialPaid: baseP.cuotaTotal + 250000 })), 0);
      R.eq('pendCuota resta exactamente el parcial cuando NO hay sobrepago',
        H.pendCuota(Object.assign({}, baseP, { partialPaid: 1000 })), baseP.cuotaTotal - 1000);
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  R.seccion('6. flujoCajaDe(loan, pays) — reconstruccion del dinero real');
  // ══════════════════════════════════════════════════════════════════════════
  {
    const desorden = [], saldoSube = [], saldoFuera = [], ingresoMal = [], secuenciaMal = [], totalesMal = [];
    const coherenciaMal = [], saldoMal = [], origMal = [], inferidoMal = [];
    let loansConFlujo = 0, filas = 0, filasNDistintoCuotaN = 0, filasAbono = 0, filasMultiEvento = 0;
    let filasInferidas = 0;
    // Un cobro es RECONSTRUIDO cuando no hay ledger NI montoCOPRecibido: cobrosDe cae a
    // cuotaTotal, asi que la fecha es real pero el monto es una suposicion (caja previa a
    // v1.11.4). Es lo que el panel de Flujo de Caja marca con `*`.
    const esInferida = function (p) {
      let tl = false;
      try { const a = JSON.parse(p.recibos || '[]'); tl = Array.isArray(a) && a.length > 0; } catch (_) {}
      return !tl && !(p.montoCOPRecibido > 0);
    };
    // Firma de un evento, para comparar flujoCajaDe contra imputarCobros como multiconjunto.
    const firma = function (e) { return [e.cop, e.interes, e.capital, e.ajuste].join('|'); };

    loans.forEach(function (l) {
      const f = H.flujoCajaDe(l, pays);
      if (!f.eventos.length) return;
      loansConFlujo++; filas += f.eventos.length;

      const orig = origCOPDe(l);
      // El capital original que el flujo expone tiene que ser el CANONICO: es el punto de
      // partida del saldo que camina, y los asserts de rango lo usan como techo. Si el helper
      // lo calcula mal (p.ej. USD sin TRM), el saldo se capa en 0 y todo lo demas "cumple".
      if (f.origCOP !== orig) origMal.push({ id: l.id, nombre: l.nombre, obtenido: f.origCOP, canonico: orig });

      let prevFecha = '', prevSaldo = Infinity, accCap = 0;
      f.eventos.forEach(function (e, i) {
        if (e.fecha < prevFecha) desorden.push({ id: l.id, i, fecha: e.fecha, previa: prevFecha });
        prevFecha = e.fecha;
        if (e.saldo > prevSaldo) saldoSube.push({ id: l.id, i, saldo: e.saldo, previo: prevSaldo });
        prevSaldo = e.saldo;
        if (e.saldo < 0 || e.saldo > orig) saldoFuera.push({ id: l.id, i, saldo: e.saldo, orig });

        // IDENTIDAD DEL SALDO, evento a evento: el saldo baja con CADA peso de capital que
        // entra, no de golpe en el evento que salda la cuota (doctrina de la Fase 2). Los
        // asserts de "no sube" y "dentro de rango" NO lo capturan: un helper que solo
        // descuente en el ultimo evento de una cuota los cumple igual y deja el saldo alto.
        accCap += e.capital;
        const espSaldo = Math.max(0, orig - accCap);
        if (e.saldo !== espSaldo) saldoMal.push({ id: l.id, nombre: l.nombre, i, saldo: e.saldo, esperado: espSaldo });

        // `#` es la secuencia del EVENTO DE CAJA, no cuotaN (un abono guarda cuotaN=maxN+1).
        if (e.n !== i + 1) secuenciaMal.push({ id: l.id, i, n: e.n });
        if (e.n !== e.cuotaN) filasNDistintoCuotaN++;
        if (e.esAbono) filasAbono++;
        if (e.nEv > 1) filasMultiEvento++;
      });

      // La marca de fidelidad `*` no la verificaba nadie: invertirla presenta cifras
      // reconstruidas como registro exacto de caja (y al reves) sin romper ninguna otra
      // propiedad. Se contrasta contra la regla, calculada aparte desde las filas crudas.
      const infEsp = paysDe(l).reduce(function (s, p) {
        return s + (esInferida(p) ? H.cobrosDe(p).length : 0);
      }, 0);
      if (f.inferidos !== infEsp) inferidoMal.push({ id: l.id, nombre: l.nombre, obtenido: f.inferidos, esperado: infEsp });
      filasInferidas += infEsp;

      // El total de INGRESO reconcilia con la suma cruda de cobrosDe del prestamo.
      const sumCobros = paysDe(l).reduce(function (s, p) {
        return s + H.cobrosDe(p).reduce(function (a, e) { return a + e.cop; }, 0);
      }, 0);
      if (f.totales.ingreso !== sumCobros) ingresoMal.push({ id: l.id, nombre: l.nombre, ingreso: f.totales.ingreso, sumCobros });
      // Y la identidad de rubros se mantiene agregada.
      if (Math.abs(f.totales.interes + f.totales.capital + f.totales.ajuste - f.totales.ingreso) > TOL_IDENTIDAD) {
        totalesMal.push({ id: l.id, t: f.totales });
      }

      // COHERENCIA CON imputarCobros: el flujo no puede re-repartir nada por su cuenta.
      // Este es el assert que ataja el bug pre-Fase 2 (volcar la composicion COMPLETA de la
      // cuota en el evento que la salda, de modo que una fila de $50.000 declaraba $450.000
      // de rubros). Verificado con mutacion: sin esto, ese mutante sobrevive a toda la
      // seccion, porque duplicar el capital no desordena las fechas ni hace subir el saldo.
      const esperados = [];
      paysDe(l).forEach(function (p) {
        H.imputarCobros(p).eventos.forEach(function (e) { esperados.push(firma(e)); });
      });
      const obtenidos = f.eventos.map(firma);
      if (JSON.stringify(esperados.slice().sort()) !== JSON.stringify(obtenidos.slice().sort())) {
        coherenciaMal.push({ id: l.id, nombre: l.nombre, esperados: esperados.slice(0, 5), obtenidos: obtenidos.slice(0, 5) });
      }
    });

    console.log(`   prestamos con flujo: ${loansConFlujo} | filas de flujo: ${filas} | filas donde # != cuotaN: ${filasNDistintoCuotaN} | abonos: ${filasAbono}`);

    R.check(`filas ordenadas por fecha real de recaudo (${filas} filas)`, desorden.length === 0, muestra(desorden));
    R.check('el SALDO nunca sube evento a evento', saldoSube.length === 0, muestra(saldoSube));
    R.check('el SALDO se mantiene dentro de [0, capital original]', saldoFuera.length === 0, muestra(saldoFuera));
    R.check(`el total de INGRESO reconcilia con la suma de cobrosDe (${loansConFlujo} prestamos)`,
      ingresoMal.length === 0, muestra(ingresoMal));
    R.check('interes + capital + ajuste === ingreso a nivel de prestamo', totalesMal.length === 0, muestra(totalesMal));
    R.check(`cada fila reproduce EXACTO el reparto de imputarCobros (${filas} filas, sin re-repartir)`,
      coherenciaMal.length === 0, muestra(coherenciaMal, 3));
    R.check('toda fila trae un # de secuencia de caja correlativo (1..N)', secuenciaMal.length === 0, muestra(secuenciaMal));
    R.check(`el # es secuencia de CAJA y no cuotaN (difiere en ${filasNDistintoCuotaN} filas reales)`,
      filasNDistintoCuotaN > 0, 'si coincidieran siempre, la propiedad no estaria demostrada');
    R.check(`el SALDO de cada fila === max(0, capital original - capital imputado acumulado) (${filas} filas)`,
      saldoMal.length === 0, muestra(saldoMal, 4));
    R.check(`el capital original del flujo es el CANONICO (${loansConFlujo} prestamos)`,
      origMal.length === 0, muestra(origMal));
    R.check(`la marca de cobro RECONSTRUIDO coincide con la regla (${filasInferidas} de ${filas} filas)`,
      inferidoMal.length === 0, muestra(inferidoMal));
    R.check(`cobertura: hay filas inferidas Y filas reales (inferidas: ${filasInferidas}/${filas})`,
      filasInferidas > 0 && filasInferidas < filas,
      'con todas iguales, invertir la marca no seria observable');
    R.check(`cobertura: >= ${PISO.loansConFlujo} prestamos con flujo (real: ${loansConFlujo})`, loansConFlujo >= PISO.loansConFlujo);
    R.check(`cobertura: >= ${PISO.filasFlujo} filas de flujo (real: ${filas})`, filas >= PISO.filasFlujo);
    R.check(`cobertura: hay filas de cuotas con MAS DE UN evento de caja (real: ${filasMultiEvento})`,
      filasMultiEvento >= 2, 'sin ellas, "el saldo baja evento a evento" no se distingue de "baja al saldar"');

    // ── CASO DERIVADO: desempate por paidAt ────────────────────────────────────
    // Hay dias con varios cobros del mismo prestamo (Diego Marin 31-mar, Carla Ossa 18-jul),
    // pero su orden de insercion ya coincide con el de paidAt, asi que quitar el desempate
    // no se nota: `Array.sort` es estable. Se fuerza el conflicto invirtiendo las horas.
    const lDoble = loans.find(function (l) { return paysDe(l).filter(function (p) { return !esAbono(p); }).length >= 2; });
    R.check('existe un prestamo con >= 2 cuotas regulares para probar el desempate', !!lDoble);
    if (lDoble) {
      const dos = paysDe(lDoble).filter(function (p) { return !esAbono(p); }).slice(0, 2);
      const MISMO = '2026-06-01';
      // El PRIMERO del array se registro MAS TARDE -> el desempate por paidAt debe invertirlos.
      const a = Object.assign({}, dos[0], { estadoPago: 'Pagado', fechaRecaudo: MISMO, recibos: '[]',
                                            montoCOPRecibido: 111111, paidAt: '2026-06-01 15:00:00' });
      const b = Object.assign({}, dos[1], { estadoPago: 'Pagado', fechaRecaudo: MISMO, recibos: '[]',
                                            montoCOPRecibido: 222222, paidAt: '2026-06-01 09:00:00' });
      const ord = H.flujoCajaDe(lDoble, [a, b]).eventos.map(function (e) { return e.cop; });
      R.eq('dos cobros del mismo dia se ordenan por paidAt, no por orden de insercion',
        ord, [222222, 111111]);
    }

    // ── CASO DERIVADO: un parcial EN CURSO debe aparecer como fila de caja ──────
    // Es el Bug #39: la tarjeta "Transacciones del Mes" filtraba por estadoPago==='Pagado'
    // y el dinero de un parcial en vuelo no existia para la app. Produccion no tiene hoy
    // ningun parcial en curso, asi que sin este caso la propiedad no se ejerce.
    // El candidato debe tener CAPITAL en la cuota: en modalidad `Intereses` la cuota es
    // 100% interes (abonoCapital = 0), asi que un excedente no tiene capital donde
    // imputarse y cae —correctamente— en `ajuste`. Exigirle capital ahi seria un assert mal
    // planteado, no un bug del helper.
    const EXCEDENTE = 25000;
    const aptaFlujo = function (p) {
      return p.estadoPago !== 'Pagado' && !esAbono(p) &&
             Math.round(p.interesPeriodo) > 0 && capBaseDe(p) > EXCEDENTE;
    };
    const candF = loans.find(function (l) {
      return l.estado === 'Activo' && paysDe(l).some(aptaFlujo);
    });
    R.check('existe un activo real con capital en la cuota para derivar el parcial del flujo', !!candF);

    if (candF) {
      const obj = paysDe(candF).find(aptaFlujo);
      const MONTO = Math.round(obj.interesPeriodo) + EXCEDENTE;
      const mut = pays.map(function (p) {
        return p.id === obj.id
          ? Object.assign({}, p, { partialPaid: MONTO, recibos: JSON.stringify([{ fecha: '2026-07-15', cop: MONTO }]) })
          : p;
      });
      const antes = H.flujoCajaDe(candF, pays);
      const desp  = H.flujoCajaDe(candF, mut);
      const nueva = desp.eventos.find(function (e) { return e.cop === MONTO && e.parcialEnCurso; });
      console.log(`   derivado flujo: ${candF.nombre} | filas ${antes.eventos.length} -> ${desp.eventos.length} | ingreso ${antes.totales.ingreso} -> ${desp.totales.ingreso}`);

      R.eq('el parcial en curso agrega exactamente una fila de caja', desp.eventos.length, antes.eventos.length + 1);
      R.check('esa fila queda marcada como parcial en curso (no como cuota saldada)', !!nueva, 'no se encontro la fila del parcial');
      R.eq('el ingreso total sube exactamente el monto del parcial', desp.totales.ingreso - antes.totales.ingreso, MONTO);
      if (nueva) {
        R.eq('la fila del parcial imputa el interes del periodo primero', nueva.interes, Math.round(obj.interesPeriodo));
        R.eq('y el excedente va a capital', nueva.capital, EXCEDENTE);
      }
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  R.seccion('7. computeLiquidacion(loan, pays, opts) — valor de liquidacion');
  // ══════════════════════════════════════════════════════════════════════════
  const activos = loans.filter(function (l) { return l.estado === 'Activo'; });
  {
    const neg = [], formulaMal = [], proxMal = [], capMal = [], moraMal = [];
    let evaluados = 0, conMora = 0, conProxMes = 0, conMoraYPendiente = 0, conCuotaHoy = 0;

    activos.forEach(function (l) {
      const lp = paysDe(l);
      const a = H.computeLiquidacion(l, lp, {});
      const b = H.computeLiquidacion(l, lp, { incluyeProxMes: true });
      evaluados++;
      if (a.moraCount > 0) conMora++;

      // CONTRASTE CONTRA LA BD, no contra el propio helper. El assert de la formula usa
      // `a.intMora`, asi que es auto-consistente: si el helper metiera en la mora tambien las
      // cuotas Pendientes, el total subiria y la formula seguiria "cuadrando". Solo En Mora, y
      // solo cuotas regulares por la regla canonica `-ab-`.
      const moraDB = lp.filter(function (p) { return !esAbono(p) && p.estadoPago === 'En Mora'; });
      const intMoraDB = moraDB.reduce(function (s, p) { return s + p.interesPeriodo; }, 0);
      if (a.moraCount !== moraDB.length || Math.round(a.intMora) !== Math.round(intMoraDB)) {
        moraMal.push({ id: l.id, nombre: l.nombre, moraCount: a.moraCount, esperado: moraDB.length,
                       intMora: a.intMora, intMoraDB: intMoraDB });
      }
      // El desglose "N cuotas a $W/mes" que se le muestra al deudor en el modal de liquidacion
      // tampoco lo verificaba nadie. $W es exacto si todas las cuotas en mora valen igual, y
      // promedio MARCADO COMO TAL si varian (C+I multi-mora).
      const ints = moraDB.map(function (p) { return Math.round(p.interesPeriodo); });
      const unifEsp = ints.length > 0 && ints.every(function (v) { return v === ints[0]; });
      const vmEsp = ints.length === 0 ? 0 : (unifEsp ? ints[0] : Math.round(intMoraDB / ints.length));
      if (a.moraUniforme !== unifEsp || a.moraValorMes !== vmEsp) {
        moraMal.push({ id: l.id, nombre: l.nombre, inv: 'valor por mes',
                       uniforme: a.moraUniforme, unifEsp, valorMes: a.moraValorMes, vmEsp });
      }
      // Un prestamo con mora Y pendientes a la vez es lo que hace observable la confusion.
      if (moraDB.length > 0 && lp.some(function (p) {
        return !esAbono(p) && p.estadoPago !== 'Pagado' && p.estadoPago !== 'En Mora';
      })) conMoraYPendiente++;

      if (a.total < 0 || b.total < 0) neg.push({ id: l.id, nombre: l.nombre, a: a.total, b: b.total });

      // El total es exactamente la regla de negocio documentada, con los parciales
      // restados UNA sola vez.
      // `interesDevengado` es el termino que aporta el credito abierto: su interes no
      // vive en ninguna fila En Mora, asi que `intMora` sale 0 y sin este sumando la
      // liquidacion regalaria la renta entera del producto. En las otras 4 modalidades
      // vale 0, de modo que la propiedad de siempre queda intacta.
      // `moraConsolidada` es el termino de la Fase 4: la mora que "Cambiar fecha" metio
      // dentro de la cuota transitoria. No vive en ninguna fila En Mora --se borraron-- pero
      // se debe igual, asi que entra en el total sin depender del checkbox.
      // Y la cuota que vence HOY (2026-12-17): todavia 'Pendiente', su interes entra solo. Sacado de las
      // filas, no del helper.
      const deHoy = lp.filter(function (p) { return !esAbono(p) && p.estadoPago === 'Pendiente' && p.fechaPago <= '2026-07-31'; })
        .reduce(function (s, p) { return s + Math.round(p.interesPeriodo); }, 0);
      if (deHoy > 0) conCuotaHoy++;
      const esperado = Math.max(0, a.capitalPendiente + a.intMora + deHoy + a.moraConsolidada + a.interesDevengado - a.partialPend);
      if (a.total !== esperado) {
        formulaMal.push({ id: l.id, nombre: l.nombre, total: a.total, esperado,
                          cap: a.capitalPendiente, intMora: a.intMora,
                          devengado: a.interesDevengado, partialPend: a.partialPend });
      }
      // Capital pendiente = origCOP - capital de Pagadas (la mora NO resta capital).
      const capEsp = Math.max(0, origCOPDe(l) - lp.filter(function (p) { return p.estadoPago === 'Pagado'; })
                                                  .reduce(function (s, p) { return s + p.abonoCapital; }, 0));
      if (a.capitalPendiente !== capEsp) capMal.push({ id: l.id, cp: a.capitalPendiente, capEsp });

      // Con el checkbox del interes del proximo mes, el total sube EXACTAMENTE ese interes.
      if (a.aplicaInteres) {
        conProxMes++;
        if (b.total - a.total !== b.intProxMes || b.intExtra !== b.intProxMes) {
          proxMal.push({ id: l.id, nombre: l.nombre, delta: b.total - a.total, intProxMes: b.intProxMes });
        }
      } else if (b.total !== a.total) {
        proxMal.push({ id: l.id, nombre: l.nombre, inv: 'subio sin aplicar interes', delta: b.total - a.total });
      }
    });

    console.log(`   activos evaluados: ${evaluados} | con cuotas en mora: ${conMora} | con interes de proximo mes aplicable: ${conProxMes}`);

    R.check(`el total nunca es negativo (${evaluados} activos)`, neg.length === 0, muestra(neg));
    R.check('total === capitalPendiente + intMora + la cuota que vence hoy + moraConsolidada + interesDevengado - partialPend (parciales restados UNA vez)',
      formulaMal.length === 0, muestra(formulaMal));
    R.check('ANTI-VACIO: hay activos con una cuota que vence hoy (' + conCuotaHoy + ')', conCuotaHoy >= 2);
    R.check('capitalPendiente = origCOP - capital de Pagadas (la mora no resta capital)',
      capMal.length === 0, muestra(capMal));
    R.check(`con incluyeProxMes el total sube exactamente intProxMes (${conProxMes} prestamos)`,
      proxMal.length === 0, muestra(proxMal));
    R.check(`intMora/moraCount contrastados contra la BD: SOLO cuotas regulares En Mora (${conMora} con mora)`,
      moraMal.length === 0, muestra(moraMal));
    R.check(`cobertura: >= ${PISO.activos} activos evaluados (real: ${evaluados})`, evaluados >= PISO.activos);
    R.check('cobertura: hay al menos 1 activo con interes de proximo mes aplicable', conProxMes >= 1);
    R.check(`cobertura: hay activos con mora Y pendientes a la vez (real: ${conMoraYPendiente})`,
      conMoraYPendiente >= 1, 'sin ellos, confundir "En Mora" con "no Pagado" no seria observable');
  }

  // ══════════════════════════════════════════════════════════════════════════
  R.seccion('7b. computeLiquidacion — CASOS DERIVADOS (regla canonica -ab- y tasa 0)');
  // ══════════════════════════════════════════════════════════════════════════
  //
  // Los 4 abonos de la cartera tienen interesPeriodo = 0 y abonoCapital > 0, que es justo el
  // perfil donde la regla canonica (`-ab-`) y la heuristica fragil erradicada en v1.14.0
  // (`interesPeriodo===0 && abonoCapital>0`) COINCIDEN. Por eso reemplazar una por la otra
  // sobrevive a toda la seccion 7. Se construyen las dos filas donde divergen — ambas son
  // formas que la app YA produce: un abono de liquidacion (interes > 0, capital 0, desde
  // v1.19.0) y una cuota regular de modalidad 0% (`Prestamo`/`Pago Unico`, interes 0).
  {
    const base = activos.find(function (l) { return paysDe(l).some(function (p) { return !esAbono(p); }); });
    R.check('existe un activo real como base de los derivados de liquidacion', !!base);

    if (base) {
      const lp = paysDe(base);
      const reg = lp.find(function (p) { return !esAbono(p); });
      const a0 = H.computeLiquidacion(base, lp, {});
      console.log(`   base: ${base.nombre} (${base.modalidad}) | total ${a0.total} | intMora ${a0.intMora} | partialPend ${a0.partialPend}`);

      // (a) Una fila `-ab-` NUNCA es cuota regular, aunque traiga interes y figure En Mora.
      const abFalso = Object.assign({}, reg, {
        id: String(base.id) + '-ab-9999999999999', estadoPago: 'En Mora',
        interesPeriodo: 777777, abonoCapital: 0, partialPaid: 0,
      });
      const conAb = H.computeLiquidacion(base, lp.concat([abFalso]), {});
      R.eq('una fila -ab- En Mora con interes NO entra en intMora (regla canonica)', conAb.intMora, a0.intMora);
      R.eq('ni en moraCount', conAb.moraCount, a0.moraCount);
      R.eq('ni mueve el total de liquidacion', conAb.total, a0.total);

      // (b) Una cuota REGULAR de modalidad 0% SI es regular: su parcial resta del total.
      const PARC = 33000;
      const cuota0 = Object.assign({}, reg, {
        id: String(base.id) + '-9001', cuotaN: 9001, estadoPago: 'Pendiente',
        interesPeriodo: 0, abonoCapital: 500000, cuotaTotal: 500000, partialPaid: PARC,
      });
      const con0 = H.computeLiquidacion(base, lp.concat([cuota0]), {});
      R.eq('una cuota regular 0% (perfil Prestamo) con parcial SI cuenta en partialPend',
        con0.partialPend - a0.partialPend, PARC);
      R.eq('y el total baja exactamente ese parcial', a0.total - con0.total, PARC);

      // (c) Tasa 0: no hay interes de proximo mes que ofrecer. Ningun activo real tiene
      // tasaMensual 0 fuera de las modalidades de cuota unica, asi que aflojar el `> 0` a
      // `>= 0` no se nota sobre la cartera.
      const sinTasa = Object.assign({}, base, { modalidad: 'Intereses', tasaMensual: 0 });
      const t0 = H.computeLiquidacion(sinTasa, lp, { incluyeProxMes: true });
      R.check('con tasaMensual 0 NO aplica el interes del proximo mes',
        t0.aplicaInteres === false && t0.intProxMes === 0 && t0.intExtra === 0,
        JSON.stringify({ aplica: t0.aplicaInteres, intProxMes: t0.intProxMes, intExtra: t0.intExtra }));
      R.eq('y el total con el checkbox activo no se mueve',
        t0.total, H.computeLiquidacion(sinTasa, lp, {}).total);

      // (e) MORA CONSOLIDADA (3.2.0, Fase 4). Ningun prestamo del fixture la tiene viva --sus
      // dos transitorias migradas traen mora 0 y sus filas estan En Mora--, asi que el termino
      // `moraConsolidada` de la formula de arriba no lo ejercitaba ningun caso real: quitarlo
      // dejaba esta seccion en VERDE EN VACIO (verificado inyectando la regresion). Se
      // construye lo que deja `/cambiar-dia-pago`: una cuota Pendiente marcada como
      // transitoria, cargando la mora de las cuotas vencidas que el endpoint borro.
      const MORA_CONS = 191919;
      const trans = Object.assign({}, reg, {
        id: String(base.id) + '-9101', cuotaN: 9101, estadoPago: 'Pendiente', partialPaid: 0, fechaPago: '2026-08-31',
      });
      const conTrans = Object.assign({}, base, { modalidad: 'Intereses', periodoIrregularN: 9101,
        periodoIrregularDesde: base.fechaInicio, periodoIrregularMora: MORA_CONS });
      const lpT = lp.concat([trans]);
      const sinMora = H.computeLiquidacion(Object.assign({}, conTrans, { periodoIrregularMora: 0 }), lpT, {});
      const conMora = H.computeLiquidacion(conTrans, lpT, {});
      R.eq('la mora consolidada de una transitoria Pendiente sube el total exactamente ese valor',
        conMora.total - sinMora.total, MORA_CONS);
      R.eq('y se expone aparte de intMora', conMora.moraConsolidada, MORA_CONS);
      R.eq('fechada en la cuota que la lleva adentro', conMora.moraConsolidadaFecha, trans.fechaPago);
      R.eq('con la transitoria En Mora NO se suma (su interesPeriodo ya la lleva)',
        H.computeLiquidacion(conTrans, lp.concat([Object.assign({}, trans, { estadoPago: 'En Mora' })]), {}).moraConsolidada, 0);
      R.eq('ni con la transitoria ya pagada (la columna no se limpia: queda inerte)',
        H.computeLiquidacion(conTrans, lp.concat([Object.assign({}, trans, { estadoPago: 'Pagado' })]), {}).moraConsolidada, 0);

      // (d) Clamp de capitalPendiente. Sobre la cartera real el capital cobrado nunca supera
      // al prestado, asi que quitar el `Math.max(0, ...)` sobrevive: se fuerza encogiendo el
      // capital original de un prestamo que SI tiene capital pagado.
      const conCap = loans.find(function (l) {
        return paysDe(l).filter(function (p) { return p.estadoPago === 'Pagado'; })
                        .reduce(function (s, p) { return s + p.abonoCapital; }, 0) > 100000;
      });
      R.check('existe un prestamo con capital pagado para probar el clamp de capitalPendiente', !!conCap);
      if (conCap) {
        const enano = Object.assign({}, conCap, { moneda: 'COP', montoOrigen: 1000, trmAcordada: 1 });
        const e0 = H.computeLiquidacion(enano, paysDe(conCap), {});
        R.eq('capitalPendiente se capa en 0, nunca negativo', e0.capitalPendiente, 0);
        R.check('y el total tampoco se va a negativo', e0.total >= 0, `total=${e0.total}`);
      }
    }
  }

  // ── 7c. CASO DERIVADO: la resta del parcial tampoco tiene testigos ──────────
  R.seccion('7c. computeLiquidacion — CASO DERIVADO (parcial en curso)');
  //
  // Las 32 filas con partialPaid > 0 de la cartera estan TODAS en estado Pagado, y
  // computeLiquidacion solo suma `partialPaid` de cuotas NO pagadas -> `partialPend` es 0
  // en los 12 activos y la resta jamas se ejerce. Se deriva de un activo real una cuota
  // pendiente con parcial en curso.
  {
    const cand = activos.find(function (l) {
      return paysDe(l).some(function (p) { return p.estadoPago !== 'Pagado' && !esAbono(p); });
    });
    R.check('existe un activo real con cuota pendiente para derivar el caso', !!cand);

    if (cand) {
      const lp = paysDe(cand);
      const pend = lp.find(function (p) { return p.estadoPago !== 'Pagado' && !esAbono(p); });
      const PARCIAL = 100000;
      const lpParcial = lp.map(function (p) {
        return p.id === pend.id ? Object.assign({}, p, { partialPaid: PARCIAL }) : p;
      });

      const sin = H.computeLiquidacion(cand, lp, {});
      const con = H.computeLiquidacion(cand, lpParcial, {});
      console.log(`   base: ${cand.nombre} (${cand.modalidad}) cuota ${pend.id} | total sin parcial: ${sin.total} | con parcial de ${PARCIAL}: ${con.total}`);

      R.eq('el parcial en curso se refleja en partialPend', con.partialPend, PARCIAL);
      R.eq('el total baja EXACTAMENTE el parcial (restado una sola vez)', sin.total - con.total, PARCIAL);
      R.check('el capital pendiente NO se mueve por un parcial (no re-amortiza)',
        con.capitalPendiente === sin.capitalPendiente,
        `sin=${sin.capitalPendiente} con=${con.capitalPendiente}`);
      // Un parcial absurdamente grande no puede producir un valor de liquidacion negativo.
      const lpEnorme = lp.map(function (p) {
        return p.id === pend.id ? Object.assign({}, p, { partialPaid: sin.total + 5000000 }) : p;
      });
      R.check('un parcial mayor que la deuda deja el total en 0, nunca negativo',
        H.computeLiquidacion(cand, lpEnorme, {}).total === 0);
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  R.seccion('8. Interes Diario — invariantes de la fila de CORTE y espejo de predicados');
  // El corte es el TERCER tipo de fila de `payments` (id `${loanId}-ct-${n}`), y toda la
  // seguridad de la modalidad cuelga de que esas filas cumplan una forma exacta. Aqui se
  // verifican los invariantes que NO dependen de que la feature exista todavia: la forma
  // del dato y la equivalencia de las dos mitades del espejo de predicados.
  {
    // Oraculo INDEPENDIENTE: el test no reutiliza el predicado de produccion para decidir
    // que es un corte. Si lo hiciera, un bug en el predicado se ocultaria a si mismo.
    const esCorteTest = function (p) { return String(p.id).indexOf('-ct-') !== -1; };
    const diarios = loans.filter(function (l) { return l.modalidad === 'Interes Diario'; });
    const cortes  = pays.filter(esCorteTest);

    R.check(`la BD trae al menos ${PISO.loansDiarios} credito Interes Diario (real: ${diarios.length})`,
      diarios.length >= PISO.loansDiarios,
      diarios.length ? undefined : 'falta el credito sintetico: regeneralo con tests/fixture/credito-diario.js');
    R.check(`la BD trae al menos ${PISO.cortes} filas de corte (real: ${cortes.length})`,
      cortes.length >= PISO.cortes);

    if (cortes.length) {
      // I1 — nace 'Pagado' y NUNCA cambia. Es lo que apaga por construccion las 4 copias de
      // la auto-mora (que filtran estadoPago='Pendiente') y los DELETE de las 5 rutas que
      // regeneran. Si un corte apareciera como Pendiente, la auto-mora lo marcaria En Mora
      // y contaminaria el KPI de mora, computeLiquidacion y el Reporte de Activos.
      const noPagado = cortes.filter(function (p) { return p.estadoPago !== 'Pagado'; });
      R.check(`(I1) las ${cortes.length} filas de corte estan en 'Pagado'`,
        noPagado.length === 0, muestra(noPagado.map(function (p) { return { id: p.id, estadoPago: p.estadoPago }; })));

      // I2 — composicion exacta en pesos enteros, sin tolerancia.
      const desc = cortes.filter(function (p) {
        return Math.round(p.cuotaTotal) !== Math.round(p.interesPeriodo) + Math.round(p.abonoCapital);
      });
      R.check('(I2) cuotaTotal === interesPeriodo + abonoCapital, EXACTO',
        desc.length === 0, muestra(desc.map(function (p) {
          return { id: p.id, cuotaTotal: p.cuotaTotal, interes: p.interesPeriodo, capital: p.abonoCapital };
        })));
      const noEnteros = cortes.filter(function (p) {
        return !Number.isInteger(p.cuotaTotal) || !Number.isInteger(p.interesPeriodo) || !Number.isInteger(p.abonoCapital);
      });
      R.check('(I2b) los tres rubros son pesos ENTEROS', noEnteros.length === 0, muestra(noEnteros));

      // I6 — EL INVARIANTE MAS PELIGROSO DE LA MODALIDAD.
      // En un corte de solo-interes (abonoCapital = 0) hace falta ADEMAS que
      // cuotaTotal === interesPeriodo exacto. Si difieren aunque sea en un peso, el fallback
      // `if (capTotal <= 0 && reconc > 0) capTotal = reconc` de imputarCobros reclasifica
      // TODO el interes cobrado como CAPITAL: saldoConCaja se desploma y la deuda se paga
      // sola con intereses. Por eso no basta con I2 y se comprueba aparte.
      const soloInteres = cortes.filter(function (p) { return Math.round(p.abonoCapital) === 0; });
      const i6 = soloInteres.filter(function (p) {
        return Math.round(p.cuotaTotal) !== Math.round(p.interesPeriodo);
      });
      R.check(`(I6) en los ${soloInteres.length} cortes de solo-interes, cuotaTotal === interesPeriodo`,
        i6.length === 0, muestra(i6));
      R.check('cobertura: existe al menos un corte de SOLO INTERES (el borde de I6)',
        soloInteres.length >= 1);

      // Y la consecuencia observable de I6, medida con el helper REAL: el dinero de un
      // corte de solo-interes se imputa 100% a interes y 0 a capital.
      const malImputados = soloInteres.filter(function (p) {
        const t = H.imputarCobros(p).totales;
        return t.capital !== 0 || t.interes !== Math.round(p.interesPeriodo);
      });
      R.check('un corte de solo-interes imputa 100% a INTERES y 0 a CAPITAL (imputarCobros real)',
        malImputados.length === 0, muestra(malImputados.map(function (p) {
          return { id: p.id, totales: H.imputarCobros(p).totales };
        })));

      // I5 — ledger siempre escrito -> cobrosDe usa el ledger y nunca el fallback.
      const sinLedger = cortes.filter(function (p) { return !ledgerDe(p); });
      R.check('(I5) toda fila de corte trae ledger `recibos` no vacio', sinLedger.length === 0,
        muestra(sinLedger.map(function (p) { return { id: p.id, recibos: p.recibos }; })));

      // Los tres tipos de fila son MUTUAMENTE EXCLUYENTES: ningun id es a la vez abono y
      // corte, y ningun corte se cuela como cuota regular.
      const ambiguos = pays.filter(function (p) { return esAbono(p) && esCorteTest(p); });
      R.check('ningun id es a la vez abono y corte', ambiguos.length === 0, muestra(ambiguos));
    }

    // Cero cronograma: un credito de Interes Diario no tiene NI UNA fila de cuota regular.
    // Es la propiedad que sostiene el `return []` de buildSchedule; si aparece una, alguna
    // ruta de regeneracion le fabrico un cronograma frances (el `else` catch-all del motor).
    diarios.forEach(function (l) {
      const suyas = paysDe(l);
      const regulares = suyas.filter(function (p) { return !esAbono(p) && !esCorteTest(p); });
      R.check(`el credito diario ${l.id} no tiene cuotas de cronograma (${suyas.length} filas, todas cortes)`,
        regulares.length === 0, muestra(regulares.map(function (p) { return { id: p.id, cuotaN: p.cuotaN }; })));

      // saldoConCaja con el helper REAL: capital prestado menos el capital imputado.
      const esperado = origCOPDe(l) - suyas.reduce(function (s, p) { return s + Math.round(p.abonoCapital); }, 0);
      R.check(`saldoConCaja del credito diario == origCOP - capital de los cortes (${esperado})`,
        H.saldoConCaja(l, suyas) === esperado,
        `real=${H.saldoConCaja(l, suyas)} esperado=${esperado}`);
    });

    // ── Espejo de predicados: backend vs frontend ─────────────────────────────
    // `backend/core/ids.js` y `public/js/core/ids.js` son la MISMA regla de negocio escrita
    // dos veces (CommonJS vs modulo ES, sin bundler). Si divergen, el backend y la pantalla
    // clasifican distinto la misma fila: la clase de falla del Bug #45. En vez de comparar
    // texto, se comparan COMPORTAMIENTOS sobre todos los ids reales de la BD mas los bordes.
    const idsBack = require(path.join(REPO, 'backend', 'core', 'ids.js'));
    const casos = pays.map(function (p) { return p.id; })
      .concat(['x-ab-1', 'x-ct-1', 'x-1', '', null, undefined, 'ab-ct-mezcla', 'L-ct-99', 'L-ab-99']);
    const divergen = casos.filter(function (id) {
      const fila = { id: id };
      return idsBack.esAbono(fila)        !== H.esAbono(fila)
          || idsBack.esCorte(fila)        !== H.esCorte(fila)
          || idsBack.esCuotaRegular(fila) !== H.esCuotaRegular(fila);
    });
    R.check(`backend y frontend clasifican IGUAL los ${casos.length} ids probados (espejo de core/ids.js)`,
      divergen.length === 0, muestra(divergen));

    // Y la relacion entre los tres predicados no puede romperse.
    const incoherentes = casos.filter(function (id) {
      const f = { id: id };
      return H.esCuotaRegular(f) !== (!H.esAbono(f) && !H.esCorte(f));
    });
    R.check('esCuotaRegular === !esAbono && !esCorte, para todo id',
      incoherentes.length === 0, muestra(incoherentes));

    // ── ESPEJO DEL MOTOR DE DEVENGO: backend vs frontend ─────────────────────
    // `devengoDiario` esta escrito DOS VECES (CommonJS en backend/core/engine.js y
    // modulo ES en public/js/core/dominio.js) porque el proyecto no tiene bundler.
    // Si las dos mitades divergen, el servidor y la pantalla dirian cifras distintas
    // sobre lo que un cliente debe HOY — la clase de falla del Bug #45, pero sobre el
    // numero central del producto. No se comparan textos: se ejecutan las dos sobre el
    // mismo espacio de casos y se exige igualdad EXACTA de todo el desglose.
    const motorBack = require(path.join(REPO, 'backend', 'core', 'engine.js'));
    const casosDev = [];
    const inicios = ['2026-01-15', '2026-02-28', '2026-06-30', '2026-12-01'];
    const tasasD  = [0, 2.5, 3, 12];
    const montosD = [1, 350000, 1000000, 9999999];
    const hastasD = ['2026-03-01', '2026-07-15', '2027-01-31', '2028-02-29'];
    inicios.forEach(fi => tasasD.forEach(ta => montosD.forEach(mo => hastasD.forEach(ha => {
      [0, 1, 3].forEach(nc => {
        const loanD = { id: 'M', nombre: 'X', moneda: 'COP', montoOrigen: mo, trmAcordada: 1,
                        tasaMensual: ta, modalidad: 'Interes Diario', fechaInicio: fi, plazoMeses: 0 };
        const cortesD = [];
        for (let k = 1; k <= nc; k++) {
          cortesD.push({ id: 'M-ct-' + k, prestamoId: 'M', cuotaN: k,
            fechaPago: motorBack.sumarDias(fi, k * 17),
            interesPeriodo: Math.round(mo * 0.001 * k), abonoCapital: Math.round(mo / (nc + 2)),
            cuotaTotal: 0, estadoPago: 'Pagado' });
        }
        casosDev.push([loanD, cortesD, ha]);
      });
    }))));
    const divergenDev = casosDev.filter(function (c) {
      return JSON.stringify(motorBack.devengoDiario(c[0], c[1], c[2]))
          !== JSON.stringify(H.devengoDiario(c[0], c[1], c[2]));
    });
    R.check(`backend y frontend calculan el MISMO devengo en los ${casosDev.length} casos probados`,
      divergenDev.length === 0,
      divergenDev.length ? muestra(divergenDev.slice(0, 2).map(function (c) {
        return { caso: { inicio: c[0].fechaInicio, tasa: c[0].tasaMensual, monto: c[0].montoOrigen, cortes: c[1].length, hasta: c[2] },
                 back: motorBack.devengoDiario(c[0], c[1], c[2]),
                 front: H.devengoDiario(c[0], c[1], c[2]) };
      }), 2) : undefined);
    R.check('ANTI-VACIO: el espejo se probo sobre un espacio significativo', casosDev.length >= 100);
    // Congelar (post-4.1.6, Fase 2): el mismo espacio con congelamientos (abierto, cerrado, dos, de 0 dias).
    const variantesCong = [
      [{ desde: 25, hasta: null }], [{ desde: 10, hasta: 40 }], [{ desde: 5, hasta: 30 }, { desde: 60, hasta: null }], [{ desde: 20, hasta: 20 }]];
    const divergenCong = [];
    let probadosCong = 0;
    casosDev.forEach(function (c, i) {
      if (i % 3) return;
      variantesCong.forEach(function (v) {
        const arr = v.map(x => ({ desde: motorBack.sumarDias(c[0].fechaInicio, x.desde), hasta: x.hasta == null ? null : motorBack.sumarDias(c[0].fechaInicio, x.hasta),
          cuotaN: null, fecha: null, interes: 0, perdona: false }));
        const lc = Object.assign({}, c[0], { congelamientos: JSON.stringify(arr), congeladoDesde: arr[arr.length - 1].hasta ? null : arr[arr.length - 1].desde });
        probadosCong++;
        if (JSON.stringify(motorBack.devengoDiario(lc, c[1], c[2])) !== JSON.stringify(H.devengoDiario(lc, c[1], c[2]))) divergenCong.push([lc, c[1], c[2]]);
      });
    });
    R.check(`con congelamientos, backend y frontend calculan el MISMO devengo en los ${probadosCong} casos`,
      divergenCong.length === 0 && probadosCong >= 200,
      divergenCong.length ? muestra(divergenCong.slice(0, 1).map(c => ({ back: motorBack.devengoDiario(c[0], c[1], c[2]), front: H.devengoDiario(c[0], c[1], c[2]) })), 1) : probadosCong);

    // ── El progreso de un credito abierto NO puede darlo por saldado ─────────
    // Es el defecto medido en la app real: la barra marcaba 100% con capital vivo,
    // porque todo corte nace 'Pagado' y las formulas cuota-a-cuota daban cobrado ==
    // esperado. `progresoCapital` mide el CAPITAL devuelto, que es lo unico que
    // avanza hacia el cierre.
    diarios.forEach(function (l) {
      const suyas = paysDe(l);
      const pct = H.progresoCapital(l, suyas);
      const abonado = suyas.reduce(function (s, p) { return s + Math.round(p.abonoCapital || 0); }, 0);
      const orig = origCOPDe(l);
      R.eq(`progresoCapital del credito diario == capital devuelto / prestado (${abonado}/${orig})`,
        pct, Math.min(100, Math.round(abonado / orig * 100)));
      R.check('y NO marca 100% mientras quede capital vivo',
        !(abonado < orig && pct === 100), `abonado=${abonado} orig=${orig} pct=${pct}`);
      R.check('cobertura: el credito del fixture tiene capital vivo (si no, el aserto anterior es vacio)',
        abonado < orig, `abonado=${abonado} orig=${orig}`);
    });

    // ── computeLiquidacion no puede regalar el interes devengado ─────────────
    // Sin la rama de Interes Diario, `intMora` sale 0 (no hay cuotas En Mora) y la
    // liquidacion se quedaria en el capital pelado: se perderia la renta entera.
    diarios.forEach(function (l) {
      const suyas = paysDe(l);
      const hasta = '2026-08-30';   // fecha FIJA: el valor depende del dia
      const dev = H.estadoDiario(l, suyas, hasta);
      const liq = H.computeLiquidacion(l, suyas, { hasta: hasta });
      R.check('la liquidacion marca el credito como diario', liq.esDiario === true);
      R.eq('capital pendiente == capital vivo del motor', liq.capitalPendiente, dev.capitalVivo);
      R.eq('el interes devengado entra en la liquidacion', liq.interesDevengado, dev.interesPendiente);
      R.eq('TOTAL == capital vivo + interes devengado', liq.total, dev.capitalVivo + dev.interesPendiente);
      R.check('cobertura: hay interes devengado que perder (si no, el aserto es vacio)',
        dev.interesPendiente > 0, `devengado=${dev.interesPendiente}`);
    });
  }

  // ══════════════════════════════════════════════════════════════════════════
  // 9. gananciaDe — la GANANCIA REAL (regla del PO, 2026-09-13)
  // Una fila gana  max(0, interes cobrado + efecto cambiario). La perdida se descuenta del
  // interes de ESA fila; si se lo come, la fila aporta cero y no resta al mes. Desde post-4.1.7
  // (decision del PO) una subida de TRM SI suma. En COP no hay efecto.
  // ══════════════════════════════════════════════════════════════════════════
  R.seccion('9. gananciaDe(pay, esUSD) — ganancia real: interes menos perdida cambiaria, piso 0');
  {
    const esUSDDe = function (p) { const l = byLoan[String(p.prestamoId)]; return !!(l && l.moneda === 'USD'); };
    const viol = { negativa: [], suma: [], cop: [], usd: [], generaliza: [] };
    let nPerdidaUSD = 0, nParcialVivo = 0, nAbonoPerdida = 0, nPiso = 0, nComparadas = 0;
    pays.forEach(function (p) {
      const usd = esUSDDe(p);
      const g = H.gananciaDe(p, usd);
      const imp = H.imputarCobros(p);
      const perdida = usd ? imp.eventos.reduce(function (a, e) { return a + (e.ajuste < 0 ? e.ajuste : 0); }, 0) : 0;
      const aFavor = usd ? imp.eventos.reduce(function (a, e) { return a + (e.ajuste > 0 ? e.ajuste : 0); }, 0) : 0;
      const sumaEv = g.eventos.reduce(function (a, e) { return a + e.ganancia; }, 0);
      if (g.total < 0) viol.negativa.push({ id: p.id, total: g.total });
      if (sumaEv !== g.total) viol.suma.push({ id: p.id, total: g.total, sumaEventos: sumaEv });
      if (!usd && g.total !== imp.totales.interes) viol.cop.push({ id: p.id, total: g.total, interes: imp.totales.interes });
      if (usd && g.total !== Math.max(0, imp.totales.interes + perdida + aFavor))
        viol.usd.push({ id: p.id, total: g.total, interes: imp.totales.interes, perdida: perdida, aFavor: aFavor });
      if (perdida < 0) nPerdidaUSD++;
      if (usd && imp.totales.interes + perdida < 0) nPiso++;
      if (esAbono(p) && perdida < 0) nAbonoPerdida++;
      if (p.estadoPago !== 'Pagado' && imp.eventos.length) nParcialVivo++;
      // GENERALIZACION: en una cuota regular Pagada, fuera del piso, vale lo mismo que la
      // formula que reemplaza (`montoCOPRecibido - capital` en USD, `interesPeriodo` en COP).
      // Desde post-4.1.7 la subida de TRM suma, como en la formula vieja. Unica diferencia: el
      // residuo legacy del Bug #43 (interes + capital a 1-3 pesos de la cuota), que `imputarCobros`
      // deja en `ajuste` porque ancla el capital a `abonoCapital`. Se suma aparte, a la vista.
      if (p.estadoPago === 'Pagado' && !esAbono(p) && !(usd && imp.totales.interes + perdida + aFavor < 0)) {
        nComparadas++;
        const residuo = usd ? (p.cuotaTotal - p.interesPeriodo - p.abonoCapital) : 0;
        const viejo = ((usd && p.montoCOPRecibido > 0) ? (p.montoCOPRecibido - (p.cuotaTotal - p.interesPeriodo)) : p.interesPeriodo) + residuo;
        if (Math.abs(Math.round(viejo) - g.total) > TOL_IDENTIDAD)
          viol.generaliza.push({ id: p.id, usd: usd, viejo: Math.round(viejo), nuevo: g.total });
      }
    });
    R.check('ninguna fila aporta ganancia NEGATIVA (la perdida no resta mas que el interes de su fila)',
      viol.negativa.length === 0, muestra(viol.negativa));
    R.check('los eventos de cada fila suman EXACTAMENTE su ganancia (tarjeta == suma del grafico)',
      viol.suma.length === 0, muestra(viol.suma));
    R.check('en COP la ganancia es el interes imputado, sin efecto cambiario',
      viol.cop.length === 0, muestra(viol.cop));
    R.check('en USD la ganancia es max(0, interes + efecto cambiario, a favor o en contra), fila a fila',
      viol.usd.length === 0, muestra(viol.usd));
    R.check(`generaliza la formula anterior: identica en las ${nComparadas} cuotas Pagadas fuera del piso`,
      viol.generaliza.length === 0, muestra(viol.generaliza));
    R.check('cobertura: el fixture tiene filas USD con perdida cambiaria', nPerdidaUSD > 0, `n=${nPerdidaUSD}`);
    // El fixture es ANTERIOR a las operaciones que destaparon el defecto: no trae abonos USD con
    // perdida ni parciales en vuelo (medido al escribir esta seccion: cero de cada uno).
    // Exigirlos aqui daria rojo sin motivo, y no exigirlos dejaria esas dos ramas probadas en
    // vacio. Por eso sus testigos van CONSTRUIDOS abajo, con las cifras exactas de produccion.

    // ── Casos CONSTRUIDOS: el piso y el reconocimiento por evento no tienen testigo seguro ──
    const fila = function (o) {
      return Object.assign({ id: 'syn-1', prestamoId: 'syn', estadoPago: 'Pagado', interesPeriodo: 100000,
        abonoCapital: 400000, cuotaTotal: 500000, partialPaid: 0, montoCOPRecibido: 0,
        fechaRecaudo: '2026-09-01', recibos: '[]' }, o);
    };
    // (a) la perdida es menor que el interes: la ganancia es el interes neto de la perdida.
    const ga = H.gananciaDe(fila({ recibos: '[{"fecha":"2026-09-01","cop":470000}]' }), true);
    R.eq('construido: perdida menor que el interes -> interes - perdida', ga.total, 70000);
    // (b) la perdida se come el interes: la fila aporta CERO, no -20.000.
    const gb = H.gananciaDe(fila({ recibos: '[{"fecha":"2026-09-01","cop":380000}]' }), true);
    R.eq('construido: perdida mayor que el interes -> la fila aporta cero (no resta)', gb.total, 0);
    // (c) la misma caja en un credito COP no tiene efecto cambiario: gana el interes entero.
    const gc = H.gananciaDe(fila({ recibos: '[{"fecha":"2026-09-01","cop":500000}]' }), false);
    R.eq('construido: en COP la ganancia es el interes, sin tocar', gc.total, 100000);
    // (d) cuota pagada en dos meses: el primer pago reconoce el interes que cubrio; el pago
    // final trae la perdida de toda la cuota (imputarCobros la ancla al ultimo evento) y
    // devuelve lo reconocido, pero la FILA nunca baja de cero.
    const gd = H.gananciaDe(fila({ recibos: '[{"fecha":"2026-09-01","cop":90000},{"fecha":"2026-10-01","cop":300000}]' }), true);
    R.eq('construido: 1er evento reconoce el interes que cubrio', gd.eventos[0].ganancia, 90000);
    R.eq('construido: el evento final devuelve lo reconocido cuando la perdida lo supera', gd.eventos[1].ganancia, -90000);
    R.eq('construido: y la fila queda en cero, nunca negativa', gd.total, 0);
    // (e) una LIQUIDACION con el mes en curso guarda ese interes en la fila `-ab-`. Antes
    // Ganancias excluia los abonos enteros y ese interes no aparecia nunca.
    const ge = H.gananciaDe(fila({ id: 'syn-ab-1', interesPeriodo: 50000, abonoCapital: 1000000,
      cuotaTotal: 1050000, montoCOPRecibido: 1050000, fechaRecaudo: '2026-09-07' }), false);
    R.eq('construido: el interes del mes cobrado en una liquidacion (fila -ab-) SI cuenta', ge.total, 50000);
    // (f) post-4.1.7 (decision del PO): una subida de TRM SUMA. $560.000 por una cuota de $500.000 con
    // $100.000 de interes: gana el interes y los $60.000 que la TRM dejo a favor. Hasta aqui daba 100.000.
    const gf = H.gananciaDe(fila({ recibos: '[{"fecha":"2026-09-01","cop":560000}]' }), true);
    R.eq('construido: lo que la TRM deja a favor suma a la ganancia (100.000 + 60.000)', gf.total, 160000);
    R.check('construido: y se informa aparte (aFavor 60.000, perdida 0)', gf.aFavor === 60000 && gf.perdida === 0, gf);
    const gfc = H.gananciaDe(fila({ recibos: '[{"fecha":"2026-09-01","cop":560000}]' }), false);
    R.eq('construido: en COP la misma caja sigue ganando solo el interes (no hay TRM)', gfc.total, 100000);
    // La nota bajo los pesos (GananciaBimonetaria) dice lo que la TRM dejo a favor; con perdidas en otras
    // cuotas, el neto. Sin ella, la ganancia en pesos quedaba por encima del interes sin explicacion.
    const lUSD = { id: 'syn', moneda: 'USD', modalidad: 'Capital + Intereses', trmAcordada: 4000 };
    const fUSD = function (id, cop) { return fila({ id: id, prestamoId: 'syn', recibos: '[{"fecha":"2026-09-01","cop":' + cop + '}]' }); };
    const gpFav = H.gananciaDePrestamo(lUSD, [fUSD('syn-1', 560000)]);
    const gpMix = H.gananciaDePrestamo(lUSD, [fUSD('syn-1', 560000), fUSD('syn-2', 470000)]);
    const gpPer = H.gananciaDePrestamo(lUSD, [fUSD('syn-2', 470000)]);
    R.check('construido: gananciaDePrestamo suma lo que la TRM dejo a favor (160.000) y lo informa (aFavor 60.000)',
      gpFav.cop === 160000 && gpFav.interes === 100000 && gpFav.aFavor === 60000 && gpFav.perdida === 0, gpFav);
    R.check('construido: la nota dice «Incluye + $60.000 a favor por la TRM»',
      /^Incluye \+ \$\s?60\.000 a favor por la TRM$/.test(H.notaCOPGanancia(gpFav, false, 0) || ''), H.notaCOPGanancia(gpFav, false, 0));
    R.check('construido: con una cuota a favor y otra en contra, la nota dice el NETO (60.000 - 30.000)',
      gpMix.cop === 230000 && /^Incluye \+ \$\s?30\.000 neto a favor por la TRM$/.test(H.notaCOPGanancia(gpMix, false, 0) || ''),
      { cop: gpMix.cop, nota: H.notaCOPGanancia(gpMix, false, 0) });
    R.check('construido: solo con perdida, la nota de siempre («Neta de la pérdida por TRM»)',
      gpPer.cop === 70000 && H.notaCOPGanancia(gpPer, false, 0) === 'Neta de la pérdida por TRM', { cop: gpPer.cop, nota: H.notaCOPGanancia(gpPer, false, 0) });
    // (g) el ABONO USD que destapo el defecto (cifras reales, 2026-09-04): $1.106.710 de caja por
    // $1.324.645 de capital. Sin interes, su perdida de $217.935 aporta cero: no hay interes que
    // descontar y la regla no deja que reste al mes.
    const gg = H.gananciaDe(fila({ id: 'syn-ab-2', interesPeriodo: 0, abonoCapital: 1324645, cuotaTotal: 1324645,
      montoCOPRecibido: 1106710, fechaRecaudo: '2026-09-04' }), true);
    R.eq('construido (produccion): abono USD con perdida cambiaria -> cero, no resta', gg.total, 0);
    // (h) el PARCIAL EN VUELO del interes adelantado (cifras reales): $123.446 de caja, obligacion
    // $147.755, cuota regenerada con interes $42.681. Antes era invisible hasta cerrar la cuota;
    // ahora reconoce el interes que cubrio menos la perdida de ese pago: 42.681 - 24.309.
    const gh = H.gananciaDe(fila({ estadoPago: 'Pendiente', interesPeriodo: 42681, abonoCapital: 538157, cuotaTotal: 580838,
      partialPaid: 147755, montoCOPRecibido: 123446, fechaRecaudo: null,
      recibos: '[{"fecha":"2026-09-04","cop":123446}]' }), true);
    R.eq('construido (produccion): parcial en vuelo reconoce interes neto de su perdida', gh.total, 18372);

    // ── gananciaDePrestamo: la version por prestamo (Rendimiento, perfil del deudor, Cartera) ──
    // La tarjeta del Inicio suma `gananciaDe` fila a fila; Rendimiento suma esta funcion prestamo a
    // prestamo. Si las dos sumas no coinciden al peso, las dos pantallas se contradicen.
    const vPrest = [];
    let sumaPrest = 0, sumaFilas = 0, nConPiso = 0, nUSD = 0, nRestituidos = 0;
    pays.forEach(function (p) { sumaFilas += H.gananciaDe(p, esUSDDe(p)).total; });
    loans.forEach(function (l) {
      const gp = H.gananciaDePrestamo(l, pays);
      const suyas = paysDe(l);
      const esperado = suyas.reduce(function (a, p) { return a + H.gananciaDe(p, l.moneda === 'USD').total; }, 0);
      const bruta = suyas.reduce(function (a, p) { const g = H.gananciaDe(p, l.moneda === 'USD'); return a + g.interes + g.perdida + g.aFavor; }, 0);
      sumaPrest += gp.cop;
      if (gp.cop !== Math.round(esperado)) vPrest.push({ id: l.id, cop: gp.cop, filas: Math.round(esperado) });
      if (gp.cop < 0) vPrest.push({ id: l.id, negativa: gp.cop });
      if (l.moneda === 'USD') {
        nUSD++;
        // DOLARES NATIVOS (regla bimonetaria del PO): cuota saldada con USD registrado -> USD recibido
        // menos capital en USD (formula de v1.12.8); el resto -> interes imputado a la TRM pactada.
        const trm = l.trmAcordada;
        const usd = Math.round(suyas.reduce(function (a, p) {
          if (p.estadoPago === 'Pagado' && !esAbono(p) && (p.montoUSDRecibido || 0) > 0)
            return a + (p.montoUSDRecibido - (p.cuotaTotal - p.interesPeriodo) / trm);
          return a + H.imputarCobros(p).totales.interes / trm;
        }, 0) * 100) / 100;
        if (gp.usd !== usd) vPrest.push({ id: l.id, usd: gp.usd, esperadoUSD: usd });
        // RESTITUCION del Bug #25a: sin parciales en vuelo ni interes en abonos, los dolares son
        // EXACTAMENTE los que mostraba Rendimiento en v1.12.8 (solo cuotas Pagadas).
        const sinExtras = suyas.every(function (p) {
          return (p.estadoPago === 'Pagado' && !esAbono(p)) || H.imputarCobros(p).totales.interes === 0; });
        if (sinExtras) {
          nRestituidos++;
          const v1128 = Math.round(suyas.filter(function (p) { return p.estadoPago === 'Pagado' && !esAbono(p); })
            .reduce(function (a, p) { const cap = (p.cuotaTotal - p.interesPeriodo) / trm;
              return a + ((p.montoUSDRecibido > 0) ? (p.montoUSDRecibido - cap) : (p.interesPeriodo / trm)); }, 0) * 100) / 100;
          if (gp.usd !== v1128) vPrest.push({ id: l.id, usd: gp.usd, v1_12_8: v1128 });
        }
      } else if (gp.usd !== 0) vPrest.push({ id: l.id, usdEnCOP: gp.usd });
      if (gp.pisoAplicado !== (gp.cop !== Math.round(bruta))) vPrest.push({ id: l.id, piso: gp.pisoAplicado, cop: gp.cop, bruta: Math.round(bruta) });
      if (gp.pisoAplicado) nConPiso++;
    });
    R.check('gananciaDePrestamo: pesos = suma de sus filas (nunca negativa); dolares NATIVOS, sin TRM; identicos a v1.12.8 donde aplica',
      vPrest.length === 0, muestra(vPrest));
    R.check('cobertura: hay prestamos USD donde comprobar la restitucion exacta de v1.12.8', nRestituidos > 0, `n=${nRestituidos}`);
    R.eq('la suma de las ganancias por prestamo (Rendimiento) es EXACTAMENTE la tarjeta del Inicio',
      Math.round(sumaPrest), Math.round(sumaFilas));
    R.check('cobertura: hay prestamos USD sobre los que comprobar la conversion', nUSD > 0, `n=${nUSD}`);
    // `pisoAplicado` es lo que enciende la nota "la perdida solo descuenta hasta los intereses"
    // en perfil y Cartera. El fixture no tiene ningun prestamo donde actue, asi que se construye.
    const prestPiso = { id: 'syn', moneda: 'USD', trmAcordada: 3681, modalidad: 'Capital + Intereses' };
    const gPiso = H.gananciaDePrestamo(prestPiso, [
      fila({ id: 'syn-1', recibos: '[{"fecha":"2026-09-01","cop":470000}]' }),        // gana 70.000
      fila({ id: 'syn-ab-9', interesPeriodo: 0, abonoCapital: 1324645, cuotaTotal: 1324645,
             montoCOPRecibido: 1106710, fechaRecaudo: '2026-09-04' }) ]);             // pierde 217.935 -> 0
    R.eq('construido: el piso de un abono no le quita la ganancia a la otra cuota del prestamo', gPiso.cop, 70000);
    R.check('construido: y el prestamo marca pisoAplicado (enciende la nota en pantalla)',
      gPiso.pisoAplicado === true && gPiso.bruta === 70000 - 217935, JSON.stringify(gPiso));
    // Los dolares NO heredan el piso de los pesos: la cuota sin USD registrado aporta su interes a la
    // TRM pactada y el abono con perdida aporta cero dolares de ganancia (no hay interes en el).
    R.eq('construido: los dolares no heredan la perdida ni el piso de los pesos', gPiso.usd, Math.round(100000 / 3681 * 100) / 100);

    // EL CASO QUE DEFINIO LA REGLA (cifras reales): Pago Unico USD 300, ganancia pactada USD 50, TRM
    // pactada 3.598. El cliente entrego USD 350 completos, pero la TRM bajo y en pesos entraron
    // $1.192.347. En dolares se gano lo pactado; en pesos, la perdida por TRM se come parte.
    const prestPU = { id: 'pu', moneda: 'USD', trmAcordada: 3598, modalidad: 'Pago Unico' };
    const gPU = H.gananciaDePrestamo(prestPU, [ fila({ id: 'pu-1', prestamoId: 'pu', interesPeriodo: 179900,
      abonoCapital: 1079400, cuotaTotal: 1259300, montoUSDRecibido: 350, montoCOPRecibido: 1192347, fechaRecaudo: '2026-06-01' }) ]);
    R.eq('construido (regla bimonetaria): recibido en USD = los USD 50 pactados, intactos', gPU.usd, 50);
    R.eq('construido (regla bimonetaria): consolidado en COP = interes menos la perdida por TRM', gPU.cop, 179900 - 66953);
    // Y el parcial en vuelo del interes adelantado: los dolares que cubrieron interes (sobre el capital
    // reducido, 42.681 / 3.681), no los USD 40,14 enteros: el resto de ese pago fue capital.
    const prestK = { id: 'k', moneda: 'USD', trmAcordada: 3681, modalidad: 'Capital + Intereses' };
    const gK = H.gananciaDePrestamo(prestK, [ fila({ id: 'k-4', prestamoId: 'k', estadoPago: 'Pendiente', interesPeriodo: 42681,
      abonoCapital: 538157, cuotaTotal: 580838, partialPaid: 147755, montoCOPRecibido: 123446, montoUSDRecibido: 40.14,
      fechaRecaudo: null, recibos: '[{"fecha":"2026-09-04","cop":123446}]' }) ]);
    R.eq('construido (produccion): parcial en vuelo -> USD del interes que cubrio', gK.usd, Math.round(42681 / 3681 * 100) / 100);
    R.eq('construido (produccion): y en COP ese interes neto de la perdida de ese pago', gK.cop, 18372);
  }

  // ══════════════════════════════════════════════════════════════════════════
  R.seccion('10. Dolares por pago (post-4.1.4): cada pago con sus dolares, su TRM y su efecto TRM');
  // ══════════════════════════════════════════════════════════════════════════
  // El registro de pagos de un prestamo en dolares lleva, desde post-4.1.4, `usd` y `obl` (la deuda que
  // ese pago extinguio) en cada evento. Propiedad: agregarselos a las filas que el fixture ya tiene NO
  // mueve los totales de ninguna (interes, capital, efecto TRM, ganancia) ni el saldo de ningun prestamo.
  {
    const usdLoans = loans.filter(function (l) { return l.moneda === 'USD' && l.trmAcordada > 0; });
    const conDolares = [], totalesMal = [], identidadMal = [], gananciaMal = [];
    pays.forEach(function (p) {
      const l = byLoan[String(p.prestamoId)];
      if (!l || l.moneda !== 'USD') return;
      const evs = H.cobrosDe(p);
      if (evs.length !== 1 || !(p.montoUSDRecibido > 0)) return;
      conDolares.push(p.id);
      // Lo que escribiria el servidor hoy para ese pago: sus dolares y la deuda que extinguio.
      const obl = p.estadoPago === 'Pagado' ? Math.round(p.cuotaTotal) : Math.round(p.partialPaid || 0);
      const nueva = Object.assign({}, p, { recibos: JSON.stringify([{ fecha: evs[0].fecha, cop: evs[0].cop, usd: p.montoUSDRecibido, obl: obl }]) });
      const a0 = H.imputarCobros(p), a1 = H.imputarCobros(nueva);
      if (['interes', 'capital', 'ajuste', 'cobrado'].some(function (k) { return a0.totales[k] !== a1.totales[k]; })) totalesMal.push({ id: p.id, antes: a0.totales, despues: a1.totales });
      a1.eventos.forEach(function (e) { if (e.interes + e.capital + e.ajuste !== e.cop) identidadMal.push({ id: p.id, e: e }); });
      if (H.gananciaDe(p, true).total !== H.gananciaDe(nueva, true).total) gananciaMal.push(p.id);
    });
    R.check('10.1 ANTI-VACIO: el fixture tiene filas en dolares con sus dolares registrados', conDolares.length >= 4, conDolares.length);
    R.eq('10.1 guardar dolares y deuda por pago no mueve los totales de ninguna fila', totalesMal.length, 0, muestra(totalesMal));
    R.eq('10.1 y cada pago sigue cumpliendo interes + capital + efecto TRM = pesos', identidadMal.length, 0, muestra(identidadMal));
    R.eq('10.1 ni la ganancia de ninguna fila', gananciaMal.length, 0, muestra(gananciaMal));

    // 10.2 Totales en dolares: la suma de los dolares REGISTRADOS y cuantas filas con dinero no los tienen.
    const totMal = [];
    usdLoans.forEach(function (l) {
      const lp = paysDe(l), D = H.dolaresRecibidos(l, lp);
      let usd = 0, sin = 0;
      lp.forEach(function (p) { if (!H.cobrosDe(p).length) return; if (p.montoUSDRecibido > 0) usd += p.montoUSDRecibido; else sin++; });
      if (D.usd !== Math.round(usd * 100) / 100 || D.sinUSD !== sin) totMal.push({ id: l.id, D: D, usd: usd, sin: sin });
      const fj = H.flujoCajaDe(l, lp);
      if (fj.dolares.usd !== D.usd || fj.dolares.sinUSD !== D.sinUSD) totMal.push({ id: l.id, flujo: fj.dolares, D: D });
    });
    R.eq('10.2 "Total recibido" en dolares = dolares registrados, y el pie del flujo dice lo mismo', totMal.length, 0, muestra(totMal));
    const lG = usdLoans.filter(function (l) { return Math.round(l.montoOrigen) === 4800; })[0];
    const DG = lG ? H.dolaresRecibidos(lG, paysDe(lG)) : null;
    R.check('10.2 el prestamo de USD 4.800 del fixture: USD 920,00 registrados y 2 pagos sin dolares',
      !!DG && DG.usd === 920 && DG.sinUSD === 2 && DG.copConUSD === 1571196 + 1463096, DG);
    const fjG = lG ? H.flujoCajaDe(lG, paysDe(lG)) : null;
    const porCuota = {};
    if (fjG) fjG.eventos.forEach(function (e) { porCuota[e.cuotaN] = e; });
    R.check('10.2 su flujo: cuotas 1 y 2 sin dolares; 3 y 4 con USD 460 y la TRM del dia (pesos / dolares)',
      !!fjG && porCuota[1].usd === null && porCuota[2].usd === null && porCuota[3].usd === 460 && porCuota[4].usd === 460 &&
      Math.abs(porCuota[3].trmDia - 1571196 / 460) < 1e-9 && Math.abs(porCuota[4].trmDia - 1463096 / 460) < 1e-9,
      fjG && [1, 2, 3, 4].map(function (n) { return porCuota[n] && [porCuota[n].usd, porCuota[n].trmDia]; }));
    const lCOP = loans.filter(function (l) { return l.moneda !== 'USD' && H.flujoCajaDe(l, paysDe(l)).eventos.length > 0; })[0];
    R.check('10.2 en un prestamo en pesos no hay dolares en el flujo', !!lCOP && H.flujoCajaDe(lCOP, paysDe(lCOP)).eventos.every(function (e) { return e.usd === null && e.trmDia === null; }) &&
      H.dolaresRecibidos(lCOP, paysDe(lCOP)).usd === 0);

    // 10.3 Casos construidos: una cuota de la copia pagada en dos partes.
    const base = { id: 'dp-5', prestamoId: 'dp', cuotaN: 5, fechaPago: '2026-08-15', interesPeriodo: 1334953, abonoCapital: 355532,
      cuotaTotal: 1690485, estadoPago: 'Pagado', fechaRecaudo: '2026-07-28', montoCOPRecibido: 1531000, montoUSDRecibido: 460, partialPaid: 1690485 };
    const conObl = Object.assign({}, base, { recibos: JSON.stringify([{ fecha: '2026-07-20', cop: 660000, usd: 200, obl: 735000 }, { fecha: '2026-07-28', cop: 871000, usd: 260, obl: 955485 }]) });
    const viejo = Object.assign({}, base, { recibos: JSON.stringify([{ fecha: '2026-07-20', cop: 660000 }, { fecha: '2026-07-28', cop: 871000 }]) });
    const ev = H.imputarCobros(conObl).eventos.map(function (e) { return [e.interes, e.capital, e.ajuste]; });
    R.eq('10.3 dos pagos (USD 200 a 3.300 y USD 260 a 3.350): cada uno con su efecto TRM', JSON.stringify(ev), JSON.stringify([[735000, 0, -75000], [599953, 355532, -84485]]));
    R.eq('10.3 con el registro viejo (sin dolares por pago) todo el efecto cae en el ultimo', JSON.stringify(H.imputarCobros(viejo).eventos.map(function (e) { return [e.interes, e.capital, e.ajuste]; })),
      JSON.stringify([[660000, 0, 0], [674953, 355532, -159485]]));
    const dpV = H.dolaresPorPago(viejo);
    R.check('10.3 registro viejo: los USD 460 van en el ultimo pago con la TRM promedio; el primero, "en el ultimo pago"',
      dpV[0].usd === null && dpV[0].enOtroPago && dpV[1].usd === 460 && dpV[1].nPagos === 2 && Math.abs(dpV[1].trm - 1531000 / 460) < 1e-9, dpV);
    const vivo = Object.assign({}, base, { estadoPago: 'Pendiente', fechaRecaudo: null, partialPaid: 735000, montoCOPRecibido: 660000, montoUSDRecibido: 200,
      recibos: JSON.stringify([{ fecha: '2026-07-20', cop: 660000, usd: 200, obl: 735000 }]) });
    const iv = H.imputarCobros(vivo);
    R.check('10.3 un pago parcial en vuelo: cubre la deuda que extinguio, con su efecto TRM, y no queda dinero sin registrar',
      iv.eventos[0].interes === 735000 && iv.eventos[0].ajuste === -75000 && iv.sinLedger === 0, iv);
  }


  // ══════════════════════════════════════════════════════════════════════════
  R.seccion('11. Registro MIXTO: un pago viejo sin `obl` junto a uno nuevo con `obl` (post-4.1.5)');
  // ══════════════════════════════════════════════════════════════════════════
  // La cuota #4 del prestamo de USD 1.600 (cifras reales): un primer parcial registrado ANTES de 4.1.5 (sin
  // dolares ni deuda por pago) y un segundo, nuevo, de USD 10 que entraron como $ 40.000 (TRM 4.000). Hasta este
  // arreglo el efecto del viejo caia en el nuevo: flujo "—" y -21.119 en vez de -24.309 y +3.190, y la ganancia
  // en pesos de la cuota subia 3.190 (una ganancia cambiaria no suma).
  {
    const base = { id: 'mx-4', prestamoId: 'mx', cuotaN: 4, fechaPago: '2026-09-19', interesPeriodo: 42681, abonoCapital: 538157,
      cuotaTotal: 580838, estadoPago: 'En Mora', fechaRecaudo: null };
    const viejo = { fecha: '2026-09-04', cop: 123446 };
    const nuevo = { fecha: '2026-11-20', cop: 40000, usd: 10, obl: 36810 };
    const mixto = Object.assign({}, base, { montoCOPRecibido: 163446, montoUSDRecibido: 50.14, partialPaid: 147755 + 36810,
      recibos: JSON.stringify([viejo, nuevo]) });
    const im = H.imputarCobros(mixto);
    R.eq('11.1 cada pago con su efecto TRM: -24.309 el viejo, +3.190 el nuevo',
      JSON.stringify(im.eventos.map(function (e) { return [e.interes, e.capital, e.ajuste]; })),
      JSON.stringify([[42681, 105074, -24309], [0, 36810, 3190]]));
    R.check('11.1 y los totales de la cuota: interes 42.681, capital 141.884, efecto neto -21.119, sin dinero sin registrar',
      im.totales.interes === 42681 && im.totales.capital === 141884 && im.totales.ajuste === -21119 && im.totales.cobrado === 163446 && im.sinLedger === 0, im.totales);
    R.eq('11.2 la ganancia en pesos de la cuota: el interes, menos la perdida del pago viejo y mas lo que la TRM dejo a favor en el nuevo (post-4.1.7)',
      H.gananciaDe(mixto, true).total, 42681 - 24309 + 3190);
    const dp = H.dolaresPorPago(mixto);
    R.check('11.3 los dolares de cada pago: los del viejo salen del total de la fila (USD 40.14 a 3.075,39)',
      dp[0].usd === 40.14 && Math.abs(dp[0].trm - 123446 / 40.14) < 1e-9 && dp[1].usd === 10 && dp[1].trm === 4000, dp);
    // Cierre: el cliente paga lo que falta. Cada pago conserva su efecto.
    const cierre = Object.assign({}, base, { estadoPago: 'Pagado', fechaRecaudo: '2026-12-01', montoCOPRecibido: 163446 + 387540,
      montoUSDRecibido: 157.79, partialPaid: 580838,
      recibos: JSON.stringify([viejo, nuevo, { fecha: '2026-12-01', cop: 387540, usd: 107.65, obl: 580838 - 184565 }]) });
    R.eq('11.4 al cerrar la cuota cada pago conserva su efecto (-24.309, +3.190, -8.733)',
      JSON.stringify(H.imputarCobros(cierre).eventos.map(function (e) { return e.ajuste; })), JSON.stringify([-24309, 3190, -8733]));
    // Sin mezcla no cambia nada: solo pagos viejos (la regla de siempre: el remanente al ultimo) y solo nuevos.
    const soloViejos = Object.assign({}, base, { montoCOPRecibido: 163446, montoUSDRecibido: 50.14, partialPaid: 184565,
      recibos: JSON.stringify([viejo, { fecha: '2026-11-20', cop: 40000 }]) });
    R.eq('11.5 solo pagos viejos: la regla de siempre (todo el efecto en el ultimo)',
      JSON.stringify(H.imputarCobros(soloViejos).eventos.map(function (e) { return e.ajuste; })), JSON.stringify([0, -21119]));
    const soloNuevos = Object.assign({}, base, { montoCOPRecibido: 163446, montoUSDRecibido: 50.14, partialPaid: 184565,
      recibos: JSON.stringify([{ fecha: '2026-09-04', cop: 123446, usd: 40.14, obl: 147755 }, nuevo]) });
    R.eq('11.5 solo pagos nuevos: cada uno con su deuda (igual que antes de este arreglo)',
      JSON.stringify(H.imputarCobros(soloNuevos).eventos.map(function (e) { return e.ajuste; })), JSON.stringify([-24309, 3190]));
    // Dos pagos viejos y uno nuevo: la deuda que falta de los viejos va al ULTIMO viejo; el primero cubre sus pesos.
    const dosViejos = Object.assign({}, base, { montoCOPRecibido: 100000 + 23446 + 40000, montoUSDRecibido: 50.14, partialPaid: 184565,
      recibos: JSON.stringify([{ fecha: '2026-09-01', cop: 100000 }, { fecha: '2026-09-04', cop: 23446 }, nuevo]) });
    const iv = H.imputarCobros(dosViejos);
    R.check('11.6 dos pagos viejos y uno nuevo: el primero cubre sus pesos, el segundo carga el efecto de los viejos, el nuevo el suyo',
      iv.eventos[0].ajuste === 0 && iv.eventos[1].ajuste === -24309 && iv.eventos[2].ajuste === 3190 &&
      iv.eventos.every(function (e) { return e.interes + e.capital + e.ajuste === e.cop; }), iv.eventos);
  }

  db.close();
  return R.finalizar();
}

// Cualquier fallo de infraestructura (BD ausente, frontend que no ejecuta) tiene que salir
// con exit != 0: un arnes que no pudo afirmar nada NO es un arnes verde.
let code;
try {
  code = main();
} catch (e) {
  console.error('\n[props-dominio] ABORTADO — el arnes no pudo ejecutarse:');
  console.error(e && e.stack ? e.stack : e);
  code = 2;
}
process.exit(code);
