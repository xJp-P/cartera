// public/js/modales/LiquidarModal.js — Liquidar la deuda completa. Vive a nivel App, no dentro del perfil.
//
// Extraido de `app.js` en la Etapa 3 (B7) del refactor. Codigo VERBATIM.
//
// El estado global sigue en `App` y baja por PROPS; los callbacks suben igual.
// Sin Context API y sin store.

import { Modal } from '../componentes/base.js';
import { Ico } from '../componentes/iconos.js';
import { computeLiquidacion, detalleInteresEnCurso } from '../core/dominio.js';
import { copToUsd, fmt, fmtD } from '../core/format.js';
import { opModalidad } from '../core/operacion.js';
import { generateEstadoLiquidacion } from '../pdf/estado-liquidacion.js';
import { h, useState } from '../core/react.js';
import { _submitGuard, nowStr } from '../core/ui.js';
import { CheckInteresMes, etiquetaInteresMes } from '../componentes/CheckInteresMes.js';
import { usdLinea } from '../componentes/CifraUSD.js';

// ── LiquidarModal (v2.0.0) ────────────────────────────────────────────────────
// ELEVADO desde DebtorModal a nivel App, para poder abrirlo desde el panel del deudor y
// desde el CTA del cobro en cascada (cuando el dinero supera lo que se puede cobrar hoy).
// Lo abria tambien el formulario de abono a capital, que se borro en 4.1.4.
// La UI y el calculo son IDENTICOS a v1.19.0: todo el desglose sale del helper
// centralizado computeLiquidacion (unica fuente de verdad del valor de liquidacion).
export function LiquidarModal(props){
  var cLoan=props.loan,pays=props.pays||[],onConfirm=props.onConfirm,onClose=props.onClose;
  var datosPago=props.datosPago;
  var ipm=useState(false); var incluyeProxMes=ipm[0]; var setIncluyeProxMes=ipm[1];
  var lqs=useState(false); var liqSending=lqs[0]; var setLiqSending=lqs[1]; // v1.18.1: guarda anti doble-submit
  var pdf=useState(false); var pdfBusy=pdf[0]; var setPdfBusy=pdf[1];
  // 3.2.0 — dias a cobrar cuando el periodo en curso es irregular. `null` = los que ya corrieron
  // (el default lo decide `computeLiquidacion`, no la pantalla).
  var dpm=useState(null); var diasProxMes=dpm[0]; var setDiasProxMes=dpm[1];
  var cEsUSD=cLoan.moneda==='USD';
  // La fecha de la liquidacion es HOY, la misma que imprime el Estado de Liquidacion: con un
  // periodo irregular los dias ya corridos dependen de ella.
  var hoyLiq=nowStr();
  // v1.19.0 — TODO el desglose viene del helper centralizado computeLiquidacion (misma fuente
  // de verdad que la tarjeta, el cronograma PDF y el recibo de abono -> no pueden divergir).
  var L=computeLiquidacion(cLoan,pays,{incluyeProxMes:incluyeProxMes,diasProxMes:diasProxMes,hasta:hoyLiq});
  var aplicaInteres=L.aplicaInteres;
  var mesTxt=fmt(L.moraValorMes)+'/mes'+(L.moraUniforme?'':' prom.');
  // El rotulo del mes opcional depende de la modalidad (ver `etiquetaInteresMes`).
  var lblExtra=etiquetaInteresMes(L);
  function rowLine(label,sublabel,monto,color,opaque){
    return h('div',{style:{display:'flex',justifyContent:'space-between',alignItems:'flex-start',padding:'10px 0',borderTop:'1px solid var(--bg3)',opacity:opaque?.45:1,transition:'opacity .2s'}},
      h('div',{style:{flex:1,paddingRight:8}},
        h('div',{style:{fontSize:12,color:'var(--text)',fontWeight:500}},label),
        sublabel&&h('div',{style:{fontSize:10,color:'var(--text3)',marginTop:2}},sublabel)),
      h('div',{style:{textAlign:'right'}},
        h('div',{className:'mono',style:{fontSize:13,fontWeight:600,color:color||'var(--text)'}},fmt(monto)),
        cEsUSD&&monto>0&&usdLinea(copToUsd(monto,cLoan.trmAcordada),{fontSize:10,fontWeight:400})));
  }
  return h(Modal,{onClose:onClose},
    h('div',{className:'v4m-tit',style:{display:'flex',alignItems:'center',gap:8}},
      h(Ico,{name:'dollar',size:16,color:'var(--red)',sw:2.4}),'Liquidar deuda'),
    // La modalidad se ROTULA (el valor de la BD no lleva tildes: «Interes Diario» -> «Interés diario»).
    h('div',{style:{fontSize:12,color:'var(--text3)',marginBottom:14}},cLoan.nombre+' • '+opModalidad(cLoan.modalidad)+(aplicaInteres?' • '+cLoan.tasaMensual+'% mensual':'')),
    h('div',{style:{background:'var(--bg3)',borderRadius:12,padding:'4px 14px',border:'1px solid var(--border)',marginBottom:12}},
      rowLine('Capital pendiente','Saldo de la deuda',L.capitalPendiente,'var(--text)'),
      L.moraCount>0&&rowLine('Intereses atrasados',L.moraCount+' cuota'+(L.moraCount>1?'s':'')+' a '+mesTxt,L.intMora,'var(--yellow)'),
      // 3.2.0 (Fase 4) — atraso que "Cambiar fecha" metio DENTRO de la cuota transitoria.
      // Va fuera de la casilla de abajo a proposito: no es un periodo por correr que se
      // pacta, es deuda ya causada, asi que se cobra siempre.
      L.moraConsolidada>0&&rowLine('Intereses atrasados consolidados',
        'Vencidos antes del cambio de día de cobro · quedaron dentro de la cuota del '+fmtD(L.moraConsolidadaFecha),
        L.moraConsolidada,'var(--yellow)'),
      // Unificacion (post-4.0.0): los intereses de los prestamos viejos que este cobra en cuotas
      // aun no vencidas. Son deuda ya causada: se cobran siempre.
      L.cargaPendiente>0&&rowLine('Intereses de la unificación',
        'Intereses de los préstamos unificados que aún no se han cobrado',
        L.cargaPendiente,'var(--yellow)'),
      // Credito abierto: su interes NO vive en ninguna fila (se deriva del tiempo), asi
      // que sin esta linea el TOTAL incluia un devengo que el desglose no explicaba.
      L.esDiario&&L.interesDevengado>0&&rowLine('Interés acumulado',L.diasDevengados+' día(s) a '+fmt(L.interesDia)+'/día'+
        (L.diasCongeladosDiario>0?' · sin '+L.diasCongeladosDiario+' día(s) congelados':''),L.interesDevengado,'var(--yellow)'),
      L.partialPend>0&&rowLine('Abonos parciales','Ya recibidos',-Math.abs(L.partialPend),'var(--blue)'),
      L.incluyeProxMes&&rowLine(lblExtra,
        L.periodoIrregular
          ? L.diasCobrados+' de '+L.diasPeriodo+' días del periodo · '+cLoan.tasaMensual+'% mensual sobre el capital pendiente'
          : detalleInteresEnCurso(L.frecuencia,cLoan.tasaMensual),
        L.intProxMes,'var(--yellow)')),
    // La casilla es compartida con CronogramaPdfModal (3.1.0): mismas palabras, misma cifra.
    // Con un periodo irregular en curso trae el campo de dias (3.2.0).
    h(CheckInteresMes,{L:L,checked:incluyeProxMes,onChange:function(){setIncluyeProxMes(!incluyeProxMes);},onDias:setDiasProxMes}),
    h('div',{className:'v4m-total',style:{borderRadius:12,padding:'12px 14px',marginBottom:14,display:'flex',justifyContent:'space-between',alignItems:'center'}},
      h('div',null,
        h('div',{className:'v4m-total-l',style:{fontSize:10,fontWeight:600,letterSpacing:.5}},'TOTAL A LIQUIDAR'),
        h('div',{style:{fontSize:10,color:'var(--text3)',marginTop:2}},'Lo que debe entregarte el deudor')),
      h('div',{style:{textAlign:'right'}},
        h('div',{className:'mono v4m-total-v',style:{fontSize:20,fontWeight:700}},fmt(L.total)),
        cEsUSD&&usdLinea(copToUsd(L.total,cLoan.trmAcordada),{fontSize:11,fontWeight:500}))),
    // Documento PREVIO al cobro: se entrega, el deudor paga, y solo entonces se confirma.
    // SIN el monto en la etiqueta: el total ya esta destacado justo encima y
    // repetirlo aqui solo compite con el.
    // NO escribe en BD, asi que no necesita _submitGuard; la guarda local solo evita que un
    // doble clic abra dos ventanas de impresion.
    h('button',{onClick:function(){
        if(pdfBusy) return;
        setPdfBusy(true);
        try{ generateEstadoLiquidacion(cLoan,pays,datosPago,{incluyeProxMes:incluyeProxMes,diasProxMes:diasProxMes,hasta:hoyLiq}); }
        finally{ setTimeout(function(){setPdfBusy(false);},600); }
      },disabled:pdfBusy,className:'btn-primary',style:{background:'transparent',border:'1px solid var(--border)',color:'var(--text2)',cursor:pdfBusy?'wait':'pointer',marginBottom:14,display:'flex',alignItems:'center',justifyContent:'center',gap:8}},
      h(Ico,{name:'receipt',size:15,color:'var(--text3)',sw:2}),
      'Generar PDF de liquidación'),
    h('div',{style:{fontSize:11,color:'var(--text3)',marginBottom:14,lineHeight:1.5}},L.esDiario
      // Credito abierto (2026-12-10): no hay cuotas; se registra un corte con lo devengado y el capital.
      ? 'Al confirmar se registra un corte con el interés acumulado y todo el capital, y el crédito se cerrará.'
      : 'Al confirmar, las cuotas pendientes y en mora se marcarán como pagadas y el préstamo se cerrará.'),
    h('button',{onClick:function(){_submitGuard(liqSending,setLiqSending,function(){return onConfirm(cLoan.id,L.capitalPendiente,L.intExtra);});},disabled:liqSending,className:'btn-primary',style:{background:liqSending?'var(--bg3)':undefined,border:'1px solid '+(liqSending?'var(--border)':'transparent'),color:liqSending?'var(--text3)':undefined,cursor:liqSending?'not-allowed':'pointer',marginBottom:6}},liqSending?'Procesando...':'Confirmar liquidación'),
    h('button',{onClick:onClose,className:'btn-primary',style:{background:'var(--bg3)',border:'1px solid var(--border)',color:'var(--text2)'}},'Cancelar'));
}
