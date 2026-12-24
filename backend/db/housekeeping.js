// backend/db/housekeeping.js — lo que la app hace sola porque paso el tiempo.
//
// Son tres cosas deterministas, que dependen de la FECHA DE HOY y no de decisiones del usuario:
//   - las cuotas automaticas de los prestamos de solo intereses (plazo infinito: siempre 3 por venir);
//   - la auto-mora: una cuota Pendiente con fecha anterior a hoy pasa a En Mora;
//   - las cuotas En Mora de un `Prestamo`, que valen el saldo de hoy.
//
// CUANDO CORREN (2026-12-24, Bug #112). Hasta la 4.3.6 las dos primeras colgaban de GET /api/payments: leer los
// pagos escribia en la base, y que un prestamo estuviera al dia dependia de que algo los hubiera pedido. Con la
// app abierta de un dia para otro, un movimiento hecho antes de recargar trataba la cuota que vencio anoche como
// si no hubiera vencido, y un abono a capital se la recalculaba con el capital nuevo. Ahora tienen sus momentos,
// y leer solo lee:
//   1. al abrir la app: `aplicarHousekeepingArranque`;
//   2. con la primera peticion de cada dia nuevo, ANTES de atenderla: `siCambioElDia` (server.js);
//   3. despues de cada movimiento, para ESE prestamo y dentro de su misma transaccion: `ponerAlDiaPrestamo`
//      (mutacionAtomica, crear un prestamo y deshacer). El journal guarda asi el estado ya puesto al dia, y
//      deshacer no avisa de un cambio que hizo la propia app;
//   4. en Sincronizar, que rehace los cronogramas: `tareasDelDia`.
//
// Que dependan de la fecha es lo que obliga a que el Candado B del undo sea un DETECTOR y no un gate: si el
// `post_hash` bloqueara, TODOS los undos caducarian con solo cruzar una fecha de vencimiento. Tras restaurar un
// agregado se vuelve a aplicar esto (`reHousekeepLoan`) y la divergencia viaja como `warning`, nunca como bloqueo.

const { hoyStr } = require('../core/util');
const { buildSchedule } = require('../core/engine');
// Predicados de clasificacion de filas de `payments` (core/ids.js): unica fuente de verdad de que es un abono.
const { esAbono, esCuotaRegular } = require('../core/ids');

