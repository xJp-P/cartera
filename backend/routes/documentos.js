// backend/routes/documentos.js — los documentos que emite cada accion (2026-12-23, pedido del PO).
//
// Un recibo, un Paz y salvo o una constancia se arman con datos que solo existen en el momento de emitirlos
// (el credito ANTES del pago, los pasos aplicados, lo que se condono en cada cuota). Aqui se guardan esos
// DATOS, no el papel: el Historial los vuelve a pasar por el generador vigente (decision del PO: un papel
// generado de nuevo sale siempre con el diseño de hoy).
//
//   documentos             un documento: su tipo, la fecha en que se emitio y sus datos (JSON). `generado_at`:
//                          la primera vez que el PDF se guardo de verdad (NULL = nunca). `anulado_at`: cuando
//                          se deshizo la accion que lo emitio. Sin clave foranea al prestamo: si el prestamo se
//                          elimina, el papel se conserva.
//   documento_movimientos  que movimientos del Historial cubre. Un cobro en cascada son varios movimientos y
//                          UN recibo; un movimiento tiene, a lo sumo, un documento.
//
// La anulacion NO se escribe aqui: la escribe `POST /api/undo/:id`, en la misma transaccion que restaura los
// datos. Leerla del journal no serviria: se poda (200 entradas, 90 dias).
//
// Guardar un documento no mueve dinero ni cambia un prestamo: queda fuera del journal de deshacer.

const express = require('express');

// Un prestamo semanal de varios años son cientos de cuotas, y la constancia de una condonacion las lleva
// dos veces (antes y despues): los 100 KB por defecto de express.json no alcanzan.
const LIMITE_DOCUMENTO = '10mb';
const TIPOS = ['reciboPago', 'pazYSalvo', 'reciboCorte', 'condonacion', 'unificacion'];

function crearRutasDocumentos(ctx) {
  const { db, genId, ClientError, ahoraLocal, APP_VERSION } = ctx;
  const router = express.Router();

  const insDoc = db.prepare('INSERT INTO documentos(id, creado_at, fecha, tipo, titulo, prestamo_id, datos, anulado_at, app_version) ' +
    'VALUES (@id, @creado_at, @fecha, @tipo, @titulo, @prestamo_id, @datos, @anulado_at, @app_version)');
  const insMov = db.prepare('INSERT INTO documento_movimientos(undo_id, documento_id, orden) VALUES (?, ?, ?)');
  const entrada = db.prepare('SELECT id, scope_tipo, scope_id, estado, undone_at FROM undo_journal WHERE id = ?');
  const yaTiene = db.prepare('SELECT documento_id FROM documento_movimientos WHERE undo_id = ?');

  function publico(d, undo) {
    return { id: d.id, fecha: d.fecha, tipo: d.tipo, titulo: d.titulo, prestamoId: d.prestamo_id,
      generado: d.generado_at || null, anulado: d.anulado_at || null, undo };
  }
  const movimientosDe = id => db.prepare('SELECT undo_id FROM documento_movimientos WHERE documento_id = ? ORDER BY orden').all(id).map(r => r.undo_id);

  // La lista que usa el Historial, sin los datos.
  router.get('/api/documentos', (_req, res) => {
    const undo = {};
    db.prepare('SELECT documento_id, undo_id FROM documento_movimientos ORDER BY documento_id, orden').all()
      .forEach(m => { (undo[m.documento_id] = undo[m.documento_id] || []).push(m.undo_id); });
    res.json(db.prepare('SELECT id, fecha, tipo, titulo, prestamo_id, generado_at, anulado_at FROM documentos ORDER BY rowid DESC').all()
      .map(d => publico(d, undo[d.id] || [])));
  });

  router.get('/api/documentos/:id', (req, res) => {
    const d = db.prepare('SELECT * FROM documentos WHERE id = ?').get(req.params.id);
    if (!d) return res.status(404).json({ error: 'Documento no encontrado' });
    let datos;
    try { datos = JSON.parse(d.datos); } catch (_) { return res.status(500).json({ error: 'Los datos de este documento están dañados y no se puede volver a generar' }); }
    res.json(Object.assign(publico(d, movimientosDe(d.id)), { datos }));
  });

  router.post('/api/documentos', (req, res) => {
    try {
      // FASE 1: todo se valida antes de escribir.
      const b = req.body || {};
      if (TIPOS.indexOf(b.tipo) === -1) throw new ClientError('Tipo de documento desconocido: ' + b.tipo);
      if (typeof b.titulo !== 'string' || !b.titulo.trim()) throw new ClientError('Falta el título del documento');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.fecha || '')) || isNaN(new Date(b.fecha + 'T12:00:00').getTime())) throw new ClientError('La fecha del documento no es válida');
      if (!b.datos || typeof b.datos !== 'object' || Array.isArray(b.datos)) throw new ClientError('Faltan los datos del documento');
      const undo = Array.isArray(b.undo) ? b.undo.filter((u, i, a) => typeof u === 'string' && u && a.indexOf(u) === i) : [];
      if (!undo.length) throw new ClientError('Falta el movimiento que emitió el documento');
      const movs = undo.map(u => entrada.get(u));
      if (movs.some(m => !m)) throw new ClientError('El movimiento que emitió el documento no existe');
      if (movs.some(m => m.scope_tipo !== 'loan' || m.scope_id !== movs[0].scope_id)) throw new ClientError('Los movimientos de un documento tienen que ser del mismo préstamo');
      if (undo.some(u => yaTiene.get(u))) throw new ClientError('Ese movimiento ya tiene su documento guardado', 409);
      // Si alguno se deshizo antes de que el documento llegara, nace anulado.
      const deshecho = movs.find(m => m.estado === 'deshecho');
      const fila = { id: 'doc-' + genId(), creado_at: ahoraLocal(), fecha: b.fecha, tipo: b.tipo, titulo: b.titulo.trim(),
        prestamo_id: movs[0].scope_id, datos: JSON.stringify(b.datos), anulado_at: deshecho ? (deshecho.undone_at || ahoraLocal()) : null, app_version: APP_VERSION };
      // FASE 2: el documento y sus movimientos, o nada.
      db.transaction(() => {
        insDoc.run(fila);
        undo.forEach((u, i) => insMov.run(u, fila.id, i));
      })();
      res.status(201).json(publico(fila, undo));
    } catch (e) {
      if (e instanceof ClientError) return res.status(e.code).json({ error: e.message });
      throw e;
    }
  });

  // El PDF se guardo de verdad. Solo cuenta la primera vez: desde ahi, el papel sale con «Generado de nuevo el…».
  router.put('/api/documentos/:id/generado', (req, res) => {
    const d = db.prepare('SELECT * FROM documentos WHERE id = ?').get(req.params.id);
    if (!d) return res.status(404).json({ error: 'Documento no encontrado' });
    if (!d.generado_at) {
      d.generado_at = ahoraLocal();
      db.prepare('UPDATE documentos SET generado_at = ? WHERE id = ?').run(d.generado_at, d.id);
    }
    res.json(publico(d, movimientosDe(d.id)));
  });

  return router;
}

module.exports = { crearRutasDocumentos, LIMITE_DOCUMENTO };
