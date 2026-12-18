// public/js/modales/ReciboGeneralModal.js — antes de imprimir el Recibo de cobro general (post-4.0.0, punto 4 del PO).
//
// Hace la MISMA pregunta que Liquidar deuda y el cronograma ("¿cobrar el interes de la cuota que
// sigue?"), pero para varios creditos a la vez: una casilla por credito (todas desmarcadas, como
// alla), con su cuota, sus fechas y cuantos dias van (2026-12-17), y una que las marca todas. Arriba, las tres cifras de "Tu deuda hoy" tal como se van a
// imprimir: salen de `modeloReciboGeneral`, el mismo modelo del generador, asi que el modal no
// puede anunciar una cifra distinta de la del papel.
// Solo se abre si la pregunta tiene respuesta en algun credito (si no, el recibo sale directo).

import { h, useState } from '../core/react.js';
import { Modal } from '../componentes/base.js';
import { Ico } from '../componentes/iconos.js';
import { fmt, fmtD, fmtUSD, mayusIni } from '../core/format.js';
import { etiquetaInteresMes } from '../componentes/CheckInteresMes.js';
import { detalleInteresProx } from '../core/dominio.js';
import { generateReciboGeneral, modeloReciboGeneral, vigenciaGeneral } from '../pdf/recibo-general.js';

// ¿Hace falta preguntar? Solo si algun credito activo puede cobrar el interes en curso.
export function rgPregunta(loans, pays, hoy){
  return modeloReciboGeneral(loans, pays, { hasta: hoy }).conMes.length > 0;
}

// La puerta del boton "Recibo general" (panel del deudor y fila agrupada de Cobros, via App): si
// la pregunta tiene respuesta abre el modal (`abrirModal`); si no, imprime directo, sin el interes
// en curso. Es la regla del cronograma PDF (`preguntaInteresMes`): no se pregunta lo que no aplica.
export function abrirReciboGeneral(loansDeudor, pays, hoy, datosPago, abrirModal){
  if (rgPregunta(loansDeudor, pays, hoy)) abrirModal();
  else generateReciboGeneral(loansDeudor, pays, datosPago, { hasta: hoy });
}

