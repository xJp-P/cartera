// public/js/core/reloj.js — "hoy" para la app y para un papel que se vuelve a generar (2026-12-23).
//
// Un recibo dice cosas que dependen del dia en que se emitio: "vale hasta el 9 ene", "vence el", lo que
// costaria cancelar hoy. Al generarlo de nuevo desde el Historial tienen que salir las de ESE dia, no las de
// hoy. Todo lo que un documento calcula con "hoy" pide la fecha aqui (`nowStr`, `hoyLocalISO`), y
// `conFecha` la fija mientras el generador corre. Los generadores son sincronos: al terminar, el reloj
// vuelve a ser el del equipo, tambien si el generador falla.
//
// No importa nada: lo usan core/ui.js y core/dominio.js. Y app.js, para el cambio de dia (`vigilarDia`, al final).

var RELOJ_FIJO = null;

export function ahoraReloj(){ return RELOJ_FIJO ? new Date(RELOJ_FIJO + 'T12:00:00') : new Date(); }

export function conFecha(fecha, fn){
  var antes = RELOJ_FIJO;
  RELOJ_FIJO = fecha || null;
  try { return fn(); } finally { RELOJ_FIJO = antes; }
}

// ── EL CAMBIO DE DIA (2026-12-24, Bug #112) ──────────────────────────────────
// Con la app abierta de un dia para otro, lo que esta en pantalla es de ayer: la cuota que vencio anoche se sigue
// viendo «Pendiente», y los tramos de Cobros quedan corridos. `vigilarDia` revisa al volver a la ventana y cada
// minuto (con la ventana a la vista tambien se nota); si `cambioElDia()` dice que si, llama a `refrescar()`, y el
// servidor hace antes sus tareas del dia (backend/db/housekeeping.js). Espera a que termine para no pedirlo dos
// veces a la vez; si falla, la siguiente revision lo vuelve a intentar. Devuelve como apagarla.
var REVISAR_DIA_MS = 60000;

export function vigilarDia(cambioElDia, refrescar){
  var pidiendo = false;
  function listo(){ pidiendo = false; }
  function revisar(){
    if (pidiendo || !cambioElDia()) return;
    pidiendo = true;
    refrescar().then(listo, listo);
  }
  var cada = setInterval(revisar, REVISAR_DIA_MS);
  window.addEventListener('focus', revisar);
  return function(){ clearInterval(cada); window.removeEventListener('focus', revisar); };
}
