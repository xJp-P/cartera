// public/js/core/reloj.js — "hoy" para la app y para un papel que se vuelve a generar (2026-12-23).
//
// Un recibo dice cosas que dependen del dia en que se emitio: "vale hasta el 9 ene", "vence el", lo que
// costaria cancelar hoy. Al generarlo de nuevo desde el Historial tienen que salir las de ESE dia, no las de
// hoy. Todo lo que un documento calcula con "hoy" pide la fecha aqui (`nowStr`, `hoyLocalISO`), y
// `conFecha` la fija mientras el generador corre. Los generadores son sincronos: al terminar, el reloj
// vuelve a ser el del equipo, tambien si el generador falla.
//
// No importa nada: lo usan core/ui.js y core/dominio.js.

var RELOJ_FIJO = null;

export function ahoraReloj(){ return RELOJ_FIJO ? new Date(RELOJ_FIJO + 'T12:00:00') : new Date(); }

export function conFecha(fecha, fn){
  var antes = RELOJ_FIJO;
  RELOJ_FIJO = fecha || null;
  try { return fn(); } finally { RELOJ_FIJO = antes; }
}
