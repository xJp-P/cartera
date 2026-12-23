// tests/pdf-nativo.js — la capa NATIVA de los documentos: HTML -> bytes de PDF (desktop/pdf.js).
//
// pdf-render verifica el HTML que emiten los generadores, pero se detiene en
// `electronAPI.printPDF`: lo que pasa despues (ventana oculta, `printToPDF`) no lo
// ejercitaba ninguna prueba. Ahi vivia el Bug #69 — la app se cerraba en macOS 27 al
// generar cualquier PDF, porque la ventana oculta se creaba en modo offscreen.
//
// Dos partes:
//   1. ESTATICA (siempre): ningun archivo de desktop/ vuelve a pedir una ventana offscreen,
//      y el handler `print-pdf` de main.js delega en desktop/pdf.js en vez de tener su
//      propia copia del render. Es la guarda del Bug #69, y la unica que vale en cualquier
//      sistema: el cierre solo se reproduce en macOS 27, esta suite corre en Windows.
//   2. REAL: genera el HTML de documentos reales (generadores de produccion + fixture), los
//      pasa por `htmlAPdf` dentro de un proceso Electron COMPLETO (no ELECTRON_RUN_AS_NODE:
//      sin app no hay ventanas) y mira el PDF que sale.
//   3. EL MARGEN DE CADA HOJA (3.6.0): los documentos van dentro de un marco cuyo thead/tfoot se
//      repite en cada hoja impresa (`RB_MARCO_*`). Antes, la hoja 2 de cualquier documento largo
//      arrancaba pegada al filo del papel. Se mide DENTRO del PDF: Electron escribe el texto como
//      `1 0 0 -1 x y Tm` en un espacio continuo entre hojas (1.056 unidades por hoja carta), asi
//      que el margen de arriba de la hoja N es `min(y) - (N-1)*1056` y el de abajo `N*1056 - max(y)`.
//
//   ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron tests/pdf-nativo.js

const fs   = require('fs');
const path = require('path');
const zlib = require('zlib');

// Por cada hoja del PDF, la y (en el espacio continuo de Electron) del texto mas alto y del mas
// bajo. `null` si la hoja no trae texto que medir.
function alturasPorHoja(buf) {
  const s = buf.toString('latin1');
  const objs = {};
  const re = /(\d+) 0 obj([\s\S]*?)endobj/g;
  let m;
  while ((m = re.exec(s)) !== null) objs[m[1]] = m[2];
  const hojas = Object.keys(objs).filter(k => /\/Type\s*\/Page[^s]/.test(objs[k])).sort((a, b) => a - b);
  return hojas.map(k => {
    const c = /\/Contents\s+(\d+)\s+0\s+R/.exec(objs[k]);
    const o = c && objs[c[1]];
    if (!o) return null;
    const i = o.indexOf('stream'), j = o.lastIndexOf('endstream');
    let datos = Buffer.from(o.slice(i + 6, j).replace(/^\r?\n/, '').replace(/\r?\n$/, ''), 'latin1');
    try { datos = zlib.inflateSync(datos); } catch (_) {}
    // El sello «ANULADO» es lo unico girado del papel (una matriz con seno): se anota y se saca antes de medir,
    // porque va por detras del texto y no cuenta para los margenes.
    let sello = false;
    const texto = datos.toString('latin1').replace(/[\d.]+ -[\d.]+ [\d.]+ [\d.]+ -?[\d.]+ -?[\d.]+ cm[\s\S]*?ET\s+Q/, () => { sello = true; return 'Q'; });
    const ys = [...texto.matchAll(/1 0 0 -1 [-\d.]+ ([-\d.]+) Tm/g)].map(x => +x[1]);
    return ys.length ? { min: Math.min(...ys), max: Math.max(...ys), n: ys.length, sello } : null;
  });
}

