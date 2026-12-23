// tests/documentos.js — VOLVER A GENERAR UN PDF DESDE EL HISTORIAL (2026-12-23), con la App REAL contra el server REAL.
//
// Cada accion que emite un papel guarda los DATOS con los que se emitio; el Historial los vuelve a pasar por el
// generador. Lo que esta suite fija: que el papel que sale despues dice LO MISMO que el original (byte a byte, sin
// contar la marca), sea cuando sea y haya pasado lo que haya pasado con el prestamo.
//
// Se monta `App` entera con un mini React que SI tiene estado, efectos y `useCallback` con dependencias (los
// cierres viejos de `App` son reales y ya mordieron: Bug #40), se abre cada ventana por la accion que la abre y se
// llama lo que ella llama al confirmar. Nada de armar los datos a mano: eso probaria la prueba.
//
//   A. Las siete acciones: que guardan, cuantos movimientos cubre cada papel, y que sin la casilla no se imprime
//      pero los datos quedan. Lo que no emite papel («En Mora», un cobro a medias) no guarda nada.
//   B. Cinco meses despues, con el reloj en otro año, volver a generar da el MISMO papel con su marca.
//   C. «Generado antes» solo si el PDF se guardo de verdad: cancelar no cuenta, y un error se avisa.
//   D. Deshacer anula el papel (el sello, el monto tachado, el pie, el nombre), en claro y en oscuro.
//   E. El cliente renombrado, el prestamo eliminado y los datos de pago vigentes.
//   F. Si guardar los datos falla, el cobro y su papel siguen, y se avisa.
//   G. Una App recien abierta trae los documentos de antes.
//
//   ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron tests/documentos.js

// ── RELOJ: calendario CONGELADO en la fecha del fixture; B lo mueve. `Date.now()` sigue real (ids unicos). ──
const RelojReal = Date;
let INSTANTE = new RelojReal(2026, 6, 31, 12, 0, 0);
global.Date = class extends RelojReal {
  constructor(...a) { if (a.length === 0) super(INSTANTE.getTime()); else super(...a); }
  static now() { return RelojReal.now(); }
};
const ponerDia = (a, m, d) => { INSTANTE = new RelojReal(a, m - 1, d, 12, 0, 0); };

const path = require('path');
const { Reporter }          = require('./lib/report');
const { copiaDeProduccion } = require('./lib/db');
const { cargarFrontend }    = require('./lib/load-frontend');
const createApp             = require('../backend/server');
const R = new Reporter('documentos');
const HOY = '2026-07-31';

