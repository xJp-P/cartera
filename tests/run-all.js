// tests/run-all.js — corre TODA la suite de verificacion con un solo comando.
//
//   node tests/run-all.js
//   node tests/run-all.js --solo syntax,hooks-order
//   node tests/run-all.js --actualizar        (regenera los golden master a proposito)
//
// Se auto-relanza bajo `ELECTRON_RUN_AS_NODE` porque better-sqlite3 esta compilado
// para el ABI de Electron y no carga en Node standalone (convencion #5 del proyecto).

const path = require('path');
const { spawnSync, spawn } = require('child_process');

const ELECTRON = path.join(__dirname, '..', 'node_modules', '.bin',
  process.platform === 'win32' ? 'electron.cmd' : 'electron');

// ── Auto-bootstrap al ABI correcto ───────────────────────────────────────────
if (!process.versions.electron) {
  const hijo = spawn(ELECTRON, [__filename, ...process.argv.slice(2)], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  });
  hijo.on('exit', c => process.exit(c === null ? 1 : c));
  hijo.on('error', e => { console.error('No se pudo relanzar bajo Electron:', e.message); process.exit(1); });
  return;
}

// ── Suites ───────────────────────────────────────────────────────────────────
// Orden deliberado: primero lo barato y estatico (falla rapido y con el mensaje
// mas claro), despues lo que arranca servidores y toca BD.
const SUITES = [
  { nombre: 'syntax',        archivo: 'syntax.js',        desc: 'sintaxis de backend, desktop y frontend' },
  { nombre: 'hooks-order',   archivo: 'hooks-order.js',   desc: 'ningun hook bajo un return condicional (Bug #40)' },
  { nombre: 'imports',       archivo: 'imports.js',       desc: 'grafo de modulos: sin huerfanos, sin ciclos, sin imports muertos' },
  { nombre: 'motor-diario',  archivo: 'motor-diario.js',  desc: 'invariantes del devengo de interes diario (motor puro)' },
  { nombre: 'props-dominio', archivo: 'props-dominio.js', desc: 'invariantes de imputacion, saldos y flujo de caja' },
  { nombre: 'pdf-render',    archivo: 'pdf-render.js',    desc: 'estructura de los generadores de PDF (golden master)' },
  { nombre: 'pdf-nativo',    archivo: 'pdf-nativo.js',    desc: 'HTML -> PDF en un proceso Electron real, sin ventanas offscreen (Bug #69)' },
  { nombre: 'e2e-api',       archivo: 'e2e-api.js',       desc: 'todos los endpoints contra el server.js real' },
  { nombre: 'tareas-del-dia', archivo: 'tareas-del-dia.js', desc: 'cuotas automaticas y auto-mora como tarea aparte: leer no escribe, y la pantalla cambia con el dia (Bug #112)' },
  { nombre: 'cascada-cobro', archivo: 'cascada-cobro.js', desc: 'orquestador de cobro en cascada (mora -> abono) contra el server real' },
  { nombre: 'condonacion',   archivo: 'condonacion.js',   desc: 'condonar intereses: la obligacion baja sin mover un peso de caja' },
  { nombre: 'periodo-irregular', archivo: 'periodo-irregular.js', desc: 'cuota transitoria derivada en el motor sobre el capital vivo (3.2.0)' },
  { nombre: 'resumen',       archivo: 'resumen.js',       desc: 'la pestana Resumen: modelo, meta del mes sin cortes, agenda y la vista real (3.4.0)' },
  { nombre: 'operacion',     archivo: 'operacion.js',     desc: 'Cobros, Cartera y el panel del deudor; Cambiar dia contra el backend real (3.5.0)' },
  { nombre: 'deudas',        archivo: 'deudas.js',        desc: 'Mis deudas: la cuenta de cada deuda contra el saldo del backend, y la vista v4' },
  { nombre: 'desarrollador', archivo: 'desarrollador.js', desc: 'Desarrollador: el cable con Electron (preload) y con el backend real, y la vista v4' },
  { nombre: 'modales',       archivo: 'modales.js',       desc: 'los modales v4: la base comun, la confirmacion y los 17 modales con sus clases propias' },
  { nombre: 'arranque',      archivo: 'arranque.js',      desc: 'el arranque v4: la ventana de arranque, la carga dentro de la app, la ventana de novedades y sus textos' },
  { nombre: 'instalador',    archivo: 'instalador.js',    desc: 'que viaja en el instalador: nada repetido y nada que falte (el filtro real de electron-builder)' },
  { nombre: 'desinstalador', archivo: 'desinstalador.js', desc: 'lo unico que borra datos del usuario: que borre la carpeta de la app y nada mas (se compila y se ejecuta)' },
  { nombre: 'calculadora',   archivo: 'calculadora.js',   desc: 'la Calculadora v4: calculos identicos a los de antes y al motor, y la vista nueva' },
  { nombre: 'unificacion',   archivo: 'unificacion.js',   desc: 'unificar prestamos: modal == server == motor, caja intacta, deshacer exacto, la carga y el cierre forzoso' },
  { nombre: 'congelar',      archivo: 'congelar.js',      desc: 'congelar y descongelar: la cuota de cierre fija, sin cuotas ni intereses, deshacer exacto' },
  { nombre: 'liquidar',      archivo: 'liquidar.js',      desc: 'liquidar deuda: lo ya abonado no se pierde ni se cobra dos veces, el capital suma lo prestado' },
  { nombre: 'textos-pdf',    archivo: 'textos-pdf.js',    desc: 'cada frase de los documentos explica su cifra: la cuenta que dice cierra con lo impreso' },
  { nombre: 'documentos',    archivo: 'documentos.js',    desc: 'volver a generar un PDF desde el Historial: la App real contra el server real, y el papel es el mismo' },
];

