// tests/instalador.js — QUE VIAJA EN EL INSTALADOR (2026-12-24).
//
// Hasta la 4.3.6 el codigo viajaba DOS veces: dentro de `app.asar` (`build.files`) y suelto en `resources/`, por un
// `extraResources` que copiaba la raiz entera del proyecto menos unas excepciones (asi, cada carpeta nueva entraba
// sola). Nada leia esas copias: toda ruta de la app sale de `__dirname`, dentro del paquete. Tambien viajaban piezas
// que la app no abre nunca: el codigo fuente de SQLite, las versiones de desarrollo de React y 52 de los 55 idiomas
// de Chromium. Medido al armar el .exe: 84,3 MB -> 73,5 MB.
//
// Un recorte se puede romper de dos formas, y esta suite vigila las dos: que algo vuelva a viajar de mas, y —la
// grave— que se quede fuera algo que la app abre. Eso NO se nota al desarrollar, donde esta todo: la app instalada no
// arrancaria. Por eso la lista de lo necesario no esta copiada a mano: sale de lo que el servidor REAL carga al
// correr, y se compara con el filtro REAL de electron-builder (las funciones con las que arma el paquete).
//
//   A. El codigo viaja una sola vez.
//   B. Lo propio: todo desktop/, backend/ y public/, y nada mas de la raiz.
//   C. Las librerias: todo lo que la app carga al correr esta dentro.
//   D. Lo que se queda fuera es solo lo que nadie carga, y pesa lo que tiene que pesar.
//   E. Los idiomas de Windows: español e ingles, con el nombre exacto de sus archivos.
//
//   ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron tests/instalador.js

const fs   = require('fs');
const path = require('path');
const { Reporter }          = require('./lib/report');
const { REPO }              = require('./lib/paths');
const { copiaDeProduccion } = require('./lib/db');
const R = new Reporter('instalador');

const PKG   = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
const BUILD = PKG.build;
// La carpeta real: en un worktree (o en una copia de prueba) `node_modules` es un enlace, y Node guarda en
// `require.cache` la ruta de verdad. El filtro de electron-builder acepta las dos: mira desde `node_modules/`.
const NM    = fs.realpathSync(path.join(REPO, 'node_modules'));
const rel   = f => (f.startsWith(NM) ? 'node_modules' + f.slice(NM.length) : path.relative(REPO, f)).split(path.sep).join('/');
const recorrer = (dir, out) => {
  out = out || [];
  fs.readdirSync(dir, { withFileTypes: true }).forEach(d => {
    const f = path.join(dir, d.name);
    if (d.isDirectory()) recorrer(f, out); else out.push(f);
  });
  return out;
};

// ── El filtro REAL de electron-builder ───────────────────────────────────────
// `getMainFileMatchers` decide lo propio y `getNodeModuleFileMatcher` las librerias; son las dos llamadas que hace
// platformPackager.js al empacar. Solo se les da el contexto que leen. Si una version nueva de electron-builder las
// cambia de sitio, esto falla en voz alta: hay que volver a mirar como empaca, no saltarse la prueba.
const FM = require('app-builder-lib/out/fileMatcher');
const igual = x => x;
const info = { projectDir: REPO, buildResourcesDir: 'build', isPrepackedAppAsar: false, config: BUILD, debugLogger: { isEnabled: false } };
function filtros(plataforma) {
  const opts = BUILD[plataforma] || {};
  const grupos = FM.getMainFileMatchers(REPO, REPO, igual, opts, { info }, path.join(REPO, 'dist'), false);
  const propio = grupos[0].createFilter();
  const libs   = FM.getNodeModuleFileMatcher(REPO, REPO, igual, opts, info).createFilter();
  // Extensiones que electron-builder nunca empaca de una libreria (appFileCopier.js, getNodeModuleExcludedExts).
  const nunca = ['.o', '.obj', '.pdb'].concat(FM.excludedExts.split(',').map(e => '.' + e));
  const ARCHIVO = { isDirectory: () => false, isFile: () => true };   // el filtro solo pregunta que es; asi sirve tambien con uno que no existe
  return {
    cuantos: grupos.length,
    propio: f => propio(f, ARCHIVO),
    recortado: f => !libs(f, ARCHIVO),
    libreria: f => !nunca.some(e => f.endsWith(e)) && libs(f, ARCHIVO),
  };
}

