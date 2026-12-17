// public/js/componentes/CheckInteresMes.js — la casilla "Cobrar el interés de la cuota N".
//
// La comparten los lugares donde se decide el valor de liquidacion: `LiquidarModal` (antes de cerrar el
// credito) y `CronogramaPdfModal` (antes de imprimir el cronograma, que cierra con ese mismo valor). Vive
// aqui para que las dos pantallas pregunten lo mismo con las mismas palabras, la misma explicacion y la
// misma cifra: dos redacciones de una misma decision comercial acaban diciendo cosas distintas.
//
// Decia "Cobrar el interés del mes en curso", y el dia en que vence una cuota eso se prestaba para dudas:
// ¿el mes que termina o el que empieza? Desde 2026-12-17 (aprobado por el PO) dice la cuota, sus fechas y
// cuantos dias van; la cuota que vence HOY ya esta en el total y la casilla es siempre de la que sigue.
//
// Recibe el objeto de `computeLiquidacion` que la pantalla ya calculo (`L`) y no calcula
// nada por su cuenta. Si el credito no puede cobrar ese interes (`L.aplicaInteres`
// falso: Prestamo, Pago Unico, tasa 0) no se dibuja.

import { h } from '../core/react.js';
import { fmt, fmtD, mayusIni } from '../core/format.js';
import { rotuloInteresProx, detalleInteresProx } from '../core/dominio.js';

// "Interés de la cuota 10". Un credito abierto no tiene casilla (2026-12-10): liquidarlo es un corte con
// lo devengado al dia.
export function etiquetaInteresMes(L) { return rotuloInteresProx(L || {}); }

// "La cuota 9, que vence hoy, ya está en el total." (o nada): quien liquida el dia del vencimiento ve que
// ese interes no hay que marcarlo.
export function notaCuotaHoy(L, donde) {
  var c = (L && L.cuotasHoy || []).filter(function (x) { return x.venceHoy; })[0];
  if (!c) return '';
  return (c.ganancia ? 'La ganancia pactada, que vence hoy,' : c.cierre ? 'La cuota de cierre, que vence hoy,' : 'La cuota ' + c.cuotaN + ', que vence hoy,') +
    ' ya está en ' + (donde || 'el total') + '.';
}

export function CheckInteresMes(props) {
  var L = props.L, checked = !!props.checked, onChange = props.onChange;
  if (!L || !L.aplicaInteres) return null;
  if (L.enGracia) return avisoGracia(L);
  if (L.plazoTerminado) return avisoPlazoTerminado(L);
  if (L.esDiario && L.congelado) return avisoCongeladoDiario(L);
  // Credito abierto (2026-12-10, decision del PO): el interes ya esta cobrado al dia en el total
  // (la fila «Interés acumulado») y no se ofrece cobrar el mes siguiente por adelantado.
  if (L.esDiario) return null;
  // Congelado sin cuota de cierre por vencer: no corre ningun periodo, nada que cobrar por adelantado.
  if (L.congelado && !L.prox) return avisoCongelado(L);
  if (L.periodoIrregular) return casillaPeriodoIrregular(L, checked, onChange, props.onDias);
  var completo = L.frecuencia === 'Semanal' ? 'la semana completa' : L.frecuencia === 'Quincenal' ? 'la quincena completa' : 'el mes completo';
  return h('label',{className:'v4m-casilla',style:{display:'flex',alignItems:'flex-start',gap:10,borderRadius:10,padding:'11px 12px',marginBottom:12,cursor:'pointer',transition:'border-color .2s'}},
    h('input',{type:'checkbox',checked:checked,onChange:onChange,style:{width:16,height:16,cursor:'pointer',margin:'1px 0 0',flex:'none'}}),
    h('span',{style:{flex:1}},
      cabezaCasilla(L),
      h('span',{className:'ci-nota',style:{display:'block',fontSize:11,color:'var(--text3)',marginTop:4,lineHeight:1.45}},
        (L.prox&&L.prox.cierre?'Son los días de interés que corrieron antes de congelar.':'Se cobra '+completo+'.')+' Márcala solo si lo pactaste.'+
        notasCasilla(L))));
}

