// tests/desinstalador.js — LO UNICO QUE BORRA DATOS DEL USUARIO (2026-12-24, Bug #113).
//
// Al desinstalar en Windows se pregunta si borrar tambien los datos (build/uninstaller.nsh). Hasta la 4.3.6 se borraba
// `%APPDATA%\cartera-prestamos`, el nombre de antes del cambio de nombre, y no `%APPDATA%\cartera`: quien respondia
// «Si» creia haber borrado sus datos y seguian ahi.
//
// Aqui el guion REAL se compila con el NSIS de electron-builder y se EJECUTA. Como borra carpetas, hay dos barreras
// para que nunca pueda tocar nada del equipo: `$APPDATA` se cambia por una carpeta temporal junto al programa, y los
// tres nombres de carpeta se cambian por otros que no existen. Y antes se LEE: un guion que rompa una de las reglas
// (`reglas`) no se compila ni se ejecuta. Los dialogos se cambian por un registro de lo que habrian mostrado.
//
//   A. El nombre: Electron y el desinstalador sacan la carpeta del mismo sitio (el `name` de package.json). Las reglas
//      del guion, y que rechacen los guiones dañados (solo leyendolos).
//   B. «Si» borra las carpetas de la app, y nada mas.
//   C. «No» no borra nada, y es el boton por defecto.
//   D. Al actualizar no se pregunta ni se borra.
//   E. Lo que se muestra es lo que se borra; y si algo no se pudo borrar, se dice.
//
// Sin Windows, o sin el NSIS de electron-builder en su cache (lo baja el primer `npm run build:win`), solo corre A.
//
//   ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron tests/desinstalador.js

const fs   = require('fs');
const os   = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { Reporter } = require('./lib/report');
const { REPO }     = require('./lib/paths');
const R = new Reporter('desinstalador');

const PKG  = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
const NSH  = fs.readFileSync(path.join(REPO, 'build', 'uninstaller.nsh'), 'utf8');
const SIN_COMENTARIOS = NSH.replace(/\r\n/g, '\n').split('\n').filter(l => !/^\s*;/.test(l)).join('\n');
const PLANTILLAS = path.join(REPO, 'node_modules', 'app-builder-lib', 'templates', 'nsis');

const VIEJAS = ['cartera-prestamos', 'Cartera de Prestamos'];              // los nombres anteriores de la app
const FALSOS = ['zz-prueba-actual', 'zz-prueba-vieja-1', 'zz-prueba-vieja-2'];

