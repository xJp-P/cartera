// tests/tareas-del-dia.js — LO QUE LA APP HACE SOLA PORQUE PASO EL TIEMPO (2026-12-24, Bug #112), contra el server REAL.
//
// Las cuotas automaticas de los prestamos de solo intereses (siempre 3 por venir) y la auto-mora colgaban de la
// lectura de los pagos: leer escribia, y que un prestamo estuviera al dia dependia de que algo lo hubiera leido. Con
// la app abierta de un dia para otro, un abono hecho antes de recargar le recalculaba a la cuota que vencio anoche su
// interes con el capital nuevo. Ahora son una tarea aparte (backend/db/housekeeping.js) con momentos fijos: al abrir,
// con la primera peticion de cada dia y despues de cada movimiento. Lo que esta suite fija:
//
//   A. Leer solo lee: ninguna lectura escribe, ni con trabajo atrasado en la base.
//   B. El primer movimiento del dia da lo MISMO que si antes se hubiera recargado, en cada tipo de movimiento.
//   C. Despues de cualquier movimiento el prestamo ya queda al dia, sin leer nada: secuencias al azar con semilla fija.
//   D. Pagar por adelantado todas las cuotas, seguidas: siempre quedan 3 y el prestamo no se cierra debiendo el capital.
//   E. Deshacer: devuelve el prestamo byte a byte y sin aviso falso.
//   F. Un prestamo con un dato roto no impide abrir la app ni registrar movimientos.
//   G. Si la tarea del dia falla a mitad, la siguiente peticion la repite.
//   H. La pantalla: la App real vuelve a pedir sus datos sola cuando cambia el dia, una vez, y lo reintenta si falla.
//
//   ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron tests/tareas-del-dia.js

// ── RELOJ: calendario fijo y movible. `Date.now()` sigue real (ids unicos). ──
const RelojReal = Date;
let INSTANTE = new RelojReal(2026, 7, 1, 12, 0, 0);
global.Date = class extends RelojReal {
  constructor(...a) { if (a.length === 0) super(INSTANTE.getTime()); else super(...a); }
  static now() { return RelojReal.now(); }
};
const ponerDia = (a, m, d, h, min) => { INSTANTE = new RelojReal(a, m - 1, d, h === undefined ? 12 : h, min || 0, 0); };
const pasarDias = n => { INSTANTE = new RelojReal(INSTANTE.getFullYear(), INSTANTE.getMonth(), INSTANTE.getDate() + n, 12, 0, 0); };
const dd = n => String(n).padStart(2, '0');
const hoy = () => { const d = new Date(); return d.getFullYear() + '-' + dd(d.getMonth() + 1) + '-' + dd(d.getDate()); };

const fs   = require('fs');
const path = require('path');
const { Reporter }          = require('./lib/report');
const { copiaDeProduccion } = require('./lib/db');
const { cargarFrontend }    = require('./lib/load-frontend');
const { montarApp, fetchVigilado } = require('./lib/montar-app');
const { REPO }              = require('./lib/paths');
const createApp             = require('../backend/server');
const Database              = require(path.join(REPO, 'node_modules', 'better-sqlite3'));
const R = new Reporter('tareas-del-dia');
const esperar = ms => new Promise(r => setTimeout(r, ms));