// ── Modo APP: el proceso hijo. Imprime y devuelve un JSON por stdout. ─────────────────────
if (process.argv.includes('--app')) {
  const { app, BrowserWindow } = require('electron');
  const { htmlAPdf } = require(path.join(__dirname, '..', 'desktop', 'pdf.js'));
  const dir = process.argv[process.argv.indexOf('--app') + 1];
  // En la app real la ventana principal esta siempre abierta. Aca no hay ninguna, y sin
  // este listener Electron da la app por terminada al destruir la primera ventana oculta.
  app.on('window-all-closed', () => {});
  app.whenReady().then(async () => {
    const out = { docs: [], error: null };
    for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.html')).sort()) {
      const buf = await htmlAPdf(fs.readFileSync(path.join(dir, f), 'utf8'));
      const s = buf.toString('latin1');
      out.docs.push({
        doc: f.replace('.html', ''),
        bytes: buf.length,
        cabecera: s.slice(0, 5),
        paginas: (s.match(/\/Type\s*\/Page[^s]/g) || []).length,
        cajas: [...new Set(s.match(/\/MediaBox\s*\[[^\]]*\]/g) || [])],
        alturas: alturasPorHoja(buf),
        // Las letras incrustadas, sin el prefijo de subconjunto ("AAAAAA+"), y si alguna es Type 3.
        letras: [...new Set((s.match(/\/BaseFont\s*\/[A-Za-z0-9+_-]+/g) || []).map(x => x.replace(/\/BaseFont\s*\/([A-Z]{6}\+)?/, '')))].sort(),
        type3: /\/Subtype\s*\/Type3/.test(s),
        ventanasVivas: BrowserWindow.getAllWindows().length,
      });
    }
    // Camino de error: si el documento no se puede cargar, htmlAPdf tiene que rechazar Y no
    // dejar la ventana oculta viva (su `finally`). Una surrogate suelta hace fallar
    // `encodeURIComponent` DESPUES de crear la ventana, siempre; una navegacion que aborta la
    // carga no sirve: el data: termina de cargar antes y la promesa resuelve (medido).
    try {
      await htmlAPdf('<p>x</p>\uD800');
      out.error = { rechazo: false };
    } catch (e) {
      out.error = { rechazo: true, codigo: e && e.code };
    }
    out.error.ventanasVivas = BrowserWindow.getAllWindows().length;
    process.stdout.write('@@RESULTADO@@' + JSON.stringify(out) + '@@FIN@@\n');
    app.exit(0);
  }).catch(e => { console.error(e && e.stack || e); app.exit(3); });
  return;
}

// ── Modo SUITE ──────────────────────────────────────────────────────────────────────────
const { spawnSync } = require('child_process');
const LIB = path.join(__dirname, 'lib');
const { Reporter }          = require(path.join(LIB, 'report'));
const { copiaDeProduccion } = require(path.join(LIB, 'db'));
const { cargarFrontend }    = require(path.join(LIB, 'load-frontend'));
const { REPO, WORK }        = require(path.join(LIB, 'paths'));

const R = new Reporter('pdf-nativo');
const DESKTOP = path.join(REPO, 'desktop');

// 1. Guarda estatica ------------------------------------------------------------------------
R.seccion('guarda del Bug #69: sin ventanas offscreen en desktop/');
const archivosDesktop = fs.readdirSync(DESKTOP).filter(f => f.endsWith('.js'));
R.check('desktop/ tiene main.js y pdf.js', archivosDesktop.includes('main.js') && archivosDesktop.includes('pdf.js'),
        archivosDesktop);
