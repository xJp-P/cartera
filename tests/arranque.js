// tests/arranque.js — el ARRANQUE y las NOVEDADES (rediseño v4, diseño de Control TC v7).
//
// Fija las dos ultimas piezas del rediseño:
//   A. LA VENTANA DE ARRANQUE (desktop/splash.js): el HTML en los dos temas (cuatro vistas, la marca, la
//      barra fina, la version escapada, Inter solo si viene), los botones con su canal IPC, y el codigo que
//      main.js le ejecuta (mensaje, porcentaje, cuenta atras, vistas, textos) CORRIDO sobre ese HTML: cada id
//      que toca existe y el resultado es el esperado.
//   B. EL ORQUESTADOR (desktop/main.js, estatico: requiere Electron): usa splash.js, ya no muestra el cuadro
//      nativo "Error de arranque" (la vista "La app no pudo iniciar" lo reemplaza, con copiar el detalle), el
//      error del puerto se recoge, el tema del arranque se guarda (apariencia.json) y el preload lo expone, la
//      base de datos sigue sin tocarse antes de decidir la actualizacion, y el paso a la app es un fundido.
//   C. LA CARGA DENTRO DE LA APP (V4Arranque): la misma marca y barra, con 280 ms de retardo; index.html ya no
//      trae el circulo verde; el marco de la app entra con un fundido.
//   D. LA VENTANA «NOVEDADES» (NovedadesModal) Y LA PILDORA DE LA VERSION: que versiones muestra y en que orden,
//      que SOLO la × la cierra, el foco y el teclado, que App la abre sola una vez por version MEDIO SEGUNDO
//      despues de cargar, y que la pildora va en el encabezado, junto al boton del tema.
//   E. LOS TEXTOS (datos/changelogs.js): la version que corre tiene los suyos, el orden, los limites de cada
//      texto, y que el CHANGELOG.md es exactamente el que sale de ellos.
//
// Se ejecuta:
//   ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron tests/arranque.js

const fs   = require('fs');
const path = require('path');
const vm   = require('vm');
const { Reporter } = require('./lib/report');
const { REPO }     = require('./lib/paths');

const R = new Reporter('arranque');
const leer = p => fs.readFileSync(path.join(REPO, p), 'utf8');

// ── Arnes de render (el de las demas suites) ─────────────────────────────────
const pintar = n => {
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
const nodos = (n, pred, out) => {
  out = out || [];
  if (Array.isArray(n)) { n.forEach(x => nodos(x, pred, out)); return out; }
  if (n && n.kids) { if (pred(n)) out.push(n); n.kids.forEach(x => nodos(x, pred, out)); }
  return out;
};
const clsDe = n => ((n && n.props && n.props.className) || '').split(/\s+/).filter(Boolean);
const conClase = (arbol, c) => nodos(arbol, n => clsDe(n).indexOf(c) !== -1);
const unir = n => textos(n).join('');

// Un DOM minimo armado con los ids del HTML del splash: alcanza para el codigo que main.js le ejecuta
// (getElementById, textContent, classList, style, focus) y anota cada id pedido que NO existe.
function domDe(html) {
  const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g)).map(m => m[1]);
  const faltan = [], els = {};
  ids.forEach(id => {
    const cl = new Set((new RegExp('<[^>]*class="([^"]*)"[^>]*id="' + id + '"|<[^>]*id="' + id + '"[^>]*class="([^"]*)"').exec(html) || []).slice(1).filter(Boolean).join(' ').split(/\s+/).filter(Boolean));
    els[id] = { id, textContent: '', style: {}, enfocado: false, classList: { add: c => cl.add(c), remove: c => cl.delete(c), contains: c => cl.has(c) }, focus() { this.enfocado = true; } };
  });
  const document = { getElementById: id => { if (!els[id]) { faltan.push(id); return null; } return els[id]; } };
  const ctx = vm.createContext({ document });
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  // `mostrar` es la funcion del propio HTML; el resto del script (require de electron e IPC) no aplica aqui.
  vm.runInContext(/function mostrar\([\s\S]*?\}\);\}/.exec(script)[0], ctx);
  return { els, faltan, correr: js => vm.runInContext(js, ctx) };
}

