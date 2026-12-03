// backend/routes/config.js — clave-valor de configuracion.
//
// Extraido de `server.js` en la Etapa 2 (A5) del refactor. Codigo VERBATIM
// (unica sustitucion: `app.X` -> `router.X`).
//
// `PUT /api/config` esta FUERA del journal de undo por decision de negocio (no es
// una mutacion financiera), pero SI es atomico: la atomicidad es independiente del
// undo.

const express = require('express');

module.exports = function crearRutasConfig(ctx) {
  const { db } = ctx;
  const router = express.Router();

  // ── API: Config ───────────────────────────────────────────────────────────
  router.get('/api/config', (_req, res) => {
    const rows = db.prepare('SELECT key, value FROM config').all();
    res.json(Object.fromEntries(rows.map(r => [r.key, r.value])));
  });

  // Bloque 5 (post-4.1.7, decision del PO): solo se guardan las claves que la app usa. Antes se
  // aceptaba cualquier clave y cualquier valor, siempre con 200: un error de escritura quedaba
  // guardado sin aviso. Las marcas de migracion (`mig_*`) las escribe el arranque, no esta ruta.
  //   datos_pago — el texto de "Como pagar" (Desarrollador); cualquier texto, tambien vacio.
  //   trm        — la TRM de referencia; un numero mayor que 0.
  const CLAVES = {
    datos_pago: v => (typeof v === 'string' || typeof v === 'number') ? null : 'los datos de pago tienen que ser texto',
    trm: v => (v !== '' && v !== null && typeof v !== 'object' && isFinite(+v) && +v > 0) ? null : 'la TRM tiene que ser un número mayor que 0',
  };

  router.put('/api/config', (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'La configuración tiene que ser un objeto de claves y valores.' });
    }
    const desconocidas = Object.keys(body).filter(k => !Object.prototype.hasOwnProperty.call(CLAVES, k));
    if (desconocidas.length) {
      return res.status(400).json({ error: 'Clave de configuración desconocida: ' + desconocidas.join(', ') +
        '. Las permitidas son: ' + Object.keys(CLAVES).join(', ') + '.' });
    }
    for (const k of Object.keys(body)) {
      const motivo = CLAVES[k](body[k]);
      if (motivo) return res.status(400).json({ error: 'Valor inválido para "' + k + '": ' + motivo + '.' });
    }
    const stmt = db.prepare('INSERT OR REPLACE INTO config(key, value) VALUES (?, ?)');
    // ATOMICO: guarda TODAS las claves o ninguna (antes, un fallo a mitad del bucle dejaba la
    // configuracion a medio guardar). No se journaliza: no es una operacion financiera.
    db.transaction(() => {
      for (const [k, v] of Object.entries(body)) stmt.run(k, String(v));
    })();
    res.json({ ok: true });
  });

  return router;
};
