// backend/db/schema.js — ESQUEMA Y MIGRACIONES.
//
// Extraido de `server.js` en la Etapa 2 (A2) del refactor de modularizacion.
// Todo el DDL viaja VERBATIM y EN EL MISMO ORDEN. El orden no es cosmetico:
// la migracion del flag `mig_v18_rename_cancelado` lee y escribe `config`, y la
// correctiva de `Cancelado` depende de que `capitalPerdido`/`interesesPerdidos`
// ya existan. Reordenar aqui es cambiar el resultado.
//
// ############################################################################
// #  REGLA DE ORO: ESTO CORRE ANTES QUE db/statements.js.                    #
// #  `insPayment` nombra 18 columnas de `payments`, y 6 de ellas solo existen #
// #  DESPUES de los ALTER (montoCOPRecibido, montoUSDRecibido, partialPaid,   #
// #  paidAt, recibos, extraConsolidado). Si los statements se preparan        #
// #  primero, `db.prepare` lanza y la app no abre.                            #
// ############################################################################
//
// En el monolito estas sentencias vivian en 5 tramos NO CONTIGUOS, con un
// `db.prepare` intercalado en medio. Aca quedan consolidadas en un solo lugar,
// respetando el orden original. Unico movimiento relativo: el bloque de
// `undo_journal` (que antes corria despues del housekeeping de arranque) sube al
// final del esquema. Es DDL independiente de todo lo que habia en medio, y asi el
// `ALTER TABLE activity_log ADD COLUMN undo_id` ocurre ANTES de que se prepare
// ningun statement sobre esa tabla, que es estrictamente mas seguro.
//
// Toda migracion es idempotente: los ALTER van en try/catch (SQLite no tiene
// "ADD COLUMN IF NOT EXISTS") y los UPDATE correctivos llevan un WHERE que
// garantiza que una 2a pasada no encuentre nada.

// El motor es puro (no toca BD), asi que depender de el desde aqui no crea ciclos. Lo usa
// la migracion de la cuota transitoria: la regla de calculo tiene que ser la MISMA que
// aplicara el motor al regenerar, o la conversion moveria cifras.
const { transitoriaDe } = require('../core/engine');