// ── A ────────────────────────────────────────────────────────────────────────
R.seccion('A — el desinstalador y Electron sacan la carpeta del mismo nombre');
// Electron usa `productName` si esta en la raiz de package.json, y si no `name`. `build.productName` no cuenta.
R.check('A1 package.json no tiene productName en la raiz: la carpeta de la app es `name`', PKG.productName === undefined && !!PKG.name, PKG.productName);
const escritorio = fs.readdirSync(path.join(REPO, 'desktop')).filter(f => f.endsWith('.js')).map(f => [f, fs.readFileSync(path.join(REPO, 'desktop', f), 'utf8')]);
R.eq('A2 la app no se cambia el nombre ni la carpeta al arrancar', escritorio.filter(([, t]) => /\.setName\(|setPath\(\s*['"](userData|appData)/.test(t)).map(([f]) => f), []);
const { getWindowsInstallationAppPackageName } = require('app-builder-lib/out/targets/targetUtil');
R.eq('A3 lo que electron-builder le pasa al guion es ese mismo nombre', getWindowsInstallationAppPackageName(PKG.name), PKG.name);
R.check('A4 y lo toma de `name`', /APP_PACKAGE_NAME:[^\n]*\(appInfo\.name\)/.test(fs.readFileSync(path.join(REPO, 'node_modules', 'app-builder-lib', 'out', 'targets', 'nsis', 'NsisTarget.js'), 'utf8')));
R.check('A5 este guion es el que se incluye en el instalador', PKG.build.nsis.include === 'build/uninstaller.nsh', PKG.build.nsis.include);

// Las reglas de lo unico que borra datos, leidas del guion. Devuelve las que no cumple.
const NOMBRES = ['${APP_PACKAGE_NAME}'].concat(VIEJAS);
function reglas(guion) {
  const lineas = guion.split('\n').map(l => l.trim()).filter(l => l && l[0] !== ';'), rotas = [];
  const exigir = (nombre, ok) => { if (!ok) rotas.push(nombre); };
  const macro = n => { const i = lineas.findIndex(l => l.split(' ')[0] === '!macro' && l.split(' ')[1] === n); return i < 0 ? [] : lineas.slice(i + 1, lineas.indexOf('!macroend', i)); };
  const M = macro('customUnInstall'), en = re => M.findIndex(l => re.test(l));
  exigir('carpetas', JSON.stringify(macro('carpetasDeDatos')) === JSON.stringify(NOMBRES.map(n => '!insertmacro ${_accion} "' + n + '"')));
  // Una sola instruccion borra, dentro de APPDATA y siempre con un nombre.
  exigir('borrado', JSON.stringify(lineas.filter(l => /^(RMDir|Delete|Exec\w*|nsExec\S*|System::\S*)\b/i.test(l))) === JSON.stringify(['RMDir /r "$APPDATA\\${_nombre}"']) && macro('borrarCarpeta').indexOf('!if "${_nombre}" == ""') === 0);
  // `$\n` es un salto de linea. Cualquier otra variable ($PROFILE, $LOCALAPPDATA, $INSTDIR...) seria otra ruta de Windows.
  const conocidas = ['$APPDATA', '$R0', '$installMode'];
  exigir('rutas', (lineas.join('\n').replace(/\$\\[nrt]/g, ' ').match(/\$\w+/g) || []).every(v => conocidas.indexOf(v) !== -1) && !/[A-Za-z]:\\/.test(guion));
  exigir('al actualizar', M[0] === '${IfNot} ${Silent}' && M[1] === '${AndIfNot} ${isUpdated}' && M[M.length - 1] === '${EndIf}');
  const usuario = en(/^SetShellVarContext current$/), listar = en(/carpetasDeDatos anotarCarpeta$/), nada = en(/^StrCmp \$R0 "" conservar$/), pregunta = en(/^MessageBox MB_YESNO/), borrar = en(/carpetasDeDatos borrarCarpeta$/);
  exigir('usuario', usuario === 2 && en(/^SetShellVarContext all$/) > borrar);
  exigir('pregunta', listar > usuario && nada > listar && pregunta > nada && borrar === pregunta + 1 && / IDNO conservar$/.test(M[pregunta]));
  exigir('No por defecto', /^MessageBox \S*\|MB_DEFBUTTON2 /.test(M[pregunta] || ''));
  exigir('dice que se borra', /en:\$\\n\$R0/.test(M[pregunta] || ''));
  const resto = M.slice(borrar + 1);
  exigir('aviso final', JSON.stringify(resto.slice(0, 3)) === JSON.stringify(['StrCpy $R0 ""', '!insertmacro carpetasDeDatos anotarCarpeta', 'StrCmp $R0 "" conservar']) && /^MessageBox MB_OK.*\$R0"$/.test(resto[3] || '') && resto[4] === 'conservar:');
  return rotas;
}
const LF = NSH.replace(/\r\n/g, '\n');
R.eq('A6 el guion cumple las reglas (si no, no se ejecuta)', reglas(LF), []);
R.eq('A7 y tambien con finales de linea de Windows, como lo deja git al bajarlo', reglas(LF.replace(/\n/g, '\r\n')), []);
const DANADOS = [
  ['el nombre escrito a mano',            'carpetas',          '"${APP_PACKAGE_NAME}"', '"cartera"'],
  ['sin la carpeta de hoy',               'carpetas',          '  !insertmacro ${_accion} "${APP_PACKAGE_NAME}"\n', ''],
  ['borra APPDATA entera',                'borrado',           '"$APPDATA\\${_nombre}"\n!macroend', '"$APPDATA"\n!macroend'],
  ['borra ademas otra cosa',              'borrado',           '!macro customUnInstall\n', '!macro customUnInstall\n  RMDir /r "$APPDATA\\otra"\n'],
  ['sin el freno del nombre vacio',       'borrado',           '  !if "${_nombre}" == ""\n', ''],
  ['se mete en otra ruta de Windows',     'rutas',             'StrCpy $R0 ""', 'StrCpy $R0 $LOCALAPPDATA'],
  ['pregunta tambien al actualizar',      'al actualizar',     '  ${AndIfNot} ${isUpdated}\n', ''],
  ['pregunta tambien en silencio',        'al actualizar',     '${IfNot} ${Silent}\n  ${AndIfNot} ${isUpdated}', '${IfNot} ${isUpdated}'],
  ['busca en los datos de «todos»',       'usuario',           '    SetShellVarContext current\n', ''],
  ['borra sin haber preguntado',          'pregunta',          ' IDNO conservar', ''],
  ['pregunta aunque no haya nada',        'pregunta',          '    StrCmp $R0 "" conservar\n    ; El boton', '    ; El boton'],
  ['Enter vuelve a ser «Si»',             'No por defecto',    '|MB_DEFBUTTON2', ''],
  ['no dice que carpetas se borran',      'dice que se borra', 'en:$\\n$R0', 'en:$\\n'],
  ['calla lo que no se pudo borrar',      'aviso final',       '    MessageBox MB_OK', '    Goto conservar\n    MessageBox MB_OK'],
];
DANADOS.forEach(([que, regla, de, a]) => {
  const danado = LF.replace(de, () => a);
  R.check('A8 rechaza un guion que ' + que, danado !== LF && reglas(danado).indexOf(regla) !== -1, danado === LF ? 'el texto que se cambia ya no esta en el guion' : reglas(danado));
});

// ── El guion de prueba ───────────────────────────────────────────────────────
const CACHE = process.env.ELECTRON_BUILDER_CACHE || path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache');
const primera = (dir, re) => { try { return fs.readdirSync(dir).filter(n => re.test(n)).map(n => path.join(dir, n))[0]; } catch (_) { return undefined; } };
const nsis     = primera(path.join(CACHE, 'nsis'), /^nsis-\d/), recursos = primera(path.join(CACHE, 'nsis'), /^nsis-resources-/);
const makensis = nsis && path.join(nsis, 'Bin', 'makensis.exe');

function transformar(guion) {
  const cuenta = {};
  const cambiar = (s, de, a) => { const n = s.split(de).length - 1; cuenta[de] = n; return s.split(de).join(a); };
  let s = guion;
  VIEJAS.forEach((v, i) => { s = cambiar(s, '"' + v + '"', '"' + FALSOS[i + 1] + '"'); });
  s = cambiar(s, '$APPDATA', '$EXEDIR\\$contexto');
  // Los datos son de cada usuario: `$contexto` hace de «usuario actual» o «todos», y cada uno tiene su carpeta.
  s = s.replace(/SetShellVarContext (\w+)/g, 'StrCpy $contexto "$1"');
  let dialogos = 0;
  s = s.replace(/MessageBox (\S+) "([^"]*)"(?: IDNO (\w+))?/g, (_, botones, texto, no) => { dialogos++;
    return '!insertmacro anotar "[' + botones + ']$\\n' + texto + '"' + (no ? '\n    ${StdUtils.TestParameter} $R9 "di-si"\n    StrCmp $R9 "true" 0 ' + no : ''); });
  return { s, cuenta, dialogos };
}
const T = transformar(SIN_COMENTARIOS);
// La segunda barrera: ya cambiado, no queda ni APPDATA ni un nombre de verdad.
const seguro = reglas(SIN_COMENTARIOS).length === 0 && T.s.indexOf('APPDATA') === -1 && VIEJAS.every(v => T.cuenta['"' + v + '"'] === 1 && T.s.indexOf(v) === -1);
R.check('A9 el guion de prueba solo conoce la carpeta temporal y los nombres falsos', seguro, T.cuenta);
R.check('A10 y registra sus dos dialogos: la pregunta y el aviso de lo que no se pudo borrar', T.dialogos === 2, T.dialogos);

function compilar(dir) {
  const { NsisScriptGenerator } = require('app-builder-lib/out/targets/nsis/nsisScriptGenerator');
  const g = new NsisScriptGenerator(); g.flags(['updated']);              // el `isUpdated` de verdad
  fs.writeFileSync(path.join(dir, 'guion.nsh'), T.s);
  const script = [
    'Unicode true', 'Name "prueba"', 'OutFile "' + path.join(dir, 'prueba.exe') + '"', 'RequestExecutionLevel user',
    '!addplugindir /x86-unicode "' + path.join(recursos, 'plugins', 'x86-unicode') + '"',
    '!include LogicLib.nsh', '!include "' + path.join(PLANTILLAS, 'include', 'StdUtils.nsh') + '"',
    'Var installMode', 'Var contexto', g.build(),
    '!macro anotar _t', '  FileOpen $R8 "$EXEDIR\\dialogos.txt" a', '  FileSeek $R8 0 END', '  FileWriteUTF16LE $R8 "${_t}$\\n@@$\\n"', '  FileClose $R8', '!macroend',
    '!include "' + path.join(dir, 'guion.nsh') + '"',
    'Function .onInit',                                                  // antes de cualquier ventana, y sin ser silencioso
    '  StrCpy $installMode "CurrentUser"', '  ${StdUtils.TestParameter} $R9 "para-todos"',
    '  ${If} $R9 == "true"', '    StrCpy $installMode "all"', '  ${EndIf}', '  StrCpy $contexto $installMode',
    '  !insertmacro customUnInstall',
    '  FileOpen $R8 "$EXEDIR\\contexto.txt" w', '  FileWrite $R8 $contexto', '  FileClose $R8', '  Quit',
    'FunctionEnd', 'Section', 'SectionEnd', ''].join('\n');
  return spawnSync(makensis, ['-WX', '-INPUTCHARSET', 'UTF8', '-DAPP_PACKAGE_NAME=' + FALSOS[0], '-'],
    { input: script, encoding: 'utf8', env: Object.assign({}, process.env, { NSISDIR: nsis }), timeout: 60000 });
}

const VECINAS = ['otra-app', FALSOS[0] + '-updater'];                      // junto a las de la app, y no son de sus datos
function caso(dir, args, carpetas) {
  ['current', 'all', 'CurrentUser'].forEach(c => fs.rmSync(path.join(dir, c), { recursive: true, force: true }));
  ['dialogos.txt', 'contexto.txt'].forEach(f => fs.rmSync(path.join(dir, f), { force: true }));
  ['current', 'all'].forEach(c => carpetas.concat(VECINAS).forEach(n => {
    fs.mkdirSync(path.join(dir, c, n, 'Local Storage', 'leveldb'), { recursive: true });
    fs.writeFileSync(path.join(dir, c, n, 'cartera.db'), 'datos'); fs.writeFileSync(path.join(dir, c, n, 'Local Storage', 'leveldb', 'LOG'), 'x');
  }));
  const r = spawnSync(path.join(dir, 'prueba.exe'), args, { timeout: 60000 });
  const leer = (f, cod) => { try { return fs.readFileSync(path.join(dir, f), cod); } catch (_) { return ''; } };
  const quedan = c => { try { return fs.readdirSync(path.join(dir, c)).filter(n => fs.existsSync(path.join(dir, c, n, 'cartera.db'))).sort(); } catch (_) { return []; } };
  return { error: r.error, quedan: quedan('current'), deTodos: quedan('all'), contexto: leer('contexto.txt', 'latin1'),
    dialogos: leer('dialogos.txt', 'utf16le').replace(/^\ufeff/, '').split('\n@@\n').filter(Boolean),
    ruta: n => path.join(dir, 'current', n) };
}
const nombradas = (d, r) => FALSOS.filter(n => d.split('\n').indexOf(r.ruta(n)) !== -1);
const todas = FALSOS.concat(VECINAS).sort(), vecinas = VECINAS.slice().sort();

(async () => {
  if (process.platform !== 'win32' || !makensis || !recursos || !fs.existsSync(makensis)) {
    console.log('\n  (sin el NSIS de electron-builder en este equipo: B-E no corren)');
  } else if (seguro) {
    const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'desinstalador-'));
    try {
      const c = compilar(dir);
      if (!R.check('A11 el guion compila, con los avisos como errores (igual que electron-builder)', c.status === 0, (c.stdout || '').slice(-900) + (c.stderr || '') + (c.error || ''))) return;

      R.seccion('B — «Si» borra las carpetas de la app, y nada mas');
      let r = caso(dir, ['--di-si'], FALSOS);
      R.eq('B1 no queda ninguna de las tres, y las carpetas vecinas siguen', r.quedan, vecinas);
      R.eq('B2 los datos de los demas usuarios no se tocan', r.deTodos, todas);
      r = caso(dir, ['--di-si', '--para-todos'], FALSOS);
      R.eq('B3 instalada para todos: se borran los del usuario, que es donde Electron los guarda', [r.quedan, r.deTodos], [vecinas, todas]);
      R.eq('B4 y el resto del desinstalador sigue en el contexto en que venia', r.contexto, 'all');
      r = caso(dir, ['--di-si'], [FALSOS[0]]);
      R.eq('B5 con solo la carpeta de hoy, tambien', r.quedan, vecinas);

      R.seccion('C — «No» no borra nada, y es lo que esta elegido');
      r = caso(dir, [], FALSOS);
      R.eq('C1 todo sigue', r.quedan, todas);
      R.eq('C2 se pregunto una sola vez', r.dialogos.length, 1);
      R.check('C3 Enter sin leer es «No»', /MB_YESNO.*MB_DEFBUTTON2/.test((r.dialogos[0] || '').split('\n')[0]), (r.dialogos[0] || '').split('\n')[0]);
      R.check('C4 la pregunta sale con sus tildes', /^¿Quieres borrar también tus datos/m.test(r.dialogos[0] || ''), r.dialogos[0]);
      R.check('C5 y dice que una base movida a otra carpeta no se borra', /otra carpeta, esa no se borra/.test(r.dialogos[0] || ''));

      R.seccion('D — al actualizar no se pregunta ni se borra');
      for (const [que, args] of [['en silencio (asi lo corre el instalador)', ['/S', '--updated', '--di-si']], ['solo --updated', ['--updated', '--di-si']], ['solo en silencio', ['/S', '--di-si']]]) {
        r = caso(dir, args, FALSOS);
        R.eq('D1 ' + que, [r.quedan, r.dialogos.length], [todas, 0]);
        R.eq('D2 ' + que + ': anti-vacio, el desinstalador si corrio', r.contexto, 'CurrentUser');
      }

      R.seccion('E — lo que se muestra es lo que se borra');
      r = caso(dir, ['--di-si'], FALSOS);
      R.eq('E1 con las tres, se nombran las tres', nombradas(r.dialogos[0] || '', r), FALSOS);
      R.eq('E2 y si todo se borro, no hay mas avisos', r.dialogos.length, 1);
      r = caso(dir, ['--di-si'], [FALSOS[0], FALSOS[2]]);
      R.eq('E3 una que no existe no se nombra', nombradas(r.dialogos[0] || '', r), [FALSOS[0], FALSOS[2]]);
      r = caso(dir, ['--di-si'], []);
      R.eq('E4 sin datos que borrar, no se pregunta', [r.dialogos.length, r.quedan], [0, vecinas]);
      // Un programa parado dentro de la carpeta impide borrarla: el usuario tiene que saberlo.
      caso(dir, [], FALSOS);
      const dentro = path.join(dir, 'current', FALSOS[0], 'Local Storage');
      const ocupa = spawn(process.execPath, ['-e', 'console.log("listo");setTimeout(()=>{},60000)'], { cwd: dentro, stdio: ['ignore', 'pipe', 'ignore'] });
      await new Promise(ok => ocupa.stdout.once('data', ok));
      try {
        fs.rmSync(path.join(dir, 'dialogos.txt'), { force: true });
        spawnSync(path.join(dir, 'prueba.exe'), ['--di-si'], { timeout: 60000 });
        const d = fs.readFileSync(path.join(dir, 'dialogos.txt'), 'utf16le').split('\n@@\n').filter(Boolean);
        R.eq('E5 si algo no se pudo borrar, un segundo aviso dice que carpeta quedo', [d.length, nombradas(d[1] || '', { ruta: n => path.join(dir, 'current', n) })], [2, [FALSOS[0]]]);
        R.check('E6 y lo dice sin rodeos', /No se pudo borrar todo/.test(d[1] || ''), d[1]);
      } finally { ocupa.kill(); await new Promise(ok => ocupa.exitCode !== null || ocupa.signalCode ? ok() : ocupa.once('exit', ok)); }
    } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
  }
})().catch(e => { console.error(e); R.check('sin errores', false, String(e && e.stack)); }).then(() => process.exit(R.finalizar()));