export function ReciboGeneralModal(props){
  var hoy = props.hoy, loans = props.loans, pays = props.pays;
  var s = useState({}); var marcas = s[0], setMarcas = s[1];
  var Mo = modeloReciboGeneral(loans, pays, { hasta: hoy, interesMes: marcas });
  var conMes = Mo.conMes, todas = conMes.length > 0 && conMes.every(function(m){ return !!marcas[m.l.id]; });
  function marcarTodas(v){ var o = {}; conMes.forEach(function(m){ o[m.l.id] = v; }); setMarcas(o); }
  var M = function(m, u){ return m.mon.fmtUni(u); };
  var vig = vigenciaGeneral(Mo);
  // "interés de la cuota 9", dentro de una frase.
  function interesDe(L){ return 'i' + etiquetaInteresMes(L).slice(1); }
  // La cuota que vence hoy ya esta en "Debe hoy": se dice, para que nadie la marque creyendo que falta.
  function avisoHoy(m){
    var c = m.liq.cuotasHoy.filter(function(x){ return x.venceHoy; })[0];
    return !c ? null : h('small', { className: 'rg-hoy' }, (c.cierre ? 'La cuota de cierre' : 'La cuota ' + c.cuotaN) + ' vence hoy: su interés (' + m.mon.money(c.interes) + ') ya está en "Debe hoy".');
  }
  function fila(m){
    var on = !!marcas[m.l.id], L = m.L0;
    return h('label', { key: m.l.id, className: 'rg-corr' + (on ? ' on' : '') },
      h('input', { type: 'checkbox', checked: on, onChange: function(){ var o = Object.assign({}, marcas); o[m.l.id] = !on; setMarcas(o); } }),
      h('span', { className: 'rg-corr-t' },
        h('b', null, 'Crédito ' + (m.i + 1) + ' · ' + (m.mon.esUSD ? fmtUSD(m.l.montoOrigen) : fmt(m.l.montoOrigen)) + ' · ' + interesDe(L)),
        h('small', null, mayusIni(detalleInteresProx(L))),
        avisoHoy(m)),
      h('span', { className: 'rg-corr-v' }, '+ ' + M(m, m.mon.uni(m.mesPosible))));
  }
  var cifra = function(rot, val, sub, cls){
    return h('div', { className: 'rg-cifra' + (cls ? ' ' + cls : '') }, h('span', null, rot), h('b', null, val), h('small', null, sub));
  };
  var hayVenc = Mo.vencT.cop || Mo.vencT.usd;
  // Lo que suma el interes en curso si se marcan TODOS: se ve antes de decidir (atenuado sin marcar),
  // como el monto de cada fila. Con un solo credito es la unica cifra de la casilla.
  var posT = { cop: 0, usd: 0 };
  conMes.forEach(function(m){ posT[m.mon.esUSD ? 'usd' : 'cop'] += m.mon.uni(m.mesPosible); });
  // "Debe hoy" dice si lleva o no el interes por adelantado, y de que cuota (el papel dice lo mismo).
  var conMarca = conMes.filter(function(m){ return m.inclMes; });
  var debeHoySub = conMarca.length ? ', con el ' + (Mo.varios ? 'interés por adelantado de ' + (conMarca.length > 1 ? conMarca.length + ' créditos' : 'un crédito') : interesDe(conMarca[0].liq) + ' por adelantado')
    : conMes.length ? (Mo.varios ? ', sin intereses por adelantado' : ', sin el ' + interesDe(conMes[0].L0)) : '';
  return h(Modal, { onClose: props.onClose, wide: true },
    h('div', null, h('div', { className: 'v4m-tit' }, 'Recibo de cobro general'),
      h('div', { className: 'rg-sub' }, props.deudor + ' · ' + (Mo.varios ? Mo.activos.length + ' créditos activos' : '1 crédito activo') + ' · cifras al ' + fmtD(hoy))),
    // Lo que se va a imprimir en "Tu deuda hoy".
    h('div', { className: 'rg-deuda' },
      cifra('Vencido', hayVenc ? Mo.monto(Mo.vencT) : '—', hayVenc ? 'para ponerse al día' : 'nada vencido', hayVenc ? 'ambar' : ''),
      cifra('Debe hoy', Mo.monto(Mo.liqT), 'si liquida todo hoy' + debeHoySub, 'fuerte'),
      cifra('Si sigue con sus cuotas', Mo.mods.some(function(m){ return !m.esIndef; }) ? Mo.monto(Mo.faltaT) : 'Sin plazo fijo', 'todas las cuotas que le quedan')),
    // La pregunta del interes por adelantado, credito por credito, cada uno con su cuota y sus fechas.
    conMes.length > 0 && h('div', { className: 'v4m-casilla rg-corridos' },
      h('label', { className: 'rg-corr-cab' + (todas ? ' on' : '') },
        h('input', { type: 'checkbox', checked: todas, onChange: function(){ marcarTodas(!todas); } }),
        conMes.length > 1
          ? h('span', null, h('b', null, 'Cobrar el interés de la próxima cuota de cada crédito'),
              h('small', null, 'Cada casilla dice su cuota y sus fechas. Solo es el interés: el capital ya está en "Debe hoy". Márcala solo si lo pactaste con el deudor.'))
          : h('span', null, h('b', null, 'Cobrar el ' + interesDe(conMes[0].L0) + (Mo.varios ? ' del crédito ' + (conMes[0].i + 1) : '')),
              h('small', { className: 'rg-periodo' }, mayusIni(detalleInteresProx(conMes[0].L0))),
              avisoHoy(conMes[0]),
              h('small', null, 'Solo es el interés: el capital ya está en "Debe hoy". Márcala solo si lo pactaste con el deudor.')),
        h('span', { className: 'rg-corr-tot' }, '+ ' + Mo.monto(posT))),
      conMes.length > 1 && conMes.map(fila)),
    h('div', { className: 'rg-nota' }, h(Ico, { name: 'clipboard', size: 15, sw: 2.2 }),
      h('span', null, 'El recibo es un aviso de cobro: no registra nada. Lo que debe hoy vale ' + (vig ? 'hasta el ' + fmtD(vig.fecha) + (vig.motivo ? ' (' + vig.motivo + ')' : '') + '.' : 'para el ' + fmtD(hoy) + '.') +
        // Un credito sin casilla (su plazo termina hoy, o de pago unico) cuya cuota vence hoy.
        Mo.mods.filter(function(m){ return m.liqHoyU > 0 && conMes.indexOf(m) === -1; }).map(function(m){
          var c = m.liq.cuotasHoy[0];
          return ' ' + (Mo.varios ? 'Crédito ' + (m.i + 1) + ': ' : '') + (c.ganancia ? 'el pago único vence hoy y su ganancia pactada' : 'la cuota ' + c.cuotaN + ' vence hoy y su interés') +
            ' (' + m.mon.fmtUni(m.liqHoyU) + ') ya está en "Debe hoy".';
        }).join(''))),
    h('div', { className: 'rg-acc' },
      h('button', { className: 'v4m-btn neutro', onClick: props.onClose }, 'Cancelar'),
      h('button', { className: 'btn-primary', onClick: function(){ props.onGenerar({ hasta: hoy, interesMes: marcas }); } },
        h(Ico, { name: 'download', size: 15, sw: 2.3 }), ' Generar el recibo (PDF)')));
}