// Solo codigo: pdf.js explica en comentarios por que NO usa el modo offscreen. Se parte por /\r?\n/: con
// saltos de linea de Windows (una copia del repo sacada con core.autocrlf) cada linea terminaba en "\r",
// el `.` del regex de comentarios no lo cubre y el comentario contaba como codigo (hallazgo v4 #11).
const codigo = l => l.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '');
const lineasOffscreen = src => src.split(/\r?\n/).map((l, i) => ({ l, i: i + 1 })).filter(x => /offscreen\s*:/i.test(codigo(x.l)));
for (const f of archivosDesktop) {
  const src = fs.readFileSync(path.join(DESKTOP, f), 'utf8');
  const hits = lineasOffscreen(src);
  R.check(`${f}: ninguna ventana con \`offscreen:\``, hits.length === 0,
          hits.map(h => `linea ${h.i}: ${h.l.trim()}`).join('\n'));
  const hitsCrlf = lineasOffscreen(src.replace(/\r?\n/g, '\r\n'));
  R.check(`${f}: la guarda da lo mismo con saltos de línea de Windows (CRLF)`, hitsCrlf.length === hits.length,
          hitsCrlf.map(h => `linea ${h.i}: ${h.l.trim()}`).join('\n'));
}
const main = fs.readFileSync(path.join(DESKTOP, 'main.js'), 'utf8');
const iHandler = main.indexOf("ipcMain.handle('print-pdf'");
R.check('main.js registra el handler print-pdf', iHandler !== -1);
const handler = iHandler === -1 ? '' : main.slice(iHandler, main.indexOf('\n});', iHandler));
R.check('print-pdf delega el render en desktop/pdf.js', /require\('\.\/pdf'\)\.htmlAPdf\(html\)/.test(handler), handler);
R.check('print-pdf no tiene una segunda copia del render (sin BrowserWindow ni printToPDF propios)',
        !/BrowserWindow|new BW\(|printToPDF/.test(handler), handler);

// 2. Render real ----------------------------------------------------------------------------
R.seccion('render real: HTML de documentos reales -> PDF, en un proceso Electron completo');
const Database = require(path.join(REPO, 'node_modules', 'better-sqlite3'));
const db = new Database(copiaDeProduccion('pdf-nativo'), { readonly: true });
const loans = db.prepare('SELECT * FROM loans').all();
const pays  = db.prepare('SELECT * FROM payments').all();
db.close();

const FE  = cargarFrontend({ silenciarConsola: true });
// El calendario del frontend, en la fecha de referencia del fixture (31-jul-2026): desde 2026-12-17 el cobro
// y la liquidacion miran que cuota vence HOY, y los documentos no pueden depender del dia en que se corre.
FE.sandbox.Date = class extends Date {
  constructor(...args) { if (args.length === 0) super(2026, 6, 31, 12, 0, 0); else super(...args); }
};
const S   = FE.simbolos, CAP = FE.captura;
const tema = t => FE.sandbox.document.documentElement.setAttribute('data-theme', t);
const L = id => loans.find(x => x.id === id);
const cuota = (id, n) => pays.find(p => p.prestamoId === id && p.cuotaN === n);
const ID = '1776205975507jkph';   // C+I COP del fixture con abono intercalado

// paginasMin: el cronograma oscuro, el reporte y el recibo general de un deudor con 3 creditos
// ocupan 2 hojas (medido); se exige >= 2 para que la prueba cubra el salto de pagina y el margen
// de la hoja 2. El cronograma es el del credito de 24 cuotas: desde 3.6.0 el margen de impresion
// es de 1,3 cm (antes 2) y el de 14 cuotas ya cabe en una hoja.
const LARGO = '1773657323435hkkb';   // C+I USD de 24 cuotas
// v4: el documento ya va con el sistema de la app (rediseño por familias, 2026-11-13; con P4
// estan los 12). Su PDF tiene que llevar SOLO la Inter que incrusta desktop/pdf.js, como fuente
// estandar (sin Type 3: esa es la firma de la Inter VARIABLE, que hacia el PDF de 2,5 a 3,9
// veces mas pesado). `letrasExtra`: las letras del sistema que un documento tiene permitidas —
// los glifos ↳ y ■ del reporte no estan en los subconjuntos de Inter y salen de Segoe UI
// Symbol (el reporte VIEJO ya los incrustaba de letra del sistema, y encima en Type 3, de
// CambriaMath; por eso el check de Type 3 aplica entero tambien ahi). Un caso con `v4: false`
// (ya no queda ninguno) exigiria que la Inter no se cuele.
const CASOS = [
  { doc: 'cronograma-oscuro', tema: 'dark',  paginasMin: 2, v4: true,  gen: () => S.generateCronogramaPDF(L(LARGO), pays, true) },
  // El recibo del boton "Pagó" (2026-12-11): el del cobro con UN paso, sobre la cuota ya pagada.
  { doc: 'recibo-claro',      tema: 'light', paginasMin: 1, v4: true,  gen: () => {
      const antes = cuota(ID, 4), desp = Object.assign({}, antes, { estadoPago: 'Pagado', partialPaid: antes.cuotaTotal, fechaRecaudo: '2026-08-14' });
      return S.generateReciboCobro(L(ID), pays.map(p => p.id === antes.id ? desp : p), { fecha: '2026-08-14', observaciones: '',
        pasos: [S.pasoDePago(antes, desp, 393610, 0)], pre: S.previoCobro(L(ID), pays.filter(p => p.prestamoId === ID)) });
    } },
  { doc: 'reporte-claro',     tema: 'light', paginasMin: 2, v4: true,  letrasExtra: ['SegoeUISymbol'], gen: () => S.generateReportePrestamosPDF(loans, pays, false) },
  // Con la app en tema oscuro: el documento v4 sale en el oscuro de la app.
  { doc: 'general-app-oscura', tema: 'dark', paginasMin: 2, v4: true,  gen: () => S.generateReciboGeneral(loans.filter(l => l.nombre === 'Bruno Salgado'), pays, '', { hasta: '2026-11-02' }) },
  // Post-4.0.0 (punto 4): dos creditos con "Tu deuda hoy" en tabla y el interes en curso marcado en
  // los dos, con "Como pagar". Desde post-4.1.5 lo vencido va cuota por cuota (pedido del PO): este
  // deudor pasa a 2 hojas, y la prueba exige el margen de la segunda (como en todas).
  { doc: 'general-dos-con-interes', tema: 'light', paginasMin: 2, paginasMax: 2, v4: true,
    gen: () => S.generateReciboGeneral(loans.filter(l => l.nombre === 'Gabriela Rios'), pays, 'Nequi 300 000 0000 · Bancolombia ahorros 000-000000-00', { hasta: '2026-11-02', interesMes: true }) },
  // La constancia de una unificacion (post-4.0.0): el caso mas largo, 12 cuotas con el interes
  // corrido y "Como pagar", tiene que caber en UNA hoja.
  { doc: 'unificacion-12-cuotas', tema: 'light', paginasMin: 1, paginasMax: 1, v4: true,
    gen: () => S.generateConstanciaUnificacion(S.planUnificacion(loans.filter(l => l.nombre === 'Bruno Salgado' && l.estado === 'Activo'), pays, '2026-07-31',
      { corrido: true, nuevo: { plazo: 12 } }), 'Bruno Salgado', { datosPago: 'Nequi 300 000 0000 · Bancolombia ahorros 000-000000-00', nuevoId: 'x-unif' }) },
];
// La constancia de condonacion (post-4.1.5): un credito de solo intereses con $1.000.000 condonados
// (3 cuotas completas y 1 en parte), en memoria con el reparto del modal. Cabe en UNA hoja.
CASOS.push({ doc: 'condonacion-una-hoja', tema: 'light', paginasMin: 1, paginasMax: 1, v4: true, gen: () => {
  const id = '1773655076017', lp = pays.filter(p => p.prestamoId === id);
  const plan = S.planCondonacion(lp.filter(p => p.estadoPago === 'En Mora'), 1000000);
  return S.generateConstanciaCondonacion(Object.assign({}, L(id), { interesesCondonados: plan.condonado }), S.aplicarCondonacion(lp, plan),
    { fecha: '2026-07-31', condonado: plan.condonado, observaciones: 'Acuerdo de pago', pre: { loan: L(id), pays: lp },
      cuotas: plan.filas.filter(f => f.condonar > 0).map(f => ({ id: f.p.id, cuotaN: f.p.cuotaN, condonado: f.condonar, parcial: f.parcial, quedaDebiendo: f.quedaDebiendo })) });
} });
// El caso de las pruebas del PO (post-4.1.6): un credito de solo intereses CONGELADO, con 12 cuotas a
// la vista y 6 con interes condonado (dos lineas cada una), armado en memoria. Con la nota de plazo
// indefinido y la del congelamiento en dos recuadros, el pie del cronograma pasaba SOLO a una segunda
// hoja. Ahora las dos notas son una y el documento cabe en UNA hoja.
function cronoCongeladoCondonado(levantado) {
  const base = L('1773655076017'), id = 'x-congelado';
  const iso = n => new Date(Date.UTC(2025, 11 + (n - 1), 7)).toISOString().slice(0, 10);
  const filas = [];
  for (let n = 1; n <= 12; n++) {
    const cond = n >= 4 && n <= 8 ? 300000 : n === 9 ? 200000 : 0, int = 300000 - cond, f = iso(n);
    filas.push({ id: id + '-' + n, prestamoId: id, nombreCliente: base.nombre, cuotaN: n, fechaPago: f, saldoInicial: 3000000, interesPeriodo: int,
      abonoCapital: 0, cuotaTotal: int, saldoFinal: 3000000, estadoPago: 'Pagado', fechaRecaudo: int ? f : null, observaciones: '',
      montoCOPRecibido: int, montoUSDRecibido: 0, partialPaid: int, paidAt: null, recibos: JSON.stringify(int ? [{ fecha: f, cop: int }] : []),
      extraConsolidado: 0, cargaTrasladada: 0, interesCondonado: cond });
  }
  const cong = { desde: levantado ? '2026-11-10' : '2026-11-26', hasta: levantado ? '2026-11-20' : null, cuotaN: null, fecha: null,
    inicio: '2026-11-07', dias: levantado ? 3 : 19, interes: 0, perdona: true, cuotaAntes: 0 };
  const loan = Object.assign({}, base, { id: id, fechaInicio: '2025-11-07', estado: 'Activo', interesesCondonados: 1700000,
    congeladoDesde: levantado ? null : '2026-11-26', congelamientos: JSON.stringify([cong]) });
  return S.generateCronogramaPDF(loan, filas, true);
}
CASOS.push({ doc: 'cronograma-congelado-condonado', tema: 'dark', paginasMin: 1, paginasMax: 1, v4: true, gen: () => cronoCongeladoCondonado(false) });
// El mismo credito con el congelamiento YA LEVANTADO: lleva las dos notas (plazo indefinido y "estuvo
// congelado"), que no se contradicen, y ya no cabe en una hoja. Lo que se exige es que el cierre del
// documento (notas, valor de liquidacion y pie) pase JUNTO a la hoja 2: el pie no queda solo.
CASOS.push({ doc: 'cronograma-pie-acompanado', tema: 'dark', paginasMin: 2, paginasMax: 2, v4: true, gen: () => cronoCongeladoCondonado(true) });
// El recibo de pago mas informativo (2026-12-11, version B del PO): uno largo —seis movimientos y cinco
// cuotas vencidas: los pasos de un cobro sobre el estado de antes, armado en memoria— ya no cabe en una
// hoja. Se exige que el cierre (lo vencido, las observaciones y el pie) pase JUNTO a la hoja 2. El pie de
// un recibo tiene 6 textos, asi que "mas que el pie" se mide con la tabla: al menos 15.
CASOS.push({ doc: 'recibo-pie-acompanado', tema: 'light', paginasMin: 2, paginasMax: 2, v4: true, ultimaMin: 15, gen: () => {
  const id = '1773655076017', l = L(id), lp = pays.filter(p => p.prestamoId === id);
  const plan = S.planCascada(l, pays, { obligacionCOP: 2100000, cajaCOP: 2100000, obligacionUSD: 0 });
  return S.generateReciboCobro(l, pays, { fecha: '2026-07-20', pasos: plan.pasos, observaciones: 'Cobro de prueba',
    pre: { saldoCaja: S.saldoConCaja(l, lp), cuota: 300000 } });
} });
// El recibo de pago de un prestamo CONGELADO (2026-12-13, maqueta aprobada por el PO): capital + intereses
// con la franja, la barra con las cuotas en pausa, intereses condonados y dos cuotas vencidas —el caso mas
// largo de la maqueta, armado en memoria: condonar, congelar con el espejo del cliente y cobrar—. Cabe en
// UNA hoja (la franja y la barra se ajustaron para eso) y su icono de pausa es un SVG, no una letra.
CASOS.push({ doc: 'recibo-congelado-una-hoja', tema: 'dark', paginasMin: 1, paginasMax: 1, v4: true, gen: () => {
  const id = '1776205975507jkph', hoy = '2026-11-28';
  const p0 = pays.map(p => p.prestamoId === id && p.estadoPago === 'Pendiente' && p.fechaPago < hoy ? Object.assign({}, p, { estadoPago: 'En Mora' }) : p);
  const mora = p0.filter(p => p.prestamoId === id && p.estadoPago === 'En Mora').sort((a, b) => a.fechaPago.localeCompare(b.fechaPago));
  const p1 = S.aplicarCondonacion(p0, S.planCondonacion(mora, 300000));
  const g = S.cgPlanCongelar(Object.assign({}, L(id), { interesesCondonados: 300000 }), p1, '2026-11-20', false, hoy);
  const lp = g.paysN.filter(p => p.prestamoId === id);
  const plan = S.planCascada(g.loanN, lp, { obligacionCOP: 700000, cajaCOP: 700000, obligacionUSD: 0 });
  const porId = {}; plan.pasos.forEach(s => { if (s.payId) porId[s.payId] = s; });
  // Lo que haria /partial: el registro de pagos con la caja de ese dia, y la cuota saldada o abonada.
  const led = p => { try { return JSON.parse(p.recibos || '[]'); } catch (e) { return []; } };
  const desp = g.paysN.map(p => { const s = porId[p.id]; if (!s) return p;
    return Object.assign({}, p, { recibos: JSON.stringify(led(p).concat([{ fecha: hoy, cop: s.cajaCOP }])) },
      s.salda ? { estadoPago: 'Pagado', partialPaid: p.cuotaTotal, fechaRecaudo: hoy } : { partialPaid: Math.round((p.partialPaid || 0) + s.obligacionCOP) }); });
  return S.generateReciboCobro(g.loanN, desp, { fecha: hoy, pasos: plan.pasos, observaciones: '', pre: { saldoCaja: S.saldoConCaja(g.loanN, lp) } });
} });
// 2026-12-23: las viñetas de las tarjetas suman un renglon. Este recibo —solo intereses, congelado, cinco cuotas
// vencidas y un abono a la cuota de cierre— ya iba justo y pasaba a dos hojas: el espacio se recupero entre
// secciones y en el relleno de las tarjetas (`r-vin`, rbCss). Sigue en UNA hoja.
CASOS.push({ doc: 'recibo-vinetas-una-hoja', tema: 'light', paginasMin: 1, paginasMax: 1, v4: true, gen: () => {
  const id = '1773655076017', hoy = '2026-07-31', g = S.cgPlanCongelar(L(id), pays, hoy, false, hoy);
  const antes = g.paysN.find(p => p.prestamoId === id && p.estadoPago === 'Pendiente' && S.cierreDeCuota(g.loanN, p.cuotaN));
  const desp = Object.assign({}, antes, { partialPaid: 120000, montoCOPRecibido: 120000, recibos: JSON.stringify([{ fecha: hoy, cop: 120000 }]) });
  return S.generateReciboCobro(g.loanN, g.paysN.map(p => p === antes ? desp : p), { fecha: hoy, observaciones: '',
    pasos: [S.pasoDePago(antes, desp, 120000, 0)], pre: S.previoCobro(g.loanN, g.paysN.filter(p => p.prestamoId === id)) });
} });
// 2026-12-17: el recibo con mas renglones de la revision de textos: un cobro que salda TRES cuotas vencidas y
// adelanta el interes de la que sigue (cuatro movimientos), con la tarjeta "Para cancelar todo hoy" que explica
// el adelanto y las tres proximas cuotas. Tiene que caber en UNA hoja.
CASOS.push({ doc: 'recibo-adelanto-una-hoja', tema: 'light', paginasMin: 1, paginasMax: 1, v4: true, gen: () => {
  const id = '1776205975507jkph', viv = pays.filter(p => p.prestamoId === id && p.estadoPago === 'Pendiente' && S.esCuotaRegular(p)).sort((a, b) => a.cuotaN - b.cuotaN);
  const venc = viv.slice(0, 3), sig = viv[3], hoy = venc[2].fechaPago.slice(0, 8) + '28';
  const ev = m => JSON.stringify([{ fecha: hoy, cop: m }]);
  const pre = S.previoCobro(L(id), pays.filter(p => p.prestamoId === id));
  const desp = pays.map(p => venc.indexOf(p) !== -1 ? Object.assign({}, p, { estadoPago: 'Pagado', partialPaid: p.cuotaTotal, montoCOPRecibido: p.cuotaTotal, fechaRecaudo: hoy, recibos: ev(p.cuotaTotal) })
    : p === sig ? Object.assign({}, p, { partialPaid: p.interesPeriodo, montoCOPRecibido: p.interesPeriodo, recibos: ev(p.interesPeriodo) }) : p);
  const paso = (p, o) => Object.assign({ tipo: 'partial', payId: p.id, cuotaN: p.cuotaN, fechaPago: p.fechaPago, cajaCOP: o.obligacionCOP }, o);
  return S.generateReciboCobro(L(id), desp, { fecha: hoy, observaciones: '', pre, pasos: venc.map(p => paso(p, { obligacionCOP: p.cuotaTotal, interes: p.interesPeriodo, capital: p.cuotaTotal - p.interesPeriodo, salda: true, restanteCuota: 0 }))
    .concat([paso(sig, { obligacionCOP: sig.interesPeriodo, interes: sig.interesPeriodo, capital: 0, salda: false, esInteresMes: true, restanteCuota: sig.cuotaTotal - sig.interesPeriodo })]) });
} });
// 2026-12-23: los subtitulos del desglose del Estado de liquidacion van en UNA linea (decision del PO). Se
// imprimen las frases mas largas con montos altos y cambio de año, y al lado el mismo papel con subtitulos de
// una letra: si alguna se partiera, lo de abajo bajaria y las dos hojas no medirian lo mismo.
for (const corto of [false, true]) CASOS.push({ doc: 'liquidacion-un-renglon' + (corto ? '-corto' : ''), tema: 'light', paginasMin: 1, v4: true, gen: () => {
  const M = S.rbMoneda({ moneda: 'USD', trmAcordada: 1 }), usd = v => S.copToUsd(v, 1), A = '2026', q = (n, c) => ({ id: 'q' + n, cuotaN: n, interesPeriodo: 300000, fechaPago: '2026-01-' + n });
  const prox = { desde: '2026-12-30', hasta: '2027-01-30', dias: 31, corridos: 24 };
  const frases = [S.elqCapital(250000, 125000, usd), S.elqAtrasados({}, { moraCount: 12, moraUniforme: false, moraValorMes: 125000 }, usd),
    S.elqCondonados({ por: { q13: 125000, q14: 300000, q15: 300000, q16: 300000, q17: 125000 }, paysAntes: [13, 14, 15, 16, 17].map(n => q(n)) }, false, usd),
    S.elqInteresProx({ prox }, A), S.elqInteresProx({ prox: Object.assign({ cierre: true }, prox), cierreDias: 24 }, A),
    S.elqInteresProx({ prox, periodoIrregular: true, diasCobrados: 46, diasPeriodo: 46, periodoDesde: '2026-12-15', periodoHasta: '2027-01-30' }, A),
    S.elqInteresProx({ prox: null, tasaMensual: 12.5 }, A), S.elqCuotaHoy(Object.assign({}, prox, { venceHoy: false }), A),
    // Un credito abierto de USD 15.000 al 10%, con todo a la vez: congelados y una condonacion previa.
    S.elqDevengo({ dias: 114, congelados: 15, capital: 15000, interesDia: 50, abierto: 5700, neto: -2500, pendiente: 3200 }, M)];
  // Al lado va la cifra que le toca a cada una: la de lo condonado lleva el signo menos.
  const cifras = [125000, 1500000, -250000, 125000, 125000, 125000, 125000, 125000, 3200].map(v => (v < 0 ? '&minus; ' : '') + usd(Math.abs(v)));
  S.generateEstadoLiquidacion(L(ID), pays, '', { hasta: '2026-07-31' });
  const pdf = CAP.pdfs[CAP.pdfs.length - 1], i = pdf.html.indexOf('<div class="lq-desg">'), j = pdf.html.indexOf('<div class="lq-total">');
  pdf.html = pdf.html.slice(0, i) + '<div class="lq-desg">' + frases.map((f, i) => '<div class="lq-d"><div><div class="t">Interés</div><div class="s">' + (corto ? 'x' : f) + '</div></div><div class="v">' + cifras[i] + '</div></div>').join('') + '</div>' + pdf.html.slice(j);
} });
// Lo mismo en el Paz y salvo: sus frases mas largas, en la tabla de "Cómo se aplicó tu pago" (un credito de USD 15.000).
// La unica que ocupa dos renglones: interes diario con dias congelados Y condonacion a la vez.
for (const corto of [false, true]) CASOS.push({ doc: 'paz-y-salvo-un-renglon' + (corto ? '-corto' : ''), tema: 'light', paginasMin: 1, v4: true, gen: () => {
  const M = S.rbMoneda({ moneda: 'USD', trmAcordada: 1 }), usd = v => S.copToUsd(v, 1), A = '2026', prox = { desde: '2026-12-30', hasta: '2027-01-30', dias: 31, corridos: 24 };
  const irr = { prox, periodoIrregular: true, diasPeriodo: 46, periodoDesde: '2026-12-15', periodoHasta: '2027-01-30' }, c = (n, parte) => ({ n, parte: !!parte });
  const frases = [S.pzCapital(250000, 125000, usd), S.pzAtrasados({}, { moraCount: 12, moraUniforme: false, moraValorMes: 125000 }, usd), S.pzAtrasados({}, {}, usd, [c(13, 1), c(14), c(15), c(16)]),
    S.pzCuotaHoy(Object.assign({}, prox, { venceHoy: false }), A), S.pzCuotaHoy(Object.assign({}, prox, { venceHoy: true }), A), S.pzInteresProx({ prox }, 0, A), S.pzInteresProx(irr, 30, A), S.pzInteresProx(irr, 46, A), S.pzInteresProx(irr, 0, A),
    S.pzInteresProx({ prox: Object.assign({ cierre: true }, prox), cierreDias: 24 }, 0, A), S.pzInteresProx({ prox: null, tasaMensual: 12.5 }, 0, A),
    S.pzDevengo({ dias: 114, congelados: 0, capital: 15000, interesDia: 50, abierto: 5700, neto: -2500, pendiente: 3200 }, M, true)];
  const l = Object.assign({}, L(ID), { estado: 'Finalizado' });
  S.generateReciboAbono(l, pays, { monto: 1000000, fecha: '2026-07-31', liquidar: true, pre: { liq: S.computeLiquidacion(L(ID), pays, {}) } });
  const pdf = CAP.pdfs[CAP.pdfs.length - 1], i = pdf.html.indexOf('<tbody>', pdf.html.indexOf('Cómo se aplicó tu pago')) + 7, j = pdf.html.indexOf('</tbody>', i);
  pdf.html = pdf.html.slice(0, i) + frases.map(f => '<tr><td>Interés<span class="rc-sub">' + (corto ? 'x' : f) + '</span></td><td class="n"><span class="r-i">' + usd(15000) + '</span></td></tr>').join('') + pdf.html.slice(j);
} });
// 2026-12-23: los papeles que se vuelven a generar desde el Historial. La marca va en la linea de la fecha y el
// sello no suma alto, asi que cada uno ocupa las MISMAS hojas que su original —se toman los mas llenos de
// arriba—, en los dos temas. Y en el de dos hojas, el sello tiene que salir en las dos.
const HOJA_LLENA = ['unificacion-12-cuotas', 'condonacion-una-hoja', 'recibo-congelado-una-hoja', 'recibo-adelanto-una-hoja', 'recibo-pie-acompanado'];
for (const doc of HOJA_LLENA) {
  const c = CASOS.find(x => x.doc === doc);
  CASOS.push(Object.assign({}, c, { doc: doc + '-ANULADO', tema: c.tema === 'dark' ? 'light' : 'dark', anulado: true, gen: () => S.rbConDocumento({ marca: { anulado: '2026-09-30' } }, c.gen) }));
}
{ const c = CASOS.find(x => x.doc === 'recibo-adelanto-una-hoja');
  CASOS.push(Object.assign({}, c, { doc: c.doc + '-de-nuevo', gen: () => S.rbConDocumento({ marca: { regenerado: '2026-09-30' } }, c.gen) })); }
const LETRAS_V4 = ['Inter-Bold', 'Inter-Medium', 'Inter-Regular', 'Inter-SemiBold'];
const dir = path.join(WORK, `pdf-nativo-${process.pid}-${Date.now()}`);
fs.mkdirSync(dir, { recursive: true });
for (const c of CASOS) {
  tema(c.tema); CAP.pdfs.length = 0; c.gen();
  R.check(`${c.doc}: el generador emite exactamente 1 documento`, CAP.pdfs.length === 1, CAP.pdfs.length);
  if (CAP.pdfs.length) fs.writeFileSync(path.join(dir, c.doc + '.html'), CAP.pdfs[0].html);
}

// Sin ELECTRON_RUN_AS_NODE: el hijo arranca como app de Electron y puede crear ventanas.
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const hijo = spawnSync(process.execPath, [__filename, '--app', dir], { env, encoding: 'utf8', timeout: 120000 });
const m = /@@RESULTADO@@(.*)@@FIN@@/.exec(hijo.stdout || '');
if (!R.check('el proceso Electron devolvio un resultado', !!m,
             `exit ${hijo.status}${hijo.error ? ' · ' + hijo.error.message : ''}\n` +
             String(hijo.stderr || '').split('\n').filter(l => !/ERROR:|DevTools/.test(l)).slice(-15).join('\n'))) {
  process.exit(R.finalizar());
}
const res = JSON.parse(m[1]);

R.eq('se imprimieron todos los documentos', res.docs.map(d => d.doc).sort(), CASOS.map(c => c.doc).sort());
for (const d of res.docs) {
  const c = CASOS.find(x => x.doc === d.doc) || {};
  R.eq(`${d.doc}: es un PDF`, d.cabecera, '%PDF-');
  R.check(`${d.doc}: tiene al menos ${c.paginasMin} pagina(s)`, d.paginas >= c.paginasMin, d.paginas);
  if (c.paginasMax) R.check(`${d.doc}: cabe en ${c.paginasMax} hoja(s)`, d.paginas <= c.paginasMax, d.paginas);
  // Carta, como emitia 3.0.0: el cambio de ventana no puede cambiar el tamano del papel.
  R.eq(`${d.doc}: todas las paginas en tamano carta`, d.cajas, ['/MediaBox [0 0 612 792]']);
  R.check(`${d.doc}: no es un documento vacio (> 20 KB)`, d.bytes > 20000, d.bytes);
  // El margen de cada hoja, medido sobre el texto del PDF (ver la cabecera). 40 unidades son
  // ~1 cm: el marco deja 1,3 cm y la primera linea de texto cae un poco mas abajo. La hoja 2 de
  // un documento sin marco arrancaba a 0,2 pt del filo.
  const alt = d.alturas || [];
  R.check(`${d.doc}: cada hoja trae texto que medir`, alt.length === d.paginas && alt.every(Boolean), alt);
  const arriba = alt.map((a, i) => a ? Math.round(a.min - i * 1056) : null);
  const abajo  = alt.map((a, i) => a ? Math.round((i + 1) * 1056 - a.max) : null);
  R.check(`${d.doc}: cada hoja deja al menos 1 cm arriba`, arriba.every(v => v !== null && v >= 40), arriba);
  if (d.paginas > 1) {
    R.check(`${d.doc}: cada hoja que continua deja al menos 1 cm abajo`, abajo.slice(0, -1).every(v => v !== null && v >= 40), abajo);
    // post-4.1.6 (pruebas del PO): la ultima hoja no puede traer solo el pie del documento (dos lineas).
    const ult = alt[alt.length - 1];
    R.check(`${d.doc}: la última hoja trae más que el pie`, !!ult && ult.n > (c.ultimaMin || 4), ult && ult.n);
  }
  R.check(`${d.doc}: ` + (c.anulado ? 'el sello «ANULADO» sale en cada hoja' : 'sin sello'), alt.every(a => a && a.sello === !!c.anulado), alt.map(a => a && a.sello));
  R.eq(`${d.doc}: no deja la ventana oculta viva`, d.ventanasVivas, 0);
  const letras = d.letras || [];
  if (c.v4) {
    R.check(`${d.doc}: v4 — solo la Inter incrustada, en sus pesos fijos` + (c.letrasExtra ? ` (y ${c.letrasExtra.join(', ')}: sus glifos fuera de Inter)` : ''),
            letras.some(l => LETRAS_V4.indexOf(l) !== -1) &&
            letras.every(l => LETRAS_V4.indexOf(l) !== -1 || (c.letrasExtra || []).indexOf(l) !== -1), letras);
    R.check(`${d.doc}: v4 — sin fuentes Type 3 (la Inter variable)`, d.type3 === false, d.type3);
  } else {
    R.check(`${d.doc}: aun sin rediseñar — la letra de la app no se cuela`, letras.every(l => !/^Inter/.test(l)), letras);
  }
}
// La inyeccion de la letra, en si: va tras <head>, trae los 4 pesos en los 2 subconjuntos y deja
// el resto del documento intacto.
{
  const { conLetra } = require(path.join(DESKTOP, 'pdf.js'));
  const doc = '<!DOCTYPE html><html><head><title>x</title></head><body>hola</body></html>';
  const con = conLetra(doc);
  const caras = (con.match(/@font-face\{font-family:'Inter';font-style:normal;font-weight:(\d+);src:url\(data:font\/woff2;base64,/g) || []).length;
  R.eq('conLetra: 8 @font-face (4 pesos x 2 subconjuntos), incrustadas en base64', caras, 8);
  R.check('conLetra: la letra va justo despues de <head> y el resto queda igual',
          con.indexOf('<head><style>@font-face') !== -1 && con.replace(/<style>@font-face[\s\S]*?<\/style>/, '') === doc);
}
{ const alt = n => { const d = res.docs.find(x => x.doc === n); return d && d.alturas.map(a => a && a.max); }, largo = alt('liquidacion-un-renglon'), corto = alt('liquidacion-un-renglon-corto');
  R.check('estado de liquidación: las frases más largas del desglose caben en un renglón (todo queda a la misma altura que con una letra)',
    !!largo && JSON.stringify(largo) === JSON.stringify(corto), { largo, corto });
  const pzL = alt('paz-y-salvo-un-renglon'), pzC = alt('paz-y-salvo-un-renglon-corto');
  R.check('Paz y salvo: sus frases más largas caben en un renglón', !!pzL && JSON.stringify(pzL) === JSON.stringify(pzC), { pzL, pzC }); }
R.check('un documento que no se puede cargar rechaza la promesa', res.error && res.error.rechazo === true, res.error);
R.eq('un documento que no se puede cargar tampoco deja la ventana oculta viva', res.error && res.error.ventanasVivas, 0);

try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
process.exit(R.finalizar());
