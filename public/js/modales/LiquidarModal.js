// public/js/modales/LiquidarModal.js — Liquidar la deuda completa. Vive a nivel App, no dentro del perfil.
//
// Extraido de `app.js` en la Etapa 3 (B7) del refactor. Codigo VERBATIM.
//
// El estado global sigue en `App` y baja por PROPS; los callbacks suben igual.
// Sin Context API y sin store.

import { Fld, Modal } from '../componentes/base.js';
import { Ico } from '../componentes/iconos.js';
import { computeLiquidacion, interesProxTxt, rotuloInteresHoy, planCondonacion, aplicarCondonacion, listaCuotas, moraCobradaTrasCondonar, esDiario, estadoDiario, diasEntre, DV_PESOS } from '../core/dominio.js';
import { copToUsd, fmt, fmtD, fmtNumInput, parseNum, parseDecimalInput } from '../core/format.js';
import { opModalidad } from '../core/operacion.js';
import { esAbono } from '../core/ids.js';
import { generateEstadoLiquidacion, elqCapital, elqAtrasados, elqCuotaHoy, elqCondonados, elqDevengo } from '../pdf/estado-liquidacion.js';
import { h, useState } from '../core/react.js';
import { _submitGuard, nowStr } from '../core/ui.js';
import { CheckInteresMes, etiquetaInteresMes } from '../componentes/CheckInteresMes.js';
import { usdLinea } from '../componentes/CifraUSD.js';

// El reparto de una condonacion dicho en una frase, igual que el Historial (`fraseCondonacion` en
// backend/routes/loans.js): "todo el interés de las cuotas #4 a #6 y $100.000 de la cuota #7". Desde el
// 2026-12-23 (Bug #108) nombra las cuotas: antes decia "de 3 cuotas" y no se sabia cuales. La usa la nota del Paz
// y salvo; el renglon de la ventana es el del Estado de liquidacion (`elqCondonados`).
export function lqDetalleCondonacion(plan, money) {
  var fil = plan.filas.filter(function (f) { return f.condonar > 0; });
  var comp = fil.filter(function (f) { return !f.parcial; }), parte = fil.filter(function (f) { return f.parcial; });
  var lista = listaCuotas(comp.map(function (f) { return f.p.cuotaN; }));
  var t = comp.length ? 'todo el interés de ' + (comp.length === 1 ? 'la cuota ' : 'las cuotas ') + lista : '';
  var partes = parte.map(function (f) { return money(f.condonar) + ' de la cuota #' + f.p.cuotaN; });
  if (partes.length) {
    var pt = partes.length < 2 ? partes[0] : partes.slice(0, -1).join(', ') + ' y ' + partes[partes.length - 1];
    // "#4 y #5, y $ 30.000 de la cuota #6": la coma solo si la lista de antes ya trae su "y".
    t += t ? (partes.length >= 2 ? ', ' : lista.indexOf(' y ') !== -1 ? ', y ' : ' y ') + pt : pt;
  }
  return t;
}

