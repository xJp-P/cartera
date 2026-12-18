// public/js/modales/LoanModal.js — Crear o editar un prestamo, con bloqueo de campos sensibles.
//
// Extraido de `app.js` en la Etapa 3 (B7) del refactor. Codigo VERBATIM.
//
// El estado global sigue en `App` y baja por PROPS; los callbacks suben igual.
// Sin Context API y sin store.

import { Fld, Modal } from '../componentes/base.js';
import { Ico } from '../componentes/iconos.js';
import { showError } from '../core/api.js';
import {
  pmt, filasPreview, aplicarTransitoriaPreview, infoPrimerPeriodo, primerPagoDe, primerPagoRegular,
} from '../core/calculo.js';
import { MODALIDAD_DIARIA, diasEntre, congelamientosDe, diasQuincenaCalendario } from '../core/dominio.js';
import {
  copToUsd, fmt, fmtD, fmtN, fmtNumInput, fmtUSD, parseDecimalInput, parseIntInput, parseNum,
} from '../core/format.js';
import { h, useMemo, useState } from '../core/react.js';
import { addDays, contiene, freqCuotaLabel, nowStr } from '../core/ui.js';
import { opModalidad } from '../core/operacion.js';
import { usdLinea } from '../componentes/CifraUSD.js';