// Las carpetas de las librerias de produccion: las de `dependencies` y las que ellas piden, cada una buscada como la
// busca Node (hacia arriba). Lo del propio arnes (electron-builder y lo suyo) no es de la app.
function librerias() {
  const raiz = path.dirname(NM), vistas = new Set(), cola = Object.keys(PKG.dependencies).map(n => [n, raiz]);
  while (cola.length) {
    const [n, desde] = cola.pop();
    let d = desde;
    while (d.length >= raiz.length && !fs.existsSync(path.join(d, 'node_modules', n, 'package.json'))) d = path.dirname(d);
    if (d.length < raiz.length) continue;
    const dir = path.join(d, 'node_modules', n);
    if (vistas.has(dir)) continue;
    vistas.add(dir);
    Object.keys(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).dependencies || {}).forEach(m => cola.push([m, dir]));
  }
  return Array.from(vistas);
}

(async () => {
  // ── A ──────────────────────────────────────────────────────────────────────
  R.seccion('A — el codigo viaja una sola vez');
  ['', 'win', 'mac', 'nsis'].forEach(donde => {
    const c = donde ? (BUILD[donde] || {}) : BUILD;
    R.check('A1 ' + (donde || 'build') + ': nada se copia suelto al lado del paquete (extraResources / extraFiles)',
      c.extraResources === undefined && c.extraFiles === undefined, { extraResources: c.extraResources, extraFiles: c.extraFiles });
  });
  const codigoEscritorio = recorrer(path.join(REPO, 'desktop')).concat(recorrer(path.join(REPO, 'backend')))
    .filter(f => f.endsWith('.js')).map(f => [rel(f), fs.readFileSync(f, 'utf8')]);
  R.eq('A2 ningun archivo de la app busca algo suelto en resources/ (process.resourcesPath)',
    codigoEscritorio.filter(([, t]) => /resourcesPath/.test(t)).map(([f]) => f), []);

  for (const so of ['win', 'mac']) {
    const F = filtros(so);

    // ── B ────────────────────────────────────────────────────────────────────
    R.seccion('B — lo propio (' + so + ')');
    R.eq('B0 un solo conjunto de archivos', F.cuantos, 1);
    const mios = ['desktop', 'backend', 'public'].reduce((a, d) => a.concat(recorrer(path.join(REPO, d))), []);
    R.check('B1 anti-vacio: hay mas de 100 archivos propios', mios.length > 100, mios.length);
    R.eq('B2 todo desktop/, backend/ y public/ viaja', mios.filter(f => !F.propio(f)).map(rel), []);
    R.check('B3 package.json viaja (de ahi salen la version y el archivo de arranque)', F.propio(path.join(REPO, 'package.json')));
    R.check('B4 el archivo de arranque existe y viaja', F.propio(path.join(REPO, PKG.main)), PKG.main);
    // Lo demas de la raiz: ni los documentos internos, ni las pruebas, ni la base de datos o las preferencias.
    const suyos = ['desktop', 'backend', 'public', 'node_modules', 'package.json', '.git'];
    const otros = fs.readdirSync(REPO).filter(n => suyos.indexOf(n) === -1).map(n => path.join(REPO, n));
    const cuelan = otros.filter(f => fs.statSync(f).isDirectory() ? recorrer(f).some(g => F.propio(g)) : F.propio(f)).map(rel);
    R.eq('B5 nada mas de la raiz viaja', cuelan, []);
    R.check('B6 anti-vacio: en la raiz si hay otras cosas (las pruebas, por ejemplo)', otros.some(f => rel(f) === 'tests'));
    R.eq('B7 la base de datos, las preferencias y las notas internas nunca viajan, existan o no',
      ['cartera.db', 'prefs.json', 'CLAUDE.md', 'CLAUDE-historia.md'].filter(n => F.propio(path.join(REPO, n))), []);
  }

  // ── C ──────────────────────────────────────────────────────────────────────
  R.seccion('C — las librerias: lo que la app carga al correr esta dentro');
  // El servidor de verdad, sobre una copia del fixture: `require.cache` queda con todo lo que cargo, tambien el motor
  // nativo de la base de datos. El actualizador se carga aparte (sus piezas nativas solo existen dentro de Electron).
  const createApp = require('../backend/server');
  const srv = await new Promise((ok, mal) => { const s = createApp(copiaDeProduccion('instalador')).listen(0, '127.0.0.1', () => ok(s)); s.on('error', mal); });
  const base = 'http://127.0.0.1:' + srv.address().port;
  const servido = {};
  for (const u of ['/', '/vendor/react.js', '/vendor/react-dom.js', '/api/loans', '/api/payments', '/api/undo', '/api/documentos']) {
    const r = await fetch(base + u); servido[u] = { status: r.status, texto: await r.text() };
  }
  await new Promise(ok => srv.close(ok));
  R.check('C1 el servidor respondio todo lo que se le pidio', Object.keys(servido).every(u => servido[u].status === 200), Object.keys(servido).map(u => u + ' ' + servido[u].status));
  require('electron-updater/out/NsisUpdater'); require('electron-updater/out/MacUpdater');

  const dirs = librerias();
  const esDeProduccion = f => dirs.some(d => f.startsWith(d + path.sep));
  const cargados = Object.keys(require.cache).filter(f => f.startsWith(NM + path.sep) && esDeProduccion(f));
  R.check('C2 anti-vacio: se cargaron mas de 100 archivos de librerias', cargados.length > 100, cargados.length);
  R.check('C3 anti-vacio: entre ellos el motor nativo de la base de datos (.node) y el actualizador',
    cargados.some(f => f.endsWith('better_sqlite3.node')) && cargados.some(f => /electron-updater/.test(f)));
  const react = path.join(NM, 'react', 'umd', 'react.production.min.js'), dom = path.join(NM, 'react-dom', 'umd', 'react-dom.production.min.js');
  R.check('C4 React se sirve de su version de produccion (los dos archivos que se conservan)',
    servido['/vendor/react.js'].texto === fs.readFileSync(react, 'utf8') && servido['/vendor/react-dom.js'].texto === fs.readFileSync(dom, 'utf8'));
  // vendor.js los ubica por el package.json de cada paquete.
  const necesarios = cargados.concat([react, dom, path.join(NM, 'react', 'package.json'), path.join(NM, 'react-dom', 'package.json')]);
  for (const so of ['win', 'mac']) {
    const F = filtros(so);
    R.eq('C5 (' + so + ') todo lo que la app carga viaja en el paquete', necesarios.filter(f => !F.libreria(f)).map(rel), []);
    R.eq('C6 (' + so + ') las licencias de las librerias recortadas viajan',
      ['better-sqlite3', 'react', 'react-dom'].filter(n => !F.libreria(path.join(NM, n, 'LICENSE'))), []);
  }

  // ── D ──────────────────────────────────────────────────────────────────────
  R.seccion('D — lo que se queda fuera');
  const F = filtros('win');
  const fuera = Array.from(new Set(dirs.reduce((a, d) => a.concat(recorrer(d)), []))).filter(F.recortado);
  const donde = {}; let peso = 0;
  fuera.forEach(f => { const k = rel(f).split('/').slice(1, 3).join('/'); donde[k] = (donde[k] || 0) + 1; peso += fs.statSync(f).size; });
  R.eq('D1 solo el codigo fuente de SQLite y las versiones de React que no se sirven',
    Object.keys(donde).sort(), ['better-sqlite3/deps', 'better-sqlite3/src', 'react-dom/cjs', 'react-dom/umd', 'react/cjs', 'react/umd']);
  R.check('D2 y pesa mas de 13 MB: si un patron deja de coincidir, el recorte se pierde sin avisar', peso > 13e6, (peso / 1e6).toFixed(1) + ' MB');
  R.eq('D3 nada de lo recortado lo carga la app', fuera.filter(f => require.cache[f]).map(rel), []);
  R.eq('D4 de la carpeta umd quedan solo los dos que se sirven',
    ['react', 'react-dom'].reduce((a, n) => a.concat(recorrer(path.join(NM, n, 'umd'))), []).filter(f => F.libreria(f)).map(rel).sort(), [rel(dom), rel(react)].sort());

  // ── E ──────────────────────────────────────────────────────────────────────
  R.seccion('E — los idiomas de Chromium');
  const idiomas = (BUILD.win || {}).electronLanguages || [];
  R.eq('E1 Windows lleva español (el de España y el de Latinoamérica) e ingles, el de reserva de Chromium', idiomas.slice().sort(), ['en-US', 'es', 'es-419']);
  // Un nombre mal escrito no avisa: electron-builder borraria ese idioma del paquete.
  const locales = path.join(NM, 'electron', 'dist', 'locales');
  if (process.platform === 'win32') {
    const hay = fs.readdirSync(locales).map(f => f.replace(/\.pak$/, ''));
    R.eq('E2 los tres existen en Electron con ese nombre exacto', idiomas.filter(i => hay.indexOf(i) === -1), []);
    R.check('E3 anti-vacio: Electron trae muchos mas', hay.length > 40, hay.length);
  }
  // En Mac se llaman distinto (es_419) y los pesados van dentro del framework firmado: ahi no se tocan.
  R.check('E4 el recorte de idiomas es solo de Windows', BUILD.electronLanguages === undefined && (BUILD.mac || {}).electronLanguages === undefined);

  process.exit(R.finalizar());
})().catch(e => { console.error(e); process.exit(1); });
