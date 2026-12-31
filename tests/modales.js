// tests/modales.js — LOS MODALES (rediseño v4): la base comun, la confirmacion y los 18 archivos de modales
// (19 modales: CongelarModal.js trae tambien DescongelarModal, post-4.1.6).
//
// La fase visual de los modales llevo a produccion la base que aprobo el PO sobre el prototipo: fondo
// oscuro con desenfoque, la tarjeta que entra con fundido y escala, campos de 44 px con anillo azul al
// enfocar, selectores en pastilla y botones con color semantico; los montos a cobrar pasan a ser cifras
// neutras. En el prototipo, una hoja armonizaba los estilos EN LINEA de cada modal con selectores de
// atributo; en produccion cada modal lleva sus CLASES PROPIAS. Esta suite fija:
//
//   A. LA BASE (componentes/base.js): `Modal` (fondo, tarjeta, ancho/alto, la X; el fondo NO cierra, QA3),
//      `Fld` (rotulo + campo) y `ABtn` (el tono semantico como clase; apagado = sin onClick), sin estilos
//      en linea.
//   B. LA CONFIRMACION (modales/ConfirmModal.js): sus clases, el tono (peligro / aviso / principal), el
//      cierre solo con sus botones, la casilla que viaja en onConfirm; y que App y Desarrollador
//      la llaman con `tono` (ya no con un color).
//   C. LOS COLORES DE ESTADO DE LA CUOTA (`ST` de componentes/iconos.js): tokens del tema, no hexadecimales.
//   D. LOS 17 MODALES RENDERIZADOS con el fixture, en varios estados sembrados: todos dentro de la
//      tarjeta comun; el titulo con su clase; NINGUN estilo en linea de los que el prototipo armonizaba
//      (tintes y bordes de la paleta vieja, monoespaciada, mayusculas, colores de casillas, botones de
//      relleno de color); cada ABtn con su tono; los montos a cobrar como cifras neutras; los selectores
//      en pastilla; la casilla del interes del mes con su clase propia.
//   E. LA HOJA modales.css: enlazada al final, sin selectores de atributo sobre `style` ni `!important`,
//      cada clase `v4m-` que pinta el codigo con su regla (y ninguna regla sin uso), los valores aprobados
//      (fondo, entrada, 44 px, anillo de foco, botones) y lo que salio de styles.css.
//   I. NINGUNA VENTANA SE CIERRA CON UN CLIC AFUERA NI CON ESCAPE, solo con su boton (regla del PO,
//      2026-12-31): los 19 modales, la busqueda global y el aviso al iniciar (con la App entera), y un
//      barrido de toda capa a pantalla completa, para que una ventana nueva no pueda saltarse la regla.
//
// Se ejecuta:
//   ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron tests/modales.js

const fs   = require('fs');
const path = require('path');
const { Reporter }          = require('./lib/report');
const { copiaDeProduccion } = require('./lib/db');
const { REPO }              = require('./lib/paths');

const R = new Reporter('modales');

// ── RELOJ: calendario CONGELADO, reloj de ids INTACTO (como el resto de las suites del fixture) ──
const RelojReal = Date;
const INSTANTE_FIJO = new RelojReal(2026, 6, 31, 12, 0, 0);
global.Date = class extends RelojReal {
  constructor(...args) { if (args.length === 0) super(INSTANTE_FIJO.getTime()); else super(...args); }
  static now() { return RelojReal.now(); }
};

const createApp = require('../backend/server');
function arrancar(dbPath) {
  return new Promise((resolve, reject) => {
    let app;
    try { app = createApp(dbPath); } catch (e) { return reject(e); }
    const srv = app.listen(0, '127.0.0.1', () => resolve({ srv, base: 'http://127.0.0.1:' + srv.address().port }));
    srv.on('error', reject);
  });
}
const cerrar = S => new Promise(r => S.srv.close(() => r()));
async function traer(S, ruta) {
  const r = await fetch(S.base + ruta);
  if (r.status !== 200) throw new Error('GET ' + ruta + ' ' + r.status);
  return r.json();
}

// ── Arnes de render (el de `operacion`: estado sembrado por posicion) ────────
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
const boton = (arbol, txt) => nodos(arbol, n => n.tag === 'button' && unir(n).indexOf(txt) !== -1)[0];

// El estilo en linea como lo escribe el navegador ("background: rgba(187, 128, 9, 0.08); ..."), para
// buscar en el los mismos patrones que armonizaba el prototipo.
const kebab = k => k.replace(/[A-Z]/g, m => '-' + m.toLowerCase());
const SIN_UNIDAD = new Set(['opacity', 'flex', 'fontWeight', 'zIndex', 'lineHeight', 'flexGrow', 'flexShrink', 'order']);
const valorCss = (k, v) => {
  if (typeof v === 'number' && !SIN_UNIDAD.has(k)) return v + 'px';
  return String(v).replace(/rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\.?[\d.]*)\s*\)/g,
    (m, a, b, c, d) => 'rgba(' + a + ', ' + b + ', ' + c + ', ' + (d.charAt(0) === '.' ? '0' + d : d) + ')');
};
const estiloTexto = st => Object.keys(st || {}).filter(k => st[k] !== undefined && st[k] !== null && st[k] !== false && st[k] !== '')
  .map(k => kebab(k) + ': ' + valorCss(k, st[k]) + ';').join(' ');