function aplicarEsquema(db) {
  db.exec(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS loans (
      id          TEXT PRIMARY KEY,
      nombre      TEXT NOT NULL,
      cedula      TEXT DEFAULT '',
      telefono    TEXT DEFAULT '',
      moneda      TEXT DEFAULT 'COP',
      montoOrigen REAL NOT NULL,
      trmAcordada REAL DEFAULT 1,
      montoCOP    REAL NOT NULL,
      tasaMensual REAL DEFAULT 0,
      plazoMeses  INTEGER NOT NULL,
      modalidad   TEXT DEFAULT 'Intereses',
      fechaInicio TEXT NOT NULL,
      diaPago     INTEGER DEFAULT 15,
      estado      TEXT DEFAULT 'Activo',
      notas       TEXT DEFAULT '',
      createdAt   TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payments (
      id             TEXT PRIMARY KEY,
      prestamoId     TEXT NOT NULL,
      nombreCliente  TEXT NOT NULL,
      cuotaN         INTEGER NOT NULL,
      fechaPago      TEXT NOT NULL,
      saldoInicial   REAL DEFAULT 0,
      interesPeriodo REAL DEFAULT 0,
      abonoCapital   REAL DEFAULT 0,
      cuotaTotal     REAL DEFAULT 0,
      saldoFinal     REAL DEFAULT 0,
      estadoPago     TEXT DEFAULT 'Pendiente',
      fechaRecaudo   TEXT,
      observaciones  TEXT DEFAULT '',
      FOREIGN KEY(prestamoId) REFERENCES loans(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS config (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    INSERT OR IGNORE INTO config(key, value) VALUES ('trm', '4100');
  `);

  // Migraciones seguras
  try { db.exec('ALTER TABLE payments ADD COLUMN montoCOPRecibido REAL DEFAULT 0'); } catch(_){}
  try { db.exec('ALTER TABLE payments ADD COLUMN montoUSDRecibido REAL DEFAULT 0'); } catch(_){}
  // Pagos parciales: acumulado recibido antes de completar la cuota
  try { db.exec('ALTER TABLE payments ADD COLUMN partialPaid REAL DEFAULT 0'); } catch(_){}
  // v1.11.1: timestamp real (YYYY-MM-DD HH:MM:SS) de cuando se marco Pagado. Permite ordenar
  // "Transacciones recientes" por HORA exacta y no solo por fecha de recaudo (que empata el mismo dia).
  try { db.exec('ALTER TABLE payments ADD COLUMN paidAt TEXT'); } catch(_){}
  // v1.11.4: ledger de recibos (flujo de caja real). JSON [{fecha,cop}] — un evento por
  // transaccion (cada parcial en su fecha de recaudo + el pago final). Permite que "Cobros del
  // Mes" cuente los parciales en curso en su dia exacto sin doble conteo. Las filas sin ledger
  // (historico, abonos, liquidaciones de mora) usan fallback a fechaRecaudo en el frontend.
  try { db.exec("ALTER TABLE payments ADD COLUMN recibos TEXT DEFAULT '[]'"); } catch(_){}
  // Renombrar modalidad legacy
  try { db.exec("UPDATE loans SET modalidad = 'Intereses' WHERE modalidad = 'Solo Intereses'"); } catch(_){}
  // Migración: frecuencia de pago
  try { db.exec("ALTER TABLE loans ADD COLUMN frecuencia TEXT DEFAULT 'Mensual'"); } catch(_){}
  // Cierre forzoso: snapshot de pérdida (capital pendiente + intereses en mora al momento del cierre)
  try { db.exec('ALTER TABLE loans ADD COLUMN capitalPerdido REAL DEFAULT 0'); } catch(_){}
  try { db.exec('ALTER TABLE loans ADD COLUMN interesesPerdidos REAL DEFAULT 0'); } catch(_){}
  // Migración v1.8: renombrar 'Cancelado' legacy a 'Finalizado'. Antes 'Cancelado' significaba éxito;
  // ahora significa cierre forzoso con pérdidas. CORRE UNA SOLA VEZ — controlada por flag en config.
  try {
    var migRow = db.prepare("SELECT value FROM config WHERE key = 'mig_v18_rename_cancelado'").get();
    if (!migRow) {
      db.exec("UPDATE loans SET estado = 'Finalizado' WHERE estado = 'Cancelado'");
      db.prepare("INSERT OR REPLACE INTO config(key, value) VALUES ('mig_v18_rename_cancelado', '1')").run();
    }
  } catch(_){}
  // Migración correctiva (idempotente): si un préstamo quedó como 'Finalizado' pero tiene pérdidas
  // registradas, en realidad fue un cierre forzoso — corregir a 'Cancelado'.
  try { db.exec("UPDATE loans SET estado = 'Cancelado' WHERE estado = 'Finalizado' AND (capitalPerdido > 0 OR interesesPerdidos > 0)"); } catch(_){}
  // Compras fraccionadas de USD: desglose de lotes con su tasa. JSON: [{monto, tasa}, ...]
  try { db.exec("ALTER TABLE loans ADD COLUMN comprasUSD TEXT DEFAULT ''"); } catch(_){}
  // Extra consolidado en una cuota (prorrateo + mora del cambio-dia-pago) que debe preservarse al recalcular
  try { db.exec("ALTER TABLE payments ADD COLUMN extraConsolidado REAL DEFAULT 0"); } catch(_){}
  // OBSOLETAS desde 3.2.0 (Fase 1): guardaban el MONTO de la cuota transitoria del cambio de dia,
  // y un abono lo dejaba viejo. Las reemplazan las columnas `periodoIrregular*` de mas abajo; la
  // unica lectura que queda es la migracion `migrarTransitoriasLegacy`, que las convierte y las
  // deja en 0. Los ALTER se conservan porque SQLite no borra columnas y el esquema es aditivo.
  try { db.exec("ALTER TABLE loans ADD COLUMN proximaCuotaExtra REAL DEFAULT 0"); } catch(_){}
  try { db.exec("ALTER TABLE loans ADD COLUMN proximaCuotaExtraN INTEGER DEFAULT 0"); } catch(_){}
  // Base del cronograma SOLO para el calculo de FECHAS (no toca fechaInicio, que es historico y lo
  // usan reportes/antiguedad). Default NULL -> buildSchedule cae a fechaInicio (cero cambio para
  // prestamos sin salto). /cambiar-dia-pago la adelanta 1 mes cuando el nuevo dia adelantaria el
  // cobro (regla "nunca adelantar"), para que el aplazamiento sobreviva a /recalculate y PUT /loans.
  try { db.exec("ALTER TABLE loans ADD COLUMN fechaBaseCronograma TEXT"); } catch(_){}
  // Cuota fija pactada (modo "Fijar cuota" de abono opcion 3): cuando > 0, el cronograma debe
  // regenerarse usando buildScheduleFixedPMT en vez de buildSchedule.
  // Se limpia al saldar el prestamo o al hacer un abono con otra opcion (Mantener/Modificar plazo).
  try { db.exec("ALTER TABLE loans ADD COLUMN cuotaFijaPactada REAL DEFAULT 0"); } catch(_){}

  // ── 3.2.0 (Fase 1): la cuota transitoria se guarda como DECISION, no como monto ──
  // Reemplazan a `proximaCuotaExtra`/`proximaCuotaExtraN`, que guardaban el MONTO del ajuste
  // calculado con el saldo del dia del cambio y quedaban viejos ante un abono. Ver
  // `aplicarPeriodoIrregular` en core/engine.js. NULL -> el prestamo no tiene transitoria.
  try { db.exec("ALTER TABLE loans ADD COLUMN periodoIrregularN INTEGER"); } catch(_){}
  try { db.exec("ALTER TABLE loans ADD COLUMN periodoIrregularDesde TEXT"); } catch(_){}
  try { db.exec("ALTER TABLE loans ADD COLUMN periodoIrregularMora REAL DEFAULT 0"); } catch(_){}
  migrarTransitoriasLegacy(db);

  // ── 3.3.0 (Fase 1): desde cuando corre el interes del primer periodo ──────────
  // `fechaInicioIntereses` es la DECISION de la gracia: cuando el formulario perdona los dias
  // muertos, el interes no arranca el dia del prestamo sino un periodo antes del primer pago, y
  // los dias de en medio no se cobran nunca. El motor no la necesita (la cuota 1 ya sale normal),
  // pero si quien tiene que saber desde cuando se debe interes: el cambio de dia de pago (que
  // antes contaba desde la fecha de inicio y cobraba los dias perdonados) y la liquidacion.
  // NUNCA NULL, misma doctrina que `fechaUltimoCorte`: un lector que olvidara el fallback le
  // pasaria null a `diasEntre`, que devuelve 0 sin quejarse. Todo prestamo existente arranca con
  // su fecha de inicio (instruccion del PO). El UPDATE es idempotente y se limita solo: tambien
  // rellena las filas que una version anterior de la app pudiera insertar sobre esta misma BD.
  try { db.exec("ALTER TABLE loans ADD COLUMN fechaInicioIntereses TEXT"); } catch(_){}
  try {
    db.exec("UPDATE loans SET fechaInicioIntereses = fechaInicio " +
            "WHERE (fechaInicioIntereses IS NULL OR fechaInicioIntereses = '') AND fechaInicio IS NOT NULL");
  } catch (e) { console.error('[schema] relleno de fechaInicioIntereses fallo:', e && e.message); }

  // ── 4.1.3 (bloque 2): un nombre en todo ──────────────────────────────────────
  // Cada cuota guarda una copia del nombre del cliente (`payments.nombreCliente`). Hasta 4.1.2, al
  // renombrar un prestamo solo la renovaban las cuotas Pendientes que se regeneraban: las vencidas,
  // las pagadas y los abonos seguian con el nombre viejo, y Cobros y el Resumen mostraban al mismo
  // cliente con dos nombres (hallazgo v4 #4). Decision del PO: el nombre del prestamo manda en
  // todas sus cuotas. Esto sana los prestamos renombrados con una version anterior. Idempotente y se
  // limita solo: el WHERE solo encuentra filas cuyo nombre difiere del de su prestamo.
  try {
    db.exec("UPDATE payments SET nombreCliente = (SELECT nombre FROM loans WHERE loans.id = payments.prestamoId) " +
            "WHERE EXISTS (SELECT 1 FROM loans WHERE loans.id = payments.prestamoId AND loans.nombre IS NOT payments.nombreCliente)");
  } catch (e) { console.error('[schema] nombre de las cuotas fallo:', e && e.message); }

  // ── Migración v1.18.2 (Bug #30): normalizar abonoCapital en modalidad 'Prestamo' ──
  // Historicamente buildSchedule escribia abonoCapital=0 en la cuota unica de un Prestamo (0% interes),
  // asi que la formula canonica de saldo (origCOP - Σ abonoCapital de Pagadas) no contaba el capital
  // cobrado -> prestamos ya saldados arrastraban un saldo fantasma. Ahora se persiste el capital real.
  // Esta migracion sanea los datos historicos.
  // IDEMPOTENTE Y AUTO-LIMITADA: solo toca filas cuyo abonoCapital difiere de (cuotaTotal - interesPeriodo),
  // es decir las escritas con 0. Excluye abonos (-ab-) y las cuotas En Mora ya normalizadas por el
  // housekeeping (cuyo abonoCapital ya == cuotaTotal, con interesPeriodo=0). Correr N veces = correr 1.
  // No requiere flag: el propio WHERE garantiza que una 2a pasada no encuentre nada.
  try {
    db.exec(`
      UPDATE payments
         SET abonoCapital = cuotaTotal - interesPeriodo
       WHERE id IN (
         SELECT p.id FROM payments p
           JOIN loans l ON l.id = p.prestamoId
          WHERE l.modalidad = 'Prestamo'
            AND p.id NOT LIKE '%-ab-%'
            AND p.abonoCapital <> p.cuotaTotal - p.interesPeriodo
       )
    `);
  } catch(_){}

  // ── Interes Diario (credito abierto): columnas cache del devengo ────────────
  // El estado del devengo es DERIVABLE de (fechaInicio + los cortes), y esa
  // derivacion —`devengoDiario` en core/engine.js— sigue siendo la autoridad.
  // Estas dos columnas son un CACHE del estado en el ultimo evento economico:
  //
  //   fechaUltimoCorte      fecha del ultimo corte. NULL -> no hay ninguno, y el
  //                         devengo arranca en `fechaInicio`. Por eso el default
  //                         NULL es correcto y no hace falta rellenar nada: los
  //                         prestamos de las otras 4 modalidades no la usan jamas.
  //   interesAcumuladoPend  interes devengado y NO cobrado hasta ese corte. Es el
  //                         arrastre: el modelo NO capitaliza (decision de negocio),
  //                         asi que el interes impago no puede vivir sumado al
  //                         capital — necesita columna propia o se perderia.
  //
  // Interes de hoy = interesAcumuladoPend + devengo([fechaUltimoCorte, hoy)).
  // Que el cache y la derivacion completa coincidan es un INVARIANTE verificable,
  // y es lo que delata una divergencia entre el ledger de cortes y el atajo.
  try { db.exec("ALTER TABLE loans ADD COLUMN fechaUltimoCorte TEXT"); } catch(_){}
  try { db.exec("ALTER TABLE loans ADD COLUMN interesAcumuladoPend REAL DEFAULT 0"); } catch(_){}

  // interesesCondonados (v2.9.0) — intereses PERDONADOS por acuerdo comercial, ADITIVO
  // (se puede condonar mas de una vez). NO se reusa `interesesPerdidos`: ese es un
  // snapshot del cierre forzoso y significa "el deudor no pago"; condonar significa
  // "recupere el capital y perdone el redito". Conflarlos mantiene el error de
  // etiqueta que Rendimiento ya comete al pintar esos creditos como perdida total.
  try { db.exec("ALTER TABLE loans ADD COLUMN interesesCondonados REAL DEFAULT 0"); } catch(_){}

  // ── UNIFICACION de prestamos (post-4.0.0) ─────────────────────────────────────
  // Unificar = liquidar cada prestamo de un deudor, pero en vez de entrar dinero entra un
  // prestamo NUEVO. Los viejos guardan a donde fueron y cuanto trasladaron; el nuevo, de
  // donde viene su capital (para no contarlo dos veces como "prestado") y la DECISION sobre
  // los intereses trasladados:
  //   viejos: unificadoEn (id del nuevo), capitalTrasladado, interesTrasladado (pesos).
  //   nuevo:  unificaDe (JSON con los ids viejos), capitalRefinanciado (capital que ya estaba
  //           prestado), interesCapitalizado (intereses sumados al capital: NO es dinero
  //           prestado; se reconoce como ganancia a medida que se cobra el capital),
  //           cargaTrasladada + cargaCuotas: intereses que se cobran como una CARGA fija, sin
  //           interes encima, repartida en las cuotas 1..cargaCuotas (1 = todo a la primera).
  //           El motor la deriva al generar cada fila (como la transitoria): sobrevive a las
  //           cinco rutas que regeneran cuotas.
  //   payments.cargaTrasladada: la parte de la carga que lleva cada fila (dentro de su
  //           interesPeriodo). Es lo que deja a la liquidacion saber cuanto falta por cobrar.
  try { db.exec("ALTER TABLE loans ADD COLUMN unificadoEn TEXT"); } catch(_){}
  try { db.exec("ALTER TABLE loans ADD COLUMN capitalTrasladado REAL DEFAULT 0"); } catch(_){}
  try { db.exec("ALTER TABLE loans ADD COLUMN interesTrasladado REAL DEFAULT 0"); } catch(_){}
  try { db.exec("ALTER TABLE loans ADD COLUMN unificaDe TEXT DEFAULT ''"); } catch(_){}
  try { db.exec("ALTER TABLE loans ADD COLUMN capitalRefinanciado REAL DEFAULT 0"); } catch(_){}
  try { db.exec("ALTER TABLE loans ADD COLUMN interesCapitalizado REAL DEFAULT 0"); } catch(_){}
  try { db.exec("ALTER TABLE loans ADD COLUMN cargaTrasladada REAL DEFAULT 0"); } catch(_){}
  try { db.exec("ALTER TABLE loans ADD COLUMN cargaCuotas INTEGER DEFAULT 0"); } catch(_){}
  try { db.exec("ALTER TABLE payments ADD COLUMN cargaTrasladada REAL DEFAULT 0"); } catch(_){}

  // interesCondonado (post-4.1.5) — cuanto interes se le CONDONO a esta cuota, acumulado. Lo escribe
  // /condonar-intereses, que desde ahora acepta un monto y puede condonar una cuota EN PARTE, y es lo
  // que rotula «Condonada» en el cronograma (`esCondonada`, dominio.js). Las condonaciones anteriores
  // a la columna se reconstruyen desde la marca que dejaron en las observaciones ("Intereses
  // condonados: $X (fecha)"). Idempotente: solo toca filas en 0 que traen la marca.
  try { db.exec("ALTER TABLE payments ADD COLUMN interesCondonado REAL DEFAULT 0"); } catch(_){}
  try {
    const marcadas = db.prepare("SELECT id, observaciones FROM payments WHERE COALESCE(interesCondonado, 0) = 0 AND observaciones LIKE '%Intereses condonados: $%'").all();
    const upd = db.prepare('UPDATE payments SET interesCondonado = ? WHERE id = ?');
    marcadas.forEach(p => {
      let total = 0;
      String(p.observaciones).replace(/Intereses condonados: \$([\d.]+)/g, (_, n) => { total += +n.replace(/\./g, ''); return _; });
      if (total > 0) upd.run(total, p.id);
    });
  } catch(_){}

  // CONGELAR PRESTAMO (post-4.1.6) — `congeladoDesde`: desde cuando esta congelado (NULL = no lo
  // esta); `congelamientos`: el historial de congelamientos como DECISIONES (JSON), con la cuota de
  // cierre de cada uno. El motor las aplica en cada generacion (ver "CONGELAR PRESTAMO" en
  // engine.js). Columnas nuevas con su valor por defecto: ningun prestamo existente cambia.
  try { db.exec("ALTER TABLE loans ADD COLUMN congeladoDesde TEXT"); } catch(_){}
  try { db.exec("ALTER TABLE loans ADD COLUMN congelamientos TEXT DEFAULT '[]'"); } catch(_){}

  // QUINCENA DE CALENDARIO (bloque 5, post-4.1.7, decision del PO) — 1 = el prestamo quincenal cobra
  // en dos dias fijos del mes (24 al año); 0 = cada 14 dias, como siempre. Por defecto 0: los
  // quincenales que ya existen conservan su cronograma; solo los nuevos nacen en 1 (POST /api/loans
  // y la unificacion). Ver "QUINCENA DE CALENDARIO" en engine.js.
  try { db.exec("ALTER TABLE loans ADD COLUMN quincenaCalendario INTEGER DEFAULT 0"); } catch(_){}

  // ── Tabla de historial de acciones ──────────────────────────────────────────
  db.exec(`
    CREATE TABLE IF NOT EXISTS activity_log (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      fecha     TEXT DEFAULT (datetime('now','localtime')),
      tipo      TEXT NOT NULL,
      mensaje   TEXT NOT NULL
    )
  `);

  // ── Modulo "Mis Deudas" (lo que YO debo) — registro manual ──────────────────
  // Sin intereses ni cuotas automaticas. El saldo se reduce manualmente via abonos
  // registrados en el ledger pagos_deudas. mis_deudas primero (la FK la referencia).
  db.exec(`
    CREATE TABLE IF NOT EXISTS mis_deudas (
      id              TEXT PRIMARY KEY,
      acreedor        TEXT NOT NULL,
      concepto        TEXT DEFAULT '',
      monto_original  REAL NOT NULL DEFAULT 0,
      saldo_pendiente REAL NOT NULL DEFAULT 0,
      estado          TEXT NOT NULL DEFAULT 'Activa',
      fecha_creacion  TEXT DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS pagos_deudas (
      id           TEXT PRIMARY KEY,
      deuda_id     TEXT NOT NULL,
      monto_pagado REAL NOT NULL DEFAULT 0,
      fecha_pago   TEXT NOT NULL,
      notas        TEXT DEFAULT '',
      FOREIGN KEY(deuda_id) REFERENCES mis_deudas(id) ON DELETE CASCADE
    );
  `);
  // QA2: campo "titulo" independiente de la descripcion (migracion segura e idempotente).
  try { db.exec("ALTER TABLE mis_deudas ADD COLUMN titulo TEXT DEFAULT ''"); } catch(_){}
  // QA5: tipo de movimiento en el ledger ('abono' reduce la deuda, 'cargo' la aumenta).
  try { db.exec("ALTER TABLE pagos_deudas ADD COLUMN tipo TEXT DEFAULT 'abono'"); } catch(_){}
  try { db.exec("ALTER TABLE loans ADD COLUMN fechaDevolucion TEXT DEFAULT ''"); } catch(_){}
  // v1.10.0: ganancia para modalidad 'Pago Unico' (monto unico pactado en COP)
  try { db.exec("ALTER TABLE loans ADD COLUMN gananciaFija REAL DEFAULT 0"); } catch(_){}

  // ══════════════════════════════════════════════════════════════════════════
  // "La Bestia" — Fase 1: infraestructura de DESHACER (undo_journal)
  // ══════════════════════════════════════════════════════════════════════════
  // Doctrina: se guarda el SNAPSHOT del AGREGADO COMPLETO antes de mutar (no diffs
  // ni matematica inversa), y el journal se escribe DENTRO de la misma transaccion
  // que la mutacion. Deshacer = restaurar el agregado verbatim + re-aplicar el
  // housekeeping determinista (auto-mora, fixPrestamos) para que el paso del tiempo
  // no corrompa estados (Candado B). LIFO estricto por scope (Candado A).
  db.exec(`
    CREATE TABLE IF NOT EXISTS undo_journal (
      id           TEXT PRIMARY KEY,
      created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      accion       TEXT NOT NULL,
      endpoint     TEXT NOT NULL,
      descripcion  TEXT NOT NULL,
      scope_tipo   TEXT NOT NULL,
      scope_id     TEXT NOT NULL,
      snapshot     TEXT NOT NULL,
      pre_hash     TEXT NOT NULL,
      post_hash    TEXT NOT NULL,
      estado       TEXT NOT NULL DEFAULT 'disponible',
      undone_at    TEXT,
      app_version  TEXT NOT NULL DEFAULT '',
      schema_ver   INTEGER NOT NULL DEFAULT 1,
      afecta_caja  INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_uj_scope  ON undo_journal(scope_tipo, scope_id);
    CREATE INDEX IF NOT EXISTS idx_uj_estado ON undo_journal(estado);
  `);
  // afecta_caja: la operacion movio dinero real (pago, parcial o abono) -> deshacerla puede
  // invalidar un recibo PDF que el deudor YA tiene en la mano. Alimenta la alerta severa de la UI.
  // ALTER idempotente por si la tabla se creo antes de existir esta columna.
  try { db.exec('ALTER TABLE undo_journal ADD COLUMN afecta_caja INTEGER NOT NULL DEFAULT 0'); } catch (_) {}
  // Enlace 1:1 entre la entrada del historial y su entrada de undo. Sin esta columna habria que
  // aparear por (tipo, mensaje, timestamp), que colisiona ante dos operaciones identicas.
  try { db.exec('ALTER TABLE activity_log ADD COLUMN undo_id TEXT'); } catch (_) {}

  // DOCUMENTOS (2026-12-23) — los datos con los que se emitio cada recibo, Paz y salvo o constancia, para
  // volver a generar su PDF desde el Historial. Ver routes/documentos.js. Sin clave foranea a `loans`: un
  // documento se conserva aunque su prestamo se elimine.
  db.exec(`
    CREATE TABLE IF NOT EXISTS documentos (
      id           TEXT PRIMARY KEY,
      creado_at    TEXT NOT NULL,
      fecha        TEXT NOT NULL,
      tipo         TEXT NOT NULL,
      titulo       TEXT NOT NULL,
      prestamo_id  TEXT NOT NULL,
      datos        TEXT NOT NULL,
      generado_at  TEXT,
      anulado_at   TEXT,
      app_version  TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS documento_movimientos (
      undo_id      TEXT PRIMARY KEY,
      documento_id TEXT NOT NULL,
      orden        INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY(documento_id) REFERENCES documentos(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_docmov_doc ON documento_movimientos(documento_id);
  `);
}

// ── Migracion de las transitorias guardadas con el modelo viejo (3.2.0, Fase 1) ──
// Un prestamo que paso por "Cambiar fecha" antes de 3.2.0 tiene su transitoria como MONTO en
// `proximaCuotaExtra`, que el motor ya no lee. Sin convertirla, la cuota perderia el prorrateo
// en la siguiente regeneracion.
//
// Se reconstruye la DECISION desde las filas, con la misma regla que aplicara el motor:
//   - N:     `proximaCuotaExtraN`.
//   - desde: la ultima cuota regular Pagada ANTES de la transitoria, o `fechaInicio` si no hay
//            ninguna. Es el `lastSettledDate` que uso /cambiar-dia-pago al crearla.
//   - mora:  el interes que hoy lleva la fila menos el prorrateo de sus dias. La fila guarda
//            `prorrateo + mora` por construccion, asi que lo que sobra es la mora consolidada.
// Si el saldo de la fila no cambio desde el cambio de dia —el caso normal—, la conversion es
// EXACTA: el motor vuelve a producir los mismos pesos. Si un abono ya la habia dejado vieja
// (el defecto que esta fase corrige), la cifra actual se congela como mora: no empeora, y los
// abonos siguientes ya recalculan el prorrateo. Medido antes de escribir esto: en produccion
// ningun prestamo esta en ese estado.
//
// Idempotente: limpia `proximaCuotaExtra`, asi que una 2a pasada no encuentra nada. Nada de
// esto se ejecuta sobre prestamos sin transitoria.
function migrarTransitoriasLegacy(db) {
  try {
    const legacy = db.prepare(
      'SELECT * FROM loans WHERE COALESCE(proximaCuotaExtra, 0) <> 0 AND periodoIrregularN IS NULL'
    ).all();
    if (legacy.length === 0) return;
    const convertir = db.prepare('UPDATE loans SET periodoIrregularN = ?, periodoIrregularDesde = ?, periodoIrregularMora = ?, ' +
      'proximaCuotaExtra = 0, proximaCuotaExtraN = 0 WHERE id = ?');
    const soloLimpiar = db.prepare('UPDATE loans SET proximaCuotaExtra = 0, proximaCuotaExtraN = 0 WHERE id = ?');
    const filaDe = db.prepare('SELECT * FROM payments WHERE id = ?');
    const ultimaPagada = db.prepare("SELECT fechaPago FROM payments WHERE prestamoId = ? AND estadoPago = 'Pagado' " +
      "AND id NOT LIKE '%-ab-%' AND id NOT LIKE '%-ct-%' AND fechaPago < ? ORDER BY fechaPago DESC LIMIT 1");
    db.transaction(() => {
      legacy.forEach(l => {
        const n = +l.proximaCuotaExtraN || 0;
        const fila = n ? filaDe.get(l.id + '-' + n) : null;
        const cuotaPeriodica = l.modalidad === 'Intereses' || l.modalidad === 'Capital + Intereses';
        // Sin fila a la que aplicarlo no hay nada que reproducir: el monto viejo tampoco se
        // aplicaba en ninguna parte.
        if (!fila || !cuotaPeriodica) { soloLimpiar.run(l.id); return; }
        const previa = ultimaPagada.get(l.id, fila.fechaPago);
        const desde = previa ? previa.fechaPago : l.fechaInicio;
        const t = transitoriaDe({ tasaMensual: l.tasaMensual, periodoIrregularDesde: desde, periodoIrregularMora: 0 }, fila);
        const mora = Math.max(0, Math.round(fila.interesPeriodo) - t.prorrateado);
        convertir.run(n, desde, mora, l.id);
      });
    })();
  } catch (e) {
    // No se tumba el arranque: una app que no abre es peor. Pero no se calla.
    console.error('[schema] no se pudo convertir las cuotas transitorias viejas:', e && e.message);
  }
}

module.exports = { aplicarEsquema };
