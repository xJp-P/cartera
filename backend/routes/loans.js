// backend/routes/loans.js — prestamos: CRUD + abono, reestructurar, cierre y cambio de dia.
//
// Extraido de `server.js` en la Etapa 2 (A5) del refactor. Codigo VERBATIM
// (unica sustitucion: `app.X` -> `router.X`). Es el router mas grande y el que
// concentra las reglas financieras mas delicadas de la app.
//
// LO QUE NO SE TOCA, POR MUY REPETIDO QUE PAREZCA:
//
// 1. Hay 6 copias identicas de `originalCOP` y 4 variantes de `saldoReal` que son
//    DELIBERADAMENTE DISTINTAS entre si. Unificarlas reabre los Bugs #21, #35 y
//    #36. En concreto:
//      - /recalculate y PUT /loans restan Pagadas Y Mora (Bug #21: la mora es
//        deuda independiente ya amortizada aparte, simetrico con regularConsumed);
//      - /abono es modalidad-aware via `esSingleCuota`, porque en Prestamo y Pago
//        Unico el `abonoCapital` de una fila En Mora es el SALDO VIVO, no capital
//        pagado (Bug #28);
//      - y convive con `capitalPendienteLiq`, que NO resta la mora, porque al
//        liquidar esas cuotas se pagan (Bug #35).
//    Un refactor "ordenado" tiende justo a fusionarlas. No se fusionan.
//
// 2. La frontera FASE 1 / FASE 2 de `/abono` no se parte. `compute()` declara ~29
//    locales y su `aplicar()` captura ~10 por closure. Ese cruce es el mecanismo
//    que garantiza "4xx => BD intacta": todo se valida y se computa en memoria
//    antes de la primera escritura.
//
// 3. La liquidacion persiste `abonoCapital = saldoReal` (capital pendiente NO en
//    mora), nunca el `monto` completo: las cuotas En Mora aportan su propio
//    capital al marcarse Pagadas, y usar el total lo contaria dos veces.
//
// 4. `DELETE /api/loans/:id` esta FUERA del journal por decision de negocio, pero
//    invalida las entradas de undo previas de ese prestamo dentro de la MISMA
//    transaccion (Bug #41): si no, quedarian reversibles apuntando a un agregado
//    que ya no existe, y deshacerlas RESUCITARIA el prestamo borrado.
//
// 5. La guarda de `/cambiar-dia-pago` que se salta los ids ya Pagados (Bug #38) y
//    la regla "nunca adelantar el cobro" con `fechaBaseCronograma` (v1.16.1).

const express = require('express');

// Predicados de clasificacion de filas de `payments` (core/ids.js): unica fuente
// de verdad de que es un abono. Antes cada sitio repetia el literal indexOf('-ab-').
const { esAbono, esCuotaRegular } = require('../core/ids');
const { diasEntre, sumarDias, interesPeriodoParcial, cargaDeCuota, congelamientosDe, congeladoAbierto,
  primeraCongelada, textoCierre, inicioCuenta, interesDeTramo, esQuincenaCal } = require('../core/engine');
const { nfc, pesosLog, usdLog, listaCuotas } = require('../core/util');