// Lo que el prototipo pintaba encima (y que en produccion tiene que venir de una clase de modales.css).
const ARMONIZADOS = [
  ['tinte amarillo viejo', /rgba\(187, 128, 9/], ['tinte verde viejo', /rgba\(63, 185, 80/], ['tinte azul viejo', /rgba\(88, 166, 255/],
  ['tinte rojo viejo', /rgba\(248, 81, 73/], ['borde amarillo fuerte', /border: 1(\.5)?px solid var\(--yellow\)/],
  ['borde azul fuerte', /border: 1(\.5)?px solid var\(--blue\)/], ['borde verde fuerte', /border: 1(\.5)?px solid var\(--green\)/],
  ['borde rojo fuerte', /border: 1(\.5)?px solid var\(--red\)/], ['letra monoespaciada', /font-family: monospace/],
  ['mayusculas en linea', /text-transform: uppercase/], ['color de casilla', /accent-color/],
  ['recuadro rojo del total', /background: var\(--red-bg\).*justify-content: space-between/],
  ['recuadro amarillo del valor del PDF', /background: var\(--yellow-bg\).*border: 1px solid var\(--border\)/],
];
const BOTON_DE_COLOR = /background: (var\(--(green2|green|yellow|blue|red|bg4)\)|#b91c1c|rgb\(185, 28, 28\));/;

// ═════════════════════════════════════════════════════════════════════════════
(async () => {
  const dbPath = copiaDeProduccion('modales');
  const S = await arrancar(dbPath);
  let loans, pays;
  try {
    loans = await traer(S, '/api/loans');
    pays  = await traer(S, '/api/payments');
  } finally { await cerrar(S); }

  const { cargarFrontend } = require('./lib/load-frontend');
  const FE = cargarFrontend({ silenciarConsola: true });
  const X = FE.sandbox;
  X.Date = Date;
  const useStateOrig = X.useState;
  // Monta un componente con su estado sembrado por posicion; devuelve el arbol y los valores iniciales.
  const montar = (Comp, props, estado) => {
    let i = 0; const valores = [];
    X.useState = init => {
      const k = i++;
      const v = (estado && k < estado.length && estado[k] !== undefined) ? estado[k] : (typeof init === 'function' ? init() : init);
      valores.push(v);
      return [v, () => {}];
    };
    try { return { arbol: pintar({ type: Comp, props: props, children: [] }), valores }; }
    finally { X.useState = useStateOrig; }
  };
  const leer = p => fs.readFileSync(path.join(REPO, p), 'utf8');
  const nada = () => {}, prom = () => Promise.resolve(null);

  // Prestamos del fixture para los modales.
  const L = id => loans.filter(l => l.id === id)[0];
  const P = id => pays.filter(p => String(p.prestamoId) === id);
  const reg = p => String(p.id).indexOf('-ab-') === -1 && String(p.id).indexOf('-ct-') === -1;
  const est = (id, e) => P(id).filter(p => reg(p) && p.estadoPago === e).sort((a, b) => a.cuotaN - b.cuotaN);
  const CI = '1773656997026zqmp', INT_MORA = '1773655076017', USD_MORA = '1782151590658w66y', DIARIO = 'fixture-diario-01', CI_AB = '1776205975507jkph';

  // 4.1.4: `AbonoModal` se borro (no tenia entrada desde 2.9.6; el cobro en cascada lo absorbio).
  R.seccion('0 — el arnes ve la base, la confirmacion y los 18 archivos de modales; el fixture trae los casos');
  const MODALES = ['CambiarDiaModal', 'CobroModal', 'CondonarModal', 'ConfirmModal', 'ConfirmUndoModal', 'CongelarModal', 'CorteModal', 'CronogramaPdfModal',
    'DebtModal', 'DebtPayModal', 'DeleteDebtModal', 'LiquidarModal', 'LoanModal', 'PayModal', 'PreflightMoraModal', 'ReciboGeneralModal', 'RestructureModal', 'UnificarModal'];
  // Los modales que viven en el archivo de otro (post-4.1.6: congelar y descongelar van juntos).
  const MODALES_EXTRA = ['DescongelarModal'];
  const archivos = fs.readdirSync(path.join(REPO, 'public/js/modales')).filter(f => /\.js$/.test(f)).map(f => f.replace(/\.js$/, '')).sort();
  R.eq('0 public/js/modales trae exactamente los 18 archivos de modales', archivos, MODALES.slice().sort());
  R.check('0 el arnes ve Modal, Fld, ABtn, ST y los 19 modales', ['Modal', 'Fld', 'ABtn', 'ST'].concat(MODALES, MODALES_EXTRA).every(k => X[k] !== undefined));
  R.check('0 anti-vacio: el fixture trae un C+I con cuotas pendientes, un Intereses con mora, un USD con mora y el credito abierto',
    est(CI, 'Pendiente').length > 0 && est(INT_MORA, 'En Mora').length > 0 && est(USD_MORA, 'En Mora').length > 0 && !!L(DIARIO));
  const conBase = archivos.filter(f => /import \{[^}]*\bModal\b[^}]*\} from '\.\.\/componentes\/base\.js'/.test(leer('public/js/modales/' + f + '.js')));
  R.check('0 17 de los 18 archivos de modales salen de la base comun (la confirmacion arma su propia tarjeta)',
    conBase.length === 17 && conBase.indexOf('ConfirmModal') === -1, conBase);

  // ── A — LA BASE ───────────────────────────────────────────────────────────
  R.seccion('A — la base comun: Modal, Fld y ABtn');
  const hijo = { type: 'p', props: {}, children: ['contenido'] };
  const cierres = [];
  const cerrarM = () => cierres.push(1);
  const m0 = pintar({ type: X.Modal, props: { onClose: cerrarM }, children: [hijo] });
  const mW = pintar({ type: X.Modal, props: { onClose: cerrarM, wide: true, tall: true }, children: [hijo] });
  R.check('A1 el fondo (`v4m-overlay`) envuelve la tarjeta (`v4m-sheet`, role=dialog, aria-modal)',
    clsDe(m0).join(' ') === 'v4m-overlay' && m0.kids.length === 1 && clsDe(m0.kids[0]).join(' ') === 'v4m-sheet' &&
    m0.kids[0].props.role === 'dialog' && m0.kids[0].props['aria-modal'] === 'true');
  R.check('A1 `wide` y `tall` agregan "ancho" y "alto"; sin ellos, ninguno', clsDe(mW.kids[0]).join(' ') === 'v4m-sheet ancho alto' &&
    clsDe(pintar({ type: X.Modal, props: { onClose: cerrarM, wide: true }, children: [] }).kids[0]).join(' ') === 'v4m-sheet ancho' &&
    clsDe(pintar({ type: X.Modal, props: { onClose: cerrarM, tall: true }, children: [] }).kids[0]).join(' ') === 'v4m-sheet alto');
  const xBtn = m0.kids[0].kids[0];
  R.check('A1 la X es un boton `v4m-x` con su rotulo accesible y su icono', xBtn.tag === 'button' && clsDe(xBtn).join(' ') === 'v4m-x' &&
    xBtn.props['aria-label'] === 'Cerrar' && xBtn.props.title === 'Cerrar' && nodos(xBtn, n => n.tag === 'svg').length === 1);
  xBtn.props.onClick();
  R.check('A1 la X cierra (llama a onClose)', cierres.length === 1);
  R.check('A1 el cuerpo (`v4m-body`) trae el contenido', clsDe(m0.kids[0].kids[1]).join(' ') === 'v4m-body' && unir(m0.kids[0].kids[1]) === 'contenido');
  R.check('A2 el fondo NO cierra (QA3): ni el fondo ni la tarjeta tienen onClick', !m0.props.onClick && !m0.kids[0].props.onClick);
  R.check('A2 la base no pinta estilos en linea', nodos(mW, n => !!(n.props && n.props.style)).length === 0);
  const f0 = pintar({ type: X.Fld, props: { label: 'Monto' }, children: [{ type: 'input', props: { className: 'inp' }, children: [] }] });
  R.check('A3 Fld: `v4m-fld` con su rotulo `v4m-fld-l` y luego el campo', clsDe(f0).join(' ') === 'v4m-fld' && clsDe(f0.kids[0]).join(' ') === 'v4m-fld-l' &&
    unir(f0.kids[0]) === 'Monto' && f0.kids[1].tag === 'input' && !f0.props.style && !f0.kids[0].props.style);
  const toques = [];
  const ab = (props) => pintar({ type: X.ABtn, props: Object.assign({ icon: 'check', label: 'Pagado', onClick: () => toques.push(1) }, props), children: [] });
  R.check('A4 ABtn: el tono semantico es su clase (pri, peligro, aviso, info, neutro)',
    ['pri', 'peligro', 'aviso', 'info', 'neutro'].every(t => clsDe(ab({ tono: t })).join(' ') === 'v4m-btn ' + t));
  R.check('A4 sin tono, o con uno desconocido, es neutro (nunca un color suelto)', clsDe(ab({})).join(' ') === 'v4m-btn neutro' &&
    clsDe(ab({ tono: 'var(--green2)' })).join(' ') === 'v4m-btn neutro' && clsDe(ab({ color: 'var(--red)' })).join(' ') === 'v4m-btn neutro');
  const abOn = ab({ tono: 'pri' }), abOff = ab({ tono: 'pri', disabled: true });
  abOn.props.onClick();
  R.check('A4 encendido: su onClick llega; apagado (guarda anti doble-submit): disabled y SIN onClick',
    toques.length === 1 && abOn.props.disabled === false && abOff.props.disabled === true && abOff.props.onClick === undefined);
  R.check('A4 lleva su icono y su rotulo, sin estilos en linea', nodos(abOn, n => n.tag === 'svg').length === 1 && unir(abOn) === 'Pagado' &&
    nodos(abOn, n => !!(n.props && n.props.style)).length === 0);

  // ── B — LA CONFIRMACION ───────────────────────────────────────────────────
  R.seccion('B — la confirmacion: clases, tono, cierre solo con sus botones y casilla');
  const conf = [];
  const cProps = extra => Object.assign({ title: 'Eliminar préstamo', message: 'No se puede deshacer.', okLabel: 'Eliminar',
    onConfirm: c => conf.push(['ok', c]), onCancel: () => conf.push(['no']) }, extra);
  const c0 = montar(X.ConfirmModal, cProps({ tono: 'peligro', detail: '$ 1.000', checkLabel: 'Generar recibo' }), [true]).arbol;
  const tarjeta = c0.kids[0];
  R.check('B1 el fondo `v4m-overlay confirm` y la tarjeta `v4m-sheet v4m-confirm` (alertdialog)',
    clsDe(c0).join(' ') === 'v4m-overlay confirm' && clsDe(tarjeta).join(' ') === 'v4m-sheet v4m-confirm' && tarjeta.props.role === 'alertdialog');
  R.check('B1 titulo, mensaje, detalle y casilla con sus clases', unir(conClase(c0, 'v4m-confirm-t')[0]) === 'Eliminar préstamo' &&
    unir(conClase(c0, 'v4m-confirm-m')[0]) === 'No se puede deshacer.' && unir(conClase(c0, 'v4m-confirm-d')[0]) === '$ 1.000' &&
    conClase(c0, 'v4m-check').length === 1 && nodos(c0, n => !!(n.props && n.props.style)).length === 0);
  const okDe = arbol => boton(arbol, arbol === c0 ? 'Eliminar' : 'Aceptar');
  R.check('B1 el tono: peligro en rojo con el icono de alerta; aviso igual en amarillo; principal (por defecto) con el visto',
    clsDe(okDe(c0)).join(' ') === 'v4m-btn peligro' && clsDe(conClase(c0, 'v4m-confirm-ico')[0]).join(' ') === 'v4m-confirm-ico peligro' &&
    clsDe(boton(montar(X.ConfirmModal, cProps({ tono: 'aviso', okLabel: 'Aceptar' })).arbol, 'Aceptar')).join(' ') === 'v4m-btn aviso' &&
    clsDe(boton(montar(X.ConfirmModal, cProps({ okLabel: 'Aceptar' })).arbol, 'Aceptar')).join(' ') === 'v4m-btn pri' &&
    clsDe(boton(montar(X.ConfirmModal, cProps({ okLabel: 'Aceptar', tono: '#b91c1c' })).arbol, 'Aceptar')).join(' ') === 'v4m-btn pri' &&
    nodos(conClase(montar(X.ConfirmModal, cProps({})).arbol, 'v4m-confirm-ico')[0], n => n.tag === 'path').length === 1);
  R.check('B1 Cancelar es el boton neutro', clsDe(boton(c0, 'Cancelar')).join(' ') === 'v4m-btn neutro');
  okDe(c0).props.onClick();
  boton(c0, 'Cancelar').props.onClick();
  R.eq('B2 Aceptar manda la casilla marcada y Cancelar cancela', conf, [['ok', true], ['no']]);
  R.check('B2 ni el fondo ni la tarjeta escuchan clics: solo se cierra con sus botones', !c0.props.onClick && !tarjeta.props.onClick);
  const app = leer('public/js/app.js'), dev = leer('public/js/vistas/DevView.js');
  const tonos = s => (s.match(/okLabel: ?'[^']+', ?tono: ?'[a-z]+'/g) || []).map(x => x.replace(/\s/g, ''));
  R.eq('B3 App y Desarrollador llaman a la confirmacion con su tono (lo irreversible en rojo)', tonos(app).concat(tonos(dev)),
    ["okLabel:'Crearigual',tono:'aviso'", "okLabel:'GenerarPDF',tono:'pri'", "okLabel:'Eliminar',tono:'peligro'", "okLabel:'Cerrarpréstamo',tono:'peligro'", "okLabel:'Restaurar',tono:'aviso'"]);
  const todoJs = d => fs.readdirSync(path.join(REPO, d)).filter(f => /\.js$/.test(f)).map(f => leer(d + '/' + f)).join('\n');
  const front = [todoJs('public/js'), todoJs('public/js/modales'), todoJs('public/js/componentes'), todoJs('public/js/vistas')].join('\n');
  R.check('B3 nadie le pasa ya un color a la confirmacion (okColor) ni a un ABtn (color)', !/okColor/.test(front) && !/h\(ABtn,\{[^}]*\bcolor:/.test(front));

  // ── C — LOS COLORES DE ESTADO DE LA CUOTA ─────────────────────────────────
  R.seccion('C — los colores de estado de la cuota (ST) salen del tema');
  R.eq('C1 los tres estados con sus tokens y sus marcas', X.ST, {
    'Pagado': { bg: 'var(--good-soft)', color: 'var(--good-text)', bd: 'var(--green-bd)', icon: '✓' },
    'Pendiente': { bg: 'var(--warn-soft)', color: 'var(--warn-text)', bd: 'var(--yellow)', icon: '•' },
    'En Mora': { bg: 'var(--crit-soft)', color: 'var(--crit-text)', bd: 'var(--red-bd)', icon: '!' } });
  R.check('C1 ningun hexadecimal en ST', !/#[0-9a-f]{3,6}/i.test(JSON.stringify(X.ST)));
  const pagoMora = montar(X.PayModal, { pay: est(INT_MORA, 'En Mora')[0], loan: L(INT_MORA), allPays: pays, onMark: prom, onPartial: prom, onClose: nada }).arbol;
  const pildora = nodos(pagoMora, n => n.tag === 'span' && /En Mora$/.test(unir(n)) && n.props.style && n.props.style.borderRadius === 99)[0];
  R.check('C2 el modal de pago pinta la pildora del estado con esos tokens', !!pildora && pildora.props.style.background === 'var(--crit-soft)' &&
    pildora.props.style.color === 'var(--crit-text)' && unir(pildora) === '! En Mora');

  // ── D — LOS 17 MODALES RENDERIZADOS ───────────────────────────────────────
  R.seccion('D — los 19 modales renderizados con el fixture, en varios estados');
  // Congelar (post-4.1.6): el credito de solo intereses congelado el 20-jul, armado en memoria con el
  // espejo del modal (el mismo que la seccion F de tests/congelar.js ata al servidor).
  const planCg = X.cgPlanCongelar(L(INT_MORA), pays, '2026-07-20', false, '2026-07-31');
  const paysCg = pays.filter(p => String(p.prestamoId) !== INT_MORA).concat(planCg.paysN);
  const deuda = { id: 'd1', titulo: 'Compra del carro', acreedor: 'banco popular', concepto: '5% mensual - Cuota inicial', monto_original: 1000000,
    saldo_pendiente: 500000, estado: 'Activa', fecha_creacion: '2026-07-01', total_cargos: 0, total_abonos: 500000 };
  const pend = est(CI, 'Pendiente')[0];
  const prest = id => ({ loan: L(id), pays, onSave: prom, onClose: nada, onRequestLiquidar: nada });
  // Prestamo nuevo: el formulario con su estado inicial, y variantes sembradas sobre el.
  const loanBase = { loan: null, trm: 4000, pays, clientes: [{ nombre: 'Marta Diaz', cedula: '1', telefono: '2' }], onSave: nada, onClose: nada };
  const fIni = montar(X.LoanModal, loanBase).valores[0];
  const conF = cambios => [Object.assign({}, fIni, cambios)];
  // Los clientes como los arma App (`deudores`: nombre + sus prestamos), para el aviso del renombre.
  const clientesApp = Object.values(loans.reduce((a, l) => { (a[l.nombre] = a[l.nombre] || { nombre: l.nombre, loans: [] }).loans.push(l); return a; }, {}));
  const propsRenombre = { loan: loans.filter(l => l.nombre === 'Bruno Salgado')[0], trm: 4000, pays, clientes: clientesApp, onSave: nada, onClose: nada };
  const ESCENAS = [
    ['ConfirmModal', X.ConfirmModal, cProps({ tono: 'peligro', detail: '$ 1.000', checkLabel: 'Generar recibo' })],
    ['ConfirmUndoModal (vieja, con caja)', X.ConfirmUndoModal, { entry: { id: 'u1', descripcion: 'Abono', created_at: '2026-07-01 10:00:00', afecta_caja: 1, scope_tipo: 'loan' }, onConfirm: prom, onClose: nada }],
    ['DeleteDebtModal', X.DeleteDebtModal, { debt: deuda, onConfirm: nada, onClose: nada }],
    ['PreflightMoraModal', X.PreflightMoraModal, { loan: L(CI), cuotas: est(CI, 'Pendiente').slice(0, 2), onMarkMora: prom, onContinue: prom, onCancel: nada }],
    ['DebtModal (nueva, con sugerencias)', X.DebtModal, { debt: null, existingAcreedores: ['Banco Popular', 'Bancolombia'], onSave: prom, onClose: nada }, [true, undefined, 'Ban']],
    ['DebtModal (editar, monto bloqueado)', X.DebtModal, { debt: deuda, existingAcreedores: [], onSave: prom, onClose: nada }, [undefined, undefined, undefined, '5%', 'desc']],
    ['DebtPayModal (abono que excede)', X.DebtPayModal, { debt: deuda, onSave: prom, onClose: nada }, [undefined, undefined, '600000']],
    ['DebtPayModal (cargo)', X.DebtPayModal, { debt: deuda, onSave: prom, onClose: nada }, ['cargo', undefined, '100000']],
    ['DebtPayModal (sin monto)', X.DebtPayModal, { debt: deuda, onSave: prom, onClose: nada }],
    ['PayModal (pendiente)', X.PayModal, { pay: pend, loan: L(CI), allPays: pays, onMark: prom, onPartial: prom, onClose: nada }],
    ['PayModal (parcial, con abono previo)', X.PayModal, { pay: Object.assign({}, pend, { partialPaid: 50000 }), loan: L(CI), allPays: pays, onMark: prom, onPartial: prom, onClose: nada },
      [undefined, undefined, undefined, undefined, undefined, 'parcial', '50000']],
    ['PayModal (USD, completo)', X.PayModal, { pay: est(USD_MORA, 'En Mora')[0], loan: L(USD_MORA), allPays: pays, onMark: prom, onPartial: prom, onClose: nada }],
    ['PayModal (USD, parcial)', X.PayModal, { pay: est(USD_MORA, 'En Mora')[0], loan: L(USD_MORA), allPays: pays, onMark: prom, onPartial: prom, onClose: nada },
      [undefined, undefined, undefined, undefined, undefined, 'parcial', '500000', '120']],
    ['PayModal (detalle de abono)', X.PayModal, { pay: P(CI_AB).filter(p => !reg(p))[0], loan: L(CI_AB), allPays: pays, onMark: prom, onPartial: prom, onClose: nada }],
    ['CobroModal (abono y recalculo)', X.CobroModal, { loan: L(CI), pays, onConfirm: prom, onClose: nada, onRequestLiquidar: nada },
      ['500000', undefined, undefined, undefined, undefined, undefined, true, null, true, true, false, 'mantener', '']],
    ['CobroModal (USD, fallo a mitad)', X.CobroModal, { loan: L(USD_MORA), pays, onConfirm: prom, onClose: nada, onRequestLiquidar: nada },
      [undefined, '500', '2000000', undefined, undefined, undefined, true, { ok: false, error: 'Fallo de prueba', hechos: [{ tipo: 'partial', cuotaN: 3, obligacionCOP: 100000 }] }, true, true, true]],
    ['CobroModal (sobra dinero)', X.CobroModal, { loan: L(INT_MORA), pays, onConfirm: prom, onClose: nada, onRequestLiquidar: nada }, ['999999999']],
    ['CondonarModal', X.CondonarModal, { loan: L(INT_MORA), pays, onConfirm: prom, onClose: nada }],
    ['CondonarModal (credito abierto)', X.CondonarModal, { loan: L(DIARIO), pays, onConfirm: prom, onClose: nada }],
    ['CongelarModal', X.CongelarModal, { loan: L(INT_MORA), pays, hoy: '2026-07-31', onConfirm: prom, onClose: nada }],
    ['CongelarModal (perdonar los dias)', X.CongelarModal, { loan: L(INT_MORA), pays, hoy: '2026-07-31', onConfirm: prom, onClose: nada }, ['2026-07-20', true]],
    ['CongelarModal (C+I, otra fecha)', X.CongelarModal, { loan: L(CI_AB), pays, hoy: '2026-07-31', onConfirm: prom, onClose: nada }, ['2026-07-25']],
    ['CongelarModal (fecha antes del periodo)', X.CongelarModal, { loan: L(INT_MORA), pays, hoy: '2026-07-31', onConfirm: prom, onClose: nada }, ['2026-06-01']],
    ['DescongelarModal', X.DescongelarModal, { loan: planCg.loanN, pays: paysCg, hoy: '2026-07-31', onConfirm: prom, onClose: nada }],
    ['DescongelarModal (primer pago elegido)', X.DescongelarModal, { loan: planCg.loanN, pays: paysCg, hoy: '2026-07-31', onConfirm: prom, onClose: nada }, ['2026-07-31', '2026-09-07']],
    ['CorteModal', X.CorteModal, { loan: L(DIARIO), pays, onSave: prom, onClose: nada }, [undefined, undefined, '100000']],
    ['CorteModal (fecha futura)', X.CorteModal, { loan: L(DIARIO), pays, onSave: prom, onClose: nada }, ['2026-08-15']],
    ['CambiarDiaModal', X.CambiarDiaModal, { loan: L(CI), pays, onReload: nada, onClose: nada }, ['15']],
    ['CambiarDiaModal (registrado)', X.CambiarDiaModal, { loan: L(USD_MORA), pays, onReload: nada, onClose: nada },
      ['15', { nuevoDia: 15, primeraCuota: { fechaPago: '2026-08-15', cuotaTotal: 500000 }, capitalCuota: 300000, prorrateo: 50000, diasReales: 15, moraCount: 1, moraPendiente: 200000, cuotasRecurrentes: 450000 }]],
    ['CronogramaPdfModal', X.CronogramaPdfModal, { loan: L(INT_MORA), pays: P(INT_MORA), onClose: nada }, [true]],
    ['LiquidarModal', X.LiquidarModal, { loan: L(INT_MORA), pays, datosPago: '', onConfirm: prom, onClose: nada }, [true]],
    ['LiquidarModal (USD)', X.LiquidarModal, { loan: L(USD_MORA), pays, datosPago: '', onConfirm: prom, onClose: nada }],
    ['RestructureModal', X.RestructureModal, prest(CI), [undefined, '6']],
    ['RestructureModal (USD, fijar cuota)', X.RestructureModal, prest(USD_MORA), ['fijarCuota', '', '', '300']],
    ['LoanModal (nuevo, sugerencias)', X.LoanModal, loanBase, conF({ nombre: 'Ma' }).concat([true])],
    ['LoanModal (C+I con cronograma)', X.LoanModal, loanBase, conF({ nombre: 'Cliente', montoOrigen: '1000000', modalidad: 'Capital + Intereses', tasaMensual: '5', plazoMeses: '6' })
      .concat([undefined, undefined, undefined, undefined, true])],
    ['LoanModal (primer periodo con gracia)', X.LoanModal, loanBase, conF({ montoOrigen: '1000000', tasaMensual: '5', primerPago: '2026-09-20', primerPagoManual: true })],
    ['LoanModal (USD con compras fraccionadas)', X.LoanModal, loanBase, conF({ moneda: 'USD', montoOrigen: '1000' })
      .concat([undefined, [{ monto: '700', tasa: '4000', totalCOP: '' }, { monto: '200', tasa: '', totalCOP: '' }], true])],
    ['LoanModal (USD, compras que exceden)', X.LoanModal, loanBase, conF({ moneda: 'USD', montoOrigen: '100' })
      .concat([undefined, [{ monto: '700', tasa: '4000', totalCOP: '' }], true])],
    ['LoanModal (Pago Unico)', X.LoanModal, loanBase, conF({ montoOrigen: '1000000', modalidad: 'Pago Unico', fechaDevolucion: '2026-10-01', gananciaInput: '10' })],
    ['LoanModal (credito abierto)', X.LoanModal, loanBase, conF({ montoOrigen: '1000000', modalidad: 'Interes Diario', tasaMensual: '3', fechaInicio: '2026-07-01' })],
    // 4.2.1: el cronograma quedo ABIERTO (se abrio en otra modalidad y luego se cambio a credito abierto).
    ['LoanModal (credito abierto, cronograma abierto)', X.LoanModal, loanBase, conF({ montoOrigen: '1000000', modalidad: 'Interes Diario', tasaMensual: '3', fechaInicio: '2026-07-01' })
      .concat([undefined, undefined, undefined, undefined, true])],
    ['LoanModal (credito abierto en dolares)', X.LoanModal, loanBase, conF({ moneda: 'USD', montoOrigen: '1000', modalidad: 'Interes Diario', tasaMensual: '3', fechaInicio: '2026-07-01' })
      .concat([undefined, undefined, undefined, undefined, true])],
    ['LoanModal (Intereses quincenal)', X.LoanModal, loanBase, conF({ montoOrigen: '1000000', tasaMensual: '4', frecuencia: 'Quincenal',
      primerPago: X.primerPagoRegular(fIni.fechaInicio, 'Quincenal', true) })],   // bloque 5: un quincenal nuevo es de calendario
    ['LoanModal (USD, C+I)', X.LoanModal, loanBase, conF({ moneda: 'USD', montoOrigen: '1000', modalidad: 'Capital + Intereses', tasaMensual: '5', plazoMeses: '6' })],
    ['LoanModal (Prestamo)', X.LoanModal, loanBase, conF({ montoOrigen: '1000000', modalidad: 'Prestamo', tasaMensual: '0', plazoMeses: '1', fechaDevolucion: '2026-10-01' })],
    // 4.2.1: en dolares, la linea en USD de las modalidades de una sola cuota repite su rotulo, no "Cuota mensual".
    ['LoanModal (Prestamo en dolares)', X.LoanModal, loanBase, conF({ moneda: 'USD', montoOrigen: '1000', modalidad: 'Prestamo', tasaMensual: '0', plazoMeses: '1', fechaDevolucion: '2026-10-01' })],
    ['LoanModal (Pago Unico en dolares)', X.LoanModal, loanBase, conF({ moneda: 'USD', montoOrigen: '1000', modalidad: 'Pago Unico', fechaDevolucion: '2026-10-01', gananciaInput: '10' })],
    ['LoanModal (editar con actividad)', X.LoanModal, { loan: L(CI), trm: 4000, pays, clientes: [], onSave: nada, onClose: nada }],
    ['LoanModal (editar credito abierto)', X.LoanModal, { loan: L(DIARIO), trm: 4000, pays, clientes: [], onSave: nada, onClose: nada },
      [undefined, undefined, undefined, undefined, undefined, true]],
    // 4.1.3: corregir el nombre lo corrige en todos los prestamos del cliente; el formulario lo avisa.
    ['LoanModal (renombrar a un cliente de varios prestamos)', X.LoanModal, propsRenombre, conF({ nombre: 'Bruno Salgado Corregido' })],
    ['LoanModal (renombrar al nombre de otro cliente)', X.LoanModal, propsRenombre, conF({ nombre: 'Ana Restrepo' })],
    ['LoanModal (editar sin cambiar el nombre)', X.LoanModal, propsRenombre, conF({ nombre: 'Bruno Salgado' })],
    ['UnificarModal', X.UnificarModal, { deudor: 'Bruno Salgado', hoy: '2026-07-31', pays, onClose: nada, onPropuesta: nada, onConfirmar: prom,
      loans: loans.filter(l => l.nombre === 'Bruno Salgado' && l.estado === 'Activo') }],
    // El recibo general (post-4.0.0, punto 4): sin marcar, con un credito marcado y en dolares.
    ['ReciboGeneralModal', X.ReciboGeneralModal, { deudor: 'Bruno Salgado', hoy: '2026-07-31', pays, onClose: nada, onGenerar: nada,
      loans: loans.filter(l => l.nombre === 'Bruno Salgado') }, [{}]],
    ['ReciboGeneralModal (un credito marcado)', X.ReciboGeneralModal, { deudor: 'Bruno Salgado', hoy: '2026-07-31', pays, onClose: nada, onGenerar: nada,
      loans: loans.filter(l => l.nombre === 'Bruno Salgado') }, [{ [loans.filter(l => l.nombre === 'Bruno Salgado' && l.estado === 'Activo')[0].id]: true }]],
    ['ReciboGeneralModal (dolares)', X.ReciboGeneralModal, { deudor: 'Gabriela Rios', hoy: '2026-07-31', pays, onClose: nada, onGenerar: nada,
      loans: loans.filter(l => l.nombre === 'Gabriela Rios') }, [{}]],
  ];
  const vistos = new Set(), errores = [], armonizados = [], botonesColor = [], abtnSinTono = [];
  const arboles = {};
  for (const [nom, Comp, props, estado] of ESCENAS) {
    let v;
    try { v = montar(Comp, props, estado).arbol; } catch (e) { errores.push(nom + ': ' + e.message); continue; }
    arboles[nom] = v;
    vistos.add(nom.replace(/ \(.*$/, ''));
    nodos(v, n => !!(n.props && n.props.style)).forEach(n => {
      const t = estiloTexto(n.props.style);
      ARMONIZADOS.forEach(([q, re]) => { if (re.test(t)) armonizados.push(nom + ' · ' + q + ' · ' + n.tag + ' [' + t.slice(0, 90) + ']'); });
      if (n.tag === 'button' && BOTON_DE_COLOR.test(t)) botonesColor.push(nom + ' · ' + unir(n).slice(0, 30) + ' [' + t.slice(0, 80) + ']');
    });
    conClase(v, 'v4m-btn').forEach(b => { if (clsDe(b).length !== 2) abtnSinTono.push(nom + ' · ' + unir(b)); });
  }
  R.check('D1 las ' + ESCENAS.length + ' escenas se renderizan sin excepciones y cubren los 19 modales', errores.length === 0 && vistos.size === 19, errores.concat([[...vistos].length]));
  R.check('D1 los 15 modales de la base van dentro de la tarjeta comun (y la confirmacion en la suya)',
    Object.entries(arboles).every(([n, a]) => conClase(a, 'v4m-sheet').length === 1 && conClase(a, n.indexOf('ConfirmModal') === 0 ? 'v4m-confirm' : 'v4m-body').length === 1));
  R.check('D2 ningun estilo en linea de los que el prototipo armonizaba (cada uno vive en una clase de modales.css)', armonizados.length === 0, armonizados.slice(0, 15));
  R.check('D2 ANTI-TRIVIAL: el detector reconoce los patrones tal como los escribe el codigo viejo',
    ARMONIZADOS[0][1].test(estiloTexto({ background: 'rgba(187,128,9,.08)' })) && ARMONIZADOS[4][1].test(estiloTexto({ border: '1px solid var(--yellow)' })) &&
    !ARMONIZADOS[4][1].test(estiloTexto({ border: '1px solid var(--yellow-bd)' })) && ARMONIZADOS[8][1].test(estiloTexto({ fontFamily: 'monospace' })) &&
    BOTON_DE_COLOR.test(estiloTexto({ background: 'var(--green2)', color: '#fff' })) && ARMONIZADOS[11][1].test(estiloTexto({ background: 'var(--red-bg)', border: '1px solid var(--red-bd)', display: 'flex', justifyContent: 'space-between' })));
  R.check('D2 ningun boton con relleno de color en linea (el principal es negro/blanco por clase; lo irreversible, rojo por clase)', botonesColor.length === 0, botonesColor);
  R.check('D2 todo ABtn trae su tono como clase', abtnSinTono.length === 0, abtnSinTono);
  const titulos = ['ConfirmUndoModal (vieja, con caja)', 'PreflightMoraModal', 'DebtModal (nueva, con sugerencias)', 'DebtPayModal (cargo)', 'PayModal (pendiente)',
    'PayModal (detalle de abono)', 'CambiarDiaModal', 'CronogramaPdfModal', 'LiquidarModal', 'RestructureModal', 'LoanModal (C+I con cronograma)', 'CorteModal'];
  const primero = a => conClase(a, 'v4m-body')[0].kids[0];
  R.check('D3 el titulo de cada modal (su primer bloque) lleva la clase `v4m-tit` y ya no su tamaño ni su color en linea',
    titulos.every(t => clsDe(primero(arboles[t])).indexOf('v4m-tit') !== -1 &&
      !['fontSize', 'fontWeight', 'color', 'marginBottom'].some(k => primero(arboles[t]).props.style && primero(arboles[t]).props.style[k] !== undefined)),
    titulos.filter(t => clsDe(primero(arboles[t])).indexOf('v4m-tit') === -1));
  // Hallazgo v4 #10: `Modal` nunca dibujo una prop `title`, asi que el formulario de corte abria sin titulo.
  // 4.1.3 — el aviso del renombre (`lm-renombre`): cuantos prestamos mas cambian y si se une a otro cliente.
  const avisoRen = t => { const c = conClase(arboles[t], 'lm-renombre')[0]; return c ? unir(c) : null; };
  const nBruno = loans.filter(l => l.nombre === 'Bruno Salgado').length;
  R.eq('D3 renombrar a un cliente de varios prestamos: el formulario avisa cuantos mas cambian',
    avisoRen('LoanModal (renombrar a un cliente de varios prestamos)'),
    'El nombre también cambiará en sus otros ' + (nBruno - 1) + ' préstamos y en todas sus cuotas, para que siga siendo una sola persona en Cartera.');
  R.check('D3 renombrar al nombre de otro cliente: avisa tambien que sus prestamos quedan juntos',
    (avisoRen('LoanModal (renombrar al nombre de otro cliente)') || '').indexOf('Ya hay un cliente llamado Ana Restrepo: sus préstamos quedarán juntos.') !== -1,
    avisoRen('LoanModal (renombrar al nombre de otro cliente)'));
  R.eq('D3 sin cambiar el nombre no hay aviso', avisoRen('LoanModal (editar sin cambiar el nombre)'), null);
  const corteBody = conClase(arboles['CorteModal'], 'v4m-body')[0].kids;
  R.eq('D3 el formulario de corte abre con su titulo "Registrar corte" y debajo el nombre del deudor',
    [unir(corteBody[0]), unir(corteBody[1])], ['Registrar corte', L(DIARIO).nombre]);
  const tonoDe = (arbol, txt) => clsDe(boton(arbol, txt)).filter(c => c !== 'v4m-btn').join(' ');
  R.eq('D4 cada accion con su tono: pagar (principal), en mora (rojo), pendiente (neutro), parcial (aviso), cobrar, condonar, crear deuda, abono y cargo',
    [tonoDe(arboles['PayModal (pendiente)'], 'Pagado'), tonoDe(arboles['PayModal (pendiente)'], 'En Mora'), tonoDe(arboles['PayModal (USD, completo)'], 'Pendiente'),
      tonoDe(arboles['PayModal (parcial, con abono previo)'], 'Registrar parcial'), tonoDe(arboles['CobroModal (abono y recalculo)'], 'Registrar cobro'),
      tonoDe(arboles['CondonarModal'], 'Condonar'), tonoDe(arboles['DebtModal (nueva, con sugerencias)'], 'Crear deuda'),
      tonoDe(arboles['DebtPayModal (abono que excede)'], 'Registrar abono'), tonoDe(arboles['DebtPayModal (cargo)'], 'Registrar cargo'),
      tonoDe(arboles['DebtPayModal (sin monto)'], 'Registrar abono')],
    ['pri', 'peligro', 'neutro', 'aviso', 'pri', 'aviso', 'pri', 'neutro', 'peligro', 'neutro']);
  // Los montos a cobrar: cifras neutras, no recuadros rojos/amarillos.
  const total = a => conClase(a, 'v4m-total')[0];
  const sinColor = n => !(n.props.style && (n.props.style.color || n.props.style.background || n.props.style.border));
  R.check('D5 Liquidar deuda y Descargar cronograma: el monto a cobrar en un recuadro neutro (`v4m-total`), rotulo y cifra sin color en linea',
    ['LiquidarModal', 'LiquidarModal (USD)', 'CronogramaPdfModal'].every(t => { const n = total(arboles[t]);
      return !!n && sinColor(n) && conClase(n, 'v4m-total-l').length === 1 && sinColor(conClase(n, 'v4m-total-l')[0]) &&
        conClase(n, 'v4m-total-v').length === 1 && sinColor(conClase(n, 'v4m-total-v')[0]) && /^\$\s[\d.]+$/.test(unir(conClase(n, 'v4m-total-v')[0])); }));
  const confLiq = boton(arboles['LiquidarModal'], 'Confirmar liquidación');
  R.check('D5 confirmar la liquidacion es la accion principal (negro/blanco), ya no un boton rojo', clsDe(confLiq).join(' ') === 'btn-primary' &&
    confLiq.props.style.background === undefined && confLiq.props.style.color === undefined && confLiq.props.style.border === '1px solid transparent');
  const enviando = boton(montar(X.LiquidarModal, { loan: L(INT_MORA), pays, datosPago: '', onConfirm: prom, onClose: nada }, [false, true]).arbol, 'Procesando');
  R.check('D5 mientras procesa, el boton se apaga en gris (como antes)', enviando.props.disabled === true && enviando.props.style.background === 'var(--bg3)');
  // Los selectores segmentados.
  const seg = a => conClase(a, 'v4m-seg')[0];
  const opcion = (a, txt) => clsDe(boton(seg(a), txt)).join(' ');
  R.eq('D6 Completo / Parcial y Abono / Cargo en pastilla: la elegida con `on` (el cargo, ademas, en rojo)',
    [opcion(arboles['PayModal (pendiente)'], 'Pago completo'), opcion(arboles['PayModal (pendiente)'], 'Pago parcial'),
      opcion(arboles['PayModal (USD, parcial)'], 'Pago completo'), opcion(arboles['PayModal (USD, parcial)'], 'Pago parcial'),
      opcion(arboles['DebtPayModal (abono que excede)'], 'Abono'), opcion(arboles['DebtPayModal (cargo)'], 'Abono'), opcion(arboles['DebtPayModal (cargo)'], 'Cargo')],
    ['on', '', '', 'on', 'on', '', 'on rojo']);
  R.check('D6 las opciones del selector no pintan fondo ni color en linea', ['PayModal (pendiente)', 'DebtPayModal (cargo)'].every(t =>
    seg(arboles[t]).kids.every(b => !b.props.style.background && !b.props.style.color && !b.props.style.border)) && !seg(arboles['PayModal (pendiente)']).props.style.background);
  // Recuadros y bordes por clase.
  const cls = (t, c) => conClase(arboles[t], c).length;
  R.check('D7 los recuadros de color llegan por clase: aviso (pago parcial, campos bloqueados), bien (ya abonado), info (como se aplica)',
    cls('PayModal (parcial, con abono previo)', 'v4m-caja-aviso') === 1 && cls('PayModal (parcial, con abono previo)', 'v4m-caja-bien') === 1 &&
    cls('LoanModal (editar con actividad)', 'v4m-caja-aviso') === 1 && cls('RestructureModal', 'v4m-caja-info') === 1 &&
    cls('ConfirmUndoModal (vieja, con caja)', 'v4m-caja-aviso') === 1 && cls('ConfirmUndoModal (vieja, con caja)', 'v4m-caja-peligro') === 1);
  R.check('D7 los grupos de opciones son neutros (`v4m-grupo`) y la elegida se tiñe por clase',
    cls('RestructureModal', 'v4m-grupo') === 1 &&
    cls('LoanModal (primer periodo con gracia)', 'v4m-grupo') === 1 && cls('LoanModal (primer periodo con gracia)', 'v4m-elegida-info') === 1 &&
    cls('LoanModal (Pago Unico)', 'v4m-grupo') === 1 && cls('LoanModal (Pago Unico)', 'v4m-elegida-bien') === 1);
  const campos = (t, c) => nodos(arboles[t], n => n.tag === 'input' && clsDe(n).indexOf('inp') !== -1 && clsDe(n).indexOf(c) !== -1).length;
  R.check('D7 los campos con borde de color lo traen por clase (inp + v4m-b-*)',
    campos('PayModal (USD, parcial)', 'v4m-b-aviso') === 1 && campos('PayModal (USD, parcial)', 'v4m-b-info') === 1 &&
    campos('PayModal (USD, completo)', 'v4m-b-aviso') === 1 && campos('DebtPayModal (abono que excede)', 'v4m-b-peligro') === 1 &&
    campos('DebtPayModal (cargo)', 'v4m-b-peligro') === 0);
  R.check('D7 los botones de bloque con borde de color tambien (reestructurar, corte, marcar en mora)',
    clsDe(boton(arboles['RestructureModal'], 'Aplicar')).join(' ') === 'btn-primary v4m-b-info' &&
    clsDe(boton(arboles['CorteModal'], 'Registrar corte')).join(' ') === 'btn-primary v4m-b-bien' &&
    clsDe(boton(arboles['PreflightMoraModal'], 'Marcar en Mora')).join(' ') === 'btn-primary v4m-b-aviso');
  R.check('D7 lo irreversible en rojo por clase (eliminar deuda) y los botones de forma propia con su respuesta al toque',
    clsDe(boton(arboles['DeleteDebtModal'], 'Eliminar')).join(' ') === 'v4m-rojo v4m-pulsa' &&
    ['DeleteDebtModal', 'CobroModal (abono y recalculo)', 'CondonarModal', 'ConfirmUndoModal (vieja, con caja)', 'PreflightMoraModal']
      .every(t => clsDe(boton(arboles[t], 'Cancelar')).indexOf('v4m-pulsa') !== -1));
  const cerrarDia = boton(arboles['CambiarDiaModal (registrado)'], 'Cerrar');
  R.check('D7 el comprobante de Cambiar dia cierra con el boton principal, sin el verde en linea',
    !!cerrarDia && clsDe(cerrarDia).join(' ') === 'btn-primary' && !cerrarDia.props.style);
  R.check('D7 el pie de la tabla del cobro, las filas del cronograma tentativo y las cifras en Inter (sin monoespaciada)',
    cls('CobroModal (abono y recalculo)', 'v4m-pie') === 1 && cls('LoanModal (C+I con cronograma)', 'v4m-crono-th') === 1 &&
    cls('LoanModal (C+I con cronograma)', 'v4m-crono-tr') === 6 && cls('DebtPayModal (abono que excede)', 'v4m-num') === 1 &&
    cls('LoanModal (C+I con cronograma)', 'v4m-num') === 1 && cls('DebtPayModal (cargo)', 'v4m-mayus') === 1);
  // La casilla del interes del mes (componentes/CheckInteresMes.js): marcarla no cambia el borde.
  // La de la condonacion (`lqm-cond`, 2026-12-10) usa la misma caja; aqui se mira la del interes del mes.
  const casilla = a => conClase(a, 'v4m-casilla').filter(n => clsDe(n).indexOf('lqm-cond') === -1)[0];
  const liqSin = montar(X.LiquidarModal, { loan: L(INT_MORA), pays, datosPago: '', onConfirm: prom, onClose: nada }, [false]).arbol;
  R.check('D8 la casilla del interes del mes lleva `v4m-casilla`, marcada o no, sin fondo ni borde en linea',
    !!casilla(arboles['LiquidarModal']) && !!casilla(liqSin) && !!casilla(arboles['CronogramaPdfModal']) &&
    [casilla(arboles['LiquidarModal']), casilla(liqSin)].every(n => !n.props.style.background && !n.props.style.border) &&
    nodos(casilla(arboles['LiquidarModal']), n => n.tag === 'input')[0].props.checked === true);
  R.check('D8 la compra fraccionada de dolares (Prestamo) usa la misma casilla', cls('LoanModal (USD con compras fraccionadas)', 'v4m-casilla') === 1);
  const fuenteCasilla = leer('public/js/componentes/CheckInteresMes.js');
  R.check('D8 la casilla del periodo irregular y sus atajos tambien (estatico: el fixture no trae ese periodo en curso)',
    (fuenteCasilla.match(/className:'v4m-casilla'/g) || []).length === 2 && /className:activo\?'v4m-b-aviso':''/.test(fuenteCasilla) &&
    !/accentColor|'var\(--yellow\)':'var\(--border\)'/.test(fuenteCasilla));
  // D9 — lo que RINDE el prestamo nuevo (punto 2 post-4.0.0): sale de las MISMAS filas del cronograma tentativo.
  const filaRinde = (t, rot) => nodos(arboles[t], n => n.tag === 'div' && n.kids.length === 2 && n.kids[0].tag === 'span' && unir(n.kids[0]) === rot)[0];
  const pesos = s => +String(s).replace(/[^\d]/g, '');
  const cifraRinde = (t, rot) => { const fr = filaRinde(t, rot); return fr ? pesos(unir(fr.kids[1].kids[0])) : null; };
  const filasTent = nodos(arboles['LoanModal (C+I con cronograma)'], n => clsDe(n).indexOf('v4m-crono-tr') !== -1);
  const sumaCol = i => filasTent.reduce((s, tr) => s + pesos(textos(tr.kids[i])[0]), 0);
  const cuotaCI = Math.round(X.pmt(0.05, 6, 1000000)), filasCI = X.filasPreview(1000000, 0.05, 6, false, cuotaCI);
  const intCI = filasCI.reduce((s, x) => s + x.interes, 0), totCI = filasCI.reduce((s, x) => s + x.cuota, 0);
  R.check('D9 C+I: "Ganancia en intereses (6 cuotas)" y "Total a recibir" = la suma de las columnas Interés y Valor cuota del cronograma tentativo',
    intCI > 0 && cifraRinde('LoanModal (C+I con cronograma)', 'Ganancia en intereses (6 cuotas)') === intCI && sumaCol(1) === intCI &&
    cifraRinde('LoanModal (C+I con cronograma)', 'Total a recibir (capital + intereses)') === totCI && sumaCol(3) === totCI && totCI - intCI === 1000000,
    [cifraRinde('LoanModal (C+I con cronograma)', 'Ganancia en intereses (6 cuotas)'), intCI, sumaCol(1), totCI, sumaCol(3)]);
  R.check('D9 Intereses (plazo indefinido): un año de cuotas, sin "Total a recibir" (24 quincenas de $ 20.000)',
    cifraRinde('LoanModal (Intereses quincenal)', 'Ganancia en un año (24 cuotas)') === 480000 &&
    !filaRinde('LoanModal (Intereses quincenal)', 'Total a recibir (capital + intereses)'));
  R.check('D9 Pago Unico: la ganancia pactada; credito abierto: el interes de 30 dias; Prestamo (0%): ninguna fila de ganancia',
    cifraRinde('LoanModal (Pago Unico)', 'Ganancia pactada') === 100000 && cifraRinde('LoanModal (credito abierto)', 'Interés de un mes (30 días)') === 30000 &&
    nodos(arboles['LoanModal (Prestamo)'], n => n.tag === 'span' && /Ganancia|Interés de un mes|Total a recibir/.test(unir(n))).length === 0);
  const cuotaU = Math.round(X.pmt(0.05, 6, 4000000)), filasU = X.filasPreview(4000000, 0.05, 6, false, cuotaU);
  const intU = filasU.reduce((s, x) => s + x.interes, 0);
  const usdGan = conClase(filaRinde('LoanModal (USD, C+I)', 'Ganancia en intereses (6 cuotas)') || [], 'dp-usd');
  R.check('D9 en dolares, cada cifra lleva su linea en dolares (gris, a la TRM del prestamo)',
    cifraRinde('LoanModal (USD, C+I)', 'Ganancia en intereses (6 cuotas)') === intU && usdGan.length === 1 &&
    unir(usdGan[0]).replace('US$', 'USD $') === X.copToUsd(intU, 4000), usdGan.map(unir));

  // D10 — el credito abierto no tiene cuotas (4.2.1, reportado por el PO): el resumen decia "Cuota mensual" sobre
  // el interes de UN dia y el cronograma tentativo armaba 12 "cuotas" de ese interes, con abonos a capital
  // negativos y un saldo que crecia. Ahora la cifra se rotula "Interés diario" y no hay cronograma.
  const filaRes = (t, rot) => nodos(arboles[t], n => n.tag === 'div' && n.kids.length === 2 && n.kids[0].tag === 'span' && unir(n.kids[0]) === rot)[0];
  const DIARIOS = ['LoanModal (credito abierto)', 'LoanModal (credito abierto, cronograma abierto)', 'LoanModal (credito abierto en dolares)',
    'LoanModal (editar credito abierto)'];
  const rotCuota = t => nodos(arboles[t], n => n.tag === 'span' && /^Cuota\b/.test(unir(n))).map(unir);
  const botonCrono = t => nodos(arboles[t], n => n.tag === 'button' && /cronograma/i.test(unir(n))).map(unir);
  const fDiaria = filaRes('LoanModal (credito abierto)', 'Interés diario');
  R.check('D10 credito abierto: el resumen rotula «Interés diario» con el interés de un día ($ 1.000 = 1.000.000 x 3% / 30), nunca una cuota',
    !!fDiaria && pesos(unir(fDiaria.kids[1])) === 1000 && DIARIOS.every(t => rotCuota(t).length === 0), DIARIOS.map(rotCuota));
  R.check('D10 credito abierto: sin el boton «Ver cronograma tentativo» ni filas de cronograma, aunque el cronograma hubiera quedado abierto',
    DIARIOS.every(t => botonCrono(t).length === 0 && cls(t, 'v4m-crono-tr') === 0 && cls(t, 'v4m-crono-th') === 0),
    DIARIOS.map(t => [botonCrono(t), cls(t, 'v4m-crono-tr')]));
  const fDiariaUSD = filaRes('LoanModal (credito abierto en dolares)', 'Interés diario en USD');
  const ld = L(DIARIO), fEd = filaRes('LoanModal (editar credito abierto)', 'Interés diario');
  R.check('D10 al EDITAR un credito abierto del fixture, el mismo resumen: «Interés diario» = capital x tasa / 30',
    ld.modalidad === 'Interes Diario' && !!fEd && pesos(unir(fEd.kids[1])) === Math.round(Math.round(+ld.montoOrigen) * (+ld.tasaMensual) / 100 / 30),
    fEd && [unir(fEd.kids[1]), ld.montoOrigen, ld.tasaMensual]);
  R.check('D10 en dolares: «Interés diario en USD» (USD 1.000 a TRM 4.000 al 3% = $ 4.000 al día = USD 1.00)',
    !!fDiariaUSD && unir(fDiariaUSD.kids[1]).indexOf('1.00') !== -1 && pesos(unir(filaRes('LoanModal (credito abierto en dolares)', 'Interés diario').kids[1])) === 4000,
    fDiariaUSD && unir(fDiariaUSD.kids[1]));
  R.check('D10 ANTI-TRIVIAL: las modalidades con cuotas conservan su rotulo y su cronograma',
    !!filaRes('LoanModal (C+I con cronograma)', 'Cuota mensual') && botonCrono('LoanModal (C+I con cronograma)').length === 1 &&
    cls('LoanModal (C+I con cronograma)', 'v4m-crono-tr') === 6 && !!filaRes('LoanModal (USD, C+I)', 'Cuota mensual en USD') &&
    botonCrono('LoanModal (Intereses quincenal)').length === 1);

  // D11 — en dolares, Prestamo sin interes y Pago unico no tienen cuota mensual (4.2.1): su linea en USD
  // repite el rotulo de su cifra en pesos ("Monto a devolver", "Total a cobrar"), con el mismo valor.
  const UNA_CUOTA = [['LoanModal (Prestamo en dolares)', 'Monto a devolver', 4000000, '1,000.00'],
    ['LoanModal (Pago Unico en dolares)', 'Total a cobrar (capital + ganancia)', 4400000, '1,100.00']];
  const rotUSD = t => nodos(arboles[t], n => n.tag === 'span' && / en USD$/.test(unir(n))).map(unir);
  R.check('D11 en dolares: «Monto a devolver en USD» (USD 1,000.00) y «Total a cobrar en USD» (USD 1,100.00 = capital + 10%), sin «Cuota mensual en USD»',
    UNA_CUOTA.every(([t, rot, cop, usd]) => {
      const fP = filaRes(t, rot), fU = filaRes(t, rot.replace(/ \(.*\)$/, '') + ' en USD');
      return !!fP && pesos(unir(fP.kids[1])) === cop && !!fU && unir(fU.kids[1]).indexOf(usd) !== -1 && rotCuota(t).length === 0;
    }), UNA_CUOTA.map(([t]) => [rotUSD(t), rotCuota(t)]));
  R.check('D11 ANTI-TRIVIAL: Capital + intereses en dolares conserva «Cuota mensual en USD»',
    rotUSD('LoanModal (USD, C+I)').length === 1 && rotUSD('LoanModal (USD, C+I)')[0] === 'Cuota mensual en USD');

  // ── E — LA HOJA modales.css ───────────────────────────────────────────────
  R.seccion('E — modales.css: orden, sin selectores de atributo, cada clase con su regla, valores aprobados');
  const crudo = leer('public/css/modales.css');
  const mcss = crudo.replace(/\/\*[\s\S]*?\*\//g, '');
  const mc = mcss.replace(/\s+/g, ' ');
  const scss = leer('public/css/styles.css').replace(/\/\*[\s\S]*?\*\//g, '');
  // Detras solo va arranque.css (las novedades usan la ventana de los modales; la vigila tests/arranque.js).
  R.check('E1 index.html carga modales.css despues de dev.css, y detras solo la hoja del arranque',
    /href="\/css\/dev\.css">\s*<link[^>]*href="\/css\/modales\.css">\s*<link[^>]*href="\/css\/arranque\.css">\s*<\/head>/.test(leer('public/index.html')));
  R.check('E2 ninguna regla mira el atributo `style` (eso era solo del prototipo)', !/\[style/.test(mcss));
  R.check('E2 sin `!important`: nada pelea contra estilos en linea', mcss.indexOf('!important') === -1);
  const fuentesV4m = ['public/js/componentes/base.js', 'public/js/componentes/CheckInteresMes.js'].concat(archivos.map(f => 'public/js/modales/' + f + '.js')).map(leer).join('\n');
  const usadas = Array.from(new Set(fuentesV4m.match(/v4m-[a-z0-9-]+/g) || []));
  const reglas = Array.from(new Set(mcss.match(/\.v4m-[a-z0-9-]+/g) || [])).map(c => c.slice(1));
  const sinRegla = usadas.filter(c => reglas.indexOf(c) === -1), sinUso = reglas.filter(c => usadas.indexOf(c) === -1);
  R.check('E3 cada clase v4m- que pinta el codigo tiene su regla (' + usadas.length + ' clases)', usadas.length >= 35 && sinRegla.length === 0, sinRegla);
  R.check('E3 y ninguna regla v4m- se quedo sin uso', sinUso.length === 0, sinUso);
  R.check('E4 el fondo oscuro desenfocado y la tarjeta que entra con fundido y escala',
    mc.indexOf('background: rgba(0, 0, 0, .62); -webkit-backdrop-filter: blur(8px) saturate(115%); backdrop-filter: blur(8px) saturate(115%); animation: v4m-fondo .22s ease both;') !== -1 &&
    mc.indexOf('@keyframes v4m-entra { from { opacity: 0; transform: translateY(12px) scale(.965); } to { opacity: 1; transform: none; } }') !== -1 &&
    mc.indexOf('animation: v4m-entra .34s var(--ease) both;') !== -1 && /\[data-theme="light"\] \.v4m-overlay, \[data-theme="light"\] \.modal-overlay \{ background: rgba\(24, 24, 20, \.34\); \}/.test(mc));
  R.check('E4 los campos de 44 px con el anillo azul al enfocar', /\.v4m-sheet \.inp, \.modal-panel \.inp \{ min-height: 44px;/.test(mc) &&
    mc.indexOf('.v4m-sheet .inp:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); background: var(--surface); }') !== -1);
  R.check('E4 el foco y el paso del mouse le ganan al borde de color de un campo (van despues, misma especificidad)',
    mc.indexOf('.v4m-sheet .inp.v4m-b-aviso') !== -1 && mc.indexOf('.v4m-sheet .inp.v4m-b-aviso') < mc.indexOf('.v4m-sheet .inp:hover') &&
    mc.indexOf('.v4m-sheet .inp:hover') < mc.indexOf('.v4m-sheet .inp:focus'));
  R.check('E4 los botones con color semantico: principal negro/blanco, peligro rojo; y el boton de bloque tambien es el principal',
    mc.indexOf('.v4m-btn.pri { background: var(--inverse-bg); color: var(--inverse-ink); }') !== -1 &&
    mc.indexOf('.v4m-btn.peligro { background: var(--crit); color: #fff; }') !== -1 &&
    /\.v4m-sheet \.btn-primary \{ background: var\(--inverse-bg\); color: var\(--inverse-ink\); min-height: 46px;/.test(mc) && mc.indexOf('.v4m-rojo { background: var(--crit); color: #fff; }') !== -1);
  R.check('E4 la pastilla del selector y el monto a cobrar neutro',
    mc.indexOf('.v4m-seg { display: flex; gap: 6px; padding: 3px; background: var(--surface-2); border: 1px solid var(--line); border-radius: 999px; }') !== -1 &&
    mc.indexOf('.v4m-total { background: var(--surface-2); border: 1px solid var(--line-strong); }') !== -1);
  R.check('E4 "reducir movimiento" del sistema apaga la entrada', /@media \(prefers-reduced-motion: reduce\) \{ \.v4m-overlay, \.v4m-sheet, \.modal-overlay, \.modal-panel \{ animation: none; \} \}/.test(mc));
  R.check('E5 styles.css ya no trae la ventana vieja (`.modal-sheet`, `slideUp`, `.modal-overlay`, `.modal-panel`, `.modal-handle`)',
    !/\.modal-(sheet|overlay|panel|handle)\b|slideUp/.test(scss));
  R.check('E5 los dialogos de App (aviso al iniciar y novedades) siguen teniendo su ventana: vive en modales.css',
    /\.modal-overlay \{/.test(mc.replace(/\.v4m-overlay, \.modal-overlay/g, '.modal-overlay')) && mc.indexOf('.modal-panel { padding: 24px 26px; }') !== -1 &&
    mc.indexOf('.modal-handle {') !== -1 && /className:'modal-overlay'/.test(app) && /className:'modal-handle'/.test(app));
  R.check('E5 la animacion fadeIn sigue en styles.css (la usan otras vistas)', /@keyframes fadeIn/.test(scss));
  R.check('E6 nada del prototipo en produccion', ['PROTOTIPO', 'proto-chip', 'v4-forzar', 'v4mVariante', 'v4cVariante'].every(s => crudo.indexOf(s) === -1 && fuentesV4m.indexOf(s) === -1));

  // ── F — EL PAGO EN DOS PARTES DE UNA CUOTA EN DOLARES (4.1.4, bloque 4) ──────
  // El formulario de pago era la otra mitad de la deuda fantasma: en modo parcial rechazaba pagar
  // justo lo que falta cuando el centavo redondeaba hacia arriba; en "Completar" el campo de dolares
  // nacia con los dolares YA recibidos y la caja que se mandaba era la obligacion, no los pesos
  // escritos. Se monta el componente REAL sobre una cuota en dolares del fixture con un abono previo.
  R.seccion('F — pagar en dos partes una cuota en dolares desde el formulario de pago');
  {
    const loanUSD = L(USD_MORA), trm = +loanUSD.trmAcordada;
    const js = x => Math.floor(x + 0.5);
    // La cuota del fixture cae casi en un centavo exacto (400.0014): se arma en memoria una cuota
    // cuyo valor en dolares cae pasado el medio centavo, que es donde el formulario viejo fallaba.
    const cuotaUSD = Object.assign({}, est(USD_MORA, 'En Mora')[0], { cuotaTotal: js(400.0062 * trm) });
    // Un abono previo con el que pagar "lo que falta" se pasaba un peso del restante al convertirlo
    // (el formulario viejo lo rechazaba con su margen de UN peso): asi la prueba no pasa en vacio.
    let u1 = 0;
    for (let c = 100; c < Math.round(cuotaUSD.cuotaTotal / trm * 100) - 100; c++) {
      const f = { cuotaTotal: cuotaUSD.cuotaTotal, partialPaid: js(c / 100 * trm), montoUSDRecibido: c / 100 };
      if (js(X.faltaUSD(f, trm) * trm) > f.cuotaTotal - f.partialPaid + 1) { u1 = c / 100; break; }
    }
    R.check('F0 ANTI-VACIO: hay un abono previo con el que el formulario viejo rechazaba pagar lo que falta', u1 > 0);
    const conAbono = Object.assign({}, cuotaUSD, { partialPaid: js(u1 * trm), montoUSDRecibido: u1 });
    const falta = X.faltaUSD(conAbono, trm);
    const llamadas = [];
    const onPartial = function(){ llamadas.push([].slice.call(arguments)); return Promise.resolve({ ok: true }); };
    const base = { pay: conAbono, loan: loanUSD, allPays: pays, onMark: prom, onPartial: onPartial, onClose: nada };
    // Estado por posicion: fecha, obs, COP recibidos, USD recibidos, recibo, tipo, monto parcial, USD parcial.
    const completo = montar(X.PayModal, base);
    R.eq('F1 "Completar": el campo de dolares nace con lo que falta (no con los dolares ya recibidos)', completo.valores[3], String(falta));
    llamadas.length = 0;
    boton(montar(X.PayModal, base, [undefined, undefined, '400000']).arbol, 'Completar').props.onClick();
    R.eq('F2 "Completar" manda como CAJA los pesos escritos y como dolares lo que falta',
      llamadas.map(a => [a[1], a[4]]), [[400000, falta]]);
    llamadas.length = 0;
    boton(montar(X.PayModal, base, [undefined, undefined, '400000', '10']).arbol, 'Completar').props.onClick();
    R.eq('F3 "Completar" con dolares que no cubren lo que falta no registra nada (avisa que use Pago parcial)', llamadas.length, 0);
    llamadas.length = 0;
    const parcial = montar(X.PayModal, base, [undefined, undefined, undefined, undefined, undefined, 'parcial', String(js(falta * trm)), String(falta)]);
    boton(parcial.arbol, 'Registrar parcial').props.onClick();
    R.eq('F4 en modo parcial, pagar EXACTAMENTE lo que falta en dolares se acepta', llamadas.map(a => a[4]), [falta]);
    R.check('F4 y el formulario avisa que la cuota quedaria completa', unir(parcial.arbol).indexOf('Con este pago la cuota quedaría COMPLETA') !== -1);
    llamadas.length = 0;
    boton(montar(X.PayModal, base, [undefined, undefined, undefined, undefined, undefined, 'parcial', '1000', String(Math.round((falta + 0.02) * 100) / 100)]).arbol, 'Registrar parcial').props.onClick();
    R.eq('F5 en modo parcial, mas dolares de los que faltan se rechaza', llamadas.length, 0);
    // 2026-12-11: el boton "Pagó" emite el recibo del cobro DESPUES de recargar; el formulario le manda
    // la cuota de antes, el estado previo del prestamo (`previoCobro`), la caja y los dolares. Viaja
    // SIEMPRE (2026-12-23, para volver a generarlo desde el Historial); `emitir` dice si la casilla
    // "Generar recibo" estaba marcada (nace desmarcada).
    llamadas.length = 0;
    boton(montar(X.PayModal, base, [undefined, undefined, '400000', undefined, true]).arbol, 'Completar').props.onClick();
    const rec = llamadas.length ? llamadas[0][5] : null;
    const preEsp = X.previoCobro(loanUSD, pays.filter(p => p.prestamoId === loanUSD.id));
    R.check('F6 con "Generar recibo", el pago lleva la cuota de antes, el estado previo, la caja y los dolares',
      !!rec && rec.emitir === true && rec.antes === conAbono && rec.caja === 400000 && rec.usd === falta &&
      JSON.stringify(rec.pre) === JSON.stringify(preEsp), rec && { caja: rec.caja, usd: rec.usd });
    llamadas.length = 0;
    boton(montar(X.PayModal, base, [undefined, undefined, '400000']).arbol, 'Completar').props.onClick();
    const recSin = llamadas.length === 1 && llamadas[0][5];
    R.check('F6 sin la casilla, los mismos datos viajan pero el recibo no se imprime (emitir: false)',
      !!recSin && recSin.emitir === false && JSON.stringify(Object.assign({}, recSin, { emitir: true })) === JSON.stringify(rec), recSin && recSin.emitir);
    const marcas = [];
    const onMark = function(){ marcas.push([].slice.call(arguments)); return Promise.resolve({ ok: true }); };
    const pendiente = est(CI, 'Pendiente')[0];
    const conMarca = { pay: pendiente, loan: L(CI), allPays: pays, onMark: onMark, onPartial: prom, onClose: nada };
    boton(montar(X.PayModal, conMarca, [undefined, undefined, undefined, undefined, true]).arbol, 'Pagado').props.onClick();
    boton(montar(X.PayModal, conMarca, [undefined, undefined, undefined, undefined, true]).arbol, 'En Mora').props.onClick();
    R.check('F7 "Pagado" con la casilla lleva el recibo (la cuota entera como caja); "En Mora" nunca',
      marcas.length === 2 && marcas[0][1] === 'Pagado' && marcas[0][6] && marcas[0][6].antes === pendiente &&
      marcas[0][6].caja === pendiente.cuotaTotal && marcas[1][1] === 'En Mora' && !marcas[1][6], marcas.map(a => [a[1], !!a[6]]));
  }

  // ── G — CONGELAR Y DESCONGELAR: LA VENTANA ES DINAMICA (post-4.1.6, Fase 1) ──────
  // Se montan las dos ventanas REALES. Al cambiar la fecha o elegir cobrar o perdonar los dias del
  // periodo en curso, las cifras y la vista previa se mueven (son lo que hara el servidor: la seccion F
  // de tests/congelar.js ata el espejo a la ruta real). Credito de solo intereses del fixture:
  // 3.000.000 al 10 %, dia 7; la cuota 9 vence el 7-ago y su periodo empezo el 7-jul.
  R.seccion('G — congelar y descongelar: las cifras y la vista previa se mueven con la eleccion');
  {
    const base = { loan: L(INT_MORA), pays, hoy: '2026-07-31', onConfirm: () => Promise.resolve(null), onClose: nada };
    const cobrar31 = montar(X.CongelarModal, base).arbol;                       // hoy: 24 dias corridos
    const cobrar20 = montar(X.CongelarModal, base, ['2026-07-20']).arbol;       // 13 dias
    const perdon20 = montar(X.CongelarModal, base, ['2026-07-20', true]).arbol; // perdonarlos
    const txt = a => unir(a).replace(/ /g, ' ');
    const filasDe = (a, cls) => conClase(a, 'cgm-f').filter(n => clsDe(n).indexOf(cls) !== -1);
    R.check('G1 por defecto se COBRAN los dias corridos: «Cobrarlos: $ 240.000» (24 dias) y la cuota del 7 ago queda en ese valor',
      /Cobrarlos: \$ 240\.000/.test(txt(cobrar31)) && /Los 24 días del período en curso/.test(txt(cobrar31)) &&
      filasDe(cobrar31, 'cierre').length === 1 && /Cierre/.test(unir(filasDe(cobrar31, 'cierre')[0])), txt(cobrar31).slice(0, 400));
    R.check('G2 al mover la fecha al 20-jul la cifra se mueve sola: 13 dias = $ 130.000',
      /Cobrarlos: \$ 130\.000/.test(txt(cobrar20)) && /Los 13 días del período en curso/.test(txt(cobrar20)));
    const res = a => unir(conClase(a, 'cgm-res')[0] || {}).replace(/ /g, ' ');
    R.check('G3 «Así queda»: cobrando, la cuota del 7 ago pasa de $ 300.000 a $ 130.000; perdonando, «se quita»',
      /Cuota del 7 ago.*\$ 300\.000.*→.*\$ 130\.000/.test(res(cobrar20)) && /Cuota del 7 ago.*\$ 300\.000.*se quita/.test(res(perdon20)) && !/130\.000/.test(res(perdon20)),
      [res(cobrar20), res(perdon20)]);
    R.check('G4 la vista previa: cobrando, 1 cuota de cierre y 3 que se quitan; perdonando, ninguna de cierre y 4 que se quitan',
      filasDe(cobrar20, 'cierre').length === 1 && filasDe(cobrar20, 'quita').length === 3 &&
      filasDe(perdon20, 'cierre').length === 0 && filasDe(perdon20, 'quita').length === 4);
    R.check('G4 y lo vencido queda en la vista previa: las 3 mas recientes y «2 cuotas vencidas anteriores · se siguen debiendo»',
      filasDe(cobrar20, 'mora').length === 3 && conClase(cobrar20, 'cgm-mas').some(n => unir(n) === '2 cuotas vencidas anteriores · se siguen debiendo') && /se sigue debiendo/.test(res(cobrar20)));
    // Medido en la app: dentro del cuerpo flexible de la ventana, un bloque con `overflow: hidden` se
    // encogia a 2 px y la vista previa no se veia (el arnes no mide alturas).
    R.check('G4 la vista previa no se encoge dentro de la ventana (`flex: none`)', /\.cgm-crono \{[^}]*flex: none;/.test(leer('public/css/modales.css')));
    const plan = X.cgPlanCongelar(L(INT_MORA), pays, '2026-07-20', false, '2026-07-31');
    R.check('G5 las cifras de la ventana son las del espejo (el plan que el servidor ejecuta)',
      plan.ok && plan.cierre.interes === 130000 && plan.quitadas.length === 3 && res(cobrar20).indexOf('$ ' + plan.capital.toLocaleString('es-CO')) !== -1);
    // El boton manda la decision elegida, con la fecha.
    const env = [];
    const conEnvio = Object.assign({}, base, { onConfirm: (id, body) => { env.push([id, body]); return Promise.resolve(null); } });
    boton(montar(X.CongelarModal, conEnvio, ['2026-07-20', true, 'viaje']).arbol, 'Congelar préstamo').props.onClick();
    R.eq('G6 «Congelar préstamo» envia la fecha, la opcion (perdonar) y el motivo', env, [[INT_MORA, { desde: '2026-07-20', perdonar: true, observaciones: 'viaje' }]]);
    const mal = montar(X.CongelarModal, conEnvio, ['2026-06-01']).arbol;
    const bMal = boton(mal, 'Congelar préstamo');
    R.check('G7 una fecha antes del periodo en curso muestra el mismo aviso del servidor y apaga el boton',
      /Congela desde el 7 de julio de 2026 o después/.test(txt(mal)) && bMal && bMal.props.disabled === true);
    // Descongelar: el credito congelado el 20-jul (cobrando 13 dias), armado en memoria con el espejo.
    const des = montar(X.DescongelarModal, { loan: planCg.loanN, pays: paysCg, hoy: '2026-07-31', onConfirm: prom, onClose: nada }).arbol;
    const desSep = montar(X.DescongelarModal, { loan: planCg.loanN, pays: paysCg, hoy: '2026-07-31', onConfirm: prom, onClose: nada }, ['2026-07-31', '2026-09-07']).arbol;
    R.check('G8 descongelar el 31-jul: el primer pago sugerido es el 7 ago y cobra 7 dias de interes ($ 70.000)',
      /Sugerido: 7 ago 2026/.test(txt(des)) && /Primera cuota \(7 ago\).*\$ 70\.000/.test(res(des)) && /7 días desde el 31 jul/.test(res(des)), res(des));
    R.check('G9 al elegir otro primer pago (7-sep) la cifra se mueve: 38 dias = $ 380.000, y despues cuotas de $ 300.000',
      /Primera cuota \(7 sept?\).*\$ 380\.000/.test(res(desSep)) && /38 días/.test(res(desSep)) && /Después, cada cuota.*\$ 300\.000/.test(res(desSep)), res(desSep));
    R.check('G10 «Lo vencido» son las 5 cuotas en mora ($ 1.500.000), sin sumar la cuota de cierre, que va en su propia linea ($ 130.000)',
      /Lo vencido\s*\$ 1\.500\.000 · se sigue debiendo/.test(res(des)) && /Cuota de cierre \(7 ago\)\s*\$ 130\.000 · se sigue debiendo/.test(res(des)), res(des));
    R.check('G10 la cuota de cierre sigue debiendose en la vista previa (con su franja del congelamiento)',
      conClase(des, 'cgm-f').some(n => clsDe(n).indexOf('cierre') !== -1) && conClase(des, 'cgm-hielo').length === 1);

    // ── El credito abierto (Fase 2): sin cuotas; lo devengado se conserva y el interes deja de correr ──
    // El diario del fixture sin su corte del 31-jul: 1.000.000 al 3% (1.000 por dia), ultimo corte el 16-jul.
    const DIA = 'fixture-diario-01';
    const paysD = pays.filter(p => p.id !== DIA + '-ct-2');
    const baseD = { loan: L(DIA), pays: paysD, hoy: '2026-07-31', onConfirm: () => Promise.resolve(null), onClose: nada };
    const cgD = montar(X.CongelarModal, baseD, ['2026-07-21']).arbol;
    const resD = res(cgD);
    R.check('G11 crédito abierto: «Así queda» dice lo devengado que se conserva (5 días, $ 5.000) y lo que no se cobra hasta hoy (10 días, $ 10.000)',
      /no corre el interés diario/.test(txt(cgD)) && /Devengado hasta el congelamiento \(5 días desde el último corte, el 16 jul\)\$ 5\.000 · se sigue debiendo/.test(resD) &&
      /Del 21 jul a hoy \(10 días congelados: \$ 10\.000 que no se cobran\)\$ 15\.000→\$ 5\.000/.test(resD), resD);
    R.check('G11 sin cuotas: ni «Cobrarlos / Perdonarlos» ni filas de cronograma; la vista previa es la del interés, con su franja',
      !/Perdonarlos/.test(txt(cgD)) && conClase(cgD, 'cgm-f').length === 0 && conClase(cgD, 'cgm-hielo').length === 1 &&
      /Del 16 jul al 21 jul \(5 días × \$ 1\.000, corre\)\$ 5\.000/.test(txt(cgD)), txt(cgD).slice(-500));
    const envD = [];
    boton(montar(X.CongelarModal, Object.assign({}, baseD, { onConfirm: (id, body) => { envD.push([id, body]); return Promise.resolve(null); } }), ['2026-07-21']).arbol, 'Congelar préstamo').props.onClick();
    R.eq('G12 «Congelar préstamo» envía la fecha y perdonar en false (en un crédito abierto lo devengado se conserva)', envD, [[DIA, { desde: '2026-07-21', perdonar: false, observaciones: '' }]]);
    const malD = montar(X.CongelarModal, baseD, ['2026-07-10']).arbol;
    R.check('G12 antes del último corte: el mismo aviso del servidor y el botón apagado',
      /Congela desde el 16 de julio de 2026 o después: ese día se registró el último corte\./.test(txt(malD)) && boton(malD, 'Congelar préstamo').props.disabled === true);
    const planD = X.cgPlanCongelar(L(DIA), paysD, '2026-07-21', false, '2026-07-31');
    const desD = montar(X.DescongelarModal, { loan: planD.loanN, pays: paysD, hoy: '2026-07-31', onConfirm: prom, onClose: nada }).arbol;
    const resDD = res(desD);
    R.check('G13 descongelar el crédito abierto: sin «Primer pago»; estuvo 10 días congelado y desde ese día vuelve a correr $ 1.000 por día',
      planD.ok && !/Primer pago/.test(txt(desD)) && /Estuvo congelado\s*10 días sin interés/.test(resDD) && /Desde el 31 jul \(el interés vuelve a correr\)\$ 1\.000 por día/.test(resDD) &&
      /Devengado por cobrar al 31 jul\s*\$ 5\.000/.test(resDD) && conClase(desD, 'cgm-hielo').length === 1, resDD);
  }

  // ── H — LIQUIDAR DEUDA ─────────────────────────────────────────────────────────
  // La cabecera rotula la modalidad como el resto de la app (hallazgo post-4.1.6 n.o 5): el valor de
  // la BD no lleva tildes («Interes Diario», «Pago Unico»), asi que se pasa por `opModalidad`.
  R.seccion('H — Liquidar deuda: la cabecera, la condonacion en el mismo paso');
  {
    const cab = loan => {
      const a = montar(X.LiquidarModal, { loan, pays, datosPago: '', onConfirm: prom, onClose: nada }).arbol;
      return textos(a).find(t => t.indexOf(loan.nombre + ' • ') === 0) || '';
    };
    const pu = loans.filter(l => l.modalidad === 'Pago Unico')[0];
    R.check('H1 la cabecera dice la modalidad con su rotulo: «Interés diario», «Solo intereses» y «Pago único»',
      / • Interés diario • /.test(cab(L(DIARIO))) && / • Solo intereses • /.test(cab(L(INT_MORA))) && !!pu && / • Pago único/.test(cab(pu)),
      [cab(L(DIARIO)), cab(L(INT_MORA)), pu && cab(pu)]);
    R.check('H1 y nunca el valor interno de la BD', [L(DIARIO), L(INT_MORA), pu].every(l => cab(l).indexOf(l.modalidad) === -1 || l.modalidad === X.opModalidad(l.modalidad)));

    // Un credito abierto se liquida con un corte de cierre (2026-12-10): sin la casilla del mes
    // siguiente, y la ventana dice que pasa al confirmar.
    const tD = unir(montar(X.LiquidarModal, { loan: L(DIARIO), pays, datosPago: '', onConfirm: prom, onClose: nada }).arbol);
    const tI = unir(montar(X.LiquidarModal, { loan: L(INT_MORA), pays, datosPago: '', onConfirm: prom, onClose: nada }).arbol);
    R.check('H2 credito abierto: sin la casilla del interes del mes siguiente', tD.indexOf('Cobrar el') === -1 && tI.indexOf('Cobrar el') !== -1, tD.slice(0, 300));
    R.check('H2 y la ventana dice que se registra un corte de cierre', tD.indexOf('se registra un corte con el interés acumulado') !== -1 &&
      tI.indexOf('se registra un corte') === -1);

    // Condonar en el mismo paso (2026-12-10). El estado por posicion: incluyeProxMes, enviando, pdf,
    // dias, casilla de condonar, monto, cuotas marcadas.
    const hoyM = X.nowStr();
    const moraI = P(INT_MORA).filter(p => reg(p) && p.estadoPago === 'En Mora');
    const L0 = X.computeLiquidacion(L(INT_MORA), pays, { hasta: hoyM });
    const liq = (loan, cond, monto, onConfirm) => montar(X.LiquidarModal, { loan, pays, datosPago: '', onConfirm: onConfirm || prom, onClose: nada },
      [false, false, false, null, cond, monto]).arbol;
    const cerrada = liq(L(INT_MORA), false, '');
    const tC = unir(cerrada);
    R.check('H3 ANTI-VACIO: el credito de solo intereses trae 5 o mas cuotas vencidas de $300.000',
      moraI.length >= 5 && moraI.every(p => Math.round(p.interesPeriodo) === 300000), moraI.length);
    R.check('H3 con cuotas vencidas aparece la casilla, desmarcada, y el total no cambia',
      tC.indexOf('Condonar intereses atrasados') !== -1 && tC.indexOf('Intereses condonados') === -1 && tC.indexOf('¿Cuánto vas a condonar?') === -1 &&
      unir(conClase(cerrada, 'v4m-total-v')[0]) === X.fmt(L0.total));
    const puA = loans.filter(l => l.modalidad === 'Pago Unico' && l.estado === 'Activo')[0];
    const sinMora = loans.filter(l => l.modalidad === 'Capital + Intereses' && l.estado === 'Activo' &&
      !P(l.id).some(p => p.estadoPago === 'En Mora'))[0];
    R.check('H3 sin la casilla en un pago unico y en un credito sin cuotas vencidas',
      !!puA && unir(liq(puA, false, '')).indexOf('Condonar inter') === -1 &&
      (!sinMora || unir(liq(sinMora, false, '')).indexOf('Condonar inter') === -1), [puA && puA.id, sinMora && sinMora.id]);
    let enviado = null;
    const abierta = liq(L(INT_MORA), true, '1.000.000', function () { enviado = Array.prototype.slice.call(arguments); return Promise.resolve(null); });
    const tA = unir(abierta);
    const total = L0.total - 1000000;
    R.check('H3 marcada con $1.000.000: el monto, el reparto y el desglose que lo resta',
      tA.indexOf('¿Cuánto vas a condonar?') !== -1 && tA.indexOf('3 completas') !== -1 && tA.indexOf('1 en parte') !== -1 &&
      conClase(abierta, 'lqm-fila-cond').length === 1 && unir(conClase(abierta, 'lqm-fila-cond')[0]).indexOf('− ' + X.fmt(1000000)) !== -1, tA.slice(0, 900));
    R.eq('H3 el total ya sin lo condonado', unir(conClase(abierta, 'v4m-total-v')[0]), X.fmt(total));
    R.check('H3 cada cuota dice su resultado', (tA.match(/Condonada/g) || []).length === 3 && tA.indexOf('En parte · se cobran ' + X.fmt(200000)) !== -1 &&
      (tA.match(/No se perdona · no le llega el monto/g) || []).length === moraI.length - 4, tA.slice(0, 1600));
    R.check('H3 la casilla marcada se tine (clase `lqm-cond on`)', conClase(abierta, 'lqm-cond').length === 1 && clsDe(conClase(abierta, 'lqm-cond')[0]).indexOf('on') !== -1);
    boton(abierta, 'Confirmar liquidación').props.onClick();
    const ex = enviado && enviado[3];
    R.check('H3 confirmar manda el total que se ve y la condonacion (monto y cuotas marcadas)',
      !!ex && ex.esperado === total && ex.condonar.monto === 1000000 && ex.condonar.cuotas.length === moraI.length &&
      ex.condonacion.condonado === 1000000, ex && { esperado: ex.esperado, condonar: ex.condonar });
    // 2026-12-23 (Bug #108): tambien las cuotas cuyo interes SI entra hoy (la cuarta, lo que quedo, y las
    // que el monto no alcanzo), para que el Paz y salvo las nombre; y la frase nombra las condonadas.
    const ordI = moraI.slice().sort((a, b) => String(a.fechaPago).localeCompare(String(b.fechaPago)) || a.cuotaN - b.cuotaN);
    R.eq('H3 confirmar manda las cuotas cobradas: la cuarta en parte y las que no alcanzo el monto', ex && ex.condonacion.cobradas,
      ordI.slice(3).map((p, i) => ({ n: p.cuotaN, parte: i === 0 })));
    R.check('H3 la frase de lo condonado nombra las cuotas', !!ex && ex.condonacion.sub.indexOf('todo el interés de las cuotas #' + ordI[0].cuotaN) === 0 &&
      ex.condonacion.sub.indexOf('de la cuota #' + ordI[3].cuotaN) !== -1, ex && ex.condonacion.sub);
    // El cable de App (estatico: el arnes no monta App): la peticion lleva lo que la ventana mando, y el
    // Paz y salvo titula con el estado ya condonado y nombra la condonacion aparte.
    const appJs = leer('public/js/app.js');
    R.check('H3 App manda `esperado` y `condonar` al liquidar, y el Paz y salvo usa el estado condonado',
      /cuerpo\.esperado=Math\.round\(liqExtra\.esperado\)/.test(appJs) && /cuerpo\.condonar=liqExtra\.condonar/.test(appJs) &&
      /if\(cn\) pre\.liq=computeLiquidacion\(cn\.loanD,/.test(appJs) && /condonacion:cn\?\{condonado:cn\.condonado,sub:cn\.sub,soloDe:cn\.soloDe,cobradas:cn\.cobradas\}:null/.test(appJs) &&
      /intExtra:intExtra\|\|0,diasProx:\(liqExtra&&liqExtra\.diasProx\)\|\|null,/.test(appJs) &&
      /registrarAbono\(loanId,monto,nowStr\(\),obs,0,true,null,null,undefined,intExtra,0,liqExtra\)/.test(appJs));
    const excede = liq(L(INT_MORA), true, '99.999.999');
    R.check('H3 un monto mayor que lo condonable: el aviso y confirmar apagado',
      unir(excede).indexOf('solo tienen') !== -1 && boton(excede, 'Confirmar liquidación').props.disabled === true);
  }

  // ── I — COMO SE CIERRAN ───────────────────────────────────────────────────
  R.seccion('I — ninguna ventana se cierra con un clic afuera ni con Escape');
  // Lo que cerraria sin pasar por un boton: un clic, un toque o una tecla escuchados en el fondo o en la tarjeta.
  const oye = n => Object.keys((n && n.props) || {}).filter(k => /^on(Click|DoubleClick|Mouse(Down|Up)|Pointer(Down|Up)|Touch|Key|Blur)/.test(k) && typeof n.props[k] === 'function');
  const sueltos = Object.entries(arboles).filter(([, a]) => clsDe(a).indexOf('v4m-overlay') === -1 || oye(a).length || a.kids.length !== 1 || oye(a.kids[0]).length).map(([n]) => n);
  R.check('I1 los 19 modales, en sus ' + Object.keys(arboles).length + ' escenas: ni el fondo ni la tarjeta escuchan', sueltos.length === 0, sueltos);
  const sinSalida = Object.entries(arboles).filter(([, a]) => nodos(a, n => n.tag === 'button' && !n.props.disabled && (n.props['aria-label'] === 'Cerrar' || unir(n) === 'Cancelar') && typeof n.props.onClick === 'function').length === 0).map(([n]) => n);
  R.check('I1 y todos se pueden cerrar con un boton (la × o Cancelar)', sinSalida.length === 0, sinSalida);

  // La App entera: la busqueda global y el aviso al iniciar viven dentro de ella.
  {
    const { montarApp, fetchVigilado } = require('./lib/montar-app');
    const datos = { '/api/loans': loans, '/api/payments': pays, '/api/config': { trm: '4100' } };
    const { fetch: pedirApp, quieto } = fetchVigilado(async u => new Response(JSON.stringify(datos[String(u).split('?')[0]] || []), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const Y = cargarFrontend({ silenciarConsola: true, fetch: pedirApp }).sandbox;
    Y.Date = Date;
    Y.window.electronAPI = Object.assign({}, Y.window.electronAPI, { getStartupErrors: () => Promise.resolve([{ message: 'Aviso de prueba' }]) });
    const app = montarApp(Y);
    app.pintar(); await quieto();
    const conCls = (n, c, r) => { r = r || []; if (n && typeof n === 'object') { if (((n.props || {}).className || '').split(' ').indexOf(c) !== -1) r.push(n); (n.children || []).forEach(x => conCls(x, c, r)); } return r; };
    const capa = c => conCls(app.pintar(), c)[0] || null;
    const aviso = capa('modal-overlay');
    R.check('I2 el aviso al iniciar se abre, y ni el fondo ni la tarjeta escuchan', !!aviso && app.texto().indexOf('Aviso de prueba') !== -1 && oye(aviso).length === 0 && oye(capa('modal-panel')).length === 0, aviso && oye(aviso));
    app.clic('Entendido');
    R.check('I2 lo cierra «Entendido»', !capa('modal-overlay'));
    conCls(app.pintar(), 'mh-btn')[0].props.onClick();
    const busca = capa('gsearch-overlay');
    R.check('I3 la busqueda global se abre, y ni el fondo ni la caja escuchan', !!busca && oye(busca).length === 0 && oye(capa('gsearch-box')).length === 0 && oye(capa('gsearch-input')).length === 0, busca && oye(busca));
    capa('gsearch-input').props.onChange({ target: { value: 'a' } });
    app.clic('Cerrar');
    R.check('I3 la cierra su ×', !capa('gsearch-overlay'));
    conCls(app.pintar(), 'mh-btn')[0].props.onClick();
    R.check('I3 al volver a abrirla empieza vacia', capa('gsearch-input').props.value === '');
    capa('gsearch-input').props.onChange({ target: { value: 'gabriela' } });
    const res = capa('gsearch-item');
    if (res) res.props.onClick();
    R.check('I3 elegir un resultado la cierra', !!res && !capa('gsearch-overlay'));
  }

  // El barrido: toda capa a pantalla completa que declaren las hojas o el codigo, exista hoy o no.
  const hojas = fs.readdirSync(path.join(REPO, 'public/css')).filter(f => /\.css$/.test(f)).map(f => leer('public/css/' + f).replace(/\/\*[\s\S]*?\*\//g, '')).join('\n');
  const capas = new Set();
  (hojas.match(/[^{}]+\{[^{}]*\}/g) || []).forEach(regla => {
    const [sel, cuerpo] = regla.split('{');
    if (/position:\s*fixed/.test(cuerpo) && /inset:\s*0\s*[;}]/.test(cuerpo)) (sel.split(',').map(q => (q.trim().match(/\.([\w-]+)[^.]*$/) || [])[1]).filter(Boolean)).forEach(c => capas.add(c));
  });
  R.eq('I4 las capas a pantalla completa de las hojas (si aparece una nueva: que no se cierre sola, y agregarla aqui)', [...capas].sort(),
    ['gsearch-overlay', 'modal-overlay', 'nv-fondo', 'superpuesto', 'v4a', 'v4m-overlay']);
  const fuentes = ['public/js', 'public/js/modales', 'public/js/componentes', 'public/js/vistas'].reduce((r, d) =>
    r.concat(fs.readdirSync(path.join(REPO, d)).filter(f => /\.js$/.test(f)).map(f => [d + '/' + f, leer(d + '/' + f).replace(/\/\/[^\n]*/g, '')])), []);
  const OYENTE = /\bon(Click|DoubleClick|Mouse(Down|Up)|Pointer(Down|Up)|Touch\w+|Key\w+)\s*:/;
  const conClic = [];
  let vistas = 0;
  fuentes.forEach(([f, s]) => {
    // Las propiedades del elemento: desde su `className` (o su estilo) hasta que cierra la llave que las abrio.
    const revisar = i => { let p = i; while (s[p] !== '{') p--; let k = p, nivel = 0; do { if (s[k] === '{') nivel++; if (s[k] === '}') nivel--; k++; } while (nivel > 0 && k < s.length);
      vistas++; if (OYENTE.test(s.slice(p, k))) conClic.push(f + ': ' + s.slice(p, k).slice(0, 120)); };
    [...capas].forEach(c => { const re = new RegExp("className:\\s*[^,}]*'[^']*(?<![\\w-])" + c + "(?![\\w-])", 'g'); let m; while ((m = re.exec(s))) revisar(m.index); });
    const enLinea = /style:\s*\{\s*position:\s*'fixed',\s*inset:\s*0/g; let m; while ((m = enLinea.exec(s))) revisar(m.index);
  });
  R.check('I4 ninguna de esas capas escucha clics ni teclas (' + vistas + ' en el codigo)', vistas >= 8 && conClic.length === 0, conClic.concat([vistas]));
  // El teclado: el unico que lo escucha es «Novedades», para el Tab y para FRENAR Escape (lo prueba `arranque` D5).
  R.eq('I5 ninguna ventana escucha el teclado, salvo «Novedades»', fuentes.filter(([, s]) => /Escape|['"]key(down|up|press)['"]|onKey(Down|Up|Press)|keyCode/.test(s)).map(([f]) => f), ['public/js/componentes/arranque.js']);

  process.exit(R.finalizar());
})().catch(e => { console.error(e); process.exit(1); });