// La cuota, la cifra, y debajo de que dia a que dia corre y cuantos dias van.
function cabezaCasilla(L) {
  return [h('span',{key:'t',style:{display:'flex',justifyContent:'space-between',gap:8}},
      h('span',{style:{fontSize:13,color:'var(--text)',fontWeight:500}},'Cobrar el '+etiquetaInteresMes(L).replace(/^Interés/,'interés')),
      h('span',{className:'mono',style:{fontSize:12,color:'var(--yellow)',whiteSpace:'nowrap'}},'+ '+fmt(L.intProxMes))),
    L.prox&&h('span',{key:'p',className:'ci-periodo',style:{display:'block',fontSize:12,color:'var(--text2)',marginTop:3}},mayusIni(detalleInteresProx(L)))];
}
// Lo que ya esta en el total: la cuota que vence hoy, y lo abonado a la propia cuota de la casilla.
function notasCasilla(L) {
  var hoy = notaCuotaHoy(L), ab = L.prox && L.prox.abonado > 0 ? 'Ya hay ' + fmt(L.prox.abonado) + ' abonados a esa cuota: están descontados del total.' : '';
  return (hoy ? ' ' + hoy : '') + (ab ? ' ' + ab : '');
}

// ── Plazo terminado (bloque 5, post-4.1.7, decision del PO) ───────────────────
// Un credito de cuotas cuya ultima cuota ya vencio no tiene periodo en curso: despues de ella no corre
// interes. En vez de la casilla va un aviso que lo dice, como en la gracia.
function avisoPlazoTerminado(L) {
  var hoy = (L && L.cuotasHoy || []).filter(function (x) { return x.venceHoy; })[0];
  return h('div',{className:'ci-plazo',style:{display:'flex',alignItems:'flex-start',gap:10,background:'var(--bg3)',border:'1px solid var(--border)',borderRadius:10,padding:'11px 12px',marginBottom:12}},
    h('span',{style:{flex:1}},
      h('span',{style:{display:'flex',justifyContent:'space-between',gap:8}},
        h('span',{style:{fontSize:13,color:'var(--text)',fontWeight:500}},'Plazo terminado: sin interés en curso'),
        h('span',{className:'mono',style:{fontSize:12,color:'var(--text3)',whiteSpace:'nowrap'}},fmt(0))),
      h('span',{style:{display:'block',fontSize:11,color:'var(--text3)',marginTop:4,lineHeight:1.45}},
        hoy ? 'La última cuota vence hoy y su interés ya está en el total: después de ella no corre interés, así que no hay nada que cobrar por adelantado.'
            : 'La última cuota ya venció: después de ella no corre interés, así que no hay un periodo en curso que cobrar por adelantado.')));
}

// ── Dentro de los dias de gracia (3.3.0, Fase 3, regla del PO) ───────────────
// Se perdonaron los dias muertos y el interes todavia no corre: no hay nada que cobrar por
// adelantado, asi que en vez de la casilla va un aviso que dice por que y desde cuando.
function avisoGracia(L) {
  return h('div',{style:{display:'flex',alignItems:'flex-start',gap:10,background:'var(--bg3)',border:'1px solid var(--border)',borderRadius:10,padding:'11px 12px',marginBottom:12}},
    h('span',{style:{flex:1}},
      h('span',{style:{display:'flex',justifyContent:'space-between',gap:8}},
        h('span',{style:{fontSize:13,color:'var(--text)',fontWeight:500}},'Días de gracia: sin interés en curso'),
        h('span',{className:'mono',style:{fontSize:12,color:'var(--text3)',whiteSpace:'nowrap'}},fmt(0))),
      h('span',{style:{display:'block',fontSize:11,color:'var(--text3)',marginTop:4,lineHeight:1.45}},
        'Al crear el crédito se perdonaron los días muertos: el interés empieza a correr el '+fmtD(L.graciaHasta)+
        '. Si el deudor liquida antes, no se cobra interés por adelantado.')));
}

// ── Credito abierto congelado (post-4.1.6, Fase 2) ───────────────────────────
// El interes diario no corre: no hay mes siguiente que cobrar por adelantado. Lo devengado hasta el
// congelamiento ya esta en el total (la fila «Interés acumulado»).
function avisoCongeladoDiario(L) {
  return h('div',{style:{display:'flex',alignItems:'flex-start',gap:10,background:'var(--blue-bg)',border:'1px solid var(--blue-bd)',borderRadius:10,padding:'11px 12px',marginBottom:12}},
    h('span',{style:{flex:1}},
      h('span',{style:{display:'flex',justifyContent:'space-between',gap:8}},
        h('span',{style:{fontSize:13,color:'var(--text)',fontWeight:500}},'Congelado: no corre el interés'),
        h('span',{className:'mono',style:{fontSize:12,color:'var(--text3)',whiteSpace:'nowrap'}},fmt(0))),
      h('span',{style:{display:'block',fontSize:11,color:'var(--text3)',marginTop:4,lineHeight:1.45}},
        'Desde el '+fmtD(L.congeladoDesde)+' no corre el interés diario: no hay interés que cobrar por adelantado. '+
        'Lo devengado hasta ese día ya está en el total.')));
}