module.exports = function crearRutasLoans(ctx) {
  const {
    db, logAction, insPayment, runPayment, insertSchedule, mutacionAtomica, snapshotGrupo,
    snapshotCobros, restaurarCobros, abortarSiHuerfanos, cuotaCerradaPorLoAbonado, ponerAlDiaPrestamo,
    buildSchedule, buildScheduleFixedPMT, getPayDate, tasaPeriodo, cuotasHastaHoy,
    transitoriaDe, aplicarPeriodoIrregular, resolverPrimerPago,
    MODALIDAD_DIARIA, devengoDiario,
    ClientError, hoyStr,
  } = ctx;

  // Cortes de un credito abierto, en orden cronologico. Es la unica lectura que
  // `devengoDiario` necesita, y se centraliza para que ninguna ruta invente su
  // propio filtro (que es como nacio el Bug #28).
  const cortesDe = (loanId) => db
    .prepare("SELECT * FROM payments WHERE prestamoId = ? AND id LIKE '%-ct-%' ORDER BY fechaPago, cuotaN")
    .all(loanId);
  const router = express.Router();

  // ── El CUERPO de un prestamo (4.1.3, bloque 2: contrato de errores) ─────────
  // Hasta 4.1.2 un cuerpo incompleto reventaba en el driver de SQLite ("Missing named parameter") y
  // salia un 500. Ahora se valida ANTES de computar nada: lo que el motor necesita, con un 400 que
  // dice que falta; lo opcional (texto libre, estado, frecuencia), con su valor por defecto, que en
  // una edicion es el que ya tenia el prestamo. El formulario manda siempre todo: para la app no
  // cambia nada. El nombre se guarda en NFC (ver `nfc` en core/util.js).
  function fechaValida(s) {
    s = String(s || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const [y, m, d] = s.split('-').map(Number);
    const f = new Date(y, m - 1, d);
    return f.getFullYear() === y && f.getMonth() === m - 1 && f.getDate() === d;
  }
  function cuerpoPrestamo(body, previo) {
    const p = previo || {};
    const def = (k, v) => (p[k] !== undefined && p[k] !== null ? p[k] : v);
    const loan = Object.assign({
      cedula: def('cedula', ''), telefono: def('telefono', ''), notas: def('notas', ''),
      estado: def('estado', 'Activo'), frecuencia: def('frecuencia', 'Mensual'),
      fechaDevolucion: def('fechaDevolucion', ''), comprasUSD: def('comprasUSD', ''), gananciaFija: 0,
    }, body || {});
    const num = v => (v === '' || v === null || v === undefined || typeof v === 'boolean') ? NaN : +v;
    loan.nombre = nfc(typeof loan.nombre === 'string' ? loan.nombre : '');
    if (!loan.nombre.trim()) throw new ClientError('Falta el nombre del cliente');
    if (loan.moneda !== 'COP' && loan.moneda !== 'USD') throw new ClientError('La moneda del préstamo debe ser COP o USD');
    if (!(num(loan.montoOrigen) > 0)) throw new ClientError('El monto del préstamo debe ser mayor a 0');
    if (!fechaValida(loan.fechaInicio)) throw new ClientError('La fecha de inicio no es válida (AAAA-MM-DD)');
    if (loan.moneda === 'USD' && !(num(loan.trmAcordada) > 0)) throw new ClientError('Un préstamo en dólares necesita la TRM pactada');
    if (!isFinite(num(loan.trmAcordada))) loan.trmAcordada = 0;   // en pesos no se usa
    if (!(num(loan.montoCOP) >= 0)) {
      loan.montoCOP = loan.moneda === 'USD' ? Math.round(+loan.montoOrigen * +loan.trmAcordada) : Math.round(+loan.montoOrigen);
    }
    const unaCuota = loan.modalidad === 'Prestamo' || loan.modalidad === 'Pago Unico';
    if (!isFinite(num(loan.tasaMensual))) {
      if (!unaCuota) throw new ClientError('Falta la tasa mensual');
      loan.tasaMensual = 0;
    }
    if (+loan.tasaMensual < 0) throw new ClientError('La tasa mensual no puede ser negativa');
    if (loan.modalidad === 'Capital + Intereses' && !(num(loan.plazoMeses) > 0)) throw new ClientError('Falta el plazo (número de cuotas)');
    if (!isFinite(num(loan.plazoMeses))) loan.plazoMeses = unaCuota ? 1 : 0;
    const dia = num(loan.diaPago);
    if (!(Number.isInteger(dia) && dia >= 1 && dia <= 31)) loan.diaPago = +String(loan.fechaInicio).slice(8, 10);
    return loan;
  }

  // ── API: Loans ────────────────────────────────────────────────────────────
  router.get('/api/loans', (_req, res) => {
    res.json(db.prepare('SELECT * FROM loans ORDER BY createdAt').all());
  });

  router.post('/api/loans', (req, res) => {
    let loan;
    try {
      loan = cuerpoPrestamo(req.body);
    } catch (e) {
      if (e instanceof ClientError) return res.status(e.code).json({ error: e.message });
      throw e;
    }
    loan.id = Date.now().toString() + Math.random().toString(36).slice(2,6);
    // Si comprasUSD viene como array/objeto, serializar a JSON
    if (loan.comprasUSD && typeof loan.comprasUSD !== 'string') loan.comprasUSD = JSON.stringify(loan.comprasUSD);
    // v1.10.0: gananciaFija solo aplica para modalidad Pago Unico — forzar 0 en el resto
    if (loan.modalidad !== 'Pago Unico') loan.gananciaFija = 0;
    else loan.gananciaFija = Math.round(+loan.gananciaFija || 0);
    // ── Primer pago y primer periodo (3.2.0, Fase 2) ──────────────────────────
    // Las columnas del cronograma NUNCA se toman crudas del body: un body que trajera
    // `periodoIrregularN` generaria una cuota prorrateada sin que nadie la hubiera decidido.
    // Lo que el formulario manda es la DECISION —`primerPago` (fecha) y `primerPeriodo`
    // ('proporcional' | 'completo')— y el backend la traduce con `resolverPrimerPago`, que
    // tambien la valida (fecha real, posterior al inicio, solo Intereses / C+I mensual).
    // Sin `primerPago` todo queda como siempre: primer pago un mes despues del inicio.
    loan.fechaBaseCronograma = null;
    loan.periodoIrregularN = null;
    loan.periodoIrregularDesde = null;
    loan.periodoIrregularMora = 0;
    // Bloque 5: todo quincenal nuevo cobra en quincenas de calendario (24 al año). Nunca del body.
    loan.quincenaCalendario = loan.frecuencia === 'Quincenal' ? 1 : 0;
    // 3.3.0: desde cuando corre el interes. Sin decision de primer pago, el dia del prestamo.
    loan.fechaInicioIntereses = loan.fechaInicio || null;
    const pidePrimerPago = req.body.primerPago !== undefined && req.body.primerPago !== null && req.body.primerPago !== '';
    let primerPeriodo = null;
    if (pidePrimerPago) {
      try {
        primerPeriodo = resolverPrimerPago(loan, req.body.primerPago, req.body.primerPeriodo);
      } catch (e) {
        if (e instanceof ClientError) return res.status(400).json({ error: e.message });
        throw e;
      }
      loan.diaPago = primerPeriodo.diaPago;
      loan.fechaBaseCronograma = primerPeriodo.fechaBaseCronograma;
      loan.periodoIrregularN = primerPeriodo.periodoIrregularN;
      loan.periodoIrregularDesde = primerPeriodo.periodoIrregularDesde;
      loan.periodoIrregularMora = primerPeriodo.periodoIrregularMora;
      loan.fechaInicioIntereses = primerPeriodo.fechaInicioIntereses;
    }
    // ── Interes Diario: sembrar el cache del devengo ──────────────────────────
    // El credito abierto nace SIN cortes, asi que el tramo abierto corre desde
    // `fechaInicio` y no hay interes arrastrado. Se guarda la FECHA, nunca NULL:
    // un lector que olvidara el fallback pasaria null a `diasEntre`, que devuelve 0
    // sin quejarse — interes cero en silencio. Con una fecha valida ese camino no existe.
    // Esto es lo que hace que la creacion RETROACTIVA funcione sola: si `fechaInicio`
    // es de hace 15 dias, el primer devengo ya trae esos 15 dias.
    if (loan.modalidad === MODALIDAD_DIARIA) {
      loan.fechaUltimoCorte = loan.fechaInicio;
      loan.interesAcumuladoPend = 0;
      // Un credito abierto no tiene plazo. Se normaliza al centinela para que ninguna
      // ruta lo confunda con un cronograma de N meses.
      loan.plazoMeses = 0;
    } else {
      loan.fechaUltimoCorte = null;
      loan.interesAcumuladoPend = 0;
    }
    // FASE 1 — computar el cronograma ANTES de la primera escritura. El motor rechaza las
    // modalidades que no reconoce (ver MODALIDADES_CONOCIDAS en core/engine.js), y hasta ahora
    // ese rechazo llegaba DESPUES del INSERT: la transaccion lo revertia, si, pero el cliente
    // recibia un 500 en vez de un 4xx que le dijera que la modalidad no existe. `buildSchedule`
    // es puro, asi que adelantarlo no tiene ningun efecto colateral.
    // (El cuerpo incompleto, el defecto #1 del backlog, lo cierra `cuerpoPrestamo` en 4.1.3.)
    let schedule;
    try {
      schedule = buildSchedule(loan);
    } catch (e) {
      if (e instanceof ClientError) return res.status(400).json({ error: e.message });
      throw e;
    }
    // ATOMICO: el INSERT del prestamo y la generacion de su cronograma van en UNA transaccion.
    // Antes iban sueltos: un fallo entre ambos creaba un prestamo sin cuotas. Este endpoint NO
    // se journaliza (fuera del alcance acordado del undo), pero la atomicidad si es exigible.
    db.transaction(() => {
      db.prepare(`
        INSERT INTO loans(id,nombre,cedula,telefono,moneda,montoOrigen,trmAcordada,montoCOP,
          tasaMensual,plazoMeses,modalidad,fechaInicio,diaPago,estado,notas,frecuencia,fechaDevolucion,comprasUSD,gananciaFija,
          fechaUltimoCorte,interesAcumuladoPend,
          fechaBaseCronograma,periodoIrregularN,periodoIrregularDesde,periodoIrregularMora,fechaInicioIntereses,quincenaCalendario)
        VALUES (@id,@nombre,@cedula,@telefono,@moneda,@montoOrigen,@trmAcordada,@montoCOP,
          @tasaMensual,@plazoMeses,@modalidad,@fechaInicio,@diaPago,@estado,@notas,@frecuencia,@fechaDevolucion,@comprasUSD,@gananciaFija,
          @fechaUltimoCorte,@interesAcumuladoPend,
          @fechaBaseCronograma,@periodoIrregularN,@periodoIrregularDesde,@periodoIrregularMora,@fechaInicioIntereses,@quincenaCalendario)
      `).run(loan);
      insertSchedule(schedule);
      ponerAlDiaPrestamo(loan.id);   // uno creado con fecha vieja nace con sus cuotas vencidas En Mora
    })();
    var detalleLog = (loan.moneda === 'USD' ? 'USD $' + loan.montoOrigen : '$' + Math.round(loan.montoCOP).toLocaleString('es-CO')) + ' (' + loan.modalidad + ')';
    if (loan.modalidad === 'Pago Unico' && loan.gananciaFija > 0) {
      detalleLog += ' [ganancia $' + Math.round(loan.gananciaFija).toLocaleString('es-CO') + ']';
    }
    // El primer periodo irregular queda en el historial: cambia cuanto cobra la cuota 1.
    if (primerPeriodo && primerPeriodo.irregular && schedule.length > 0) {
      const graciaDias = diasEntre(loan.fechaInicio, loan.fechaInicioIntereses);
      detalleLog += ' [primer pago ' + schedule[0].fechaPago + (loan.periodoIrregularN
        ? ', interés de ' + transitoriaDe(loan, schedule[0]).dias + ' días'
        : ', primer periodo completo' + (graciaDias > 0 ? ', ' + graciaDias + ' días de gracia' : '')) + ']';
    }
    logAction.run('prestamo', 'Nuevo préstamo: ' + loan.nombre + ' por ' + detalleLog);
    res.status(201).json(loan);
  });

  router.put('/api/loans/:id', (req, res) => {
    // 4.1.3 (contrato de errores): un id que no existe es 404 (antes respondia 200 sin haber escrito
    // nada) y un cuerpo incompleto es 400 (antes, 500 en el driver).
    const previo = db.prepare('SELECT * FROM loans WHERE id = ?').get(req.params.id);
    if (!previo) return res.status(404).json({ error: 'Préstamo no encontrado' });
    let loan;
    try {
      loan = cuerpoPrestamo(req.body, previo);
    } catch (e) {
      if (e instanceof ClientError) return res.status(e.code).json({ error: e.message });
      throw e;
    }
    loan.id = req.params.id;
    if (loan.comprasUSD && typeof loan.comprasUSD !== 'string') loan.comprasUSD = JSON.stringify(loan.comprasUSD);
    // v1.10.0: gananciaFija solo aplica para modalidad Pago Unico — forzar 0 en el resto
    if (loan.modalidad !== 'Pago Unico') loan.gananciaFija = 0;
    else loan.gananciaFija = Math.round(+loan.gananciaFija || 0);
    // ── RENOMBRAR AL CLIENTE (4.1.3, decisiones del PO) ─────────────────────────
    // El cliente es UNA persona y la app la reconoce por el nombre exacto (Cartera agrupa con
    // `l.nombre === d.nombre`). Corregir el nombre en un prestamo lo corrige en TODOS los suyos
    // (tambien los cerrados, para que su historial no aparezca como otra persona) y en todas sus
    // cuotas: "un nombre en todo". El movimiento toca varios agregados vivos, asi que su copia para
    // Deshacer los reune (`snapshotGrupo`) y el Candado G (routes/undo.js) cuida el orden.
    const renombra = loan.nombre !== previo.nombre;
    const otros = renombra
      ? db.prepare('SELECT id FROM loans WHERE nombre = ? AND id != ? ORDER BY createdAt').all(previo.nombre, loan.id).map(r => r.id)
      : [];
    const meta = { accion: 'edicion', endpoint: 'PUT /api/loans/:id', scopeTipo: 'loan', scopeId: req.params.id };
    if (otros.length) meta.snapshot = () => snapshotGrupo([loan.id].concat(otros));
    // ATOMICO desde "La Bestia": antes el UPDATE de loans, el DELETE de Pendientes y el
    // insertSchedule iban sueltos (3 escrituras sin transaccion) -> un fallo intermedio dejaba
    // el prestamo editado con el cronograma a medio borrar. Ahora todo va en una sola tx.
    // El UPDATE se movio al final (a `aplicar`): ningun computo posterior lee `payments` de la
    // BD despues del DELETE, y el cronograma se calcula desde el `loan` del body, no de la BD.
    return mutacionAtomica(req, res, meta, () => {

    // v1.9.0 FIX: solo borrar Pendientes regulares. Cuotas Pagadas y En Mora se preservan
    // intactas (deuda historica/causada). Esto garantiza que un edit nunca afecta cuotas
    // ya pactadas con el deudor.
    const prev = db.prepare('SELECT * FROM payments WHERE prestamoId = ?').all(loan.id);

    // ── El CALENDARIO del prestamo (3.2.0, Fase 2) ────────────────────────────
    // `diaPago`, `fechaBaseCronograma` y la cuota transitoria (`periodoIrregular*`) deciden
    // CUANDO vence cada cuota y cuanto cobra la primera. Nunca se toman crudos del body:
    //   - CON ACTIVIDAD (algo Pagado —cuota o abono—, algo En Mora, o mora consolidada por un
    //     cambio de dia) quedan CONGELADOS en lo que dice la BD. El formulario los bloquea, y
    //     esto es la defensa del otro lado. Arregla de paso un defecto previo: el formulario
    //     mandaba siempre `diaPago` = dia de la fecha de inicio, asi que editar SOLO una nota de
    //     un prestamo al que se le habia cambiado el dia devolvia todas sus cuotas pendientes
    //     al dia original (medido: del 28 al 15, y la transitoria de 215.000 a 150.000).
    //   - SIN ACTIVIDAD se recalculan desde la DECISION del formulario (`primerPago` +
    //     `primerPeriodo`), con el mismo `resolverPrimerPago` del alta. Si la fecha de inicio
    //     cambia, el periodo de la cuota 1 corre desde la nueva.
    //   - Un body SIN `primerPago` (clientes de la API) conserva el comportamiento de siempre
    //     para `diaPago`; la base y la transitoria se leen de la BD, y si la transitoria es la
    //     del primer periodo, su "desde" sigue a la fecha de inicio.
    const prevLoan = db.prepare('SELECT * FROM loans WHERE id = ?').get(loan.id) || {};
    // Unificacion (post-4.0.0): la carga de intereses trasladados es una DECISION del prestamo,
    // nunca del body (el formulario no la conoce y la borraria al regenerar). Y un prestamo que
    // nacio de una unificacion tiene sus cifras atadas a lo que se traslado: el formulario las
    // bloquea, y esto es la defensa del otro lado.
    loan.cargaTrasladada = prevLoan.cargaTrasladada || 0;
    loan.cargaCuotas = prevLoan.cargaCuotas || 0;
    // Congelar (post-4.1.6): el congelamiento es una DECISION del prestamo, nunca del body; y con uno
    // en su historia, sus cifras quedan como estan (el formulario las bloquea; esto es la defensa).
    loan.congeladoDesde = prevLoan.congeladoDesde || null;
    loan.congelamientos = prevLoan.congelamientos || '[]';
    const conCongelamiento = congelamientosDe(prevLoan).length > 0;
    if (conCongelamiento) {
      ['moneda', 'montoOrigen', 'trmAcordada', 'montoCOP', 'tasaMensual', 'plazoMeses', 'modalidad', 'frecuencia', 'fechaInicio']
        .forEach(k => { if (prevLoan[k] !== undefined) loan[k] = prevLoan[k]; });
    }
    if (prevLoan.unificaDe) {
      ['moneda', 'montoOrigen', 'trmAcordada', 'montoCOP', 'tasaMensual', 'plazoMeses', 'modalidad', 'frecuencia', 'fechaInicio']
        .forEach(k => { if (prevLoan[k] !== undefined) loan[k] = prevLoan[k]; });
    }
    const conActividad = prev.some(p => p.estadoPago === 'Pagado' || p.estadoPago === 'En Mora') ||
      (+prevLoan.periodoIrregularMora || 0) > 0 || !!prevLoan.unificaDe || conCongelamiento;
    // Bloque 5: la quincena de calendario nunca sale del body. Un quincenal que ya lo era conserva su
    // calendario (los de 14 dias siguen de 14); uno que PASA a quincenal en esta edicion (sin
    // actividad, el formulario lo permite) es una decision nueva: nace de calendario.
    loan.quincenaCalendario = loan.frecuencia !== 'Quincenal' ? 0
      : (prevLoan.frecuencia === 'Quincenal' ? (+prevLoan.quincenaCalendario === 1 ? 1 : 0) : 1);
    loan.fechaBaseCronograma = prevLoan.fechaBaseCronograma || null;
    loan.periodoIrregularN = prevLoan.periodoIrregularN || null;
    loan.periodoIrregularDesde = prevLoan.periodoIrregularDesde || null;
    loan.periodoIrregularMora = prevLoan.periodoIrregularMora || 0;
    // 3.3.0: desde cuando corre el interes. Sigue la misma regla que el resto del calendario.
    loan.fechaInicioIntereses = prevLoan.fechaInicioIntereses || prevLoan.fechaInicio || loan.fechaInicio || null;
    const pidePrimerPago = req.body.primerPago !== undefined && req.body.primerPago !== null && req.body.primerPago !== '';
    if (conActividad) {
      if (prevLoan.diaPago !== undefined) loan.diaPago = prevLoan.diaPago;
    } else if (pidePrimerPago) {
      const pp = resolverPrimerPago(loan, req.body.primerPago, req.body.primerPeriodo);   // ClientError -> 4xx, BD intacta
      loan.diaPago = pp.diaPago;
      loan.fechaBaseCronograma = pp.fechaBaseCronograma;
      loan.periodoIrregularN = pp.periodoIrregularN;
      loan.periodoIrregularDesde = pp.periodoIrregularDesde;
      loan.periodoIrregularMora = pp.periodoIrregularMora;
      loan.fechaInicioIntereses = pp.fechaInicioIntereses;
    } else if (+loan.periodoIrregularN === 1 && loan.periodoIrregularDesde === prevLoan.fechaInicio &&
               loan.fechaInicio && loan.fechaInicio !== prevLoan.fechaInicio) {
      loan.periodoIrregularDesde = loan.fechaInicio;
    }
    // Sin actividad y sin decision de primer pago en el body (clientes de la API), un cambio de
    // fecha de inicio arrastra el arranque del interes si no habia gracia; si la habia, la gracia
    // se conserva, pero el interes nunca puede arrancar antes del prestamo.
    if (!conActividad && !pidePrimerPago && loan.fechaInicio && loan.fechaInicio !== prevLoan.fechaInicio) {
      const habiaGracia = !!prevLoan.fechaInicioIntereses && prevLoan.fechaInicioIntereses > prevLoan.fechaInicio;
      loan.fechaInicioIntereses = (habiaGracia && prevLoan.fechaInicioIntereses > loan.fechaInicio)
        ? prevLoan.fechaInicioIntereses : loan.fechaInicio;
    }
    const prevAbonos = prev.filter(p => esAbono(p));
    const prevRegulares = prev.filter(p => !esAbono(p));
    const prevPagadasYMora = prevRegulares.filter(p => p.estadoPago === 'Pagado' || p.estadoPago === 'En Mora');
    const prevPendientes = prevRegulares.filter(p => p.estadoPago === 'Pendiente');

    // Snapshot de lo cobrado sobre las Pendientes (parcial + ledger `recibos` + observaciones)
    const partialMapEdit = snapshotCobros(prevPendientes);

    // (El borrado de Pendientes se aplica en la fase de escritura, mas abajo.)

    // Saldo actual considerando abonos previos (montoCOP es el del request, pero defendemos
    // contra valores incorrectos restando los abonos confirmados).
    const totalAbonado = prevAbonos.filter(p => p.estadoPago === 'Pagado')
      .reduce((s, p) => s + p.abonoCapital, 0);
    // capital ya consumido por cuotas Pagadas regulares (no abonos)
    // v1.12.x FIX (bug de mora): incluir el capital de las cuotas EN MORA (deuda independiente)
    // para que saldoActual sea simetrico con regularConsumedEdit (que cuenta Pagadas + Mora).
    const capPorCuotasPagadas = prevPagadasYMora.reduce((s, p) => s + p.abonoCapital, 0);
    const originalCOPEdit = loan.moneda === 'USD' ? Math.round(loan.montoOrigen * loan.trmAcordada) : Math.round(loan.montoOrigen);
    const saldoActual = Math.max(0, originalCOPEdit - totalAbonado - capPorCuotasPagadas);
    const regularConsumedEdit = prevPagadasYMora.length;
    const nextRegularNEdit = regularConsumedEdit + 1;
    const cuotaFijaEdit = Math.round(+loan.cuotaFijaPactada || 0);
    const indefinidoEdit = loan.modalidad === 'Intereses';

    let schedule = [];
    if (saldoActual > 0) {
      if (cuotaFijaEdit > 0 && loan.modalidad === 'Capital + Intereses') {
        try {
          schedule = buildScheduleFixedPMT({ ...loan, montoCOP: saldoActual }, nextRegularNEdit, saldoActual, cuotaFijaEdit);
        } catch (e) {
          const remaining = Math.max(0, (loan.plazoMeses || 12) - regularConsumedEdit);
          if (remaining > 0) schedule = buildSchedule({ ...loan, montoCOP: saldoActual }, nextRegularNEdit, saldoActual, remaining);
        }
      } else if (loan.modalidad === 'Prestamo') {
        if (regularConsumedEdit === 0) schedule = buildSchedule({ ...loan, montoCOP: saldoActual });
      } else if (loan.modalidad === 'Pago Unico') {
        // v1.10.0: igual que Prestamo — solo regenera si no se consumio la cuota unica
        if (regularConsumedEdit === 0) schedule = buildSchedule({ ...loan, montoCOP: saldoActual });
      } else {
        const remaining = indefinidoEdit
          ? Math.max(0, cuotasHastaHoy(inicioCuenta(loan), nextRegularNEdit, 3, loan.frecuencia || 'Mensual', esQuincenaCal(loan)))
          : Math.max(0, (loan.plazoMeses || 12) - regularConsumedEdit);
        if (remaining > 0) schedule = buildSchedule({ ...loan, montoCOP: saldoActual }, nextRegularNEdit, saldoActual, remaining);
      }
    }

    // Restaurar lo cobrado sobre las Pendientes. La cuota transitoria (si la hay) ya salio
    // derivada del motor, con el calendario resuelto arriba.
    // Bug #44: si el cronograma nuevo NO incluye una cuota que llevaba dinero encima, el
    // parcial no tiene donde restaurarse y se perderia en silencio. Aqui es alcanzable
    // porque un edit puede ACORTAR `plazoMeses` o fijar una cuota mas alta, dejando fuera
    // cuotaN que si existian. Era una de las 2 rutas de las 5 que no lo comprobaba.
    // Estamos dentro de `mutacionAtomica` y en FASE 1: lanzar aqui da 4xx con la BD intacta.
    abortarSiHuerfanos(schedule, partialMapEdit);
    restaurarCobros(schedule, partialMapEdit);

    return {
      descripcion: 'Editaste préstamo de ' + loan.nombre + (renombra
        ? ' (antes «' + previo.nombre + '»' + (otros.length ? '; el nombre cambió también en sus otros ' + otros.length + (otros.length === 1 ? ' préstamo' : ' préstamos') : '') + ')'
        : ''),
      payload: otros.length ? Object.assign({}, loan, { renombrados: otros.length }) : loan,
      aplicar: () => {
        db.prepare(`
          UPDATE loans SET nombre=@nombre, cedula=@cedula, telefono=@telefono, moneda=@moneda,
            montoOrigen=@montoOrigen, trmAcordada=@trmAcordada, montoCOP=@montoCOP,
            tasaMensual=@tasaMensual, plazoMeses=@plazoMeses, modalidad=@modalidad,
            fechaInicio=@fechaInicio, diaPago=@diaPago, estado=@estado, notas=@notas, frecuencia=@frecuencia, fechaDevolucion=@fechaDevolucion, comprasUSD=@comprasUSD, gananciaFija=@gananciaFija,
            fechaBaseCronograma=@fechaBaseCronograma, periodoIrregularN=@periodoIrregularN,
            periodoIrregularDesde=@periodoIrregularDesde, periodoIrregularMora=@periodoIrregularMora,
            fechaInicioIntereses=@fechaInicioIntereses, quincenaCalendario=@quincenaCalendario
          WHERE id=@id
        `).run(loan);
        // Borrar SOLO Pendientes — Pagadas, Mora y abonos quedan intactos
        prevPendientes.forEach(p => {
          db.prepare('DELETE FROM payments WHERE id = ?').run(p.id);
        });
        if (schedule.length > 0) insertSchedule(schedule);
        // Un nombre en todo (4.1.3): cada cuota guarda una copia del nombre (`nombreCliente`), y
        // hasta 4.1.2 solo la renovaban las Pendientes regeneradas: las vencidas, las pagadas y los
        // abonos seguian con el viejo (Cobros mostraba al cliente con dos nombres). Ahora todas. Se
        // hace en CADA edicion, asi que tambien sana un prestamo renombrado con una version vieja.
        db.prepare('UPDATE payments SET nombreCliente = ? WHERE prestamoId = ? AND nombreCliente IS NOT ?').run(loan.nombre, loan.id, loan.nombre);
        otros.forEach(oid => {
          db.prepare('UPDATE loans SET nombre = ? WHERE id = ?').run(loan.nombre, oid);
          db.prepare('UPDATE payments SET nombreCliente = ? WHERE prestamoId = ?').run(loan.nombre, oid);
        });
      }
    };
    });
  });

  router.delete('/api/loans/:id', (req, res) => {
    const loan = db.prepare('SELECT nombre, montoCOP FROM loans WHERE id = ?').get(req.params.id);
    // 4.1.3 (contrato de errores): un id que no existe es 404, como en DELETE /api/debts/:id. Antes
    // respondia 200 {ok:true} sin haber borrado nada.
    if (!loan) return res.status(404).json({ error: 'Préstamo no encontrado' });
    // ATOMICO: los dos DELETE van juntos (antes sueltos -> podian dejar cuotas huerfanas sin su
    // prestamo). NO se journaliza: eliminar un prestamo es deliberado y ya tiene su confirmacion.
    db.transaction(() => {
      db.prepare('DELETE FROM payments WHERE prestamoId = ?').run(req.params.id);
      db.prepare('DELETE FROM loans WHERE id = ?').run(req.params.id);
      // v2.1.2 — UNDOS HUERFANOS. Como este endpoint NO esta journalizado, nada "tapa" en el LIFO
      // a las entradas previas de este prestamo: seguian 'disponible' y el Historial mostraba su
      // boton Deshacer activo apuntando a un agregado que ya no existe. Al intentarlo, el restore
      // RESUCITARIA el prestamo borrado (el snapshot lo contiene entero), contradiciendo una
      // eliminacion deliberada. Se invalidan dentro de la MISMA transaccion del borrado.
      // No se borran: el journal es append-only, asi que quedan como 'invalidado' (la UI no
      // ofrece boton para ese estado y POST /api/undo/:id lo rechaza).
      db.prepare("UPDATE undo_journal SET estado = 'invalidado' WHERE scope_tipo = 'loan' AND scope_id = ? AND estado = 'disponible'").run(req.params.id);
    })();
    logAction.run('eliminacion', 'Eliminaste préstamo de ' + loan.nombre);
    res.json({ ok: true });
  });

  // ── API: Abono a Capital ──────────────────────────────────────────────────
  // ATOMICO (v1.9.0): toda validacion + buildSchedule(FixedPMT) ocurre ANTES de cualquier
  // escritura. Si algo falla, se retorna 400 sin tocar la BD. Las escrituras se aplican
  // dentro de una transaccion SQLite (all-or-nothing).
  // ── LIQUIDAR UN CREDITO ABIERTO (2026-12-10, decision del PO) ──────────────
  // Hasta ahora "Liquidar deuda" de un credito de interes diario respondia 400 (/abono no crea filas
  // `-ab-` en esta modalidad). Liquidar es UN corte con todo lo devengado y todo el capital vivo, que
  // lo cierra por la regla estricta de siempre. No se cobra el mes siguiente por adelantado: el interes
  // ya corre al dia. El servidor calcula el interes con su motor (no lo toma del cliente) y exige que el
  // capital que la ventana mostro sea el vivo: si otro movimiento lo cambio, rechaza sin escribir.
  function liquidacionDiario(loan, body) {
    if (loan.estado !== 'Activo') throw new ClientError('Solo se pueden liquidar créditos activos');
    const cortes = cortesDe(loan.id);
    const fechaLiq = fechaDeCorte(loan, body.fecha, cortes);
    const dev = devengoDiario(loan, cortes, fechaLiq);
    if (Math.abs(Math.round(+body.monto || 0) - dev.capitalVivo) > 1) {
      throw new ClientError('El capital a liquidar (' + pesosLog(body.monto) + ') no coincide con el capital vivo del crédito (' +
        pesosLog(dev.capitalVivo) + '). Vuelve a abrir la ventana para ver el valor actualizado.');
    }
    if (dev.capitalVivo <= 0 && dev.interesPendiente <= 0) throw new ClientError('Este crédito no tiene nada pendiente que liquidar');
    const esUSD = loan.moneda === 'USD' && loan.trmAcordada > 0;
    const plata = x => esUSD ? usdLog(x / loan.trmAcordada) : pesosLog(x);
    // Condonar en el mismo paso: una parte (o todo) el interes acumulado. Se acumula en
    // `interesesCondonados`, que el motor ya descuenta del devengo (Bug #95), y el corte cobra el resto.
    let condonado = 0;
    if (body.condonar) {
      const pend = Math.round(dev.interesPendiente);
      if (pend <= 0) throw new ClientError('Este crédito no tiene interés acumulado por condonar.');
      const m = body.condonar.monto;
      condonado = (m === undefined || m === null || String(m).trim() === '') ? pend : Math.round(+m);
      if (!(condonado > 0)) throw new ClientError('Escribe un monto a condonar mayor que cero.');
      if (condonado > pend) throw new ClientError('Este crédito solo tiene ' + pesosLog(pend) + ' de interés acumulado por condonar.');
    }
    const loanC = condonado > 0
      ? Object.assign({}, loan, { interesesCondonados: Math.round(+loan.interesesCondonados || 0) + condonado }) : loan;
    const intCobrado = Math.round(dev.interesPendiente) - condonado;
    const c = armarCorte(loanC, cortes, dev, fechaLiq, intCobrado, dev.capitalVivo,
      body.observaciones || 'Liquidación total', body.montoCOPRecibido, body.montoUSD);
    if (body.esperado !== undefined && body.esperado !== null && String(body.esperado).trim() !== '' &&
        Math.round(+body.esperado) !== c.total) {
      throw new ClientError('El valor a liquidar cambió: la ventana mostraba ' + plata(+body.esperado) + ' y hoy son ' + plata(c.total) +
        '. Vuelve a abrir «Liquidar deuda» para ver el valor actualizado.', 409);
    }
    return {
      descripcion: 'Liquidaste el préstamo de ' + loan.nombre + ': entraron ' + plata(c.total) + repartoLiquidacion(loan, c.total, intCobrado) +
        (condonado > 0 ? ' — condonaste ' + plata(condonado) + ' de intereses (del interés acumulado)' : '') +
        ' — SALDADO',
      afectaCaja: true,
      payload: { ok: true, nuevoSaldo: 0, entraron: c.total, condonado: condonado,
        corte: { id: c.filaCorte.id, fecha: fechaLiq, interesPagado: intCobrado, abonoCapital: dev.capitalVivo, total: c.total } },
      aplicar: () => {
        if (condonado > 0) {
          db.prepare('UPDATE loans SET interesesCondonados = COALESCE(interesesCondonados, 0) + ? WHERE id = ?').run(condonado, loan.id);
        }
        aplicarCorte(loanC, c.filaCorte, c.devPost, c.saldado);
      },
    };
  }

  router.post('/api/loans/:id/abono', (req, res) => {
    const { monto, fecha, observaciones, montoUSD, liquidar, recalcMode, recalcValor, intExtra, montoCOPRecibido, condonar, esperado } = req.body;
    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(req.params.id);
    if (!loan) return res.status(404).json({ error: 'No encontrado' });

    // v2.1 "La Bestia" — el endpoint delega en mutacionAtomica: la FASE 1 (compute)
    // valida y computa; la FASE 2 (aplicar) se ejecuta dentro de la transaccion del
    // helper junto al INSERT del journal de undo. Las validaciones lanzan ClientError.
    return mutacionAtomica(req, res, { accion: 'abono', endpoint: 'POST /api/loans/:id/abono', scopeTipo: 'loan', scopeId: req.params.id }, () => {
    // Un credito abierto NO se abona por aqui. Esta ruta crea una fila '-ab-', y
    // `devengoDiario` solo mira los cortes ('-ct-'): el capital bajaria en la formula
    // canonica de saldo mientras el devengo seguiria corriendo sobre la base VIEJA.
    // Serian dos verdades distintas sobre el mismo credito, en silencio y creciendo
    // cada dia. La ruta correcta es POST /api/loans/:id/corte, que registra el abono
    // Y el interes en el mismo evento.
    if (condonar && !liquidar) throw new ClientError('Condonar intereses en el mismo paso solo aplica al liquidar la deuda.');
    if (loan.modalidad === MODALIDAD_DIARIA) {
      if (liquidar) return liquidacionDiario(loan, req.body);
      throw new ClientError('Este crédito es de interés diario: los abonos se registran como un CORTE (POST /api/loans/:id/corte), que baja el capital y liquida el interés devengado en el mismo movimiento.');
    }
    // ── FASE 1: LECTURA + VALIDACION (sin escrituras) ────────────────────────
    const allPays = db.prepare('SELECT * FROM payments WHERE prestamoId = ? ORDER BY cuotaN').all(req.params.id);
    const fechaAb = fecha || hoyStr();

    // ── CONDONAR INTERESES EN EL MISMO PASO (2026-12-10, decision del PO) ──────
    // El acuerdo "liquidame y te perdono parte de los intereses vencidos": la condonacion de siempre
    // (`planCondonar`, el mismo reparto de «Condonar intereses») y la liquidacion, en UNA operacion,
    // con un solo movimiento en el Historial y un solo Deshacer. Se aplica primero EN MEMORIA, sobre
    // las cuotas leidas: asi todo lo de abajo (capital, mora, caja) ya ve la deuda condonada, igual
    // que la ventana, que calcula el total sobre `aplicarCondonacion`. Lo condonado no es caja: no
    // entra en la fila del abono ni en ningun registro de pagos.
    let cond = null;
    if (liquidar && condonar) {
      if (loan.modalidad !== 'Intereses' && loan.modalidad !== 'Capital + Intereses') {
        throw new ClientError('La condonación de intereses no aplica a la modalidad ' + loan.modalidad + '.');
      }
      const moraC = allPays.filter(p => p.estadoPago === 'En Mora' && !esAbono(p));
      if (!moraC.length) throw new ClientError('Este crédito no tiene cuotas en mora: no hay intereses que condonar.');
      cond = planCondonar(moraC, condonar.cuotas, condonar.monto);
      const porId = new Map(cond.filas.map(f => [f.id, f]));
      allPays.forEach(p => {
        const f = porId.get(p.id);
        if (!f) return;
        p.interesPeriodo = f.interesQueda;
        p.cuotaTotal = f.cuotaQueda;
        p.estadoPago = f.saldada ? 'Pagado' : 'En Mora';
        p.observaciones = observacionesCondonada(f, fechaAb, 'al liquidar');
      });
    }

    const originalCOP = loan.moneda === 'USD' ? Math.round(loan.montoOrigen * loan.trmAcordada) : Math.round(loan.montoOrigen);
    // Regla canonica de abono: id con '-ab-'. Las modalidades de cuota unica (Prestamo, Pago Unico)
    // NO aportan su capital a todoCapPagado: su abonoCapital ES el saldo vivo (no capital pagado);
    // restarlo colapsaria saldoReal a 0 y rechazaria el abono (bug corregido en el sprint heuristica).
    const esSingleCuota = loan.modalidad === 'Prestamo' || loan.modalidad === 'Pago Unico';
    // v1.12.x FIX (bug de mora): en modalidades que amortizan (Capital + Intereses, Intereses) el
    // capital de las cuotas EN MORA tambien esta "consumido" (deuda independiente) -> restarlo,
    // simetrico con regularConsumed. En Prestamo/Pago Unico se excluye por !esSingleCuota.
    const todoCapPagado = allPays.filter(p =>
      p.estadoPago === 'Pagado' ||
      (p.estadoPago === 'En Mora' && !esSingleCuota)
    ).reduce((s, p) => s + p.abonoCapital, 0);
    const saldoReal = Math.max(0, originalCOP - todoCapPagado);
    // ── CAPITAL PENDIENTE PARA LIQUIDACION (regla de negocio v1.19.0) ──
    // NO resta el capital de las cuotas En Mora: siguen debiendose, el cliente las paga HOY al
    // liquidar. Es distinto de saldoReal, que SI resta el capital En Mora para el RECALCULO
    // (Bug #21, deuda independiente amortizada aparte). Solo cuenta Pagadas (incluye abonos '-ab-').
    // Identidad: capitalPendienteLiq = saldoReal + capitalEnMora (para C+I); en Prestamo/Pago Unico
    // (esSingleCuota) coinciden porque su mora no aporta a todoCapPagado.
    const capPagadasSolo = allPays.filter(p => p.estadoPago === 'Pagado').reduce((s, p) => s + p.abonoCapital, 0);
    const capitalPendienteLiq = Math.max(0, originalCOP - capPagadasSolo);
    const montoNum = +monto || 0;
    const intExtraNum = Math.max(0, Math.round(+intExtra || 0)); // interes del proximo mes al liquidar (checkbox)
    // v2.0.0 — CAJA REAL del abono. En prestamos USD el capital se descuenta a la TRM PACTADA
    // (monto = montoUSD x trmAcordada), pero los COP que entran por caja dependen de la TRM del
    // dia. Sin este dato el desfase cambiario de un abono era invisible: montoCOPRecibido se
    // derivaba del propio capital y siempre cuadraba a la fuerza. Opcional: si no llega (prestamos
    // COP y la ruta de liquidacion) se conserva el comportamiento anterior.
    const copRecibidoNum = Math.max(0, Math.round(+montoCOPRecibido || 0));
    if (montoNum <= 0) throw new ClientError('El monto del abono debe ser mayor a 0');
    // Validacion bifurcada: al LIQUIDAR se acepta cubrir todo el capital pendiente (incluida la mora),
    // por eso se valida contra capitalPendienteLiq y NO contra saldoReal (que rebotaba el cobro de un
    // C+I con mora — showstopper). En un abono normal se mantiene la validacion contra saldoReal.
    if (liquidar) {
      if (montoNum > capitalPendienteLiq + 1) {
        throw new ClientError('El monto supera el capital pendiente ($' + capitalPendienteLiq.toLocaleString('es-CO') + ')');
      }
    } else if (Math.round(saldoReal - montoNum) < 0) {
      // v2.0.0 — defense-in-depth. El AbonoModal ya topa el monto en saldoAbonable (espejo exacto
      // de saldoReal), asi que esta rama solo se alcanza saltandose el frontend. El mensaje explica
      // POR QUE el tope es menor que el capital total y a que herramienta acudir, en vez del
      // criptico "El abono supera el saldo actual".
      const capMoraMsg = Math.max(0, capitalPendienteLiq - saldoReal);
      throw new ClientError('El abono supera el capital amortizable ($' + Math.round(saldoReal).toLocaleString('es-CO') + ').' +
        (capMoraMsg > 0
          ? ' Los $' + Math.round(capMoraMsg).toLocaleString('es-CO') + ' restantes son capital de cuotas En Mora: se cobran liquidando la deuda o pagando esas cuotas desde la pestaña Cobros.'
          : ''));
    }
    // En liquidacion el prestamo se salda por completo -> nuevoSaldo 0 (no hay recalculo de pendientes).
    const nuevoSaldo = liquidar ? 0 : Math.round(saldoReal - montoNum);

    // Un registro de abono se identifica por la regla canonica: id con '-ab-'.
    const regularConsumed = allPays.filter(p =>
      (p.estadoPago === 'Pagado' || p.estadoPago === 'En Mora') &&
      !esAbono(p)
    ).length;
    const maxExistingN = allPays.reduce((max, p) => Math.max(max, p.cuotaN), 0);

    const indefinido = loan.modalidad === 'Intereses';
    const esCapInt = loan.modalidad === 'Capital + Intereses';
    const remainingDefault = indefinido ? 3 : Math.max(0, (loan.plazoMeses || 12) - regularConsumed);
    const nextRegularN = regularConsumed + 1;
    const updatedLoan = Object.assign({}, loan, { montoCOP: nuevoSaldo });

    // Pre-computar TODO el cronograma nuevo (si aplica) ANTES de tocar BD.
    let nuevasCuotas = [];
    let nuevoPlazoMeses = null;     // null = no actualizar plazoMeses
    let nuevaCuotaFija = null;      // null = no actualizar; 0 = limpiar; >0 = persistir
    let logRecalc = '';

    // Congelado (post-4.1.6): un abono baja el capital, pero no hay cuotas por delante que reorganizar.
    if (loan.congeladoDesde && !liquidar && (recalcMode === 'modificarPlazo' || recalcMode === 'fijarCuota')) {
      throw new ClientError('Este crédito está congelado: descongélalo antes de cambiar el plazo o fijar la cuota. El abono a capital sí se puede registrar.');
    }
    if (nuevoSaldo > 0) {
      if (esCapInt && recalcMode === 'modificarPlazo') {
        const nuevoN = parseInt(recalcValor, 10);
        if (!nuevoN || nuevoN < 1) throw new ClientError('Número de cuotas inválido. Debe ser >= 1.');
        nuevasCuotas = buildSchedule(updatedLoan, nextRegularN, nuevoSaldo, nuevoN);
        nuevoPlazoMeses = regularConsumed + nuevoN;
        nuevaCuotaFija = 0; // limpiar (el usuario cambio de opinion)
        logRecalc = ' — plazo ajustado a ' + nuevoN + ' cuota' + (nuevoN > 1 ? 's' : '') + ' restantes (total: ' + nuevoPlazoMeses + ')';
      } else if (esCapInt && recalcMode === 'fijarCuota') {
        const cuotaDeseada = +recalcValor || 0;
        if (cuotaDeseada <= 0) throw new ClientError('Cuota inválida. Debe ser > 0.');
        const r = tasaPeriodo((loan.tasaMensual || 0) / 100, loan.frecuencia || 'Mensual');
        const interesPrimerPeriodo = nuevoSaldo * r;
        if (cuotaDeseada <= interesPrimerPeriodo) {
          throw new ClientError('La cuota debe ser mayor a $' + Math.round(interesPrimerPeriodo).toLocaleString('es-CO') +
            ' (intereses del primer periodo). Con $' + Math.round(cuotaDeseada).toLocaleString('es-CO') +
            ' nunca se saldaría la deuda.');
        }
        try {
          nuevasCuotas = buildScheduleFixedPMT(updatedLoan, nextRegularN, nuevoSaldo, cuotaDeseada);
        } catch (e) {
          throw new ClientError(e.message);
        }
        nuevoPlazoMeses = regularConsumed + nuevasCuotas.length;
        nuevaCuotaFija = Math.round(cuotaDeseada);
        logRecalc = ' — cuota fija $' + Math.round(cuotaDeseada).toLocaleString('es-CO') + ' x ' + nuevasCuotas.length + ' cuotas (total: ' + nuevoPlazoMeses + ')';
      } else {
        // Opcion 1 (default): mantener plazo, baja la cuota
        if (loan.cuotaFijaPactada && +loan.cuotaFijaPactada > 0) nuevaCuotaFija = 0; // limpia (cambio de opinion)
        if (remainingDefault > 0) {
          nuevasCuotas = buildSchedule(updatedLoan, nextRegularN, nuevoSaldo, remainingDefault);
        }
      }
    }

    // DURABILIDAD DE LO COBRADO: abajo se borran TODAS las cuotas Pendientes y se regeneran.
    // Si alguna llevaba un pago parcial encima, sin esto el registro del dinero se destruye
    // (el cliente pago y el sistema lo olvida). Se restaura sobre el cronograma en memoria,
    // antes de escribir. La guarda de huerfanos NO aplica cuando el prestamo queda saldado:
    // ahi el cronograma vacio es correcto y el parcial ya se conto en la liquidacion.
    const cobrosPrevAb = snapshotCobros(allPays.filter(p => !esAbono(p) && p.estadoPago === 'Pendiente'));
    if (nuevoSaldo > 0) abortarSiHuerfanos(nuevasCuotas, cobrosPrevAb);
    restaurarCobros(nuevasCuotas, cobrosPrevAb);

    // ── LIQUIDAR: LAS CUOTAS QUE YA TRAIAN DINERO (2026-12-10) ─────────────────
    // El deudor entrega el total de `computeLiquidacion`, que RESTA lo ya abonado en cuotas sin
    // saldar. Ese dinero ya entro (esta en el ledger `recibos` de su cuota, con su fecha), asi que la
    // liquidacion no puede volver a registrarlo ni hacerlo desaparecer. Antes pasaban las dos cosas:
    //   - una cuota VENCIDA con abono quedaba Pagada con el ledger viejo; como el ledger manda sobre
    //     `montoCOPRecibido`, lo que se pago por ella el dia de la liquidacion no se veia en "Cobros
    //     del mes", el Flujo de caja ni la Ganancia;
    //   - una cuota POR VENCER con abono se BORRABA con su ledger, y la fila del abono registraba como
    //     cobrado ese dia el capital entero (dinero que ya habia entrado antes).
    // Ahora: la vencida suma a su ledger lo que faltaba (`rem`), y la por vencer se cierra POR LO
    // ABONADO (la pieza del cierre forzoso y de la unificacion). Su abono cubre primero el interes que
    // la liquidacion SI cobra de esas cuotas (`intExtra`: el del mes en curso, la mora consolidada, la
    // carga de una unificacion); lo demas es capital, porque el interes de un periodo que no se cobra
    // no es interes. Lo que esas cuotas cierran sale de la fila del abono (`capCerrado`/`intCerrado`):
    // asi esa fila registra EXACTAMENTE lo que entra el dia de la liquidacion y el capital suma lo
    // prestado. Sin abonos encima, todo queda como antes.
    const cierresPend = [], cierresMora = [];
    let capCerrado = 0, intCerrado = 0, remHoy = 0, intRemHoy = 0;
    if (liquidar) {
      let intDisp = intExtraNum;
      const esUSDLiq = loan.moneda === 'USD' && loan.trmAcordada > 0;
      const gananciaPU = loan.modalidad === 'Pago Unico' ? Math.round(+loan.gananciaFija || 0) : 0;
      allPays.filter(p => !esAbono(p) && (p.estadoPago === 'Pendiente' || p.estadoPago === 'En Mora'))
        .sort((a, b) => a.cuotaN - b.cuotaN)
        .forEach(p => {
          const pp = Math.max(0, Math.round(+p.partialPaid || 0));
          let led; try { led = JSON.parse(p.recibos || '[]'); } catch (_) { led = []; }
          if (!Array.isArray(led)) led = [];
          const cajaLed = led.reduce((s, e) => s + (Math.round(+e.cop) || 0), 0);
          if (p.estadoPago === 'Pendiente') {
            if (pp <= 0) return;   // sin dinero encima: se borra con las demas, como siempre
            const i = Math.min(pp, Math.max(0, Math.round(+p.interesPeriodo || 0)), intDisp);
            intDisp -= i;
            const c = cuotaCerradaPorLoAbonado(p, i, 'Liquidación: se cerró por lo abonado');
            capCerrado += c.abonoCapital; intCerrado += i;
            cierresPend.push(Object.assign({ id: p.id }, c, {
              // Sin ledger (abono anterior a v1.11.4) el dinero se cuenta el dia de la liquidacion,
              // como lo contaba la fila del abono hasta ahora.
              fechaRecaudo: c.fechaRecaudo || fechaAb,
              montoCOPRecibido: led.length ? Math.round(+p.montoCOPRecibido || 0) : pp,
              partialPaid: pp, recibos: p.recibos || '[]',
            }));
            return;
          }
          // En Mora. En las modalidades de una sola cuota (Prestamo, Pago Unico) la limpieza de abajo
          // le pasa su capital a la fila del abono y la deja con la ganancia pactada: lo abonado cubre
          // esa ganancia y lo demas es capital que ya entro (sale de la fila del abono).
          let interes = Math.round(+p.interesPeriodo || 0), capital = Math.round(+p.abonoCapital || 0);
          let cuota = Math.round(+p.cuotaTotal || 0), saldoFinal = p.saldoFinal;
          if (esSingleCuota) {
            const i = Math.min(pp, gananciaPU);
            capital = pp - i; cuota = gananciaPU + capital; saldoFinal = 0;
            capCerrado += capital;
          }
          const rem = Math.max(0, cuota - pp);
          // Lo que entra hoy por esta cuota y cuanto de eso es interes (lo abonado cubrio primero el interes).
          remHoy += rem;
          intRemHoy += Math.max(0, (esSingleCuota ? gananciaPU : interes) - pp);
          let campos;
          if (led.length) {
            const ev = { fecha: fechaAb, cop: rem };
            if (esUSDLiq) ev.obl = rem;   // la deuda que extingue, como los pagos en dolares (post-4.1.4)
            campos = { recibos: JSON.stringify(rem > 0 ? led.concat([ev]) : led), montoCOPRecibido: cajaLed + rem, partialPaid: cuota };
          } else {
            // Sin ledger, lo de siempre: la cuota entera el dia de la liquidacion.
            campos = { recibos: p.recibos || '[]', montoCOPRecibido: cuota, partialPaid: pp };
          }
          cierresMora.push(Object.assign({ id: p.id, interesPeriodo: interes, abonoCapital: capital, cuotaTotal: cuota,
            saldoFinal: saldoFinal, fechaRecaudo: fechaAb, observaciones: p.observaciones || '' }, campos));
        });
    }

    // La fila del abono. v1.19.0 — al LIQUIDAR captura SOLO el capital pendiente NO en mora (=
    // saldoReal): el capital de las cuotas En Mora ya queda contabilizado al marcarlas Pagadas. Sin
    // esto el capital se contaria DOBLE y "capital recuperado" superaria el monto prestado. En
    // single-cuota (Prestamo/Pago Unico) saldoReal == montoNum. El interes del proximo mes (intExtra,
    // opcional) se registra como interesPeriodo del abono para que cuente como ingreso real.
    // 2026-12-10: menos lo que cierran por lo abonado las cuotas que ya traian dinero.
    const abonoCapReg = liquidar ? Math.max(0, Math.round(saldoReal) - capCerrado) : Math.round(montoNum);
    const abonoInt = liquidar ? Math.max(0, intExtraNum - intCerrado) : 0;

    // ── LO QUE ENTRA HOY AL LIQUIDAR, Y LO QUE LA VENTANA MOSTRO (2026-12-10) ──
    // `entraron` es la caja nueva de la liquidacion: lo que faltaba de las cuotas vencidas mas la fila
    // del abono. Es el TOTAL de la ventana (`computeLiquidacion`), por construccion; la suite
    // `liquidar` lo fija. Si la ventana manda lo que mostro (`esperado`) y no coincide, algo cambio en
    // el camino (otro cobro, otra condonacion): se rechaza sin escribir, como la unificacion.
    const esUSDLog = loan.moneda === 'USD' && loan.trmAcordada > 0;
    const plata = x => esUSDLog ? usdLog(x / loan.trmAcordada) : pesosLog(x);
    const entraron = remHoy + abonoCapReg + abonoInt;
    if (liquidar && esperado !== undefined && esperado !== null && String(esperado).trim() !== '' &&
        Math.round(+esperado) !== entraron) {
      throw new ClientError('El valor a liquidar cambió: la ventana mostraba ' + plata(+esperado) + ' y hoy son ' + plata(entraron) +
        '. Vuelve a abrir «Liquidar deuda» para ver el valor actualizado.', 409);
    }

    // ── FASE 2: ESCRITURA — la ejecuta mutacionAtomica dentro de UNA transaccion,
    // junto al INSERT del journal de undo y el activity_log. Todo o nada.
    // Post-4.1.7: en dolares, el mensaje dice los dolares que entrego el cliente, los pesos que entraron y el
    // saldo en dolares (antes: el capital y el saldo en pesos a la TRM pactada).
    const usdAbLog = loan.moneda === 'USD' && loan.trmAcordada > 0 ? Math.round((+montoUSD || 0) * 100) / 100 : 0;
    let logBase = usdAbLog > 0
      ? 'Registraste abono de ' + usdLog(usdAbLog) + ' (entraron ' + pesosLog(copRecibidoNum > 0 ? copRecibidoNum : montoNum) + ') a ' + loan.nombre
        + (nuevoSaldo <= 0 ? ' (SALDADO)' : ' — saldo: ' + usdLog(nuevoSaldo / loan.trmAcordada))
      : 'Registraste abono de $' + Math.round(montoNum).toLocaleString('es-CO') + ' a ' + loan.nombre + (nuevoSaldo <= 0 ? ' (SALDADO)' : ' — saldo: $' + Math.round(nuevoSaldo).toLocaleString('es-CO'));
    if (recalcMode === 'modificarPlazo' || recalcMode === 'fijarCuota') logBase += ' [recalc: ' + recalcMode + ']';
    // Liquidar (2026-12-10): una linea que dice que se liquido, cuanto entro y como se reparte, y lo que
    // se condono en el mismo paso (que no es caja).
    if (liquidar) {
      const intHoy = intRemHoy + abonoInt;
      // Con una condonacion, de que cuotas vencidas SI se cobro el interes (2026-12-23, Bug #108): las que
      // siguen En Mora con interes tras condonar en memoria. Una de C+I condonada entera sigue En Mora con
      // interes 0, asi que no cuenta.
      const cobradas = cond ? allPays.filter(p => p.estadoPago === 'En Mora' && !esAbono(p) && Math.round(p.interesPeriodo || 0) > 0)
        .map(p => p.cuotaN) : [];
      logBase = 'Liquidaste el préstamo de ' + loan.nombre + ': entraron ' + plata(entraron) + repartoLiquidacion(loan, entraron, intHoy) +
        (cobradas.length ? ' — cobraste los intereses vencidos de ' + (cobradas.length === 1 ? 'la cuota ' : 'las cuotas ') + listaCuotas(cobradas) : '') +
        (cond ? ' — condonaste ' + plata(cond.condonado) + ' de intereses (' + fraseCondonacion(cond.filas, plata) + ')' : '') +
        ' — SALDADO';
    }
    return {
      descripcion: logBase,
      // El abono (y la liquidacion) generan Recibo de Abono / Paz y Salvo automaticamente.
      afectaCaja: true,
      payload: Object.assign({ ok: true, nuevoSaldo: Math.max(0, nuevoSaldo) },
        liquidar ? { entraron: entraron, condonado: cond ? cond.condonado : 0 } : {}),
      aplicar: () => {
      // Condonar en el mismo paso: primero la condonacion (las mismas escrituras de /condonar-intereses);
      // despues la liquidacion cierra lo que quedo de esas cuotas.
      if (cond) aplicarCondonacion(req.params.id, cond.filas, cond.condonado, fechaAb, 'al liquidar');
      const abonoId = req.params.id + '-ab-' + Date.now();
      const fechaAbono = fechaAb;
      const cerrarFila = db.prepare("UPDATE payments SET estadoPago='Pagado', interesPeriodo=@interesPeriodo, abonoCapital=@abonoCapital, " +
        "cuotaTotal=@cuotaTotal, saldoFinal=@saldoFinal, fechaRecaudo=@fechaRecaudo, observaciones=@observaciones, " +
        "montoCOPRecibido=@montoCOPRecibido, partialPaid=@partialPaid, recibos=@recibos, paidAt=datetime('now','localtime') WHERE id=@id");
      // Liquidar: las cuotas por vencer con abono se cierran por lo abonado ANTES del DELETE (ver FASE 1).
      cierresPend.forEach(c => cerrarFila.run(c));
      // Solo borrar cuotas PENDIENTES; las cuotas En Mora permanecen intactas (deuda independiente)
      db.prepare("DELETE FROM payments WHERE prestamoId = ? AND estadoPago = 'Pendiente'").run(req.params.id);

      // Para Prestamo: actualizar cuotaTotal de cuotas En Mora al nuevo saldo
      // v1.10.0 fix housekeeping: tambien actualizar saldoInicial y abonoCapital para
      // que la cuota refleje correctamente el estado tras el abono. Sin este fix los
      // valores quedaban con el monto original e inflaban marginalmente el KPI de
      // "capital recuperado" cuando se pagaba la cuota en mora.
      if (loan.modalidad === 'Prestamo') {
        const moraRegulares = allPays.filter(p => p.estadoPago === 'En Mora' && !esAbono(p));
        const ns = Math.max(0, nuevoSaldo);
        moraRegulares.forEach(p => {
          db.prepare('UPDATE payments SET saldoInicial = ?, abonoCapital = ?, cuotaTotal = ?, saldoFinal = ? WHERE id = ?')
            .run(ns, ns, ns, 0, p.id);
        });
      }
      // v1.10.0 — Pago Unico: igual que Prestamo pero conservando la ganancia pactada
      // (cuotaTotal = capital restante + ganancia; abonoCapital solo el capital)
      if (loan.modalidad === 'Pago Unico') {
        const gPU2 = Math.round(+loan.gananciaFija || 0);
        const moraRegularesPU = allPays.filter(p => p.estadoPago === 'En Mora' && !esAbono(p));
        const nsPU = Math.max(0, nuevoSaldo);
        moraRegularesPU.forEach(p => {
          db.prepare('UPDATE payments SET saldoInicial = ?, abonoCapital = ?, cuotaTotal = ?, saldoFinal = ? WHERE id = ?')
            .run(nsPU, nsPU, nsPU + gPU2, 0, p.id);
        });
      }

      // Registrar el abono como cuota especial (`abonoCapReg` / `abonoInt`, ver FASE 1).
      // En liquidacion con saldoReal 0 y sin interes extra (todo el capital estaba en la mora) no hay
      // nada que registrar en un abono aparte -> se omite la fila (las cuotas mora ya lo capturan).
      const crearAbono = !liquidar || abonoCapReg > 0 || abonoInt > 0;
      if (crearAbono) {
        runPayment({
          id: abonoId,
          prestamoId: req.params.id,
          nombreCliente: loan.nombre,
          cuotaN: maxExistingN + 1,
          fechaPago: fechaAbono,
          saldoInicial: saldoReal,
          interesPeriodo: abonoInt,
          abonoCapital: abonoCapReg,
          cuotaTotal: abonoCapReg + abonoInt,
          saldoFinal: Math.max(0, nuevoSaldo),
          estadoPago: 'Pagado',
          fechaRecaudo: fechaAbono,
          observaciones: observaciones || 'Abono a capital',
          // v2.0.0 — caja real si el frontend la envia (USD: COP efectivamente recibidos, que
          // difieren del capital a TRM pactada); si no, el valor derivado de siempre.
          montoCOPRecibido: copRecibidoNum > 0 ? copRecibidoNum : (abonoCapReg + abonoInt),
          montoUSDRecibido: montoUSD ? Math.round(montoUSD * 100) / 100 : 0,
          partialPaid: 0,
          extraConsolidado: 0
        });
        db.prepare("UPDATE payments SET paidAt = datetime('now','localtime') WHERE id = ?").run(abonoId);
      }

      if (nuevoSaldo <= 0) {
        // Capital saldado
        if (liquidar) {
          // Las cuotas En Mora se saldan (capital + interes de esa cuota, el interes de mora cuenta como
          // cobrado). La que ya traia un abono suma a su ledger solo lo que faltaba (FASE 1).
          cierresMora.forEach(c => cerrarFila.run(c));
          db.prepare("UPDATE loans SET montoCOP = 0, estado = 'Finalizado', cuotaFijaPactada = 0 WHERE id = ?").run(req.params.id);
        } else {
          const moraRestante = db.prepare("SELECT COUNT(*) as c FROM payments WHERE prestamoId = ? AND estadoPago = 'En Mora'").get(req.params.id);
          if (moraRestante.c === 0) {
            db.prepare("UPDATE loans SET montoCOP = 0, estado = 'Finalizado', cuotaFijaPactada = 0 WHERE id = ?").run(req.params.id);
          } else {
            db.prepare("UPDATE loans SET montoCOP = 0 WHERE id = ?").run(req.params.id);
          }
        }
      } else {
        db.prepare('UPDATE loans SET montoCOP = ? WHERE id = ?').run(nuevoSaldo, req.params.id);
        if (nuevasCuotas.length > 0) insertSchedule(nuevasCuotas);
        if (nuevoPlazoMeses !== null) {
          db.prepare('UPDATE loans SET plazoMeses = ? WHERE id = ?').run(nuevoPlazoMeses, req.params.id);
        }
        if (nuevaCuotaFija !== null) {
          db.prepare('UPDATE loans SET cuotaFijaPactada = ? WHERE id = ?').run(nuevaCuotaFija, req.params.id);
        }
      }
      }
      };
    });
  });

  // ── API: Reestructurar Prestamo (sin abono) ──────────────────────────────
  // Permite recalcular el cronograma de cuotas FUTURAS sin necesidad de hacer un abono.
  // SOLO para modalidad Capital + Intereses. Cuotas Pagadas y En Mora NO se tocan.
  // Atomico: valida + computa todo antes de cualquier escritura.
  router.post('/api/loans/:id/reestructurar', (req, res) => {
    const { recalcMode, recalcValor } = req.body;
    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(req.params.id);
    if (!loan) return res.status(404).json({ error: 'No encontrado' });
    return mutacionAtomica(req, res, { accion: 'reestructuracion', endpoint: 'POST /api/loans/:id/reestructurar', scopeTipo: 'loan', scopeId: req.params.id }, () => {
    if (loan.estado !== 'Activo') throw new ClientError('Solo se pueden reestructurar préstamos activos');
    if (loan.modalidad !== 'Capital + Intereses') throw new ClientError('La reestructuración solo aplica para préstamos de Capital + Intereses');
    if (loan.congeladoDesde) throw new ClientError('Este crédito está congelado: descongélalo antes de reestructurarlo.');
    if (recalcMode !== 'modificarPlazo' && recalcMode !== 'fijarCuota') {
      throw new ClientError('Modo de recálculo inválido. Debe ser "modificarPlazo" o "fijarCuota".');
    }

    // ── FASE 1: LECTURA + VALIDACION (sin escrituras) ────────────────────────
    const allPays = db.prepare('SELECT * FROM payments WHERE prestamoId = ? ORDER BY cuotaN').all(req.params.id);

    const originalCOP = loan.moneda === 'USD' ? Math.round(loan.montoOrigen * loan.trmAcordada) : Math.round(loan.montoOrigen);
    // v1.12.x FIX (bug de mora): incluir el capital de las cuotas EN MORA (deuda independiente),
    // simetrico con regularConsumed (cuenta Pagadas + Mora). Regla canonica '-ab-' (endpoint
    // gated a Capital + Intereses, asi que Prestamo/Pago Unico no llegan aqui).
    const todoCapPagado = allPays.filter(p =>
      p.estadoPago === 'Pagado' ||
      (p.estadoPago === 'En Mora' && !esAbono(p))
    ).reduce((s, p) => s + p.abonoCapital, 0);
    const saldoReal = Math.max(0, originalCOP - todoCapPagado);
    if (saldoReal <= 0) throw new ClientError('El préstamo no tiene saldo de capital pendiente para reestructurar');

    const regularConsumed = allPays.filter(p =>
      (p.estadoPago === 'Pagado' || p.estadoPago === 'En Mora') &&
      !esAbono(p)
    ).length;
    const nextRegularN = regularConsumed + 1;
    const updatedLoan = Object.assign({}, loan, { montoCOP: saldoReal });

    let nuevasCuotas = [];
    let nuevoPlazoMeses;
    let nuevaCuotaFija; // 0 = limpiar, >0 = persistir
    let logRecalc;

    if (recalcMode === 'modificarPlazo') {
      const nuevoN = parseInt(recalcValor, 10);
      if (!nuevoN || nuevoN < 1) throw new ClientError('Número de cuotas inválido. Debe ser >= 1.');
      nuevasCuotas = buildSchedule(updatedLoan, nextRegularN, saldoReal, nuevoN);
      nuevoPlazoMeses = regularConsumed + nuevoN;
      nuevaCuotaFija = 0;
      logRecalc = ' — plazo ajustado a ' + nuevoN + ' cuota' + (nuevoN > 1 ? 's' : '') + ' restantes (total: ' + nuevoPlazoMeses + ')';
    } else {
      // fijarCuota
      const cuotaDeseada = +recalcValor || 0;
      if (cuotaDeseada <= 0) throw new ClientError('Cuota inválida. Debe ser > 0.');
      const r = tasaPeriodo((loan.tasaMensual || 0) / 100, loan.frecuencia || 'Mensual');
      const interesPrimerPeriodo = saldoReal * r;
      if (cuotaDeseada <= interesPrimerPeriodo) {
        throw new ClientError('La cuota debe ser mayor a $' + Math.round(interesPrimerPeriodo).toLocaleString('es-CO') +
          ' (intereses del primer periodo). Con $' + Math.round(cuotaDeseada).toLocaleString('es-CO') +
          ' nunca se saldaría la deuda.');
      }
      try {
        nuevasCuotas = buildScheduleFixedPMT(updatedLoan, nextRegularN, saldoReal, cuotaDeseada);
      } catch (e) {
        throw new ClientError(e.message);
      }
      nuevoPlazoMeses = regularConsumed + nuevasCuotas.length;
      nuevaCuotaFija = Math.round(cuotaDeseada);
      logRecalc = ' — cuota fija $' + Math.round(cuotaDeseada).toLocaleString('es-CO') + ' x ' + nuevasCuotas.length + ' cuotas (total: ' + nuevoPlazoMeses + ')';
    }

    // DURABILIDAD DE LO COBRADO (ver /abono): las Pendientes se borran y se regeneran; sin este
    // snapshot un pago parcial en curso desapareceria. Aqui el plazo PUEDE acortarse, asi que la
    // guarda de huerfanos es especialmente pertinente: si la cuota que llevaba dinero ya no
    // existe en el cronograma nuevo, se aborta con 4xx y la BD queda intacta.
    const cobrosPrevRe = snapshotCobros(allPays.filter(p => !esAbono(p) && p.estadoPago === 'Pendiente'));
    abortarSiHuerfanos(nuevasCuotas, cobrosPrevRe);
    restaurarCobros(nuevasCuotas, cobrosPrevRe);

    // ── FASE 2: ESCRITURA — la ejecuta mutacionAtomica dentro de UNA transaccion.
    return {
      descripcion: 'Reestructuraste ' + loan.nombre + logRecalc,
      payload: { ok: true, nuevasCuotas: nuevasCuotas.length, nuevoPlazoMeses, cuotaFijaPactada: nuevaCuotaFija },
      aplicar: () => {
        // Borrar cuotas Pendientes (regulares, no abonos). Mora y Pagadas intactas.
        db.prepare("DELETE FROM payments WHERE prestamoId = ? AND estadoPago = 'Pendiente' AND id NOT LIKE '%-ab-%'").run(req.params.id);
        insertSchedule(nuevasCuotas);
        db.prepare('UPDATE loans SET plazoMeses = ?, cuotaFijaPactada = ? WHERE id = ?').run(nuevoPlazoMeses, nuevaCuotaFija, req.params.id);
      }
    };
    });
  });

  // ── API: Cierre Forzoso ───────────────────────────────────────────────────
  // Marca el préstamo como 'Cancelado' (cierre con pérdidas), guarda snapshot
  // de capital pendiente + intereses en mora, y borra las cuotas restantes.
  // ── API: CORTE de un credito de interes diario ────────────────────────────
  // El unico evento economico de un credito abierto. Materializa UNA fila '-ct-'
  // con lo que el cliente entrego: intereses devengados y/o abono a capital.
  //
  // Es el equivalente de /abono + PUT /payments para esta modalidad, y sustituye a
  // los dos: /abono crea filas '-ab-' que `devengoDiario` NO mira, asi que usarlo
  // aqui bajaria el capital sin que el motor se enterara — el devengo seguiria
  // corriendo sobre la base vieja. Por eso /abono lo rechaza explicitamente.
  //
  // Atomico via `mutacionAtomica`: FASE 1 valida y computa TODO (lanzando
  // ClientError -> 4xx con la BD intacta), FASE 2 escribe dentro de la transaccion
  // junto al journal de undo.
  // ── EL CORTE DE UN CREDITO ABIERTO: UNA SOLA IMPLEMENTACION ─────────────────
  // Lo registran /corte y la liquidacion de un credito abierto (/abono con `liquidar`, 2026-12-10).
  // `dev` es el devengo a la fecha del corte (lo usa quien valida antes de armar la fila).
  function armarCorte(loan, cortes, dev, fechaCorte, intPagado, abonoCap, observaciones, montoCOPRecibido, montoUSDRecibido) {
    const n = cortes.reduce((m, c) => Math.max(m, c.cuotaN), 0) + 1;
    const total = intPagado + abonoCap;
    // Caja REAL. En COP coincide con la composicion; en USD puede diferir por la TRM
    // del dia (misma doctrina del Bug #37: el capital se mide a TRM pactada, la caja
    // es lo que de verdad entro). Si el cliente no la envia, se deriva.
    const cajaCOP = Math.round(+montoCOPRecibido) > 0 ? Math.round(+montoCOPRecibido) : total;
    const filaCorte = {
      id: `${loan.id}-ct-${n}`,
      prestamoId: loan.id,
      nombreCliente: loan.nombre,
      cuotaN: n,
      fechaPago: fechaCorte,
      saldoInicial: dev.capitalVivo,
      interesPeriodo: intPagado,
      abonoCapital: abonoCap,
      cuotaTotal: total,
      saldoFinal: Math.max(0, dev.capitalVivo - abonoCap),
      // Un corte nace 'Pagado' y no vuelve a cambiar (invariante I1). Es lo que lo
      // deja fuera de la auto-mora, que filtra por 'Pendiente'.
      estadoPago: 'Pagado',
      fechaRecaudo: fechaCorte,
      observaciones: observaciones || '',
      montoCOPRecibido: cajaCOP,
      montoUSDRecibido: montoUSDRecibido ? Math.round(+montoUSDRecibido * 100) / 100 : 0,
      // partialPaid = cuotaTotal: el corte esta saldado por definicion. Sin esto,
      // `pendCuota` lo mostraria como si se debiera entero.
      partialPaid: total,
      extraConsolidado: 0,
      // Ledger SIEMPRE escrito (invariante I5): asi `cobrosDe` usa el ledger y nunca
      // el fallback, y el evento entra en "Cobros del Mes" con su fecha real.
      recibos: JSON.stringify([{ fecha: fechaCorte, cop: cajaCOP }]),
    };

    // Estado DESPUES del corte, derivado del mismo motor (no una cuenta aparte).
    const devPost = devengoDiario(loan, cortes.concat([filaCorte]), fechaCorte);
    // ── CIERRE ESTRICTO ─────────────────────────────────────────────────────
    // Un credito abierto solo se salda si NO queda capital NI interes devengado.
    // Con capital 0 pero interes pendiente el credito sigue vivo: ese interes se
    // debe y hay que poder cobrarlo. Y con interes 0 pero capital vivo, obviamente.
    const saldado = devPost.capitalVivo === 0 && devPost.interesPendiente === 0;

    return { filaCorte, devPost, saldado, n, total };
  }
  // La fecha de un corte: valida, no futura, no antes del inicio ni del ultimo corte.
  function fechaDeCorte(loan, fecha, cortes) {
    const fechaCorte = fecha || hoyStr();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fechaCorte))) throw new ClientError('Fecha inválida: se espera YYYY-MM-DD');
    if (fechaCorte > hoyStr()) throw new ClientError('No se puede registrar un corte con fecha futura: devengaría intereses aún no causados');
    if (fechaCorte < loan.fechaInicio) throw new ClientError('El corte no puede ser anterior al inicio del crédito (' + loan.fechaInicio + ')');
    const ultimaFecha = cortes.length ? cortes[cortes.length - 1].fechaPago : loan.fechaInicio;
    // Se permite el MISMO dia (tramo de 0 dias, sin interes: es el caso de dos
    // movimientos en una jornada), pero nunca antes: retroceder partiria los tramos
    // y haria que un periodo ya liquidado se recalculara sobre otra base.
    if (fechaCorte < ultimaFecha) {
      throw new ClientError('El corte no puede ser anterior al último registrado (' + ultimaFecha + ')');
    }
    return fechaCorte;
  }
  function aplicarCorte(loan, filaCorte, devPost, saldado) {
    runPayment(filaCorte);
    db.prepare("UPDATE payments SET paidAt = datetime('now','localtime') WHERE id = ?").run(filaCorte.id);
    // El cache queda derivado del motor, nunca calculado aqui: una sola formula.
    db.prepare('UPDATE loans SET montoCOP = ?, fechaUltimoCorte = ?, interesAcumuladoPend = ? WHERE id = ?')
      .run(devPost.capitalVivo, devPost.cache.fechaUltimoCorte, devPost.cache.interesAcumuladoPend, loan.id);
    if (saldado) {
      db.prepare("UPDATE loans SET estado = 'Finalizado' WHERE id = ? AND estado = 'Activo'").run(loan.id);
    }
  }

  router.post('/api/loans/:id/corte', (req, res) => {
    const { fecha, interesPagado, abonoCapital, observaciones, montoCOPRecibido, montoUSDRecibido } = req.body;
    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(req.params.id);
    if (!loan) return res.status(404).json({ error: 'No encontrado' });
    // `accion` describe el evento en el journal; `logTipo` es lo que ve el Historial.
    // Se reusa 'pago' A PROPOSITO: `tipo` alimenta tipoIcon/tipoColor/tipoLabel del
    // frontend, que solo conoce 10 valores — meter uno nuevo aqui lo dejaria sin
    // icono ni color hasta la etapa de UI. Y un corte ES un cobro.
    return mutacionAtomica(req, res, { accion: 'corte', logTipo: 'pago', endpoint: 'POST /api/loans/:id/corte', scopeTipo: 'loan', scopeId: req.params.id }, () => {
      // ── FASE 1: LECTURA + VALIDACION + COMPUTO (sin escrituras) ─────────────
      if (loan.modalidad !== MODALIDAD_DIARIA) {
        throw new ClientError('Los cortes solo aplican a créditos de ' + MODALIDAD_DIARIA + ' (este es ' + loan.modalidad + ').');
      }
      if (loan.estado !== 'Activo') throw new ClientError('Solo se pueden registrar cortes en créditos activos');

      const cortes = cortesDe(req.params.id);
      const fechaCorte = fechaDeCorte(loan, fecha, cortes);

      const dev = devengoDiario(loan, cortes, fechaCorte);
      const intPagado = Math.round(+interesPagado || 0);
      const abonoCap  = Math.round(+abonoCapital  || 0);
      if (intPagado < 0 || abonoCap < 0) throw new ClientError('Los montos no pueden ser negativos');
      if (intPagado === 0 && abonoCap === 0) {
        throw new ClientError('El corte debe registrar algo: intereses, abono a capital, o ambos');
      }
      // Cobrar mas interes del devengado no es un pago anticipado: no hay periodo
      // futuro que cubrir en un credito sin cronograma. Se rechaza en vez de dejar
      // que `devengoDiario` lo clampe a 0 y el excedente desaparezca sin rastro.
      if (intPagado > dev.interesPendiente) {
        throw new ClientError('El interés cobrado ($' + intPagado.toLocaleString('es-CO') + ') supera el devengado a la fecha ($' +
          dev.interesPendiente.toLocaleString('es-CO') + ' al ' + fechaCorte + ').');
      }
      if (abonoCap > dev.capitalVivo) {
        throw new ClientError('El abono ($' + abonoCap.toLocaleString('es-CO') + ') supera el capital vivo ($' +
          dev.capitalVivo.toLocaleString('es-CO') + ').');
      }

      const { filaCorte, devPost, saldado, n, total } = armarCorte(loan, cortes, dev, fechaCorte, intPagado, abonoCap,
        observaciones, montoCOPRecibido, montoUSDRecibido);

      const partes = [];
      if (intPagado > 0) partes.push('intereses $' + intPagado.toLocaleString('es-CO'));
      if (abonoCap  > 0) partes.push('abono a capital $' + abonoCap.toLocaleString('es-CO'));

      return {
        descripcion: 'Corte de interés diario: ' + loan.nombre + ' — ' + partes.join(' + ') +
          ' (' + fechaCorte + ')' + (saldado ? ' — crédito SALDADO' : ''),
        afectaCaja: true,   // siempre entra dinero: el corte no existe sin movimiento
        payload: {
          ok: true,
          corte: { id: filaCorte.id, n: n, fecha: fechaCorte, interesPagado: intPagado, abonoCapital: abonoCap, total: total },
          antes:   { capitalVivo: dev.capitalVivo,     interesPendiente: dev.interesPendiente,     diasDevengados: dev.diasActivosDesdeUltimoCorte },
          despues: { capitalVivo: devPost.capitalVivo, interesPendiente: devPost.interesPendiente },
          saldado: saldado,
        },
        aplicar: () => aplicarCorte(loan, filaCorte, devPost, saldado),
      };
    });
  });

  router.post('/api/loans/:id/force-close', (req, res) => {
    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(req.params.id);
    if (!loan) return res.status(404).json({ error: 'No encontrado' });
    // ATOMICO desde "La Bestia": antes el DELETE y el UPDATE iban sueltos (sin transaccion),
    // asi que un fallo entre ambos dejaba el cronograma borrado con el prestamo aun Activo.
    return mutacionAtomica(req, res, { accion: 'cierre', endpoint: 'POST /api/loans/:id/force-close', scopeTipo: 'loan', scopeId: req.params.id }, () => {
      if (loan.estado !== 'Activo') throw new ClientError('Solo se pueden cerrar préstamos activos');

      const allPays = db.prepare('SELECT * FROM payments WHERE prestamoId = ?').all(req.params.id);
      const originalCOP = loan.moneda === 'USD' ? Math.round(loan.montoOrigen * loan.trmAcordada) : Math.round(loan.montoOrigen);
      // post-4.0.0: una cuota sin saldar que ya traia dinero encima NO se borra (se perdia su
      // ledger de caja: Cobros del mes, Flujo de caja y Ganancia bajaban por plata que SI entro).
      // Se cierra como Pagada POR LO ABONADO, con el mismo reparto que la app ya mostraba
      // (`imputarCobros`: primero el interes de esa cuota, luego su capital). Asi la perdida que
      // se registra es la NETA de ese dinero.
      const conAbono = allPays.filter(p => (p.estadoPago === 'Pendiente' || p.estadoPago === 'En Mora') && !esAbono(p) && (+p.partialPaid || 0) > 0);
      const cierres = conAbono.map(p => ({ id: p.id, mora: p.estadoPago === 'En Mora', interesCuota: p.interesPeriodo,
        campos: cuotaCerradaPorLoAbonado(p, p.interesPeriodo, 'Cierre forzoso: se cerró por lo abonado') }));
      const todoCapPagado = allPays.filter(p => p.estadoPago === 'Pagado').reduce((s, p) => s + p.abonoCapital, 0) +
        cierres.reduce((s, c) => s + c.campos.abonoCapital, 0);
      const capitalPerdido = Math.max(0, Math.round(originalCOP - todoCapPagado));
      // Intereses que se dan por perdidos. En las 4 modalidades con cronograma son los
      // de las cuotas En Mora (menos lo que sus abonos ya cubrieron). Un credito abierto NO
      // TIENE cuotas En Mora —su interes vive devengado, no materializado—, asi que por esa
      // via el cierre forzoso reportaria $0 de interes perdido y la "Perdida total" de
      // Rendimiento saldria corta justo en lo que el producto genera. Se toma del motor.
      // Si el prestamo nacio de una unificacion, los intereses trasladados que aun no se
      // cobraban (su carga en cuotas Pendientes) tambien se pierden.
      const cargaPend = Math.max(0, Math.round(+loan.cargaTrasladada || 0) - allPays
        .filter(p => !esAbono(p) && (p.estadoPago === 'Pagado' || p.estadoPago === 'En Mora'))
        .reduce((s, p) => s + Math.round(+p.cargaTrasladada || 0), 0));
      const interesesPerdidos = loan.modalidad === MODALIDAD_DIARIA
        ? devengoDiario(loan, cortesDe(req.params.id), hoyStr()).interesPendiente
        : Math.max(0, Math.round(allPays
            .filter(p => p.estadoPago === 'En Mora' && !esAbono(p))
            .reduce((s, p) => s + p.interesPeriodo, 0) -
            cierres.filter(c => c.mora).reduce((s, c) => s + c.campos.interesPeriodo, 0)) + cargaPend);
      const totalPerdido = capitalPerdido + interesesPerdidos;

      return {
        descripcion: 'Cerraste a la fuerza el préstamo de ' + loan.nombre + ' — pérdida: $' + totalPerdido.toLocaleString('es-CO') + ' (capital $' + capitalPerdido.toLocaleString('es-CO') + ' + intereses mora $' + interesesPerdidos.toLocaleString('es-CO') + ')',
        payload: { ok: true, capitalPerdido: capitalPerdido, interesesPerdidos: interesesPerdidos, totalPerdido: totalPerdido },
        aplicar: () => {
          const cerrar = db.prepare("UPDATE payments SET estadoPago=@estadoPago, interesPeriodo=@interesPeriodo, abonoCapital=@abonoCapital, " +
            "cuotaTotal=@cuotaTotal, saldoFinal=@saldoFinal, fechaRecaudo=@fechaRecaudo, observaciones=@observaciones, paidAt=datetime('now','localtime') WHERE id=@id");
          cierres.forEach(c => cerrar.run(Object.assign({ id: c.id }, c.campos)));
          db.prepare("DELETE FROM payments WHERE prestamoId = ? AND estadoPago IN ('Pendiente', 'En Mora')").run(req.params.id);
          db.prepare("UPDATE loans SET estado = 'Cancelado', capitalPerdido = ?, interesesPerdidos = ?, montoCOP = 0, cuotaFijaPactada = 0 WHERE id = ?")
            .run(capitalPerdido, interesesPerdidos, req.params.id);
        }
      };
    });
  });

  // ── API: Condonar intereses ───────────────────────────────────────────────
  // "Devuelveme el capital y te perdono los intereses". Hasta ahora ese acuerdo no
  // tenia herramienta y los tres caminos disponibles mentian de formas distintas:
  //   - Liquidar    -> FABRICA CAJA: registra como recibido el interes que se perdono
  //                    (medido: $4.800.000 declarados por $3.000.000 que entraron),
  //                    inflando "Cobros del Mes" y "Ganancias" a la vez.
  //   - Abono puro  -> deja las cuotas En Mora vivas: el credito nunca cierra.
  //   - Abono + cierre forzoso -> da los numeros exactos, pero marca 'Cancelado', que
  //                    Rendimiento pinta como "Perdida total" aunque se haya recuperado
  //                    el 100% del capital.
  //
  // LA IDEA: esto MODIFICA LA OBLIGACION, no registra un pago. Pone `interesPeriodo`
  // en 0 y baja `cuotaTotal` al capital de las cuotas En Mora. Despues de eso el motor
  // existente funciona SIN casos especiales: el deudor paga el capital por la via
  // normal (el cobro en cascada) y el credito cierra como 'Finalizado' por la rama de
  // /abono, no por un cierre forzoso. Por eso `afectaCaja: false` y por eso este
  // endpoint NO cierra nada por su cuenta (salvo que ya no quede nada que deber).
  //
  // SOLO LAS CUOTAS EN MORA. Las Pendientes las REGENERA `/recalculate` con el interes
  // de vuelta, asi que condonarlas no sobreviviria al siguiente arranque. Las En Mora
  // son las unicas que las 5 rutas que regeneran preservan, y por eso son el unico
  // sitio donde una condonacion es DURABLE. Condonar interes futuro es otro mecanismo
  // (bajar la tasa) y otro sprint.
  //
  // Excluye `Prestamo` (0%: no hay nada que condonar) y `Pago Unico`, cuya ganancia
  // pactada vive ADEMAS en la columna `loans.gananciaFija`: anular el `interesPeriodo`
  // de la cuota dejaria las dos fuentes contradiciendose.
  //
  // MONTO ESCRITO (post-4.1.5, aprobado por el PO sobre un prototipo): ademas de elegir
  // cuotas se puede mandar `monto` (pesos). Se reparte de la cuota MAS VIEJA a la mas nueva
  // entre las elegidas; la ultima a la que llega puede quedar condonada EN PARTE y sigue En
  // Mora por lo que falta. Cada cuota guarda lo condonado en `payments.interesCondonado`. El
  // reparto tiene su espejo en `planCondonacion` (dominio.js), que es lo que el modal muestra.
  // ══ CONGELAR / DESCONGELAR (post-4.1.6, aprobado por el PO sobre una maqueta) ══════════════
  // El prestamo sigue Activo: lo vencido se sigue debiendo y se cobra, se condona y se liquida;
  // desde la fecha del congelamiento no corren intereses ni nacen cuotas, hasta descongelarlo a
  // mano. Se guarda la DECISION en `congelamientos` y el motor la aplica (engine.js, "CONGELAR
  // PRESTAMO"), asi que todas las rutas que rehacen cuotas la respetan solas. Sin caja.
  // Credito abierto (Fase 2): no hay cuotas; `devengoDiario` no devenga en los dias congelados.
  // Lo devengado hasta el congelamiento se conserva (se cobra con un corte o se condona).
  const CONGELABLES = ['Intereses', 'Capital + Intereses', MODALIDAD_DIARIA];
  const ymdLocal = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const pesosC = x => '$' + Math.round(x).toLocaleString('es-CO');
  const MESES_C = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const fechaC = iso => { const p = String(iso).split('-'); return (+p[2]) + ' de ' + MESES_C[+p[1] - 1] + ' de ' + p[0]; };

  // Rehace las cuotas Pendientes de un prestamo con el motor: el mismo computo de `/recalculate`
  // (lo pagado y lo vencido quedan; el dinero de las Pendientes se restaura), para que lo que
  // escribe congelar o descongelar sea exactamente lo que el arranque volveria a generar.
  function rehacerPendientes(loanN, pays) {
    const regs = pays.filter(p => !esAbono(p));
    const fijas = regs.filter(p => p.estadoPago === 'Pagado' || p.estadoPago === 'En Mora');
    const pend = regs.filter(p => p.estadoPago === 'Pendiente');
    const map = snapshotCobros(pend);
    const consumidas = fijas.length, nextN = consumidas + 1;
    const orig = loanN.moneda === 'USD' ? Math.round(loanN.montoOrigen * loanN.trmAcordada) : Math.round(loanN.montoOrigen);
    const capAbonos = pays.filter(p => esAbono(p) && p.estadoPago === 'Pagado').reduce((s, p) => s + p.abonoCapital, 0);
    const capCuotas = fijas.reduce((s, p) => s + p.abonoCapital, 0);
    const saldo = Math.max(0, orig - capAbonos - capCuotas);
    let schedule = [];
    if (saldo > 0) {
      const cuotaFija = Math.round(+loanN.cuotaFijaPactada || 0);
      if (cuotaFija > 0 && loanN.modalidad === 'Capital + Intereses') {
        try { schedule = buildScheduleFixedPMT(loanN, nextN, saldo, cuotaFija); }
        catch (e) { const rem = Math.max(0, (loanN.plazoMeses || 12) - consumidas); if (rem > 0) schedule = buildSchedule(loanN, nextN, saldo, rem); }
      } else {
        const rem = loanN.modalidad === 'Intereses'
          ? Math.max(0, cuotasHastaHoy(inicioCuenta(loanN), nextN, 3, loanN.frecuencia || 'Mensual', esQuincenaCal(loanN)))
          : Math.max(0, (loanN.plazoMeses || 12) - consumidas);
        if (rem > 0) schedule = buildSchedule(loanN, nextN, saldo, rem);
      }
    }
    abortarSiHuerfanos(schedule, map);   // ClientError -> 4xx, BD intacta
    restaurarCobros(schedule, map);
    return { schedule, borrar: pend.map(p => p.id) };
  }

  // El primer dia de pago DESPUES de `desde`: el mismo dia del mes de siempre (Mensual), o un
  // periodo despues (Semanal y Quincenal).
  function siguientePagoTras(loan, desde) {
    const freq = loan.frecuencia || 'Mensual';
    if (freq === 'Semanal') return sumarDias(desde, 7);
    // Bloque 5: en la quincena de calendario, la siguiente fecha de cobro del prestamo.
    if (freq === 'Quincenal' && esQuincenaCal(loan)) return getPayDate(desde, 1, +loan.diaPago || +String(loan.fechaInicio).slice(8, 10), freq, true);
    if (freq === 'Quincenal') return sumarDias(desde, 14);
    const dia = +loan.diaPago || +String(loan.fechaInicio).slice(8, 10);
    const d = new Date(desde + 'T12:00:00');
    for (let k = 0; k < 2; k++) {
      const c = new Date(d.getFullYear(), d.getMonth() + k, 1, 12);
      c.setDate(Math.min(dia, new Date(c.getFullYear(), c.getMonth() + 1, 0).getDate()));
      const iso = ymdLocal(c);
      if (iso > desde) return iso;
    }
    return sumarDias(desde, 30);
  }

  // ── El credito abierto (Fase 2) ──
  // No hay cuota en curso ni cronograma: congelar solo guarda la decision, y el motor deja de
  // devengar desde ese dia. El tramo abierto se parte en el congelamiento: lo corrido antes se
  // debe (y se cobra con un corte o se condona); lo de despues no existe.
  function ultimoCorteDe(loan) {
    const cortes = cortesDe(loan.id);
    return { cortes, fecha: cortes.length ? cortes[cortes.length - 1].fechaPago : loan.fechaInicio };
  }
  function congelarDiario(loan, F, perdonar, observaciones) {
    if (perdonar) {
      throw new ClientError('En un crédito abierto lo devengado hasta el congelamiento se conserva y se sigue debiendo: ' +
        'para perdonarlo usa «Condonar intereses».');
    }
    const u = ultimoCorteDe(loan);
    if (F < u.fecha) {
      throw new ClientError('Congela desde el ' + fechaC(u.fecha) + ' o después: ' +
        (u.cortes.length ? 'ese día se registró el último corte.' : 'ese día empezó el crédito.'));
    }
    const dev = devengoDiario(loan, u.cortes, F);
    if (dev.capitalVivo <= 0) throw new ClientError('Este crédito ya no tiene capital vivo: no corre interés que congelar.');
    // `devengado`: lo que se debia al congelar (informativo: un corte o una condonacion lo cambian).
    const registro = { desde: F, hasta: null, cuotaN: null, fecha: null, inicio: u.fecha, dias: dev.diasActivosDesdeUltimoCorte,
      interes: 0, devengado: dev.interesPendiente, perdona: false, cuotaAntes: 0 };
    const historial = congelamientosDe(loan).concat([registro]);
    const nota = String(observaciones || '').trim();
    return {
      descripcion: 'Congelaste el crédito abierto de ' + loan.nombre + ' desde el ' + fechaC(F) + ' — el interés deja de correr; ' +
        'lo devengado hasta ese día (' + pesosC(dev.interesPendiente) + ') se sigue debiendo' + (nota ? ' (' + nota + ')' : ''),
      afectaCaja: false,
      payload: { ok: true, congeladoDesde: F, cierre: null, quitadas: 0, perdona: false, devengado: dev.interesPendiente },
      aplicar: () => {
        db.prepare('UPDATE loans SET congeladoDesde = ?, congelamientos = ? WHERE id = ?').run(F, JSON.stringify(historial), loan.id);
      },
    };
  }
  function descongelarDiario(loan, abierto, D, observaciones) {
    const u = ultimoCorteDe(loan);
    if (D < u.fecha) throw new ClientError('No se puede descongelar antes del ' + fechaC(u.fecha) + ', el día del último corte.');
    const historial = congelamientosDe(loan).map((c, k, a) => k === a.length - 1 ? Object.assign({}, c, { hasta: D, primerPago: null }) : c);
    const dev = devengoDiario(loan, u.cortes, D);
    const porDia = Math.round(interesDeTramo(dev.capitalVivo, +loan.tasaMensual || 0, 30) / 30);
    const diasCong = diasEntre(abierto.desde, D);
    const nota = String(observaciones || '').trim();
    return {
      descripcion: 'Descongelaste el crédito abierto de ' + loan.nombre + ' el ' + fechaC(D) + ' (estuvo congelado ' + diasCong + ' día' + (diasCong === 1 ? '' : 's') +
        ') — el interés vuelve a correr desde ese día (' + pesosC(porDia) + ' por día)' + (nota ? ' (' + nota + ')' : ''),
      afectaCaja: false,
      payload: { ok: true, desde: D, primerPago: null, diasCongelado: diasCong, interesDia: porDia, primera: null },
      aplicar: () => {
        db.prepare('UPDATE loans SET congeladoDesde = NULL, congelamientos = ? WHERE id = ?').run(JSON.stringify(historial), loan.id);
      },
    };
  }

  router.post('/api/loans/:id/congelar', (req, res) => {
    const { desde, perdonar, observaciones } = req.body || {};
    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(req.params.id);
    if (!loan) return res.status(404).json({ error: 'No encontrado' });
    return mutacionAtomica(req, res, { accion: 'congelar', endpoint: 'POST /api/loans/:id/congelar', scopeTipo: 'loan', scopeId: req.params.id }, () => {
      // ── FASE 1: lectura + validacion + computo, sin escribir ──
      if (loan.estado !== 'Activo') throw new ClientError('Solo se congela un crédito activo (este está ' + loan.estado + ').');
      if (CONGELABLES.indexOf(loan.modalidad) === -1) {
        throw new ClientError('Un crédito ' + (loan.modalidad === 'Prestamo' ? 'sin intereses' : 'de pago único') + ' no genera intereses por período: no hay nada que congelar.');
      }
      if (loan.congeladoDesde) throw new ClientError('Este crédito ya está congelado desde el ' + fechaC(loan.congeladoDesde) + '.');
      const hoy = hoyStr();
      const F = desde ? String(desde) : hoy;
      if (!fechaValida(F)) throw new ClientError('La fecha del congelamiento no es válida.');
      if (F > hoy) throw new ClientError('No se puede congelar con una fecha futura: congela el día en que empieza.');
      if (loan.modalidad === MODALIDAD_DIARIA) return congelarDiario(loan, F, perdonar, observaciones);
      const pays = db.prepare('SELECT * FROM payments WHERE prestamoId = ?').all(req.params.id);
      const regs = pays.filter(esCuotaRegular).sort((a, b) => a.cuotaN - b.cuotaN);
      // La cuota EN CURSO: la primera por vencer despues del congelamiento.
      const curso = regs.find(p => p.estadoPago === 'Pendiente' && p.fechaPago > F);
      if (!curso) throw new ClientError('Este crédito no tiene cuotas por vencer: no hay intereses que congelar.');
      // Donde empezo su periodo: la transitoria (primer pago, cambio de dia, reactivacion) o la cuota anterior.
      const prev = regs.filter(p => p.cuotaN < curso.cuotaN).pop();
      const esTrans = +loan.periodoIrregularN === curso.cuotaN && !!loan.periodoIrregularDesde;
      const inicio = esTrans ? loan.periodoIrregularDesde : (prev ? prev.fechaPago : (loan.fechaInicioIntereses || loan.fechaInicio));
      if (F < inicio) {
        throw new ClientError('Congela desde el ' + fechaC(inicio) + ' o después: ese día empezó el período de la cuota en curso' +
          ' (lo anterior ya está facturado).');
      }
      if (esTrans && (+loan.periodoIrregularMora || 0) > 0) {
        throw new ClientError('La cuota en curso trae mora consolidada de un cambio de día de pago: cóbrala o liquídala antes de congelar.');
      }
      // Dinero ya recibido en cuotas que el congelamiento quitaria: no se pierde en silencio.
      const futurasConDinero = regs.filter(p => p.estadoPago === 'Pendiente' && p.cuotaN > curso.cuotaN && (+p.partialPaid || 0) > 0);
      if (futurasConDinero.length) {
        throw new ClientError('La cuota ' + futurasConDinero[0].cuotaN + ' ya tiene un abono de ' + pesosC(futurasConDinero[0].partialPaid) +
          ': congelar la quitaría. Revierte ese abono antes de congelar.');
      }
      const freq = loan.frecuencia || 'Mensual';
      const dias = Math.max(0, diasEntre(inicio, F));
      const calculado = dias > 0 ? interesPeriodoParcial(curso.saldoInicial, +loan.tasaMensual || 0, freq, dias, esQuincenaCal(loan)) : 0;
      const perdona = !!perdonar || calculado <= 0;
      const abonado = Math.round(+curso.partialPaid || 0);
      if (perdona && abonado > 0) {
        throw new ClientError('La cuota del ' + fechaC(curso.fechaPago) + ' ya tiene un abono de ' + pesosC(abonado) +
          ': no se pueden perdonar sus días. Cóbralos (el abono va a esa cuota).');
      }
      const carga = cargaDeCuota(loan, curso.cuotaN);
      if (!perdona && abonado > calculado + carga) {
        throw new ClientError('La cuota del ' + fechaC(curso.fechaPago) + ' ya tiene un abono de ' + pesosC(abonado) +
          ', más de lo que quedaría por los ' + dias + ' días corridos (' + pesosC(calculado + carga) + '). Revierte el abono antes de congelar.');
      }
      const registro = { desde: F, hasta: null, cuotaN: curso.cuotaN, fecha: curso.fechaPago, inicio: inicio, dias: dias,
        interes: perdona ? 0 : calculado, perdona: perdona, cuotaAntes: Math.round(curso.cuotaTotal) };
      const historial = congelamientosDe(loan).concat([registro]);
      const loanN = Object.assign({}, loan, { congeladoDesde: F, congelamientos: JSON.stringify(historial) });
      const { schedule, borrar } = rehacerPendientes(loanN, pays);
      // La cuota de cierre lleva su propio rotulo (no el de la cuota que reemplaza).
      schedule.forEach(p => { if (p.cuotaN === curso.cuotaN && !perdona) p.observaciones = textoCierre(registro); });
      const quitadas = regs.filter(p => p.estadoPago === 'Pendiente' && p.cuotaN >= primeraCongelada(registro)).length;
      const nota = String(observaciones || '').trim();
      return {
        descripcion: 'Congelaste el préstamo de ' + loan.nombre + ' desde el ' + fechaC(F) + ' — ' +
          (perdona ? 'se perdonaron los ' + dias + ' días del período en curso' : 'la cuota del ' + fechaC(curso.fechaPago) + ' se cierra con ' + dias + ' días de interés (' + pesosC(calculado) + ')') +
          (quitadas ? '; se quitan ' + quitadas + ' cuota' + (quitadas === 1 ? '' : 's') : '') + (nota ? ' (' + nota + ')' : ''),
        afectaCaja: false,
        payload: { ok: true, congeladoDesde: F, cierre: perdona ? null : { cuotaN: curso.cuotaN, fecha: curso.fechaPago, dias: dias, interes: calculado }, quitadas: quitadas, perdona: perdona },
        aplicar: () => {
          const del = db.prepare('DELETE FROM payments WHERE id = ?');
          borrar.forEach(id => del.run(id));
          db.prepare('UPDATE loans SET congeladoDesde = ?, congelamientos = ? WHERE id = ?').run(F, JSON.stringify(historial), req.params.id);
          if (schedule.length) insertSchedule(schedule);
        },
      };
    });
  });

  router.post('/api/loans/:id/descongelar', (req, res) => {
    const { desde, primerPago, observaciones } = req.body || {};
    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(req.params.id);
    if (!loan) return res.status(404).json({ error: 'No encontrado' });
    return mutacionAtomica(req, res, { accion: 'descongelar', endpoint: 'POST /api/loans/:id/descongelar', scopeTipo: 'loan', scopeId: req.params.id }, () => {
      const abierto = congeladoAbierto(loan);
      if (!abierto) throw new ClientError('Este crédito no está congelado.');
      if (loan.estado !== 'Activo') throw new ClientError('Solo se descongela un crédito activo (este está ' + loan.estado + ').');
      const hoy = hoyStr();
      const D = desde ? String(desde) : hoy;
      if (!fechaValida(D)) throw new ClientError('La fecha para descongelar no es válida.');
      if (D > hoy) throw new ClientError('No se puede descongelar con una fecha futura.');
      if (D < abierto.desde) throw new ClientError('No se puede descongelar antes del ' + fechaC(abierto.desde) + ', el día en que se congeló.');
      if (loan.modalidad === MODALIDAD_DIARIA) return descongelarDiario(loan, abierto, D, observaciones);
      const primer = primerPago ? String(primerPago) : siguientePagoTras(loan, D);
      if (!fechaValida(primer)) throw new ClientError('La fecha del primer pago no es válida.');
      if (primer <= D) throw new ClientError('El primer pago tiene que ser después del ' + fechaC(D) + ', el día en que se descongela.');
      const freq = loan.frecuencia || 'Mensual';
      const N = primeraCongelada(abierto);
      // Las fechas siguen desde el primer pago: la cuota N cae ese dia y las siguientes, cada periodo.
      let base, diaPago = loan.diaPago;
      if (freq === 'Quincenal' && esQuincenaCal(loan)) {
        // Bloque 5: quincena de calendario. Las cuotas siguen en los dos dias fijos que salen del
        // primer pago (el 31 no es dia de cobro: el fin de mes es el 30).
        diaPago = +primer.slice(8, 10);
        base = getPayDate(primer, -N, diaPago, freq, true);
        if (getPayDate(base, N, diaPago, freq, true) !== primer) {
          throw new ClientError('En la quincena de calendario el cobro del fin de mes es el 30 (en febrero, el último día): elige el 30.');
        }
      } else if (freq === 'Semanal' || freq === 'Quincenal') {
        base = sumarDias(primer, -N * (freq === 'Semanal' ? 7 : 14));
      } else {
        const b = new Date(primer + 'T12:00:00'); b.setDate(1); b.setMonth(b.getMonth() - N);
        base = ymdLocal(b);
        diaPago = +primer.slice(8, 10);
      }
      // En C+I la cuota de cierre ocupo un numero sin amortizar: el plazo suma esa cuota.
      const masPlazo = loan.modalidad === 'Capital + Intereses' && !abierto.perdona ? 1 : 0;
      const historial = congelamientosDe(loan).map((c, k, a) => k === a.length - 1 ? Object.assign({}, c, { hasta: D, primerPago: primer }) : c);
      const loanN = Object.assign({}, loan, {
        congeladoDesde: null, congelamientos: JSON.stringify(historial), diaPago: diaPago, fechaBaseCronograma: base,
        periodoIrregularN: N, periodoIrregularDesde: D, periodoIrregularMora: 0,
        plazoMeses: (+loan.plazoMeses || 0) + masPlazo
      });
      const pays = db.prepare('SELECT * FROM payments WHERE prestamoId = ?').all(req.params.id);
      const { schedule, borrar } = rehacerPendientes(loanN, pays);
      const primera = schedule.find(p => p.cuotaN === N);
      const nota = String(observaciones || '').trim();
      const diasCong = diasEntre(abierto.desde, D);
      return {
        descripcion: 'Descongelaste el préstamo de ' + loan.nombre + ' el ' + fechaC(D) + ' (estuvo congelado ' + diasCong + ' día' + (diasCong === 1 ? '' : 's') + ')' +
          (primera ? ' — primera cuota el ' + fechaC(primera.fechaPago) + ' por ' + pesosC(primera.cuotaTotal) : '') + (nota ? ' (' + nota + ')' : ''),
        afectaCaja: false,
        payload: { ok: true, desde: D, primerPago: primer, diasCongelado: diasCong, plazoMeses: loanN.plazoMeses,
          primera: primera ? { cuotaN: primera.cuotaN, fecha: primera.fechaPago, cuota: primera.cuotaTotal, interes: primera.interesPeriodo } : null },
        aplicar: () => {
          const del = db.prepare('DELETE FROM payments WHERE id = ?');
          borrar.forEach(id => del.run(id));
          db.prepare('UPDATE loans SET congeladoDesde = NULL, congelamientos = ?, diaPago = ?, fechaBaseCronograma = ?, ' +
            'periodoIrregularN = ?, periodoIrregularDesde = ?, periodoIrregularMora = 0, plazoMeses = ? WHERE id = ?')
            .run(JSON.stringify(historial), diaPago, base, N, D, loanN.plazoMeses, req.params.id);
          if (schedule.length) insertSchedule(schedule);
        },
      };
    });
  });

  // ── CONDONAR INTERESES DE CUOTAS EN MORA: UNA SOLA IMPLEMENTACION ─────────
  // Lo usan /condonar-intereses y la liquidacion que condona en el mismo paso (2026-12-10).
  // `mora`: las cuotas En Mora del prestamo. `cuotas`: los ids elegidos (sin lista = todas). `monto`:
  // pesos a condonar (sin monto = todo lo condonable de las elegidas). No escribe nada.
  function planCondonar(mora, cuotas, monto) {
    // Seleccion por cuota. Sin lista (o vacia) = todas las cuotas En Mora. Se valida
    // contra el conjunto real en vez de confiar en el cliente: un id de otra cuota
    // —o de otro prestamo— tiene que rebotar con la BD intacta, no colarse.
    const pedidas = Array.isArray(cuotas) ? cuotas.map(String) : null;
    let seleccion = mora;
    if (pedidas && pedidas.length) {
      const porId = new Map(mora.map(p => [String(p.id), p]));
      const ajenas = pedidas.filter(id => !porId.has(id));
      if (ajenas.length) {
        throw new ClientError('Estas cuotas no están En Mora en este crédito: ' + ajenas.join(', ') +
          '. Solo se pueden condonar intereses de cuotas vencidas.');
      }
      seleccion = pedidas.map(id => porId.get(id));
    }

    // ── CUANTO SE CONDONA Y A QUE CUOTAS ────────────────────────────────────
    // De cada cuota se puede condonar su interes, pero sin dejarla por debajo de lo que ya
    // tiene abonado: min(interes, cuota - abonado). Hasta post-4.1.5 una cuota con mas
    // abonado que su capital se RECHAZABA; ahora se acota a lo que falta (el abono ya pago
    // parte de ese interes). Un monto escrito se reparte de la cuota MAS VIEJA a la mas
    // nueva; sin monto se condona todo lo condonable de las elegidas (como siempre).
    const pesos = x => '$' + Math.round(x).toLocaleString('es-CO');
    const ordenadas = seleccion.slice().sort((a, b) =>
      String(a.fechaPago).localeCompare(String(b.fechaPago)) || ((a.cuotaN || 0) - (b.cuotaN || 0)));
    const condonables = ordenadas.map(p => ({ p,
      max: Math.max(0, Math.min(Math.round(p.interesPeriodo || 0), Math.round((p.cuotaTotal || 0) - (p.partialPaid || 0)))) }));
    const totalCondonable = condonables.reduce((s, x) => s + x.max, 0);
    if (totalCondonable <= 0) {
      throw new ClientError('Las cuotas seleccionadas no tienen intereses por condonar.');
    }
    let condonado = totalCondonable;
    if (monto !== undefined && monto !== null && String(monto).trim() !== '') {
      const m = Math.round(+monto);
      if (!(m > 0)) throw new ClientError('Escribe un monto a condonar mayor que cero.');
      if (m > totalCondonable) {
        throw new ClientError('Las cuotas seleccionadas solo tienen ' + pesos(totalCondonable) + ' de intereses por condonar.');
      }
      condonado = m;
    }
    let resto = condonado;
    const filas = condonables.map(x => {
      const c = Math.min(x.max, resto); resto -= c;
      const p = x.p, interes = Math.round(p.interesPeriodo || 0), abonado = Math.round(p.partialPaid || 0);
      const cuota = Math.round(p.cuotaTotal || 0) - c;
      // Tras condonar, la cuota cuesta su capital mas el interes que no se perdono. Si lo ya
      // abonado la cubre (en `Intereses` sin abono, cuando se condona todo: cuesta 0), queda
      // saldada y su estado terminal es 'Pagado' — la app la ROTULA «Condonada» si no entro dinero.
      return { id: p.id, cuotaN: p.cuotaN, interes, condonar: c, interesQueda: interes - c, cuotaQueda: cuota,
        capital: Math.round(p.abonoCapital || 0), abonado, parcial: c < interes, saldada: abonado >= cuota,
        previa: p.observaciones || '' };
    }).filter(f => f.condonar > 0);

    return { condonado, filas };
  }
  // Las observaciones de una cuota tras condonarle intereses: las que tenia mas la marca.
  function observacionesCondonada(f, fecha, nota) {
    const pesos = x => '$' + Math.round(x).toLocaleString('es-CO');
    const marca = 'Intereses condonados: ' + pesos(f.condonar) + (f.parcial ? ' de ' + pesos(f.interes) : '') + ' (' + fecha + ')' +
      (nota ? ' — ' + nota : '');
    return f.previa ? (f.previa + ' | ' + marca) : marca;
  }
  // El reparto dicho en una frase, como la ventana de Liquidar deuda (`lqDetalleCondonacion`):
  // "todo el interés de las cuotas #4 a #6 y $100.000 de la cuota #7". Desde el 2026-12-23 (Bug #108)
  // nombra las cuotas: antes decia "de 3 cuotas" y no se sabia cuales.
  function fraseCondonacion(filas, plata) {
    const comp = filas.filter(f => !f.parcial), parte = filas.filter(f => f.parcial);
    const lista = listaCuotas(comp.map(f => f.cuotaN));
    let t = comp.length ? 'todo el interés de ' + (comp.length === 1 ? 'la cuota ' : 'las cuotas ') + lista : '';
    const partes = parte.map(f => plata(f.condonar) + ' de la cuota #' + f.cuotaN);
    if (partes.length) {
      const pt = partes.length < 2 ? partes[0] : partes.slice(0, -1).join(', ') + ' y ' + partes[partes.length - 1];
      t += t ? (partes.length >= 2 ? ', ' : lista.indexOf(' y ') !== -1 ? ', y ' : ' y ') + pt : pt;
    }
    return t;
  }
  // "(capital X + intereses Y)" de lo que entro al liquidar. En dolares el capital se reconcilia en la
  // moneda visible (total en dolares menos intereses en dolares), como el Paz y salvo: asi la linea del
  // Historial suma al centavo y dice las mismas cifras que el papel.
  function repartoLiquidacion(loan, total, interes) {
    if (!(interes > 0)) return ' (todo capital)';
    if (loan.moneda === 'USD' && loan.trmAcordada > 0) {
      const u = x => Math.round(x / loan.trmAcordada * 100) / 100;
      return ' (capital ' + usdLog(u(total) - u(interes)) + ' + intereses ' + usdLog(u(interes)) + ')';
    }
    return ' (capital ' + pesosLog(total - interes) + ' + intereses ' + pesosLog(interes) + ')';
  }
  // La escritura de un plan de `planCondonar`, dentro de la transaccion de quien la llama.
  function aplicarCondonacion(loanId, filas, condonado, fecha, nota) {
    const upd = db.prepare('UPDATE payments SET interesPeriodo = ?, cuotaTotal = ?, estadoPago = ?, observaciones = ?, ' +
      'interesCondonado = COALESCE(interesCondonado, 0) + ? WHERE id = ?');
    filas.forEach(f => {
      upd.run(f.interesQueda, f.cuotaQueda, f.saldada ? 'Pagado' : 'En Mora', observacionesCondonada(f, fecha, nota), f.condonar, f.id);
    });
    // Una fila saldada por condonacion SIN dinero encima no produjo caja. Se le limpia el ledger y
    // se le deja `fechaRecaudo` en NULL A PROPOSITO: `cobrosDe` solo cae al fallback si hay
    // `fechaRecaudo`, asi que sin ella no emite ningun evento. Con ella emitiria uno de $0 que
    // ensuciaria los cobros del mes — y si algun dia `cuotaTotal` no fuera 0, el fallback
    // `montoCOPRecibido || cuotaTotal` declararia como ingreso la cuota entera (el `0` es falsy).
    // Una fila con un abono encima conserva su ledger: ese dinero si entro.
    const limpiar = db.prepare("UPDATE payments SET recibos = '[]', montoCOPRecibido = 0, montoUSDRecibido = 0, fechaRecaudo = NULL, paidAt = NULL WHERE id = ?");
    filas.filter(f => f.saldada && f.abonado <= 0).forEach(f => limpiar.run(f.id));

    db.prepare('UPDATE loans SET interesesCondonados = COALESCE(interesesCondonados, 0) + ? WHERE id = ?')
      .run(condonado, loanId);
  }

  router.post('/api/loans/:id/condonar-intereses', (req, res) => {
    const { cuotas, observaciones, monto } = req.body;
    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(req.params.id);
    if (!loan) return res.status(404).json({ error: 'No encontrado' });
    // `accion` = 'condonacion' tambien como logTipo: el Historial lo pinta con icono y
    // color propios. No se reusa 'pago' (como hizo /corte) porque esto NO es un cobro —
    // confundirlos es justo el error que el endpoint viene a eliminar.
    return mutacionAtomica(req, res, { accion: 'condonacion', endpoint: 'POST /api/loans/:id/condonar-intereses', scopeTipo: 'loan', scopeId: req.params.id }, () => {
      // ── FASE 1: LECTURA + VALIDACION + COMPUTO (sin escrituras) ─────────────
      if (loan.estado !== 'Activo') {
        throw new ClientError('Solo se pueden condonar intereses en créditos activos (este está ' + loan.estado + ').');
      }
      const PERMITIDAS = ['Intereses', 'Capital + Intereses', MODALIDAD_DIARIA];
      if (PERMITIDAS.indexOf(loan.modalidad) === -1) {
        throw new ClientError('La condonación de intereses no aplica a la modalidad ' + loan.modalidad +
          (loan.modalidad === 'Prestamo'
            ? ': es un préstamo al 0%, no genera intereses.'
            : ': la ganancia pactada vive en el propio préstamo, no en el interés de la cuota.'));
      }
      const fecha = hoyStr();
      const nota = String(observaciones || '').trim();

      // ── RAMA CREDITO ABIERTO ────────────────────────────────────────────────
      // No hay cuotas que tocar: el interes de un credito abierto no esta
      // materializado en ninguna fila. Vive en `interesAcumuladoPend` (el arrastre)
      // MAS lo que corre desde `fechaUltimoCorte`. Hay que apagar los dos: poner el
      // arrastre en 0 y adelantar la fecha del ultimo corte, o el devengo del tramo
      // abierto reaparece al instante y la condonacion no habria servido de nada.
      //
      // HASTA post-4.1.5 ESTA RAMA NO SE SOSTENIA: ponia el arrastre en 0 y adelantaba la
      // fecha del ultimo corte, pero el devengo NO lee esas columnas (son cache): sale de
      // los cortes. El interes condonado reaparecia al instante y se podia condonar otra vez.
      // Ahora `devengoDiario` descuenta `loans.interesesCondonados` de lo pendiente, asi que
      // basta con acumular ahi. El cache se re-deriva con el mismo motor.
      if (loan.modalidad === MODALIDAD_DIARIA) {
        const cortes = cortesDe(req.params.id);
        const dev = devengoDiario(loan, cortes, fecha);
        const pendiente = Math.round(dev.interesPendiente);
        if (pendiente <= 0) {
          throw new ClientError('Este crédito no tiene interés devengado pendiente: no hay nada que condonar.');
        }
        let condonado = pendiente;
        if (monto !== undefined && monto !== null && String(monto).trim() !== '') {
          const m = Math.round(+monto);
          if (!(m > 0)) throw new ClientError('Escribe un monto a condonar mayor que cero.');
          if (m > pendiente) {
            throw new ClientError('Este crédito solo tiene $' + pendiente.toLocaleString('es-CO') + ' de interés devengado por condonar.');
          }
          condonado = m;
        }
        // Cierre estricto de la modalidad: sin capital vivo Y sin devengo pendiente.
        const saldado = dev.capitalVivo === 0 && condonado === pendiente;
        const cache = devengoDiario(Object.assign({}, loan,
          { interesesCondonados: Math.round(+loan.interesesCondonados || 0) + condonado }), cortes, fecha).cache;
        return {
          descripcion: 'Condonaste $' + condonado.toLocaleString('es-CO') + ' de intereses a ' + loan.nombre +
            (condonado < pendiente
              ? ' — parte del interés devengado (queda debiendo $' + (pendiente - condonado).toLocaleString('es-CO') + ')'
              : ' — interés devengado a la fecha') +
            (saldado ? ' — crédito SALDADO' : '') + (nota ? ' (' + nota + ')' : ''),
          afectaCaja: false,   // no entro ni salio dinero: se redujo la deuda
          payload: { ok: true, condonado: condonado, cuotas: [], saldado: saldado, modalidad: loan.modalidad,
            quedaDebiendo: pendiente - condonado },
          aplicar: () => {
            db.prepare('UPDATE loans SET interesAcumuladoPend = ?, interesesCondonados = COALESCE(interesesCondonados, 0) + ? WHERE id = ?')
              .run(cache.interesAcumuladoPend, condonado, req.params.id);
            if (saldado) {
              db.prepare("UPDATE loans SET estado = 'Finalizado', montoCOP = 0 WHERE id = ? AND estado = 'Activo'").run(req.params.id);
            }
          },
        };
      }

      // ── RAMA CON CRONOGRAMA (Intereses / Capital + Intereses) ───────────────
      const mora = db.prepare("SELECT * FROM payments WHERE prestamoId = ? AND estadoPago = 'En Mora' ORDER BY cuotaN")
        .all(req.params.id).filter(p => !esAbono(p));
      if (!mora.length) throw new ClientError('Este crédito no tiene cuotas en mora: no hay intereses que condonar.');

      const { condonado, filas } = planCondonar(mora, cuotas, monto);
      const pesos = x => '$' + Math.round(x).toLocaleString('es-CO');

      const completas = filas.filter(f => !f.parcial), enParte = filas.filter(f => f.parcial);
      const totalCapital = filas.reduce((s, f) => s + f.capital, 0);
      const nSaldadas = filas.filter(f => f.saldada).length;
      const detalle = (completas.length ? completas.length + ' cuota' + (completas.length === 1 ? '' : 's') +
          ' vencida' + (completas.length === 1 ? '' : 's') : '') +
        (completas.length && enParte.length ? ' y ' : '') +
        enParte.map(f => pesos(f.condonar) + ' de la cuota #' + f.cuotaN + ' (queda debiendo ' + pesos(f.cuotaQueda - f.abonado) + ')').join(', ');

      return {
        descripcion: 'Condonaste ' + pesos(condonado) + ' de intereses a ' + loan.nombre + ' — ' + detalle +
          (totalCapital > 0 ? ' (sigue debiendo $' + totalCapital.toLocaleString('es-CO') + ' de capital)' : '') +
          (nota ? ' (' + nota + ')' : ''),
        afectaCaja: false,   // no entro ni salio dinero: se redujo la deuda
        payload: {
          ok: true, condonado: condonado, modalidad: loan.modalidad,
          cuotas: filas.map(f => ({ id: f.id, cuotaN: f.cuotaN, condonado: f.condonar, parcial: f.parcial,
            capitalRestante: f.capital, quedaDebiendo: Math.max(0, f.cuotaQueda - f.abonado) })),
          capitalEnMora: totalCapital, saldadas: nSaldadas,
        },
        aplicar: () => {
          aplicarCondonacion(req.params.id, filas, condonado, fecha, nota);

          // Auto-finalizacion, releida DESPUES de escribir (dentro de la transaccion).
          // Sin esto un credito cuyo capital ya estaba pagado quedaria 'Activo' sin nada
          // que deber — y en modalidad Intereses las cuotas automaticas (`extenderIntereses`,
          // db/housekeeping.js) seguirian naciendo en $0.
          const post = db.prepare('SELECT * FROM payments WHERE prestamoId = ?').all(req.params.id);
          const origCOP = loan.moneda === 'USD'
            ? Math.round(loan.montoOrigen * loan.trmAcordada) : Math.round(loan.montoOrigen);
          const capPagado = post.filter(p => p.estadoPago === 'Pagado').reduce((s, p) => s + (p.abonoCapital || 0), 0);
          const quedaMora = post.some(p => p.estadoPago === 'En Mora');
          const quedaPend = post.some(p => p.estadoPago === 'Pendiente' && !esAbono(p));
          if (Math.round(origCOP - capPagado) <= 0 && !quedaMora && !quedaPend) {
            db.prepare("UPDATE loans SET estado = 'Finalizado', montoCOP = 0, cuotaFijaPactada = 0 WHERE id = ? AND estado = 'Activo'")
              .run(req.params.id);
          }
        },
      };
    });
  });

  // ── API: Cambiar día de pago (con prorrateo) ──────────────────────────────
  // Cambia loan.diaPago y regenera el cronograma. La PRIMERA cuota regenerada es
  // TRANSITORIA: su interes se prorratea a los DIAS REALES de su periodo (desde la
  // ultima cuota PAGADA — o fechaInicio — hasta la nueva fecha), NO un mes completo.
  // Las cuotas siguientes reanudan el ciclo normal de un mes. La mora previa se
  // consolida aparte. Solo aplica a Intereses / Capital + Intereses en frecuencia
  // Mensual. Atomico: valida + computa TODO antes de la primera escritura.
  router.post('/api/loans/:id/cambiar-dia-pago', (req, res) => {
    const { nuevoDia } = req.body;
    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(req.params.id);
    if (!loan) return res.status(404).json({ error: 'No encontrado' });
    const freq = loan.frecuencia || 'Mensual';
    const nuevoDiaInt = parseInt(nuevoDia, 10);
    return mutacionAtomica(req, res, { accion: 'cambio-fecha', endpoint: 'POST /api/loans/:id/cambiar-dia-pago', scopeTipo: 'loan', scopeId: req.params.id }, () => {
    if (loan.estado !== 'Activo') throw new ClientError('Solo se puede cambiar la fecha de préstamos activos');
    if (loan.congeladoDesde) throw new ClientError('Este crédito está congelado: descongélalo antes de cambiar el día de pago.');
    // WHITELIST, no blacklist. Antes esto rechazaba nombrando a 'Prestamo' y 'Pago Unico',
    // de modo que TODA modalidad futura entraba por defecto: el credito abierto —que no
    // tiene cuotas ni dia de pago— alcanzaba el endpoint, se le borraba la mora, se le
    // recalculaba un cronograma mensual y se le persistia `diaPago`/`fechaBaseCronograma`.
    // Una lista de exclusion hay que acordarse de ampliarla; una de admision falla sola.
    if (loan.modalidad !== 'Intereses' && loan.modalidad !== 'Capital + Intereses') {
      throw new ClientError('No aplica para préstamos sin cuotas periódicas mensuales (modalidad: ' + loan.modalidad + ')');
    }
    if (freq !== 'Mensual') throw new ClientError('Cambiar el día de pago solo aplica a préstamos de frecuencia Mensual');
    if (!nuevoDiaInt || nuevoDiaInt < 1 || nuevoDiaInt > 31) throw new ClientError('Día inválido');
    if (nuevoDiaInt === loan.diaPago) throw new ClientError('El nuevo día debe ser distinto al actual');

    // ── FASE 1: LECTURA + VALIDACION + COMPUTO (sin escrituras) ───────────────
    const allPays = db.prepare('SELECT * FROM payments WHERE prestamoId = ? ORDER BY cuotaN').all(req.params.id);
    const regularesTodas = allPays.filter(p => !esAbono(p)); // regla canonica '-ab-'

    // ── LAS CUOTAS EN MORA NO SE TOCAN (3.5.0, Bug #78) ──────────────────────
    // Hasta 3.4.1 este endpoint era la UNICA ruta que borraba las cuotas En Mora: metia sus
    // intereses en la primera cuota nueva ("mora consolidada") y prorrateaba esa cuota desde la
    // ultima cuota PAGADA. Pero las cuotas en mora cubren justo esos meses, asi que su interes
    // se cobraba DOS veces: en la mora consolidada y en el prorrateo. Ademas el cronograma nuevo
    // arrancaba en la cuota siguiente a la ultima pagada, con fechas YA vencidas que volvian a
    // cobrar los mismos periodos. Medido: Intereses 3.000.000 al 10%, pagada hasta el 7-feb,
    // 5 cuotas en mora, dia 7 -> 3: primera cuota del 3-abr (vencida) por 2.050.000 = 550.000 de
    // 55 dias + 1.500.000 de mora, mas cuotas del 3-may y 3-jun.
    // REGLA: una cuota En Mora es deuda causada e independiente --la doctrina de todas las demas
    // rutas que regeneran (/recalculate, PUT /loans, /abono, /reestructurar)--, asi que se queda
    // tal cual, vencida y cobrable. Solo se mueven las cuotas POR VENCER, y la primera de ellas
    // cobra los dias que van desde la ultima cuota ya facturada (pagada o en mora) hasta la nueva
    // fecha. Cada dia se cobra una sola vez. Es exactamente como /recalculate regenera.
    const morasRegulares = regularesTodas.filter(p => p.estadoPago === 'En Mora');
    const moraCount = morasRegulares.length;
    const moraPendiente = Math.round(morasRegulares.reduce((s, p) => s + Math.max(0, p.cuotaTotal - (p.partialPaid || 0)), 0));

    // Cuotas ya CONSUMIDAS: Pagadas y En Mora (simetrico con /recalculate).
    const consumidas = regularesTodas.filter(p => p.estadoPago === 'Pagado' || p.estadoPago === 'En Mora');
    const regularConsumed = consumidas.length;
    const nextRegularN = regularConsumed + 1;

    // Saldo vivo: la MISMA formula de /recalculate. Resta el capital de las cuotas consumidas
    // (el de las En Mora se cobra en su propia cuota, no se re-amortiza) y el de los ABONOS a
    // capital. Hasta 3.4.1 los abonos no se restaban (Bug #79): tras un abono de 2.000.000 sobre 6.000.000
    // el cronograma nuevo volvia a amortizar 6.000.000 hasta el siguiente arranque de la app.
    const originalCOP = loan.moneda === 'USD' ? Math.round(loan.montoOrigen * loan.trmAcordada) : Math.round(loan.montoOrigen);
    const capConsumido = consumidas.reduce((s, p) => s + p.abonoCapital, 0);
    const capAbonos = allPays.filter(p => esAbono(p) && p.estadoPago === 'Pagado').reduce((s, p) => s + p.abonoCapital, 0);
    const saldoActual = Math.max(0, originalCOP - capAbonos - capConsumido);
    if (saldoActual <= 0) {
      throw new ClientError(moraCount > 0
        ? 'Todo lo que queda por pagar está en cuotas vencidas: no hay cuotas por vencer a las que cambiarles el día. Cóbralas con "Registrar cobro".'
        : 'El préstamo no tiene saldo pendiente');
    }

    // CUOTA TRANSITORIA: prorratear el interes de la 1a cuota a los DIAS REALES de su periodo.
    // Referencia = fechaPago de la ultima cuota ya FACTURADA (pagada o en mora: el periodo que
    // cierra ya esta cobrado) o, si aun no hay ninguna, el dia desde el que corre el interes.
    // 3.3.0 (Fase 1, Bug #73): sin cuotas, la referencia es `fechaInicioIntereses` (la gracia
    // pactada), no `fechaInicio`; el fallback solo cubre una fila que la migracion no relleno.
    const lastSettledDate = consumidas.length > 0
      ? consumidas.map(p => p.fechaPago).sort().slice(-1)[0]
      : (loan.fechaInicioIntereses || loan.fechaInicio);
    // Regla "NUNCA ADELANTAR EL COBRO": si el nuevo dia dejaria la 1a cuota ANTES de la que ya
    // estaba agendada (mismo mes, dia menor), se rueda la base del cronograma +1 mes -> el pago
    // queda PROYECTADO HACIA ADELANTE (aplazamiento). Se persiste en fechaBaseCronograma para que
    // el salto sobreviva a /recalculate y PUT /loans (buildSchedule usa esa base para las fechas).
    const baseActual = loan.fechaBaseCronograma || loan.fechaInicio;
    const origNextDate = getPayDate(baseActual, nextRegularN, loan.diaPago, freq);   // fecha ya agendada
    const naiveDate    = getPayDate(baseActual, nextRegularN, nuevoDiaInt, freq);
    let baseCron = baseActual;
    if (naiveDate < origNextDate) {
      const b = new Date(baseActual + 'T12:00:00');
      b.setDate(1);                    // evita overflow de mes antes de sumar
      b.setMonth(b.getMonth() + 1);
      baseCron = b.toISOString().split('T')[0];
    }
    // Regenerar cronograma con el nuevo dia y convertir la primera cuota en transitoria.
    // Se genera SIN la transitoria anterior (si la habia): este cambio la reemplaza, y la nueva
    // se aplica abajo, cuando ya se sabe sobre que fila recae.
    const sinTransitoria = { periodoIrregularN: null, periodoIrregularDesde: null, periodoIrregularMora: 0 };
    const loanConNuevoDia = Object.assign({}, loan, { diaPago: nuevoDiaInt, fechaBaseCronograma: baseCron }, sinTransitoria);
    const indefinido = loan.modalidad === 'Intereses';
    const remaining = indefinido ? 3 : Math.max(1, (loan.plazoMeses || 12) - regularConsumed);
    let nuevasCuotas = buildSchedule(loanConNuevoDia, nextRegularN, saldoActual, remaining);

    // ── GUARDA DEFENSIVA: NUNCA sobrescribir una cuota ya PAGADA (ni, desde 3.5.0, una En Mora) ──
    // Hasta 3.4.1 este endpoint BORRABA las cuotas En Mora y contaba como consumidas SOLO las
    // Pagadas. Si las Pagadas no eran contiguas
    // —estado normal cuando el deudor abona el mes corriente y arrastra cuotas viejas— entonces
    // nextRegularN quedaba POR DEBAJO del cuotaN de una Pagada existente, y como los ids son
    // deterministas (`${loanId}-${cuotaN}`) e insPayment es INSERT OR REPLACE, la fila Pagada
    // se reemplazaba EN SILENCIO por una Pendiente nueva: se perdian estadoPago, fechaRecaudo,
    // montoCOPRecibido, paidAt y el ledger `recibos`, y el capital de esa cuota dejaba de contar
    // en la formula canonica de saldo -> la deuda del cliente SUBIA sola.
    // (Defecto preexistente detectado en la auditoria adversarial de la Fase 1 de undo; reproducido
    //  sobre la BD real: un pago de $265.000 destruido y el saldo inflado en $162.761.)
    // Se saltan esos ids. Mismo patron defensivo que `extenderIntereses` (db/housekeeping.js), que ya comprueba
    // la existencia antes de insertar. NO cambia la doctrina financiera del prorrateo: el filtro
    // se aplica ANTES de marcar la cuota transitoria, de modo que la transitoria siempre recae
    // sobre una fila que si se va a insertar.
    // Desde 3.5.0 las En Mora se conservan, asi que tampoco se pueden pisar: la guarda cubre las
    // dos (con las consumidas contadas, el rango nuevo ya empieza despues de ellas; esto queda
    // para los saltos no contiguos).
    const idsConsumidas = new Set(consumidas.map(p => p.id));
    const cuotasProtegidas = nuevasCuotas.filter(p => idsConsumidas.has(p.id)).map(p => p.cuotaN);
    if (cuotasProtegidas.length > 0) {
      nuevasCuotas = nuevasCuotas.filter(p => !idsConsumidas.has(p.id));
    }

    // DURABILIDAD DE LO COBRADO (ver /abono): este endpoint borra SOLO las Pendientes (desde
    // 3.5.0 las En Mora se quedan con su dinero encima), asi que el snapshot las cubre a ellas.
    // Restaurar ANTES de marcar la transitoria es deliberado: asi la etiqueta "Cuota
    // transitoria..." (que se escribe justo abajo) prevalece sobre la observacion vieja.
    const cobrosPrevFecha = snapshotCobros(regularesTodas.filter(p => p.estadoPago === 'Pendiente'));
    abortarSiHuerfanos(nuevasCuotas, cobrosPrevFecha);
    restaurarCobros(nuevasCuotas, cobrosPrevFecha);

    // LA TRANSITORIA SE GUARDA COMO DECISION (3.2.0, Fase 1): la primera cuota que SI se va a
    // insertar y desde que fecha corre su periodo. Desde 3.5.0 la mora consolidada es SIEMPRE 0:
    // las cuotas en mora siguen siendo cuotas (la columna solo sigue viva para los prestamos que
    // un cambio de dia anterior dejo con mora consolidada; el motor y la liquidacion la leen). El interes lo deriva
    // el motor (`aplicarPeriodoIrregular`) aqui y en cada regeneracion posterior, siempre sobre
    // el capital vivo de ese momento. Antes se persistia el MONTO del ajuste, que un abono
    // dejaba viejo. La formula es la misma de siempre: dias reales / 30 sobre el saldo; el
    // capital de la cuota no se toca.
    const periodoNuevo = nuevasCuotas.length > 0
      ? { periodoIrregularN: nuevasCuotas[0].cuotaN, periodoIrregularDesde: lastSettledDate, periodoIrregularMora: 0 }
      : sinTransitoria;
    const loanTransitoria = Object.assign({}, loanConNuevoDia, periodoNuevo);
    // Se mide ANTES de aplicarla: `ajuste` compara contra la cuota de mes completo.
    const tr = nuevasCuotas.length > 0 ? transitoriaDe(loanTransitoria, nuevasCuotas[0]) : null;
    aplicarPeriodoIrregular(loanTransitoria, nuevasCuotas);
    const diasReales = tr ? tr.dias : 0;
    const interesProrrateado = tr ? tr.prorrateado : 0;
    const netAdj = tr ? tr.ajuste : 0;

    // ── FASE 2: ESCRITURA — la ejecuta mutacionAtomica dentro de UNA transaccion.
    const logMsg = 'Cambiaste día de pago de ' + loan.nombre + ' del ' + loan.diaPago + ' al ' + nuevoDiaInt
      + ' - 1a cuota transitoria de ' + diasReales + ' días (interés $' + interesProrrateado.toLocaleString('es-CO') + ')'
      + (moraCount > 0 ? '; las ' + moraCount + ' cuota' + (moraCount > 1 ? 's' : '') + ' en mora ($' + moraPendiente.toLocaleString('es-CO') + ') siguen vencidas' : '');

    return {
      descripcion: logMsg,
      payload: {
        ok: true,
        nuevoDia: nuevoDiaInt,
        primeraCuota: nuevasCuotas[0] || null,
        // Radiografia de la cuota transitoria para el modal: capital (amortizacion normal, intacta),
        // interes prorrateado (solo dias reales) y total. capitalCuota = abonoCapital de la 1a cuota.
        capitalCuota: nuevasCuotas.length > 0 ? nuevasCuotas[0].abonoCapital : 0,
        cuotaTotalTransitoria: nuevasCuotas.length > 0 ? nuevasCuotas[0].cuotaTotal : 0,
        cuotasRecurrentes: nuevasCuotas.length > 1 ? nuevasCuotas[1].cuotaTotal : (nuevasCuotas[0] ? nuevasCuotas[0].cuotaTotal - netAdj : 0),
        // 3.5.0: la mora ya no se consolida (siempre 0; se conserva la clave por compatibilidad).
        // `moraCount` / `moraPendiente` describen las cuotas en mora que quedan TAL CUAL.
        moraConsolidada: 0,
        prorrateo: interesProrrateado,
        diasReales: diasReales,
        desde: lastSettledDate,
        moraCount: moraCount,
        moraPendiente: moraPendiente,
        // Cuotas ya Pagadas que la guarda defensiva protegio de ser sobrescritas (normalmente []).
        cuotasProtegidas: cuotasProtegidas
      },
      aplicar: () => {
        // Borrar SOLO las Pendientes regulares (preserva Pagadas, En Mora y abonos '-ab-')
        db.prepare("DELETE FROM payments WHERE prestamoId = ? AND estadoPago = 'Pendiente' AND id NOT LIKE '%-ab-%'").run(req.params.id);
        db.prepare('UPDATE loans SET diaPago = ?, fechaBaseCronograma = ? WHERE id = ?').run(nuevoDiaInt, baseCron, req.params.id);
        // Persistir la DECISION de la transitoria (no su monto): las cinco rutas que regeneran
        // cuotas la vuelven a derivar en el motor. `proximaCuotaExtra` se deja en 0: ya nadie la
        // lee, y un valor viejo ahi solo confundiria.
        db.prepare('UPDATE loans SET periodoIrregularN = ?, periodoIrregularDesde = ?, periodoIrregularMora = ?, ' +
          'proximaCuotaExtra = 0, proximaCuotaExtraN = 0 WHERE id = ?')
          .run(periodoNuevo.periodoIrregularN, periodoNuevo.periodoIrregularDesde, periodoNuevo.periodoIrregularMora, req.params.id);
        if (nuevasCuotas.length > 0) insertSchedule(nuevasCuotas);
      }
    };
    });
  });

  return router;
};
