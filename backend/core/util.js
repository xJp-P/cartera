// backend/core/util.js — helpers puros compartidos.
//
// Extraidos de `server.js` en la Etapa 2 (A3) del refactor de modularizacion.
// Codigo movido VERBATIM. Ya vivian FUERA del closure `createApp`, asi que
// mudarlos a su propio archivo no cambia su semantica en nada.
//
// Existen como modulo propio porque `db/housekeeping.js` necesita `hoyStr` y los
// routers necesitan `genId`; la alternativa era duplicarlos, que es justo lo que
// este refactor no debe hacer.

// Fecha local (no UTC) en formato YYYY-MM-DD
function hoyStr() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

// Fecha y hora local "YYYY-MM-DD HH:MM:SS" desplazada `dias` dias: el mismo formato que
// escribe SQLite con datetime('now','localtime'), leida del MISMO reloj que `hoyStr`.
// La usa la poda del journal de undo: antes le preguntaba la hora a SQLite, que es el
// unico sitio del backend donde una DECISION dependia de un reloj distinto al de JS
// (y por eso ninguna suite podia fijarlo).
function ahoraLocal(dias) {
  const d = new Date();
  if (dias) d.setDate(d.getDate() + dias);
  const dd = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + dd(d.getMonth() + 1) + '-' + dd(d.getDate()) + ' ' +
         dd(d.getHours()) + ':' + dd(d.getMinutes()) + ':' + dd(d.getSeconds());
}

// ID unico estilo timestamp + sufijo aleatorio (mismo formato que los IDs de loans)
function genId() {
  return Date.now().toString() + Math.random().toString(36).slice(2, 6);
}

// Un nombre se GUARDA en Unicode NFC (4.1.3, bloque 2). La busqueda ya pliega tildes, pero las
// comparaciones de IGUALDAD no: el agrupado de un deudor (`l.nombre === d.nombre`), el auto-link al
// crear un prestamo y el agrupado de acreedores. Un nombre pegado en NFD ("José" como "Jose" + tilde
// suelta) se veria igual y crearia una persona "duplicada" sin avisar. Normalizar al guardar, una sola
// vez, cierra eso para siempre. Lo que no es texto pasa tal cual.
function nfc(s) {
  return typeof s === 'string' ? s.normalize('NFC') : s;
}

// Importes para los mensajes del Historial (post-4.1.7): los pesos como los muestra la app ("$501.507") y
// los dolares como `fmtUSD` ("USD $1,600.00"). Los mensajes de un pago en dolares dicen los dolares que
// entrego el cliente y los pesos que entraron; antes decian la cuota en pesos, que no era ninguna de las dos.
function pesosLog(x) { return '$' + Math.round(+x || 0).toLocaleString('es-CO'); }
function usdLog(x) {
  return 'USD $' + (Math.round((+x || 0) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Numeros de cuota dichos en palabras (2026-12-23, Bug #108), para el Historial: "#4", "#4 y #5", "#4, #6 y
// #9"; tres o mas seguidas, en rango ("#6 a #8"). Espejo de `listaCuotas` (public/js/core/dominio.js), que
// dice lo mismo en la ventana y en los papeles; la suite `liquidar` E los ata.
function listaCuotas(nums) {
  const ns = [...new Set((nums || []).map(Number).filter(n => isFinite(n)))].sort((a, b) => a - b);
  const piezas = [];
  for (let i = 0; i < ns.length;) {
    let j = i;
    while (j + 1 < ns.length && ns[j + 1] === ns[j] + 1) j++;
    if (j - i >= 2) piezas.push('#' + ns[i] + ' a #' + ns[j]);
    else for (let k = i; k <= j; k++) piezas.push('#' + ns[k]);
    i = j + 1;
  }
  return piezas.length < 2 ? piezas.join('') : piezas.slice(0, -1).join(', ') + ' y ' + piezas[piezas.length - 1];
}

module.exports = { hoyStr, ahoraLocal, genId, nfc, pesosLog, usdLog, listaCuotas };
