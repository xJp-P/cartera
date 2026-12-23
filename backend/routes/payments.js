// backend/routes/payments.js — cuotas: consulta, marcado y pagos parciales.
//
// Extraido de `server.js` en la Etapa 2 (A5) del refactor. Codigo VERBATIM
// (unica sustitucion: `app.X` -> `router.X`).
//
// Se lleva consigo `autoExtendSoloIntereses`, que es su unico consumidor: la
// modalidad `Intereses` tiene plazo infinito y genera cuotas sobre la marcha, asi
// que cada GET /api/payments comprueba si quedan menos de 3 pendientes y extiende.
// Ojo con el patron defensivo que usa —comprobar si el id ya existe antes de
// insertar—: `insPayment` es INSERT OR REPLACE con ids deterministas
// (`${loanId}-${cuotaN}`), asi que sin esa guarda pisaria cuotas ya pagadas. Es la
// misma clase de fallo del Bug #38.
//
// Doctrina que sostienen estos endpoints y que no cambia al moverlos:
//   - El ledger `recibos` es la fuente de verdad del flujo de caja: /partial hace
//     push de cada parcial en SU fecha, PUT->Pagado agrega el REMANENTE, y
//     PUT->revertir lo limpia a '[]'. Nunca ledger Y fallback a la vez.
//     En un prestamo en dolares cada evento lleva ademas `usd` (los dolares de ese pago) y
//     `obl` (la deuda que extinguio, en pesos a la TRM pactada). Post-4.1.4.
//   - Pago completo por USD (Bug #23): una cuota USD se salda si el USD recibido
//     cubre la cuota en USD, aunque los COP queden cortos por una baja de TRM. Se
//     acepta la perdida cambiaria y se guarda el COP REAL, no el teorico.
//   - Auto-finalizacion: las cuotas regulares se cuentan con la regla canonica
//     `id.indexOf('-ab-') === -1`, NUNCA con la heuristica fragil de
//     interesPeriodo/abonoCapital que se erradico en v1.14.0 (Bugs #27 y #28).

const express = require('express');

// Predicados de clasificacion de filas de `payments` (core/ids.js): unica fuente
// de verdad de que es un abono. Antes cada sitio repetia el literal indexOf('-ab-').
const { esAbono, esCorte, esCuotaRegular } = require('../core/ids');
// Cuando un pago en dolares salda la cuota (4.1.4): una sola regla, con su espejo en el frontend.
const { cierraEnDolares } = require('../core/cobros');
const { pesosLog, usdLog } = require('../core/util');