const args  = process.argv.slice(2);
const iSolo = args.indexOf('--solo');
const filtro = iSolo !== -1 ? String(args[iSolo + 1] || '').split(',').map(s => s.trim()).filter(Boolean) : null;
const extra  = args.filter(a => a.startsWith('--') && a !== '--solo').filter(a => a !== '--solo');

const fs = require('fs');
const aCorrer = SUITES.filter(s => !filtro || filtro.includes(s.nombre));

if (aCorrer.length === 0) {
  console.log(`Ningun suite coincide con --solo ${filtro && filtro.join(',')}`);
  console.log('Disponibles:', SUITES.map(s => s.nombre).join(', '));
  process.exit(1);
}

console.log('='.repeat(70));
console.log('  SUITE DE VERIFICACION — Cartera');
console.log(`  node ${process.versions.node} · electron ${process.versions.electron}`);
console.log('='.repeat(70));

const resultados = [];
let ausentes = 0;

for (const s of aCorrer) {
  const ruta = path.join(__dirname, s.archivo);
  console.log(`\n${'-'.repeat(70)}\n>>> ${s.nombre} — ${s.desc}\n${'-'.repeat(70)}`);

  if (!fs.existsSync(ruta)) {
    // Un suite que falta NO es un exito: se cuenta como fallo.
    console.log(`AUSENTE: no existe ${s.archivo}`);
    resultados.push({ nombre: s.nombre, code: 127, estado: 'AUSENTE' });
    ausentes++;
    continue;
  }

  const r = spawnSync(process.execPath, [ruta, ...extra], {
    stdio: 'inherit',
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  });
  const code = r.status === null ? 1 : r.status;
  resultados.push({ nombre: s.nombre, code, estado: code === 0 ? 'OK' : 'FALLO' });
}

// ── Resumen ──────────────────────────────────────────────────────────────────
console.log(`\n${'='.repeat(70)}\n  RESUMEN\n${'='.repeat(70)}`);
for (const r of resultados) {
  const marca = r.estado === 'OK' ? ' OK  ' : r.estado === 'AUSENTE' ? 'AUSEN' : 'FALLO';
  console.log(`  [${marca}] ${r.nombre}${r.code ? `   (exit ${r.code})` : ''}`);
}

const fallidos = resultados.filter(r => r.code !== 0);
console.log('');
if (fallidos.length === 0) {
  console.log(`  TODO VERDE — ${resultados.length}/${resultados.length} suites.`);
} else {
  console.log(`  ${fallidos.length} de ${resultados.length} suites con problemas: ${fallidos.map(f => f.nombre).join(', ')}`);
  if (ausentes) console.log(`  (${ausentes} suite(s) ausente(s) — un archivo que falta cuenta como fallo, nunca como exito)`);
}
console.log('');
console.log('  Recordatorio: esta suite NO reemplaza cargar la app real en un navegador.');
console.log('  `new Function` valida sintaxis, no ejecucion (Bug #40). Ver tests/README.md.');
console.log('');

process.exit(fallidos.length === 0 ? 0 : 1);
