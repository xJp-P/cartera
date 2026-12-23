// tests/cascada-cobro.js — el ORQUESTADOR de cobro en cascada, contra el server REAL.
//
// Que se prueba aqui y por que:
//
// 1. `planCascada` es codigo del FRONTEND (public/js/core/cascada.js) y se carga con
//    el mismo aplanador de modulos que usan las demas suites: se ejecuta el archivo
//    REAL, no una reimplementacion.
// 2. Los pasos del plan se disparan contra el `server.js` REAL sobre una COPIA de la
//    BD. Eso es lo unico que demuestra la afirmacion central de la feature: que la
//    cascada se puede armar SIN matematica nueva en el backend, solo ordenando
//    llamadas a `/partial` y `/abono`.
// 3. La cadena es multi-peticion y NO es una transaccion. Por eso la prueba mas
//    importante es la del FALLO A MITAD (seccion D): que se corte al primer error,
//    que lo ya aplicado quede integro, y que lo posterior no se toque.
// 4. El modal PROMETE como quedara el cronograma, y lo dibuja con `filasPreview`, una
//    segunda implementacion de `buildSchedule`. La seccion F ata esas dos copias contra
//    el motor real: es la clase de divergencia silenciosa que causo el Bug #51.
//
// Ejecutar:  ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron tests/cascada-cobro.js

const fs   = require('fs');
const vm   = require('vm');
const path = require('path');
const http = require('http');
const { Reporter }          = require('./lib/report');
const { copiaDeProduccion } = require('./lib/db');
const { REPO, FIXTURE_DB }  = require('./lib/paths');

const R = new Reporter('cascada-cobro');

// ── RELOJ: calendario CONGELADO, reloj de ids INTACTO ────────────────────────
// La auto-mora del arranque (`hoyStr()` en backend/db/housekeeping.js) marca En Mora
// toda cuota Pendiente ya vencida, de modo que el estado con el que arrancan estas
// pruebas DEPENDE del dia en que se corran. El 2026-09-02 eso dejo sin caso a las
// secciones C y F —que necesitan un C+I SIN mora, porque prueban que la cascada
// degenera en un abono simple— y sus ANTI-VACIO se pusieron en rojo sin que nada del
// producto hubiera cambiado. Es la misma caducidad que la v2.6.2 corrigio en `e2e-api`.
//
// Se congela en el MISMO instante que ya usa `pdf-render`: 31-jul-2026. No es un numero
// a dedo — a esa fecha NINGUNA cuota Pendiente del fixture esta vencida, asi que la
// auto-mora reproduce exactamente los `estadoPago` guardados. Es la fecha de referencia
// del propio fixture, y con ella los casos que cada seccion necesita existen siempre:
// mora guardada para A/B/D/G y creditos limpios para C/F.
//
// OJO — `Date.now()` se deja REAL A PROPOSITO, y no es cosmetica. El id de un abono es
// `${loanId}-ab-${Date.now()}` (backend/routes/loans.js) y las cuotas se insertan con
// INSERT OR REPLACE: con el reloj congelado, dos abonos al mismo credito generarian el
// MISMO id y el segundo borraria al primero en silencio. En el backend `Date.now()` solo
// construye ids (3 sitios) y `new Date()` solo hace calendario (2), asi que la linea
// entre lo que se congela y lo que no es limpia.
const RelojReal = Date;
const INSTANTE_FIJO = new RelojReal(2026, 6, 31, 12, 0, 0);   // 31-jul-2026 12:00 local
global.Date = class extends RelojReal {
  constructor(...args) { if (args.length === 0) super(INSTANTE_FIJO.getTime()); else super(...args); }
  static now() { return RelojReal.now(); }   // ids unicos: NO se congela
};

// ── Carga del modulo real de cascada (aplanado, como en load-frontend) ────────
const RE_IMPORT = /^[ \t]*import\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]\s*;?[ \t]*$/gm;
function aplanar(entrada, vistos, orden) {
  const abs = path.resolve(entrada);
  if (vistos.has(abs)) return;
  vistos.add(abs);
  let src = fs.readFileSync(abs, 'utf8');
  const deps = [];
  let m; RE_IMPORT.lastIndex = 0;
  while ((m = RE_IMPORT.exec(src)) !== null) deps.push(m[1]);
  for (const d of deps) {
    if (!d.startsWith('.') && !d.startsWith('/')) continue;
    aplanar(path.resolve(path.dirname(abs), d), vistos, orden);
  }
  src = src.replace(RE_IMPORT, '')
    .replace(/^[ \t]*export\s+(?=(?:const|let|var|function|class|async)\b)/gm, '')
    .replace(/^[ \t]*export\s*\{[^}]*\}\s*;?[ \t]*$/gm, '');
  orden.push(src);
}
// `calculo.js` entra en el mismo contexto porque la seccion F necesita `filasPreview`
// —el espejo del motor que dibuja el preview del modal— junto con `_pmt`/`_tasaPeriodo`,
// que son los que el propio CobroModal usa para alimentarlo.
//
// `pdf/recibo-cobro.js` entra por la seccion G, que comprueba que el PAPEL que se le
// entrega al deudor no contradiga lo que el motor acaba de persistir. Necesita un DOM
// minimo: el generador solo lee el tema de `document.documentElement` y emite por
// `electronAPI.printPDF`, que aqui se sustituye por una captura del HTML.
function cargarCascada() {
  const orden = [], vistos = new Set();
  aplanar(path.join(REPO, 'public', 'js', 'core', 'cascada.js'), vistos, orden);
  aplanar(path.join(REPO, 'public', 'js', 'core', 'calculo.js'), vistos, orden);
  aplanar(path.join(REPO, 'public', 'js', 'pdf', 'recibo-cobro.js'), vistos, orden);
  aplanar(path.join(REPO, 'public', 'js', 'pdf', 'propuesta-abono.js'), vistos, orden);
  const pdfs = [];
  const sb = {
    console,
    // El mismo reloj del servidor: desde 2026-12-17 la cascada mira que cuota vence HOY (Bug #106).
    Date: global.Date,
    document: { documentElement: { getAttribute: () => 'light' } },
    window:   { electronAPI: { printPDF: (html, fname) => { pdfs.push({ html, fname }); } } },
  };
  sb.globalThis = sb;
  const ctx = vm.createContext(sb);
  vm.runInContext(orden.join('\n'), ctx);
  const api = vm.runInContext(
    '({planCascada,cobrableTotal,contextoCascada,proyeccionCobro,filasPreview,previewRecalculo,aplicarTransitoriaPreview,' +
    '_pmt,_tasaPeriodo,generateReciboCobro,generatePropuestaAbono,saldoConCaja,pendCuota,imputarCobros,cobrosDe,rbMedia,' +
    'cierraEnDolares,faltaUSD,dolaresPorPago,gananciaDe,previoCobro,pasoDePago})', ctx);
  api.pdfs = pdfs;
  return api;
}

// ── Servidor real sobre copia ────────────────────────────────────────────────
const PORT = 3971;
// La seccion F levanta su PROPIA copia y su propio servidor (ver alli el por que),
// asi que `pedir` y `ejecutarPlan` aceptan un puerto.
const PORT_F = 3972;
// La seccion G hace lo mismo: su propia copia, su propio servidor.
const PORT_G = 3973;
function pedir(method, ruta, body, port) {
  return new Promise((res, rej) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({
      host: '127.0.0.1', port: port || PORT, path: ruta, method,
      headers: Object.assign({ 'Content-Type': 'application/json' },
        data ? { 'Content-Length': Buffer.byteLength(data) } : {}),
    }, x => {
      let b = '';
      x.on('data', c => b += c);
      x.on('end', () => { let j = null; try { j = JSON.parse(b || '{}'); } catch (_) {} res({ status: x.statusCode, json: j }); });
    });
    r.on('error', rej);
    if (data) r.write(data);
    r.end();
  });
}

// Replica EXACTA de `_doCobroCascada` (app.js): en serie, corta al primer fallo.
// Se replica en vez de importarse porque vive dentro del componente App y sacarlo
// de ahi solo para el test cambiaria el codigo de produccion por conveniencia del
// arnes. Lo que se verifica aqui es el CONTRATO: orden, corte y campos enviados.
// Igual que `ejecutarPlan` pero mandando el recalculo que el usuario eligio, que es
// lo que hace `_doCobroCascada` desde v2.9.6.
async function ejecutarPlanRecalc(loanId, plan, fecha, obs, port, modo, valor) {
  const estado = { ok: true, hechos: [], error: null, pasoFallido: null };
  for (const paso of plan.pasos) {
    const r = paso.tipo === 'partial'
      ? await pedir('POST', '/api/payments/' + paso.payId + '/partial',
          { monto: paso.cajaCOP, fecha, observaciones: obs, montoUSD: paso.obligacionUSD || 0 }, port)
      : await pedir('POST', '/api/loans/' + loanId + '/abono',
          { monto: paso.obligacionCOP, fecha, observaciones: obs, montoUSD: paso.obligacionUSD || 0,
            montoCOPRecibido: paso.cajaCOP, liquidar: false, recalcMode: modo, recalcValor: valor, intExtra: 0 }, port);
    if (r.status >= 400 || !r.json || r.json.error) {
      estado.ok = false;
      estado.error = (r.json && r.json.error) || ('HTTP ' + r.status);
      estado.pasoFallido = paso;
      break;
    }
    estado.hechos.push(paso);
  }
  return estado;
}

async function ejecutarPlan(loanId, plan, fecha, obs, port) {
  const estado = { ok: true, hechos: [], error: null, pasoFallido: null };
  for (const paso of plan.pasos) {
    const r = paso.tipo === 'partial'
      ? await pedir('POST', '/api/payments/' + paso.payId + '/partial',
          { monto: paso.cajaCOP, fecha, observaciones: obs, montoUSD: paso.obligacionUSD || 0 }, port)
      : await pedir('POST', '/api/loans/' + loanId + '/abono',
          { monto: paso.obligacionCOP, fecha, observaciones: obs, montoUSD: paso.obligacionUSD || 0,
            montoCOPRecibido: paso.cajaCOP, liquidar: false, recalcMode: 'mantener', recalcValor: null, intExtra: 0 }, port);
    if (r.status >= 400 || !r.json || r.json.error) {
      estado.ok = false;
      estado.error = (r.json && r.json.error) || ('HTTP ' + r.status);
      estado.pasoFallido = paso;
      break;
    }
    estado.hechos.push(paso);
  }
  return estado;
}