// ── Congelado sin cuota de cierre por vencer ─────────────────────────────────
// No corre ningun periodo (los dias corridos se perdonaron, o la cuota de cierre ya vencio y esta en el
// total). Antes se dibujaba una casilla de $ 0, que no decidia nada.
function avisoCongelado(L) {
  return h('div',{className:'ci-congelado',style:{display:'flex',alignItems:'flex-start',gap:10,background:'var(--blue-bg)',border:'1px solid var(--blue-bd)',borderRadius:10,padding:'11px 12px',marginBottom:12}},
    h('span',{style:{flex:1}},
      h('span',{style:{display:'flex',justifyContent:'space-between',gap:8}},
        h('span',{style:{fontSize:13,color:'var(--text)',fontWeight:500}},'Congelado: no corren intereses'),
        h('span',{className:'mono',style:{fontSize:12,color:'var(--text3)',whiteSpace:'nowrap'}},fmt(0))),
      h('span',{style:{display:'block',fontSize:11,color:'var(--text3)',marginTop:4,lineHeight:1.45}},
        'Desde el '+fmtD(L.congeladoDesde)+' no corren intereses ni se generan cuotas: no hay interés que cobrar por adelantado.'+
        (notaCuotaHoy(L)?' '+notaCuotaHoy(L):''))));
}

// ── Periodo irregular en curso: DIAS VARIABLES (3.2.0, Fase 3, regla del PO) ──
// El periodo que corre no es un mes (el tiempo muerto de un primer pago elegido, o la cuota
// que sigue a un cambio de dia), asi que la casilla no ofrece "un mes": ofrece DIAS. Por
// defecto los que ya corrieron (si se liquida al dia 10 de un periodo de 15, se cobran 10);
// el administrador los cambia con el campo o con los dos atajos, y la pantalla vuelve a
// llamar a `computeLiquidacion` con ellos, asi que la cifra y el total se mueven en vivo.
// Los controles de dias van FUERA del <label>: dentro, un clic en ellos marcaria la casilla.
function casillaPeriodoIrregular(L, checked, onChange, onDias) {
  var setDias = function (v) { if (onDias) onDias(v); };
  var atajo = function (txt, n) {
    var activo = L.diasCobrados === n;
    return h('button',{type:'button',onClick:function(){ setDias(n); },
      className:activo?'v4m-b-aviso':'',
      style:{fontSize:11,padding:'4px 9px',borderRadius:999,cursor:'pointer',
        border:activo?undefined:'1px solid var(--border)',
        background:activo?'rgba(210,153,34,.12)':'transparent',color:activo?'var(--yellow)':'var(--text2)'}},txt);
  };
  return h('div',{className:'v4m-casilla',style:{borderRadius:10,padding:'11px 12px',marginBottom:12,transition:'border-color .2s'}},
    h('label',{style:{display:'flex',alignItems:'flex-start',gap:10,cursor:'pointer'}},
      h('input',{type:'checkbox',checked:checked,onChange:onChange,style:{width:16,height:16,cursor:'pointer',margin:'1px 0 0',flex:'none'}}),
      h('span',{style:{flex:1}},
        cabezaCasilla(L),
        h('span',{className:'ci-nota',style:{display:'block',fontSize:11,color:'var(--text3)',marginTop:4,lineHeight:1.45}},
          'Este periodo no es de un mes: va del '+fmtD(L.periodoDesde)+' al '+fmtD(L.periodoHasta)+' ('+L.diasPeriodo+
          ' días) y hoy van '+L.diasTranscurridos+'. Elige cuántos días cobrar; márcala solo si lo pactaste.'+notasCasilla(L)))),
    checked&&h('div',{style:{display:'flex',alignItems:'center',flexWrap:'wrap',gap:8,marginTop:10,paddingLeft:26}},
      h('span',{style:{fontSize:12,color:'var(--text2)'}},'Días a cobrar'),
      h('input',{type:'number',min:0,max:L.diasPeriodo,step:1,value:L.diasCobrados,
        onChange:function(e){ setDias(e.target.value===''?'':parseInt(e.target.value,10)); },
        className:'inp mono',style:{width:72,padding:'6px 8px',textAlign:'center'}}),
      h('span',{style:{fontSize:12,color:'var(--text3)'}},'de '+L.diasPeriodo),
      atajo('Hasta hoy ('+L.diasTranscurridos+')', L.diasTranscurridos),
      atajo('Todo el periodo ('+L.diasPeriodo+')', L.diasPeriodo)));
}