// ── La app: un React minimo con memoria ─────────────────────────────────────────
function montarApp(X) {
  const celdas = []; let i = 0, efectos = [], arbol = null;
  const igual = (a, b) => a && b && a.length === b.length && a.every((x, k) => Object.is(x, b[k]));
  const memo = (hacer, deps) => { const k = i++; if (!celdas[k] || !igual(celdas[k].deps, deps)) celdas[k] = { v: hacer(), deps }; return celdas[k].v; };
  X.useState = init => { const k = i++; if (!celdas[k]) celdas[k] = { v: typeof init === 'function' ? init() : init };
    return [celdas[k].v, v => { celdas[k].v = typeof v === 'function' ? v(celdas[k].v) : v; }]; };
  X.useMemo = memo;
  X.useCallback = (fn, deps) => memo(() => fn, deps);
  X.useRef = X.React.useRef = init => { const k = i++; if (!celdas[k]) celdas[k] = { v: { current: init } }; return celdas[k].v; };
  X.useEffect = (fn, deps) => { const k = i++; if (!celdas[k] || !igual(celdas[k].deps, deps)) { celdas[k] = { deps }; efectos.push(fn); } };
  const pintar = () => { i = 0; efectos = []; arbol = X.App({}); efectos.forEach(f => f()); return arbol; };
  const buscar = (n, tipo) => { if (!n || typeof n !== 'object') return null; if (n.type === tipo) return n;
    for (const c of n.children || []) { const r = buscar(c, tipo); if (r) return r; } return null; };
  return { pintar, el: tipo => buscar(pintar(), tipo), toast: () => { const f = n => !n || typeof n !== 'object' ? null
    : /^toast/.test((n.props || {}).className || '') ? n.children.join('') : (n.children || []).map(f).filter(Boolean)[0]; return f(pintar()) || ''; } };
}
const esperar = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const S = await new Promise((ok, mal) => { const srv = createApp(copiaDeProduccion('documentos')).listen(0, '127.0.0.1', () => ok({ srv, base: 'http://127.0.0.1:' + srv.address().port })); srv.on('error', mal); });
  const pedir = async (m, u, b) => { const r = await fetch(S.base + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (_) {} return { status: r.status, json: j, text: t }; };
  const peticiones = []; let cortar = null;   // cortar(metodo, url): simula que esa peticion no llega
  const fe = cargarFrontend({ silenciarConsola: true, fetch: (u, o) => {
    const m = (o && o.method) || 'GET'; peticiones.push(m + ' ' + u);
    return cortar && cortar(m, u) ? Promise.reject(new Error('sin conexión')) : fetch(S.base + u, o); } });
  const X = fe.sandbox, pdfs = fe.captura.pdfs;
  X.Date = Date;
  let alGuardar = () => Promise.resolve({ ok: true });
  X.window.electronAPI.printPDF = (html, fname) => { pdfs.push({ html, fname }); return alGuardar(); };
  await pedir('PUT', '/api/config', { datos_pago: 'Banco Viejo 111' });
  const app = montarApp(X);
  app.pintar();
  for (let k = 0; k < 100 && !app.el(X.DashView); k++) await esperar(20);

  const docs = async () => (await pedir('GET', '/api/documentos')).json;
  // Quieto: sin peticiones nuevas y con lo pendiente resuelto (guardar el documento no se espera a proposito).
  const quieto = async () => { let n = -1; while (n !== peticiones.length) { n = peticiones.length; await esperar(60); } };
  const estado = async id => { const l = (await pedir('GET', '/api/loans')).json, p = (await pedir('GET', '/api/payments')).json; return { loan: l.find(x => x.id === id), pays: p.filter(x => x.prestamoId === id), todas: p }; };
  // Hace una accion y dice que papel salio y que documento quedo guardado.
  async function accion(fn) {
    const n = pdfs.length, antes = (await docs()).length;
    const r = await fn(); await quieto();
    const ds = await docs();
    return { r, pdfs: pdfs.slice(n), nuevos: ds.length - antes, doc: ds.length > antes ? ds[0] : null };
  }
  // El menu lateral vive dentro de App: se busca su entrada por el rotulo. Cambiar de pestaña no recarga prestamos.
  const ir = async rotulo => { const f = n => !n || typeof n !== 'object' ? null : (n.props && n.props.onClick && /^nav-/.test(n.props.className || '') && JSON.stringify(n.children).indexOf('"' + rotulo + '"') !== -1 && n)
    || (n.children || []).map(f).filter(Boolean)[0]; f(app.pintar()).props.onClick(); await quieto(); };
  const acciones = () => app.el(X.CobrosView).props.acciones;

  R.seccion('A — cada accion guarda los datos de su papel, se imprima o no');
  R.check('A0 la App real monta con los datos del server (sin pantalla de carga)', !!app.el(X.DashView));
  await ir('Cobros');
  R.check('A0 anti-vacio: la App responde a la navegacion y ofrece sus acciones', !!app.el(X.CobrosView) && typeof acciones().onCobro === 'function');

  const COP = '1773656997026zqmp', USD = '1773657323435hkkb', MORA = '1773655076017', PU = '1783874778375ziu4', MORA1 = '1773656070840',
    CI = '1776205975507jkph', DIARIO = 'fixture-diario-01', NICO = '17795544041379obc';
  const casos = {};   // clave -> { doc, html (el original), fname }
  // El boton «Pagó»: abre la ventana real y llama lo que ella llama, con el recibo que ELLA arma.
  async function pagar(id, o) {
    const e = await estado(id), cuota = e.pays.filter(p => !X.esAbono(p) && p.estadoPago !== 'Pagado').sort((a, b) => a.cuotaN - b.cuotaN)[0];
    app.el(X.CobrosView).props.onPay(cuota);
    const m = app.el(X.PayModal).props, usd = e.loan.moneda === 'USD' ? Math.round(cuota.cuotaTotal / e.loan.trmAcordada * 100) / 100 : 0;
    const monto = o.monto || cuota.cuotaTotal;
    const recibo = { emitir: !!o.casilla, antes: m.pay, pre: X.previoCobro(m.loan, m.allPays.filter(p => p.prestamoId === m.loan.id)), caja: monto, usd };
    return accion(() => o.monto ? m.onPartial(cuota.id, monto, HOY, o.obs || '', usd, recibo) : m.onMark(cuota.id, o.estado || 'Pagado', HOY, o.obs || '', monto, usd, recibo));
  }
  const guardar = (k, a) => { casos[k] = { doc: a.doc, html: a.pdfs[0] && a.pdfs[0].html, fname: a.pdfs[0] && a.pdfs[0].fname }; };
  const unPapel = (n, a, tipo, titulo, movs) => R.check(n, a.pdfs.length === 1 && a.nuevos === 1 && a.doc.tipo === tipo && a.doc.titulo === titulo && a.doc.fecha === HOY
    && a.doc.undo.length === movs && !!a.doc.generado && !a.doc.anulado, JSON.stringify({ pdfs: a.pdfs.map(p => p.fname), doc: a.doc }));

  let a = await pagar(COP, { casilla: true, obs: 'Pagó en efectivo' });
  unPapel('A1 «Pagó» con la casilla: imprime el recibo y guarda sus datos', a, 'reciboPago', 'Recibo de pago', 1); guardar('pago', a);
  a = await pagar(CI, { monto: 100000 });
  R.check('A2 «Pagó» SIN la casilla: no imprime nada, pero sus datos quedan (nunca generado)', a.pdfs.length === 0 && a.nuevos === 1 && a.doc.generado === null && a.doc.tipo === 'reciboPago', JSON.stringify(a.doc));
  casos.sinCasilla = { doc: a.doc };
  a = await pagar(USD, { casilla: true });
  unPapel('A3 un pago en dolares', a, 'reciboPago', 'Recibo de pago', 1); guardar('usd', a);
  a = await pagar(NICO, { estado: 'En Mora', casilla: true });
  R.check('A4 marcar «En Mora» no es un pago: ni papel ni documento', a.pdfs.length === 0 && a.nuevos === 0, a.pdfs.map(p => p.fname));

  async function cobrar(id, monto, casilla) {
    const e = await estado(id); acciones().onCobro(e.loan);
    const m = app.el(X.CobroModal).props, entrada = { obligacionCOP: monto, obligacionUSD: 0, cajaCOP: monto }, plan = X.planCascada(m.loan, m.pays, entrada, {});
    return Object.assign(await accion(() => m.onConfirm(id, plan, HOY, '', casilla, { modo: 'mantener', valor: null, entrada, opts: {} })), { plan });
  }
  a = await cobrar(MORA, 750000, true);
  R.check('A5 anti-vacio: el cobro se reparte en varios movimientos', a.plan.pasos.length >= 3, a.plan.pasos.length);
  unPapel('A5 «Cobrar» en varios movimientos: UN recibo enlazado a todos', a, 'reciboPago', 'Recibo de pago', a.plan.pasos.length); guardar('cascada', a);
  cortar = (m, u) => m === 'POST' && /\/partial$/.test(u) && ++cortar.n > 1; cortar.n = 0;
  a = await cobrar(MORA, 500000, true); cortar = null;
  R.check('A6 un cobro que se corta a la mitad no emite papel ni guarda documento', a.r && a.r.ok === false && a.r.hechos.length === 1 && a.pdfs.length === 0 && a.nuevos === 0, JSON.stringify(a.r));
  app.el(X.CobroModal).props.onClose();

  // La condonacion, sobre lo que quedo vencido.
  { const e = await estado(MORA), venc = e.pays.filter(p => p.estadoPago === 'En Mora'); acciones().onCondonar(e.loan);
    a = await accion(() => app.el(X.CondonarModal).props.onConfirm(MORA, venc.map(p => p.id), 'Acuerdo de pago', 100000, true)); }
  unPapel('A7 «Condonar intereses»: su constancia', a, 'condonacion', 'Constancia de condonación', 1); guardar('condonacion', a);

  // Liquidar deuda, con condonacion en el mismo paso.
  { const e = await estado(MORA1), venc = e.pays.filter(p => p.estadoPago === 'En Mora'); acciones().onLiquidar(e.loan);
    const L0 = X.computeLiquidacion(e.loan, e.pays, {}), pl = X.planCondonacion(venc, 10000), paysD = X.aplicarCondonacion(e.pays, pl), L = X.computeLiquidacion(e.loan, paysD, {});
    a = await accion(() => app.el(X.LiquidarModal).props.onConfirm(MORA1, L.capitalPendiente, 0, { esperado: L.total, interesDe: '', condonar: { monto: 10000, cuotas: venc.map(p => p.id) },
      condonacion: { condonado: 10000, sub: 'parte del interés de la cuota vencida', L0, paysAntes: e.pays, paysD, loanD: e.loan, cobradas: X.moraCobradaTrasCondonar(paysD) } })); }
  unPapel('A8 «Liquidar deuda»: su Paz y salvo', a, 'pazYSalvo', 'Paz y salvo', 1); guardar('paz', a);

  { ponerDia(2026, 8, 20); app.pintar(); const e = await estado(DIARIO), dv = X.estadoDiario(e.loan, e.pays, '2026-08-20'); acciones().onCorte(e.loan);
    a = await accion(() => app.el(X.CorteModal).props.onSave(DIARIO, { fecha: '2026-08-20', interesPagado: Math.round(dv.interesPendiente), abonoCapital: 100000, observaciones: '' })); ponerDia(2026, 7, 31);
    R.check('A9 el corte de un credito abierto: su recibo, con la fecha de ese dia', a.pdfs.length === 1 && a.nuevos === 1 && a.doc.tipo === 'reciboCorte' && a.doc.fecha === '2026-08-20', JSON.stringify(a.doc)); guardar('corte', a); }

  { const l = (await pedir('GET', '/api/loans')).json.filter(x => x.nombre === 'Bruno Salgado' && x.estado === 'Activo'), p = (await estado(COP)).todas;
    const plan = X.planUnificacion(l, p, HOY, { fecha: HOY, corridos: {}, ganancias: {}, destino: 'repartir', nuevo: {} }), N = plan.nuevo;
    acciones().onUnificar({ nombre: 'Bruno Salgado' }, l);
    a = await accion(() => app.el(X.UnificarModal).props.onConfirmar({ loanIds: l.map(x => x.id), fecha: HOY, corridos: {}, ganancias: {}, destino: plan.destino, cuotasReparto: 6,
      nuevo: { modalidad: N.modalidad, frecuencia: N.frecuencia, tasaMensual: N.tasaMensual, plazo: N.plazo, primerPago: N.primerPago, primerPeriodo: N.modoPP || 'proporcional' }, esperado: { capital: plan.capital, interes: plan.interes } }, plan, true)); }
  unPapel('A10 «Unificar»: su constancia', a, 'unificacion', 'Constancia de unificación', 1); guardar('unificacion', a);

  // Lo guardado es SOLO de ese prestamo.
  { const ajenas = [];
    for (const k of Object.keys(casos)) { const d = (await pedir('GET', '/api/documentos/' + casos[k].doc.id)).json; casos[k].datos = d.datos;
      if (d.datos.pays && (!d.datos.pays.length || d.datos.pays.some(p => p.prestamoId !== d.datos.loan.id))) ajenas.push(k); }
    R.check('A11 los datos guardados traen las cuotas de ESE prestamo y de ningun otro cliente', ajenas.length === 0, ajenas); }

  // El boton del Historial: la vista REAL, y lo que App le conecta.
  async function volver(id, o) {
    o = o || {}; if (!app.el(X.HistorialView)) await ir('Historial');
    const v = app.el(X.HistorialView).props, d = v.documentos.find(x => x.id === id), n = pdfs.length;
    if (!d) throw new Error('el Historial no recibio el documento ' + id);
    v.onDocumento(d); if (o.doble) v.onDocumento(d); await quieto();
    return { pdfs: pdfs.slice(n), html: pdfs[n] && pdfs[n].html, fname: pdfs[n] && pdfs[n].fname, doc: (await docs()).find(x => x.id === id), enPantalla: app.el(X.HistorialView).props.documentos.find(x => x.id === id) };
  }
  const sinMarca = h => String(h).replace(/ · Generado de nuevo el [^<]*(?=<\/div>)/, '');

  R.seccion('B — meses despues, el mismo papel');
  // Lo que se habria impreso el 31 de julio con la casilla marcada.
  { const c = casos.sinCasilla.datos, n = pdfs.length; X.generateReciboCobro(c.loan, c.pays, c.cobro); casos.sinCasilla.html = pdfs[n].html; casos.sinCasilla.fname = pdfs[n].fname; }
  ponerDia(2027, 1, 5);
  for (const k of ['pago', 'usd', 'cascada', 'condonacion', 'paz', 'corte', 'unificacion']) {
    const v = await volver(casos[k].doc.id);
    R.check('B1 ' + k + ': identico al original salvo la marca «Generado de nuevo el 5 de enero de 2027», y con su mismo nombre de archivo',
      v.pdfs.length === 1 && / · Generado de nuevo el 5 de enero de 2027<\/div>/.test(v.html) && sinMarca(v.html) === casos[k].html && v.fname === casos[k].fname,
      v.html ? { fname: [v.fname, casos[k].fname], dif: primeraDiferencia(sinMarca(v.html), casos[k].html) } : 'no salio ningun papel');
  }
  function primeraDiferencia(x, y) { let j = 0; while (j < x.length && x[j] === y[j]) j++; return x.length === y.length && j === x.length ? 'ninguna' : { nuevo: x.slice(j - 60, j + 90), original: String(y).slice(j - 60, j + 90) }; }
  R.check('B2 anti-vacio: algun original dice una fecha que depende del dia en que se emitio («vale hasta» o «vale solo por hoy»)',
    ['pago', 'usd', 'cascada'].some(k => /vale (hasta|solo)/.test(casos[k].html)));

  R.seccion('C — «generado antes» solo si el PDF se guardo de verdad');
  const sc = casos.sinCasilla;
  alGuardar = () => Promise.resolve({ ok: false });
  let v = await volver(sc.doc.id);
  R.check('C1 el recibo que nunca se imprimio sale SIN marca, identico al de aquel dia', v.html === sc.html && v.fname === sc.fname, v.html && primeraDiferencia(v.html, sc.html));
  R.check('C1 cancelar la ventana de guardar no cuenta como generado', v.doc.generado === null && v.enPantalla.generado === null, JSON.stringify(v.doc));
  alGuardar = () => Promise.reject(new Error('EBUSY'));
  v = await volver(sc.doc.id);
  R.check('C2 si el archivo no se pudo escribir, se avisa y tampoco cuenta', /No se pudo guardar el PDF/.test(app.toast()) && v.doc.generado === null, app.toast());
  alGuardar = () => Promise.resolve({ ok: true });
  v = await volver(sc.doc.id, { doble: true });
  R.check('C3 un doble clic genera UN solo papel, todavia sin marca', v.pdfs.length === 1 && v.html === sc.html, v.pdfs.length);
  R.check('C3 y ya cuenta como generado (tambien en la pantalla, sin recargar)', !!v.doc.generado && !!v.enPantalla.generado, JSON.stringify(v.enPantalla));
  v = await volver(sc.doc.id);
  R.check('C4 desde entonces lleva la marca', / · Generado de nuevo el /.test(v.html) && sinMarca(v.html) === sc.html);

  R.seccion('D — deshacer anula el papel');
  const deshacer = u => pedir('POST', '/api/undo/' + u);
  // El ultimo movimiento del cobro repartido: encima tiene el cobro a medias de A6 y la condonacion.
  { const jr = (await pedir('GET', '/api/undo')).json.filter(e => e.scope_id === MORA && e.estado === 'disponible'), hasta = jr.findIndex(e => e.id === casos.cascada.doc.undo.slice(-1)[0]);
    for (const e of jr.slice(0, hasta + 1)) { const r = await deshacer(e.id); if (r.status !== 200) throw new Error('no se pudo deshacer: ' + r.text); } }
  await ir('Historial');   // entrar al Historial trae los documentos como quedaron
  const anulado = (nombre, h, orig, f) => {
    R.check('D ' + nombre + ': dice ANULADO en la hoja, en el encabezado con su fecha, en el pie y en el nombre del archivo',
      /<div class="r-anu">ANULADO<\/div>/.test(h) && /<span class="r-anu-f">Anulado el 5 de enero de 2027<\/span>/.test(h) && !/Generado de nuevo/.test(h)
      && /<b>Documento anulado\.<\/b>La operación se deshizo el 5 de enero de 2027: este documento ya no tiene validez\./.test(h) && / - ANULADO$/.test(f), f);
    R.check('D ' + nombre + ': el monto va tachado, el sello detras del texto y el visto cambia a una X',
      /\.r-monto\{text-decoration:line-through/.test(h) && /\.r-anu\{position:fixed[^}]*z-index:-1\}/.test(h) && /<div class="r-sello"><svg[^>]*><path d="M18 6L6 18M6 6l12 12"\/>/.test(h) && /class="r-monto/.test(h));
    // Sin el pie: el original certifica ahi el monto y el anulado dice que ya no vale.
    const cifras = x => (String(x).replace(/<style>[\s\S]*?<\/style>/, '').replace(/<div class="r-pie">[\s\S]*$/, '').match(/\$[\s ]?[\d.,]*\d/g) || []).join('|');
    R.check('D ' + nombre + ': conserva las cifras del original', cifras(h) === cifras(orig) && cifras(h).length > 0);
  };
  v = await volver(casos.cascada.doc.id);
  R.check('D1 anti-vacio: solo se deshizo uno de los movimientos del cobro y el recibo entero quedo anulado', !!v.doc.anulado && casos.cascada.doc.undo.length >= 3);
  anulado('recibo de un cobro repartido', v.html, casos.cascada.html, v.fname);
  const tono = h => (h.match(/\.r-anu\{[^}]*color:(#[0-9a-f]+)/i) || [])[1], oscuro = v.html;
  v = await volver(casos.condonacion.doc.id); anulado('constancia de condonacion', v.html, casos.condonacion.html, v.fname);
  X.document.documentElement.setAttribute('data-theme', 'light');
  v = await volver(casos.cascada.doc.id);
  R.check('D2 el tema es el de hoy, no el de aquel dia: el original salio oscuro y ahora sale claro, con el tono del sello en cada uno',
    /--r-bg:#000000/.test(casos.cascada.html) && /--r-bg:#000000/.test(oscuro) && /--r-bg:#ffffff/.test(v.html) && !!tono(v.html) && !!tono(oscuro) && tono(v.html) !== tono(oscuro), [tono(oscuro), tono(v.html)]);
  X.document.documentElement.setAttribute('data-theme', 'dark');
  // El boton que ve el usuario, en la vista real montada con lo que App le pasa.
  { const filas = [], pintado = n => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) return n.forEach(pintado); if (typeof n.type === 'function') return pintado(n.type(Object.assign({}, n.props, { children: n.children })));
      if (n.props && n.props.className === 'hsv-doc' || n.props && /^hsv-doc /.test(n.props.className || '')) filas.push(n); (n.children || []).forEach(pintado); };
    const us = X.useState, um = X.useMemo; const vista = app.el(X.HistorialView); X.useState = q => [typeof q === 'function' ? q() : q, () => {}]; X.useMemo = f => f();
    try { pintado(vista); } finally { X.useState = us; X.useMemo = um; }
    const movs = (await docs()).reduce((n, d) => n + d.undo.length, 0);
    R.check('D3 en el Historial hay un boton por cada movimiento con documento, y en rojo los anulados', filas.length === movs
      && filas.filter(f => /anulado/.test(f.props.className)).length === casos.cascada.doc.undo.length + 1, [filas.length, movs]); }

  R.seccion('E — lo que cambio despues');
  const viejo = casos.usd.datos.loan.nombre;
  { const l = (await estado(USD)).loan; const r = await pedir('PUT', '/api/loans/' + USD, Object.assign({}, l, { nombre: 'Gabriela Nueva' })); R.check('E1 anti-vacio: el cliente se renombro', r.status === 200, r.text.slice(0, 200)); }
  // Cualquier accion recarga los prestamos de la App, como en el uso real.
  const recargar = async () => { await ir('Cobros'); await pagar(NICO, { monto: 1000 }); };
  await recargar();
  v = await volver(casos.usd.doc.id);
  R.check('E2 tras renombrar al cliente, el papel y su archivo salen con el nombre actual', v.fname.indexOf('Gabriela Nueva') !== -1 && v.html.indexOf('Gabriela Nueva') !== -1
    && v.fname.indexOf(viejo) === -1 && v.html.indexOf(viejo) === -1, v.fname);
  await pedir('DELETE', '/api/loans/' + MORA1); await recargar();
  v = await volver(casos.paz.doc.id);
  R.check('E3 eliminado el prestamo, su Paz y salvo se sigue generando, con el nombre guardado', sinMarca(v.html) === casos.paz.html && v.fname === casos.paz.fname, v.fname);
  R.check('E4 anti-vacio: la constancia original decia los datos de pago de entonces', casos.unificacion.html.indexOf('Banco Viejo 111') !== -1);
  await pedir('PUT', '/api/config', { datos_pago: 'Banco Nuevo 222' }); await recargar();
  v = await volver(casos.unificacion.doc.id);
  R.check('E4 «Cómo pagar» de la constancia de unificacion sale con los datos de pago vigentes', v.html.indexOf('Banco Nuevo 222') !== -1 && v.html.indexOf('Banco Viejo 111') === -1);
  R.check('E4 y los datos de pago no se guardan con el documento', JSON.stringify(casos.unificacion.datos).indexOf('Banco') === -1);

  R.seccion('F — si no se pueden guardar los datos, el cobro sigue');
  await ir('Cobros');
  cortar = (m, u) => m === 'POST' && u === '/api/documentos';
  a = await pagar(PU, { casilla: true }); cortar = null;
  const puD = await estado(PU);
  R.check('F1 el pago queda registrado y su papel sale igual', puD.pays[0].estadoPago === 'Pagado' && a.pdfs.length === 1 && a.nuevos === 0, a.pdfs.map(p => p.fname));
  R.check('F2 y se avisa que su documento no quedo en el Historial', /no se pudo guardar su documento para el Historial/.test(app.toast()), app.toast());

  R.seccion('G — al abrir la app otro dia');
  { const n = (await docs()).length, otra = montarApp(X);   // una App nueva, sin nada en memoria
    otra.pintar(); for (let k = 0; k < 100 && !otra.el(X.DashView); k++) await esperar(20);
    otra.el(X.DashView).props.onNav('historial'); await quieto();
    const h = otra.el(X.HistorialView);
    R.check('G1 el Historial trae los documentos de los dias anteriores', n > 8 && !!h && h.props.documentos.length === n, [n, h && h.props.documentos.length]); }

  S.srv.close();
  process.exit(R.finalizar());
})().catch(e => { console.error('\nERROR FATAL — la suite no pudo completarse:'); console.error(e && e.stack || e); process.exit(2); });