(async function main() {
  const { planCascada, cobrableTotal, proyeccionCobro, filasPreview, previewRecalculo, aplicarTransitoriaPreview, _pmt, _tasaPeriodo,
          generateReciboCobro, generatePropuestaAbono, saldoConCaja, imputarCobros, cobrosDe, rbMedia, pdfs } = cargarCascada();
  // La seccion J necesita el mismo buzon de PDFs con otro nombre, porque comparte
  // scope con la G y alli `pdfs` ya esta en uso.
  const pdfsCascada = pdfs;
  R.check('el modulo real de cascada se cargo', typeof planCascada === 'function' && typeof cobrableTotal === 'function');
  R.check('el modulo real de calculo se cargo (preview del cronograma)',
    typeof filasPreview === 'function' && typeof _pmt === 'function' && typeof _tasaPeriodo === 'function');
  R.check('el generador real del recibo consolidado se cargo',
    typeof generateReciboCobro === 'function' && typeof saldoConCaja === 'function');

  const DB = copiaDeProduccion('cascada-cobro');
  const app = require(path.join(REPO, 'backend', 'server.js'))(DB);
  const srv = http.createServer(app);
  await new Promise(ok => srv.listen(PORT, '127.0.0.1', ok));

  const Database = require(path.join(REPO, 'node_modules', 'better-sqlite3'));
  const conDb = fn => { const d = new Database(DB, { readonly: true }); try { return fn(d); } finally { d.close(); } };
  const esAbono = p => p.id.indexOf('-ab-') !== -1;
  const hoy = new Date().toISOString().slice(0, 10);

  const cargar = () => ({
    loans: conDb(d => d.prepare('SELECT * FROM loans').all()),
    pays:  conDb(d => d.prepare('SELECT * FROM payments').all()),
  });

  // Capital pendiente canonico: origCOP - suma abonoCapital de Pagadas.
  const capitalPendiente = (loan, pays) => {
    const orig = loan.moneda === 'USD' ? Math.round(loan.montoOrigen * loan.trmAcordada) : Math.round(loan.montoOrigen);
    const cap = pays.filter(p => p.prestamoId === loan.id && p.estadoPago === 'Pagado')
      .reduce((s, p) => s + p.abonoCapital, 0);
    return orig - Math.round(cap);
  };
  // Caja total registrada, leida del ledger `recibos` (fuente de verdad del flujo).
  const cajaDeFecha = (pays, loanId, fecha) => pays.filter(p => p.prestamoId === loanId).reduce((s, p) => {
    let ev = []; try { ev = JSON.parse(p.recibos || '[]'); } catch (_) {}
    if (Array.isArray(ev) && ev.length) return s + ev.filter(e => e.fecha === fecha).reduce((a, e) => a + Math.round(e.cop || 0), 0);
    // Sin ledger (abonos): se cae a montoCOPRecibido si la fila es de esa fecha.
    return s + ((p.fechaPago === fecha && esAbono(p)) ? Math.round(p.montoCOPRecibido || 0) : 0);
  }, 0);

  // ── A — CREDITO USD CON MORA: la cascada completa ──────────────────────────
  R.seccion('A — credito USD con mora: mora primero, remanente a capital');
  {
    let { loans, pays } = cargar();
    const loan = loans.find(l => l.moneda === 'USD' && l.estado === 'Activo' && l.modalidad === 'Capital + Intereses' &&
      pays.some(p => p.prestamoId === l.id && p.estadoPago === 'En Mora' && !esAbono(p)));
    R.check('A ANTI-VACIO: hay un C+I en USD con mora', !!loan);
    if (loan) {
      const cob = cobrableTotal(loan, pays);
      const moraUSD = Math.round(cob.mora / loan.trmAcordada * 100) / 100;
      // Se cobra la mora entera + un poco mas, para que haya paso de abono.
      const usd = Math.round((moraUSD + 100) * 100) / 100;
      const caja = Math.round(usd * loan.trmAcordada * 0.82); // TRM del dia por debajo de la pactada
      const plan = planCascada(loan, pays, { obligacionUSD: usd, cajaCOP: caja, obligacionCOP: 0 });

      R.check('A el plan pone la mora ANTES del abono',
        plan.pasos.length >= 2 && plan.pasos[0].tipo === 'partial' && plan.pasos[plan.pasos.length - 1].tipo === 'abono',
        plan.pasos.map(p => p.tipo).join(' -> '));
      R.eq('A la suma de los pasos == lo aplicado',
        plan.pasos.reduce((s, p) => s + p.obligacionCOP, 0), plan.totales.aplicado);
      R.eq('A la caja repartida == la caja declarada',
        plan.pasos.reduce((s, p) => s + p.cajaCOP, 0), caja);

      const capAntes = capitalPendiente(loan, pays);
      const est = await ejecutarPlan(loan.id, plan, hoy, 'test cascada');
      R.check('A los ' + plan.pasos.length + ' pasos se aplicaron sin error', est.ok, est.error || '');

      ({ loans, pays } = cargar());
      const loanD = loans.find(l => l.id === loan.id);
      R.eq('A no quedan cuotas En Mora',
        pays.filter(p => p.prestamoId === loan.id && p.estadoPago === 'En Mora' && !esAbono(p)).length, 0);
      // La obligacion extinguida es capital + interes; el capital pendiente baja solo
      // por la parte de capital (mora + abono), nunca por el interes cobrado.
      const capDespues = capitalPendiente(loanD, pays);
      R.eq('A el capital pendiente bajo EXACTAMENTE el capital imputado',
        capAntes - capDespues, plan.totales.capitalMora + plan.totales.abonoCapital);
      R.eq('A la caja del dia == lo que el usuario dijo haber recibido',
        cajaDeFecha(pays, loan.id, hoy), caja);
      R.check('A el capital pendiente nunca es negativo', capDespues >= 0, String(capDespues));
    }
  }

  // ── B — MULTIPLES CUOTAS EN MORA: orden y corte ────────────────────────────
  R.seccion('B — varias cuotas en mora: se cobran de la mas antigua a la mas nueva');
  {
    const { loans, pays } = cargar();
    const loan = loans.find(l => l.estado === 'Activo' &&
      pays.filter(p => p.prestamoId === l.id && p.estadoPago === 'En Mora' && !esAbono(p)).length >= 2);
    R.check('B ANTI-VACIO: hay un credito con 2+ cuotas en mora', !!loan);
    if (loan) {
      const esUSD = loan.moneda === 'USD';
      const cob = cobrableTotal(loan, pays);
      // Monto que cubre la primera mora entera y deja a la segunda a medias.
      const objetivo = Math.round(cob.mora * 0.6);
      const plan = planCascada(loan, pays, esUSD
        ? { obligacionUSD: Math.round(objetivo / loan.trmAcordada * 100) / 100, cajaCOP: objetivo, obligacionCOP: 0 }
        : { obligacionCOP: objetivo, cajaCOP: objetivo, obligacionUSD: 0 });

      const fechas = plan.pasos.filter(p => p.tipo === 'partial').map(p => p.fechaPago);
      const ordenadas = fechas.slice().sort();
      R.check('B las cuotas van en orden cronologico', JSON.stringify(fechas) === JSON.stringify(ordenadas), fechas.join(', '));
      R.check('B no se abre una cuota nueva sin haber saldado la anterior',
        plan.pasos.filter(p => p.tipo === 'partial').every((p, i, arr) => i === arr.length - 1 || p.salda),
        plan.pasos.filter(p => p.tipo === 'partial').map(p => p.salda ? 'salda' : 'parcial').join(', '));
      R.check('B sin remanente no se genera paso de abono',
        !plan.pasos.some(p => p.tipo === 'abono'), plan.pasos.map(p => p.tipo).join(' -> '));

      const est = await ejecutarPlan(loan.id, plan, hoy, 'test multi-mora');
      R.check('B la cadena se aplico completa', est.ok, est.error || '');
      const { pays: p2 } = cargar();
      const parcial = plan.pasos.filter(p => p.tipo === 'partial' && !p.salda)[0];
      if (parcial) {
        const fila = p2.find(p => p.id === parcial.payId);
        R.check('B la cuota parcial sigue En Mora con su abono encima',
          fila && fila.estadoPago === 'En Mora' && Math.round(fila.partialPaid) > 0,
          fila ? fila.estadoPago + ' partialPaid=' + Math.round(fila.partialPaid) : 'sin fila');
      }
    }
  }

  // ── C — CREDITO COP SIN MORA: solo abono ───────────────────────────────────
  R.seccion('C — credito COP sin mora: la cascada degenera en un abono simple');
  {
    const { loans, pays } = cargar();
    const loan = loans.find(l => l.moneda === 'COP' && l.estado === 'Activo' && l.modalidad === 'Capital + Intereses' &&
      !pays.some(p => p.prestamoId === l.id && p.estadoPago === 'En Mora' && !esAbono(p)));
    R.check('C ANTI-VACIO: hay un C+I en COP sin mora', !!loan);
    if (loan) {
      const monto = 100000;
      const plan = planCascada(loan, pays, { obligacionCOP: monto, cajaCOP: monto, obligacionUSD: 0 });
      R.eq('C un solo paso', plan.pasos.length, 1);
      R.eq('C y es de tipo abono', plan.pasos[0].tipo, 'abono');
      R.eq('C en COP la caja es la obligacion (sin efecto cambiario)', plan.pasos[0].cajaCOP, plan.pasos[0].obligacionCOP);
      const capAntes = capitalPendiente(loan, pays);
      const est = await ejecutarPlan(loan.id, plan, hoy, 'test cop');
      R.check('C se aplico', est.ok, est.error || '');
      const { loans: l2, pays: p2 } = cargar();
      R.eq('C el capital bajo exactamente el monto abonado',
        capAntes - capitalPendiente(l2.find(x => x.id === loan.id), p2), monto);
    }
  }

  // ── D — FALLO A MITAD: lo aplicado queda integro, lo demas intacto ─────────
  // Es LA prueba de esta arquitectura: la cadena no es transaccional, asi que hay
  // que demostrar que un fallo no deja el credito en un estado a medio construir
  // ni aplica pasos posteriores.
  R.seccion('D — fallo a mitad de la cadena: se corta y nada queda a medias');
  {
    const { loans, pays } = cargar();
    const loan = loans.find(l => l.estado === 'Activo' &&
      pays.some(p => p.prestamoId === l.id && p.estadoPago === 'En Mora' && !esAbono(p)));
    R.check('D ANTI-VACIO: hay un credito con mora para el escenario', !!loan);
    if (loan) {
      const esUSD = loan.moneda === 'USD';
      const cob = cobrableTotal(loan, pays);
      const objetivo = Math.round(cob.mora + Math.min(cob.abonable, 200000));
      const plan = planCascada(loan, pays, esUSD
        ? { obligacionUSD: Math.round(objetivo / loan.trmAcordada * 100) / 100, cajaCOP: objetivo, obligacionCOP: 0 }
        : { obligacionCOP: objetivo, cajaCOP: objetivo, obligacionUSD: 0 });
      R.check('D ANTI-VACIO: el plan tiene 2+ pasos (mora y abono)', plan.pasos.length >= 2,
        plan.pasos.map(p => p.tipo).join(' -> '));

      if (plan.pasos.length >= 2) {
        // Se sabotea el ULTIMO paso apuntandolo a un prestamo inexistente: el backend
        // responde 404 y la cadena debe cortarse ahi, con los previos ya aplicados.
        const capAntes = capitalPendiente(loan, pays);
        const planRoto = { pasos: plan.pasos.slice() };
        const ultimo = planRoto.pasos[planRoto.pasos.length - 1];
        const est = await ejecutarPlan('NO-EXISTE-' + loan.id,
          { pasos: [planRoto.pasos[0], ultimo] }, hoy, 'test fallo');

        R.check('D la cadena reporta fallo', est.ok === false, JSON.stringify(est.error));
        R.eq('D se aplico exactamente 1 paso antes de cortar', est.hechos.length, 1);
        R.eq('D el paso que fallo es el saboteado', est.pasoFallido && est.pasoFallido.tipo, ultimo.tipo);

        const { loans: l2, pays: p2 } = cargar();
        const loanD = l2.find(x => x.id === loan.id);
        const capDespues = capitalPendiente(loanD, p2);
        // El primer paso (la mora) SI se aplico: el capital bajo por su parte de capital.
        R.eq('D el capital refleja SOLO el paso aplicado',
          capAntes - capDespues, planRoto.pasos[0].capital);
        R.check('D el credito quedo en un estado consistente (capital >= 0)', capDespues >= 0, String(capDespues));
        // Y el journal tiene UNA sola entrada nueva: lo aplicado es reversible pieza a pieza.
        const journal = conDb(d => d.prepare(
          "SELECT COUNT(*) c FROM undo_journal WHERE scope_id=? AND estado='disponible'").get(loan.id).c);
        R.check('D lo aplicado quedo en el journal (reversible por separado)', journal > 0, 'entradas=' + journal);
      }
    }
  }

  // ── E — el plan NUNCA propone mas de lo que se debe ────────────────────────
  R.seccion('E — propiedad: el plan jamas imputa mas de lo cobrable');
  {
    const { loans, pays } = cargar();
    let casos = 0, violaciones = 0;
    for (const loan of loans.filter(l => l.estado === 'Activo')) {
      const cob = cobrableTotal(loan, pays);
      if (cob.total <= 0) continue;
      const esUSD = loan.moneda === 'USD';
      // Se prueba por debajo, justo en el techo y por encima.
      for (const factor of [0.13, 0.5, 1, 1.4]) {
        const obj = Math.round(cob.total * factor);
        if (obj <= 0) continue;
        const plan = planCascada(loan, pays, esUSD
          ? { obligacionUSD: Math.round(obj / loan.trmAcordada * 100) / 100, cajaCOP: obj, obligacionCOP: 0 }
          : { obligacionCOP: obj, cajaCOP: obj, obligacionUSD: 0 });
        casos++;
        // Tolerancia de un peso por dolar: el redondeo a centavos no puede dar mas.
        const tol = esUSD ? Math.ceil(loan.trmAcordada / 100) + 2 : 2;
        if (plan.totales.aplicado > cob.total + tol) { violaciones++; continue; }
        if (plan.totales.abonoCapital > plan.saldoAbonableDespues + tol) { violaciones++; continue; }
        for (const p of plan.pasos.filter(x => x.tipo === 'partial')) {
          const fila = pays.find(x => x.id === p.payId);
          const pend = Math.round(fila.cuotaTotal) - Math.round(fila.partialPaid || 0);
          if (p.obligacionCOP > pend + tol) { violaciones++; break; }
          if (Math.abs(p.interes + p.capital - p.obligacionCOP) > 2) { violaciones++; break; }
        }
        if (factor > 1 && !plan.error) { violaciones++; }  // pasarse debe avisarse
      }
    }
    R.check('E ANTI-VACIO: se probaron combinaciones reales', casos >= 12, 'casos=' + casos);
    R.eq('E ninguna violacion en ' + casos + ' combinaciones', violaciones, 0);
  }

  // ── F — EL PREVIEW DEL CRONOGRAMA ES ESPEJO DEL MOTOR ──────────────────────
  // `CobroModal` promete al usuario como quedaran sus cuotas DESPUES del cobro, y lo
  // dibuja con `filasPreview`, que es una SEGUNDA implementacion de lo que hace
  // `buildSchedule` en el backend. El proyecto ya pago ese precio: el Bug #51 existio
  // porque las dos copias divergieron y nadie se entero (el motor se arreglo en v2.2.0
  // y el preview siguio mal hasta v2.6.2). La cascada es un consumidor NUEVO de ese
  // espejo, asi que aqui se fija: se calcula el preview sobre el estado PREVIO, se
  // ejecuta la cascada contra el motor real, y se comparan fila a fila.
  //
  // Copia y servidor PROPIOS a proposito: si esta seccion dependiera de lo que A-E
  // dejaron, reordenarlas o cambiar sus montos podria dejarla sin cuotas que comparar
  // y el check se volveria verde en vacio, que es justo el modo de fallo que persigue.
  R.seccion('F — el preview del modal coincide con lo que el motor persiste');
  {
    const DB_F = copiaDeProduccion('cascada-preview');
    const appF = require(path.join(REPO, 'backend', 'server.js'))(DB_F);
    const srvF = http.createServer(appF);
    await new Promise(ok => srvF.listen(PORT_F, '127.0.0.1', ok));
    const conDbF = fn => { const d = new Database(DB_F, { readonly: true }); try { return fn(d); } finally { d.close(); } };
    const cargarF = () => ({
      loans: conDbF(d => d.prepare('SELECT * FROM loans').all()),
      pays:  conDbF(d => d.prepare('SELECT * FROM payments').all()),
    });
    await pedir('GET', '/api/payments', null, PORT_F);   // auto-mora, como en la app real

    // Se prueban las DOS formas en que el modal llega al preview: con mora previa
    // (donde `regularConsumed` y `saldoTrasCascada` los fija la cascada) y sin ella
    // (donde el cobro degenera en un abono simple).
    const { loans, pays } = cargarF();
    const capInt = l => l.estado === 'Activo' && l.modalidad === 'Capital + Intereses' &&
      pays.some(p => p.prestamoId === l.id && p.estadoPago === 'Pendiente' && !esAbono(p));
    const conMora = l => pays.some(p => p.prestamoId === l.id && p.estadoPago === 'En Mora' && !esAbono(p));
    const objetivos = [
      { etiqueta: 'con mora previa', loan: loans.filter(capInt).filter(conMora)[0] },
      { etiqueta: 'sin mora',        loan: loans.filter(capInt).filter(l => !conMora(l))[0] },
    ];
    R.check('F ANTI-VACIO: hay un C+I con mora y otro sin mora',
      !!objetivos[0].loan && !!objetivos[1].loan,
      objetivos.map(o => o.etiqueta + '=' + (o.loan ? o.loan.id : 'NINGUNO')).join(', '));

    let filasComparadas = 0;
    for (const obj of objetivos) {
      const loan = obj.loan;
      if (!loan) continue;
      const esUSD = loan.moneda === 'USD';
      const cob = cobrableTotal(loan, pays);
      // Hace falta que el plan incluya un ABONO: es el paso que regenera el cronograma.
      // Sin abono el motor no recalcula nada y el espejo no se ejercita.
      const objetivoCOP = Math.round(cob.mora + Math.min(cob.abonable, Math.max(100000, cob.abonable * 0.2)));
      const plan = planCascada(loan, pays, esUSD
        ? { obligacionUSD: Math.round(objetivoCOP / loan.trmAcordada * 100) / 100, cajaCOP: objetivoCOP, obligacionCOP: 0 }
        : { obligacionCOP: objetivoCOP, cajaCOP: objetivoCOP, obligacionUSD: 0 });
      R.check('F (' + obj.etiqueta + ') ANTI-VACIO: el plan incluye un abono, que es lo que regenera el cronograma',
        plan.ok && plan.pasos.some(p => p.tipo === 'abono'),
        (plan.error || '') + ' | ' + plan.pasos.map(p => p.tipo).join(' -> '));
      if (!plan.ok || !plan.pasos.some(p => p.tipo === 'abono')) continue;

      // REPLICA EXACTA del bloque `cronoPreview` de CobroModal.js. Si aquello cambia y
      // esto no, el check deja de medir lo que el usuario ve: van juntos a proposito.
      const saldo   = plan.saldoTrasCascada;
      const n       = Math.max(0, (+loan.plazoMeses || 0) - plan.ctx.regularConsumed);
      const r       = _tasaPeriodo((+loan.tasaMensual || 0) / 100, loan.frecuencia || 'Mensual');
      const nominal = Math.round(_pmt(r, n, saldo));
      const filas   = filasPreview(saldo, r, n, false, nominal);
      aplicarTransitoriaPreview(loan, filas, plan.ctx.regularConsumed + 1, saldo, pays);
      R.check('F (' + obj.etiqueta + ') ANTI-VACIO: el preview dibuja filas', filas.length > 0, 'n=' + n);

      const est = await ejecutarPlan(loan.id, plan, hoy, 'test preview', PORT_F);
      R.check('F (' + obj.etiqueta + ') la cascada se aplico contra el motor real', est.ok, est.error || '');
      if (!est.ok) continue;

      const post = cargarF().pays
        .filter(p => p.prestamoId === loan.id && !esAbono(p) && p.estadoPago === 'Pendiente')
        .sort((a, b) => a.cuotaN - b.cuotaN);
      R.eq('F (' + obj.etiqueta + ') el preview dibuja tantas filas como cuotas persistio el motor',
        filas.length, post.length);

      // Se comparan los TRES numeros de cada fila. Solo la cuota no basta: el Bug #43
      // desviaba el reparto interes/capital dejando el total intacto.
      const dif = [];
      for (let i = 0; i < Math.min(filas.length, post.length); i++) {
        const f = filas[i], p = post[i];
        const dc = Math.round(f.cuota)   - Math.round(p.cuotaTotal);
        const di = Math.round(f.interes) - Math.round(p.interesPeriodo);
        const dk = Math.round(f.capital) - Math.round(p.abonoCapital);
        filasComparadas++;
        if (dc || di || dk) dif.push('#' + p.cuotaN + ' cuota' + (dc >= 0 ? '+' : '') + dc +
          ' int' + (di >= 0 ? '+' : '') + di + ' cap' + (dk >= 0 ? '+' : '') + dk);
      }
      R.check('F (' + obj.etiqueta + ') preview == motor en cuota, interes y capital de cada fila',
        dif.length === 0, dif.join(' | '));
    }
    R.check('F ANTI-VACIO: se comparo un cronograma de verdad', filasComparadas >= 2,
      'filas comparadas=' + filasComparadas);
    srvF.close();
  }

  // ── G — EL PAPEL NO PUEDE CONTRADECIR AL MOTOR ─────────────────────────────
  // El recibo consolidado es lo unico que se lleva el cliente de un cobro en cascada, y
  // la doctrina v2.3.0 (Bug #45) es que el papel y la app nunca digan cosas distintas.
  // Aqui se ejecuta la cascada contra el motor REAL, se genera el recibo con los pasos
  // que EFECTIVAMENTE se aplicaron y con el cronograma ya persistido, y se comprueban
  // cinco cosas sobre el HTML emitido:
  //   1. el hero declara exactamente el dinero que el cliente entrego (la CAJA);
  //   2. los rubros del desglose suman el total aplicado, en la MONEDA VISIBLE — es la
  //      identidad que el Bug #31 rompia al reconciliar en COP y convertir despues;
  //   3. la fila "Capital de cuotas vencidas" aparece si y solo si la mora llevaba
  //      capital, en vez de imprimir un $0 que confundiria al deudor;
  //   4. el saldo impreso es el mismo que muestra la app (`saldoConCaja`, nunca el motor);
  //   5. hay una fila por movimiento aplicado: ni se calla uno ni se inventa otro.
  //
  // Los dos objetivos NO son redundantes: en `Capital + Intereses` una cuota En Mora
  // arrastra capital (3 rubros), mientras que en `Intereses` es puro interes (2 rubros).
  // Son las dos formas del documento, y la segunda es la que verifica el punto 3.
  //
  // La CAJA se aparta a proposito de la obligacion en el caso USD (TRM del dia por
  // debajo de la pactada), para que el recibo tenga que declarar DOS cifras distintas.
  // Con caja == obligacion los checks 1 y 2 serian la misma identidad trivial.
  //
  // Copia y servidor PROPIOS, misma razon que en F: si dependiera de lo que A-F dejaron,
  // reordenarlas podria dejar esta seccion sin mora que cobrar y volverla verde en vacio.
  R.seccion('G — el recibo consolidado dice lo mismo que el motor persistio');
  {
    const DB_G = copiaDeProduccion('cascada-recibo');
    const appG = require(path.join(REPO, 'backend', 'server.js'))(DB_G);
    const srvG = http.createServer(appG);
    await new Promise(ok => srvG.listen(PORT_G, '127.0.0.1', ok));
    const conDbG = fn => { const d = new Database(DB_G, { readonly: true }); try { return fn(d); } finally { d.close(); } };
    const cargarG = () => ({
      loans: conDbG(d => d.prepare('SELECT * FROM loans').all()),
      pays:  conDbG(d => d.prepare('SELECT * FROM payments').all()),
    });
    await pedir('GET', '/api/payments', null, PORT_G);   // auto-mora, como en la app real

    // PRIMER importe de un fragmento. Varias celdas llevan dos cifras (la caja y la TRM
    // del dia), asi que barrer todos los digitos las concatenaria en un numero absurdo.
    // En COP el punto separa miles; en USD es el decimal: hay que ramificar o
    // "USD $283.51" se leeria como 28.351.
    const numDe = t => {
      const x = String(t == null ? '' : t).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ');
      const m = /(USD\s*)?\$\s*([\d.,]+)/.exec(x);
      if (!m) return NaN;
      return m[1] ? parseFloat(m[2].replace(/,/g, ''))
                  : parseInt(m[2].replace(/[^0-9]/g, ''), 10);
    };
    // El recibo de 3.5.0 (`recibo-cobro.js`) dice a donde fue el dinero en FRASES, con cada
    // importe marcado por su clase: `r-i` interes vencido, `r-m` interes del mes, `r-k` capital,
    // `r-a` abono. Ya no hay panel de rubros con "Total aplicado" (repetia el titular): lo que
    // se suma aqui es exactamente lo que el cliente lee.
    const heroDe  = html => (/<div class="r-monto[^"]*">([\s\S]*?)<\/div>/.exec(html) || [])[1];
    const heroSub = html => (/<div class="r-equiv">([\s\S]*?)<\/div>/.exec(html) || [])[1];
    const rubrosDe = (html, esUSD) => {
      const t = { 'r-i': 0, 'r-m': 0, 'r-k': 0, 'r-a': 0 }, hay = {};
      const re = /<(?:b|span) class="(r-[imka])">([^<]*)<\/(?:b|span)>/g;
      let m; while ((m = re.exec(html)) !== null) { t[m[1]] += numDe(m[2]); hay[m[1]] = true; }
      Object.keys(t).forEach(k => { t[k] = esUSD ? Math.round(t[k] * 100) / 100 : Math.round(t[k]); });
      t.total = esUSD ? Math.round((t['r-i'] + t['r-m'] + t['r-k'] + t['r-a']) * 100) / 100 : t['r-i'] + t['r-m'] + t['r-k'] + t['r-a'];
      t.hay = hay;
      return t;
    };
    // post-4.1.6 (opcion A): el capital va en su tarjeta; si coincide con lo que falta (una sola cuota),
    // la tarjeta que queda es «Te falta un solo pago», con la misma cifra.
    // Desde 2026-12-11 (version B del PO) el capital va en "Avance de tu prestamo" ("Capital pendiente"); si
    // "Para cancelar todo hoy" es esa misma cifra, solo va en esa tarjeta (ninguna cifra se repite).
    const saldoCapDe = html => {
      const m = /<span>Capital pendiente<\/span><b>([^<]*)<\/b>/.exec(html) ||
                /<div class="r-tar-l">Para cancelar todo hoy<\/div><div class="r-tar-v">([^<]*)<\/div>/.exec(html);
      return m ? m[1] : null;
    };

    const inicial = cargarG();
    const conMoraG = l => inicial.pays.some(p => p.prestamoId === l.id && p.estadoPago === 'En Mora' && !esAbono(p));
    const candidatos = inicial.loans.filter(l => l.estado === 'Activo' && l.modalidad !== 'Interes Diario').filter(conMoraG);
    const capInt = candidatos.filter(l => l.moneda === 'USD' && l.modalidad === 'Capital + Intereses')[0];
    // El ORDEN importa y es deliberado: el primer objetivo deja un parcial EN VUELO sobre
    // una cuota vencida, que es el unico estado en el que `saldoConCaja` y el saldo del
    // motor DIFIEREN. Sin el, el check del saldo pasaria igual imprimiendo el del motor y
    // no verificaria nada. El segundo termina de cobrar esa misma mora y agrega el abono.
    // Un reordenamiento no deja esto verde en vacio: cada objetivo trae su anti-vacio.
    const objetivosG = [
      { etiqueta: 'USD, parcial sobre cuota vencida', modo: 'parcial', loan: capInt },
      { etiqueta: 'USD, mora con capital + abono',    modo: 'mixto',   loan: capInt },
      { etiqueta: 'COP, mora solo interes + abono',   modo: 'mixto',
        loan: candidatos.filter(l => l.moneda !== 'USD' && l.modalidad === 'Intereses')[0] },
    ];
    R.check('G ANTI-VACIO: hay un credito con capital en mora y otro con mora de puro interes',
      objetivosG.every(o => !!o.loan),
      objetivosG.map(o => o.etiqueta + '=' + (o.loan ? o.loan.id : 'NINGUNO')).join(', '));

    let recibosVerificados = 0;
    const rubrosVistos = {};   // que los tres rubros se hayan ejercitado con valor alguna vez
    for (const obj of objetivosG) {
      const loan = obj.loan;
      if (!loan) continue;
      const et = 'G (' + obj.etiqueta + ') ';
      const esUSD = loan.moneda === 'USD';
      const trm = +loan.trmAcordada || 1;
      const antes = cargarG().pays;

      // 'mixto': toda la mora mas parte del capital amortizable -> el plan tiene los DOS
      // tipos de paso y el recibo debe explicar ambos.
      // 'parcial': solo el interes de la cuota vencida mas parte de su capital -> UN paso
      // que NO la salda, y deja capital imputado sin amortizar.
      const cob = cobrableTotal(loan, antes);
      const c0 = cob.ctx.moraCuotas[0];
      const objetivoCOP = obj.modo === 'parcial'
        ? Math.round(Math.round(c0.interesPeriodo) + Math.round(c0.abonoCapital) * 0.4)
        : Math.round(cob.mora + Math.min(cob.abonable, Math.max(100000, cob.abonable * 0.2)));
      const cajaCOP = esUSD ? Math.round(objetivoCOP * 0.94) : objetivoCOP;
      const oblUSD  = esUSD ? Math.round(objetivoCOP / trm * 100) / 100 : 0;
      const plan = planCascada(loan, antes, esUSD
        ? { obligacionUSD: oblUSD, cajaCOP: cajaCOP, obligacionCOP: 0 }
        : { obligacionCOP: objetivoCOP, cajaCOP: cajaCOP, obligacionUSD: 0 });
      R.check(et + (obj.modo === 'parcial'
          ? 'ANTI-VACIO: el plan es UN parcial que no salda la cuota'
          : 'ANTI-VACIO: el plan mezcla mora y abono (el recibo debe explicar los dos)'),
        plan.ok && (obj.modo === 'parcial'
          ? (plan.pasos.length === 1 && plan.pasos[0].tipo === 'partial' && !plan.pasos[0].salda)
          : (plan.pasos.some(p => p.tipo === 'partial') && plan.pasos.some(p => p.tipo === 'abono'))),
        (plan.error || '') + ' | ' + plan.pasos.map(p => p.tipo + (p.salda ? '(salda)' : '')).join(' -> '));
      if (!plan.ok) continue;

      // Snapshot PREVIO, replica de `_snapshotAbono` (app.js): es lo que el recibo
      // imprime tachado como "antes".
      const lpAntes   = antes.filter(p => p.prestamoId === loan.id);
      const pendAntes = lpAntes.filter(p => !esAbono(p) && p.estadoPago === 'Pendiente').sort((a, b) => a.cuotaN - b.cuotaN);
      const pre = { saldoCaja: saldoConCaja(loan, lpAntes), cuota: pendAntes.length ? pendAntes[0].cuotaTotal : 0 };

      const est = await ejecutarPlan(loan.id, plan, hoy, 'test recibo', PORT_G);
      R.check(et + 'la cascada se aplico contra el motor real', est.ok, est.error || '');
      if (!est.ok) continue;

      const post = cargarG();
      const loanPost = post.loans.find(l => l.id === loan.id);
      const lpPost = post.pays.filter(p => p.prestamoId === loan.id);
      pdfs.length = 0;
      // Se alimenta de `est.hechos` — lo APLICADO, nunca de `plan.pasos`.
      generateReciboCobro(loanPost, post.pays, { fecha: hoy, pasos: est.hechos, pre: pre, observaciones: 'test recibo' });
      R.eq(et + 'se emitio exactamente un documento', pdfs.length, 1);
      if (pdfs.length !== 1) continue;
      const html = pdfs[0].html;
      recibosVerificados++;
      // Se deriva de lo APLICADO (est.hechos), no del plan: son iguales en exito, pero la
      // regla del documento es "lo aplicado" y el test la respeta igual.
      const esperaCapMora = est.hechos.filter(p => p.tipo === 'partial').reduce((s, p) => s + p.capital, 0) > 0;

      // 1. EL HERO DECLARA LO QUE EL CLIENTE ENTREGO.
      if (esUSD) {
        // En USD el protagonista es el dolar. Desde 3.7.0 (decision del PO) es lo UNICO: el
        // recibo de un credito en dolares no lleva ni una cifra en pesos ni la TRM.
        R.check(et + 'el hero declara los dolares entregados',
          Math.abs(numDe(heroDe(html)) - oblUSD) <= 0.05,
          'hero=' + heroDe(html) + ' esperado=' + oblUSD);
        const visible = html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]*>/g, ' ');
        R.check(et + 'el recibo no imprime pesos ni la TRM (3.7.0: solo dolares)',
          !heroSub(html) && !/\$\u00a0\d/.test(visible) && !/\bTRM\b|\bpesos\b|\bCOP\b/.test(visible),
          (/[^.]{0,40}(?:\$\u00a0\d|TRM|pesos|COP)[^.]{0,30}/.exec(visible) || [''])[0]);
        // La CAJA en pesos no desaparece: deja de imprimirse, pero sigue registrada al peso en el
        // ledger, que es de donde sale "Cobros del Mes". Es la cifra que antes cuadraba el papel.
        const cajaDelDia = filas => filas.reduce((s, p) => s + cobrosDe(p).filter(e => e.fecha === hoy)
          .reduce((a, e) => a + Math.round(e.cop), 0), 0);
        R.eq(et + 'la caja en pesos queda registrada en el ledger, exacta',
          cajaDelDia(lpPost) - cajaDelDia(lpAntes), cajaCOP);
      } else {
        R.eq(et + 'el hero declara la caja recibida, exacta', numDe(heroDe(html)), cajaCOP);
      }

      // 2. LO QUE DICEN LAS FRASES == LA OBLIGACION REALMENTE EXTINGUIDA, en la moneda visible
      // (Bug #31). Es el aserto que ata el papel al dinero: cada importe que el cliente lee,
      // sumado, tiene que ser exactamente la deuda que el motor dio por pagada.
      const rub = rubrosDe(html, esUSD);
      const oblAplicada = est.hechos.reduce((s, p) => s + Math.round(p.obligacionCOP), 0);
      R.eq(et + 'intereses + capital + abono declarados == la obligacion realmente extinguida',
        rub.total, esUSD ? Math.round(oblAplicada / trm * 100) / 100 : oblAplicada);

      // 3. CADA RUBRO APARECE SI Y SOLO SI ESTE COBRO LO TIENE.
      // La expectativa se DERIVA de los pasos aplicados, no se cablea: un rubro en cero
      // impreso como "$0" confundiria al deudor, y uno omitido teniendo valor le
      // escondería a donde fue su dinero. Los tres casos se dan de verdad en este bucle:
      // sin capital en la mora (modalidad Intereses) y sin intereses (cuota cuyo interes
      // ya lo cobro el parcial del objetivo anterior).
      const espera = {
        'r-i': est.hechos.reduce((s, p) => s + p.interes, 0) > 0,
        'r-k': esperaCapMora,
        'r-a': est.hechos.filter(p => p.tipo === 'abono').length > 0,
      };
      const nombreRubro = { 'r-i': 'intereses vencidos', 'r-k': 'capital de cuotas vencidas', 'r-a': 'abono a capital' };
      Object.keys(espera).forEach(k => {
        rubrosVistos[k] = rubrosVistos[k] || (!!rub.hay[k] && rub[k] > 0);
        R.check(et + (espera[k] ? ('declara ' + nombreRubro[k])
                                : ('omite ' + nombreRubro[k] + ' en vez de imprimir un cero')),
          espera[k] ? (!!rub.hay[k] && rub[k] > 0) : !rub.hay[k], JSON.stringify(rub));
      });

      // 4. EL SALDO IMPRESO ES EL QUE MUESTRA LA APP (nunca el del motor).
      const cSaldoTxt = saldoCapDe(html);
      const cSaldo = cSaldoTxt === null ? null : { val: cSaldoTxt };
      R.check(et + 'el recibo imprime el saldo de capital resultante', !!cSaldo);
      if (cSaldo) {
        const saldoApp = saldoConCaja(loanPost, lpPost);
        // Saldo del MOTOR, la formula canonica. Con un parcial en vuelo los dos numeros
        // DIFIEREN, y ahi es donde el check muerde: sin este anti-trivial, imprimir el del
        // motor pasaria igual y la doctrina v2.3.0 quedaria sin verificar.
        const origCOP = esUSD ? Math.round(loanPost.montoOrigen * trm) : Math.round(loanPost.montoOrigen);
        const saldoMotor = Math.max(0, origCOP - Math.round(lpPost.filter(p => p.estadoPago === 'Pagado')
          .reduce((s, p) => s + p.abonoCapital, 0)));
        if (obj.modo === 'parcial') {
          R.check(et + 'ANTI-TRIVIAL: con el parcial en vuelo, el saldo con caja NO es el del motor',
            saldoApp !== saldoMotor, 'conCaja=' + saldoApp + ' motor=' + saldoMotor);
        }
        R.eq(et + 'el saldo del recibo == saldoConCaja de la app',
          numDe(cSaldo.val), esUSD ? Math.round(saldoApp / trm * 100) / 100 : Math.round(saldoApp));
      }

      // 5. CADA MOVIMIENTO APLICADO SE NOMBRA. Desde post-4.1.6 (opcion A del PO) "Como se aplico tu
      // pago" es una tabla: una fila por movimiento, y cada cuota aplicada aparece por su fecha.
      const filasAp = ((/Cómo se aplicó tu pago[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/.exec(html) || [, ''])[1].match(/<tr>/g) || []).length;
      R.eq(et + 'una fila por movimiento aplicado', filasAp, est.hechos.length);
      const sinNombrar = est.hechos.filter(p => p.tipo === 'partial' && html.indexOf(rbMedia(p.fechaPago)) === -1);
      R.check(et + 'cada cuota a la que se aplico dinero se nombra por su fecha', sinNombrar.length === 0,
        sinNombrar.map(p => p.fechaPago).join(', '));
    }
    // ── El borde del Bug #31, forzado a proposito ─────────────────────────────
    // En USD, redondear cada rubro por separado y sumarlos NO siempre da lo mismo que
    // redondear el total: 363.25 + 96.74 = 459.99, no 460.00. Por eso el generador ancla
    // el capital al total (capital = obligacion - interes) en vez de convertir rubro a
    // rubro. Con los importes que hay hoy en la cartera esa colision puede no darse nunca
    // —se comprobo: cambiar el anclaje por una conversion rubro a rubro dejaba las tres
    // objetivos en verde—, asi que aqui se BUSCA una combinacion que colisione de verdad
    // y se comprueba que el documento la resuelve.
    //
    // El aserto que muerde no es "los rubros suman el total" (eso es tautologico: el
    // generador calcula el total como la suma de los rubros), sino "el total declarado es
    // la obligacion que de verdad se extinguio". Ahi es donde una reconciliacion mal hecha
    // se separa del dinero.
    {
      const loanU = capInt;
      if (loanU) {
        const trmU = +loanU.trmAcordada || 1;
        const cent = n => Math.round(n / trmU * 100);
        let I = 0, K = 0;
        buscar:
        for (let i = 100000; i < 100400 && !I; i++) {
          for (let k = 200000; k < 200400; k++) {
            if (cent(i) + cent(k) !== cent(i + k)) { I = i; K = k; break buscar; }
          }
        }
        R.check('G ANTI-VACIO: se hallo un reparto donde el redondeo en dolares colisiona',
          I > 0, 'interes=' + I + ' capital=' + K + ' trm=' + trmU +
          ' | rubros=' + (cent(I) + cent(K)) + ' vs total=' + cent(I + K));
        if (I > 0) {
          const post = cargarG();
          const loanPost = post.loans.find(l => l.id === loanU.id);
          const pasoSint = {
            tipo: 'partial', payId: 'sintetico', cuotaN: 1, fechaPago: hoy,
            obligacionCOP: I + K, obligacionUSD: Math.round((I + K) / trmU * 100) / 100,
            interes: I, capital: K, salda: false, restanteCuota: 0, cajaCOP: I + K,
          };
          pdfs.length = 0;
          generateReciboCobro(loanPost, post.pays,
            { fecha: hoy, pasos: [pasoSint], pre: { saldoCaja: 0, cuota: 0 } });
          R.eq('G (borde #31) se emitio el documento', pdfs.length, 1);
          if (pdfs.length === 1) {
            const rB = rubrosDe(pdfs[0].html, true);
            R.check('G (borde #31) la frase declara intereses Y capital', !!rB.hay['r-i'] && !!rB.hay['r-k'], JSON.stringify(rB));
            R.eq('G (borde #31) intereses + capital == la obligacion extinguida, sin perder el centavo',
              rB.total, Math.round((I + K) / trmU * 100) / 100);
          }
        }
      }
    }

    R.check('G ANTI-VACIO: se verificaron los tres recibos', recibosVerificados === 3,
      'recibos verificados=' + recibosVerificados);
    R.check('G ANTI-VACIO: los tres rubros del desglose se ejercitaron con valor',
      ['r-i', 'r-k', 'r-a'].every(k => rubrosVistos[k]),
      JSON.stringify(rubrosVistos));
    srvG.close();
  }


  // ── H — LA PANTALLA DEL COBRO NO PUEDE CONTRADECIR AL PAPEL ────────────────
  // La seccion G fija el PAPEL. Esta fija la PANTALLA desde la que ese papel se
  // aprueba, y son cosas distintas: el usuario ve las dos cifras una al lado de la
  // otra, y hasta v2.9.3 imprimian numeros diferentes en la misma linea.
  //
  // Se ejecuta el componente REAL (`CobroModal`, via el arnes del frontend)
  // sembrando `useState` POR POSICION, que es lo mismo que teclear en el
  // formulario. No hace falta servidor ni copia escribible: el modal es
  // presentacion pura sobre `loan` + `pays`, y aqui no se aplica nada.
  //
  // Lo que se ata:
  //   1. Bug #56 — el campo de dolares se lee como DECIMAL. `parseNum` esta hecha
  //      para los campos en pesos (punto = separador de MILES) y lo borraba, asi
  //      que teclear "12.50" planeaba un cobro de USD 1.250 con el boton ACTIVO.
  //      Es el unico check de esta seccion que toca dinero de verdad.
  //   2. La identidad interes + capital == total, en la MONEDA VISIBLE, en las
  //      TRES superficies del modal: la tarjeta de cada paso, el panel de rubros y
  //      el preview del cronograma (columnas universales v1.18.0 / Bug #31).
  //   3. El "efecto TRM" se mide contra la obligacion REALMENTE extinguida —la que
  //      va anclada al peso exacto de la cuota— y no contra la nominal.
  //   4. Modal y recibo imprimen los MISMOS numeros sobre los mismos pasos.
  //
  // Cada identidad lleva su ANTI-TRIVIAL: se comprueba que la formula ingenua
  // (convertir cada rubro por separado) SI habria descuadrado en el caso elegido.
  // Sin eso, un reparto "amable" dejaria la seccion verde sin probar nada.
  {
    R.seccion('H — el modal del cobro: lectura del monto y aritmetica visible');

    const { cargarFrontend } = require('./lib/load-frontend');
    const fe = cargarFrontend({ silenciarConsola: true });
    fe.sandbox.Date = Date;   // el reloj congelado de esta suite
    const CobroModalReal   = fe.simbolos.CobroModal;
    const generateReciboH  = fe.simbolos.generateReciboCobro;
    const parseDecimalH    = fe.simbolos.parseDecimalInput;

    R.check('H el componente real del modal se cargo', typeof CobroModalReal === 'function');
    R.check('H el generador real del recibo se cargo', typeof generateReciboH === 'function');
    R.check('H el normalizador real del input se cargo', typeof parseDecimalH === 'function');

    // Siembra del estado en el ORDEN en que el componente llama a useState. Si
    // alguien reordena o agrega uno, el plan sale null y los ANTI-VACIO gritan;
    // no puede degradarse en silencio.
    const sembrar = (vals) => {
      let i = 0;
      fe.sandbox.useState = (init) => {
        const v = (i < vals.length && vals[i] !== undefined)
          ? vals[i] : (typeof init === 'function' ? init() : init);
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
    // Mismo lector de dinero que la seccion G: sirve para "$ 1.500.000" y "USD $1,432.13".
    const numH = (t) => {
      const m = /(USD\s*)?\$\s*(-?[\d.,]+)/.exec(String(t == null ? '' : t));
      if (!m) return NaN;
      return m[1] ? parseFloat(m[2].replace(/,/g, ''))
                  : parseInt(m[2].replace(/[^0-9-]/g, ''), 10);
    };
    // El helper `linea()` emite etiqueta y valor adyacentes: el valor es el
    // siguiente token con forma de dinero.
    const trasEtiqueta = (txts, re) => {
      for (let i = 0; i < txts.length - 1; i++) {
        if (!re.test(txts[i])) continue;
        for (let j = i + 1; j < Math.min(i + 3, txts.length); j++) {
          const v = numH(txts[j]);
          if (!isNaN(v)) return v;
        }
      }
      return NaN;
    };
    const r2H = (x) => Math.round(x * 100) / 100;

    const dbH    = new Database(FIXTURE_DB, { readonly: true });
    const paysH  = dbH.prepare('SELECT * FROM payments').all();
    const loansH = dbH.prepare('SELECT * FROM loans').all();
    dbH.close();

    // Credito USD con mora: es el unico escenario donde la moneda visible no es la
    // de calculo, que es justo donde el centavo se pierde.
    const loanH = loansH.find(l => l.moneda === 'USD' && l.modalidad === 'Capital + Intereses' &&
      l.estado === 'Activo' && +l.trmAcordada > 0 &&
      paysH.some(p => p.prestamoId === l.id && p.estadoPago === 'En Mora' && !esAbono(p)));
    R.check('H ANTI-VACIO: hay un C+I en USD con mora en el fixture', !!loanH);

    if (loanH) {
      const trmH  = +loanH.trmAcordada;
      const cobH  = cobrableTotal(loanH, paysH);
      const techo = cobH.total / trmH;

      // Devuelve el arbol pintado y su texto plano: el texto sirve para los rubros
      // (que `linea()` emite como etiqueta + valor adyacentes) y el arbol para la
      // tabla del preview, donde hace falta la estructura de filas y celdas.
      const correr = (tecleado, cajaCOP) => {
        // Se pasa por el MISMO normalizador del input: el estado guarda lo que
        // `parseDecimalInput` produce, no lo que el usuario pulso.
        sembrar(['', parseDecimalH(tecleado), String(cajaCOP), '2026-08-23', '', false, true, null, true]);
        const arbol = pintar(CobroModalReal({
          loan: loanH, pays: paysH, onConfirm: () => Promise.resolve({ ok: true }), onClose: () => {},
        }));
        return { arbol, txts: textos(arbol) };
      };

      // ── 1. Bug #56: el monto en dolares se lee como decimal ─────────────────
      // El valor inflado tiene que CABER bajo el techo cobrable; si se pasara, el
      // sobrante deshabilitaria el boton y el defecto quedaria tapado.
      let casosMonto = 0, huboDecimal = false;
      for (const tecleado of ['12.50', '361.25', '500.00', '500']) {
        const esperado = parseFloat(tecleado);
        if (!(esperado > 0 && esperado <= techo)) continue;
        const aplicado = trasEtiqueta(correr(tecleado, 1500000).txts, /^Total aplicado$/);
        R.eq('H (#56) teclear USD ' + tecleado + ' planea exactamente USD ' + esperado, aplicado, esperado);
        casosMonto++;
        if (tecleado.indexOf('.') !== -1) huboDecimal = true;
      }
      R.check('H ANTI-VACIO: se probaron montos con decimales y sin ellos',
        casosMonto >= 3 && huboDecimal, 'casos=' + casosMonto + ' conDecimal=' + huboDecimal);
      // ANTI-TRIVIAL: si el campo se leyera como los de pesos, "12.50" daria 1250.
      // Sin este check, el anterior pasaria tambien con un fixture de puros enteros.
      R.eq('H ANTI-TRIVIAL: la lectura de campo-en-pesos habria inflado el monto',
        Number(String(parseDecimalH('12.50')).replace(/\./g, '')), 1250);

      // ── 1b. La caja "Estado actual": mora + abonable == el techo anunciado ──
      // Mismo defecto, otra superficie: las tres cifras se convertian por separado y
      // los dos sumandos no daban el total impreso. Visto en la app REAL sobre este
      // mismo credito: 800.00 + 713.98 rotulado 1,513.99.
      //
      // El estado que lo destapa es el del credito con DOS cuotas vencidas, que es a
      // lo que llega la app sola: la auto-mora del arranque pasa a En Mora toda cuota
      // regular ya vencida. Aqui se reproduce moviendo la siguiente Pendiente a mano,
      // en vez de depender de la fecha en que se corra la suite — si dependiera del
      // calendario, esta comprobacion se volveria fuerte o debil segun el dia.
      {
        const sig = paysH
          .filter(p => p.prestamoId === loanH.id && !esAbono(p) && p.estadoPago === 'Pendiente')
          .sort((x, y) => (x.cuotaN || 0) - (y.cuotaN || 0))[0];
        R.check('H ANTI-VACIO: el credito tiene una Pendiente que la auto-mora venceria', !!sig,
          sig ? ('cuota #' + sig.cuotaN) : 'ninguna');

        if (sig) {
          const paysCaja = paysH.map(p => (p.id === sig.id ? Object.assign({}, p, { estadoPago: 'En Mora' }) : p));
          const cCaja = cobrableTotal(loanH, paysCaja);
          // ANTI-TRIVIAL: en ESTE estado, convertir las tres cifras por separado SI
          // se desvia del total. Sin esta comprobacion el check de abajo podria pasar
          // sobre un reparto que no colisiona, sin probar nada.
          R.check('H ANTI-TRIVIAL: con dos cuotas vencidas, convertir aparte SI descuadra',
            r2H(r2H(cCaja.mora / trmH) + r2H(cCaja.abonable / trmH)) !== r2H(cCaja.total / trmH),
            'partes=' + r2H(r2H(cCaja.mora / trmH) + r2H(cCaja.abonable / trmH)) +
            ' total=' + r2H(cCaja.total / trmH));

          sembrar(['', '', '', '2026-08-23', '', false, true, null, true]);
          const tl = textos(pintar(CobroModalReal({
            loan: loanH, pays: paysCaja, onConfirm: () => Promise.resolve({}), onClose: () => {},
          })));
          const eMora = trasEtiqueta(tl, /^Cuotas vencidas por cobrar$/);
          const eAbo  = trasEtiqueta(tl, /^Capital amortizable$/);
          const eTot  = trasEtiqueta(tl, /^Total que se puede cobrar hoy$/);
          R.check('H ANTI-VACIO: la caja de estado imprimio sus tres cifras',
            [eMora, eAbo, eTot].every(v => !isNaN(v)), JSON.stringify([eMora, eAbo, eTot]));
          R.eq('H estado actual: mora + capital amortizable == el techo anunciado',
            r2H(eMora + eAbo), eTot);
        }
      }

      // ── 2. Identidad interes + capital == total en la moneda visible ────────
      // Monto que salda la cuota vencida y deja remanente para el abono: asi se
      // ejercitan los tres rubros del panel y los dos tipos de paso.
      const cobroUSD = Math.min(techo, r2H(cobH.mora / trmH) + 100);
      const cajaH    = Math.round(cobroUSD * (trmH - 130)); // TRM del dia por debajo de la pactada
      const vista    = correr(cobroUSD.toFixed(2), cajaH);
      const txts     = vista.txts;
      const plan     = planCascada(loanH, paysH,
        { obligacionUSD: cobroUSD, obligacionCOP: 0, cajaCOP: cajaH });
      const T = plan.totales;

      R.check('H ANTI-VACIO: el plan tiene mora y abono (los dos tipos de paso)',
        plan.ok && plan.pasos.some(p => p.tipo === 'partial') && plan.pasos.some(p => p.tipo === 'abono'),
        'pasos=' + JSON.stringify(plan.pasos.map(p => p.tipo)));

      const rInt = trasEtiqueta(txts, /^Intereses vencidos$/);
      const rCap = trasEtiqueta(txts, /^Capital de cuotas vencidas$/);
      const rAbo = trasEtiqueta(txts, /^Abono extraordinario a capital$/);
      const rTot = trasEtiqueta(txts, /^Total aplicado$/);
      R.check('H ANTI-VACIO: el panel del modal imprimio sus cuatro rubros',
        [rInt, rCap, rAbo, rTot].every(v => !isNaN(v)),
        JSON.stringify([rInt, rCap, rAbo, rTot]));
      R.eq('H el panel de rubros suma el total aplicado, al centavo', r2H(rInt + rCap + rAbo), rTot);
      // ANTI-TRIVIAL: con la formula vieja (cada rubro convertido por separado)
      // esta misma identidad NO cerraba.
      const ingenuo = r2H(r2H(T.interesMora / trmH) + r2H(T.capitalMora / trmH) + r2H(T.abonoCapital / trmH));
      R.check('H ANTI-TRIVIAL: la conversion rubro a rubro SI descuadraba aqui',
        ingenuo !== r2H(T.aplicado / trmH),
        'ingenuo=' + ingenuo + ' total=' + r2H(T.aplicado / trmH));

      // La tarjeta del paso de mora: intereses + capital == su propio total.
      const iCuota = txts.findIndex(t => /^Cuota #\d+ vencida$/.test(t));
      const iFin   = (() => {
        for (let j = iCuota + 1; j < txts.length; j++) {
          if (/^Abono extraordinario a capital$/.test(txts[j])) return j;
        }
        return txts.length;
      })();
      const card = txts.slice(iCuota, iFin);
      let pTot = NaN;
      for (let j = 1; j < card.length && isNaN(pTot); j++) pTot = numH(card[j]);
      const pInt = trasEtiqueta(card, /intereses\s*$/);
      const pCap = trasEtiqueta(card, /capital\s*$/);
      R.check('H ANTI-VACIO: la tarjeta del paso muestra total, interes y capital',
        iCuota >= 0 && [pTot, pInt, pCap].every(v => !isNaN(v)),
        'tot=' + pTot + ' int=' + pInt + ' cap=' + pCap);
      R.eq('H la tarjeta del paso: interes + capital == el total del paso', r2H(pInt + pCap), pTot);

      // ── 3. Preview del cronograma: columnas universales ─────────────────────
      const filas = nodos(vista.arbol, 'tr')
        .map(tr => nodos(tr, 'td').map(td => numH(textos(td).join(''))))
        .filter(c => c.length === 6 && c.slice(2).every(v => !isNaN(v)));
      R.check('H ANTI-VACIO: el preview del cronograma dibujo filas', filas.length > 0,
        'filas=' + filas.length);
      const malas = filas.filter(c => r2H(c[2] + c[3]) !== c[4]);
      R.check('H preview: INTERES + ABONO A CAPITAL == VALOR CUOTA en todas las filas',
        malas.length === 0, malas.length + ' de ' + filas.length + ' descuadran');

      // ── 4. Efecto TRM contra la obligacion realmente extinguida ─────────────
      const efImpreso = Math.abs(trasEtiqueta(txts, /efecto TRM/));
      const efReal    = Math.abs(T.caja - T.aplicado);
      const efNominal = Math.abs(T.caja - Math.round(cobroUSD * trmH));
      R.check('H ANTI-TRIVIAL: la formula nominal y la anclada difieren en este caso',
        efReal !== efNominal, 'anclada=' + efReal + ' nominal=' + efNominal);
      R.eq('H el efecto TRM se mide contra la obligacion extinguida (anclada)', efImpreso, efReal);

      // ── 4b. LA PUERTA UNICA (v2.9.6) ────────────────────────────────────────
      // El modal absorbio lo que hacia "Abono directo a capital", que ya no existe.
      // Se comprueba que las tres capacidades absorbidas SIGUEN existiendo, porque el
      // riesgo de una fusion es borrar el boton y con el la funcion:
      //   a. `omitirMora`        -> un solo paso de abono (el abono directo de antes);
      //   b. `incluirInteresMes` -> aparece el paso del periodo en curso, y NO se
      //      mezcla con la mora en el desglose;
      //   c. las OPCIONES DE RECALCULO solo se dibujan si hay abono extraordinario.
      {
        // Estado del modal por POSICION: los 9 primeros son los de v2.7.0 y los 4
        // ultimos los de la fusion (incMes, omitMora, recalcMode, recalcInput).
        const correrFusion = (tecleado, cajaCOP, incMes, omitMora, modo, valor) => {
          sembrar(['', parseDecimalH(tecleado), String(cajaCOP), '2026-08-23', '',
                   false, true, null, true, !!incMes, !!omitMora, modo || 'mantener', valor || '']);
          const arbol = pintar(CobroModalReal({
            loan: loanH, pays: paysH, onConfirm: () => Promise.resolve({ ok: true }), onClose: () => {},
          }));
          return { arbol, txts: textos(arbol) };
        };
        const hayTexto = (txts, re) => txts.some(t => re.test(t));

        // Monto que cubre la mora y deja remanente: es el unico que ejercita los tres.
        const grande = Math.min(techo, r2H(cobH.mora / trmH) + 150).toFixed(2);

        // (a) omitirMora: el dinero va integro a capital, sin tocar lo vencido.
        const vOmit = correrFusion(grande, 1500000, false, true);
        R.check('H (fusion) con `omitirMora` no se cobra ninguna cuota vencida',
          !hayTexto(vOmit.txts, /vencida$/), vOmit.txts.filter(t => /vencida/.test(t)).join(' | '));
        R.check('H (fusion) con `omitirMora` el plan es un abono a capital',
          hayTexto(vOmit.txts, /^Abono extraordinario a capital$/));

        // (b) incluirInteresMes: paso propio y rubro propio.
        const vMes = correrFusion(grande, 1500000, true, false);
        // 2026-12-17: el paso, la casilla y el rubro nombran la cuota (antes "Interés del mes").
        const cuotaMes = String((cobH.ctx.proximaCuota || {}).cuotaN);
        const tieneMes = hayTexto(vMes.txts, new RegExp('^Interés de la cuota ' + cuotaMes + '$'));
        R.check('H (fusion) con `incluirInteresMes` aparece el paso del periodo en curso',
          tieneMes, vMes.txts.filter(t => /Interés de/.test(t)).join(' | '));
        if (tieneMes) {
          const rMes = trasEtiqueta(vMes.txts, /^Interés de la cuota \d+, por adelantado$/);
          const rIntV = trasEtiqueta(vMes.txts, /^Intereses vencidos$/);
          const rTotV = trasEtiqueta(vMes.txts, /^Total aplicado$/);
          const rCapV = trasEtiqueta(vMes.txts, /^Capital de cuotas vencidas$/);
          const rAboV = trasEtiqueta(vMes.txts, /^Abono extraordinario a capital$/);
          R.check('H (fusion) el interes del mes se declara APARTE del vencido',
            !isNaN(rMes) && rMes > 0 && rMes !== rIntV, 'mes=' + rMes + ' vencido=' + rIntV);
          // La identidad tiene que seguir cerrando con el rubro nuevo dentro.
          const suma = r2H(rIntV + rMes + (isNaN(rCapV) ? 0 : rCapV) + (isNaN(rAboV) ? 0 : rAboV));
          R.eq('H (fusion) los cuatro rubros siguen sumando el total aplicado', suma, rTotV);
        }
        // ANTI-TRIVIAL: sin el check, ese paso NO puede aparecer.
        R.check('H ANTI-TRIVIAL: sin el check no hay paso de interes del mes',
          !hayTexto(correrFusion(grande, 1500000, false, false).txts, /^Interés de la cuota \d+$/));

        // (c) las opciones de recalculo dependen de que HAYA abono.
        const soloMora = r2H(cobH.mora / trmH).toFixed(2);
        const vSinAbono = correrFusion(soloMora, 1300000, false, false);
        const vConAbono = correrFusion(grande, 1500000, false, false);
        const tieneRecalc = txts => hayTexto(txts, /^QUÉ HACER CON EL CRONOGRAMA$/);
        R.check('H (fusion) sin abono extraordinario NO se ofrecen opciones de recalculo',
          !tieneRecalc(vSinAbono.txts));
        R.check('H (fusion) con abono extraordinario SI se ofrecen',
          tieneRecalc(vConAbono.txts));

        // El preview obedece al modo: acortar el plazo a 1 deja UNA fila.
        const vPlazo = correrFusion(grande, 1500000, false, false, 'modificarPlazo', '1');
        const filasPlazo = nodos(vPlazo.arbol, 'tr')
          .map(tr => nodos(tr, 'td').map(td => numH(textos(td).join(''))))
          .filter(c => c.length === 6 && c.slice(2).every(v => !isNaN(v)));
        R.eq('H (fusion) con `modificarPlazo`=1 el preview dibuja una sola cuota', filasPlazo.length, 1);
        if (filasPlazo.length === 1) {
          R.eq('H (fusion) y esa cuota salda el credito (saldo final 0)', filasPlazo[0][5], 0);
          R.eq('H (fusion) la identidad se mantiene en el preview del modo elegido',
            r2H(filasPlazo[0][2] + filasPlazo[0][3]), filasPlazo[0][4]);
        }
        // Una cuota fija que no cubre ni el interes del primer periodo no salda nunca:
        // el modal tiene que decirlo y NO dejar confirmar.
        const vMal = correrFusion(grande, 1500000, false, false, 'fijarCuota', '1');
        R.check('H (fusion) una cuota fija imposible se rechaza con un aviso',
          hayTexto(vMal.txts, /nunca se saldaría/i), vMal.txts.filter(t => /cuota/i.test(t)).slice(0, 3).join(' | '));

        // ── 4b-bis. LA FILA QUE YA TRAE DINERO ADENTRO LO DICE ──────────────────
        // La franja anuncia el NETO y la tabla, por doctrina, sigue mostrando la cuota
        // ENTERA en VALOR CUOTA (es lo que sostiene INTERES + ABONO A CAPITAL = VALOR
        // CUOTA). Sin la sub-linea el modal daba dos cifras para la misma fecha y nada
        // que las uniera — el defecto que el Product Owner reporto sobre el papel y que
        // vivia igual en la pantalla. Aqui se comprueba sobre el componente REAL que las
        // tres cifras aparecen y que la resta cierra.
        {
          const v = correrFusion(grande, Math.round(+grande * trmH), true, false, 'mantener', '');
          // OJO: `textos()` aplana los fragmentos SUELTOS del arbol, y el monto vive en su
          // propio nodo (`h('b',...)`), separado del rotulo. Hay que juntar por NODO.
          const juntar = (tag, re) => {
            const n = nodos(v.arbol, tag).filter(x => re.test(textos(x).join('')));
            return n.length ? textos(n[n.length - 1]).join('') : '';
          };
          const linea  = juntar('tr',  /esta cuota quedaría con/);
          const franja = juntar('div', /Tu cliente pagará/);
          R.check('H (4b-bis) la primera fila declara lo que ya lleva abonado',
            !!linea, v.txts.filter(t => /quedaría|abonado/.test(t)).slice(0, 3).join(' | '));

          // Las tres cifras de la sub-linea salen del MISMO `proxPago` que alimenta la
          // franja, asi que tienen que cerrar: cuota - abonado = neto.
          const num = t => { const m = /(?:USD\s*)?\$\s*([\d.,]+)/.exec(String(t)); if (!m) return NaN;
            return /USD/.test(String(t)) ? parseFloat(m[1].replace(/,/g, ''))
                                         : parseInt(m[1].replace(/[^0-9]/g, ''), 10); };
          // Sin recortar el prefijo: quitarlo se llevaba el "USD" y la cifra se leia
          // como pesos (29173 en vez de 291.73). `num` ya toma el primer importe.
          const netoFranja = num(franja);
          const netoLinea  = num((linea.split('a pagar')[1] || ''));
          R.check('H (4b-bis) el neto de la sub-linea es el MISMO que el de la franja',
            !isNaN(netoFranja) && !isNaN(netoLinea) && Math.abs(netoFranja - netoLinea) < 0.005,
            'franja=' + netoFranja + '  sub-linea=' + netoLinea);

          // ANTI-TRIVIAL: sin interes adelantado no hay abono encima de la cuota, y la
          // sub-linea NO debe dibujarse. Si apareciera siempre seria ruido en cada cobro.
          const sinMes = correrFusion(grande, Math.round(+grande * trmH), false, false, 'mantener', '');
          R.check('H (4b-bis) ANTI-TRIVIAL: sin adelanto la sub-linea no aparece',
            !sinMes.txts.some(t => /esta cuota quedaría con/.test(t)));
        }
      }

      // ── 4c. LA PROPUESTA QUE SALE DEL MODAL DE VERDAD ───────────────────────
      // La seccion J prueba el helper y el generador, pero les pasa los argumentos ella
      // misma. Eso dejo pasar un defecto real: en el modal, `proy` se calculaba ANTES de
      // `cronoPreview`, asi que por el hoisting de `var` el helper recibia `undefined`
      // por filas y devolvia `totalDespues: null` — la tarjeta "Total por pagar"
      // desaparecia del PDF que va al cliente, sin error de consola ni nada roto a la
      // vista. Aqui se dispara el boton REAL del componente REAL y se mira el documento.
      {
        const vista = correr(cobroUSD.toFixed(2), cajaH);
        const botones = nodos(vista.arbol, 'button')
          .filter(b => /Enviar propuesta al cliente/.test(textos(b).join('')));
        R.eq('H (4c) el modal ofrece el boton de propuesta', botones.length, 1);
        if (botones.length === 1) {
          fe.captura.pdfs.length = 0;
          botones[0].props.onClick();
          R.eq('H (4c) el boton emite exactamente un documento', fe.captura.pdfs.length, 1);
          if (fe.captura.pdfs.length === 1) {
            const htmlP = fe.captura.pdfs[0].html;
            // Lo que el defecto borraba en silencio.
            R.check('H (4c) la propuesta declara cuanto quedaria por pagar',
              htmlP.indexOf('Si sigues con tus cuotas') !== -1,
              'la tarjeta no aparece: `proyeccionCobro` no recibio las filas del preview');
            R.check('H (4c) y trae el cronograma que quedaria',
              htmlP.indexOf('Así quedarían tus cuotas') !== -1);
            // P.D. 4 del PO (post-4.1.6): el modal le pasa el capital antes y despues a la propuesta.
            R.check('H (4c) y el saldo de capital, con el de antes',
              /<div class="r-tar-l">Capital<\/div><div class="r-tar-v">[^<]+<\/div><div class="r-tar-s">antes [^<]+<\/div>/.test(htmlP),
              'la tarjeta no aparece: el modal no le paso capitalAntes / capitalDespues a la propuesta');
            // Y NUNCA puede presentarse como comprobante de dinero recibido.
            R.check('H (4c) la propuesta no se presenta como comprobante',
              htmlP.indexOf('TOTAL RECIBIDO') === -1 && htmlP.indexOf('Total recibido') === -1 &&
              htmlP.indexOf('certifica el dinero') === -1 && htmlP.indexOf('Si abonas') !== -1);
          }
        }
      }

      // (4d) post-4.1.6: un cobro que deja una cuota vencida A MEDIAS. El modal tiene que pasarle a la
      // propuesta lo que sigue vencido (`moraTras`): sin eso decia «no tienes cuotas vencidas» o
      // «quedaria totalmente pagado» (lo destapo la prueba en la app real).
      {
        const poco = r2H(cobH.mora / trmH / 2).toFixed(2);
        const vista = correr(poco, Math.round(+poco * trmH));
        const boton = nodos(vista.arbol, 'button').filter(b => /Enviar propuesta al cliente/.test(textos(b).join('')))[0];
        R.check('H (4d) el modal ofrece la propuesta con un cobro que no salda lo vencido', !!boton);
        if (boton) {
          fe.captura.pdfs.length = 0;
          boton.props.onClick();
          const htmlD = fe.captura.pdfs.length ? fe.captura.pdfs[0].html : '';
          R.check('H (4d) la propuesta dice cuanto seguiria vencido, y no que el credito quede pagado',
            /Seguirían vencidos <b>[^<]+<\/b>/.test(htmlD) && htmlD.indexOf('totalmente pagado') === -1 &&
            htmlD.indexOf('no tienes cuotas vencidas') === -1, htmlD.replace(/<style[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 600));
        }
      }

      // (4e) post-4.1.6: TODO el capital esta en cuotas vencidas (armado en memoria: las por vencer pasan a
      // En Mora) y el cobro deja una a medias. El preview marca «saldado» (no queda capital por amortizar en
      // cuotas futuras) y el modal decia «El credito queda SALDADO» con dinero por deber.
      {
        const paysM = paysH.map(p => (p.prestamoId === loanH.id && !esAbono(p) && p.estadoPago === 'Pendiente') ? Object.assign({}, p, { estadoPago: 'En Mora' }) : p);
        const cobM = cobrableTotal(loanH, paysM);
        const correrM = (usd) => {
          sembrar(['', parseDecimalH(usd), String(Math.round(+usd * trmH)), '2026-08-23', '', false, true, null, true]);
          return textos(pintar(CobroModalReal({ loan: loanH, pays: paysM, onConfirm: () => Promise.resolve({ ok: true }), onClose: () => {} }))).join(' ');
        };
        const tParte = correrM(r2H(cobM.mora / trmH - 50).toFixed(2));
        // Lo vencido en dolares, cuota por cuota (como lo planea la cascada): la suma convertida de una vez
        // podria pasarse un centavo y dejar un sobrante.
        const moraU = paysM.filter(p => p.prestamoId === loanH.id && !esAbono(p) && p.estadoPago === 'En Mora')
          .reduce((t, p) => t + r2H(Math.max(0, Math.round(p.cuotaTotal) - Math.round(p.partialPaid || 0)) / trmH), 0);
        const tTodo = correrM(r2H(moraU).toFixed(2));
        R.check('H (4e) con lo vencido a medias el modal no dice SALDADO: dice cuanto seguiria vencido',
          Math.round(cobM.abonable || 0) === 0 && tParte.indexOf('SALDADO') === -1 && /No quedan cuotas por vencer, pero seguirían vencidos\s+USD\s\$(49\.99|50\.00|50\.01)/.test(tParte),
          tParte.slice(tParte.indexOf('CRONOGRAMA'), tParte.indexOf('CRONOGRAMA') + 200));
        R.check('H (4e) ANTI-TRIVIAL: saldando todo lo vencido, si queda SALDADO',
          tTodo.indexOf('El crédito queda SALDADO') !== -1 && tTodo.indexOf('seguirían vencidos') === -1, tTodo.slice(tTodo.indexOf('CRONOGRAMA'), tTodo.indexOf('CRONOGRAMA') + 200));
      }

      // ── 5. El modal y el recibo imprimen los mismos numeros ─────────────────
      // Mismos pasos, dos renderizadores distintos: es la unica forma de fijar que
      // no vuelvan a divergir. Se alimenta del plan porque en un cobro con exito
      // `hechos === pasos`; la seccion G ya cubre la regla "lo APLICADO".
      fe.captura.pdfs.length = 0;
      generateReciboH(loanH, paysH,
        { fecha: '2026-08-23', pasos: plan.pasos, pre: { saldoCaja: 0, cuota: 0 } });
      R.eq('H el recibo emitio un documento', fe.captura.pdfs.length, 1);
      if (fe.captura.pdfs.length === 1) {
        // Cada importe del recibo va marcado por su clase (desde post-4.1.6, en la tabla).
        const sumaR = { 'r-i': 0, 'r-k': 0, 'r-a': 0 }, hayR = {};
        const reR = /<(?:b|span) class="(r-[ika])">([^<]*)<\/(?:b|span)>/g;
        let mR; while ((mR = reR.exec(fe.captura.pdfs[0].html)) !== null) { sumaR[mR[1]] += numH(mR[2]); hayR[mR[1]] = true; }
        R.check('H ANTI-VACIO: el recibo declaro intereses, capital y abono', !!(hayR['r-i'] && hayR['r-k'] && hayR['r-a']),
          JSON.stringify(sumaR));
        R.eq('H modal == recibo: intereses vencidos',         rInt, r2H(sumaR['r-i']));
        R.eq('H modal == recibo: capital de cuotas vencidas', rCap, r2H(sumaR['r-k']));
        R.eq('H modal == recibo: abono a capital',            rAbo, r2H(sumaR['r-a']));
        R.eq('H modal == recibo: total aplicado',             rTot, r2H(sumaR['r-i'] + sumaR['r-k'] + sumaR['r-a']));
      }
    }
  }

  // ── I — EL INTERES DEL MES: LO PROMETIDO == LO EXTINGUIDO ──────────────────
  // El paso del periodo en curso se cobra con `/partial` sobre una cuota Pendiente. El
  // backend valua la obligacion como `round(montoUSD * trmAcordada)`, asi que el plan
  // tiene que declarar EXACTAMENTE esa formula sobre el mismo input.
  //
  // Con un anclaje al peso del interes (que si es correcto en los pasos que SALDAN una
  // cuota, porque alli el backend fuerza `partialPaid = cuotaTotal`) el plan prometia
  // 147.739 y el backend extinguia 147.755: 16 pesos de deriva entre el recibo que se le
  // entrega al cliente y lo que queda en la base. Copia y servidor propios para no
  // depender de lo que dejaron las secciones anteriores.
  {
    R.seccion('I — interes del mes: el plan declara lo que el backend extingue');
    const DB_I = copiaDeProduccion('cascada-mes');
    const appI = require(path.join(REPO, 'backend', 'server.js'))(DB_I);
    const srvI = http.createServer(appI);
    const PORT_I = 3975;
    await new Promise(ok => srvI.listen(PORT_I, '127.0.0.1', ok));
    const conDbI = fn => { const d = new Database(DB_I, { readonly: true }); try { return fn(d); } finally { d.close(); } };
    await pedir('GET', '/api/payments', null, PORT_I);   // auto-mora, como en la app real

    const loansI = conDbI(d => d.prepare('SELECT * FROM loans').all());
    const paysI  = conDbI(d => d.prepare('SELECT * FROM payments').all());
    // Un credito con interes del mes por cobrar y capital amortizable: hacen falta los
    // dos, porque el defecto solo se ve cuando el paso del mes convive con un abono.
    const objetivo = loansI.filter(l => l.estado === 'Activo' && l.modalidad === 'Capital + Intereses')
      .map(l => ({ l: l, cob: cobrableTotal(l, paysI) }))
      .filter(o => o.cob.interesMes > 0 && o.cob.abonable > 0)
      .sort((a, b) => (b.l.moneda === 'USD' ? 1 : 0) - (a.l.moneda === 'USD' ? 1 : 0))[0];
    R.check('I ANTI-VACIO: hay un C+I con interes del mes y capital amortizable',
      !!objetivo, objetivo ? objetivo.l.id : 'ninguno');

    if (objetivo) {
      const loan = objetivo.l, cob = objetivo.cob, esUSD = loan.moneda === 'USD';
      const totalCOP = cob.mora + cob.interesMes + Math.round(cob.abonable * 0.3);
      const entrada = esUSD
        ? { obligacionUSD: Math.round(totalCOP / loan.trmAcordada * 100) / 100,
            cajaCOP: Math.round(totalCOP * 0.95), obligacionCOP: 0 }
        : { obligacionCOP: totalCOP, cajaCOP: totalCOP, obligacionUSD: 0 };
      const plan = planCascada(loan, paysI, entrada, { incluirInteresMes: true });
      const pasoMes = plan.pasos.filter(p => p.esInteresMes)[0];

      // PROPIEDAD PURA, antes de tocar el servidor: sobre 41 TRM pactadas distintas, el paso del
      // interes nunca declara MAS pesos que el interes de la cuota regenerada, y lo cubre a menos de
      // un centavo de dolar. Hace falta barrer TRMs: con UNA sola, el dolar del interes puede caer
      // por casualidad del lado bueno del redondeo y un `round` en vez de `piso` pasaria verde
      // (verificado: con el fixture solo, esa regresion no salia roja).
      if (esUSD) {
        const rI = _tasaPeriodo((+loan.tasaMensual || 0) / 100, loan.frecuencia || 'Mensual');
        let excede = [], noCubre = [], conPaso = 0;
        for (let k = -20; k <= 20; k++) {
          const trmK = loan.trmAcordada + k * 7;
          const loanK = Object.assign({}, loan, { trmAcordada: trmK });
          const entK = { obligacionUSD: Math.round(totalCOP / trmK * 100) / 100, cajaCOP: Math.round(totalCOP * 0.95), obligacionCOP: 0 };
          const pK = planCascada(loanK, paysI, entK, { incluirInteresMes: true });
          const mK = pK.pasos.filter(p => p.esInteresMes)[0];
          if (!mK || !pK.pasos.some(p => p.tipo === 'abono')) continue;
          conPaso++;
          const yaK = Math.round(mK && paysI.filter(p => p.id === mK.payId)[0].partialPaid || 0);
          const intK = Math.round(pK.saldoTrasCascada * rI);
          const pendK = Math.max(0, intK - Math.min(yaK, intK));
          if (mK.obligacionCOP > pendK) excede.push('trm ' + trmK + ': ' + mK.obligacionCOP + ' > ' + pendK);
          if (pendK - mK.obligacionCOP > Math.ceil(trmK / 100)) noCubre.push('trm ' + trmK + ': ' + mK.obligacionCOP + ' vs ' + pendK);
        }
        R.check('I (propiedad, 41 TRM) ANTI-VACIO: el barrido produjo pasos del interes con abono', conPaso >= 30, 'con paso: ' + conPaso);
        R.check('I (propiedad, 41 TRM) el paso NUNCA declara mas interes del que la cuota regenerada tiene',
          excede.length === 0, excede.slice(0, 5).join(' | '));
        R.check('I (propiedad, 41 TRM) y lo cubre a menos de un centavo de dolar',
          noCubre.length === 0, noCubre.slice(0, 5).join(' | '));
      }
      R.check('I ANTI-VACIO: el plan produjo el paso del interes del mes y un abono',
        plan.ok && !!pasoMes && plan.pasos.some(p => p.tipo === 'abono'),
        JSON.stringify(plan.pasos.map(p => p.esInteresMes ? 'mes' : p.tipo)) + ' ' + (plan.error || ''));

      if (pasoMes) {
        // ANTI-TRIVIAL en USD: si el plan y el backend usaran formulas distintas se
        // notaria; con caja == obligacion (COP) la comprobacion es trivialmente cierta.
        if (esUSD) {
          R.check('I ANTI-TRIVIAL: el credito es USD, donde la valuacion puede divergir',
            true, 'trm=' + loan.trmAcordada);
        }
        const antes = conDbI(d => d.prepare('SELECT partialPaid, montoCOPRecibido, montoUSDRecibido FROM payments WHERE id=?').get(pasoMes.payId));
        const est = await ejecutarPlan(loan.id, plan, hoy, 'test interes del mes', PORT_I);
        R.check('I la cadena se aplico completa', est.ok, est.error || '');
        const despues = conDbI(d => d.prepare('SELECT partialPaid, interesPeriodo, cuotaTotal FROM payments WHERE id=?').get(pasoMes.payId));
        const extinguido = Math.round(despues.partialPaid) - Math.round(antes.partialPaid || 0);
        R.eq('I el backend extinguio EXACTAMENTE la obligacion que el plan declaro',
          extinguido, Math.round(pasoMes.obligacionCOP));
        // El invariante NO es "obligacionCOP == interes en COP": en USD el plan declara
        // `round(usd * trm)` a proposito, que es la formula del backend. Exigir el COP
        // exacto seria pedir el anclaje que causaba la deriva.
        if (esUSD) {
          R.eq('I en USD la obligacion es round(usd * TRM), la formula del backend',
            Math.round(pasoMes.obligacionCOP),
            Math.round(pasoMes.obligacionUSD * loan.trmAcordada));
        }
        // ── REGLA DEL PO (2026-09-13): el interes se liquida sobre el CAPITAL REDUCIDO ──
        // Hasta aqui el aserto comparaba contra el interes de HOY (`cob.interesMes`). Con un
        // abono en el mismo cobro esa cifra ya no es la que queda en la base: el backend
        // regenera la cuota sobre el saldo nuevo y su interes baja. Medido en produccion:
        // el recibo declaro 147.739 y la cuota renacio con 42.681. Lo que se exige ahora es
        // que el PAPEL diga lo que la BASE guarda.
        const intRegen = Math.max(0, Math.round(despues.interesPeriodo) -
          Math.min(Math.round(antes.partialPaid || 0), Math.round(despues.interesPeriodo)));
        R.check('I ANTI-TRIVIAL: el abono bajo el interes de la cuota (si no, no prueba la regla)',
          intRegen < Math.round(cob.interesMes),
          'hoy=' + Math.round(cob.interesMes) + ' regenerada=' + intRegen);
        // Nunca MAS que el interes de la cuota regenerada: lo que excediera se imputaria a
        // capital y el recibo volveria a llamar interes a plata que la base trata como capital.
        R.check('I el paso no cobra mas interes del que la cuota regenerada tiene',
          Math.round(pasoMes.obligacionCOP) <= intRegen,
          'plan=' + Math.round(pasoMes.obligacionCOP) + ' interes regenerado=' + intRegen);
        // Y en USD queda a menos de un centavo de dolar (redondeo hacia abajo); en COP, exacto.
        R.check('I el paso cubre el interes de la cuota regenerada (COP exacto, USD a un centavo)',
          intRegen - Math.round(pasoMes.obligacionCOP) <= (esUSD ? Math.ceil(loan.trmAcordada / 100) : 0),
          'plan=' + Math.round(pasoMes.obligacionCOP) + ' interes regenerado=' + intRegen);
        // El papel y la base: `imputarCobros` sobre la fila ya persistida reconoce como
        // INTERES exactamente lo que el recibo declara para ese paso, y nada como capital.
        const filaTras = conDbI(d => d.prepare('SELECT * FROM payments WHERE id=?').get(pasoMes.payId));
        const impTras = imputarCobros(filaTras).totales;
        R.eq('I la base imputa como interes lo que el recibo declara como interes del mes',
          impTras.interes, Math.round(pasoMes.obligacionCOP) + Math.min(Math.round(antes.partialPaid || 0), Math.round(despues.interesPeriodo)));
        R.eq('I y no manda nada de ese pago a capital',
          impTras.capital, Math.max(0, Math.round(antes.partialPaid || 0) - Math.round(despues.interesPeriodo)));

        // ── EL INCIDENTE DE PRODUCCION (2026-09-13) ─────────────────────────────────
        // El parcial del interes se aplica PRIMERO y el abono DESPUES regenera esa misma
        // cuota. `restaurarCobros` devolvia `partialPaid` y el ledger, pero NO los
        // acumuladores `montoCOPRecibido` / `montoUSDRecibido` que `/partial` escribe desde
        // v2.6.1. Medido en produccion: se borraron USD 40,14 y $123.446, y al pagar exactamente
        // lo que decian los papeles la cuota quedaba abierta con $13 de deuda fantasma, porque
        // `completaUSD` ya no veia los dolares entregados antes. Verificado: sin el arreglo de
        // `cobros.js` los tres asertos de abajo salen en rojo.
        R.eq('I el abono que regenero la cuota conserva la caja ya recibida (montoCOPRecibido)',
          Math.round(filaTras.montoCOPRecibido || 0), Math.round((antes.montoCOPRecibido || 0) + (pasoMes.cajaCOP || 0)));
        if (esUSD) {
          R.eq('I ... y los dolares ya recibidos (montoUSDRecibido)',
            Math.round((filaTras.montoUSDRecibido || 0) * 100),
            Math.round(((antes.montoUSDRecibido || 0) + (pasoMes.obligacionUSD || 0)) * 100));
        }
        // Pagar lo que el recibo y la franja anuncian (`money(pendCuota(p))`: una sola
        // conversion del faltante en pesos) tiene que CERRAR la cuota, sin residuo.
        const faltaCOP = Math.round(filaTras.cuotaTotal) - Math.round(filaTras.partialPaid);
        const usdFalta = esUSD ? Math.round(faltaCOP / loan.trmAcordada * 100) / 100 : 0;
        const rCierre = await pedir('POST', '/api/payments/' + pasoMes.payId + '/partial',
          esUSD ? { monto: Math.round(usdFalta * loan.trmAcordada * 0.95), montoUSD: usdFalta, fecha: hoy, observaciones: 'test cierre' }
                : { monto: faltaCOP, fecha: hoy, observaciones: 'test cierre' }, PORT_I);
        const filaCerrada = conDbI(d => d.prepare('SELECT estadoPago, partialPaid, cuotaTotal FROM payments WHERE id=?').get(pasoMes.payId));
        R.check('I pagar lo que dicen los papeles CIERRA la cuota, sin deuda fantasma',
          rCierre.status === 200 && filaCerrada.estadoPago === 'Pagado' &&
          Math.round(filaCerrada.partialPaid) === Math.round(filaCerrada.cuotaTotal),
          'HTTP ' + rCierre.status + ' ' + JSON.stringify(rCierre.json) + ' | fila ' + JSON.stringify(filaCerrada));
      }
    }
    srvI.close();
  }

  // ── J — LA PROPUESTA Y EL RECIBO DICEN LO MISMO ────────────────────────────
  // La Propuesta de Abono se manda ANTES ("si abonas X, asi quedarias") y el Recibo
  // DESPUES. Son el mismo cobro visto desde los dos lados del mostrador, asi que su
  // "saldo de capital" tiene que coincidir. No coincidia: la propuesta mostraba
  // `plan.saldoTrasCascada` —el saldo del MOTOR— y el recibo `saldoConCaja`. Medido
  // sobre un cobro real de USD 400: la propuesta prometia USD 106.06 y el recibo
  // entregaba USD 74.33.
  //
  // La diferencia solo aparece cuando una cuota Pendiente ya trae un parcial encima y
  // el recalculo le baja el interes: el mismo parcial pasa a cubrir mas capital. Por
  // eso el escenario se CONSTRUYE en dos cobros — el primero deja el parcial (cobrando
  // el interes del mes), el segundo es el que se compara.
  {
    R.seccion('J — la propuesta promete el mismo saldo que el recibo entrega');
    const DB_J = copiaDeProduccion('cascada-propuesta');
    const appJ = require(path.join(REPO, 'backend', 'server.js'))(DB_J);
    const srvJ = http.createServer(appJ);
    const PORT_J = 3976;
    await new Promise(ok => srvJ.listen(PORT_J, '127.0.0.1', ok));
    const conDbJ = fn => { const d = new Database(DB_J, { readonly: true }); try { return fn(d); } finally { d.close(); } };
    const cargarJ = () => ({
      loans: conDbJ(d => d.prepare('SELECT * FROM loans').all()),
      pays:  conDbJ(d => d.prepare('SELECT * FROM payments').all()),
    });
    await pedir('GET', '/api/payments', null, PORT_J);

    const inicial = cargarJ();
    const objetivo = inicial.loans
      .filter(l => l.estado === 'Activo' && l.modalidad === 'Capital + Intereses' && +l.trmAcordada > 0)
      .map(l => ({ l, cob: cobrableTotal(l, inicial.pays) }))
      .filter(o => o.cob.interesMes > 0 && o.cob.abonable > 0 && o.l.moneda === 'USD')[0];
    R.check('J ANTI-VACIO: hay un C+I en USD con interes del mes y capital amortizable',
      !!objetivo, objetivo ? objetivo.l.id : 'ninguno');

    if (objetivo) {
      const loanId = objetivo.l.id;
      const trmJ = +objetivo.l.trmAcordada;

      // Cobro 1 — deja un parcial sobre la proxima cuota (el interes del mes).
      const c1 = cobrableTotal(objetivo.l, inicial.pays);
      const p1 = planCascada(objetivo.l, inicial.pays,
        { obligacionUSD: Math.round((c1.mora + c1.interesMes) / trmJ * 100) / 100,
          cajaCOP: Math.round(c1.mora + c1.interesMes), obligacionCOP: 0 },
        { incluirInteresMes: true });
      const e1 = await ejecutarPlan(loanId, p1, hoy, 'preparar parcial', PORT_J);
      R.check('J el cobro previo dejo el parcial sobre la cuota pendiente', e1.ok, e1.error || '');

      const prev = cargarJ();
      const loanP = prev.loans.find(x => x.id === loanId);
      const lpP   = prev.pays.filter(x => x.prestamoId === loanId);
      const pendP = lpP.filter(x => !esAbono(x) && x.estadoPago === 'Pendiente')
                       .sort((a, b) => a.cuotaN - b.cuotaN);
      R.check('J ANTI-TRIVIAL: la proxima cuota quedo con abono encima (si no, el defecto no se ve)',
        pendP.length > 0 && Math.round(pendP[0].partialPaid || 0) > 0,
        pendP.length ? ('partial=' + Math.round(pendP[0].partialPaid || 0)) : 'sin pendientes');

      // Cobro 2 — el que se documenta. Con recalculo, que es lo que encoge el interes
      // de la cuota y por tanto mueve la imputacion del parcial que ya estaba.
      const c2 = cobrableTotal(loanP, prev.pays);
      const usd2 = Math.round(Math.min(c2.abonable, c2.abonable * 0.7) / trmJ * 100) / 100;
      const plan2 = planCascada(loanP, prev.pays,
        { obligacionUSD: usd2, cajaCOP: Math.round(usd2 * trmJ * 0.95), obligacionCOP: 0 }, {});
      R.check('J ANTI-VACIO: el segundo cobro produce un abono', plan2.ok && plan2.pasos.some(p => p.tipo === 'abono'),
        plan2.error || JSON.stringify(plan2.pasos.map(p => p.tipo)));

      if (plan2.ok && plan2.pasos.length) {
        // El preview y la proyeccion CON CAJA, exactamente como los arma el modal.
        const ctx2 = plan2.ctx;
        const nAct = Math.max(0, (+loanP.plazoMeses || 0) - ctx2.regularConsumed);
        const rP = _tasaPeriodo((+loanP.tasaMensual || 0) / 100, loanP.frecuencia || 'Mensual');
        const MODO = 'modificarPlazo', VALOR = Math.max(1, nAct - 1);
        const pv = previewRecalculo(plan2.saldoTrasCascada, rP, nAct, MODO, VALOR);
        const filas = filasPreview(plan2.saldoTrasCascada, rP, pv.nCuotas, false, pv.cuota);
        filas.forEach((f, i) => { f.cuotaN = ctx2.regularConsumed + 1 + i;
                                  f.fecha = pendP[i] ? pendP[i].fechaPago : null; });
        // La proyeccion sale del helper REAL: si el modal se equivocara al calcularla,
        // esta seccion se pondria en rojo. Replicarla aqui la dejaria verde sobre una copia.
        const proyJ = proyeccionCobro(loanP, prev.pays, plan2, filas, pendP);
        const partialProy = p => Math.round(p.partialPaid || 0) +
          (plan2.pasos.filter(x => x.payId === p.id)[0] ? Math.round(plan2.pasos.filter(x => x.payId === p.id)[0].obligacionCOP) : 0);

        // El PAPEL DE ANTES.
        pdfsCascada.length = 0;
        generatePropuestaAbono(loanP, prev.pays, {
          fecha: hoy, plan: plan2, cajaCOP: Math.round(usd2 * trmJ * 0.95),
          proyeccion: { filas, n: pv.nCuotas, saldado: false,
                        totalAntes: proyJ.totalAntes, totalDespues: proyJ.totalDespues,
                        pendAntes: proyJ.pendAntes, pendDespues: proyJ.pendDespues,
                        abonadoProxima: proyJ.abonadoProxima,
                        capitalAntes: proyJ.capitalAntes, capitalDespues: proyJ.capitalDespues,
                        cuotaAntes: pendP.length ? Math.round(pendP[0].cuotaTotal) : 0 },
        });
        R.eq('J la propuesta emitio un documento', pdfsCascada.length, 1);
        const htmlProp = pdfsCascada.length ? pdfsCascada[0].html : '';
        R.check('J la propuesta NO se presenta como comprobante',
          htmlProp.indexOf('TOTAL RECIBIDO') === -1 && htmlProp.indexOf('certifica el dinero') === -1 &&
          htmlProp.indexOf('Si abonas') !== -1);

        // Se ejecuta el cobro CON el mismo recalculo que se proyecto.
        const est2 = await ejecutarPlanRecalc(loanId, plan2, hoy, 'cobro documentado', PORT_J, MODO, VALOR);
        R.check('J el cobro se aplico', est2.ok, est2.error || '');

        // El PAPEL DE DESPUES.
        const post = cargarJ();
        const loanQ = post.loans.find(x => x.id === loanId);
        // El "antes" tachado de la tarjeta sale de `_snapshotAbono` (app.js), que lo computa
        // sumando lo que falta de cada cuota viva. Tiene que ser EXACTAMENTE el `totalAntes`
        // que `proyeccionCobro` le entrega a la propuesta: si las dos bases divergieran, cada
        // papel tacharia una cifra distinta para el mismo estado anterior.
        const totalAntesPre = lpP.filter(p => !esAbono(p) &&
            (p.estadoPago === 'Pendiente' || p.estadoPago === 'En Mora'))
          .reduce((s, p) => s + Math.max(0, Math.round(p.cuotaTotal || 0) - Math.round(p.partialPaid || 0)), 0);
        // Y cuota por cuota (4.1.4): cada papel suma sus cifras ya convertidas a la moneda visible.
        const pendPorPagarPre = lpP.filter(p => !esAbono(p) &&
            (p.estadoPago === 'Pendiente' || p.estadoPago === 'En Mora'))
          .map(p => Math.max(0, Math.round(p.cuotaTotal || 0) - Math.round(p.partialPaid || 0)));
        R.eq('J el "antes" del recibo sale de la misma base que el de la propuesta',
          totalAntesPre, proyJ.totalAntes);

        pdfsCascada.length = 0;
        generateReciboCobro(loanQ, post.pays, { fecha: hoy, pasos: est2.hechos,
          pre: { saldoCaja: saldoConCaja(loanP, lpP), cuota: pendP.length ? pendP[0].cuotaTotal : 0,
                 totalPorPagar: totalAntesPre, pendPorPagar: pendPorPagarPre } });
        R.eq('J el recibo emitio un documento', pdfsCascada.length, 1);
        const htmlRec = pdfsCascada.length ? pdfsCascada[0].html : '';

        // Lector de dinero: USD usa coma de miles y punto decimal; COP al reves.
        const numJ = t => {
          const x = String(t == null ? '' : t).replace(/<[^>]*>/g, '');
          const m = /(USD\s*)?\$\s*([\d.,]+)/.exec(x);
          if (!m) return NaN;
          return m[1] ? parseFloat(m[2].replace(/,/g, '')) : parseInt(m[2].replace(/[^0-9]/g, ''), 10);
        };
        // Los dos papeles lo declaran en su tarjeta "Si sigues con tus cuotas" (2026-12-11; antes la propuesta
        // decia "Te faltaría por pagar" y el recibo "Te falta por pagar").
        // Es la MISMA cifra vista antes y despues. Desde post-4.1.6 la tabla del recibo es solo lo
        // vencido, asi que la cifra de referencia sale de las filas PERSISTIDAS: lo que queda de cada
        // cuota viva, ya convertida a la moneda visible (la regla de 4.1.4).
        const totalPropuesta = (() => {
          const m = /<div class="r-tar-l">Si sigues con tus cuotas<\/div><div class="r-tar-v">([^<]*)<\/div>/.exec(htmlProp);
          return m ? numJ(m[1]) : NaN;
        })();
        const totalRecibo = (() => {
          const quedan = post.pays.filter(p => p.prestamoId === loanQ.id && !esAbono(p) && p.estadoPago !== 'Pagado')
            .map(p => Math.max(0, Math.round(p.cuotaTotal || 0) - Math.round(p.partialPaid || 0))).filter(x => x > 0);
          if (!quedan.length) return NaN;
          return loanQ.moneda === 'USD'
            ? quedan.reduce((s, c) => s + Math.round(c / loanQ.trmAcordada * 100), 0) / 100
            : quedan.reduce((s, c) => s + c, 0);
        })();
        // Y en su TARJETA, que es lo que de verdad se compara: las dos encabezan el bloque
        // de "asi queda el credito", en el mismo lugar visual de cada papel. Mientras el
        // recibo lideraba con el saldo de CAPITAL y la propuesta con el TOTAL, los dos
        // documentos de la misma operacion abrian con cifras distintas y parecian
        // contradecirse aunque ambas fueran correctas.
        // Desde post-4.1.6 (opcion A) es la tarjeta "Te falta por pagar" de "Asi quedo tu credito",
        // con el valor de antes del pago debajo ("antes $X").
        const totalReciboCard = (() => {
          // La linea pequena puede traer "quedan N de M cuotas · <span>antes $X</span>" (2026-12-11).
          const m = /<div class="r-tar-l">(?:Si sigues con tus cuotas|Te falta (?:por pagar|un solo pago))<\/div><div class="r-tar-v">([^<]*)<\/div>(?:<div class="r-tar-s">(.*?)<\/div>)?/.exec(htmlRec);
          // La linea pequena parte la cifra: "capital $X + intereses $Y · N cuotas, la ultima el …".
          const p = m && m[2] ? /capital ([^+]*)\+ intereses ([^·]*)/.exec(m[2].replace(/<[^>]*>/g, '')) : null;
          return m ? { capital: p ? numJ(p[1]) : null, intereses: p ? numJ(p[2]) : null, valor: numJ(m[1]) } : null;
        })();
        R.check('J ANTI-VACIO: los dos documentos declaran su total por pagar',
          !isNaN(totalPropuesta) && !isNaN(totalRecibo) && !!totalReciboCard,
          'propuesta=' + totalPropuesta + ' recibo=' + totalRecibo +
          ' tarjeta=' + JSON.stringify(totalReciboCard));
        R.eq('J la propuesta promete el MISMO total que el recibo entrega',
          totalPropuesta, totalRecibo);
        R.eq('J la tarjeta del recibo declara lo que queda de cada cuota persistida',
          totalReciboCard && totalReciboCard.valor, totalRecibo);
        R.eq('J los dos papeles LIDERAN con la misma cifra',
          totalReciboCard && totalReciboCard.valor, totalPropuesta);
        // ── El capital (post-4.1.6, P.D. 4 del PO) ──
        // La propuesta dice cuanto quedaria de capital; tiene que ser EXACTAMENTE el capital que el
        // recibo declara despues («De eso, capital»), en pesos (saldoConCaja sobre lo persistido) y en
        // el papel. Este escenario trae un parcial que sobrevive al recalculo, el borde donde una resta
        // a mano divergiria (la imputacion de ese parcial cambia con la cuota nueva).
        const capPersistido = saldoConCaja(loanQ, post.pays.filter(p => p.prestamoId === loanQ.id));
        R.eq('J el capital que proyecta la propuesta es el que queda en la base tras el cobro (pesos)',
          proyJ.capitalDespues, capPersistido);
        R.check('J ANTI-TRIVIAL: el capital baja, y el parcial en vuelo hace que no sea la resta simple',
          proyJ.capitalDespues < proyJ.capitalAntes &&
          proyJ.capitalAntes - plan2.pasos.reduce((t, x) => t + Math.round(x.capital || 0), 0) !== proyJ.capitalDespues,
          JSON.stringify({ antes: proyJ.capitalAntes, despues: proyJ.capitalDespues, resta: plan2.pasos.reduce((t, x) => t + Math.round(x.capital || 0), 0) }));
        const capProp = (() => {
          const m = /<div class="r-tar-l">Capital<\/div><div class="r-tar-v">([^<]*)<\/div>(?:<div class="r-tar-s">antes ([^<]*)<\/div>)?/.exec(htmlProp);
          return m ? { antes: m[2] ? numJ(m[2]) : null, valor: numJ(m[1]) } : null;
        })();
        const capRec = (() => {
          const m = /<span>Capital pendiente<\/span><b>([^<]*)<\/b>/.exec(htmlRec);
          return m ? numJ(m[1]) : NaN;
        })();
        R.check('J la propuesta dice el capital de antes y promete el MISMO capital que el recibo declara',
          !!capProp && capProp.antes !== null && capProp.antes > capProp.valor && capProp.valor === capRec,
          JSON.stringify({ capProp, capRec }));
        // Desde 2026-12-11 la tarjeta del total no dice su "antes" (lo dice el avance: "Este pago bajo tu
        // capital en"); dice de que esta hecha: capital + intereses, y el capital es el "Capital pendiente"
        // del mismo papel. Si el extractor no encuentra la linea, falla (no se queda callado).
        R.check('J la tarjeta parte el total en capital + intereses, y su capital es el del avance',
          !!totalReciboCard && totalReciboCard.capital !== null && totalReciboCard.intereses !== null &&
          Math.round((totalReciboCard.capital + totalReciboCard.intereses) * 100) === Math.round(totalReciboCard.valor * 100) &&
          totalReciboCard.capital === capRec && totalReciboCard.intereses > 0,
          JSON.stringify({ totalReciboCard, capRec }));
        // ANTI-TRIVIAL: el escenario tiene un parcial que sobrevive al recalculo, que es
        // lo que hacia divergir las cifras. Sin el, la igualdad seria trivial.
        R.check('J ANTI-TRIVIAL: una cuota proyectada arrastra abono previo',
          pendP.length > 0 && partialProy(pendP[0]) > 0,
          'partial proyectado=' + (pendP.length ? partialProy(pendP[0]) : 0));

        // ── Las dos ramas del helper que el escenario de arriba NO alcanza ──────
        // Ese cobro no deja mora viva ni lleva paso de interes del mes, asi que sin
        // esto los dos terminos quedarian sin probar y una regresion pasaria en verde
        // (comprobado inyectandolas). Se ejercitan sobre el helper directamente, que
        // es puro: se le arma la entrada en vez de buscar un escenario que la produzca.
        {
          const sumFilas = filas.reduce((acc, f, i) => acc +
            Math.max(0, Math.round(f.cuota) - (pendP[i] ? partialProy(pendP[i]) : 0)), 0);
          R.eq('J sin mora viva, el total proyectado es solo la suma de las filas',
            proyJ.totalDespues, sumFilas);

          // (c) mora que SOBREVIVE: un plan que no la toca tiene que sumarla al total.
          const moraFalsa = { id: 'mora-x', prestamoId: loanId, cuotaN: 99, estadoPago: 'En Mora',
                              fechaPago: '2026-01-15', cuotaTotal: 500000, partialPaid: 120000,
                              interesPeriodo: 100000, abonoCapital: 400000 };
          const planConMora = { ok: true, pasos: plan2.pasos,
                                ctx: Object.assign({}, ctx2, { moraCuotas: [moraFalsa] }) };
          const proyMora = proyeccionCobro(loanP, prev.pays, planConMora, filas, pendP);
          R.eq('J el total incluye la mora que el cobro NO salda',
            proyMora.totalDespues - sumFilas, 380000);   // 500.000 - 120.000 ya abonado

          // (b) el paso del interes del mes se suma al abono que llevara la proxima.
          if (pendP.length) {
            const pasoMes = { tipo: 'partial', esInteresMes: true, payId: pendP[0].id,
                              cuotaN: pendP[0].cuotaN, obligacionCOP: 77000, interes: 77000, capital: 0 };
            const planConMes = { ok: true, pasos: [pasoMes],
                                 ctx: Object.assign({}, ctx2, { moraCuotas: [] }) };
            const proyMes = proyeccionCobro(loanP, prev.pays, planConMes, filas, pendP);
            R.eq('J el abono proyectado de la proxima suma el interes del mes de ESTE cobro',
              proyMes.abonadoProxima, Math.round(pendP[0].partialPaid || 0) + 77000);
          }
        }
      }
    }
    srvJ.close();
  }

  // -- K. El Paz y Salvo de una liquidacion recibe el desglose ---------------------------
  // `pdf-render` cubre el DOCUMENTO, pero el `opts` se lo arma el propio arnes: no ve el cable
  // que lo alimenta en la app. `_snapshotAbono` y `_doAbono` viven DENTRO de `App` y no son
  // importables, que es justo el punto ciego por el que paso el Bug #63 — una tarjeta
  // desaparecio del PDF en silencio porque el dato llegaba `undefined`, sin excepcion y sin
  // nada roto a la vista. Verificado: desenhebrar `liq` deja `pdf-render` en VERDE.
  //
  // Es un aserto ESTRUCTURAL y no pretende ser otra cosa: no prueba que la cifra sea correcta
  // —de eso se encargan los tres casos de `pdf-render`— sino que la cifra VIAJA.
  {
    const appSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
    const i = appSrc.indexOf('function _snapshotAbono(');
    const j = appSrc.indexOf('function _doAbono(', i);
    const snap = (i >= 0 && j > i) ? appSrc.slice(i, j) : '';
    R.check('K se localiza _snapshotAbono en el fuente de app.js', snap.length > 0,
      'i=' + i + ' j=' + j + ' (si se renombro la funcion, actualizar este aserto)');
    R.check('K el snapshot pide el desglose de la liquidacion al helper centralizado',
      /liq\s*:\s*computeLiquidacion\(/.test(snap),
      'sin `liq:computeLiquidacion(...)` el recibo solo recibe el capital y titula con el');
    const llamada = (appSrc.match(/_documento\('pazYSalvo',[\s\S]{0,80}?return \{abono:\{[^}]*\}/) || [''])[0];
    R.check('K el recibo recibe snapshot, flag de liquidacion e interes del mes',
      /pre\s*:\s*pre/.test(llamada) && /liquidar\s*:/.test(llamada) && /intExtra\s*:/.test(llamada),
      llamada || 'no se encontraron los datos del Paz y salvo en _doAbono');
  }

  // -- L. UNA CUOTA EN DOLARES PAGADA EN DOS PARTES CIERRA PAGANDO LO QUE DICEN LOS PAPELES ----
  // (4.1.4, bloque 4 de la estabilizacion.) La cuota en pesos sale del motor y casi nunca cae en un
  // centavo exacto de dolar, asi que `primer pago + lo que falta` podia quedar un centavo por debajo
  // de la cuota en dolares: con la regla vieja de /partial la cuota quedaba abierta con unos pesos de
  // deuda fantasma (simulado: 0,37% de los pagos en dos partes, hasta $23). La regla nueva vive en
  // `cierraEnDolares` (backend/core/cobros.js) y su espejo del frontend (core/dominio.js).
  {
    R.seccion('L — una cuota en dolares pagada en dos partes cierra pagando lo que falta');
    const back = require(path.join(REPO, 'backend', 'core', 'cobros.js'));
    const { cierraEnDolares, faltaUSD } = cargarCascada();
    const js = x => Math.floor(x + 0.5);
    const r2 = x => js(x * 100) / 100;
    // La regla VIEJA de /partial, copiada tal cual estaba hasta 4.1.3: solo los dolares acumulados.
    const cierraViejo = (f, usd, trm) => {
      const u = r2(usd), cuotaUSD = r2(f.cuotaTotal / trm), acum = r2((f.montoUSDRecibido || 0) + u);
      return (cuotaUSD > 0 && acum >= cuotaUSD - 0.005) || (f.partialPaid || 0) + js(u * trm) >= f.cuotaTotal;
    };

    // L1 — el espejo del frontend decide EXACTAMENTE lo mismo que el backend, sobre 20.000 casos.
    let semilla = 4141;
    const azar = () => { semilla = (semilla * 1103515245 + 12345) % 2147483648; return semilla / 2147483648; };
    let difiere = 0, cierranNuevos = 0;
    for (let k = 0; k < 20000; k++) {
      const trm = k % 2 ? 3000 + Math.floor(azar() * 1600) : Math.round((3000 + azar() * 1600) * 100) / 100;
      const cuotaUSD = Math.round((40 + azar() * 2400) * 100) / 100;
      const C = js(cuotaUSD * trm) + Math.floor(azar() * 41) - 20;
      const u1 = Math.max(0.01, Math.round(azar() * (cuotaUSD - 0.01) * 100) / 100);
      const fila = { cuotaTotal: C, partialPaid: js(u1 * trm), montoUSDRecibido: u1 };
      const usd = k % 3 ? faltaUSD(fila, trm) : Math.round(azar() * cuotaUSD * 100) / 100;
      if (cierraEnDolares(fila, usd, trm) !== back.cierraEnDolares(fila, usd, trm)) difiere++;
      if (back.cierraEnDolares(fila, usd, trm) && !cierraViejo(fila, usd, trm)) cierranNuevos++;
    }
    R.eq('L1 el frontend y el backend deciden lo mismo en 20.000 casos', difiere, 0);
    R.check('L1 ANTI-VACIO: hay casos que la regla vieja dejaba abiertos', cierranNuevos > 20, 'casos: ' + cierranNuevos);

    // L2 — contra el servidor REAL: prestamos en dolares de una cuota pagada en dos partes, el
    // segundo pago EXACTAMENTE por `faltaUSD`. Se eligen TRM y primer pago que con la regla vieja
    // dejaban deuda fantasma, para que la prueba no pueda pasar en vacio.
    const DB_L = copiaDeProduccion('cascada-dos-partes');
    const appL = require(path.join(REPO, 'backend', 'server.js'))(DB_L);
    const srvL = http.createServer(appL);
    const PORT_L = 3977;
    await new Promise(ok => srvL.listen(PORT_L, '127.0.0.1', ok));
    const conDbL = fn => { const d = new Database(DB_L, { readonly: true }); try { return fn(d); } finally { d.close(); } };
    // La cuota en dolares tiene que caer cerca del medio centavo (es donde la regla vieja fallaba):
    // se eligen montos cuyo PMT en dolares a 3% y 6 cuotas tiene el tercer decimal cerca de 5.
    const fPMT = 0.03 * Math.pow(1.03, 6) / (Math.pow(1.03, 6) - 1);
    const montos = [];
    for (let M = 1000; montos.length < 12; M++) { const fr = (M * fPMT * 100) % 1; if (fr > 0.46 && fr < 0.54) montos.push(M); }
    let probados = 0, cerrados = 0, fantasmas = [];
    for (let t = 0; t < 120 && probados < 8; t++) {
      const trm = 3100 + (t % 10) * 23.37, monto = montos[Math.floor(t / 10)];
      const rL = await pedir('POST', '/api/loans', { nombre: 'ZZ Dos Partes ' + t, moneda: 'USD', montoOrigen: monto,
        trmAcordada: trm, tasaMensual: 3, plazoMeses: 6, modalidad: 'Capital + Intereses', fechaInicio: hoy,
        frecuencia: 'Mensual', estado: 'Activo' }, PORT_L);
      if (rL.status !== 201) { R.check('L2 se crea el prestamo de prueba', false, JSON.stringify(rL.json)); break; }
      const c1 = conDbL(d => d.prepare('SELECT * FROM payments WHERE prestamoId = ? AND cuotaN = 1').get(rL.json.id));
      const cuotaUSD = r2(c1.cuotaTotal / trm);
      // Un primer pago con el que la regla vieja deja fantasma al pagar lo que falta.
      let u1 = 0;
      for (let c = 1; c < Math.round(cuotaUSD * 100); c++) {
        const f = { cuotaTotal: c1.cuotaTotal, partialPaid: js(c / 100 * trm), montoUSDRecibido: c / 100 };
        if (!cierraViejo(f, faltaUSD(f, trm), trm)) { u1 = c / 100; break; }
      }
      if (!u1) continue;
      probados++;
      await pedir('POST', '/api/payments/' + c1.id + '/partial', { monto: js(u1 * trm), fecha: hoy, observaciones: '', montoUSD: u1 }, PORT_L);
      const tras1 = conDbL(d => d.prepare('SELECT * FROM payments WHERE id = ?').get(c1.id));
      const u2 = faltaUSD(tras1, trm);
      const r2do = await pedir('POST', '/api/payments/' + c1.id + '/partial', { monto: js(u2 * trm), fecha: hoy, observaciones: '', montoUSD: u2 }, PORT_L);
      const fin = conDbL(d => d.prepare('SELECT * FROM payments WHERE id = ?').get(c1.id));
      if (r2do.status < 400 && fin.estadoPago === 'Pagado' && fin.partialPaid === fin.cuotaTotal) cerrados++;
      else fantasmas.push('cuota ' + c1.cuotaTotal + ' trm ' + trm + ' u1 ' + u1 + ' u2 ' + u2 + ' -> ' + fin.estadoPago + ' falta ' + (fin.cuotaTotal - fin.partialPaid));
    }
    srvL.close();
    R.check('L2 ANTI-VACIO: se probaron al menos 5 cuotas que la regla vieja dejaba abiertas', probados >= 5, 'probadas: ' + probados);
    R.eq('L2 pagar lo que falta en dolares SALDA la cuota (sin deuda fantasma)', cerrados, probados, fantasmas.join(' | '));
  }

  {
    // ════════════════════════════════════════════════════════════════════════
    R.seccion('M — dolares por pago: cada pago en dolares guarda sus dolares y la deuda que extinguio (post-4.1.4)');
    // ════════════════════════════════════════════════════════════════════════
    // El registro de pagos (`recibos`) guardaba solo {fecha, cop}: con una cuota pagada en dos partes no
    // se podia saber la TRM de cada pago, y el efecto TRM de toda la cuota caia en el ultimo. Desde
    // post-4.1.4 cada evento de un prestamo en dolares lleva `usd` y `obl`. Se prueba contra el servidor REAL.
    const { faltaUSD, imputarCobros, dolaresPorPago, gananciaDe } = cargarCascada();
    const js = x => Math.floor(x + 0.5);
    const DB_M = copiaDeProduccion('cascada-dolares-por-pago');
    const appM = require(path.join(REPO, 'backend', 'server.js'))(DB_M);
    const srvM = http.createServer(appM);
    const PORT_M = 3978;
    await new Promise(ok => srvM.listen(PORT_M, '127.0.0.1', ok));
    const fila = id => { const d = new Database(DB_M, { readonly: true }); try { return d.prepare('SELECT * FROM payments WHERE id = ?').get(id); } finally { d.close(); } };
    const ledger = f => JSON.parse(f.recibos || '[]');
    const trm = 3675;
    const nuevo = async (nombre, moneda) => (await pedir('POST', '/api/loans', { nombre, moneda, montoOrigen: moneda === 'USD' ? 4800 : 4000000,
      trmAcordada: moneda === 'USD' ? trm : 0, tasaMensual: 8, plazoMeses: 12, modalidad: 'Capital + Intereses', fechaInicio: hoy,
      frecuencia: 'Mensual', estado: 'Activo' }, PORT_M)).json.id;

    // M1-M3: una cuota en dolares en dos partes, cada una a una TRM del dia distinta (por debajo de la pactada).
    const idU = await nuevo('ZZ Dolares Por Pago', 'USD');
    const c1 = fila(idU + '-1');
    const u1 = 200, cop1 = js(u1 * 3300);
    await pedir('POST', '/api/payments/' + c1.id + '/partial', { monto: cop1, fecha: '2026-07-20', observaciones: '', montoUSD: u1 }, PORT_M);
    const tras1 = fila(c1.id);
    const u2 = faltaUSD(tras1, trm), cop2 = js(u2 * 3350);
    await pedir('POST', '/api/payments/' + c1.id + '/partial', { monto: cop2, fecha: '2026-07-28', observaciones: '', montoUSD: u2 }, PORT_M);
    const f1 = fila(c1.id), led1 = ledger(f1);
    R.check('M1 la cuota quedo pagada con sus dos pagos en el registro', f1.estadoPago === 'Pagado' && led1.length === 2, led1);
    R.check('M1 cada pago guarda sus dolares y la deuda que extinguio (el ultimo, lo que faltaba)',
      led1.length === 2 && led1[0].usd === u1 && led1[0].obl === js(u1 * trm) && led1[1].usd === u2 && led1[1].obl === f1.cuotaTotal - js(u1 * trm), led1);
    R.eq('M1 la suma de las deudas de cada pago es la cuota entera', led1.reduce((a, e) => a + e.obl, 0), f1.cuotaTotal);
    const imp1 = imputarCobros(f1);
    R.check('M2 el efecto TRM queda en el pago en que ocurrio: pesos - deuda de ese pago',
      imp1.eventos.length === 2 && imp1.eventos[0].ajuste === cop1 - led1[0].obl && imp1.eventos[1].ajuste === cop2 - led1[1].obl &&
      imp1.eventos.every(e => e.interes + e.capital + e.ajuste === e.cop), imp1.eventos);
    // Los totales de la cuota son los MISMOS que sin `obl` (la regla de antes: todo el efecto en el ultimo).
    const sinObl = Object.assign({}, f1, { recibos: JSON.stringify(led1.map(e => ({ fecha: e.fecha, cop: e.cop }))) });
    const impViejo = imputarCobros(sinObl);
    R.check('M2 los totales de la cuota no cambian (interes, capital, efecto TRM)',
      ['interes', 'capital', 'ajuste', 'cobrado'].every(k => imp1.totales[k] === impViejo.totales[k]) &&
      imp1.totales.interes === Math.round(f1.interesPeriodo) && imp1.totales.capital === Math.round(f1.abonoCapital),
      { nuevo: imp1.totales, viejo: impViejo.totales });
    R.check('M2 ANTI-VACIO: con la regla de antes el primer pago no llevaba efecto TRM',
      impViejo.eventos[0].ajuste === 0 && imp1.eventos[0].ajuste < 0, [impViejo.eventos[0], imp1.eventos[0]]);
    R.eq('M2 la ganancia de la cuota (piso en cero) es la misma con y sin dolares por pago', gananciaDe(f1, true).total, gananciaDe(sinObl, true).total);
    const dp1 = dolaresPorPago(f1);
    R.check('M3 los dolares de cada pago y la TRM a la que entraron (pesos / dolares)',
      dp1.length === 2 && dp1[0].usd === u1 && Math.abs(dp1[0].trm - cop1 / u1) < 1e-9 && dp1[1].usd === u2 && Math.abs(dp1[1].trm - cop2 / u2) < 1e-9 &&
      dp1.every(x => x.nPagos === 1 && !x.enOtroPago), dp1);
    R.eq('M3 los dolares de la fila son la suma de los de sus pagos', Math.round((u1 + u2) * 100) / 100, f1.montoUSDRecibido);

    // M4: el boton "Pagado" (PUT) de una cuota en dolares tambien deja sus dolares en el registro.
    const c2 = fila(idU + '-2');
    const usdC2 = faltaUSD(c2, trm), copC2 = js(usdC2 * 3500);
    await pedir('PUT', '/api/payments/' + c2.id, { estadoPago: 'Pagado', fechaRecaudo: '2026-08-15', observaciones: '', montoCOPRecibido: copC2, montoUSDRecibido: usdC2 }, PORT_M);
    const led2 = ledger(fila(c2.id));
    R.check('M4 "Pagado" en dolares: un pago con sus dolares y la cuota entera como deuda',
      led2.length === 1 && led2[0].cop === copC2 && led2[0].usd === usdC2 && led2[0].obl === c2.cuotaTotal, led2);

    // M5: en pesos, y en dolares sin declarar los dolares, el registro queda como siempre: {fecha, cop}.
    const idC = await nuevo('ZZ Pesos Por Pago', 'COP');
    const p1 = fila(idC + '-1');
    await pedir('POST', '/api/payments/' + p1.id + '/partial', { monto: 100000, fecha: '2026-07-20', observaciones: '' }, PORT_M);
    await pedir('PUT', '/api/payments/' + fila(idC + '-2').id, { estadoPago: 'Pagado', fechaRecaudo: '2026-08-15', observaciones: '', montoCOPRecibido: 0, montoUSDRecibido: 0 }, PORT_M);
    const c3 = fila(idU + '-3');
    await pedir('POST', '/api/payments/' + c3.id + '/partial', { monto: 300000, fecha: '2026-07-21', observaciones: '' }, PORT_M);
    const solos = [ledger(fila(p1.id)), ledger(fila(idC + '-2')), ledger(fila(c3.id))];
    R.check('M5 en pesos y sin dolares declarados, cada pago sigue siendo solo {fecha, cop}',
      solos.every(l => l.length === 1 && Object.keys(l[0]).sort().join(',') === 'cop,fecha'), solos);
    srvM.close();
  }


  {
    // ════════════════════════════════════════════════════════════════════════
    R.seccion('N — registro mixto: un pago viejo (sin dolares por pago) y uno nuevo en la misma cuota (post-4.1.5)');
    // ════════════════════════════════════════════════════════════════════════
    // Contra el servidor REAL. Un primer parcial se deja como lo guardaban las versiones anteriores a 4.1.5 (solo
    // fecha y pesos) y luego entra un segundo parcial nuevo, con dolares y deuda. Cada pago tiene que quedar con
    // SU efecto TRM: pesos que entraron menos la deuda que extinguio (dolares x TRM pactada).
    const { imputarCobros, dolaresPorPago } = cargarCascada();
    const js = x => Math.floor(x + 0.5);
    const DB_N = copiaDeProduccion('cascada-registro-mixto');
    const appN = require(path.join(REPO, 'backend', 'server.js'))(DB_N);
    const srvN = http.createServer(appN);
    const PORT_N = 3979;
    await new Promise(ok => srvN.listen(PORT_N, '127.0.0.1', ok));
    const trm = 3681;
    const rL = await pedir('POST', '/api/loans', { nombre: 'ZZ Registro Mixto', moneda: 'USD', montoOrigen: 1600, trmAcordada: trm,
      tasaMensual: 7.931, plazoMeses: 4, modalidad: 'Capital + Intereses', fechaInicio: hoy, frecuencia: 'Mensual', estado: 'Activo' }, PORT_N);
    const id = rL.json.id + '-1';
    const u1 = 40.14, cop1 = 123446, u2 = 10, cop2 = 40000;
    await pedir('POST', '/api/payments/' + id + '/partial', { monto: cop1, fecha: '2026-07-20', observaciones: '', montoUSD: u1 }, PORT_N);
    // El primer pago, como lo dejaba una version anterior: sin `usd` ni `obl` en su evento.
    { const d = new Database(DB_N); const f = d.prepare('SELECT recibos FROM payments WHERE id = ?').get(id);
      const led = JSON.parse(f.recibos).map(e => ({ fecha: e.fecha, cop: e.cop }));
      d.prepare('UPDATE payments SET recibos = ? WHERE id = ?').run(JSON.stringify(led), id); d.close(); }
    await pedir('POST', '/api/payments/' + id + '/partial', { monto: cop2, fecha: '2026-07-28', observaciones: '', montoUSD: u2 }, PORT_N);
    const fila = (() => { const d = new Database(DB_N, { readonly: true }); try { return d.prepare('SELECT * FROM payments WHERE id = ?').get(id); } finally { d.close(); } })();
    const led = JSON.parse(fila.recibos);
    R.check('N1 ANTI-VACIO: el registro quedo mixto (el primer pago sin deuda por pago, el segundo con ella)',
      led.length === 2 && !('obl' in led[0]) && led[1].obl === js(u2 * trm) && led[1].usd === u2, led);
    const im = imputarCobros(fila);
    R.check('N2 cada pago con su efecto TRM: pesos que entraron menos dolares x TRM pactada',
      im.eventos.length === 2 && im.eventos[0].ajuste === cop1 - js(u1 * trm) && im.eventos[1].ajuste === cop2 - js(u2 * trm), im.eventos);
    R.check('N2 ANTI-VACIO: un efecto negativo (TRM baja) y uno positivo (TRM alta)', im.eventos[0].ajuste < 0 && im.eventos[1].ajuste > 0, im.eventos);
    R.eq('N3 el efecto neto es pesos que entraron menos la deuda pagada', im.totales.ajuste, (cop1 + cop2) - fila.partialPaid);
    const dp = dolaresPorPago(fila);
    R.check('N4 los dolares de cada pago: el viejo, por diferencia con el total de la fila',
      dp[0].usd === u1 && dp[1].usd === u2 && Math.round(fila.montoUSDRecibido * 100) / 100 === u1 + u2, dp);
    srvN.close();
  }

  {
    // ════════════════════════════════════════════════════════════════════════
    R.seccion('O — el boton "Pagó": su recibo dice lo que el servidor registro (2026-12-11)');
    // ════════════════════════════════════════════════════════════════════════
    // Desde 2026-12-11 el boton "Pagó" emite el MISMO recibo del cobro en cascada, con UN paso que
    // `pasoDePago` arma DESPUES de recargar, con la cuota de antes y la cuota como quedo. Aqui se hace el
    // recorrido de la app contra el servidor REAL (PUT -> Pagado o /partial), y el paso tiene que declarar
    // exactamente la deuda que el servidor extinguio y el interes que la imputacion le reconoce despues.
    const { previoCobro, pasoDePago, imputarCobros, pendCuota, generateReciboCobro, pdfs } = cargarCascada();
    const DB_O = copiaDeProduccion('cascada-boton-pago');
    const appO = require(path.join(REPO, 'backend', 'server.js'))(DB_O);
    const srvO = http.createServer(appO);
    const PORT_O = 3980;
    await new Promise(ok => srvO.listen(PORT_O, '127.0.0.1', ok));
    const conDbO = fn => { const d = new Database(DB_O, { readonly: true }); try { return fn(d); } finally { d.close(); } };
    const leer = () => ({ loans: conDbO(d => d.prepare('SELECT * FROM loans').all()), pays: conDbO(d => d.prepare('SELECT * FROM payments').all()) });
    const reg = p => p.id.indexOf('-ab-') === -1 && p.id.indexOf('-ct-') === -1;
    const casos = [
      { nombre: 'C+I en pesos, la cuota entera con "Pago completo"', loan: '1776205975507jkph', n: 4, modo: 'pagado', caja: 393610, usd: 0 },
      { nombre: 'C+I en pesos, un parcial que no cubre el interes', loan: '17795544041379obc', n: 3, modo: 'parcial', caja: 150000, usd: 0 },
      { nombre: 'C+I en pesos, un segundo parcial sobre la misma cuota (interes y capital)', loan: '17795544041379obc', n: 3, modo: 'parcial', caja: 200000, usd: 0 },
      { nombre: 'C+I en dolares, cuota vencida con menos pesos (la TRM bajo)', loan: '1782151590658w66y', n: 2, modo: 'pagado', caja: 1272258, usd: 400 },
      { nombre: 'Pago unico en dolares, un parcial', loan: '1784667444678qsmr', n: 1, modo: 'parcial', caja: 370935, usd: 120 },
    ];
    const malos = [];
    let saldadas = 0, enParte = 0;
    for (const c of casos) {
      await pedir('GET', '/api/payments', null, PORT_O);   // auto-mora, como al abrir la app
      const a = leer();
      const loanA = a.loans.find(l => l.id === c.loan), lpA = a.pays.filter(p => p.prestamoId === c.loan);
      const antes = lpA.find(p => p.cuotaN === c.n && reg(p));
      const pre = previoCobro(loanA, lpA);
      const r = c.modo === 'pagado'
        ? await pedir('PUT', '/api/payments/' + antes.id, { estadoPago: 'Pagado', fechaRecaudo: hoy, observaciones: '', montoCOPRecibido: c.caja, montoUSDRecibido: c.usd }, PORT_O)
        : await pedir('POST', '/api/payments/' + antes.id + '/partial', { monto: c.caja, fecha: hoy, observaciones: '', montoUSD: c.usd }, PORT_O);
      if (r.status >= 400) { malos.push(c.nombre + ': el servidor respondio ' + r.status + ' ' + JSON.stringify(r.json)); continue; }
      await pedir('GET', '/api/payments', null, PORT_O);
      const b = leer();
      const loanB = b.loans.find(l => l.id === c.loan), lpB = b.pays.filter(p => p.prestamoId === c.loan);
      const desp = lpB.find(p => p.id === antes.id);
      const paso = pasoDePago(antes, desp, c.caja, c.usd);
      const oblServ = desp.estadoPago === 'Pagado' ? pendCuota(antes) : desp.partialPaid - (antes.partialPaid || 0);
      const intServ = imputarCobros(desp).totales.interes - imputarCobros(antes).totales.interes;
      if (paso.obligacionCOP !== oblServ) malos.push(c.nombre + ': deuda extinguida ' + paso.obligacionCOP + ' != ' + oblServ);
      if (paso.interes !== intServ) malos.push(c.nombre + ': interes ' + paso.interes + ' != lo que la imputacion reconoce ' + intServ);
      if (paso.interes + paso.capital !== paso.obligacionCOP) malos.push(c.nombre + ': interes + capital no es la deuda extinguida');
      if (paso.salda !== (desp.estadoPago === 'Pagado')) malos.push(c.nombre + ': "salda" no coincide con el estado guardado');
      if (paso.restanteCuota !== (paso.salda ? 0 : pendCuota(desp))) malos.push(c.nombre + ': lo que falta no es lo que falta de la cuota');
      if (paso.salda) saldadas++; else enParte++;
      // El recibo que la app emite con ese paso.
      pdfs.length = 0;
      generateReciboCobro(loanB, b.pays, { fecha: hoy, pasos: [paso], pre: pre, observaciones: '' });
      const doc = pdfs[0] || { html: '', fname: '' };
      const esUSD = loanB.moneda === 'USD', unico = loanB.modalidad === 'Pago Unico' || loanB.modalidad === 'Prestamo';
      const hero = (/<div class="r-monto[^"]*">([\s\S]*?)<\/div>/.exec(doc.html) || [, ''])[1].replace(/<[^>]*>/g, '');
      const heroEsp = esUSD ? 'USD $' + c.usd.toFixed(2) : '$\u00a0' + c.caja.toLocaleString('es-CO');
      if (hero.replace(/\s/g, ' ').indexOf(heroEsp.replace(/\s/g, ' ')) === -1) malos.push(c.nombre + ': el titular dice "' + hero + '", no ' + heroEsp);
      const rotulo = (unico ? 'Pago único' : 'Cuota ' + c.n) + ' · ' + (paso.salda ? 'saldada' : 'en parte');
      if (doc.html.indexOf(rotulo) === -1) malos.push(c.nombre + ': falta el renglon "' + rotulo + '"');
      if (unico === / - cuota \d+ - /.test(doc.fname)) malos.push(c.nombre + ': el nombre de archivo "' + doc.fname + '" ' + (unico ? 'no debe' : 'debe') + ' nombrar la cuota');
    }
    srvO.close();
    R.check('O0 ANTI-VACIO: hay pagos que saldan la cuota y pagos que la dejan a medias', saldadas >= 2 && enParte >= 2, { saldadas, enParte });
    R.check('O1 el paso del recibo declara la deuda y el interes que el servidor registro, y el papel lo dice', malos.length === 0, malos.join('\n      '));
  }

  // ── P — LA CUOTA QUE VENCE HOY (2026-12-17, Bug #106) ──────────────────────
  // La auto-mora la marca al dia siguiente: el dia del vencimiento sigue 'Pendiente' y la cascada no la veia,
  // asi que lo que sobraba de las vencidas se iba a capital y la de hoy quedaba sin pagar. Ahora se cobra
  // despues de las vencidas y antes del capital, sin marcarla en mora. El modal es el REAL, el servidor es el
  // real, y lo que la ventana promete (pasos, cronograma, papeles) tiene que ser lo que queda guardado.
  {
    R.seccion('P — la cuota que vence hoy se cobra tras las vencidas y antes del capital (2026-12-17)');
    const DB_P = copiaDeProduccion('cascada-cobro-p');
    const PORT_P = 3983;
    const srvP = http.createServer(require(path.join(REPO, 'backend', 'server.js'))(DB_P));
    await new Promise(ok => srvP.listen(PORT_P, '127.0.0.1', ok));
    const { cargarFrontend } = require('./lib/load-frontend');
    const fe = cargarFrontend({ silenciarConsola: true }), X = fe.sandbox;
    X.Date = Date;
    const useOrig = X.useState;
    const pintar = n => {
      if (n === null || n === undefined || typeof n === 'boolean') return null;
      if (typeof n === 'string' || typeof n === 'number') return String(n);
      if (Array.isArray(n)) return n.map(pintar).filter(x => x !== null);
      if (typeof n.type === 'function') return pintar(n.type(Object.assign({}, n.props, { children: n.children })));
      return { tag: n.type, props: n.props, kids: (n.children || []).map(pintar).filter(x => x !== null) };
    };
    const txt = n => typeof n === 'string' ? n : Array.isArray(n) ? n.map(txt).join(' ') : n && n.kids ? n.kids.map(txt).join(' ') : '';
    const nodos = (n, tag, out) => { out = out || []; if (Array.isArray(n)) n.forEach(x => nodos(x, tag, out)); else if (n && n.kids) { if (n.tag === tag) out.push(n); n.kids.forEach(x => nodos(x, tag, out)); } return out; };
    const limpio = s => String(s).replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\u00a0/g, ' ').replace(/\s+/g, ' ');
    const nombre = p => p.tipo === 'abono' ? 'abono' : p.esInteresMes ? 'interes' + p.cuotaN : (p.venceHoy ? 'hoy' : 'vencida') + p.cuotaN + (p.salda ? '' : '*');
    const estadoP = async id => {
      const pays = (await pedir('GET', '/api/payments', null, PORT_P)).json.filter(p => p.prestamoId === id);
      return { loan: (await pedir('GET', '/api/loans', null, PORT_P)).json.find(l => l.id === id), pays };
    };
    let k = 0;
    // Cuota 1 vencida (30-jun), cuota 2 que vence hoy (31-jul), y las demas por venir.
    const nuevoP = async extra => {
      const r = await pedir('POST', '/api/loans', Object.assign({ nombre: 'ZZ Hoy ' + (++k), cedula: '', telefono: '', moneda: 'COP', trmAcordada: 0,
        montoOrigen: 3000000, montoCOP: 3000000, tasaMensual: 5, plazoMeses: 6, modalidad: 'Capital + Intereses', frecuencia: 'Mensual',
        fechaInicio: '2026-05-31', diaPago: 31, estado: 'Activo', notas: '' }, extra), PORT_P);
      return estadoP(r.json.id);
    };
    const USD_P = { moneda: 'USD', montoOrigen: 1600, trmAcordada: 3681, montoCOP: 1600 * 3681 };
    // El modal real: lo que se teclea, las casillas y el arbol pintado.
    const modal = (e, monto, o) => {
      o = o || {};
      const vals = [e.loan.moneda === 'USD' ? '' : String(monto), e.loan.moneda === 'USD' ? (+monto).toFixed(2) : '', e.loan.moneda === 'USD' ? String(Math.round(monto * 3600)) : '',
        '2026-07-31', '', false, true, null, true, !!o.incluirInteresMes, !!o.omitirMora, o.modo || 'mantener', o.valor || ''];
      let i = 0;
      X.useState = init => { const v = i < vals.length && vals[i] !== undefined ? vals[i] : (typeof init === 'function' ? init() : init); i++; return [v, () => {}]; };
      const arbol = pintar({ type: X.CobroModal, props: { loan: e.loan, pays: e.pays, onConfirm: () => Promise.resolve({ ok: true }), onClose: () => {} }, children: [] });
      X.useState = useOrig;
      return { arbol, t: limpio(txt(arbol)) };
    };
    const planDe = (e, monto, o) => planCascada(e.loan, e.pays, e.loan.moneda === 'USD'
      ? { obligacionUSD: monto, cajaCOP: Math.round(monto * 3600), obligacionCOP: 0 } : { obligacionCOP: monto, obligacionUSD: 0, cajaCOP: monto }, o || {});
    const fila = (e, n) => e.pays.find(p => p.cuotaN === n && !esAbono(p));

    // P1 — el orden y el resultado guardado, contra el cronograma que la ventana promete.
    for (const [etq, extra, adelante] of [['en pesos', {}, false], ['en dólares', USD_P, false], ['en pesos, con el interés de la cuota 3', {}, true]]) {
      const e = await nuevoP(extra), esUSD = e.loan.moneda === 'USD', trm = +e.loan.trmAcordada;
      const q1 = fila(e, 1), q2 = fila(e, 2);
      R.check('P1 ' + etq + ' ANTI-VACIO: la cuota 1 en mora y la 2, que vence hoy, Pendiente',
        q1.estadoPago === 'En Mora' && q2.estadoPago === 'Pendiente' && q2.fechaPago === hoy, [q1.estadoPago, q2.estadoPago, q2.fechaPago]);
      const u = cop => esUSD ? Math.round(cop / trm * 100) / 100 : Math.round(cop);
      const extraCap = esUSD ? 150 : 500000;
      const monto = Math.round((u(q1.cuotaTotal) + u(q2.cuotaTotal) + extraCap) * 100) / 100;
      const opts = { incluirInteresMes: adelante };
      const plan = planDe(e, monto, opts);
      R.eq('P1 ' + etq + ' el orden: la vencida, la de hoy' + (adelante ? ', el interés de la cuota 3' : '') + ' y lo que queda a capital',
        plan.pasos.map(nombre).join(' > '), 'vencida1 > hoy2' + (adelante ? ' > interes3' : '') + ' > abono');
      R.check('P1 ' + etq + ' ANTI-VACIO: antes ese dinero de la cuota 2 se iba a capital (cabía en el techo)', cobrableTotal(e.loan, e.pays).abonable > q2.cuotaTotal + plan.totales.abonoCapital);
      const v = modal(e, monto, opts);
      R.check('P1 ' + etq + ' la ventana la nombra «Cuota #2 · vence hoy» y no la llama vencida',
        v.t.indexOf('Cuota #2 · vence hoy') !== -1 && !/Cuota #2 vencida/.test(v.t) && v.t.indexOf('Cuota #1 vencida') !== -1 && v.t.indexOf('Cuota 2 que vence hoy') !== -1, v.t.slice(0, 700));
      // El cronograma de la ventana: filas de 6 celdas (#, vence, interes, capital, cuota, saldo).
      const filasV = nodos(v.arbol, 'tr').map(tr => nodos(tr, 'td').map(td => limpio(txt(td)).trim())).filter(c => c.length === 6);
      // La propuesta, desde su boton.
      fe.captura.pdfs.length = 0;
      const bot = nodos(v.arbol, 'button').filter(b => /Enviar propuesta al cliente/.test(txt(b)))[0];
      if (bot) bot.props.onClick();
      const prop = limpio(fe.captura.pdfs.length ? fe.captura.pdfs[0].html : '');
      R.check('P1 ' + etq + ' la propuesta: «primero lo vencido y la cuota de hoy, luego el capital», y la cuota 2 «vence hoy»',
        prop.indexOf('primero lo vencido y la cuota de hoy, luego el capital') !== -1 && /Cuota 2[^$]*vence hoy/.test(prop) && !/Cuota 2[^$]*venció/.test(prop), prop.slice(0, 900));

      const est = await ejecutarPlan(e.loan.id, plan, hoy, 'cobro', PORT_P);
      R.check('P1 ' + etq + ' el servidor acepta todos los pasos', est.ok && est.hechos.length === plan.pasos.length, est.error);
      const d = await estadoP(e.loan.id);
      R.check('P1 ' + etq + ' las cuotas 1 y 2 quedan Pagadas con su cuota de siempre',
        [1, 2].every(n => fila(d, n).estadoPago === 'Pagado' && Math.round(fila(d, n).cuotaTotal) === Math.round(fila(e, n).cuotaTotal)), [1, 2].map(n => fila(d, n)));
      const vivas = d.pays.filter(p => p.estadoPago === 'Pendiente').sort((a, b) => a.cuotaN - b.cuotaN);
      const enV = cop => limpio(esUSD ? X.fmtUSD(Math.round(cop / trm * 100) / 100) : X.fmt(cop)).trim();
      const uniV = cop => esUSD ? Math.round(cop / trm * 100) : Math.round(cop);
      const fmtV = x => limpio(esUSD ? X.fmtUSD(x / 100) : X.fmt(x)).trim();
      const esperadas = vivas.map(p => [String(p.cuotaN), enV(p.interesPeriodo), fmtV(uniV(p.cuotaTotal) - uniV(p.interesPeriodo)), enV(p.cuotaTotal), enV(p.saldoFinal)].join(' | '));
      R.eq('P1 ' + etq + ' el cronograma que prometió la ventana es el que quedó guardado (' + vivas.length + ' cuotas, desde la 3)',
        filasV.map(c => [c[0], c[2], c[3], c[4], c[5]].join(' | ')).join('\n'), esperadas.join('\n'));
      R.check('P1 ' + etq + ' ANTI-VACIO: quedan 4 cuotas y la primera es la 3', vivas.length === 4 && vivas[0].cuotaN === 3 && filasV.length === 4, [vivas.length, filasV.length]);
      // El recibo, con lo aplicado.
      fe.captura.pdfs.length = 0;
      X.generateReciboCobro(d.loan, d.pays, { fecha: hoy, pasos: est.hechos, pre: X.previoCobro(e.loan, e.pays), observaciones: '' });
      const rec = limpio(fe.captura.pdfs[0].html);
      R.check('P1 ' + etq + ' el recibo: la cuota 2 «saldada», vence (no «venció») el 31 de julio, y queda al día',
        /Cuota 2 · saldada\s+vence el 31 de julio/.test(rec) && rec.indexOf('Quedaste al día') !== -1, rec.slice(0, 900));
      if (adelante) R.check('P1 ' + etq + ' el recibo y la propuesta: «Interés de la cuota 3», por adelantado',
        /Interés de la cuota 3\s+vence el 31 de agosto · por adelantado/.test(rec) && prop.indexOf('Interés de la cuota 3') !== -1 && v.t.indexOf('Interés de la cuota 3') !== -1, rec.slice(0, 900));
      // El interes declarado en cada paso es el que la imputacion reconoce.
      const difInt = est.hechos.filter(p => p.tipo === 'partial').filter(p => {
        const desp = d.pays.find(x => x.id === p.payId), ant = e.pays.find(x => x.id === p.payId);
        return Math.abs((imputarCobros(desp).totales.interes - imputarCobros(ant).totales.interes) - p.interes) > 1;
      });
      R.check('P1 ' + etq + ' el interés de cada paso es el que quedó registrado', difInt.length === 0, difInt);
    }

    // P2 — el dinero alcanza para la vencida y parte de la de hoy: no hay abono a capital.
    {
      const e = await nuevoP({}), q1 = fila(e, 1), q2 = fila(e, 2);
      const plan = planDe(e, Math.round(q1.cuotaTotal) + 200000);
      R.eq('P2 con lo justo para una parte de la de hoy, nada va a capital', plan.pasos.map(nombre).join(' > '), 'vencida1 > hoy2*');
      R.eq('P2 y cubre primero su interés', plan.pasos[1].interes, Math.min(200000, Math.round(q2.interesPeriodo)));
      const est = await ejecutarPlan(e.loan.id, plan, hoy, 'cobro', PORT_P), d = await estadoP(e.loan.id);
      R.check('P2 la cuota 2 queda a medias, sin marcarse en mora', est.ok && fila(d, 2).estadoPago === 'Pendiente' && Math.round(fila(d, 2).partialPaid) === 200000, fila(d, 2));
      // Y con ese abono encima, la ventana pide solo lo que falta de ella.
      const cob = cobrableTotal(d.loan, d.pays);
      R.eq('P2 lo que falta de la cuota de hoy', cob.venceHoy, Math.round(q2.cuotaTotal) - 200000);
      R.eq('P2 el techo del cobro es capital + intereses exigibles: ni un peso más', cob.total,
        3000000 - Math.round(q1.abonoCapital) + Math.round(q2.interesPeriodo) - 200000);
    }

    // P3 — saldar todo: el techo que anuncia la ventana es aceptado por el servidor y cierra el crédito.
    for (const [etq, extra] of [['C+I', {}], ['solo intereses', { modalidad: 'Intereses', plazoMeses: 0 }], ['pago único', { modalidad: 'Pago Unico', tasaMensual: 0, plazoMeses: 1, gananciaFija: 240000, fechaDevolucion: '2026-07-31' }]]) {
      const e = await nuevoP(extra), cob = cobrableTotal(e.loan, e.pays);
      const plan = planDe(e, cob.total);
      const est = await ejecutarPlan(e.loan.id, plan, hoy, 'cobro', PORT_P), d = await estadoP(e.loan.id);
      const capRec = d.pays.filter(p => p.estadoPago === 'Pagado').reduce((s, p) => s + Math.round(p.abonoCapital), 0);
      R.check('P3 ' + etq + ': pagar el total que se puede cobrar hoy cierra el crédito, capital exacto',
        plan.ok && cob.venceHoy > 0 && est.ok && d.loan.estado === 'Finalizado' && capRec === 3000000 && d.pays.every(p => p.estadoPago === 'Pagado'),
        { plan: plan.pasos.map(nombre), err: est.error, estado: d.loan.estado, capRec });
      const L = X.computeLiquidacion(e.loan, e.pays, { hasta: hoy });
      R.eq('P3 ' + etq + ': es el mismo total de Liquidar deuda', Math.round(cob.total), Math.round(L.total));
      R.check('P3 ' + etq + ': un peso más no cabe', !planDe(e, cob.total + 1).ok);
    }

    // P4 — «destinar todo a capital»: ni las vencidas ni la de hoy, y la casilla del interés siguiente no aplica.
    {
      const e = await nuevoP({});
      const plan = planDe(e, 500000, { omitirMora: true, incluirInteresMes: true });
      R.eq('P4 todo a capital: ni la vencida, ni la de hoy, ni el interés de la siguiente', plan.pasos.map(nombre).join(' > '), 'abono');
      const v = modal(e, 500000, { omitirMora: true });
      R.check('P4 la ventana avisa que la de hoy queda sin pagar y esconde la casilla del interés siguiente',
        v.t.indexOf('No cobrar las cuotas vencidas ni la que vence hoy — destinar todo a capital') !== -1 &&
        v.t.indexOf('La que vence hoy queda sin pagar: mañana pasa a vencida.') !== -1 && v.t.indexOf('Cobrar el interés de la cuota 3') === -1, v.t.slice(-1200));
      fe.captura.pdfs.length = 0;
      nodos(v.arbol, 'button').filter(b => /Enviar propuesta al cliente/.test(txt(b)))[0].props.onClick();
      const propT = limpio(fe.captura.pdfs.length ? fe.captura.pdfs[0].html : '');
      R.check('P4 la propuesta: «Tus cuotas vencidas y la que vence hoy no se tocarían: se siguen debiendo»',
        propT.indexOf('Tus cuotas vencidas y la que vence hoy no se tocarían: se siguen debiendo.') !== -1, propT.slice(0, 900));
      const estT = await ejecutarPlan(e.loan.id, plan, hoy, 'cobro', PORT_P), dT = await estadoP(e.loan.id);
      fe.captura.pdfs.length = 0;
      X.generateReciboCobro(dT.loan, dT.pays, { fecha: hoy, pasos: estT.hechos, pre: X.previoCobro(e.loan, e.pays), observaciones: '' });
      const recT = limpio(fe.captura.pdfs[0].html), LT = X.computeLiquidacion(dT.loan, dT.pays, { hasta: hoy });
      R.check('P4 el recibo: «Para cancelar todo hoy» incluye el interés de la que vence hoy, lo dice, y vale hasta la víspera de la próxima',
        estT.ok && LT.interesHoy > 0 && recT.indexOf('Para cancelar todo hoy ' + limpio(X.fmt(LT.total)).trim() + ' tu capital pendiente, los intereses vencidos y el interés de la cuota que vence hoy') !== -1 &&
        recT.indexOf('vale hasta el 30 ago') !== -1, recT.slice(0, 1800));
      const n = modal(await nuevoP({}), 500000, {});
      R.check('P4 ANTI-TRIVIAL: sin ella, la casilla está, con la cuota, sus fechas y que la de hoy no hay que marcarla',
        n.t.indexOf('Cobrar el interés de la cuota 3') !== -1 && n.t.indexOf('Del 31 jul al 31 ago · empieza hoy (0 de 31 días)') !== -1 &&
        n.t.indexOf('La cuota 2, que vence hoy, no hay que marcarla: se cobra antes, sola.') !== -1, n.t.slice(-1400));
    }

    // P5 — el aviso previo (cuotas por vencer que un recalculo absorberia) no pregunta por la que el cobro salda.
    {
      const appSrc = fs.readFileSync(path.join(REPO, 'public', 'js', 'app.js'), 'utf8');
      R.check('P5 el pre-flight excluye las cuotas que este mismo cobro salda',
        /_cuotasEnRiesgo\(pays,loanId\)\.filter\(function\(p\)\{\s*return !plan\.pasos\.some\(function\(x\)\{ return x\.payId===p\.id&&x\.salda; \}\); \}\)/.test(appSrc));
    }
    srvP.close();
  }

  srv.close();
  process.exit(R.finalizar());
})().catch(e => {
  console.error('\n[cascada-cobro] ABORTADO — el arnes no pudo ejecutarse:');
  console.error(e && e.stack ? e.stack : e);
  process.exit(1);
});