function crearHousekeeping(db, runPayment) {

  // ── Las cuotas automaticas de un prestamo de solo intereses ─────────────────
  // Siempre quedan 3 cuotas por vencer DESPUES de hoy. Bloque 5 (post-4.1.7, decisiones del PO):
  //   - El saldo es el del MOTOR, el mismo de Sincronizar (/recalculate): capital prestado menos el
  //     capital de los abonos Pagados y de las cuotas Pagadas o En Mora. Antes era `montoCOP - abonos`,
  //     pero /abono YA rebaja `montoCOP`: tras un abono, las cuotas que se extendian restaban el abono
  //     DOS veces (un abono de la mitad dejaba el interes en cero) hasta que el arranque siguiente las
  //     regeneraba con Sincronizar.
  //   - Se generan las que hagan falta para dejar 3 cuotas con fecha posterior a hoy, en UNA pasada.
  //     Antes se generaban 3 desde la ultima: en un credito muy atrasado las 3 nacian ya vencidas y no
  //     quedaba ninguna por venir hasta la siguiente lectura. Las que caen en el pasado se generan igual
  //     (son meses que corrieron y se deben) y la auto-mora las marca En Mora, como hace Sincronizar.
  // Es una transaccion: dentro de un movimiento, better-sqlite3 la anida (SAVEPOINT) y, si falla, deshace
  // solo lo suyo.
  const extenderIntereses = db.transaction((loan) => {
    const hoy = hoyStr();
    const allPays = db.prepare('SELECT * FROM payments WHERE prestamoId = ? ORDER BY cuotaN DESC').all(loan.id);
    const regulares = allPays.filter(p => esCuotaRegular(p));
    const porVenir = regulares.filter(p => p.estadoPago === 'Pendiente' && p.fechaPago > hoy).length;
    if (porVenir >= 3) return;
    const originalCOP = loan.moneda === 'USD' ? Math.round(loan.montoOrigen * loan.trmAcordada) : Math.round(loan.montoOrigen);
    const capAbonos = allPays.filter(p => esAbono(p) && p.estadoPago === 'Pagado').reduce((s, p) => s + p.abonoCapital, 0);
    const capCuotas = regulares.filter(p => p.estadoPago === 'Pagado' || p.estadoPago === 'En Mora').reduce((s, p) => s + p.abonoCapital, 0);
    const saldo = Math.max(0, originalCOP - capAbonos - capCuotas);
    if (!(saldo > 0)) return;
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
  });

  // Solo los Activos de solo intereses, y no uno congelado (post-4.1.6: no genera cuotas). Un prestamo con un dato
  // roto no puede impedir que se abra la app ni que se registre un movimiento: sus cuotas se quedan como estaban y
  // el motivo va a la consola. Antes, ese mismo dato dejaba la app entera sin pagos (la lectura respondia 500).
  function cuotasAutomaticas(loan) {
    if (!loan || loan.estado !== 'Activo' || loan.modalidad !== 'Intereses' || loan.congeladoDesde) return;
    const enMovimiento = db.inTransaction;
    try { extenderIntereses(loan); }
    catch (e) {
      // Con el disco lleno, SQLite deshace por su cuenta la transaccion ENTERA. Seguir como si nada dejaria en el
      // Historial un movimiento que no se guardo: ahi el error si sube, y el movimiento falla completo.
      if (enMovimiento && !db.inTransaction) throw e;
      console.error('[tareas del dia] no se pudieron generar las cuotas de ' + loan.id + ':', e && e.message);
    }
  }

  // ── Un prestamo, al dia ─────────────────────────────────────────────────────
  function ponerAlDiaPrestamo(id) {
    cuotasAutomaticas(db.prepare('SELECT * FROM loans WHERE id = ?').get(id));
    db.prepare("UPDATE payments SET estadoPago='En Mora' WHERE prestamoId=? AND estadoPago='Pendiente' AND fechaPago < ?").run(id, hoyStr());
  }

  // ── Todos los prestamos, una vez al dia ─────────────────────────────────────
  // `diaHecho` se anota al TERMINAR: si algo falla a mitad (la base ocupada, por ejemplo), la siguiente peticion lo
  // vuelve a intentar. Es del closure: una por base de datos.
  let diaHecho = null;
  function tareasDelDia() {
    const hoy = hoyStr();
    db.prepare("SELECT * FROM loans WHERE estado = 'Activo' AND modalidad = 'Intereses'").all().forEach(cuotasAutomaticas);
    db.prepare(`UPDATE payments SET estadoPago='En Mora' WHERE estadoPago='Pendiente' AND fechaPago < ?`).run(hoy);
    diaHecho = hoy;
  }
  function siCambioElDia() { if (diaHecho !== hoyStr()) tareasDelDia(); }

  // ── Al abrir la app: lo del dia + correccion de cuotas en mora de 'Prestamo' ──
  function aplicarHousekeepingArranque() {
    tareasDelDia();

    // ── Corregir cuotas en mora de Prestamo: cuotaTotal debe = saldo actual (montoCOP) ──
    // Solo para Prestamo (sin intereses, 1 cuota de capital). NO para Intereses (cuota = interés mensual fijo).
    // v1.18.2 (Bug #30): tambien abonoCapital = montoCOP, simetrico con el housekeeping de /recalculate
    // y de /abono. Antes solo tocaba cuotaTotal/saldoFinal -> dejaba abonoCapital=0 en
    // la cuota En Mora, y al pagarse (PUT /payments no recalcula abonoCapital) el capital no contaba.
    const fixPrestamos = db.prepare("SELECT * FROM loans WHERE estado = 'Activo' AND modalidad = 'Prestamo'").all();
    fixPrestamos.forEach(fl => {
      const nsFix = Math.round(fl.montoCOP);
      db.prepare(`UPDATE payments SET saldoInicial = ?, abonoCapital = ?, cuotaTotal = ?, saldoFinal = 0
        WHERE prestamoId = ? AND estadoPago = 'En Mora'
        AND id NOT LIKE '%-ab-%'`)
        .run(nsFix, nsFix, nsFix, fl.id);
    });
  }

  // Housekeeping determinista re-aplicado tras restaurar (Candado B): deja el estado
  // consistente con la fecha de HOY, igual que el arranque, sin caducar el undo.
  function reHousekeepLoan(id) {
    ponerAlDiaPrestamo(id);
    const l = db.prepare('SELECT * FROM loans WHERE id = ?').get(id);
    if (l && l.estado === 'Activo' && l.modalidad === 'Prestamo') {
      const ns = Math.round(l.montoCOP);
      db.prepare("UPDATE payments SET saldoInicial=?, abonoCapital=?, cuotaTotal=?, saldoFinal=0 WHERE prestamoId=? AND estadoPago='En Mora' AND id NOT LIKE '%-ab-%'").run(ns, ns, ns, id);
    }
  }

  return { aplicarHousekeepingArranque, reHousekeepLoan, ponerAlDiaPrestamo, tareasDelDia, siCambioElDia };
}

module.exports = { crearHousekeeping };