(async () => {
  // ── A — LA VENTANA DE ARRANQUE ────────────────────────────────────────────
  R.seccion('A — la ventana de arranque (desktop/splash.js)');
  const SP = require(path.join(REPO, 'desktop', 'splash.js'));
  R.check('A0 exporta el HTML, las paletas, el codigo que main.js ejecuta y los textos',
    ['buildSplashHtml', 'PALETAS', 'jsMensaje', 'jsCuenta', 'notaCuenta', 'jsVista', 'jsTextos', 'TEXTOS'].every(k => SP[k] !== undefined));
  const oscuro = SP.buildSplashHtml('dark', { version: '3.7.1' }), claro = SP.buildSplashHtml('light', { version: '3.7.1' });
  R.check('A1 cuatro vistas: carga, sin conexion, error de la descarga y error grave (solo la de carga visible)',
    ['vLoading', 'vOffline', 'vUpdateError', 'vFatal'].every(v => oscuro.indexOf('id="' + v + '"') !== -1) &&
    oscuro.indexOf('#vLoading{display:flex;}') !== -1 && oscuro.indexOf('#vOffline,#vUpdateError,#vFatal{display:none;}') !== -1);
  R.check('A1 la marca, el nombre, "Buscando actualizaciones", la barra fina y la version',
    /<div class="marca"[^>]*><svg/.test(oscuro) && oscuro.indexOf('<div class="nombre">Cartera</div>') !== -1 &&
    oscuro.indexOf('<div id="splashMsg">Buscando actualizaciones</div>') !== -1 && oscuro.indexOf('id="barIndet"') !== -1 &&
    oscuro.indexOf('<div class="version" id="splashVersion">Versión 3.7.1</div>') !== -1);
  R.check('A2 cada tema con su paleta: negro real / blanco perla, y nada del tema viejo (#0d1117, verde de GitHub)',
    oscuro.indexOf('background:#000000') !== -1 && claro.indexOf('background:#f6f6f3') !== -1 && claro.indexOf('background:#000000') === -1 &&
    SP.buildSplashHtml('cualquiera', {}).indexOf('background:#000000') !== -1 && ![oscuro, claro].some(h => /#0d1117|#3fb950|#238636|spinner/.test(h)));
  R.check('A2 la version se escapa, e Inter solo va si viene la fuente',
    SP.buildSplashHtml('dark', { version: '<b>"x"</b>' }).indexOf('Versión &lt;b&gt;&quot;x&quot;&lt;/b&gt;') !== -1 &&
    oscuro.indexOf('@font-face') === -1 && SP.buildSplashHtml('dark', { fuente: 'QUJD' }).indexOf("src:url(data:font/woff2;base64,QUJD) format('woff2')") !== -1);
  const canales = Array.from(oscuro.matchAll(/getElementById\('(btn\w+)'\)\.addEventListener\('click',function\(\)\{ipc\.send\('([\w-]+)','(\w+)'\);\}\)/g)).map(m => m.slice(1).join(':'));
  R.eq('A3 cada boton avisa a main.js por su canal: decidir (seguir / cerrar) y el error grave (copiar / cerrar)', canales,
    ['btnContinue:splash-decision:continue', 'btnQuit:splash-decision:quit', 'btnQuitUpdate:splash-decision:quit', 'btnContinueUpdate:splash-decision:continue',
     'btnFatalCopy:splash-fatal:copiar', 'btnFatalQuit:splash-fatal:cerrar']);
  R.check('A3 los textos de las vistas de problema', ['No se pudo comprobar si hay una versión nueva', 'No se pudo instalar la versión nueva',
    'Seguir con la actual', 'Cerrar y reintentar', 'La app no pudo iniciar', 'Copiar el detalle', 'Detalle técnico'].every(t => oscuro.indexOf(t) !== -1));
  R.check('A3 nada del prototipo (postMessage, parametros de prueba)', !/postMessage|prototipo|forzarMov/.test(oscuro + leer('desktop/splash.js').replace(/^\/\/.*$/gm, '')));
  // El codigo que main.js ejecuta, corrido sobre el HTML.
  const d = domDe(oscuro);
  d.correr(SP.jsMensaje('Descargando la versión 3.8.0', 64.4, ''));
  R.check('A4 con porcentaje: la barra con su ancho y su "64 %", sin la barra fina',
    d.els.splashMsg.textContent === 'Descargando la versión 3.8.0' && d.els.barWrap.classList.contains('show') && d.els.barIndet.style.display === 'none' &&
    d.els.splashBar.style.width === '64%' && d.els.splashPct.textContent === '64 %' && d.els.countdown.textContent === '');
  d.correr(SP.jsMensaje('Abriendo tus datos', undefined, 'Todo en orden'));
  R.check('A4 sin porcentaje: vuelve la barra fina y la nota de abajo', !d.els.barWrap.classList.contains('show') && d.els.barIndet.style.display === '' &&
    d.els.countdown.textContent === 'Todo en orden');
  d.correr(SP.jsMensaje("Comillas ' \" \\ y\nsalto", 150));
  R.check('A4 los textos viajan intactos (comillas, barras, saltos) y el porcentaje se acota a 100',
    d.els.splashMsg.textContent === "Comillas ' \" \\ y\nsalto" && d.els.splashPct.textContent === '100 %');
  d.correr(SP.jsCuenta(47));
  R.check('A5 la cuenta atras como frase ("Si no responde en 47 s...") y vacia al llegar a 0',
    d.els.countdown.textContent === 'Si no responde en 47 s, podrás seguir sin conexión.' && SP.notaCuenta(0) === '' && SP.notaCuenta(-3) === '');
  d.correr(SP.jsVista('vFatal', 'btnFatalQuit'));
  R.check('A6 una vista a la vez, con el foco en su boton', d.els.vFatal.style.display === 'flex' && d.els.vLoading.style.display === 'none' &&
    d.els.vOffline.style.display === 'none' && d.els.vUpdateError.style.display === 'none' && d.els.btnFatalQuit.enfocado);
  d.correr(SP.jsTextos({ fatalMsg: 'Otro programa está usando el puerto 3420.', fatalDetail: 'EADDRINUSE · 127.0.0.1:3420', btnFatalCopy: 'Copiado' }));
  R.check('A6 los textos sueltos por id', d.els.fatalMsg.textContent === 'Otro programa está usando el puerto 3420.' && d.els.fatalDetail.textContent === 'EADDRINUSE · 127.0.0.1:3420' &&
    d.els.btnFatalCopy.textContent === 'Copiado');
  R.check('A6 ningun id que main.js toca falta en el HTML', d.faltan.length === 0, d.faltan);
  R.check('A7 las frases de la ventana', SP.TEXTOS.descargando('3.8.0') === 'Descargando la versión 3.8.0' && SP.TEXTOS.instalando('3.8.0') === 'Instalando la versión 3.8.0' &&
    SP.TEXTOS.tituloErrorUpdate('3.8.0') === 'No se pudo instalar la versión 3.8.0' && SP.TEXTOS.tituloErrorUpdate(null) === 'No se pudo instalar la versión nueva' &&
    SP.TEXTOS.abriendo === 'Abriendo tus datos' && SP.TEXTOS.notaAbriendo === 'Todo en orden: la app aparece en un momento.');
  const ICONOS = leer('public/js/componentes/iconos.js');
  R.check('A7 la marca y el icono de descarga son los trazos de iconos.js', ['briefcase', 'download'].every(n => {
    const m = new RegExp("\\b" + n + ":\\s*'([^']+)'").exec(ICONOS); return !!m && leer('desktop/splash.js').indexOf(m[1]) !== -1; }));

  // ── B — EL ORQUESTADOR ────────────────────────────────────────────────────
  R.seccion('B — desktop/main.js: arranque protegido, sin cuadros nativos de error');
  const MAIN = leer('desktop/main.js');
  const codigo = MAIN.replace(/^\s*\/\/.*$/gm, '');
  R.check('B1 usa la ventana de desktop/splash.js', /require\('\.\/splash'\)/.test(MAIN) && /buildSplashHtml\(tema, \{ fuente, version: app\.getVersion\(\) \}\)/.test(MAIN) &&
    !/<!DOCTYPE html>/.test(MAIN) && !/#0d1117|spinner/.test(codigo));
  R.check('B2 ya no hay cuadro nativo de error: ni showErrorBox ni showMessageBox', !/showErrorBox|showMessageBox/.test(codigo));
  R.check('B2 la vista "La app no pudo iniciar" lo reemplaza: textos, foco en Cerrar y "Copiar el detalle" al portapapeles',
    /jsTextos\(\{ fatalMsg: f\.texto, fatalDetail: f\.detalle \}\)/.test(MAIN) && /jsVista\('vFatal', 'btnFatalQuit'\)/.test(MAIN) &&
    /clipboard\.writeText\(f\.detalle\)/.test(MAIN) && /ipcMain\.on\('splash-fatal', alElegir\)/.test(MAIN) && /await showFatalInSplash\(err\);\s*app\.quit\(\);/.test(MAIN));
  R.check('B2 el puerto ocupado se recoge (y se dice que Cartera puede estar abierta) en vez de reventar',
    /server\.on\('error', \(err\) => \{ err\.fase = 'puerto'; errorPuerto = err; \}\)/.test(MAIN) && /if \(errorPuerto\) throw errorPuerto;/.test(MAIN) &&
    MAIN.indexOf('Puede que Cartera ya esté abierta: ciérrala y vuelve a abrirla.') !== -1);
  const vistas = Array.from(MAIN.matchAll(/jsVista\('(\w+)'(?:, '(\w+)')?\)/g)).map(m => m.slice(1).filter(Boolean));
  R.check('B3 cada vista y cada boton que main.js pide existen en el splash', vistas.length >= 4 && vistas.every(v => v.every(id => oscuro.indexOf('id="' + id + '"') !== -1)), vistas);
  const textosIds = Array.from(MAIN.matchAll(/jsTextos\(\{([^}]*)\}\)/g)).map(m => Array.from(m[1].matchAll(/(\w+):/g)).map(x => x[1])).reduce((a, b) => a.concat(b), []);
  R.check('B3 y cada texto que cambia por id', textosIds.length >= 4 && textosIds.every(id => oscuro.indexOf('id="' + id + '"') !== -1), textosIds);
  R.check('B3 las decisiones esperan por los canales del splash', (MAIN.match(/ipcMain\.once\('splash-decision'/g) || []).length === 2);
  R.check('B4 el tema del arranque: apariencia.json, escrito por IPC desde la app', /ipcMain\.on\('tema-cambiado', \(_e, tema\) => guardarTemaArranque\(tema\)\)/.test(MAIN) &&
    /backgroundColor: PALETAS\[tema\]\.bg/.test(MAIN) && /backgroundColor: PALETAS\[leerTemaArranque\(\)\]\.bg/.test(MAIN) &&
    /guardarTema:\s*\(tema\) => ipcRenderer\.send\('tema-cambiado', tema\)/.test(leer('desktop/preload.js')));
  const APP = leer('public/js/app.js');
  R.check('B4 la app lo manda al abrir y al cambiar de tema', /window\.electronAPI\.guardarTema\(t\)/.test(APP) && /guardarTemaArranque\(next\);/.test(APP) &&
    /setAttribute\('data-theme',theme\);guardarTemaArranque\(theme\);/.test(APP));
  const listo = MAIN.indexOf('app.whenReady()');
  const ordenOk = listo !== -1 && MAIN.indexOf('checkForUpdatesAtBoot();', listo) !== -1 &&
    MAIN.indexOf('startBackend();', listo) > MAIN.indexOf('await checkForUpdatesAtBoot();', listo);
  R.check('B5 la base de datos se conecta DESPUES de decidir la actualizacion (arranque protegido, intacto)', ordenOk);
  R.check('B6 el paso a la app: el arranque se desvanece y la principal aparece con un fundido, maximizada',
    /await fundir\(splashWin, 1, 0, 180\)/.test(MAIN) && /win\.setOpacity\(0\); \} catch \(_\) \{\}\s*win\.maximize\(\);\s*win\.show\(\);\s*await fundir\(win, 0, 1, 200\);/.test(MAIN) &&
    /await abrirVentanaPrincipal\(mainWin\)/.test(MAIN) && (codigo.match(/\bwin\.show\(\)/g) || []).length === 1);
  R.check('B6 la ventana de arranque aparece ya dibujada y con su fundido', /w\.once\('ready-to-show', \(\) => \{[\s\S]{0,140}w\.show\(\);\s*fundir\(w, 0, 1, 220\);/.test(MAIN) && /show: false,\s*webPreferences: \{ nodeIntegration: true/.test(MAIN));
  R.check('B7 las frases del arranque salen de TEXTOS (sin "v3.x" sueltas)', !/'Descargando v'|'Instalando v'|'Iniciando'|vDownloadError/.test(MAIN) &&
    /updateSplashMessage\(TEXTOS\.abriendo, undefined, TEXTOS\.notaAbriendo\)/.test(MAIN));

  // ── C y D — DENTRO DE LA APP ──────────────────────────────────────────────
  const { cargarFrontend } = require('./lib/load-frontend');
  const FE = cargarFrontend({ silenciarConsola: true });
  const X = FE.sandbox;
  R.seccion('C — la carga dentro de la app y la entrada del marco');
  const a = pintar({ type: X.V4Arranque, props: {}, children: [] });
  R.check('C1 V4Arranque: la marca (maletin), "Cartera", "Abriendo tus datos" y la barra fina', clsDe(a).join(' ') === 'v4a' && a.props.role === 'status' &&
    conClase(a, 'v4a-marca').length === 1 && nodos(conClase(a, 'v4a-marca')[0], n => n.tag === 'svg').length === 1 &&
    unir(conClase(a, 'v4a-nombre')[0]) === 'Cartera' && unir(conClase(a, 'v4a-msg')[0]) === 'Abriendo tus datos' && conClase(a, 'v4a-barra').length === 1 &&
    nodos(a, n => !!(n.props && n.props.style)).length === 0);
  R.check('C1 App la muestra mientras carga (en vez del circulo verde y "Cargando...")', /if\(loading\) return h\(V4Arranque\);/.test(APP) && !/Cargando\.\.\./.test(APP));
  const INDEX = leer('public/index.html');
  R.check('C2 index.html ya no trae el circulo verde: el fondo de la pagina hasta que entra la app', /<div id="root"><\/div>/.test(INDEX) && !/spinner/.test(INDEX));
  const acss = leer('public/css/arranque.css').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ');
  R.check('C3 aparece con 280 ms de retardo (una carga rapida no parpadea) y la barra avanza sola',
    acss.indexOf('.v4a-c { display: flex; flex-direction: column; align-items: center; text-align: center; animation: v4a-aparece .35s ease .28s both; }') !== -1 &&
    /\.v4a-barra i \{[^}]*animation: v4a-barra 1\.5s cubic-bezier\(\.2, \.7, \.2, 1\) infinite;/.test(acss));
  R.check('C4 el marco entra con un fundido (la app, el menu y el encabezado)', acss.indexOf('.app-layout { animation: v4a-app .42s ease both; }') !== -1 &&
    acss.indexOf('.app-layout .main-header { animation: v4a-cab .5s var(--ease) .08s both; }') !== -1 && /className:'app-layout'/.test(APP) && /className:'main-header'/.test(APP));
  R.check('C5 "reducir movimiento" apaga la entrada y deja la barra quieta', /@media \(prefers-reduced-motion: reduce\) \{ \.v4a-c, \.v4a-barra i, \.app-layout,[^}]*\{ animation: none; \} \.v4a-barra i \{ left: 0; width: 40%; \} /.test(acss));
  R.check('C6 index.html carga arranque.css al final, despues de modales.css', /href="\/css\/modales\.css">\s*<link[^>]*href="\/css\/arranque\.css">\s*<\/head>/.test(INDEX));

  // ── D — LA VENTANA «NOVEDADES» ────────────────────────────────────────────
  R.seccion('D — la ventana «Novedades»: que muestra y como se cierra');
  const MUESTRA = { '1.9.0': [['Nueve', 'Parrafo nueve.']], '2.0.0': [['Dos', 'Uno.', 'Otro.'], ['Mas', 'Tercero.']], '1.10.0': [['Diez', 'Parrafo diez.']], '1.9.5': [['Medio', 'Parrafo medio.']], '2.1.0': [['Futura', 'A medio escribir.']] };
  R.check('D1 de la que corre hacia atras y por NUMERO: la 1.10 va despues de la 1.9', X.nvHistorial('2.0.0', MUESTRA).map(v => v.version).join(' ') === '2.0.0 1.10.0 1.9.5 1.9.0',
    X.nvHistorial('2.0.0', MUESTRA).map(v => v.version));
  R.check('D1 una version mas nueva que la que corre no se muestra', X.nvHistorial('1.10.0', MUESTRA).map(v => v.version).join(' ') === '1.10.0 1.9.5 1.9.0');
  R.check('D2 se abre sola si la version que corre no se ha visto (tambien en el primer arranque), y solo entonces',
    X.nvPorMostrar('2.0.0', '1.10.0', MUESTRA) === '2.0.0' && X.nvPorMostrar('2.0.0', null, MUESTRA) === '2.0.0' && X.nvPorMostrar('2.0.0', '2.0.0', MUESTRA) === null &&
    X.nvPorMostrar('', null, MUESTRA) === null && X.nvPorMostrar('3.0.0', null, MUESTRA) === null);

  // El componente real, con un DOM minimo: el foco, el teclado y el cierre.
  const cierres = [], efectos = [], refs = [], usaEf = X.useEffect, usaRef = X.useRef;
  X.useEffect = fn => efectos.push(fn);
  X.useRef = v => { const r = { current: v }; refs.push(r); return r; };
  let nv;
  try { nv = pintar({ type: X.NovedadesModal, props: { desde: '2.0.0', changelogs: MUESTRA, onClose: () => cierres.push(1) }, children: [] }); } finally { X.useEffect = usaEf; X.useRef = usaRef; }
  const equis = conClase(nv, 'nv-x')[0], cuerpoNv = conClase(nv, 'nv-cuerpo')[0], botones = nodos(nv, n => n.tag === 'button');
  R.check('D3 fondo y tarjeta: el titulo «Novedades» y un solo boton, la ×', clsDe(nv).join(' ') === 'nv-fondo' && nv.kids.length === 1 && nv.kids[0].props.role === 'dialog' &&
    unir(nodos(nv, n => n.tag === 'h2')[0]) === 'Novedades' && botones.length === 1 && botones[0] === equis && equis.props['aria-label'] === 'Cerrar' && unir(equis) === '');
  R.check('D3 un solo icono (el de la ×): ni vistos, ni tarjetas dentro, ni «Entendido»', nodos(nv, n => n.tag === 'svg').length === 1 && nodos(equis, n => n.tag === 'svg').length === 1 && !/Entendido|Ya está instalada/.test(unir(nv)));
  const vers = conClase(nv, 'nv-version');
  R.check('D4 cada version: su numero, y cada seccion con su subtitulo y sus parrafos', vers.map(v => unir(v.kids[0])).join(' ') === '2.0.0 1.10.0 1.9.5 1.9.0' &&
    conClase(vers[0], 'nv-seccion').map(q => q.kids.length && nodos(q, n => n.tag === 'h4' || n.tag === 'p').map(n => n.tag + ':' + unir(n)).join('|')).join(' / ') === 'h4:Dos|p:Uno.|p:Otro. / h4:Mas|p:Tercero.');
  R.check('D4 solo se desplaza el texto: el titulo y la × van fuera de `.nv-cuerpo`', nodos(cuerpoNv, n => n.tag === 'h2' || n.tag === 'button').length === 0 && vers.length === conClase(cuerpoNv, 'nv-version').length);
  const conClic = nodos(nv, n => Object.keys(n.props || {}).some(k => /^on[A-Z]/.test(k) && typeof n.props[k] === 'function'));
  R.check('D5 SOLO la × cierra: nada mas escucha clics (ni el fondo ni la tarjeta)', conClic.length === 1 && conClic[0] === equis && (equis.props.onClick(), cierres.length === 1));

  const doc = X.document, guardado = { a: Object.getOwnPropertyDescriptor(doc, 'activeElement'), add: doc.addEventListener, rem: doc.removeEventListener, con: doc.contains };
  const enfocar = o => Object.assign(o, { focus(op) { doc.activeElement = o; o.con = op; } });
  const elCuerpo = enfocar({ n: 'cuerpo' }), elX = enfocar({ n: 'x' }), elAntes = enfocar({ n: 'pildora' });
  let oyente = null, captura = null;
  const tecla = k => { const e = { key: k, paro: 0, previno: 0, stopPropagation() { e.paro++; }, preventDefault() { e.previno++; } }; oyente(e); return e; };
  try {
    Object.defineProperty(doc, 'activeElement', { value: elAntes, writable: true, configurable: true });
    doc.addEventListener = (t, f, c) => { if (t === 'keydown') { oyente = f; captura = c; } };
    doc.removeEventListener = (t, f, c) => { if (f === oyente && c === captura) oyente = null; };
    doc.contains = () => true;
    refs[0].current = elCuerpo; refs[1].current = elX;
    const limpiar = efectos[0]();
    R.check('D6 al abrir, el foco entra en el texto (las flechas ya lo desplazan) y sin saltos', cuerpoNv.props.tabIndex === 0 && doc.activeElement === elCuerpo && elCuerpo.con && elCuerpo.con.preventScroll === true);
    const esc = tecla('Escape');
    R.check('D5 Escape NO la cierra ni llega a lo que hay detras (se escucha en la captura)', cierres.length === 1 && esc.paro === 1 && captura === true);
    const t1 = tecla('Tab'), en1 = doc.activeElement, t2 = tecla('Tab'), en2 = doc.activeElement, fl = tecla('ArrowDown');
    R.check('D6 Tab alterna entre la × y el texto; las flechas pasan sin tocarse', en1 === elX && en2 === elCuerpo && t1.previno === 1 && t2.previno === 1 && fl.previno === 0 && fl.paro === 0);
    limpiar();
    R.check('D6 al cerrar deja de escuchar y el foco vuelve a donde estaba', oyente === null && doc.activeElement === elAntes);
  } finally {
    if (guardado.a) Object.defineProperty(doc, 'activeElement', guardado.a); else delete doc.activeElement;
    doc.addEventListener = guardado.add; doc.removeEventListener = guardado.rem; doc.contains = guardado.con;
  }

  const plana = APP.replace(/\/\/[^\n]*/g, '').replace(/\s+/g, ' ');
  R.check('D7 App la abre sola MEDIO SEGUNDO despues de cargar, y espera si hay un aviso de inicio delante', X.NOVEDADES_RETARDO_MS === 500 &&
    plana.indexOf('var novedadesListas=!loading&&!errorDlg;') !== -1 && plana.indexOf('if(!novedadesListas||!appVersion) return;') !== -1 && plana.indexOf('},NOVEDADES_RETARDO_MS);') !== -1 &&
    plana.indexOf('},[novedadesListas,appVersion]);') !== -1);
  R.check('D7 la anota como vista AL ABRIRLA, con clave propia, y ?novedades la abre siempre', X.NV_CLAVE_VISTA === 'cartera.ultima-version-vista' &&
    /var t=setTimeout\(function\(\)\{ setNovedades\(desde\); try\{ localStorage\.setItem\(NV_CLAVE_VISTA,appVersion\); \}catch/.test(plana) && (plana.match(/setItem\(NV_CLAVE_VISTA/g) || []).length === 1 &&
    plana.indexOf('var desde=forzar?appVersion:nvPorMostrar(appVersion,vista,CHANGELOGS);') !== -1 && plana.indexOf('/[?&]novedades(&|$)/.test(window.location.search)') !== -1);
  R.check('D7 es la MISMA ventana sola y desde la pildora, y solo hay una', (plana.match(/h\(NovedadesModal,/g) || []).length === 1 &&
    plana.indexOf('novedades&&h(NovedadesModal,{desde:novedades,changelogs:CHANGELOGS,onClose:function(){setNovedades(null);}})') !== -1 && !/changelogDlg|lastSeenVersion|_appVersion/.test(APP));
  R.check('D8 la pildora: «v» + la version que dice Electron, en el encabezado comun y justo antes del boton del tema',
    /window\.electronAPI\.getAppVersion\(\)\.then\(setAppVersion\);/.test(plana) &&
    /h\('div',\{className:'mh-acciones'\},.*appVersion&&h\('button',\{type:'button',className:'cab-version',onClick:function\(\)\{setNovedades\(appVersion\);\},[^}]*\},'v'\+appVersion\), h\('button',\{className:'mh-btn',onClick:toggleTheme,/.test(plana));
  const bcss = leer('public/css/base.css').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ');
  R.check('D8 la pildora nunca se encoge ni se parte: si falta sitio se acorta el titulo', /\.cab-version \{ flex: none; [^}]*white-space: nowrap; \}/.test(bcss) && /\.mh-acciones \{[^}]*flex: none; \}/.test(bcss) &&
    /\.mh-titulo \{[^}]*min-width: 0;/.test(bcss) && /\.mh-titulo > span \{[^}]*overflow: hidden; text-overflow: ellipsis; white-space: nowrap; \}/.test(bcss));
  R.check('D8 la version ya no se repite al pie del menu', ['public/js/app.js', 'public/css/base.css', 'public/css/styles.css', 'public/css/arranque.css'].every(f => leer(f).indexOf('sidebar-footer') === -1));
  R.check('D9 la hoja: medidas del diseño, los colores de Cartera y nada de la ventana vieja',
    acss.indexOf(':root { --nv-tarjeta: var(--surface); --nv-borde: var(--line-strong); --nv-boton: var(--surface-3); --nv-boton2: var(--bg4); --nv-texto: var(--ink); --nv-texto2: var(--ink-2); --nv-foco: var(--accent); }') !== -1 &&
    /\.nv \{[^}]*max-width: 600px; max-height: min\(740px, 86vh\);[^}]*border-radius: 20px;/.test(acss) && /\.nv-cuerpo \{[^}]*overflow-y: auto; overscroll-behavior: contain;/.test(acss) &&
    /\.nv-cab::after, \.nv::after \{[^}]*pointer-events: none; \}/.test(acss) && /\.nv-fondo, \.nv \{ animation-duration: \.01s; \}/.test(acss) && !/v4n-/.test(acss + leer('public/js/componentes/arranque.js')));
  const usadasNv = Array.from(new Set((leer('public/js/componentes/arranque.js').match(/'nv(-[a-z]+)?'/g) || []).map(c => c.slice(1, -1)))).filter(c => c !== 'nv-titulo');
  R.check('D9 cada clase que pinta la ventana tiene su PROPIA regla (' + usadasNv.length + ')', usadasNv.length === 7 && usadasNv.every(c => new RegExp('\\.' + c + '(?: \\+ \\.' + c + ')? \\{').test(acss)), usadasNv);
  R.check('D9 nada del prototipo en produccion', ['v4-forzar', 'proto-chip', 'v4-embebido', 'PROTOTIPO', '__PROTO'].every(q =>
    leer('public/css/arranque.css').indexOf(q) === -1 && leer('public/js/componentes/arranque.js').indexOf(q) === -1 && APP.indexOf(q) === -1));

  // ── E — LOS TEXTOS ────────────────────────────────────────────────────────
  R.seccion('E — los textos de las novedades y el CHANGELOG.md');
  // CHANGELOGS es un `const` del modulo: no queda como propiedad del sandbox, se lee dentro del contexto.
  const CL = vm.runInContext('CHANGELOGS', X), version = require(path.join(REPO, 'package.json')).version, todas = Object.keys(CL);
  R.check('E1 la version que corre tiene sus novedades, y es la primera de la ventana', Array.isArray(CL[version]) && CL[version].length > 0 && X.nvHistorial(version, CL)[0].version === version && X.nvPorMostrar(version, null, CL) === version, version);
  R.check('E2 estan escritas de la mas nueva a la primera, por numero, con la 1.10 despues de la 1.9', todas.length >= 127 && todas.join(' ') === X.nvHistorial('999.0.0', CL).map(v => v.version).join(' ') &&
    todas.indexOf('1.10.0') !== -1 && todas.indexOf('1.10.0') < todas.indexOf('1.9.5') && todas.every(v => /^\d+\.\d+\.\d+$/.test(v)));
  const malos = [];
  todas.forEach(v => {
    if (!CL[v].length) malos.push(v + ': sin secciones');
    if (new Set(CL[v].map(q => q[0])).size !== CL[v].length) malos.push(v + ': subtitulo repetido');
    CL[v].forEach(q => {
      const t = q[0], ps = q.slice(1);
      if (typeof t !== 'string' || !t || t.length > 32 || /[.:!¡]$/.test(t)) malos.push(v + ' subtitulo: ' + t);
      if (!ps.length) malos.push(v + ' sin parrafo: ' + t);
      ps.forEach(x => { if (typeof x !== 'string' || !x || x.length > 300 || !/\.$/.test(x)) malos.push(v + ' parrafo (' + String(x).length + '): ' + x); });
      [t].concat(ps).forEach(x => {
        if (/[!¡]|\p{Extended_Pictographic}/u.test(x)) malos.push(v + ' exclamacion o emoji: ' + x);
        if (/\b(modal|backend|frontend|hotfix|bug|fix|badge|dashboard|endpoint|commit)\b/i.test(x)) malos.push(v + ' tecnicismo: ' + x);
        if (/\b(prestamos?|modulo|credito|interes(?!es|ad)|liquidacion|version|tambien|dias?|boton|pestana|dolares|numero|condonacion|pagina)\b/i.test(x)) malos.push(v + ' sin tilde: ' + x);
      });
    });
  });
  R.check('E3 subtitulos de hasta 32 letras, parrafos de hasta 300, sin exclamaciones, emojis ni tecnicismos, y con sus tildes', malos.length === 0, malos.slice(0, 6));
  const MD = require('./changelog-md'), md = fs.existsSync(MD.MD) ? fs.readFileSync(MD.MD, 'utf8').replace(/\r\n/g, '\n') : '';
  R.check('E4 el CHANGELOG.md lleva las mismas versiones, en el mismo orden', (md.match(/^## .+$/gm) || []).map(l => l.slice(3)).join(' ') === todas.join(' '));
  R.check('E4 y los mismos textos (si falla: node tests/changelog-md.js)', md === MD.changelogMd(CL) && JSON.stringify(MD.leerNovedades()) === JSON.stringify(CL));

  process.exit(R.finalizar());
})().catch(e => { console.error(e); process.exit(1); });