// ── LiquidarModal (v2.0.0) ────────────────────────────────────────────────────
// ELEVADO desde DebtorModal a nivel App, para poder abrirlo desde el panel del deudor y
// desde el CTA del cobro en cascada (cuando el dinero supera lo que se puede cobrar hoy).
// Lo abria tambien el formulario de abono a capital, que se borro en 4.1.4.
// La UI y el calculo son IDENTICOS a v1.19.0: todo el desglose sale del helper
// centralizado computeLiquidacion (unica fuente de verdad del valor de liquidacion).
//
// CONDONAR EN EL MISMO PASO (2026-12-10, aprobado por el PO sobre una maqueta): con cuotas en mora
// (o interes acumulado en un credito abierto), una casilla desmarcada por defecto permite perdonar
// parte o todo ese interes. Nada se calcula aqui: el reparto es `planCondonacion` (el de «Condonar
// intereses»), el "despues" es `aplicarCondonacion` sobre una copia, y el total sale de
// `computeLiquidacion` sobre ese despues. El servidor repite la cuenta y rechaza (409) si no da
// el mismo total (`esperado`).
export function LiquidarModal(props){
  var cLoan=props.loan,pays=props.pays||[],onConfirm=props.onConfirm,onClose=props.onClose;
  var datosPago=props.datosPago;
  var ipm=useState(false); var incluyeProxMes=ipm[0]; var setIncluyeProxMes=ipm[1];
  var lqs=useState(false); var liqSending=lqs[0]; var setLiqSending=lqs[1]; // v1.18.1: guarda anti doble-submit
  var pdf=useState(false); var pdfBusy=pdf[0]; var setPdfBusy=pdf[1];
  // 3.2.0 — dias a cobrar cuando el periodo en curso es irregular. `null` = los que ya corrieron
  // (el default lo decide `computeLiquidacion`, no la pantalla).
  var dpm=useState(null); var diasProxMes=dpm[0]; var setDiasProxMes=dpm[1];
  var cEsUSD=cLoan.moneda==='USD',trm=+cLoan.trmAcordada||0,diario=esDiario(cLoan);
  var money=function(cop){return cEsUSD?copToUsd(cop,trm):fmt(cop);};
  // La fecha de la liquidacion es HOY, la misma que imprime el Estado de Liquidacion: con un
  // periodo irregular los dias ya corridos dependen de ella.
  var hoyLiq=nowStr();
  var lp=pays.filter(function(p){return String(p.prestamoId)===String(cLoan.id);});
  var mora=lp.filter(function(p){return p.estadoPago==='En Mora'&&!esAbono(p);})
    .sort(function(a,b){return String(a.fechaPago).localeCompare(String(b.fechaPago))||((a.cuotaN||0)-(b.cuotaN||0));});
  // La condonacion: la casilla (desmarcada), el monto ('' = todo lo de las marcadas) y las cuotas marcadas.
  var co=useState(false); var condOn=co[0]; var setCondOn=co[1];
  var mt=useState(''); var montoTxt=mt[0]; var setMontoTxt=mt[1];
  var sl=useState(mora.map(function(p){return p.id;})); var sel=sl[0]; var setSel=sl[1];

  var optsL={incluyeProxMes:incluyeProxMes,diasProxMes:diasProxMes,hasta:hoyLiq};
  // v1.19.0 — TODO el desglose viene del helper centralizado computeLiquidacion (misma fuente
  // de verdad que la tarjeta, el cronograma PDF y el recibo de abono -> no pueden divergir).
  // `L0` es el estado de hoy, sin condonar: el desglose lo muestra tal cual y resta lo condonado.
  var L0=computeLiquidacion(cLoan,pays,optsL);

  // ── Cuanto se puede condonar, y el reparto ─────────────────────────────────
  // Solo donde «Condonar intereses» aplica (no en Prestamo ni Pago Unico). Lo condonable: el
  // interes de las cuotas en mora o, en un credito abierto, el interes acumulado. La mora
  // consolidada, la carga de una unificacion y el interes del periodo en curso no se condonan aqui.
  var permiteCond=diario||cLoan.modalidad==='Intereses'||cLoan.modalidad==='Capital + Intereses';
  var dev=diario?estadoDiario(cLoan,lp,hoyLiq):null;
  var elegidas=mora.filter(function(p){return sel.indexOf(p.id)!==-1;});
  var totalMora=diario?0:planCondonacion(mora,null).total;
  var totalCond=diario?Math.max(0,Math.round(dev?dev.interesPendiente:0)):planCondonacion(elegidas,null).total;
  var hayQueCondonar=permiteCond&&(diario?totalCond>0:totalMora>0);
  var montoCOP=null;
  if(String(montoTxt).trim()!==''){
    // En dolares se escribe en dolares; si es el total, se ancla al peso exacto (un centavo no deja un resto).
    if(cEsUSD){var u=+parseDecimalInput(montoTxt)||0; montoCOP=trm>0&&Math.abs(u-totalCond/trm)<0.005?totalCond:Math.round(u*trm);}
    else montoCOP=+parseNum(montoTxt)||0;
  }
  var plan=diario?null:planCondonacion(elegidas,montoCOP);
  var error=!condOn?null:diario?(montoCOP!=null&&!(montoCOP>0)?'cero':montoCOP!=null&&montoCOP>totalCond?'excede':null):plan.error;
  var condonado=condOn&&hayQueCondonar&&!error?(montoCOP!=null?montoCOP:totalCond):0;
  if(!diario&&elegidas.length===0) condonado=0;

  // El "despues": las mismas funciones de siempre sobre una copia. El total que se muestra sale de aqui.
  var loanD=condonado>0?Object.assign({},cLoan,{interesesCondonados:Math.round(+cLoan.interesesCondonados||0)+condonado}):cLoan;
  var paysD=condonado>0&&!diario?aplicarCondonacion(pays,plan):pays;
  var L=condonado>0?computeLiquidacion(loanD,paysD,optsL):L0;
  var porId={}; if(plan) plan.filas.forEach(function(f){porId[f.p.id]=f;});
  var condFilas=plan?plan.filas.filter(function(f){return f.condonar>0;}):[];
  var subCond=plan?lqDetalleCondonacion(plan,money):'';
  // Lo que viaja con la confirmacion y al PDF: lo que el servidor tiene que repetir y lo que los papeles nombran.
  // `cobradas` (2026-12-23, Bug #108): las cuotas vencidas cuyo interes SI entra hoy; el Paz y salvo las nombra.
  // `soloDe`: si todo lo condonado fue una parte de UNA cuota, su numero (la nota lo dice sin repetir la cifra).
  var condonacion=condonado>0?{condonado:L0.total-L.total,sub:subCond,L0:L0,loanD:loanD,paysD:paysD,paysAntes:pays,
    por:plan?plan.filas.reduce(function(o,f){if(f.condonar>0)o[f.p.id]=f.condonar;return o;},{}):{},
    soloDe:condFilas.length===1&&condFilas[0].parcial?condFilas[0].p.cuotaN:null,
    cobradas:plan?moraCobradaTrasCondonar(paysD,plan,cLoan.id):null}:null;

  var aplicaInteres=L.aplicaInteres;
  // El interes opcional se nombra por su cuota (ver `etiquetaInteresMes`).
  var lblExtra=etiquetaInteresMes(L);
  // Una fila con clase propia (la de lo condonado) toma su relleno de la hoja, no de la linea.
  function rowLine(label,sublabel,monto,color,cls){
    return h('div',{key:label,className:cls,style:Object.assign({display:'flex',justifyContent:'space-between',alignItems:'flex-start',borderTop:'1px solid var(--bg3)'},cls==='lqm-fila-cond'?{}:{padding:'10px 0'})},
      h('div',{style:{flex:1,paddingRight:8}},
        h('div',{style:{fontSize:12,color:'var(--text)',fontWeight:500}},label),
        sublabel&&h('div',{style:{fontSize:10,color:'var(--text3)',marginTop:2}},sublabel)),
      h('div',{style:{textAlign:'right'}},
        h('div',{className:'mono',style:{fontSize:13,fontWeight:600,color:color||'var(--text)'}},(monto<0?'− ':'')+fmt(Math.abs(monto))),
        cEsUSD&&monto!==0&&usdLinea((monto<0?'− ':'')+copToUsd(Math.abs(monto),trm),{fontSize:10,fontWeight:400})));
  }

  // ── El bloque de la condonacion: la casilla y, al marcarla, el monto y las cuotas ──────
  var reparto=condOn&&!diario&&montoCOP!=null&&!error?plan.filas.reduce(function(r,f){
    if(f.condonar>0&&!f.parcial)r.c++; else if(f.parcial)r.p++; else if(f.max>0)r.f++; return r;
  },{c:0,p:0,f:0}):null;
  // Con un monto escrito, la cuota marcada a la que el monto no llega se atenua y lo dice (la regla de «Condonar intereses»).
  function noLlega(f){return condOn&&montoCOP!=null&&!error&&!!f&&f.max>0&&f.condonar<=0;}
  function toggle(id){setSel(sel.indexOf(id)!==-1?sel.filter(function(x){return x!==id;}):sel.concat([id]));}
  var lista=!diario&&h('div',null,
    h('div',{className:'cdm-cab'},'CUOTAS VENCIDAS',h('span',{className:'cdm-esp'}),
      h('button',{type:'button',className:'cdm-todo v4m-pulsa',onClick:function(){setSel(sel.length===mora.length?[]:mora.map(function(p){return p.id;}));}},
        sel.length===mora.length?'Ninguna':'Todas')),
    reparto&&h('div',{className:'cdm-reparto'},'Con '+money(montoCOP)+': ',
      [reparto.c&&h('b',{key:'c',className:'cdm-c'},reparto.c+(reparto.c===1?' completa':' completas')),
       reparto.p&&h('b',{key:'p',className:'cdm-rp-parte'},reparto.p+' en parte'),
       reparto.f&&h('b',{key:'f',className:'cdm-rp-fuera'},reparto.f+(reparto.f===1?' no se perdona':' no se perdonan'))]
        .filter(Boolean).reduce(function(a,x,i){return i?a.concat([' · ',x]):[x];},[])),
    h('div',{className:'cdm-lista'},mora.map(function(p){
      var on=sel.indexOf(p.id)!==-1,f=porId[p.id],c=f?f.condonar:0,interes=Math.round(p.interesPeriodo||0);
      var cap=Math.round(p.abonoCapital||0),ab=Math.round(p.partialPaid||0),fuera=on&&noLlega(f),marcada=on&&!fuera;
      var efecto=!on?h('span',{className:'cdm-ef nada'},'Excluida por ti')
        :fuera?h('span',{className:'cdm-ef fuera'},'No se perdona · no le llega el monto')
        :c<=0?h('span',{className:'cdm-ef nada'},'sin cambio')
        :f.saldada&&f.abonado<=0?h('span',{className:'cdm-ef cond'},'Condonada')
        :f.parcial?h('span',{className:'cdm-ef parte'},'En parte · se cobran '+money(f.quedaDebiendo))
        :h('span',{className:'cdm-ef parte'},'Se cobra el capital · '+money(f.quedaDebiendo));
      return h('label',{key:p.id,className:'cdm-cuota'+(marcada?' on':'')+(c>0?' toca':'')+(fuera?' fuera':'')},
        h('input',{type:'checkbox',checked:marcada,disabled:fuera,onChange:function(){toggle(p.id);}}),
        h('div',{className:'cdm-cuota-i'},
          h('div',{className:'cdm-cuota-t'},h('b',null,'Cuota #'+p.cuotaN),
            h('span',{className:'cdm-muted'},'venció el '+fmtD(p.fechaPago)+' · '+diasEntre(p.fechaPago,hoyLiq)+' días'),
            h('span',{className:'cdm-esp'}),h('span',{className:'cdm-int v4m-num'},money(interes))),
          h('div',{className:'cdm-cuota-s'},
            c>0?h('span',null,'se condonan ',h('b',{className:'cdm-c'},money(c)),c<interes?' de '+money(interes):'')
              :fuera?h('span',{className:'cdm-muted'},'sus intereses se cobran'):h('span',{className:'cdm-muted'},'intereses de la cuota'),
            cap>0&&h('span',{className:'cdm-muted'},' · capital '+money(cap)),
            ab>0&&h('span',{className:'cdm-muted'},' · ya abonó '+money(ab)),
            h('span',{className:'cdm-esp'}),efecto)));
    })));
  var bloqueCond=hayQueCondonar&&h('div',{className:'v4m-casilla lqm-cond'+(condOn?' on':''),style:{borderRadius:10,padding:'11px 12px',marginBottom:12}},
    h('label',{style:{display:'flex',alignItems:'flex-start',gap:10,cursor:'pointer'}},
      h('input',{type:'checkbox',checked:condOn,onChange:function(){setCondOn(!condOn);},style:{width:16,height:16,cursor:'pointer',margin:'1px 0 0',flex:'none'}}),
      h('span',{style:{flex:1}},
        h('span',{style:{display:'flex',justifyContent:'space-between',gap:8}},
          h('span',{style:{fontSize:13,color:'var(--text)',fontWeight:500}},diario?'Condonar interés acumulado':'Condonar intereses atrasados'),
          h('span',{className:'mono',style:{fontSize:12,color:condOn&&condonado>0?'var(--purple)':'var(--text3)',whiteSpace:'nowrap'}},
            condOn&&condonado>0?'− '+money(condonado):'hasta '+money(diario?totalCond:totalMora))),
        h('span',{style:{display:'block',fontSize:11,color:'var(--text3)',marginTop:4,lineHeight:1.45}},
          'Si acordaste perdonarle al cliente parte o todo el interés vencido, márcalo aquí: se descuenta del total y no cuenta como cobrado. El capital se cobra completo.'))),
    condOn&&h('div',{style:{marginTop:10,paddingLeft:26}},
      h(Fld,{label:'¿Cuánto vas a condonar?'},
        h('div',{className:'cdm-monto-f'},
          h('span',{className:'cdm-pre'},cEsUSD?'US$':'$'),
          h('input',{type:'text',inputMode:'decimal',className:'inp v4m-num',value:montoTxt,
            placeholder:cEsUSD?(trm>0?(totalCond/trm).toFixed(2):''):fmtNumInput(String(totalCond)),
            onChange:function(e){setMontoTxt(cEsUSD?parseDecimalInput(e.target.value):fmtNumInput(e.target.value));}}),
          h('button',{type:'button',className:'cdm-todo v4m-pulsa'+(montoTxt===''?' on':''),onClick:function(){setMontoTxt('');}},'Todo · '+money(totalCond)))),
      h('div',{className:'cdm-ayuda'},diario?'Se descuenta del interés acumulado. El capital no cambia.'
        :h('span',null,'Se aplica de la cuota más vieja a la más nueva, solo entre las marcadas. Si el monto cae a mitad de una cuota, esa cuota queda ',h('b',null,'condonada en parte'),'.')),
      error==='excede'&&h('div',{className:'cdm-error v4m-caja-peligro'},
        (diario?'El crédito solo tiene ':'Las cuotas marcadas solo tienen ')+money(totalCond)+' de intereses por condonar.'),
      error==='cero'&&h('div',{className:'cdm-error v4m-caja-peligro'},'Escribe un monto mayor que cero.'),
      lista));

  return h(Modal,{onClose:onClose},
    h('div',{className:'v4m-tit',style:{display:'flex',alignItems:'center',gap:8}},
      h(Ico,{name:'dollar',size:16,color:'var(--red)',sw:2.4}),'Liquidar deuda'),
    // La modalidad se ROTULA (el valor de la BD no lleva tildes: «Interes Diario» -> «Interés diario»).
    h('div',{style:{fontSize:12,color:'var(--text3)',marginBottom:14}},cLoan.nombre+' • '+opModalidad(cLoan.modalidad)+(aplicaInteres?' • '+cLoan.tasaMensual+'% mensual':'')),
    h('div',{style:{background:'var(--bg3)',borderRadius:12,padding:'4px 14px',border:'1px solid var(--border)',marginBottom:12}},
      // Los subtitulos son los del Estado de liquidacion (2026-12-23, aprobado por el PO): lo que se ve aqui es lo
      // que dice el papel. En dolares hablan en pesos, como la cifra principal de la ventana.
      rowLine('Capital pendiente',elqCapital(Math.round(cEsUSD?cLoan.montoOrigen*trm:cLoan.montoOrigen),L0.capitalPendiente,fmt),L0.capitalPendiente,'var(--text)'),
      L0.moraCount>0&&L0.intMora>0&&rowLine('Intereses atrasados',elqAtrasados(cLoan,L0,fmt),L0.intMora,'var(--yellow)'),
      // 3.2.0 (Fase 4) — atraso que "Cambiar fecha" metio DENTRO de la cuota transitoria.
      // Va fuera de la casilla de abajo a proposito: no es un periodo por correr que se
      // pacta, es deuda ya causada, asi que se cobra siempre.
      L0.moraConsolidada>0&&rowLine('Intereses atrasados consolidados',
        'Vencieron antes del cambio de día de cobro y quedaron dentro de la cuota del '+fmtD(L0.moraConsolidadaFecha),
        L0.moraConsolidada,'var(--yellow)'),
      // La cuota que vence HOY (2026-12-17): su interes entra solo, sin marcarla en mora ni depender de la
      // casilla. Asi el total de hoy es el mismo de manana.
      L0.cuotasHoy.map(function(c){ return rowLine(rotuloInteresHoy(c),elqCuotaHoy(c),c.interes,'var(--yellow)','lqm-fila-hoy'); }),
      // Unificacion (post-4.0.0): los intereses de los prestamos viejos que este cobra en cuotas
      // aun no vencidas. Son deuda ya causada: se cobran siempre.
      L0.cargaPendiente>0&&rowLine('Intereses de la unificación',
        'Los traían los préstamos unificados y aún no se han cobrado',
        L0.cargaPendiente,'var(--yellow)'),
      // Credito abierto: su interes NO vive en ninguna fila (se deriva del tiempo), asi
      // que sin esta linea el TOTAL incluia un devengo que el desglose no explicaba.
      L0.esDiario&&L0.interesDevengado>0&&rowLine('Interés acumulado',elqDevengo(L0.devengoDet,DV_PESOS),L0.interesDevengado,'var(--yellow)'),
      // Lo que se perdona, restando. La cifra es la diferencia de los dos totales calculados con
      // computeLiquidacion (antes y despues), asi que el desglose siempre suma el total.
      condonacion&&rowLine('Intereses condonados',elqCondonados(condonacion,diario,money),-condonacion.condonado,'var(--purple)','lqm-fila-cond'),
      L0.partialPend>0&&rowLine('Abonos parciales','Ya se pagaron, por eso se descuentan del total',-Math.abs(L0.partialPend),'var(--blue)'),
      // El renglon va corto: la casilla de abajo ya dice de que dia a que dia corre y cuantos dias van.
      L.incluyeProxMes&&rowLine(lblExtra,(L.periodoIrregular&&L.diasCobrados<L.diasPeriodo
        ?'Cobra '+L.diasCobrados+' de los '+L.diasPeriodo+' días del periodo'
        :'Se cobra '+(L.prox&&L.prox.cierre?'':'completo ')+'por adelantado')+', según lo acordado',L.intProxMes,'var(--yellow)')),
    bloqueCond,
    // La casilla es compartida con CronogramaPdfModal (3.1.0): mismas palabras, misma cifra.
    // Con un periodo irregular en curso trae el campo de dias (3.2.0). Un credito abierto que se
    // cierra hoy no tiene casilla (2026-12-10): lo dice una nota (si esta congelado, su aviso).
    L.esDiario&&!L.congelado
      ? h('div',{style:{fontSize:11,color:'var(--text3)',background:'var(--bg3)',border:'1px solid var(--border)',borderRadius:10,padding:'10px 12px',marginBottom:12,lineHeight:1.45}},
          'En un crédito abierto que se cierra hoy no hay un mes siguiente que cobrar por adelantado: se cobra el interés acumulado hasta hoy y el capital.')
      : h(CheckInteresMes,{L:L,checked:incluyeProxMes,onChange:function(){setIncluyeProxMes(!incluyeProxMes);},onDias:setDiasProxMes}),
    h('div',{className:'v4m-total',style:{borderRadius:12,padding:'12px 14px',marginBottom:14,display:'flex',justifyContent:'space-between',alignItems:'center'}},
      h('div',null,
        h('div',{className:'v4m-total-l',style:{fontSize:10,fontWeight:600,letterSpacing:.5}},'TOTAL A LIQUIDAR'),
        h('div',{style:{fontSize:10,color:'var(--text3)',marginTop:2}},condonacion?'Ya sin los '+money(condonacion.condonado)+' condonados':'Lo que debe entregarte el deudor')),
      h('div',{style:{textAlign:'right'}},
        h('div',{className:'mono v4m-total-v',style:{fontSize:20,fontWeight:700}},fmt(L.total)),
        cEsUSD&&usdLinea(copToUsd(L.total,trm),{fontSize:11,fontWeight:500}))),
    // Documento PREVIO al cobro: se entrega, el deudor paga, y solo entonces se confirma.
    // SIN el monto en la etiqueta: el total ya esta destacado justo encima y
    // repetirlo aqui solo compite con el.
    // NO escribe en BD, asi que no necesita _submitGuard; la guarda local solo evita que un
    // doble clic abra dos ventanas de impresion. Con una condonacion, el papel se arma con el estado
    // ya condonado (el total correcto) y nombra lo que se condona.
    h('button',{onClick:function(){
        if(pdfBusy) return;
        setPdfBusy(true);
        try{ generateEstadoLiquidacion(loanD,paysD,datosPago,Object.assign({},optsL,condonacion?{condonacion:condonacion}:{})); }
        finally{ setTimeout(function(){setPdfBusy(false);},600); }
      },disabled:pdfBusy||!!error,className:'btn-primary',style:{background:'transparent',border:'1px solid var(--border)',color:'var(--text2)',cursor:pdfBusy?'wait':'pointer',marginBottom:14,display:'flex',alignItems:'center',justifyContent:'center',gap:8}},
      h(Ico,{name:'receipt',size:15,color:'var(--text3)',sw:2}),
      'Generar PDF de liquidación'),
    h('div',{style:{fontSize:11,color:'var(--text3)',marginBottom:14,lineHeight:1.5}},L.esDiario
      // Credito abierto (2026-12-10): no hay cuotas; se registra un corte con lo devengado y el capital.
      ? 'Al confirmar se registra un corte con el interés acumulado y todo el capital, y el crédito se cerrará.'
      : 'Al confirmar, las cuotas pendientes y en mora se marcarán como pagadas y el préstamo se cerrará.',
      condonacion?' Los '+money(condonacion.condonado)+' condonados quedan anotados en el préstamo y en el Historial; no cuentan como cobro.':''),
    h('button',{onClick:function(){_submitGuard(liqSending,setLiqSending,function(){
        return onConfirm(cLoan.id,L.capitalPendiente,L.intExtra,{esperado:L.total,interesDe:L.intExtra>0?interesProxTxt(L):'',
          // Los dias que se cobran de un periodo irregular: los elige el usuario aqui y el Paz y salvo los nombra.
          diasProx:L.intExtra>0&&L.periodoIrregular?L.diasCobrados:null,condonacion:condonacion,
          condonar:condonacion?(diario?{monto:condonado}:{monto:condonado,cuotas:elegidas.map(function(p){return p.id;})}):null});});},
      disabled:liqSending||!!error,className:'btn-primary',style:{background:liqSending?'var(--bg3)':undefined,border:'1px solid '+(liqSending?'var(--border)':'transparent'),color:liqSending?'var(--text3)':undefined,cursor:liqSending?'not-allowed':'pointer',marginBottom:6}},
      liqSending?'Procesando...':'Confirmar liquidación · '+money(L.total)),
    h('button',{onClick:onClose,className:'btn-primary',style:{background:'var(--bg3)',border:'1px solid var(--border)',color:'var(--text2)'}},'Cancelar'));
}