module.exports = function crearRutasPayments(ctx) {
  const { db, mutacionAtomica, ClientError, hoyStr, buildSchedule, runPayment } = ctx;
  const router = express.Router();

  // Dolares del pago que salda una cuota por PUT (el boton "Pagado" del formulario): los que declara el
  // formulario menos los que ya traian los pagos parciales de esa cuota. 0 en un prestamo en pesos o si
  // no se declararon dolares: entonces el evento queda como siempre, solo con fecha y pesos.
  function dolaresDelEvento(pay, prevRec, montoUSD) {
    const usd = Math.round((+montoUSD || 0) * 100) / 100;
    if (!(usd > 0)) return 0;
    const loan = db.prepare('SELECT moneda, trmAcordada FROM loans WHERE id = ?').get(pay.prestamoId);
    if (!loan || loan.moneda !== 'USD' || !(loan.trmAcordada > 0)) return 0;
    const previos = prevRec.reduce((a, r) => a + (+r.usd || 0), 0);
    return Math.max(0, Math.round((usd - previos) * 100) / 100);
  }

  // ── API: Payments ─────────────────────────────────────────────────────────
  // Auto-extender cuotas de Intereses: siempre quedan 3 cuotas por vencer DESPUES de hoy.
  //
  // Bloque 5 (post-4.1.7, decisiones del PO):
  //   - El saldo es el del MOTOR, el mismo de Sincronizar (/recalculate): capital prestado menos el
  //     capital de los abonos Pagados y de las cuotas Pagadas o En Mora. Antes era `montoCOP - abonos`,
  //     pero /abono YA rebaja `montoCOP`: tras un abono, las cuotas que se extendian restaban el abono
  //     DOS veces (un abono de la mitad dejaba el interes en cero) hasta que el arranque siguiente las
  //     regeneraba con Sincronizar.
  //   - Se generan las que hagan falta para dejar 3 cuotas con fecha posterior a hoy, en UNA pasada.
  //     Antes se generaban 3 desde la ultima: en un credito muy atrasado las 3 nacian ya vencidas y no
  //     quedaba ninguna por venir hasta el siguiente GET. Las que caen en el pasado se generan igual
  //     (son meses que corrieron y se deben) y la auto-mora las marca En Mora, como hace Sincronizar.
  function autoExtendSoloIntereses() {
    const hoy = hoyStr();
    // Un credito congelado (post-4.1.6) no genera cuotas: no se extiende.
    const activeIndefinidos = db.prepare("SELECT * FROM loans WHERE estado = 'Activo' AND modalidad = 'Intereses' AND congeladoDesde IS NULL").all();
    for (const loan of activeIndefinidos) {
      const allPays = db.prepare('SELECT * FROM payments WHERE prestamoId = ? ORDER BY cuotaN DESC').all(loan.id);
      const regulares = allPays.filter(p => esCuotaRegular(p));
      const porVenir = regulares.filter(p => p.estadoPago === 'Pendiente' && p.fechaPago > hoy).length;
      if (porVenir >= 3) continue;
      const originalCOP = loan.moneda === 'USD' ? Math.round(loan.montoOrigen * loan.trmAcordada) : Math.round(loan.montoOrigen);
      const capAbonos = allPays.filter(p => esAbono(p) && p.estadoPago === 'Pagado').reduce((s, p) => s + p.abonoCapital, 0);
      const capCuotas = regulares.filter(p => p.estadoPago === 'Pagado' || p.estadoPago === 'En Mora').reduce((s, p) => s + p.abonoCapital, 0);
      const saldo = Math.max(0, originalCOP - capAbonos - capCuotas);
      if (!(saldo > 0)) continue;
      const maxN = regulares.length > 0 ? Math.max(...regulares.map(p => p.cuotaN)) : 0;
      const faltan = 3 - porVenir;
      // Cuantas generar: se agranda de a 3 hasta que alcancen las que faltan por venir, y se corta justo
      // en la ultima que hace falta (las fechas son deterministas por numero de cuota). Tope de seguridad.
      let nuevas = [];
      for (let k = faltan; k <= 1200; k += 3) {
        const gen = buildSchedule({ ...loan, montoCOP: saldo }, maxN + 1, saldo, k);
        const futuras = gen.filter(p => p.fechaPago > hoy);
        if (futuras.length >= faltan) {
          const corte = gen.indexOf(futuras[faltan - 1]);
          nuevas = gen.slice(0, corte + 1);
          break;
        }
        if (gen.length < k) break;   // el motor no genera mas: nada que hacer
      }
      // Solo insertar si no existen ya: insPayment es INSERT OR REPLACE con ids deterministas (Bug #38).
      nuevas.forEach(p => {
        const exists = db.prepare('SELECT id FROM payments WHERE id = ?').get(p.id);
        if (!exists) runPayment(p);
      });
    }
  }

  router.get('/api/payments', (_req, res) => {
    autoExtendSoloIntereses();
    db.prepare(`UPDATE payments SET estadoPago='En Mora' WHERE estadoPago='Pendiente' AND fechaPago < ?`)
      .run(hoyStr());
    res.json(db.prepare('SELECT * FROM payments ORDER BY fechaPago, nombreCliente').all());
  });

  router.put('/api/payments/:id', (req, res) => {
    const { estadoPago, fechaRecaudo, observaciones, montoCOPRecibido, montoUSDRecibido } = req.body;
    const payBefore = db.prepare('SELECT * FROM payments WHERE id = ?').get(req.params.id);
    // El scope del journal es el PRESTAMO (no la cuota): esta ruta tambien muta loans via
    // auto-finalizacion / reactivacion, asi que el agregado entero es la unidad de undo.
    if (!payBefore) return res.status(404).json({ error: 'Cuota no encontrada' });
    return mutacionAtomica(req, res, { accion: 'pago', endpoint: 'PUT /api/payments/:id', scopeTipo: 'loan', scopeId: payBefore.prestamoId }, () => {
    // Un CORTE es INMUTABLE: nace 'Pagado' y no vuelve a cambiar de estado. Esta ruta le
    // reescribiria estadoPago, partialPaid, paidAt y el ledger `recibos` — y con
    // 'Pendiente'/'En Mora' lo dejaria ademas a merced de la auto-mora, que lo marcaria
    // vencido y contaminaria el KPI de mora, computeLiquidacion y el Reporte de Activos.
    // Deshacer un corte es competencia del undo (que restaura el agregado), no de un PUT.
    if (esCorte(payBefore)) {
      throw new ClientError('Un corte de interés diario no cambia de estado: registra un movimiento ya ocurrido. Para revertirlo, usa Deshacer.');
    }
    // Al marcar Pagado: partialPaid = cuotaTotal (recibido completo); al revertir: partialPaid = 0 (historial se pierde)
    let newPartial;
    if (estadoPago === 'Pagado' && payBefore) newPartial = payBefore.cuotaTotal;
    else if ((estadoPago === 'Pendiente' || estadoPago === 'En Mora') && payBefore) newPartial = 0;
    else newPartial = payBefore ? (payBefore.partialPaid || 0) : 0;
    // v1.11.1: paidAt = hora real del marcado. Se conserva si ya estaba pagado; se limpia al revertir.
    const nowTs = db.prepare("SELECT datetime('now','localtime') AS t").get().t;
    let newPaidAt;
    if (estadoPago === 'Pagado') newPaidAt = (payBefore && payBefore.paidAt) ? payBefore.paidAt : nowTs;
    else if (estadoPago === 'Pendiente' || estadoPago === 'En Mora') newPaidAt = null;
    else newPaidAt = payBefore ? (payBefore.paidAt || null) : null;
    // v1.11.4: ledger de recibos. Al marcar Pagado, anadir el REMANENTE (lo que falta para cubrir
    // el monto recibido) como un evento en fechaRecaudo: preserva parciales previos en sus fechas
    // reales y nunca duplica. En el flujo normal (cuota sin parciales) el remanente == monto total.
    // Al revertir se limpia el ledger (coherente con partialPaid=0). En otros casos se conserva.
    let newRecibos;
    // Post-4.1.7: los dolares y los pesos de ESTE pago, para el mensaje del Historial (0 = no se declararon).
    let usdMsg = 0, copMsg = 0;
    let prevRec; try { prevRec = JSON.parse((payBefore && payBefore.recibos) || '[]'); } catch (_) { prevRec = []; }
    if (!Array.isArray(prevRec)) prevRec = [];
    if (estadoPago === 'Pagado' && payBefore) {
      const target = Math.round((montoCOPRecibido || payBefore.cuotaTotal) || 0);
      const prevSum = prevRec.reduce((a, r) => a + (Math.round(+r.cop) || 0), 0);
      const remanente = target - prevSum;
      if (remanente > 0) {
        const ev = { fecha: fechaRecaudo || hoyStr(), cop: remanente };
        // Post-4.1.4 (dolares por pago): en un prestamo en dolares el evento guarda tambien los dolares
        // de ESTE pago (`usd`) y la deuda que extinguio (`obl`, en pesos a la TRM pactada). Con eso el
        // flujo de caja muestra la TRM de cada ingreso y el efecto TRM cae en el pago en que ocurrio.
        const usdEv = dolaresDelEvento(payBefore, prevRec, montoUSDRecibido);
        if (usdEv > 0) { ev.usd = usdEv; ev.obl = Math.max(0, Math.round(payBefore.cuotaTotal - (payBefore.partialPaid || 0))); usdMsg = usdEv; copMsg = remanente; }
        prevRec.push(ev);
      }
      newRecibos = JSON.stringify(prevRec);
    } else if ((estadoPago === 'Pendiente' || estadoPago === 'En Mora') && payBefore) {
      newRecibos = '[]';
    } else {
      newRecibos = (payBefore && payBefore.recibos) || '[]';
    }
    const label = estadoPago === 'Pagado' ? 'Registraste pago' : estadoPago === 'En Mora' ? 'Marcaste en mora' : 'Revertiste a pendiente';
    return {
      // En un prestamo en dolares, lo que entrego el cliente y los pesos que entraron (no la cuota en pesos).
      descripcion: label + ': ' + payBefore.nombreCliente + ' cuota #' + payBefore.cuotaN + ' por '
        + (usdMsg > 0 ? usdLog(usdMsg) + ' (entraron ' + pesosLog(copMsg) + ')' : '$' + Math.round(payBefore.cuotaTotal).toLocaleString('es-CO')),
      // Solo marcar Pagado mueve caja (y genera recibo); revertir o marcar mora, no.
      afectaCaja: estadoPago === 'Pagado',
      payload: { ok: true },
      aplicar: () => {
    db.prepare('UPDATE payments SET estadoPago=?, fechaRecaudo=?, observaciones=?, montoCOPRecibido=?, montoUSDRecibido=?, partialPaid=?, recibos=?, paidAt=? WHERE id=?')
      .run(estadoPago, fechaRecaudo || null, observaciones || '', montoCOPRecibido || 0, montoUSDRecibido || 0, newPartial, newRecibos, newPaidAt, req.params.id);

    // Auto-finalización: si se marcó como Pagado, verificar si todas las cuotas regulares están pagadas
    if (estadoPago === 'Pagado') {
      const pay = db.prepare('SELECT prestamoId, cuotaN FROM payments WHERE id = ?').get(req.params.id);
      if (pay) {
        // (Aqui se limpiaba `proximaCuotaExtra` al pagar la cuota transitoria. Desde 3.2.0 la
        // transitoria se guarda como decision —`periodoIrregularN`— y NO se limpia: pagada, la
        // fila ya no se regenera y la decision queda inerte; si el pago se revierte, la cuota
        // renace con su prorrateo en vez de perderlo. Ver `aplicarPeriodoIrregular`.)
        const allPays = db.prepare('SELECT * FROM payments WHERE prestamoId = ?').all(pay.prestamoId);
        // Cuotas regulares = las que NO son abonos a capital. Regla canonica: id con '-ab-'.
        // NO usar la heuristica interes===0 && capital>0: la cuota unica de un Prestamo (o Pago Unico
        // sin ganancia) tambien la cumple -> quedaba fuera de 'regulares', 'todasPagadas' nunca era
        // true y el prestamo no auto-finalizaba al pagar (gemelo backend del Bug #26).
        const regulares = allPays.filter(p => esCuotaRegular(p));
        // Congelado (post-4.1.6): con todo lo vencido pagado no quedan cuotas, pero el capital sigue
        // debiendose; por eso el UPDATE de abajo exige que NO este congelado.
        const todasPagadas = regulares.length > 0 && regulares.every(p => p.estadoPago === 'Pagado');
        if (todasPagadas) {
          db.prepare("UPDATE loans SET estado = 'Finalizado', cuotaFijaPactada = 0 WHERE id = ? AND estado = 'Activo' AND congeladoDesde IS NULL").run(pay.prestamoId);
        }
      }
    }

    // Si se revierte a Pendiente/En Mora, reactivar el préstamo si estaba Finalizado por auto-finalización
    if (estadoPago === 'Pendiente' || estadoPago === 'En Mora') {
      const pay = db.prepare('SELECT prestamoId FROM payments WHERE id = ?').get(req.params.id);
      if (pay) {
        const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(pay.prestamoId);
        if (loan && loan.estado === 'Finalizado' && loan.montoCOP > 0) {
          db.prepare("UPDATE loans SET estado = 'Activo' WHERE id = ?").run(pay.prestamoId);
        }
      }
    }
      }
    };
    });
  });

  // ── API: Pago Parcial ─────────────────────────────────────────────────────
  // Suma al campo partialPaid. Si con este pago se completa la cuota, auto-marca Pagado.
  router.post('/api/payments/:id/partial', (req, res) => {
    const { monto, fecha, observaciones, montoUSD } = req.body;
    const pay = db.prepare('SELECT * FROM payments WHERE id = ?').get(req.params.id);
    if (!pay) return res.status(404).json({ error: 'Cuota no encontrada' });
    // Scope = el PRESTAMO: esta ruta tambien puede mutar loans (auto-finalizacion y limpieza
    // de proximaCuotaExtra), asi que el agregado entero es la unidad de undo.
    return mutacionAtomica(req, res, { accion: 'pago_parcial', logTipo: 'pago', endpoint: 'POST /api/payments/:id/partial', scopeTipo: 'loan', scopeId: pay.prestamoId }, () => {
    if (pay.estadoPago === 'Pagado') throw new ClientError('La cuota ya está pagada');
    if (esAbono(pay)) throw new ClientError('No se pueden aplicar pagos parciales sobre un abono a capital');
    // Un CORTE es un hecho consumado: registra dinero que YA entro, no una obligacion por
    // cobrar. Aceptar un parcial encima lo convertiria en algo a medio pagar y le sumaria un
    // evento al ledger `recibos`, inflando "Cobros del Mes" con plata que nunca se recibio.
    if (esCorte(pay)) throw new ClientError('No se pueden aplicar pagos parciales sobre un corte de interés diario: ya es un movimiento consumado');
    // ── CAJA vs OBLIGACION: dos magnitudes distintas que antes compartian variable ──
    // `montoNum` es la CAJA: los pesos que entraron de verdad, a la TRM del dia. Es lo que
    // va al ledger `recibos` y a montoCOPRecibido, y lo que miden "Cobros del Mes" y el
    // Flujo de Caja.
    //
    // `obligacion` es cuanta DEUDA se extinguio. En un prestamo USD la deuda esta
    // denominada en dolares, asi que se valua a la TRM PACTADA: si el cliente entrego
    // USD 120 de una cuota de USD 250, extinguio 120/250 aunque la TRM del dia rindiera
    // menos pesos. Valuarla a la TRM del dia (que es lo que hacia usar `montoNum`) deja
    // deuda fantasma viva pese a que el cliente entrego los dolares pactados — misma
    // doctrina que ya aplica `/abono` desde v2.0.0 (Bug #37) y que `completaUSD` (Bug #23)
    // aplicaba solo para decidir si la cuota se cerraba, nunca para decidir CUANTO.
    //
    // La diferencia entre ambas ES el efecto cambiario, y queda derivable como
    // `partialPaid - montoCOPRecibido` sin necesidad de otra columna.
    const montoNum = Math.round(+monto || 0);
    if (montoNum <= 0) throw new ClientError('El monto debe ser mayor a 0');

    const loanPay = db.prepare('SELECT moneda, trmAcordada FROM loans WHERE id = ?').get(pay.prestamoId);
    const esUSDLoan = !!(loanPay && loanPay.moneda === 'USD' && loanPay.trmAcordada > 0);
    const usdNum = Math.round((+montoUSD || 0) * 100) / 100;
    // Sin USD declarado se cae a la caja: mantiene el contrato para cualquier llamador que
    // no lo envie (la UI si lo exige en prestamos USD desde este sprint).
    const obligacion = (esUSDLoan && usdNum > 0) ? Math.round(usdNum * loanPay.trmAcordada) : montoNum;

    const yaPagado = pay.partialPaid || 0;
    const restante = pay.cuotaTotal - yaPagado;

    // v1.12.x FIX (pago bimonetario): en prestamos USD, si el USD recibido cubre la cuota en USD
    // (cuotaTotal / trmAcordada), la cuota se completa aunque los COP sean menores por una baja de
    // la TRM. Se acepta el deficit/superavit cambiario sin penalizar el estado de la cuota.
    // 4.1.4: tambien se completa si los dolares de ESTE pago cubren lo que falta en dolares (la cifra
    // que muestran los papeles); sin eso, pagar en dos partes podia dejar hasta $23 de deuda fantasma.
    // La regla vive en `cierraEnDolares` (core/cobros.js), con su espejo en el frontend.
    const completaUSD = esUSDLoan && cierraEnDolares(pay, usdNum, loanPay.trmAcordada);

    // Se valida OBLIGACION contra OBLIGACION. Comparar la caja contra el restante rechazaba
    // pagos legitimos en USD cuando la TRM subia, y aceptaba de mas cuando bajaba.
    // `completaUSD` exime: ahi el redondeo del ultimo pago puede pasarse por centavos y la
    // cuota se ancla a cuotaTotal igual.
    if (obligacion > restante && !completaUSD) {
      throw new ClientError('El monto supera el saldo pendiente de la cuota ($' + Math.round(restante).toLocaleString('es-CO') + ')'
        + (esUSDLoan ? ' — en dólares: ' + Math.round((restante / loanPay.trmAcordada) * 100) / 100 : ''));
    }

    const nuevoPartial = yaPagado + obligacion;
    const completa = nuevoPartial >= pay.cuotaTotal || completaUSD;
    const fechaPago = fecha || hoyStr();
    const obsPrev = pay.observaciones || '';
    const obsNueva = (observaciones || '').trim();
    const obsCombinada = [obsPrev, obsNueva && ('Parcial ' + fechaPago + ': $' + montoNum.toLocaleString('es-CO') + (obsNueva ? ' — ' + obsNueva : ''))].filter(Boolean).join(' | ');
    // v1.11.4: registrar este parcial como evento de caja en el ledger (con su fecha real de
    // recaudo). La suma de los parciales == cuotaTotal al completar (montoNum <= restante).
    let recibosArr; try { recibosArr = JSON.parse(pay.recibos || '[]'); } catch (_) { recibosArr = []; }
    if (!Array.isArray(recibosArr)) recibosArr = [];
    // Post-4.1.4 (dolares por pago): en dolares, el evento lleva los dolares de ESTE pago y la deuda que
    // extinguio (`obl`): la misma cifra que suma a partialPaid (el pago que cierra, lo que faltaba).
    const evento = { fecha: fechaPago, cop: montoNum };
    if (esUSDLoan && usdNum > 0) { evento.usd = usdNum; evento.obl = completa ? Math.max(0, Math.round(pay.cuotaTotal - yaPagado)) : obligacion; }
    recibosArr.push(evento);
    const recibosJSON = JSON.stringify(recibosArr);

    // `completa` ya se conoce aqui (se deriva de pay + monto), asi que la descripcion del
    // journal/log se puede fijar antes de escribir.
    // Post-4.1.7: en dolares, los dolares de este pago, los pesos que entraron y lo que falta en dolares.
    const descPartial = (esUSDLoan && usdNum > 0)
      ? (completa ? 'Pago parcial final: ' : 'Pago parcial: ') + pay.nombreCliente + ' cuota #' + pay.cuotaN + ' por ' + usdLog(usdNum)
        + ' (entraron ' + pesosLog(montoNum) + ')'
        + (completa ? ' — cuota completa' : ' — faltan ' + usdLog(Math.max(0, pay.cuotaTotal - nuevoPartial) / loanPay.trmAcordada))
      : completa
      ? 'Pago parcial final: ' + pay.nombreCliente + ' cuota #' + pay.cuotaN + ' $' + montoNum.toLocaleString('es-CO') + ' (completo $' + Math.round(pay.cuotaTotal).toLocaleString('es-CO') + ')'
      : 'Pago parcial: ' + pay.nombreCliente + ' cuota #' + pay.cuotaN + ' $' + montoNum.toLocaleString('es-CO') + ' (faltan $' + Math.round(pay.cuotaTotal - nuevoPartial).toLocaleString('es-CO') + ')';

    return {
      descripcion: descPartial,
      afectaCaja: true,   // un parcial SIEMPRE es dinero recibido (y suele llevar recibo)
      payload: { ok: true, completa, partialPaid: nuevoPartial, restante: Math.max(0, pay.cuotaTotal - nuevoPartial) },
      aplicar: () => {
    if (completa) {
      // Completa la cuota: marcar Pagado.
      // montoCOPRecibido acumula CAJA, no obligacion: antes se escribia `nuevoPartial`, que
      // en un prestamo COP coincide con la caja pero desde este sprint ya no tiene por que
      // (en USD la obligacion se valua a la TRM pactada). Escribir la obligacion aqui
      // inflaria "Cobros del Mes" con pesos que nunca entraron.
      const copAcum = (pay.montoCOPRecibido || 0) + montoNum;
      const usdAcum = (pay.montoUSDRecibido || 0) + usdNum;
      db.prepare("UPDATE payments SET estadoPago=?, fechaRecaudo=?, observaciones=?, montoCOPRecibido=?, montoUSDRecibido=?, partialPaid=?, recibos=?, paidAt=datetime('now','localtime') WHERE id=?")
        .run('Pagado', fechaPago, obsCombinada, copAcum, Math.round(usdAcum * 100) / 100, pay.cuotaTotal, recibosJSON, req.params.id);

      // (La cuota transitoria ya no se "limpia" al pagarse: ver la nota en PUT /payments/:id.)
      // Auto-finalización del préstamo
      const allPays = db.prepare('SELECT * FROM payments WHERE prestamoId = ?').all(pay.prestamoId);
      const regulares = allPays.filter(p => esCuotaRegular(p)); // abono = id con '-ab-' (canonico, ver Bug #26)
      const todasPagadas = regulares.length > 0 && regulares.every(p => p.estadoPago === 'Pagado');
      if (todasPagadas) {
        db.prepare("UPDATE loans SET estado = 'Finalizado', cuotaFijaPactada = 0 WHERE id = ? AND estado = 'Activo' AND congeladoDesde IS NULL").run(pay.prestamoId);
      }
    } else {
      // Solo suma al partialPaid, estado permanece
      const copAcum = (pay.montoCOPRecibido || 0) + montoNum;   // CAJA
      const usdAcum = (pay.montoUSDRecibido || 0) + usdNum;
      db.prepare('UPDATE payments SET partialPaid=?, observaciones=?, montoCOPRecibido=?, montoUSDRecibido=?, recibos=? WHERE id=?')
        .run(nuevoPartial, obsCombinada, copAcum, Math.round(usdAcum * 100) / 100, recibosJSON, req.params.id);
    }
      }
    };
    });
  });

  return router;
};
