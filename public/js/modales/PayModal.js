// public/js/modales/PayModal.js — Registrar un pago (completo o parcial) sobre una cuota.
//
// Extraido de `app.js` en la Etapa 3 (B7) del refactor. Codigo VERBATIM.
//
// El estado global sigue en `App` y baja por PROPS; los callbacks suben igual.
// Sin Context API y sin store.

import { ABtn, Fld, Modal } from '../componentes/base.js';
import { ST } from '../componentes/iconos.js';
import { showError } from '../core/api.js';
import {
  copToUsd, fmt, fmtD, fmtN, fmtNumInput, fmtUSD, parseDecimalInput, parseNum,
} from '../core/format.js';
import { cierraEnDolares, faltaUSD, previoCobro } from '../core/dominio.js';
import { h, useState } from '../core/react.js';
import { _submitGuard, nowStr } from '../core/ui.js';
import { esAbono } from '../core/ids.js';
import { usdLinea } from '../componentes/CifraUSD.js';

// ── PayModal ──────────────────────────────────────────────────────────────────
export function PayModal(props){
  var pay=props.pay,loan=props.loan,allPays=props.allPays||[],onMark=props.onMark,onPartial=props.onPartial,onClose=props.onClose;
  var yaPagado=+pay.partialPaid||0;
  var restante=Math.max(0,pay.cuotaTotal-yaPagado);
  var s1=useState(nowStr()); var fecha=s1[0]; var setFecha=s1[1];
  var s2=useState(pay.observaciones||''); var obs=s2[0]; var setObs=s2[1];
  var trmP=loan&&loan.moneda==='USD'?(+loan.trmAcordada||0):0;
  var s3=useState(restante||''); var copRec=s3[0]; var setCopRec=s3[1];
  // 4.1.4: con un abono previo, el campo de dolares nace con LO QUE FALTA en dolares (`faltaUSD`,
  // la cifra de los papeles). Antes nacia con los dolares YA recibidos: dejarlo asi registraba un
  // pago parcial en vez de completar la cuota.
  var s4=useState(trmP>0&&yaPagado>0&&pay.estadoPago!=='Pagado'?String(faltaUSD(pay,trmP)):(pay.montoUSDRecibido||'')); var usdRec=s4[0]; var setUsdRec=s4[1];
  var s5=useState(false); var genRecibo=s5[0]; var setGenRecibo=s5[1];
  var s6=useState('completo'); var tipoPago=s6[0]; var setTipoPago=s6[1];
  var s7=useState(''); var montoParcial=s7[0]; var setMontoParcial=s7[1];
  var s8=useState(''); var parcialUSD=s8[0]; var setParcialUSD=s8[1];
  var s9=useState(false); var sending=s9[0]; var setSending=s9[1];   // v1.18.1: guarda anti doble-submit
  var so=ST[pay.estadoPago]||{bg:'var(--bg3)',color:'var(--text2)',icon:'?'};
  var esUSD=loan&&loan.moneda==='USD';
  // Abono real = id con '-ab-' (regla canonica). NO usar la heuristica interes===0 && capital>0:
  // la cuota unica de un Prestamo (o un Pago Unico sin ganancia) tambien la cumple y bloqueaba el pago.
  var filaEsAbono=esAbono(pay);
  if(filaEsAbono) return h(Modal,{onClose:onClose},
    h('div',{className:'v4m-tit'},'Detalle Abono Capital'),
    h('div',{style:{background:'var(--bg3)',borderRadius:12,padding:'14px',border:'1px solid var(--border)'}},
      h('div',{style:{fontWeight:700,color:'var(--text)',marginBottom:4}},pay.nombreCliente),
      h('div',{style:{fontSize:12,color:'var(--text2)',marginBottom:8}},fmtD(pay.fechaRecaudo||pay.fechaPago)),
      h('div',{className:'mono',style:{fontSize:20,fontWeight:700,color:'var(--blue)',marginBottom:4}},'Abono: '+fmt(pay.abonoCapital),
        esUSD&&usdLinea(copToUsd(pay.abonoCapital,loan.trmAcordada),{fontSize:13,fontWeight:600,marginLeft:8},'span')),
      h('div',{className:'mono',style:{fontSize:13,color:'var(--text2)'}},'Saldo tras abono: '+fmt(pay.saldoFinal),
        esUSD&&usdLinea(copToUsd(pay.saldoFinal,loan.trmAcordada),{marginLeft:6,fontSize:'inherit'},'span')),
      pay.observaciones&&h('div',{style:{fontSize:11,color:'var(--text3)',marginTop:8,fontStyle:'italic'}},pay.observaciones)));

  // v1.18.1 — GUARDA ANTI DOBLE-SUBMIT (misma doctrina del Bug #29 en AbonoModal). Aqui el
  // riesgo es mayor: PUT /api/payments/:id y POST /partial no son idempotentes, y un pago
  // duplicado contamina montoCOPRecibido, el ledger `recibos` y con ello los KPI de Cobros
  // del Mes y Ganancias. Se libera al resolver la promesa; ante un fallo de API la promesa
  // RESUELVE (API.put/post atrapan el error y devuelven null), nunca rechaza, por eso el
  // release va en el .then y no en un .catch.
  function _run(fn){ _submitGuard(sending,setSending,fn); }
  // 2026-12-11 (decision del PO): el recibo es el MISMO del boton "Cobrar" y lo emite App DESPUES de
  // recargar, con el credito como quedo. Aqui solo se toma lo que despues ya no existe: la cuota y el
  // credito ANTES del pago. Viaja SIEMPRE (2026-12-23): con la casilla sin marcar (`emitir` falso) no se
  // imprime, pero sus datos quedan para generarlo despues desde el Historial.
  function _recibo(caja,usd){
    if(!loan) return null;
    return {emitir:genRecibo,antes:pay,pre:previoCobro(loan,allPays.filter(function(p){return p.prestamoId===loan.id;})),caja:caja,usd:usd};
  }
  function submitParcial(){
    if(sending) return;
    var m=+montoParcial||0;
    if(m<=0){showError('Ingresa el monto del pago parcial');return;}
    // En un prestamo USD el dolar NO es opcional: es lo que define cuanta DEUDA se extingue
    // (se valua a la TRM pactada). Sin el, el backend cae a los COP de caja y la deuda baja
    // de menos cuando la TRM del dia esta por debajo de la pactada — el cliente entrega los
    // dolares pactados y le queda deuda fantasma. Misma doctrina que AbonoModal (v2.0.0).
    if(esUSD&&(+parcialUSD||0)<=0){showError('Ingresa los USD recibidos: en préstamos en dólares son los que definen cuánta deuda se abona');return;}
    // En dolares se compara DOLARES contra lo que falta en dolares (`faltaUSD`, la cifra de los
    // papeles), con medio centavo de tolerancia. Hasta 4.1.3 se comparaba la conversion a pesos
    // contra el restante con UN peso de margen, y pagar justo lo que falta se rechazaba cuando el
    // centavo redondeaba hacia arriba (simulado: casi la mitad de los casos).
    if(esUSD){
      if((+parcialUSD||0)>faltaUSD(pay,trmP)+0.005){showError('Los USD ingresados superan lo que falta de la cuota ('+fmtUSD(faltaUSD(pay,trmP))+')');return;}
    } else if(m>restante){showError('El monto supera el saldo pendiente ('+fmt(restante)+')');return;}
    // v2.3.0: el recibo se emite DESPUES de confirmar la escritura (antes, un fallo de red dejaba en
    // manos del deudor el comprobante de un pago NUNCA registrado). Desde 2026-12-11 lo emite App.
    _run(function(){return onPartial(pay.id,m,fecha,obs,+parcialUSD||0,_recibo(m,+parcialUSD||0));});
  }
  function submitCompleto(){
    if(sending) return;
    if(esUSD&&(!copRec||+copRec<=0)){showError('Ingresa el monto COP recibido para préstamos en USD');return;}
    // Mismo motivo que en el parcial: sin el dolar declarado, el efecto cambiario de este
    // cobro es irregistrable y la cuota se valua con los COP del dia.
    if(esUSD&&(+usdRec||0)<=0){showError('Ingresa los USD recibidos: son los que confirman que la cuota quedó cubierta en dólares');return;}
    if(yaPagado>0){
      // Habia pagos parciales: el recibo es "Pago final" que completa la cuota.
      // 4.1.4: en dolares tiene que COMPLETARLA de verdad. Si los dolares no cubren lo que falta,
      // el backend registraria un parcial y el boton dice "Completar": se avisa antes.
      if(esUSD&&!cierraEnDolares(pay,+usdRec||0,trmP)){showError('Esos USD no cubren lo que falta de la cuota ('+fmtUSD(faltaUSD(pay,trmP))+'): usa Pago parcial');return;}
      // La CAJA son los pesos que entraron de verdad: en dolares, los que el usuario escribio. Hasta
      // 4.1.3 se mandaba el restante (la obligacion a la TRM pactada) y el campo se ignoraba.
      var caja=esUSD?(+copRec||0):restante;
      _run(function(){return onPartial(pay.id,caja,fecha,obs,+usdRec||0,_recibo(caja,+usdRec||0));});
    } else {
      _run(function(){return onMark(pay.id,'Pagado',fecha,obs,+copRec||pay.cuotaTotal,+usdRec||0,_recibo(+copRec||pay.cuotaTotal,+usdRec||0));});
    }
  }

  return h(Modal,{onClose:onClose},
    h('div',{className:'v4m-tit'},'Actualizar Pago'),
    h('div',{style:{background:'var(--bg3)',borderRadius:12,padding:'13px 14px',marginBottom:16,border:'1px solid var(--border)'}},
      h('div',{style:{fontWeight:700,fontSize:14,color:'var(--text)'}},pay.nombreCliente),
      h('div',{style:{fontSize:12,color:'var(--text2)',marginTop:3}},'Cuota '+pay.cuotaN+' - '+fmtD(pay.fechaPago)),
      h('div',{className:'mono',style:{fontWeight:700,fontSize:20,color:'var(--green)',marginTop:6}},fmt(pay.cuotaTotal),
        esUSD&&usdLinea(copToUsd(pay.cuotaTotal,loan.trmAcordada),{fontSize:13,fontWeight:600,marginLeft:8},'span')),
      yaPagado>0&&pay.estadoPago!=='Pagado'&&h('div',{className:'v4m-caja-bien',style:{marginTop:8,padding:'8px 10px',borderRadius:8}},
        h('div',{className:'mono',style:{fontSize:12,color:'var(--green)',fontWeight:700}},'Ya abonado: '+fmt(yaPagado)+' / '+fmt(pay.cuotaTotal)),
        h('div',{className:'mono',style:{fontSize:13,color:'var(--yellow)',fontWeight:700,marginTop:2}},'Pendiente: '+fmt(restante))),
      esUSD&&h('div',{style:{fontSize:11,color:'var(--text2)',marginTop:4}},'Préstamo USD (TRM $'+fmtN(loan.trmAcordada)+') - ingresa COP recibidos'),
      h('div',{style:{marginTop:8}},h('span',{style:{background:so.bg,color:so.color,fontSize:11,fontWeight:700,padding:'3px 10px',borderRadius:99}},so.icon+' '+pay.estadoPago))),

    // Toggle Completo / Parcial — solo si la cuota no esta Pagada
    pay.estadoPago!=='Pagado'&&h('div',{className:'v4m-seg',style:{marginBottom:12}},
      h('button',{type:'button',className:tipoPago==='completo'?'on':'',onClick:function(){setTipoPago('completo');},style:{padding:'8px 10px',fontSize:12}},'Pago completo'),
      h('button',{type:'button',className:tipoPago==='parcial'?'on':'',onClick:function(){setTipoPago('parcial');},style:{padding:'8px 10px',fontSize:12}},'Pago parcial')),

    h(Fld,{label:'Fecha de recaudo'},h('input',{type:'date',value:fecha,onChange:function(e){setFecha(e.target.value);},className:'inp'})),

    // ── Modo Parcial ──
    tipoPago==='parcial'&&pay.estadoPago!=='Pagado'&&h('div',{className:'v4m-caja-aviso',style:{borderRadius:12,padding:'10px 12px',marginBottom:4}},
      h(Fld,{label:'Monto del pago parcial (COP) *'},
        h('input',{type:'text',inputMode:'numeric',value:fmtNumInput(montoParcial),onChange:function(e){setMontoParcial(parseNum(e.target.value));},placeholder:'0',className:'inp v4m-b-aviso'}),
        // En dolares el aviso sale de los USD (abajo): los pesos de caja no deciden si la cuota cierra.
        !esUSD&&montoParcial>0&&h('div',{className:'v4m-num',style:{fontSize:11,marginTop:4,color:+montoParcial>=restante?'var(--green)':'var(--text2)'}},
          +montoParcial>=restante?'Con este pago la cuota quedaría COMPLETA':'Quedarían pendientes: '+fmt(restante-(+montoParcial||0)))),
      esUSD&&h(Fld,{label:'USD recibidos *'},
        h('input',{type:'text',inputMode:'decimal',value:parcialUSD,onChange:function(e){setParcialUSD(parseDecimalInput(e.target.value));},placeholder:'Ej: 120.00',className:'inp v4m-b-info'}),
        (+parcialUSD||0)>0&&(function(){
          var cierra=cierraEnDolares(pay,+parcialUSD,trmP);
          return h('div',{className:'v4m-num',style:{fontSize:11,marginTop:4,color:cierra?'var(--green)':'var(--text2)'}},
            // Lo que quedaria es `faltaUSD` de la cuota DESPUES del pago (la obligacion que este pago
            // extingue es round(usd x TRM pactada)): la misma cifra que la app mostrara luego.
            cierra?'Con este pago la cuota quedaría COMPLETA'
              :'Quedarían pendientes: '+fmtUSD(faltaUSD({cuotaTotal:pay.cuotaTotal,partialPaid:yaPagado+Math.round((+parcialUSD)*trmP)},trmP)));
        })()),
      // Doble entrada visible: el dolar define la deuda que se extingue, los COP son la caja
      // real. La diferencia entre ambos ES el efecto cambiario, y aqui se ve antes de guardar.
      esUSD&&(+parcialUSD||0)>0&&(+montoParcial||0)>0&&(function(){
        var oblig=Math.round((+parcialUSD)*loan.trmAcordada);
        var efecto=(+montoParcial)-oblig;
        var trmImp=Math.round((+montoParcial)/(+parcialUSD));
        return h('div',{style:{fontSize:10.5,color:'var(--text3)',marginTop:6,lineHeight:1.5}},
          'Abona '+fmt(oblig)+' de deuda (TRM pactada $'+fmtN(loan.trmAcordada)+'). ',
          'TRM implícita $'+fmtN(trmImp)+' — ',
          h('span',{style:{color:efecto<0?'var(--red)':'var(--green)',fontWeight:600}},
            (efecto<0?'pérdida':'ganancia')+' por TRM '+fmt(Math.abs(efecto))));
      })()),

    // ── Modo Completo (USD fields) ──
    tipoPago==='completo'&&esUSD&&pay.estadoPago!=='Pagado'&&h('div',{className:'v4m-caja-aviso',style:{borderRadius:12,padding:'10px 12px',marginBottom:4}},
      h(Fld,{label:'COP realmente recibidos *'},
        h('input',{type:'text',inputMode:'numeric',value:fmtNumInput(copRec),onChange:function(e){setCopRec(parseNum(e.target.value));},placeholder:'Monto en pesos recibido',className:'inp v4m-b-aviso'})),
      h(Fld,{label:'USD recibidos *'},
        h('input',{type:'text',inputMode:'decimal',value:usdRec,onChange:function(e){setUsdRec(parseDecimalInput(e.target.value));},placeholder:'Ej: 250.00',className:'inp v4m-b-info'}))),

    h(Fld,{label:'Observaciones'},h('input',{value:obs,onChange:function(e){setObs(e.target.value);},placeholder:'Notas opcionales...',className:'inp'})),
    pay.estadoPago!=='Pagado'&&h('label',{style:{display:'flex',alignItems:'center',gap:8,marginTop:14,cursor:'pointer',fontSize:12,color:'var(--text2)'}},
      h('input',{type:'checkbox',checked:genRecibo,onChange:function(){setGenRecibo(!genRecibo);},style:{width:16,height:16,cursor:'pointer'}}),
      'Generar recibo de pago'),
    // Los 4 botones escriben en BD y comparten la MISMA guarda: mientras una operacion esta
    // en vuelo ninguno acepta clicks (evita tanto el doble submit como disparar dos cambios
    // de estado contradictorios sobre la misma cuota).
    h('div',{style:{display:'flex',gap:8,marginTop:14}},
      pay.estadoPago!=='Pagado'&&tipoPago==='completo'&&h(ABtn,{tono:'pri',disabled:sending,onClick:submitCompleto,icon:'check', label:sending?'Registrando...':(yaPagado>0?'Completar':'Pagado')}),
      pay.estadoPago!=='Pagado'&&tipoPago==='parcial' &&h(ABtn,{tono:'aviso',disabled:sending,onClick:submitParcial, icon:'check', label:sending?'Registrando...':'Registrar parcial'}),
      pay.estadoPago!=='En Mora'   &&h(ABtn,{tono:'peligro',disabled:sending,onClick:function(){_run(function(){return onMark(pay.id,'En Mora',  null, obs,0,0);});}, icon:'alert', label:sending?'...':'En Mora'}),
      pay.estadoPago!=='Pendiente' &&h(ABtn,{tono:'neutro',disabled:sending,onClick:function(){_run(function(){return onMark(pay.id,'Pendiente',null, obs,0,0);});}, icon:'clock', label:sending?'...':'Pendiente'})));
}
