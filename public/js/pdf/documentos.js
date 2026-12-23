// public/js/pdf/documentos.js — emitir un documento, guardar sus datos y volver a generarlo (2026-12-23).
//
// Pedido del PO: volver a generar desde el Historial el papel de una accion (recibo, Paz y salvo o
// constancia). Se guardan los DATOS con los que se emitio, nunca el papel: al volver a generarlo pasan por el
// generador de hoy, asi que el diseño, los textos y el tema son los vigentes, y las cifras y las fechas, las de
// entonces (`conFecha` fija "hoy" en el dia en que se emitio).
//
// Un solo camino: la app emite el original con estos mismos `datos` (`emitirDocumento`) y el Historial los
// vuelve a usar (`volverAGenerar`). No hay una segunda forma de armar un papel que pueda divergir.
//
// Los datos se guardan SIEMPRE, tambien con la casilla del recibo desmarcada: asi se puede generar despues. El
// papel cuenta como generado solo si el PDF se guardo de verdad (cancelar la ventana de guardar no cuenta):
// desde entonces lleva «Generado de nuevo el…».

import { API, showError } from '../core/api.js';
import { conFecha } from '../core/reloj.js';
import { nowStr, properCase } from '../core/ui.js';
import { rbConDocumento } from './recibo-estilo.js';
import { generateReciboCobro } from './recibo-cobro.js';
import { generateReciboAbono } from './recibo-abono.js';
import { generateReciboCorte } from './recibo-corte.js';
import { generateConstanciaCondonacion } from './condonacion.js';
import { generateConstanciaUnificacion } from './unificacion.js';

// Los tipos que acepta el backend (routes/documentos.js) y como se arma cada uno desde sus datos. Los datos
// de pago («Cómo pagar») no se guardan: salen los vigentes (decision del PO).
var DOC_TIPOS = {
  reciboPago:  function(d){ generateReciboCobro(d.loan, d.pays, d.cobro); },
  pazYSalvo:   function(d){ generateReciboAbono(d.loan, d.pays, d.abono); },
  reciboCorte: function(d){ generateReciboCorte(d.loan, d.pays, d.pays.filter(function(p){ return String(p.id) === String(d.corteId); })[0], {}); },
  condonacion: function(d){ generateConstanciaCondonacion(d.loan, d.pays, d.condonacion); },
  unificacion: function(d, datosPago){ generateConstanciaUnificacion(d.plan, d.deudor, { datosPago: datosPago, nuevoId: d.nuevoId }); }
};

// Arma el papel con el reloj en `fecha`. `ctx`: ver `rbConDocumento` (recibo-estilo.js).
function docGenerar(tipo, datos, fecha, ctx, datosPago){
  return rbConDocumento(ctx, function(){ conFecha(fecha, function(){ DOC_TIPOS[tipo](datos, datosPago); }); });
}

var DOC_NO_SE_GUARDO = 'No se pudo guardar el PDF. Si ese archivo está abierto, ciérralo y vuelve a intentarlo';
function docEntregado(papel){
  return papel.emision.then(function(s){ if (s.error) showError(DOC_NO_SE_GUARDO); return s.ok; });
}
function docMarcarGenerado(id){ return API.put('/api/documentos/' + id + '/generado', {}); }

// Tras una accion YA registrada: guarda los datos de su documento y, si se pidio, emite el papel.
//   o: { tipo, datos, undo: [ids de los movimientos], emitir, datosPago }
// Nunca lanza ni rechaza: un fallo aqui no puede romper un cobro que ya quedo registrado. Guardar y emitir no se
// esperan entre si: si no se pudieron guardar los datos, el papel sale igual y se avisa.
export function emitirDocumento(o){
  var fecha = nowStr(), papel = null, prueba;
  try { prueba = docGenerar(o.tipo, o.datos, fecha, { probar: true }, o.datosPago); }
  catch (e) { console.error('No se pudo armar el documento', e); return Promise.resolve(null); }
  if (!prueba.titulo) return Promise.resolve(null);   // con esos datos no hay papel (p. ej. un abono que no salda)
  var guardado = API.post('/api/documentos', { tipo: o.tipo, titulo: prueba.titulo, fecha: fecha, undo: o.undo, datos: o.datos }).then(function(doc){
    if (!doc) showError('La operación quedó registrada, pero no se pudo guardar su documento para el Historial');
    return doc;
  });
  if (o.emitir) {
    try { papel = docGenerar(o.tipo, o.datos, fecha, {}, o.datosPago); }
    catch (e) { console.error('No se pudo generar el documento', e); }
  }
  return Promise.all([guardado, papel && papel.emision ? docEntregado(papel) : false]).then(function(r){
    return r[0] && r[1] ? docMarcarGenerado(r[0].id) : r[0];
  });
}

// El papel sale con el nombre ACTUAL del cliente; si el prestamo ya no existe, con el guardado.
function docNombreActual(doc, loans){
  var l = (loans || []).filter(function(x){ return String(x.id) === String(doc.prestamoId); })[0];
  if (!l) return;
  var d = doc.datos;
  if (d.loan) d.loan.nombre = l.nombre;
  if (d.deudor) d.deudor = properCase(l.nombre);
}

// Desde el Historial. Resuelve `true` si el PDF se guardo.
var DOC_EN_CURSO = false;
export function volverAGenerar(id, loans, datosPago){
  if (DOC_EN_CURSO) return Promise.resolve(false);
  DOC_EN_CURSO = true;
  return API.get('/api/documentos/' + id).then(function(doc){
    if (!doc) return false;
    var papel = null;
    docNombreActual(doc, loans);
    try {
      papel = docGenerar(doc.tipo, doc.datos, doc.fecha, { marca: doc.anulado ? { anulado: doc.anulado.slice(0, 10) } : doc.generado ? { regenerado: nowStr() } : null }, datosPago);
    } catch (e) { console.error('No se pudo volver a generar el documento', e); }
    if (!papel || !papel.emision) { showError('No se pudo volver a generar el documento'); return false; }
    return docEntregado(papel).then(function(ok){ return ok ? docMarcarGenerado(id).then(function(){ return true; }) : false; });
  }).then(function(r){ DOC_EN_CURSO = false; return r; }, function(e){ DOC_EN_CURSO = false; throw e; });
}