// ── LoanModal ─────────────────────────────────────────────────────────────────
export function LoanModal(props){
  var loan=props.loan,trm=props.trm,onSave=props.onSave,onClose=props.onClose;
  var allPays=props.pays||[];
  var prefill=loan&&loan._prefill||{};
  var calcPre=loan&&loan._calcPrefill||{};
  // v1.9.0 — Bloqueo de campos sensibles: si el prestamo tiene actividad financiera
  // (cuotas pagadas, abonos a capital o cuotas en mora), los campos que afectan a la
  // amortizacion (PMT/NPER/fechas/TRM) quedan deshabilitados para preservar la integridad
  // matematica del cronograma ya pactado con el deudor.
  var hasActivity=(function(){
    if(!loan||!loan.id) return false;
    // Mora consolidada por un cambio de dia (3.2.0): es deuda causada que vive en el prestamo,
    // no en una cuota. Editar el calendario la borraria; el backend lo trata igual.
    if((+loan.periodoIrregularMora||0)>0) return true;
    // Unificacion (post-4.0.0): sus cifras son las que se trasladaron de los prestamos viejos.
    if(loan.unificaDe) return true;
    // Congelar (post-4.1.6): con un congelamiento en su historia, el calendario y la cuota de cierre
    // son decisiones guardadas; el backend tambien bloquea esos campos.
    if(loan.congeladoDesde||congelamientosDe(loan).length) return true;
    return allPays.some(function(p){
      if(String(p.prestamoId)!==String(loan.id)) return false;
      if(p.estadoPago==='Pagado') return true;          // cuotas pagadas o abonos a capital
      if(p.estadoPago==='En Mora') return true;          // cuotas en mora (deuda causada)
      return false;
    });
  })();
  var lockSens=hasActivity&&!(loan&&(loan._prefill||loan._calcPrefill)); // solo bloquea en edicion real, no en prefill desde calc
  // Primer pago de un prestamo que se EDITA: la fecha de su cuota 1 tal como quedo guardada
  // (un cambio de dia posterior la pudo mover); si no hay fila, la que dan su base y su dia.
  var primerPagoGuardado=(function(){
    if(!loan||!loan.id||loan._prefill||loan._calcPrefill) return '';
    var f1=allPays.filter(function(p){ return String(p.id)===String(loan.id)+'-1'; })[0];
    return f1?f1.fechaPago:primerPagoDe(loan);
  })();
  var freqInicial=calcPre.frecuencia||loan&&loan.frecuencia||'Mensual';
  // Bloque 5 — QUINCENA DE CALENDARIO: un quincenal nuevo (o uno que pasa a quincenal en esta
  // edicion) cobra en dos dias fijos del mes; uno que ya era quincenal conserva su calendario (los
  // viejos, cada 14 dias). Es la misma regla de POST y PUT /api/loans.
  function calQ(freq){
    if(freq!=='Quincenal') return false;
    if(!loan||!loan.id||loan._prefill||loan._calcPrefill||loan.frecuencia!=='Quincenal') return true;
    return +loan.quincenaCalendario===1;
  }
  var primerPagoElegido=!!primerPagoGuardado&&primerPagoGuardado!==primerPagoRegular(loan.fechaInicio, loan.frecuencia, calQ(loan.frecuencia));
  var fs=useState({
    nombre:prefill.nombre||loan&&loan.nombre||'',cedula:prefill.cedula||loan&&loan.cedula||'',telefono:prefill.telefono||loan&&loan.telefono||'',
    moneda:calcPre.moneda||loan&&loan.moneda||'COP',montoOrigen:calcPre.montoOrigen||loan&&loan.montoOrigen||'',
    trmAcordada:calcPre.trmAcordada||loan&&loan.trmAcordada||trm,tasaMensual:calcPre.tasaMensual||loan&&loan.tasaMensual||'',
    plazoMeses:calcPre.plazoMeses||loan&&loan.plazoMeses||'',modalidad:calcPre.modalidad||(loan&&loan.modalidad==='Intereses Indefinido'?'Intereses':(loan&&loan.modalidad||'Intereses')),
    frecuencia:freqInicial,
    fechaInicio:loan&&loan.fechaInicio||nowStr(),
    fechaDevolucion:loan&&loan.fechaDevolucion||'',
    // v1.10.0 — campos para modalidad Pago Unico
    // gananciaFija siempre se persiste en COP; gananciaInput es el valor visible (puede ser % o COP)
    gananciaFija:loan&&loan.gananciaFija||0,
    // v1.12.x FIX: al EDITAR un Pago Unico con ganancia guardada, reconstruir el modo. Solo se
    // persiste gananciaFija (COP absoluto), NO el modo original -> lo representamos como "monto
    // fijo" (exacto, sin perdida). El input va en la moneda del prestamo (USD = gananciaFija/TRM).
    // Antes quedaba fijo en 'pct' con el COP absoluto en el input -> calculaba 25000% del capital.
    gananciaMode:(loan&&loan.modalidad==='Pago Unico'&&(+loan.gananciaFija||0)>0)?'monto':'pct',
    gananciaInput:(loan&&(+loan.gananciaFija||0)>0)
      ?String(Math.round((loan.moneda==='USD'&&(+loan.trmAcordada||0)>0)?(+loan.gananciaFija/+loan.trmAcordada):+loan.gananciaFija))
      :'',
    estado:loan&&loan.estado||'Activo',notas:loan&&loan.notas||'',
    // 3.2.0 — PRIMER PAGO. Al crear nace un periodo despues del inicio (lo de siempre) y lo sigue
    // mientras nadie lo toque. Al editar muestra el primer pago REAL del prestamo; si no es el
    // regular, cuenta como elegido a mano (no se mueve solo al cambiar la fecha de inicio).
    primerPago:primerPagoGuardado||primerPagoRegular(loan&&loan.fechaInicio||nowStr(), freqInicial, calQ(freqInicial)),
    primerPagoManual:primerPagoElegido,
    // 3.3.0 — la DECISION del primer periodo ('completo' | 'proporcional') y el CASO en que se
    // tomo ('gracia' | 'sinGracia', ver `infoPrimerPeriodo`). `null` = nadie eligio: vale la
    // opcion por defecto del caso, que con dias de sobra es PERDONAR (decision del PO). Se guarda
    // el caso porque 'completo' no significa lo mismo en los dos: si la fecha pasa de sobrar dias
    // a faltar (o al reves) la pregunta es otra y vuelve su opcion por defecto.
    primerPeriodo:primerPagoElegido?(+loan.periodoIrregularN===1?'proporcional':'completo'):null,
    primerPeriodoCaso:primerPagoElegido?infoPrimerPeriodo(0,0,loan.fechaInicio,primerPagoGuardado,loan.frecuencia,calQ(loan.frecuencia)).caso:null
  });
  var f=fs[0]; var setF=fs[1];
  var isNew=!loan||!!loan._prefill||!!loan._calcPrefill;
  // La fecha de inicio y la frecuencia arrastran al primer pago mientras este no se haya elegido
  // a mano: el regular es un periodo despues del inicio, y el periodo depende de la frecuencia.
  function setFechaInicio(v){
    setF(function(p){
      var n=Object.assign({},p); n.fechaInicio=v;
      if(!p.primerPagoManual) n.primerPago=primerPagoRegular(v, p.frecuencia, calQ(p.frecuencia));
      return n;
    });
  }
  function setFrecuencia(v){
    setF(function(p){
      var n=Object.assign({},p); n.frecuencia=v;
      if(!p.primerPagoManual) n.primerPago=primerPagoRegular(p.fechaInicio, v, calQ(v));
      return n;
    });
  }
  function setPrimerPago(v){
    setF(function(p){ return Object.assign({},p,{primerPago:v,primerPagoManual:true}); });
  }
  function set(k,v){setF(function(p){var n=Object.assign({},p);n[k]=v;return n;});}
  // v1.11.x — Selector "Cliente nuevo / existente" (solo al dar de alta un prestamo). La app asocia por
  // NOMBRE (no hay persona_id): elegir un cliente existente reusa su nombre/cedula/telefono y el backend
  // lo consolida en el mismo perfil (identico a crear el prestamo desde el perfil del deudor).
  var clientes=props.clientes||[];
  var coS=useState(false); var clientOpen=coS[0]; var setClientOpen=coS[1];
  // QA7: elegir una sugerencia prefilla los datos del cliente existente (asocia por nombre; el
  // backend lo consolida igual que crear el prestamo desde el perfil del deudor).
  function pickCliente(c){
    setF(function(p){return Object.assign({},p,{nombre:c.nombre,cedula:c.cedula||'',telefono:c.telefono||''});});
    setClientOpen(false);
  }
  // Autocompletado hibrido sobre el campo Nombre: filtra clientes por substring; oculto si el input
  // esta vacio o coincide exacto con un cliente (mismo patron que DebtModal).
  // 4.1.3: la coincidencia EXACTA compara en NFC, como guarda el backend.
  var cliQ=(f.nombre||'').trim(), cliQL=cliQ.normalize('NFC').toLowerCase();
  var cliExact=clientes.some(function(c){return (c.nombre||'').normalize('NFC').toLowerCase()===cliQL;});
  var clientesMatch=(cliQ&&!cliExact)?clientes.filter(function(c){return contiene(c.nombre,cliQ);}).slice(0,8):[];
  var cliOpen=clientOpen&&clientesMatch.length>0;
  // Compras fraccionadas de USD
  var comprasIniciales=function(){
    if(loan&&loan.comprasUSD){try{var p=typeof loan.comprasUSD==='string'?JSON.parse(loan.comprasUSD):loan.comprasUSD;if(Array.isArray(p)&&p.length>0)return p.map(function(c){return {monto:c.monto,tasa:c.tasa,totalCOP:((+c.monto)>0&&(+c.tasa)>0)?Math.round((+c.monto)*(+c.tasa)):''};});}catch(_){}}
    return [{monto:'',tasa:'',totalCOP:''},{monto:'',tasa:'',totalCOP:''}];
  };
  var cus=useState(comprasIniciales()); var compras=cus[0]; var setCompras=cus[1];
  var cfs=useState(!!(loan&&loan.comprasUSD&&loan.comprasUSD.length>2)); var compraFrac=cfs[0]; var setCompraFrac=cfs[1];
  // v1.11.x — "Total pagado en COP" del modo simple: auxiliar de UI (NO se persiste). Init derivado al editar.
  var tcS=useState(loan&&loan.moneda==='USD'&&(+loan.trmAcordada)>0&&(+loan.montoOrigen)>0?Math.round((+loan.montoOrigen)*(+loan.trmAcordada)):''); var totalCOPInput=tcS[0]; var setTotalCOPInput=tcS[1];
  // Cálculo ponderado en vivo (solo filas con valores válidos)
  var comprasValidas=compras.filter(function(c){return (+c.monto)>0&&(+c.tasa)>0;});
  var totalUSDComprado=comprasValidas.reduce(function(s,c){return s+(+c.monto);},0);
  var totalCOPInvertido=comprasValidas.reduce(function(s,c){return s+(+c.monto)*(+c.tasa);},0);
  var tasaPromedio=totalUSDComprado>0?Math.round(totalCOPInvertido/totalUSDComprado):0;
  var aplicaFracc=f.moneda==='USD'&&compraFrac;
  // Cuando hay compras fraccionadas válidas, la trmAcordada efectiva es la promedio
  var trmEfectiva=aplicaFracc&&tasaPromedio>0?tasaPromedio:(+f.trmAcordada||0);
  var excedeMonto=aplicaFracc&&(+f.montoOrigen||0)>0&&totalUSDComprado>(+f.montoOrigen||0);
  var faltaUSD=aplicaFracc&&(+f.montoOrigen||0)>0&&totalUSDComprado>0&&totalUSDComprado<(+f.montoOrigen||0);
  function setCompra(i,k,v){setCompras(function(prev){var n=prev.slice();n[i]=Object.assign({},n[i]);n[i][k]=v;return n;});}
  // Derivacion por fila: monto USD + (tasa | totalCOP) -> calcula el faltante. Todo sincronico (sin useEffect).
  function setCompraField(i,field,value){
    setCompras(function(prev){
      var n=prev.slice(); var row=Object.assign({},n[i]); row[field]=value;
      var usd=+row.monto||0;
      if(field==='totalCOP'){ if(usd>0) row.tasa=(+value)>0?Math.round((+value)/usd):''; }
      else if(field==='tasa'){ if(usd>0) row.totalCOP=(+value)>0?Math.round((+value)*usd):''; }
      else if(field==='monto'){ if(usd>0){ if((+row.tasa)>0) row.totalCOP=Math.round((+row.tasa)*usd); else if((+row.totalCOP)>0) row.tasa=Math.round((+row.totalCOP)/usd); } }
      n[i]=row; return n;
    });
  }
  function addCompra(){setCompras(function(prev){return prev.concat([{monto:'',tasa:'',totalCOP:''}]);});}
  function delCompra(i){setCompras(function(prev){if(prev.length<=1)return prev;var n=prev.slice();n.splice(i,1);return n;});}
  // Modo simple: Tasa <-> Total COP derivados via Capital USD (todo sincronico, sin useEffect -> sin loops)
  function syncSimpleFromTasa(v){ set('trmAcordada',v); var usd=+f.montoOrigen||0; if(usd>0) setTotalCOPInput((+v)>0?Math.round((+v)*usd):''); }
  function syncSimpleFromTotal(v){ setTotalCOPInput(v); var usd=+f.montoOrigen||0; if(usd>0) set('trmAcordada',(+v)>0?Math.round((+v)/usd):''); }
  function syncMonto(raw){ var v=parseNum(raw); set('montoOrigen',v); if(f.moneda==='USD'&&!compraFrac){ var usd=+v||0; if(usd>0){ if((+f.trmAcordada)>0) setTotalCOPInput(Math.round((+f.trmAcordada)*usd)); else if((+totalCOPInput)>0) set('trmAcordada',Math.round((+totalCOPInput)/usd)); } } }
  var esSI=f.modalidad==='Intereses';
  var esUnaCuota=f.modalidad==='Prestamo'||f.modalidad==='Pago Unico'; // v1.10.0: ambas son 1 cuota
  // Credito abierto: sin plazo, sin frecuencia y sin cronograma. Solo capital, tasa y
  // fecha de inicio — que PUEDE ser pasada: el motor devenga los dias transcurridos.
  var esDiarioF=f.modalidad===MODALIDAD_DIARIA;
  var montoCOP=f.moneda==='USD'?Math.round((+f.montoOrigen||0)*(trmEfectiva||1)):(+f.montoOrigen||0);
  // v1.10.0 — Calculo de ganancia para Pago Unico segun modo elegido
  // gananciaCOPCalc es el valor efectivo en COP que se va a persistir/mostrar
  var gananciaCOPCalc=(function(){
    if(f.modalidad!=='Pago Unico') return 0;
    var val=+f.gananciaInput||0;
    if(val<=0) return 0;
    if(f.gananciaMode==='pct') return Math.round(montoCOP*val/100);
    // modo 'monto': si la moneda es USD el input son USD → convertir a COP con TRM
    if(f.moneda==='USD'&&trmEfectiva>0) return Math.round(val*trmEfectiva);
    return Math.round(val);
  })();
  // % implicito derivado para el indicador de equivalencia
  var gananciaPctImpl=montoCOP>0?Math.round(gananciaCOPCalc/montoCOP*10000)/100:0;
  // 3.2.0 — PRIMER PAGO. Se elige donde hay cuotas periodicas: Intereses y C+I, en las tres
  // frecuencias desde 3.3.0 (el motor las sabe usar desde la Fase 1). Prestamo y Pago Unico ya
  // piden su fecha exacta; el credito abierto no tiene cuotas.
  var muestraPrimerPago=f.modalidad==='Intereses'||f.modalidad==='Capital + Intereses';
  var freqPP=f.frecuencia||'Mensual';
  var calPP=calQ(freqPP);
  var infoPP=infoPrimerPeriodo(montoCOP,f.tasaMensual,f.fechaInicio,f.primerPago,freqPP,calPP);
  // Bloque 5: en la quincena de calendario el 31 no es dia de cobro (el fin de mes es el 30).
  var primerPago31=muestraPrimerPago&&!!infoPP.dia31;
  var primerPagoInvalido=muestraPrimerPago&&(!f.primerPago||!f.fechaInicio||f.primerPago<=f.fechaInicio||primerPago31);
  // La pregunta del primer periodo solo existe si el primer pago no cae un periodo despues del
  // inicio y hay interes que repartir. Sin limite superior: un "tiempo muerto" de meses es valido.
  var ofrecePrimerPeriodo=muestraPrimerPago&&!primerPagoInvalido&&infoPP.irregular&&(+f.tasaMensual||0)>0;
  // La decision vigente: la elegida, si se eligio para ESTE caso; si no, la del caso.
  var modoPP=(f.primerPeriodo&&f.primerPeriodoCaso===infoPP.caso)?f.primerPeriodo:infoPP.modoPorDefecto;
  var prorrateaPrimero=ofrecePrimerPeriodo&&modoPP==='proporcional';
  // Los textos del primer periodo se arman con el periodo de la frecuencia, para que la misma
  // pregunta se lea igual en semanal, quincenal y mensual.
  var PERIODO_PP=({
    Semanal:{un:'una semana',completo:'la semana completa',nota:' (7 días)',regular:'Una semana después del inicio'},
    Quincenal:calPP?{un:'una quincena',completo:'la quincena completa',nota:' (medio mes)',regular:'Una quincena después del inicio'}
      :{un:'una quincena',completo:'la quincena completa',nota:' (14 días)',regular:'Dos semanas después del inicio'},
    Mensual:{un:'un mes',completo:'el mes completo',nota:'',regular:'Un mes después del inicio'}
  })[freqPP]||{un:'un mes',completo:'el mes completo',nota:'',regular:'Un mes después del inicio'};
  function nDias(n){ return n+(n===1?' día':' días'); }
  function losDias(n){ return n===1?'1 día':'los '+n+' días'; }
  var DIAS_SEMANA=['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
  // Como siguen las cuotas despues del primer pago: el mismo dia de la semana o del mes.
  var luegoPP=(function(){
    if(!f.primerPago) return '';
    var dSem=DIAS_SEMANA[new Date(f.primerPago+'T12:00:00').getDay()], dMes=+f.primerPago.slice(8,10);
    if(freqPP==='Semanal') return 'cada '+dSem;
    if(freqPP==='Quincenal'&&calPP){ var dq=diasQuincenaCalendario(dMes); return 'el '+dq[0]+' y el '+dq[1]+' de cada mes'+(dq[1]>=29?' (en febrero, el último día)':''); }
    if(freqPP==='Quincenal') return 'un '+dSem+' de por medio (cada 14 días)';
    return 'el '+dMes+' de cada mes'+(dMes>28?' (o el último día)':'');
  })();
  // Fecha corta para la linea de la gracia: el año solo si el periodo cruza de año.
  function fCortaPP(iso){
    var o={day:'numeric',month:'short'};
    if(f.fechaInicio&&f.primerPago&&f.fechaInicio.slice(0,4)!==f.primerPago.slice(0,4)) o.year='numeric';
    return new Date(iso+'T12:00:00').toLocaleDateString('es-CO',o);
  }
  var conGracia=infoPP.caso==='gracia';
  var preguntaPP=conGracia
    ?'El primer pago llega '+nDias(infoPP.dias)+' después del inicio: más que '+PERIODO_PP.un+' normal'+PERIODO_PP.nota+'. ¿Qué hacer con los días de más?'
    :(infoPP.dias<infoPP.diasRegular
      ?'El primer pago llega '+nDias(infoPP.dias)+' después del inicio: antes de completar '+PERIODO_PP.un+PERIODO_PP.nota+'. ¿Cuánto interés cobra la primera cuota?'
      :'El primer pago no cae '+PERIODO_PP.un+' después del inicio. ¿Cuánto interés cobra la primera cuota?');
  // [modo, titulo, detalle, interes]. La opcion por defecto del caso va primero.
  var opcionesPP=conGracia
    ?[['completo','Perdonar '+nDias(infoPP.graciaDias)+' (dar días de gracia)','La primera cuota cobra '+PERIODO_PP.un+' de interés; los días de gracia no se cobran nunca',infoPP.interesCompleto],
      ['proporcional','Cobrar '+losDias(infoPP.dias),'La primera cuota cobra el interés de todo el tiempo',infoPP.interesProporcional]]
    :[['proporcional','Cobrar '+(infoPP.dias<infoPP.diasRegular?'solo ':'')+losDias(infoPP.dias),null,infoPP.interesProporcional],
      ['completo','Cobrar '+PERIODO_PP.completo,null,infoPP.interesCompleto]];
  var preview=useMemo(function(){
    if(!montoCOP) return {cuota:0,totalInt:0,rows:[],totalPagar:0};
    var n=+f.plazoMeses||12;
    var rMensual=+f.tasaMensual/100;
    var freq=f.frecuencia||'Mensual';
    var r=freq==='Semanal'?rMensual/4.33:freq==='Quincenal'?rMensual/2:rMensual;
    var c;
    if(f.modalidad==='Prestamo'){c=montoCOP;}
    else if(f.modalidad==='Pago Unico'){c=montoCOP+gananciaCOPCalc;}
    else if(f.modalidad==='Intereses'){c=Math.round(montoCOP*r);}
    // Credito abierto: no hay cuota. Lo que se previsualiza es el interes que genera
    // UN DIA, que es la unidad real del producto. Sin esta rama caeria en el PMT con
    // plazo 0 y daria Infinity.
    else if(f.modalidad===MODALIDAD_DIARIA){c=Math.round(montoCOP*rMensual/30);}
    else{c=Math.round(pmt(r,n,montoCOP));}
    // Cronograma tentativo. El bucle vive en `filasPreview` (core/calculo.js), espejo
    // del motor: antes esta copia y la de CalcView desviaban la ultima cuota (Bug #51).
    var rows=[];
    // 4.2.1: el credito abierto NO tiene cronograma. Su `c` es el interes de un dia, y pasado por
    // `filasPreview` armaba "cuotas" de ese interes con abonos a capital negativos y un saldo que crecia.
    if(c>0&&f.modalidad!==MODALIDAD_DIARIA){
      if(f.modalidad==='Prestamo'){
        rows.push({n:1,interes:0,capital:montoCOP,cuota:montoCOP,saldo:0});
      } else if(f.modalidad==='Pago Unico'){
        // v1.10.0 — 1 cuota: interes = ganancia, capital = montoCOP
        rows.push({n:1,interes:gananciaCOPCalc,capital:montoCOP,cuota:montoCOP+gananciaCOPCalc,saldo:0});
      } else {
        var nFilas=f.modalidad==='Intereses'?Math.min(n||12,24):n;
        rows=filasPreview(montoCOP,r,nFilas,f.modalidad==='Intereses',c);
        // Primer periodo proporcional: la cuota 1 cobra sus dias reales, con el MISMO espejo del
        // motor que usa el cobro. El prestamo aun no existe, asi que se le da una identidad de paso.
        if(prorrateaPrimero){
          aplicarTransitoriaPreview({id:'nuevo',modalidad:f.modalidad,frecuencia:freq,tasaMensual:+f.tasaMensual||0,quincenaCalendario:calPP?1:0,
            periodoIrregularN:1,periodoIrregularDesde:f.fechaInicio,periodoIrregularMora:0},
            rows,1,montoCOP,[{id:'nuevo-1',fechaPago:f.primerPago}]);
        }
      }
    }
    var totalInt=rows.reduce(function(s,r){return s+r.interes;},0);
    var totalPagar=rows.reduce(function(s,r){return s+r.cuota;},0);
    return {cuota:c,totalInt:totalInt,rows:rows,totalPagar:totalPagar};
  },[montoCOP,f.tasaMensual,f.plazoMeses,f.modalidad,f.frecuencia,gananciaCOPCalc,prorrateaPrimero,f.fechaInicio,f.primerPago]);
  // Post-4.0.0 (punto 2 del PO): lo que RINDE el prestamo, sacado de las MISMAS filas del
  // cronograma tentativo (la Calculadora ya lo mostraba como "Ganancia en intereses"). Por modalidad:
  //  - C+I: el interes de todas las cuotas y el total a recibir (capital + intereses).
  //  - Intereses: el plazo es indefinido y no hay "total": se proyecta UN AÑO de cuotas (12, 24 o 52),
  //    con la primera tal como sale (si es proporcional, con sus dias reales).
  //  - Pago Unico: la ganancia pactada (el total ya va en la primera linea). Prestamo: sin interes.
  //  - Interes Diario: el interes de 30 dias sobre el capital (la convencion dias/30 del motor).
  var rinde=(function(){
    if(!(preview.cuota>0)) return null;
    var m=f.modalidad;
    if(m==='Prestamo') return null;
    if(m==='Pago Unico') return gananciaCOPCalc>0?{rot:'Ganancia pactada',gan:gananciaCOPCalc}:null;
    if(m===MODALIDAD_DIARIA) return {rot:'Interés de un mes (30 días)',gan:Math.round(montoCOP*(+f.tasaMensual||0)/100)};
    if(m==='Intereses'){
      var per=f.frecuencia==='Semanal'?52:f.frecuencia==='Quincenal'?24:12;
      var prim=preview.rows.length?preview.rows[0].interes:preview.cuota;
      return {rot:'Ganancia en un año ('+per+' cuotas)',gan:prim+preview.cuota*(per-1)};
    }
    return {rot:'Ganancia en intereses ('+preview.rows.length+' cuotas)',gan:preview.totalInt,
      totRot:'Total a recibir (capital + intereses)',tot:preview.totalPagar};
  })();
  var scs=useState(false); var showCronoLoan=scs[0]; var setShowCronoLoan=scs[1];
  // Anti-doble-clic: bloquea el boton tras el primer click para evitar duplicados
  var sub=useState(false); var isSubmitting=sub[0]; var setIsSubmitting=sub[1];
  function submit(){
    if(isSubmitting) return; // bloqueo defensivo
    var needsPlazo=f.modalidad==='Capital + Intereses';
    var errores=[];
    if(!f.nombre.trim()) errores.push('Nombre');
    if(!f.montoOrigen||+f.montoOrigen<=0) errores.push('Monto');
    if(needsPlazo&&(!f.plazoMeses||+f.plazoMeses<=0)) errores.push('Plazo');
    if(errores.length>0){showError('Falta completar: '+errores.join(', '));return;}
    if(aplicaFracc&&comprasValidas.length===0){showError('Agrega al menos una compra válida o desactiva las compras fraccionadas');return;}
    if(aplicaFracc&&excedeMonto){showError('El total de compras ('+Math.round(totalUSDComprado).toLocaleString('es-CO')+' USD) excede el monto del préstamo');return;}
    var esPrestamo=f.modalidad==='Prestamo';
    var esPagoUnico=f.modalidad==='Pago Unico';
    var esUnaCuotaSubmit=esPrestamo||esPagoUnico;
    if(esUnaCuotaSubmit&&!f.fechaDevolucion){showError('Falta la fecha de pago');return;}
    // v1.10.0 — Pago Unico debe tener ganancia >= 0 (puede ser 0 si el user quiere sin ganancia)
    if(esPagoUnico&&(+f.gananciaInput||0)<0){showError('La ganancia no puede ser negativa');return;}
    // 3.2.0 — el primer pago tiene que caer DESPUES del inicio. Sin tope superior (regla del PO).
    // (`modoPP` viaja como `primerPeriodo`: la decision vigente, elegida o por defecto.)
    if(muestraPrimerPago&&!lockSens&&primerPago31){showError('En la quincena de calendario el cobro del fin de mes es el 30: elige el 30');return;}
    if(muestraPrimerPago&&!lockSens&&primerPagoInvalido){showError('El primer pago debe ser posterior a la fecha de inicio');return;}
    var base=isNew?{}:(loan||{});
    var diaPagoAuto=new Date(f.fechaInicio+'T12:00:00').getDate();
    var trmFinal=aplicaFracc&&tasaPromedio>0?tasaPromedio:(+f.trmAcordada||0);
    var comprasFinal=aplicaFracc&&comprasValidas.length>0?JSON.stringify(comprasValidas.map(function(c){return {monto:+c.monto,tasa:+c.tasa};})):'';
    var extra={
      montoOrigen:+f.montoOrigen,trmAcordada:trmFinal,montoCOP:montoCOP,
      tasaMensual:esUnaCuotaSubmit?0:(+f.tasaMensual||0),
      plazoMeses:esUnaCuotaSubmit?1:(+f.plazoMeses||0),
      diaPago:diaPagoAuto,
      // El credito abierto no cobra por frecuencia (devenga por dias), pero la columna
      // es NOT NULL con default: se normaliza para que ninguna ruta lea un valor suelto.
      frecuencia:(esUnaCuotaSubmit||f.modalidad===MODALIDAD_DIARIA)?'Mensual':(f.frecuencia||'Mensual'),
      comprasUSD:comprasFinal,
      gananciaFija:esPagoUnico?gananciaCOPCalc:0,
      // 3.2.0 — la DECISION del primer pago. El backend la traduce a dia de pago, base del
      // cronograma y cuota transitoria (`resolverPrimerPago`); `diaPago` de arriba solo cuenta
      // cuando no viaja. Con campos bloqueados no se manda: el backend congela el calendario.
      primerPago:(muestraPrimerPago&&!lockSens)?f.primerPago:undefined,
      primerPeriodo:(muestraPrimerPago&&!lockSens)?modoPP:undefined
    };
    if(esUnaCuotaSubmit&&f.fechaDevolucion) extra.fechaDevolucion=f.fechaDevolucion;
    // Defense-in-depth (v1.9.0): si los campos sensibles estan bloqueados, sobrescribir
    // con los valores ORIGINALES del prestamo antes de enviar al backend. Asi, aunque el
    // `disabled` falle por algun bug de UI, la BD nunca se corrompe.
    // (Object.assign({},base,f,extra) hace que `extra` gane sobre `f` — sufuciente.)
    if(lockSens&&loan){
      extra.moneda=loan.moneda;
      extra.montoOrigen=loan.montoOrigen;
      extra.trmAcordada=loan.trmAcordada;
      extra.montoCOP=loan.montoCOP;
      extra.tasaMensual=loan.tasaMensual;
      extra.plazoMeses=loan.plazoMeses;
      extra.modalidad=loan.modalidad;
      extra.frecuencia=loan.frecuencia;
      extra.fechaInicio=loan.fechaInicio;
      extra.fechaDevolucion=loan.fechaDevolucion||'';
      extra.comprasUSD=loan.comprasUSD||'';
      // v1.10.0: gananciaFija tambien queda bloqueada si hay actividad
      extra.gananciaFija=loan.gananciaFija||0;
      // 3.2.0: el dia de pago tambien. Antes viajaba siempre el dia de la fecha de inicio, y
      // editar una nota de un prestamo con el dia cambiado movia todas sus cuotas pendientes.
      extra.diaPago=loan.diaPago;
    }
    var payload=Object.assign({},base,f,extra);
    delete payload.primerPagoManual;                       // estado de la pantalla, no del prestamo
    delete payload.primerPeriodoCaso;
    if(payload.primerPago===undefined){ delete payload.primerPago; delete payload.primerPeriodo; }
    setIsSubmitting(true);
    onSave(payload);
    // Safety net: si por alguna razon el modal sigue abierto despues de 5s, re-habilitar el boton
    setTimeout(function(){setIsSubmitting(false);},5000);
  }
  // 4.1.3 (decisiones del PO): corregir el nombre lo corrige en TODOS los prestamos del cliente y en
  // todas sus cuotas (PUT /api/loans/:id). Se avisa ANTES de guardar: cuantos prestamos mas cambian, y
  // si el nombre nuevo ya es el de otro cliente (sus prestamos quedarian juntos en Cartera). El
  // backend guarda el nombre en NFC, asi que la comparacion tambien.
  var nombreNFC=String(f.nombre||'').normalize('NFC');
  var renombra=!isNew&&!!loan&&!!nombreNFC.trim()&&nombreNFC!==loan.nombre;
  var otrosDelCliente=renombra?((clientes.filter(function(c){return c.nombre===loan.nombre;})[0]||{loans:[]}).loans.filter(function(l){return l.id!==loan.id;})):[];
  var seUneCon=renombra?(clientes.filter(function(c){return c.nombre===nombreNFC;})[0]||null):null;
  return h(Modal,{onClose:onClose,tall:true,wide:true},
    h('div',{className:'v4m-tit'},!isNew?'Editar Préstamo':'Nuevo Préstamo'),
    // v1.9.0 — Banner de campos bloqueados (solo en edicion con actividad)
    lockSens&&h('div',{className:'v4m-caja-aviso',style:{borderRadius:10,padding:'10px 12px',marginBottom:10,display:'flex',alignItems:'flex-start',gap:8}},
      h(Ico,{name:'alert',size:14,color:'var(--yellow)',sw:2.4}),
      h('div',{style:{flex:1}},
        h('div',{style:{fontSize:12,color:'var(--yellow)',fontWeight:700,marginBottom:2}},'Algunos campos están bloqueados'),
        h('div',{style:{fontSize:11,color:'var(--text2)',lineHeight:1.4}},(loan&&loan.congeladoDesde?'Este préstamo está congelado. ':'')+'Este préstamo ya registra pagos, abonos, cuotas en mora o un congelamiento. Para preservar la integridad del cronograma pactado, los campos que afectan a la amortización no se pueden modificar.'))),
    // QA7 — Cliente: input unico con autocompletado hibrido (reemplaza las pestañas nuevo/existente).
    // Texto libre = cliente nuevo; elegir una sugerencia prefilla nombre/cedula/telefono (existente)
    // y el backend lo consolida por nombre (saveLoan auto-vincula). Misma estetica que DebtModal.
    h(Fld,{label:'Nombre del cliente *'},
      h('div',{style:{position:'relative'}},
        h('input',{value:f.nombre,onChange:function(e){set('nombre',e.target.value);setClientOpen(true);},onFocus:function(){setClientOpen(true);},onBlur:function(){setClientOpen(false);},placeholder:'Nombre completo',className:'inp',autoFocus:isNew,autoComplete:'off'}),
        cliOpen?h('div',{style:{position:'absolute',top:'100%',left:0,right:0,zIndex:30,marginTop:4,background:'var(--bg3)',border:'1px solid var(--border)',borderRadius:10,boxShadow:'0 8px 24px rgba(0,0,0,.35)',overflow:'hidden',maxHeight:200,overflowY:'auto'}},
          clientesMatch.map(function(c){
            var sub=[c.cedula&&c.cedula!=='0'?'CC '+c.cedula:'',c.telefono&&c.telefono!=='0'?c.telefono:''].filter(Boolean).join('  ·  ');
            return h('div',{key:c.nombre,onMouseDown:function(e){e.preventDefault();pickCliente(c);},onMouseEnter:function(e){e.currentTarget.style.background='var(--bg4)';},onMouseLeave:function(e){e.currentTarget.style.background='transparent';},style:{padding:'9px 12px',cursor:'pointer',transition:'background .12s',display:'flex',alignItems:'center',gap:8}},
              h(Ico,{name:'users',size:13,color:'var(--text3)'}),
              h('div',{style:{minWidth:0}},
                h('div',{style:{fontSize:13,fontWeight:600,color:'var(--text)',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}},c.nombre),
                sub?h('div',{style:{fontSize:11,color:'var(--text3)',marginTop:1,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}},sub):null));
          })):null)),
    (otrosDelCliente.length>0||seUneCon)&&h('div',{className:'v4m-caja-info lm-renombre',style:{borderRadius:12,padding:'10px 12px',marginBottom:12,display:'flex',gap:8,alignItems:'flex-start'}},
      h(Ico,{name:'users',size:14,color:'var(--blue)',sw:2.2}),
      h('div',{style:{fontSize:12,color:'var(--text2)',lineHeight:1.45}},
        otrosDelCliente.length>0&&h('div',null,'El nombre también cambiará en sus otros ',
          h('b',null,otrosDelCliente.length+(otrosDelCliente.length===1?' préstamo':' préstamos')),
          ' y en todas sus cuotas, para que siga siendo una sola persona en Cartera.'),
        seUneCon&&h('div',null,'Ya hay un cliente llamado ',h('b',null,seUneCon.nombre),': sus préstamos quedarán juntos.'))),
    h('div',{style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:10}},
      h(Fld,{label:'Cédula / ID'},h('input',{value:f.cedula,  onChange:function(e){set('cedula',  e.target.value);},placeholder:'0000000',className:'inp'})),
      h(Fld,{label:'Teléfono'},   h('input',{value:f.telefono,onChange:function(e){set('telefono',e.target.value);},placeholder:'+57...',  className:'inp'}))),
    h('div',{style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:10}},
      h(Fld,{label:'Moneda'},h('select',{value:f.moneda,onChange:function(e){set('moneda',e.target.value);},className:'inp',disabled:lockSens,style:lockSens?{background:'var(--bg3)',color:'var(--text3)',cursor:'not-allowed'}:{}},h('option',null,'COP'),h('option',null,'USD'))),
      h(Fld,{label:f.moneda==='USD'?'Monto original (USD) *':'Monto (COP) *'},h('input',{type:'text',inputMode:'numeric',value:fmtNumInput(f.montoOrigen),onChange:function(e){if(!lockSens)syncMonto(e.target.value);},placeholder:'0',className:'inp',disabled:lockSens,style:lockSens?{background:'var(--bg3)',color:'var(--text3)',cursor:'not-allowed'}:{}}))),
    // Modo simple (una compra): Tasa <-> Total pagado en COP sincronizados por derivacion
    f.moneda==='USD'&&!aplicaFracc&&h('div',{style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:10}},
      h(Fld,{label:'Tasa de cambio (COP x 1 USD)'},
        h('input',{type:'text',inputMode:'numeric',value:fmtNumInput(f.trmAcordada),onChange:function(e){if(!lockSens)syncSimpleFromTasa(parseNum(e.target.value));},placeholder:'0',className:'inp',disabled:lockSens,style:lockSens?{background:'var(--bg3)',color:'var(--text3)',cursor:'not-allowed'}:{}})),
      h(Fld,{label:'Total pagado en COP'},
        h('input',{type:'text',inputMode:'numeric',value:fmtNumInput(totalCOPInput),onChange:function(e){if(!lockSens)syncSimpleFromTotal(parseNum(e.target.value));},placeholder:'0',className:'inp',disabled:lockSens,style:lockSens?{background:'var(--bg3)',color:'var(--text3)',cursor:'not-allowed'}:{}}))),
    // Modo fraccionado: la tasa es la promedio ponderada (solo lectura)
    f.moneda==='USD'&&aplicaFracc&&h(Fld,{label:'Tasa de compra de USD (COP x 1 USD) — calculada automáticamente'},
      h('input',{type:'text',inputMode:'numeric',value:tasaPromedio>0?fmtNumInput(tasaPromedio):'',onChange:function(){},className:'inp',disabled:true,placeholder:'Llena el desglose abajo',style:{background:'var(--bg3)',color:'var(--text3)',cursor:'not-allowed'}})),
    f.moneda==='USD'&&h('div',{className:'v4m-num',style:{fontSize:11,color:'var(--text2)',marginTop:4,marginBottom:8}},'Capital en COP: '+fmt(montoCOP)),
    f.moneda==='USD'&&h('label',{className:'v4m-casilla',style:{display:'flex',alignItems:'center',gap:10,borderRadius:10,padding:'10px 12px',marginBottom:8,cursor:lockSens?'not-allowed':'pointer',transition:'border-color .2s',opacity:lockSens?.5:1}},
      h('input',{type:'checkbox',checked:compraFrac,onChange:function(){if(!lockSens)setCompraFrac(!compraFrac);},disabled:lockSens,style:{width:16,height:16,cursor:lockSens?'not-allowed':'pointer',margin:0}}),
      h('span',{style:{fontSize:13,color:'var(--text)',fontWeight:500}},'¿Compraste el USD en varias partes/tasas?')),
    f.moneda==='USD'&&compraFrac&&h('div',{className:'v4m-grupo',style:{borderRadius:12,padding:'12px',marginBottom:8}},
      h('div',{style:{fontSize:10,fontWeight:700,color:'var(--blue)',letterSpacing:.5,marginBottom:8,display:'flex',alignItems:'center',gap:5}},
        h(Ico,{name:'dollar',size:11,color:'var(--blue)'}),' DESGLOSE DE COMPRAS DE USD'),
      compras.map(function(c,i){
        return h('div',{key:i,style:{display:'flex',gap:8,alignItems:'flex-end',marginBottom:8}},
          h('div',{style:{flex:1}},
            h('div',{style:{fontSize:10,color:'var(--text3)',fontWeight:600,marginBottom:3}},'Compra '+(i+1)+' (USD)'),
            h('input',{type:'text',inputMode:'numeric',value:fmtNumInput(c.monto),onChange:function(e){if(!lockSens)setCompraField(i,'monto',parseNum(e.target.value));},placeholder:'0',className:'inp',disabled:lockSens,style:lockSens?{background:'var(--bg3)',color:'var(--text3)',cursor:'not-allowed'}:{}})),
          h('div',{style:{flex:1}},
            h('div',{style:{fontSize:10,color:'var(--text3)',fontWeight:600,marginBottom:3}},'Tasa (COP)'),
            h('input',{type:'text',inputMode:'numeric',value:fmtNumInput(c.tasa),onChange:function(e){if(!lockSens)setCompraField(i,'tasa',parseNum(e.target.value));},placeholder:'0',className:'inp',disabled:lockSens,style:lockSens?{background:'var(--bg3)',color:'var(--text3)',cursor:'not-allowed'}:{}})),
          h('div',{style:{flex:1}},
            h('div',{style:{fontSize:10,color:'var(--text3)',fontWeight:600,marginBottom:3}},'Total pagado (COP)'),
            h('input',{type:'text',inputMode:'numeric',value:fmtNumInput(c.totalCOP),onChange:function(e){if(!lockSens)setCompraField(i,'totalCOP',parseNum(e.target.value));},placeholder:'0',className:'inp',disabled:lockSens,style:lockSens?{background:'var(--bg3)',color:'var(--text3)',cursor:'not-allowed'}:{}})),
          h('button',{onClick:function(){if(!lockSens)delCompra(i);},disabled:lockSens||compras.length<=1,title:'Eliminar fila',style:{flexShrink:0,padding:'9px 10px',background:'var(--bg3)',border:'1px solid var(--border)',borderRadius:8,color:'var(--red)',cursor:(lockSens||compras.length<=1)?'not-allowed':'pointer',opacity:(lockSens||compras.length<=1)?.4:1,display:'flex',alignItems:'center'}},h(Ico,{name:'x',size:13,color:'var(--red)',sw:2.4})));
      }),
      h('button',{onClick:function(){if(!lockSens)addCompra();},disabled:lockSens,style:{width:'100%',padding:'8px 0',background:'transparent',border:'1px dashed var(--blue)',borderRadius:8,color:'var(--blue)',fontSize:12,fontWeight:600,cursor:lockSens?'not-allowed':'pointer',display:'flex',alignItems:'center',justifyContent:'center',gap:6,marginBottom:10,opacity:lockSens?.5:1}},
        h(Ico,{name:'plus',size:12,color:'var(--blue)',sw:2.4}),' Añadir otra compra'),
      h('div',{style:{borderTop:'1px solid var(--blue-bd)',paddingTop:10,marginTop:4}},
        excedeMonto&&h('div',{style:{background:'var(--red-bg)',border:'1px solid var(--red-bd)',borderRadius:8,padding:'8px 10px',marginBottom:8,fontSize:11,color:'var(--red)',display:'flex',alignItems:'center',gap:6}},
          h(Ico,{name:'alert',size:12,color:'var(--red)',sw:2.4}),' El total de compras excede el monto del préstamo'),
        faltaUSD&&h('div',{className:'v4m-caja-aviso',style:{borderRadius:8,padding:'8px 10px',marginBottom:8,fontSize:11,color:'var(--yellow)'}},
          'Faltan '+fmtN(Math.max(0,(+f.montoOrigen||0)-totalUSDComprado))+' USD por registrar'),
        h('div',{style:{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'6px 0',fontSize:12}},
          h('span',{style:{color:'var(--text3)'}},'Total USD comprado'),
          h('span',{className:'mono',style:{color:excedeMonto?'var(--red)':'var(--text)',fontWeight:500}},fmtN(totalUSDComprado)+' USD')),
        h('div',{style:{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'6px 0',fontSize:12,borderTop:'1px solid var(--bg3)'}},
          h('span',{style:{color:'var(--text3)'}},'Total invertido en COP'),
          h('span',{className:'mono',style:{color:'var(--text)',fontWeight:500}},fmt(totalCOPInvertido))),
        h('div',{style:{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'8px 0 4px',borderTop:'1px solid var(--bg3)'}},
          h('span',{style:{color:'var(--blue)',fontSize:11,fontWeight:600,letterSpacing:.5}},'TASA PROMEDIO PONDERADA'),
          h('span',{className:'mono',style:{color:'var(--blue)',fontWeight:600,fontSize:15}},tasaPromedio>0?fmt(tasaPromedio):'-')))),
    h(Fld,{label:h('span',{style:{display:'flex',alignItems:'center',gap:6}},'Modalidad',
      h('span',{style:{position:'relative',display:'inline-flex'},className:'tooltip-wrap'},
        h('span',{style:{display:'inline-flex',alignItems:'center',justifyContent:'center',width:16,height:16,borderRadius:'50%',border:'1.5px solid var(--text3)',fontSize:10,fontWeight:700,color:'var(--text3)',cursor:'help',lineHeight:1}},'i'),
        h('span',{className:'tooltip-box'},
          h('b',null,'Intereses:'),' Solo paga intereses mensuales. El capital se devuelve al final. Plazo indefinido.',h('br',null),h('br',null),
          h('b',null,'Capital + Intereses:'),' Cuota fija mensual (amortización francesa). Cada cuota incluye intereses + parte del capital. Plazo fijo.',h('br',null),h('br',null),
          h('b',null,'Préstamo:'),' Sin intereses. Se presta un monto y se paga en una sola cuota.',h('br',null),h('br',null),
          h('b',null,'Pago Único:'),' Una sola cuota en fecha exacta + ganancia personalizable (por % o monto fijo). Ideal para negocios cortos.',h('br',null),h('br',null),
          h('b',null,'Interés Diario:'),' Crédito abierto: el interés se genera cada día sobre el capital vivo, sin cuotas ni plazo. El cliente paga intereses o abona capital cuando quiera. La fecha de inicio puede ser pasada: se devengan los días transcurridos.',h('br',null),h('br',null),
          h('span',{style:{color:'var(--text3)',fontStyle:'italic'}},'En todas las modalidades se pueden hacer abonos a capital para reducir el saldo. En Interés Diario el abono se registra como un CORTE, que baja el capital y liquida el interés en el mismo movimiento.'))))},
      h('select',{value:f.modalidad,onChange:function(e){var m=e.target.value;set('modalidad',m);
        if(m==='Prestamo'||m==='Pago Unico'){set('tasaMensual','0');set('plazoMeses','1');}
        // El credito abierto no tiene plazo: se normaliza al centinela 0, que es lo que
        // el backend espera y lo que deja `buildSchedule` inerte.
        if(m===MODALIDAD_DIARIA){set('plazoMeses','0');}},className:'inp',disabled:lockSens,style:lockSens?{background:'var(--bg3)',color:'var(--text3)',cursor:'not-allowed'}:{}},
      // El valor es el de la BD; el texto, su rotulo (opModalidad).
      ['Intereses','Capital + Intereses','Prestamo','Pago Unico',MODALIDAD_DIARIA].map(function(m){ return h('option',{key:m,value:m},opModalidad(m)); }))),
    !esUnaCuota&&!esDiarioF&&h(Fld,{label:'Frecuencia de cobro'},h('select',{value:f.frecuencia,onChange:function(e){setFrecuencia(e.target.value);},className:'inp',disabled:lockSens,style:lockSens?{background:'var(--bg3)',color:'var(--text3)',cursor:'not-allowed'}:{}},
      h('option',null,'Semanal'),h('option',null,'Quincenal'),h('option',null,'Mensual'))),
    // Credito abierto: solo TASA. No hay plazo que pedir, y dejar el campo visible
    // invitaria a escribir un numero que el motor ignora.
    esDiarioF&&h(Fld,{label:'Tasa mensual (%)'},
      h('input',{type:'text',inputMode:'decimal',value:f.tasaMensual,onChange:function(e){set('tasaMensual',parseDecimalInput(e.target.value));},placeholder:'0.00',className:'inp',disabled:lockSens,style:lockSens?{background:'var(--bg3)',color:'var(--text3)',cursor:'not-allowed'}:{}}),
      (+f.tasaMensual)>0&&h('div',{className:'v4m-num',style:{fontSize:11,marginTop:4,color:'var(--text3)'}},
        'Se aplicará: '+(+f.tasaMensual)+'% mensual — '+fmt(Math.round(montoCOP*(+f.tasaMensual||0)/100/30))+' por día')),
    !esUnaCuota&&!esDiarioF&&h('div',{style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:10}},
      h(Fld,{label:'Tasa mensual (%)'},
        h('input',{type:'text',inputMode:'decimal',value:f.tasaMensual,onChange:function(e){set('tasaMensual',parseDecimalInput(e.target.value));},placeholder:'0.00',className:'inp',disabled:lockSens,style:lockSens?{background:'var(--bg3)',color:'var(--text3)',cursor:'not-allowed'}:{}}),
        (+f.tasaMensual)>0&&h('div',{className:'v4m-num',style:{fontSize:11,marginTop:4,color:'var(--text3)'}},'Se aplicará: '+(+f.tasaMensual)+'% mensual')),
      h(Fld,{label:f.modalidad==='Capital + Intereses'?(f.frecuencia==='Semanal'?'Plazo (semanas) *':f.frecuencia==='Quincenal'?'Plazo (quincenas) *':'Plazo (meses) *'):'\u221E Plazo indefinido'},
        h('input',{type:'text',inputMode:'numeric',value:f.plazoMeses,onChange:function(e){set('plazoMeses',parseIntInput(e.target.value));},placeholder:f.modalidad==='Capital + Intereses'?'12':'\u221E',className:'inp',disabled:lockSens||f.modalidad==='Intereses',style:lockSens?{background:'var(--bg3)',color:'var(--text3)',cursor:'not-allowed'}:{}}))),
    esUnaCuota?h('div',{style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:10}},
      h(Fld,{label:f.modalidad==='Pago Unico'?'Fecha del préstamo':'Fecha del préstamo'},h('input',{type:'date',value:f.fechaInicio,onChange:function(e){setFechaInicio(e.target.value);},className:'inp',disabled:lockSens,style:lockSens?{background:'var(--bg3)',color:'var(--text3)',cursor:'not-allowed'}:{}})),
      h(Fld,{label:f.modalidad==='Pago Unico'?'Fecha exacta de pago':'Fecha de devolución'},h('input',{type:'date',value:f.fechaDevolucion||'',onChange:function(e){set('fechaDevolucion',e.target.value);},className:'inp',min:f.fechaInicio,disabled:lockSens,style:lockSens?{background:'var(--bg3)',color:'var(--text3)',cursor:'not-allowed'}:{}})))
    :muestraPrimerPago?h('div',null,
      // 3.2.0 — PRIMER PAGO junto a la fecha de inicio. Sin `max`: el negocio da "tiempos
      // muertos" de varios meses (regla del PO). El `min` solo evita elegir el inicio o antes.
      h('div',{style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:10}},
        h(Fld,{label:'Fecha de inicio'},h('input',{type:'date',value:f.fechaInicio,onChange:function(e){setFechaInicio(e.target.value);},className:'inp',disabled:lockSens,style:lockSens?{background:'var(--bg3)',color:'var(--text3)',cursor:'not-allowed'}:{}})),
        h(Fld,{label:'Primer pago'},
          h('input',{type:'date',value:f.primerPago||'',min:f.fechaInicio?addDays(f.fechaInicio,1):undefined,onChange:function(e){setPrimerPago(e.target.value);},className:'inp',disabled:lockSens,style:lockSens?{background:'var(--bg3)',color:'var(--text3)',cursor:'not-allowed'}:{}}),
          h('div',{style:{fontSize:11,marginTop:4,lineHeight:1.4,color:primerPagoInvalido?'var(--red)':'var(--text3)'}},
            primerPago31?'En quincenas el cobro del fin de mes es el 30: elige el 30'
              :primerPagoInvalido?'Debe ser posterior a la fecha de inicio'
              :(infoPP.irregular?'Primer periodo de '+nDias(infoPP.dias):PERIODO_PP.regular)+' · después, '+luegoPP),
          // Aviso SUAVE, no un tope: una fecha a mas de un año casi siempre es un error de
          // tecleo, pero un tiempo muerto largo es legitimo.
          !primerPagoInvalido&&infoPP.dias>366&&h('div',{style:{fontSize:11,marginTop:2,color:'var(--yellow)',fontWeight:600}},
            'Más de un año hasta el primer pago: revisa la fecha'))),
      ofrecePrimerPeriodo&&h('div',{className:'v4m-grupo',style:{borderRadius:12,padding:'12px 14px',marginBottom:8}},
        h('div',{style:{fontSize:10,fontWeight:700,color:'var(--blue)',letterSpacing:.5,marginBottom:4}},'PRIMER PERIODO: '+infoPP.dias+' DÍAS'),
        h('div',{style:{fontSize:11,color:'var(--text2)',lineHeight:1.4,marginBottom:10}},preguntaPP),
        opcionesPP.map(function(op){
          var sel=modoPP===op[0];
          return h('label',{key:op[0],className:sel?'v4m-elegida-info':'',style:{display:'flex',alignItems:'center',gap:8,padding:'8px 10px',marginBottom:6,border:sel?undefined:'1px solid var(--border)',borderRadius:8,cursor:lockSens?'not-allowed':'pointer',background:sel?undefined:'transparent',transition:'all .15s',opacity:lockSens?.5:1}},
            h('input',{type:'radio',name:'primerPeriodo',checked:sel,onChange:function(){if(!lockSens)setF(function(p){return Object.assign({},p,{primerPeriodo:op[0],primerPeriodoCaso:infoPP.caso});});},disabled:lockSens,style:{cursor:lockSens?'not-allowed':'pointer',margin:0}}),
            h('span',{style:{flex:1,minWidth:0}},
              h('span',{style:{display:'block',fontSize:12,color:'var(--text)',fontWeight:500}},op[1]),
              op[2]?h('span',{style:{display:'block',fontSize:10.5,color:'var(--text3)',marginTop:2,lineHeight:1.35}},op[2]):null),
            h('span',{className:'mono',style:{fontSize:12,color:sel?'var(--blue)':'var(--text3)',fontWeight:sel?700:400,whiteSpace:'nowrap'}},'(interés '+fmt(op[3])+')'));
        }),
        // La gracia a la vista: los dias que no corre interes y el periodo que si se cobra.
        conGracia&&modoPP==='completo'&&h('div',{style:{margin:'2px 0 8px'}},
          h('div',{style:{display:'flex',height:6,borderRadius:3,overflow:'hidden',background:'var(--bg4)'}},
            h('div',{style:{flex:infoPP.graciaDias}}),
            h('div',{style:{flex:Math.max(1,infoPP.dias-infoPP.graciaDias),background:'var(--blue)'}})),
          h('div',{style:{display:'flex',justifyContent:'space-between',gap:8,fontSize:10.5,marginTop:4,lineHeight:1.4}},
            h('span',{style:{color:'var(--text3)'}},'Sin interés: '+fCortaPP(f.fechaInicio)+' al '+fCortaPP(infoPP.inicioIntereses)),
            h('span',{style:{color:'var(--blue)',textAlign:'right'}},'Con interés: '+fCortaPP(infoPP.inicioIntereses)+' al '+fCortaPP(f.primerPago)))),
        preview.rows&&preview.rows.length>0&&h('div',{style:{fontSize:11,color:'var(--text2)',marginTop:4,lineHeight:1.5}},
          'Primera cuota: ',h('b',{className:'mono'},fmt(preview.rows[0].cuota)),
          preview.rows.length>1?' · las demás: '+fmt(preview.rows[1].cuota):'',
          // Tiempo muerto: que se lea que el interes de TODOS esos dias va a la primera cuota.
          prorrateaPrimero&&infoPP.dias>infoPP.diasRegular?h('div',{style:{color:'var(--text3)',marginTop:2}},
            'El interés de los '+infoPP.dias+' días se cobra completo en la primera cuota.'):null)))
    :h(Fld,{label:'Fecha de inicio'},h('input',{type:'date',value:f.fechaInicio,onChange:function(e){setFechaInicio(e.target.value);},className:'inp',disabled:lockSens,style:lockSens?{background:'var(--bg3)',color:'var(--text3)',cursor:'not-allowed'}:{}})),
    // v1.10.0 — Bloque Ganancia para modalidad Pago Unico: toggle %/monto + indicador de equivalencia
    f.modalidad==='Pago Unico'&&h('div',{className:'v4m-grupo',style:{borderRadius:12,padding:'12px 14px',marginBottom:8}},
      h('div',{style:{fontSize:10,fontWeight:700,color:'var(--green)',letterSpacing:.5,marginBottom:10,display:'flex',alignItems:'center',gap:5}},
        h(Ico,{name:'dollar',size:11,color:'var(--green)'}),' GANANCIA PACTADA'),
      // Toggle de modo: pct vs monto
      h('div',{style:{display:'flex',gap:8,marginBottom:10}},
        h('label',{className:f.gananciaMode==='pct'?'v4m-elegida-bien':'',style:{flex:1,display:'flex',alignItems:'center',gap:6,padding:'8px 10px',border:f.gananciaMode==='pct'?undefined:'1px solid var(--border)',borderRadius:8,cursor:lockSens?'not-allowed':'pointer',background:f.gananciaMode==='pct'?undefined:'transparent',transition:'all .15s',opacity:lockSens?.5:1}},
          h('input',{type:'radio',name:'gananciaMode',checked:f.gananciaMode==='pct',onChange:function(){if(!lockSens){set('gananciaMode','pct');set('gananciaInput','');}},disabled:lockSens,style:{cursor:lockSens?'not-allowed':'pointer'}}),
          h('span',{style:{fontSize:12,color:'var(--text)',fontWeight:500}},'Por porcentaje')),
        h('label',{className:f.gananciaMode==='monto'?'v4m-elegida-bien':'',style:{flex:1,display:'flex',alignItems:'center',gap:6,padding:'8px 10px',border:f.gananciaMode==='monto'?undefined:'1px solid var(--border)',borderRadius:8,cursor:lockSens?'not-allowed':'pointer',background:f.gananciaMode==='monto'?undefined:'transparent',transition:'all .15s',opacity:lockSens?.5:1}},
          h('input',{type:'radio',name:'gananciaMode',checked:f.gananciaMode==='monto',onChange:function(){if(!lockSens){set('gananciaMode','monto');set('gananciaInput','');}},disabled:lockSens,style:{cursor:lockSens?'not-allowed':'pointer'}}),
          h('span',{style:{fontSize:12,color:'var(--text)',fontWeight:500}},'Por monto fijo'))),
      // Input principal
      f.gananciaMode==='pct'?h(Fld,{label:'Porcentaje sobre el capital (%)'},
        h('input',{type:'text',inputMode:'decimal',value:f.gananciaInput,onChange:function(e){if(!lockSens)set('gananciaInput',parseDecimalInput(e.target.value));},placeholder:'10.00',className:'inp',disabled:lockSens,style:lockSens?{background:'var(--bg3)',color:'var(--text3)',cursor:'not-allowed'}:{}}),
        gananciaCOPCalc>0&&h('div',{className:'v4m-num',style:{fontSize:11,color:'var(--text3)',marginTop:4}},'Equivale a '+fmt(gananciaCOPCalc)+' sobre '+fmt(montoCOP))
      ):h(Fld,{label:f.moneda==='USD'?'Monto fijo de ganancia (USD)':'Monto fijo de ganancia (COP)'},
        h('input',{type:'text',inputMode:'numeric',value:fmtNumInput(f.gananciaInput),onChange:function(e){if(!lockSens)set('gananciaInput',parseNum(e.target.value));},placeholder:'0',className:'inp',disabled:lockSens,style:lockSens?{background:'var(--bg3)',color:'var(--text3)',cursor:'not-allowed'}:{}}),
        gananciaCOPCalc>0&&h('div',{className:'v4m-num',style:{fontSize:11,color:'var(--text3)',marginTop:4}},
          f.moneda==='USD'?'Equivale a '+fmt(gananciaCOPCalc)+' COP ('+gananciaPctImpl+'% del capital)':'Equivale al '+gananciaPctImpl+'% del capital'))),
    !isNew&&h(Fld,{label:'Estado'},h('select',{value:f.estado,onChange:function(e){set('estado',e.target.value);},className:'inp'},
      h('option',{value:'Activo'},'Activo'),
      h('option',{value:'Finalizado'},'Finalizado'),
      h('option',{value:'Cancelado'},'Cancelado (cierre forzoso)'))),
    h(Fld,{label:'Notas'},h('textarea',{value:f.notas,onChange:function(e){set('notas',e.target.value);},placeholder:'Observaciones opcionales...',rows:2,className:'inp',style:{resize:'none'}})),
    preview.cuota>0&&h('div',{style:{background:'var(--green-bg)',border:'1px solid var(--green-bd)',borderRadius:12,padding:'12px 14px'}},
      h('div',{style:{fontSize:11,color:'var(--green)',fontWeight:700,marginBottom:8}},'Resumen'),
      h('div',{style:{display:'flex',justifyContent:'space-between',marginBottom:5}},
        h('span',{style:{fontSize:12,color:'var(--text2)'}},f.modalidad==='Prestamo'?'Monto a devolver':f.modalidad==='Pago Unico'?'Total a cobrar (capital + ganancia)':esDiarioF?'Interés diario':f.modalidad==='Intereses'?'Cuota de interés'+(f.frecuencia==='Semanal'?' semanal':f.frecuencia==='Quincenal'?' quincenal':' mensual'):'Cuota '+(f.frecuencia==='Semanal'?'semanal':f.frecuencia==='Quincenal'?'quincenal':'mensual')),
        h('span',{className:'mono',style:{fontSize:12,fontWeight:700,color:f.modalidad==='Prestamo'?'var(--blue)':'var(--green)'}},fmt(preview.cuota))),
      // 3.2.0 — con un primer pago irregular la cuota 1 no vale lo mismo que las demas.
      muestraPrimerPago&&infoPP.irregular&&!primerPagoInvalido&&preview.rows&&preview.rows.length>0&&
        h('div',{style:{display:'flex',justifyContent:'space-between',marginBottom:5}},
          h('span',{style:{fontSize:12,color:'var(--text2)'}},'Primera cuota ('+fmtD(f.primerPago)+', '+infoPP.dias+' días)'),
          h('span',{className:'mono',style:{fontSize:12,fontWeight:700,color:'var(--green)'}},fmt(preview.rows[0].cuota))),
      f.moneda==='USD'&&trmEfectiva>0&&h('div',{style:{display:'flex',justifyContent:'space-between'}},
        h('span',{style:{fontSize:12,color:'var(--text2)'}},esDiarioF?'Interés diario en USD':f.modalidad==='Prestamo'?'Monto a devolver en USD':f.modalidad==='Pago Unico'?'Total a cobrar en USD':'Cuota '+freqCuotaLabel(f.frecuencia)+' en USD'),
        h('span',{className:'mono',style:{fontSize:12,fontWeight:700,color:'var(--yellow)'}},fmtUSD(preview.cuota/(trmEfectiva||1)))),
      rinde&&h('div',{style:{borderTop:'1px solid var(--green-bd)',marginTop:8,paddingTop:8}},
        [[rinde.rot,rinde.gan,'var(--green)'],rinde.totRot?[rinde.totRot,rinde.tot,'var(--text)']:null].filter(Boolean).map(function(x,i){
          return h('div',{key:i,style:{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:10,marginTop:i?5:0}},
            h('span',{style:{fontSize:12,color:'var(--text2)'}},x[0]),
            h('span',{style:{textAlign:'right'}},
              h('span',{className:'mono',style:{fontSize:12,fontWeight:700,color:x[2]}},fmt(x[1])),
              f.moneda==='USD'&&trmEfectiva>0&&usdLinea(copToUsd(x[1],trmEfectiva),{fontSize:10})));
        })),
      f.modalidad==='Intereses'&&h('div',{style:{fontSize:11,color:'var(--blue)',marginTop:6}},'\u221E Plazo indefinido - paga intereses hasta abonar todo el capital'),
      esDiarioF&&h('div',{style:{fontSize:11,color:'var(--blue)',marginTop:6,lineHeight:1.5}},
        'Sin cuotas ni plazo: el interés se devenga cada día sobre el capital vivo. El cliente paga intereses o abona capital cuando quiera, y cada movimiento se registra como un CORTE.',
        f.fechaInicio&&f.fechaInicio<nowStr()&&h('div',{style:{marginTop:4,color:'var(--yellow)',fontWeight:600}},
          'Fecha de inicio en el pasado: al crearlo ya traerá '+diasEntre(f.fechaInicio,nowStr())+(diasEntre(f.fechaInicio,nowStr())===1?' día':' días')+' de interés devengado ('+fmt(Math.round(montoCOP*(+f.tasaMensual||0)/100/30*diasEntre(f.fechaInicio,nowStr())))+').')),
      f.modalidad==='Prestamo'&&f.fechaDevolucion&&h('div',{style:{fontSize:11,color:'var(--yellow)',marginTop:6}},'Sin intereses - devolución: '+fmtD(f.fechaDevolucion)),
      f.modalidad==='Pago Unico'&&f.fechaDevolucion&&h('div',{style:{fontSize:11,color:'var(--green)',marginTop:6}},'Vence el '+fmtD(f.fechaDevolucion)+' \u2014 capital '+fmt(montoCOP)+' + ganancia '+fmt(gananciaCOPCalc)),
      preview.rows&&preview.rows.length>0&&h('button',{onClick:function(){setShowCronoLoan(!showCronoLoan);},style:{marginTop:10,background:'none',border:'none',cursor:'pointer',color:'var(--green)',fontSize:12,fontWeight:600,display:'flex',alignItems:'center',gap:4,padding:0}},
        showCronoLoan?'Ocultar cronograma':'Ver cronograma tentativo'),
      showCronoLoan&&preview.rows&&preview.rows.length>0&&h('div',{style:{marginTop:10,borderTop:'1px solid var(--green-bd)',paddingTop:10,overflowX:'auto'}},
        h('table',{style:{width:'100%',borderCollapse:'collapse',fontSize:11}},
          h('thead',null,h('tr',{className:'v4m-crono-th'},
            ['#','Interés','Abono a capital','Valor cuota','Saldo'].map(function(hd){
              return h('th',{key:hd,style:{padding:'6px 8px',textAlign:hd==='#'?'center':'right',fontWeight:600,color:'var(--text2)',whiteSpace:'nowrap'}},hd);}))),
          h('tbody',null,preview.rows.map(function(r){
            var t=trmEfectiva||1;
            return h('tr',{key:r.n,className:'v4m-crono-tr'},
              h('td',{style:{padding:'5px 8px',textAlign:'center',color:'var(--text3)'}},r.n),
              h('td',{className:'mono',style:{padding:'5px 8px',textAlign:'right',color:'var(--yellow)'}},fmtN(r.interes),
                f.moneda==='USD'&&usdLinea(copToUsd(r.interes,t),{fontSize:9})),
              h('td',{className:'mono',style:{padding:'5px 8px',textAlign:'right',color:'var(--blue)'}},fmtN(r.capital),
                f.moneda==='USD'&&usdLinea(copToUsd(r.capital,t),{fontSize:9})),
              h('td',{className:'mono',style:{padding:'5px 8px',textAlign:'right',color:'var(--green)',fontWeight:600}},fmtN(r.cuota),
                f.moneda==='USD'&&usdLinea(copToUsd(r.cuota,t),{fontSize:9,fontWeight:400})),
              h('td',{className:'mono',style:{padding:'5px 8px',textAlign:'right',color:'var(--text3)',fontSize:10}},fmtN(r.saldo),
                f.moneda==='USD'&&usdLinea(copToUsd(r.saldo,t),{fontSize:9})));
          }))))),
    h('button',{onClick:submit,disabled:isSubmitting,className:'btn-primary',style:{marginTop:8,opacity:isSubmitting?.6:1,cursor:isSubmitting?'not-allowed':'pointer'}},isSubmitting?(isNew?'Creando...':'Guardando...'):(!isNew?'Guardar cambios':'Crear préstamo')));
}