// ── Andamiaje ─────────────────────────────────────────────────────────────────
function arrancar(db) {
  return new Promise((ok, mal) => {
    let app; try { app = createApp(db); } catch (e) { return mal(e); }
    const srv = app.listen(0, '127.0.0.1', () => ok({ srv, db, base: 'http://127.0.0.1:' + srv.address().port }));
    srv.on('error', mal);
  });
}
const cerrar = S => new Promise(ok => S.srv.close(() => ok()));
async function pedir(S, metodo, ruta, cuerpo) {
  const r = await fetch(S.base + ruta, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (_) {}
  return { status: r.status, json: j, text: t };
}
const abrirBd = (db, solo, fn) => { const d = new Database(db, solo ? { readonly: true } : {}); try { return fn(d); } finally { d.close(); } };
const leer = (S, fn) => abrirBd(S.db, true, fn), escribir = (S, fn) => abrirBd(S.db, false, fn);
const TABLAS = ['loans', 'payments', 'config', 'activity_log', 'mis_deudas', 'pagos_deudas', 'undo_journal', 'documentos', 'documento_movimientos'];
const foto = S => leer(S, d => JSON.stringify(TABLAS.map(t => d.prepare('SELECT * FROM ' + t + ' ORDER BY rowid').all())));
const agregado = (S, id) => leer(S, d => JSON.stringify([d.prepare('SELECT * FROM loans WHERE id = ?').get(id), d.prepare('SELECT * FROM payments WHERE prestamoId = ? ORDER BY cuotaN, id').all(id)]));
const cuotasDe = (S, id) => leer(S, d => d.prepare("SELECT * FROM payments WHERE prestamoId = ? AND id NOT LIKE '%-ab-%' AND id NOT LIKE '%-ct-%' ORDER BY cuotaN").all(id));
const porVenir = (S, id) => cuotasDe(S, id).filter(p => p.estadoPago === 'Pendiente' && p.fechaPago > hoy()).length;
const LECTURAS = ['/api/loans', '/api/payments', '/api/config', '/api/activity', '/api/activity?todo=1', '/api/debts', '/api/undo', '/api/documentos'];
const leerTodo = async S => { const st = []; for (const u of LECTURAS) st.push((await pedir(S, 'GET', u)).status); return st; };
// Los errores que la app anota en la consola en estas pruebas son buscados: se recogen en vez de ensuciar la salida.
// (Express anota el suyo despues de responder: por eso la espera.)
async function sinConsola(fn) { const real = console.error, dichos = []; console.error = (...a) => dichos.push(a.join(' ')); try { await fn(dichos); await esperar(30); } finally { console.error = real; } return dichos; }

const MOLDE = { cedula: '', telefono: '', moneda: 'COP', trmAcordada: 0, estado: 'Activo', notas: '', frecuencia: 'Mensual', comprasUSD: '', fechaDevolucion: '', gananciaFija: 0 };
async function crear(S, o) {
  const l = Object.assign({}, MOLDE, o); l.montoCOP = l.montoOrigen;
  const r = await pedir(S, 'POST', '/api/loans', l);
  if (r.status !== 201) throw new Error('no se creo el prestamo: ' + r.text);
  return r.json.id;
}
const pagar = (S, p) => pedir(S, 'PUT', '/api/payments/' + p.id, { estadoPago: 'Pagado', fechaRecaudo: hoy(), observaciones: '', montoCOPRecibido: p.cuotaTotal, montoUSDRecibido: 0 });

// La regla, sobre TODA la base: lo que falta por hacer. Vacio = al dia.
function atrasado(S) {
  return leer(S, d => {
    const h = hoy(), out = d.prepare("SELECT id, fechaPago FROM payments WHERE estadoPago = 'Pendiente' AND fechaPago < ?").all(h).map(p => 'sin marcar en mora: ' + p.id + ' ' + p.fechaPago);
    d.prepare("SELECT * FROM loans WHERE estado = 'Activo' AND modalidad = 'Intereses' AND congeladoDesde IS NULL").all().forEach(l => {
      const ps = d.prepare('SELECT * FROM payments WHERE prestamoId = ?').all(l.id);
      const original = l.moneda === 'USD' ? Math.round(l.montoOrigen * l.trmAcordada) : Math.round(l.montoOrigen);
      const debe = original - ps.filter(p => p.estadoPago === 'Pagado').reduce((s, p) => s + p.abonoCapital, 0);
      const n = ps.filter(p => p.id.indexOf('-ab-') === -1 && p.estadoPago === 'Pendiente' && p.fechaPago > h).length;
      if (debe > 0 && n < 3) out.push(l.id + ' solo tiene ' + n + ' por venir');
    });
    return out;
  });
}

(async () => {
  // ── La base de partida: la app se abrio el 1-ago, el dia en que vence la primera cuota de cada prestamo. ──
  const BASE = await arrancar(copiaDeProduccion('tareas-base'));
  const I = await crear(BASE, { nombre: 'ZZ Intereses', montoOrigen: 3000000, tasaMensual: 10, plazoMeses: 0, modalidad: 'Intereses', fechaInicio: '2026-07-01', diaPago: 1 });
  const C = await crear(BASE, { nombre: 'ZZ Capital', montoOrigen: 6000000, tasaMensual: 5, plazoMeses: 6, modalidad: 'Capital + Intereses', fechaInicio: '2026-07-01', diaPago: 1 });
  const V = await crear(BASE, { nombre: 'ZZ Prestamo', montoOrigen: 900000, tasaMensual: 0, plazoMeses: 1, modalidad: 'Prestamo', fechaInicio: '2026-07-01', diaPago: 1, fechaDevolucion: '2026-08-01' });
  const vencen = [I, C, V].map(id => cuotasDe(BASE, id)[0]);
  R.check('0 precondicion: la primera cuota de los tres vence hoy, 1-ago, y sigue Pendiente', vencen.every(p => p.fechaPago === '2026-08-01' && p.estadoPago === 'Pendiente'), vencen.map(p => p.fechaPago + ' ' + p.estadoPago));
  await cerrar(BASE);
  let nCopia = 0;
  const abrirCopia = async () => { const f = BASE.db.replace(/\.db$/, '-' + (++nCopia) + '.db'); fs.copyFileSync(BASE.db, f); return arrancar(f); };

  // ── A ──────────────────────────────────────────────────────────────────────
  R.seccion('A — leer solo lee');
  {
    const S = await abrirCopia();
    await leerTodo(S);
    // Trabajo atrasado puesto a mano, por debajo de la app: un prestamo sin cuotas por venir y una vencida sin marcar.
    escribir(S, d => { d.prepare("DELETE FROM payments WHERE prestamoId = ? AND cuotaN > 1").run(I); d.prepare("UPDATE payments SET fechaPago = '2026-07-15' WHERE id = ?").run(C + '-1'); });
    R.check('A1 anti-vacio: hay trabajo atrasado de las dos clases', atrasado(S).length === 2, atrasado(S));
    const antes = foto(S), st = await leerTodo(S);
    R.check('A2 las ' + LECTURAS.length + ' lecturas responden 200', st.every(x => x === 200), st);
    R.check('A3 y ninguna cambia nada en la base', foto(S) === antes);
    await cerrar(S);
    const S2 = await arrancar(S.db);
    R.eq('A4 volver a abrir la app si lo pone al dia', atrasado(S2), []);
    // Sincronizar rehace un cronograma que falta entero: las cuotas que ya vencieron nacen En Mora, no Pendientes.
    escribir(S2, d => { d.prepare('DELETE FROM payments WHERE prestamoId = ?').run(I); d.prepare("UPDATE loans SET fechaInicio = '2026-04-01' WHERE id = ?").run(I); });
    const rs = await pedir(S2, 'POST', '/api/recalculate', {});
    R.check('A5 Sincronizar tambien', rs.status === 200 && atrasado(S2).length === 0 && cuotasDe(S2, I).filter(p => p.estadoPago === 'En Mora').length === 3, cuotasDe(S2, I).map(p => p.fechaPago + ' ' + p.estadoPago));
    await cerrar(S2);
  }

  // ── B ──────────────────────────────────────────────────────────────────────
  R.seccion('B — el primer movimiento del dia, sin recargar (Bug #112)');
  const cuota = (S, id, n) => cuotasDe(S, id).find(p => p.cuotaN === n);
  const MOVIMIENTOS = [
    ['un abono a capital en solo intereses', S => pedir(S, 'POST', '/api/loans/' + I + '/abono', { monto: 1000000, fecha: hoy(), observaciones: '', recalcMode: 'mantener' })],
    ['cambiar el dia de pago', S => pedir(S, 'POST', '/api/loans/' + I + '/cambiar-dia-pago', { nuevoDia: 20 })],
    ['condonar intereses', S => pedir(S, 'POST', '/api/loans/' + I + '/condonar-intereses', {})],
    ['congelar', S => pedir(S, 'POST', '/api/loans/' + I + '/congelar', { desde: hoy(), perdonar: false })],
    ['editar el prestamo', S => pedir(S, 'PUT', '/api/loans/' + I, Object.assign({}, leer(S, d => d.prepare('SELECT * FROM loans WHERE id = ?').get(I)), { notas: 'una nota' }))],
    ['un pago parcial a la cuota que vencio', S => pedir(S, 'POST', '/api/payments/' + I + '-1/partial', { monto: 100000, fecha: hoy(), observaciones: '' })],
    ['pagar por adelantado la siguiente', S => pagar(S, cuota(S, I, 2))],
    ['liquidar', S => pedir(S, 'POST', '/api/loans/' + I + '/abono', { monto: 3000000, fecha: hoy(), observaciones: '', liquidar: true, intExtra: 0, recalcMode: 'mantener' })],
    ['un abono en capital + intereses', S => pedir(S, 'POST', '/api/loans/' + C + '/abono', { monto: 1000000, fecha: hoy(), observaciones: '', recalcMode: 'mantener' })],
    ['reestructurar', S => pedir(S, 'POST', '/api/loans/' + C + '/reestructurar', { recalcMode: 'modificarPlazo', recalcValor: 10, observaciones: '' })],
    ['un abono en un prestamo sin intereses', S => pedir(S, 'POST', '/api/loans/' + V + '/abono', { monto: 300000, fecha: hoy(), observaciones: '', recalcMode: 'mantener' })],
    ['el cierre forzoso', S => pedir(S, 'POST', '/api/loans/' + C + '/force-close', { motivo: 'x' })],
  ];
  const ID_AB = /-ab-\d+/g;
  const estadoDe = S => leer(S, d => JSON.stringify([I, C, V].map(id => [d.prepare('SELECT * FROM loans WHERE id = ?').get(id),
    d.prepare('SELECT * FROM payments WHERE prestamoId = ? ORDER BY cuotaN, id').all(id).map(p => Object.assign(p, { paidAt: p.paidAt && 'x' }))]))).replace(ID_AB, '-ab-x');
  const distintos = [];
  let cambiaron = 0;
  for (const [nombre, mover] of MOVIMIENTOS) {
    const fin = {}, st = {};
    for (const recargando of [true, false]) {
      ponerDia(2026, 8, 1); const S = await abrirCopia(); await leerTodo(S);     // la app, abierta el 1-ago
      ponerDia(2026, 8, 2, 9);                                                     // amanece: nada se ha recargado
      if (recargando) await leerTodo(S);
      const antes = estadoDe(S), r = await mover(S);
      fin[recargando] = estadoDe(S); st[recargando] = r.status;
      if (!recargando && fin[false] !== antes) cambiaron++;
      await cerrar(S);
    }
    if (fin[true] !== fin[false] || st[true] !== st[false] || st[false] !== 200) distintos.push(nombre + ' (recargando ' + st[true] + ', directo ' + st[false] + ')');
  }
  R.eq('B1 los ' + MOVIMIENTOS.length + ' movimientos dejan los prestamos igual, se haya recargado antes o no', distintos, []);
  R.eq('B2 anti-vacio: los ' + MOVIMIENTOS.length + ' movieron algo', cambiaron, MOVIMIENTOS.length);
  {
    ponerDia(2026, 8, 1); const S = await abrirCopia(); await leerTodo(S);
    ponerDia(2026, 8, 2, 9);
    const ab = await MOVIMIENTOS[0][1](S), c = cuotasDe(S, I);
    R.check('B3 el caso, con sus cifras: la cuota que vencio anoche queda En Mora con sus $300.000 (el abono no se la recalcula)',
      ab.status === 200 && c[0].estadoPago === 'En Mora' && c[0].fechaPago === '2026-08-01' && c[0].interesPeriodo === 300000 && c[0].cuotaTotal === 300000, JSON.stringify(c[0]));
    R.check('B4 y las siguientes cobran el interes del capital que quedo ($200.000)', c.length >= 4 && c.slice(1).every(p => p.interesPeriodo === 200000 && p.estadoPago === 'Pendiente'), c.map(p => p.cuotaN + ' ' + p.fechaPago + ' ' + p.interesPeriodo));
    await cerrar(S);
  }

  // ── C ──────────────────────────────────────────────────────────────────────
  R.seccion('C — despues de cualquier movimiento, al dia sin leer nada');
  {
    const malos = [], escriben = [], cuentas = {};
    for (const semilla of [11, 29, 47]) {
      let s = semilla; const azar = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
      ponerDia(2026, 8, 1); const S = await abrirCopia(); let dias = false;
      for (let i = 0; i < 70; i++) {
        const vivos = leer(S, d => d.prepare("SELECT * FROM loans WHERE estado = 'Activo' ORDER BY id").all()), sola = vivos.filter(l => l.modalidad === 'Intereses');
        const lista = azar() < 0.7 && sola.length ? sola : vivos, l = lista[Math.floor(azar() * lista.length)];
        const c = cuotasDe(S, l.id), pend = c.filter(p => p.estadoPago === 'Pendiente'), mora = c.filter(p => p.estadoPago === 'En Mora'), usd = x => l.moneda === 'USD' ? Math.round(x / l.trmAcordada * 100) / 100 : 0;
        const x = azar(); let que, r;
        if (x < 0.14) { que = 'pasan dias'; pasarDias(1 + Math.floor(azar() * 40)); dias = true; cuentas[que] = (cuentas[que] || 0) + 1; continue; }
        if (x < 0.40 && (mora[0] || pend[0])) { const p = azar() < 0.5 && mora[0] ? mora[0] : pend[0] || mora[0]; que = p.estadoPago === 'En Mora' ? 'pagar una vencida' : 'pagar por adelantado';
          r = await pedir(S, 'PUT', '/api/payments/' + p.id, { estadoPago: 'Pagado', fechaRecaudo: hoy(), observaciones: '', montoCOPRecibido: p.cuotaTotal, montoUSDRecibido: usd(p.cuotaTotal) }); }
        else if (x < 0.50 && pend[0]) { const m = Math.max(1, Math.round(pend[0].cuotaTotal / 3)); que = 'pago parcial'; r = await pedir(S, 'POST', '/api/payments/' + pend[0].id + '/partial', { monto: m, montoUSD: usd(m), fecha: hoy(), observaciones: '' }); }
        else if (x < 0.62) { const m = Math.round(l.montoCOP * (0.05 + azar() * 0.3)); que = 'abono'; r = await pedir(S, 'POST', '/api/loans/' + l.id + '/abono', { monto: m, montoUSD: usd(m), montoCOPRecibido: m, fecha: hoy(), observaciones: '', recalcMode: 'mantener' }); }
        else if (x < 0.68) { const p = c.filter(q => q.estadoPago === 'Pagado').pop(); if (!p) continue; que = 'revertir un pago'; r = await pedir(S, 'PUT', '/api/payments/' + p.id, { estadoPago: 'Pendiente' }); }
        else if (x < 0.74) { que = l.congeladoDesde ? 'descongelar' : 'congelar'; r = await pedir(S, 'POST', '/api/loans/' + l.id + '/' + que, { desde: hoy(), perdonar: azar() < 0.3 }); }
        else if (x < 0.79) { que = 'cambiar el dia'; r = await pedir(S, 'POST', '/api/loans/' + l.id + '/cambiar-dia-pago', { nuevoDia: 1 + Math.floor(azar() * 28) }); }
        else if (x < 0.84) { que = 'editar'; r = await pedir(S, 'PUT', '/api/loans/' + l.id, Object.assign({}, l, { notas: 'n' + i })); }
        else if (x < 0.90) { que = 'crear'; const f = new Date(INSTANTE.getTime()); f.setDate(f.getDate() - Math.floor(azar() * 200)); const fi = f.getFullYear() + '-' + dd(f.getMonth() + 1) + '-' + dd(f.getDate());
          r = await pedir(S, 'POST', '/api/loans', Object.assign({}, MOLDE, { nombre: 'ZZ ' + semilla + ' ' + i, montoOrigen: 1000000, montoCOP: 1000000, tasaMensual: 8, plazoMeses: 0, modalidad: 'Intereses', fechaInicio: fi, diaPago: Math.min(30, f.getDate()), frecuencia: ['Mensual', 'Quincenal', 'Semanal'][Math.floor(azar() * 3)] })); }
        else if (x < 0.93) { que = 'sincronizar'; r = await pedir(S, 'POST', '/api/recalculate', {}); }
        else { const u = leer(S, d => d.prepare("SELECT id FROM undo_journal WHERE estado = 'disponible' ORDER BY rowid DESC LIMIT 1").get()); if (!u) continue; que = 'deshacer'; r = await pedir(S, 'POST', '/api/undo/' + u.id, {}); }
        const bien = r.status < 300; cuentas[que + (bien ? '' : ' (rechazado)')] = (cuentas[que + (bien ? '' : ' (rechazado)')] || 0) + 1;
        if (r.status >= 500) malos.push(semilla + '/' + i + ' ' + que + ' respondio ' + r.status);
        const falta = atrasado(S); if (falta.length) malos.push(semilla + '/' + i + ' ' + hoy() + ' tras ' + que + (dias ? ' (dia nuevo)' : '') + ': ' + falta[0]);
        dias = false;
        if (i % 5 === 0) { const a = foto(S); await leerTodo(S); if (foto(S) !== a) escriben.push(semilla + '/' + i + ' tras ' + que); }
      }
      await cerrar(S);
    }
    R.check('C1 en todos los pasos queda al dia: 3 cuotas por venir en cada solo intereses activo y ninguna vencida sin marcar', malos.length === 0, malos.slice(0, 6).join('\n'));
    R.check('C2 y leer despues no cambia nada', escriben.length === 0, escriben.slice(0, 6).join('\n'));
    const hechos = Object.keys(cuentas).filter(k => !/rechazado/.test(k));
    R.check('C3 anti-vacio: mas de 130 pasos y todas las clases de movimiento se aceptaron alguna vez', hechos.length >= 12 && hechos.reduce((a, k) => a + cuentas[k], 0) > 130, JSON.stringify(cuentas));
  }

  // ── D ──────────────────────────────────────────────────────────────────────
  R.seccion('D — pagar por adelantado, seguido');
  {
    ponerDia(2026, 8, 1); const S = await abrirCopia();
    const habia = cuotasDe(S, I).length, st = [];
    for (let n = 1; n <= habia + 2; n++) st.push((await pagar(S, cuota(S, I, n) || { id: I + '-' + n, cuotaTotal: 0 })).status);
    const l = leer(S, d => d.prepare('SELECT * FROM loans WHERE id = ?').get(I));
    R.check('D1 se pagaron ' + (habia + 2) + ' cuotas seguidas (dos mas de las que habia), sin leer entre una y otra', st.every(x => x === 200), st);
    R.check('D2 el prestamo sigue Activo: el capital se debe entero', l.estado === 'Activo' && l.montoCOP === 3000000, l.estado);
    R.eq('D3 y quedan 3 por venir', porVenir(S, I), 3);
    const n = cuotasDe(S, I);
    R.check('D4 con los numeros de cuota seguidos y su interes de siempre', n.every((p, i) => p.cuotaN === i + 1 && p.interesPeriodo === 300000), n.map(p => p.cuotaN + ':' + p.interesPeriodo).join(' '));
    await cerrar(S);
  }

  // ── E ──────────────────────────────────────────────────────────────────────
  R.seccion('E — deshacer, exacto y sin aviso falso');
  {
    ponerDia(2026, 8, 1); const S = await abrirCopia(), malos = [];
    for (const [nombre, mover] of [['pagar una cuota por adelantado', s => pagar(s, cuota(s, I, 2))], ['un abono a capital', MOVIMIENTOS[0][1]], ['cambiar el dia de pago', MOVIMIENTOS[1][1]], ['editar el prestamo', MOVIMIENTOS[4][1]]]) {
      const antes = agregado(S, I), r = await mover(S), despues = agregado(S, I);
      await leerTodo(S);   // lo que hace la app tras cada movimiento
      const u = await pedir(S, 'POST', '/api/undo/' + (r.json && r.json.undoId), {});
      if (antes === despues) malos.push(nombre + ': no movio nada');
      if (u.status !== 200 || u.json.warning) malos.push(nombre + ': ' + u.status + ' ' + (u.json && u.json.warning));
      if (agregado(S, I) !== antes) malos.push(nombre + ': no volvio igual');
    }
    R.eq('E1 deshacer devuelve el prestamo byte a byte y sin advertencias', malos, []);
    // El aviso de verdad sigue: si entre el movimiento y el deshacer cambio el dia, el estado SI cambio.
    const r = await pagar(S, cuota(S, C, 2));
    ponerDia(2026, 8, 2); const u = await pedir(S, 'POST', '/api/undo/' + r.json.undoId, {});
    R.check('E2 control: si entre medio cambio el dia (y una cuota paso a mora), el aviso si sale', u.status === 200 && !!u.json.warning, u.json);
    R.eq('E3 y lo restaurado queda al dia de hoy', atrasado(S), []);
    await cerrar(S);
  }

  // ── F ──────────────────────────────────────────────────────────────────────
  R.seccion('F — un prestamo con un dato roto no se lleva a los demas');
  {
    ponerDia(2026, 8, 1); const S0 = await abrirCopia(); await cerrar(S0);
    escribir(S0, d => { d.prepare("UPDATE loans SET fechaInicio = 'sin-fecha', fechaBaseCronograma = NULL WHERE id = ?").run(I); d.prepare("DELETE FROM payments WHERE prestamoId = ? AND cuotaN > 2").run(I); });
    let S = null, error = null, otro = null, propio = null, lectura = null;
    const dichos = await sinConsola(async () => {
      try { S = await arrancar(S0.db); } catch (e) { error = e.message; return; }
      lectura = await pedir(S, 'GET', '/api/payments');
      otro = await pagar(S, cuota(S, C, 1));
      propio = await pagar(S, cuota(S, I, 1));
    });
    R.check('F1 la app abre', !!S, error);
    if (S) {
      R.check('F2 los pagos se leen, tambien los de ese prestamo', lectura.status === 200 && lectura.json.some(p => p.prestamoId === I) && lectura.json.some(p => p.prestamoId === C), lectura.text.slice(0, 160));
      R.check('F3 se registra un pago en otro prestamo y en el mismo', otro.status === 200 && propio.status === 200 && cuota(S, C, 1).estadoPago === 'Pagado' && cuota(S, I, 1).estadoPago === 'Pagado', [otro.text.slice(0, 120), propio.text.slice(0, 120)]);
      R.check('F4 sus cuotas se quedan como estaban y el motivo va a la consola', cuotasDe(S, I).length === 2 && dichos.some(t => t.indexOf(I) !== -1 && /Invalid time value/.test(t)), dichos.slice(0, 3));
      await cerrar(S);
    }
  }

  // ── G ──────────────────────────────────────────────────────────────────────
  R.seccion('G — la tarea del dia que falla se repite');
  {
    ponerDia(2026, 8, 1); const S = await abrirCopia(); await leerTodo(S);
    escribir(S, d => d.exec("CREATE TRIGGER falla BEFORE UPDATE ON payments BEGIN SELECT RAISE(ABORT, 'simulado'); END"));
    ponerDia(2026, 8, 2); let r1 = null;
    await sinConsola(async () => { r1 = await pedir(S, 'GET', '/api/payments'); });
    R.check('G1 si no se puede poner al dia, la peticion falla en voz alta (500), no responde con los estados de ayer', r1.status === 500, r1.status);
    escribir(S, d => d.exec('DROP TRIGGER falla'));
    const r2 = await pedir(S, 'GET', '/api/payments');
    R.check('G2 la siguiente peticion lo repite y ya responde al dia', r2.status === 200 && r2.json.find(p => p.id === I + '-1').estadoPago === 'En Mora' && atrasado(S).length === 0, r2.status);
    // Con el disco lleno, SQLite deshace por su cuenta la transaccion ENTERA, no solo lo de la tarea: el movimiento
    // tiene que fallar completo, sin dejar en el Historial algo que no paso.
    escribir(S, d => d.exec("CREATE TRIGGER lleno BEFORE INSERT ON payments BEGIN SELECT RAISE(ROLLBACK, 'simulado'); END"));
    escribir(S, d => d.prepare('DELETE FROM payments WHERE prestamoId = ? AND cuotaN > 4').run(I));   // justo 3 por venir: pagar una obliga a reponerla
    const antes = foto(S); let r3 = null;
    R.eq('G3 precondicion: quedan justo 3 por venir', porVenir(S, I), 3);
    await sinConsola(async () => { r3 = await pagar(S, cuota(S, I, 2)); });
    R.check('G3 si la base deshace el movimiento entero, falla entero: ni el pago, ni el Historial, ni el deshacer', r3.status === 500 && foto(S) === antes, r3.status + (foto(S) === antes ? '' : ' y la base cambio'));
    escribir(S, d => d.exec('DROP TRIGGER lleno'));
    await cerrar(S);
  }

  // ── H ──────────────────────────────────────────────────────────────────────
  R.seccion('H — la pantalla se actualiza sola al cambiar el dia');
  {
    ponerDia(2026, 8, 1); const S = await abrirCopia();
    let fallar = false, retener = null;
    const { fetch: fetchApp, peticiones, quieto } = fetchVigilado(async (u, o) => {
      if (fallar && u === '/api/payments') throw new Error('sin conexion');
      if (retener && u === '/api/payments') await retener.puerta;
      return fetch(S.base + u, o);
    });
    const X = cargarFrontend({ silenciarConsola: true, fetch: fetchApp }).sandbox;
    X.Date = Date;
    const cada = [], oye = {}, quito = [];
    X.setInterval = (f, ms) => { cada.push({ f, ms }); return cada.length; };
    X.clearInterval = id => quito.push(id);
    X.window.addEventListener = (e, f) => { (oye[e] = oye[e] || []).push(f); };
    X.window.removeEventListener = (e, f) => quito.push(f);
    const app = montarApp(X); app.pintar();
    for (let k = 0; k < 500 && !app.el(X.DashView); k++) await esperar(20);
    await quieto();
    const enPantalla = id => { const p = app.el(X.DashView).props.pays.find(q => q.id === id); return p && p.estadoPago; };
    const cargas = () => peticiones.filter(p => p === 'GET /api/payments').length;
    const alMinuto = async () => { cada.forEach(c => c.f()); await quieto(); };
    const alVolver = async () => { (oye.focus || []).forEach(f => f()); await quieto(); };

    R.check('H1 la App real monta y muestra la cuota que vence hoy como Pendiente', enPantalla(I + '-1') === 'Pendiente', enPantalla(I + '-1'));
    R.check('H2 revisa cada minuto y al volver a la ventana', cada.length === 1 && cada[0].ms > 0 && cada[0].ms <= 60000 && (oye.focus || []).length === 1, { cada: cada.map(c => c.ms), focus: (oye.focus || []).length });
    let n = cargas(); await alMinuto(); await alVolver(); ponerDia(2026, 8, 1, 23, 59); await alMinuto();
    R.eq('H3 el mismo dia no vuelve a pedir nada', cargas(), n);
    ponerDia(2026, 8, 2, 0, 1); await alMinuto();
    R.check('H4 pasada la medianoche los pide solo, una vez, y la cuota ya se ve En Mora', cargas() === n + 1 && enPantalla(I + '-1') === 'En Mora', { cargas: cargas() - n, estado: enPantalla(I + '-1') });
    await alMinuto(); await alVolver();
    R.eq('H5 y no lo repite', cargas(), n + 1);
    ponerDia(2026, 8, 3, 8); n = cargas(); await alVolver();
    R.eq('H6 al volver a la ventana otro dia, tambien', cargas(), n + 1);

    ponerDia(2026, 8, 4); n = cargas(); fallar = true; await alMinuto(); fallar = false;
    R.eq('H7 si falla, lo intenta', cargas(), n + 1);
    await alMinuto();
    R.eq('H7 y a la siguiente revision lo vuelve a intentar', cargas(), n + 2);
    await alMinuto();
    R.eq('H7 hasta que sale bien', cargas(), n + 2);

    // Una carga lenta: mientras espera no se piden mas, y si cruza la medianoche cuenta como del dia en que se pidio.
    ponerDia(2026, 8, 5, 23, 59); n = cargas(); let soltar; retener = { puerta: new Promise(ok => { soltar = ok; }) };
    cada[0].f(); await esperar(20); cada[0].f(); (oye.focus || []).forEach(f => f());
    R.eq('H8 mientras una carga esta en camino no se pide otra', cargas(), n + 1);
    ponerDia(2026, 8, 6, 0, 1); soltar(); retener = null; await quieto();
    await alMinuto();
    R.eq('H9 la que se pidio antes de medianoche cuenta como de ayer: se repite', cargas(), n + 2);
    await alMinuto();
    R.eq('H9 una sola vez', cargas(), n + 2);

    quito.length = 0; const antes = cada.length, apagar = X.vigilarDia(() => false, () => Promise.resolve());
    const oyente = oye.focus[oye.focus.length - 1]; apagar();
    R.check('H10 se apaga entera: el reloj y el aviso de la ventana', cada.length === antes + 1 && quito.length === 2 && quito.indexOf(antes + 1) !== -1 && quito.indexOf(oyente) !== -1, quito.length);

    // El mes que muestran la Meta del mes (Resumen) y «Cobrado» (Cobros) es el mes en curso, tambien si cambia con la
    // app abierta; si el usuario eligio otro, se respeta.
    const loans = (await pedir(S, 'GET', '/api/loans')).json, pays = (await pedir(S, 'GET', '/api/payments')).json;
    const mesDe = v => (v.texto().replace(/\s+/g, ' ').match(/(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre) \d{4}/i) || [''])[0].toLowerCase();
    for (const [nombre, Vista, props, antesDe] of [
      ['la Meta del mes', X.V4Meta, { M: X.modeloResumen(loans, pays, '2026-08-31'), onNameClick() {} }, () => {}],
      ['«Cobrado»', X.CobrosView, { loans, deudores: [], acciones: {} }, v => v.el(X.CbvSeg).props.onChange('cobrado')],
    ]) {
      const p = Object.assign({ pays, hoy: '2026-08-31' }, props), v = montarApp(X, Vista, p), vio = [];
      antesDe(v); vio.push(mesDe(v));
      p.hoy = '2026-09-01'; vio.push(mesDe(v));
      v.clic('Mes anterior'); v.clic('Mes anterior'); vio.push(mesDe(v));
      p.hoy = '2026-10-01'; vio.push(mesDe(v));
      R.eq('H11 ' + nombre + ' pasa sola de agosto a septiembre, y si se eligio julio se queda en julio', vio, ['agosto 2026', 'septiembre 2026', 'julio 2026', 'julio 2026']);
    }
    await cerrar(S);
  }

  process.exit(R.finalizar());
})().catch(e => { console.error(e); process.exit(1); });
