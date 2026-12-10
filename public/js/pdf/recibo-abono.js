// public/js/pdf/recibo-abono.js — Comprobante de un abono a capital (o Paz y Salvo si lo salda).
//
// Extraido de `app.js` en la Etapa 3 (B6) del refactor. Codigo VERBATIM.
//
// Los 5 generadores emiten por `window.electronAPI.printPDF(html, nombre)` con
// respaldo a `window.open` + `print`. No hay libreria de PDF: se arma HTML y lo
// imprime Electron (printToPDF con margins:none, que es lo que consigue el borde
// a borde real; el `@page{margin:0}` del CSS por si solo no basta).
//
// DOCTRINA (v2.3.0): los PDF NO son una excepcion a lo que muestra la app. Usan
// `saldoConCaja` e `imputarCobros`, igual que la pantalla desde la que se generan.
// Hasta v2.3.0 usaban la formula vieja mientras la UI ya mostraba la nueva: el
// papel y la app se contradecian justo cuando el cliente pregunta (Bug #45).
// UNICA excepcion deliberada: el *Valor de liquidacion* sale de
// `computeLiquidacion`, que resta el parcial APARTE; migrarlo lo restaria dos veces.

import { fmt, fmtUSD, fmtD, copToUsd } from '../core/format.js';
import { nowStr, properCase } from '../core/ui.js';
import { saldoConCaja, pendienteDeCuota, computeLiquidacion, esDiario, periodoEnCursoDe, detalleInteresEnCurso } from '../core/dominio.js';
import { esAbono } from '../core/ids.js';
import { opModalidad } from '../core/operacion.js';
import { rbPaleta, rbTokens, rbImpresionPapel, RB_LETRA, RB_LOGO, RB_MARCO_ABRE, RB_MARCO_CIERRA } from './recibo-estilo.js';
import { nombrePdf, montoArchivo, prestamoArchivo } from './nombres.js';

// ── Recibo de Abono a Capital (v1.17.0) ──────────────────────────────────────
// Se genera automaticamente tras registrar un abono. Los 3 puntos de entrada
// (Cartera, perfil del deudor, "Liquidar deuda") convergen en _doAbono, que lo llama
// con el estado YA persistido (el cronograma lo regenero el backend; no se replica
// aqui el motor financiero). 4 variantes:
//   1. PAZ Y SALVO  -> el abono salda el prestamo (saldo 0): sin impacto ni cronograma
//   2. CORTA        -> modalidades sin cronograma amortizable (Intereses/Prestamo/Pago Unico)
//   3/4. COMPLETA   -> Capital + Intereses: impacto segun recalcMode + cronograma actualizado
export function generateReciboAbono(loan, allPays, opts) {
  opts = opts || {};
  if (!loan) return;
  // En un credito de interes diario los abonos NO pasan por aqui: van por CORTE, y su
  // comprobante es `generateReciboCorte`. Un abono que no liquida emitiria un documento SIN
  // SENTIDO (un "cronograma actualizado" vacio y un impacto sobre una cuota que no existe): se
  // prefiere no emitir nada. LIQUIDAR si llega (2026-12-10, decision del PO): es un corte que cierra
  // el credito, y su papel es este Paz y Salvo, con el interes acumulado en el desglose.
  if (esDiario(loan) && !opts.liquidar) return;
  // Liquidar con condonacion (2026-12-10): lo condonado no es caja; el papel lo nombra aparte.
  var CN = opts.condonacion && opts.condonacion.condonado > 0 ? opts.condonacion : null;
  var esUSD = loan.moneda === 'USD';
  var trm = loan.trmAcordada || 1;
  var monto = Math.round(+opts.monto || 0);
  var pre = opts.pre || {};
  var esCapInt = loan.modalidad === 'Capital + Intereses';
  var mode = opts.recalcMode || 'mantener';
  var fechaEmision = new Date().toLocaleDateString('es-CO', {day:'2-digit', month:'long', year:'numeric'});
  function esc(s){ return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
  function campoValido(v){ v = String(v == null ? '' : v).trim(); return v !== '' && v !== '0'; }

  var lp = (allPays || []).filter(function(p){ return p.prestamoId === loan.id; });
  var originalCOP = esUSD ? Math.round(loan.montoOrigen * trm) : Math.round(loan.montoOrigen);
  // Fase 3: saldo CON CAJA APLICADA (este recibo se emite DESPUES de persistir y recargar, asi que
  // `lp` ya trae el abono). Antes usaba la formula canonica pura y contradecia al perfil del deudor.
  var saldoDespues = saldoConCaja(loan, lp);
  // Fase 3: el "Saldo anterior" que se IMPRIME usa la base con caja aplicada, para no contradecir
  // al perfil del deudor. Se cae a `pre.saldo` (motor) si el snapshot es de una version anterior.
  var saldoAntes = (pre.saldoCaja != null) ? pre.saldoCaja : ((pre.saldo != null) ? pre.saldo : (saldoDespues + monto));
  var pend = lp.filter(function(p){ return !esAbono(p) && p.estadoPago === 'Pendiente'; })
               .sort(function(a, b){ return a.cuotaN - b.cuotaN; });
  var nAbonos = lp.filter(function(p){ return esAbono(p); }).length;

  var esPazYSalvo = saldoDespues <= 0 || loan.estado === 'Finalizado';
  // Si el prestamo quedo saldado/Finalizado el saldo mostrado es 0 por definicion (el backend
  // fija montoCOP=0 + estado='Finalizado' juntos). Evita un documento contradictorio del tipo
  // "PAZ Y SALVO" con saldo pendiente > 0 ante cualquier desfase con la formula canonica.
  if (esPazYSalvo) saldoDespues = 0;
  var cortoSinCrono = !esCapInt;   // Intereses / Prestamo / Pago Unico

  // Codigo: AB-[2 letras del deudor]-[3 ultimos del loanId]-[N de abono 2 digitos]
  var ini = properCase(String(loan.nombre || '')).replace(/\s+/g, '').slice(0, 2);
  var abCode = 'AB-' + ini + '-' + String(loan.id || '').slice(-3) + '-' + String(nAbonos || 1).padStart(2, '0');

  // VALOR DE LIQUIDACION HOY — desde el helper centralizado computeLiquidacion (v1.19.0), la
  // MISMA fuente de verdad que el modal "Liquidar deuda", la tarjeta y el cronograma PDF, para
  // que el recibo nunca muestre una cifra distinta a la que ve el usuario en la app.
  var _L = computeLiquidacion(loan, lp, {});
  var intMora = _L.intMora;
  var partialPend = _L.partialPend;
  var liquidacion = _L.total;
  var moraMesTxt = money(_L.moraValorMes) + '/mes' + (_L.moraUniforme ? '' : ' prom.');

  // Rediseño v4: la paleta del papel de recibo-estilo.js, en el tema de la app.
  var dark = document.documentElement.getAttribute('data-theme') === 'dark';
  var C = rbPaleta(dark);
  // En prestamos USD el dolar es la moneda protagonista (misma doctrina que el Recibo de Cobro)
  function money(cop){ return esUSD ? copToUsd(cop, trm) : fmt(cop); }
  // Unidades ENTERAS de la moneda visible (centavos en USD, pesos en COP). Hacen falta para
  // sumar sin que el redondeo de cada rubro por separado deje un centavo suelto entre el
  // desglose y el titular: `round(a/t) + round(b/t)` no es `round((a+b)/t)`. Mismo par que
  // usa el Recibo de Cobro, y misma doctrina que las columnas del cronograma (Bug #31).
  function uni(cop){ return esUSD ? Math.round((cop || 0) / trm * 100) : Math.round(cop || 0); }
  function fmtUni(u){ return esUSD ? fmtUSD((u || 0) / 100) : fmt(u || 0); }
  var montoTxt = esUSD ? ((+opts.montoUSD > 0) ? fmtUSD(+opts.montoUSD) : copToUsd(monto, trm)) : fmt(monto);

  // ── LIQUIDACION: el titular declara la CAJA, no el capital ─────────────────────────────────────
  // Al liquidar, el deudor entrega capital + los intereses de las cuotas En Mora (+ el mes en
  // curso si se pacto). El backend reparte esa plata en DOS sitios --la fila `-ab-` se queda
  // con el capital NO en mora y cada cuota vencida cobra el suyo al marcarse Pagada, para no
  // contar el capital dos veces (Bug #35)-- asi que `opts.monto`, que es el `capitalPendiente`
  // que envia `LiquidarModal`, no es ni la caja ni ninguna fila persistida. Hasta v2.9.8 el
  // hero imprimia justo eso: en una liquidacion real declaro 1.358.096 sobre 1.473.036
  // efectivamente recibidos, callando los 114.940 de mora que el cliente SI pago.
  //
  // `pre.liq` es el MISMO objeto de `computeLiquidacion` que vio el modal antes de cobrar, asi
  // que este papel y el Estado de Liquidacion no pueden declarar cifras distintas: es la misma
  // doctrina de "valor de liquidacion, un solo helper" que ya rige en las otras 5 superficies.
  var liq = pre.liq || null;
  // El mes en curso se persiste como `interesPeriodo` del abono, o sea que es caja. NO viene
  // dentro de `liq.total` (se computo con opts vacias) sino del parametro, que es lo que el
  // usuario efectivamente decidio cobrar.
  var intExtraPag = Math.round(+opts.intExtra || 0);
  var totalRecibido = (opts.liquidar && liq) ? Math.max(0, Math.round(liq.total || 0) + intExtraPag) : monto;
  // El gate es literal: el desglose se dibuja si y solo si hay algo que explicar. Una
  // liquidacion de capital pelado tiene total == monto, y dibujarlo imprimiria la misma cifra
  // dos veces -- el defecto que el rediseno de 2.9.7 vino a eliminar. Un Paz y Salvo que sale
  // de un abono normal (sin `liquidar`) tampoco entra: no es una liquidacion y su titular
  // sigue siendo, con razon, "Abono recibido a capital".
  var esLiquidacion = esPazYSalvo && !!opts.liquidar && !!liq && (totalRecibido !== monto || !!CN);
  var heroRotulo = esLiquidacion ? 'Total recibido' : 'Abono recibido a capital';
  var heroTxt    = esLiquidacion ? fmtUni(uni(totalRecibido)) : montoTxt;
  var heroChip   = esLiquidacion ? 'Recibido el ' : 'Aplicado el ';
  function row(l, v){ return '<div class="ab-row"><span class="ab-lab">' + l + '</span><span class="ab-val">' + v + '</span></div>'; }
  function rowTot(l, v){ return '<div class="ab-row ab-row-tot"><span class="ab-lab">' + l + '</span><span class="ab-val">' + v + '</span></div>'; }
  function dsgRow(t, s, v, col){
    return '<div class="ab-d"><div><div class="t">' + t + '</div><div class="s">' + s + '</div></div>' +
      '<div class="v"' + (col ? ' style="color:' + col + '"' : '') + '>' + v + '</div></div>';
  }
  function card(label, oldTxt, newTxt, delta){
    return '<div class="ab-card"><div class="ab-cl">' + label + '</div>' +
      (oldTxt ? '<div class="ab-old">' + oldTxt + '</div>' : '') +
      '<div class="ab-new">' + newTxt + '</div>' +
      (delta ? '<div class="ab-delta">' + delta + '</div>' : '') + '</div>';
  }

  var cuotaDespues = pend.length ? pend[0].cuotaTotal : 0;
  var nRest = pend.length;
  var intDespues = pend.reduce(function(s, p){ return s + p.interesPeriodo; }, 0);

  // ── Bloque IMPACTO (solo Capital + Intereses con saldo vivo), variable por recalcMode ──
  var impactoHTML = '';
  if (!esPazYSalvo && esCapInt) {
    var cards = card('Saldo de capital', money(saldoAntes), money(saldoDespues), '&#9660; ' + money(monto));
    if (mode === 'modificarPlazo') {
      cards += card('Plazo restante', (pre.cuotas || 0) + ' cuotas', nRest + ' cuotas',
        ((pre.cuotas || 0) > nRest) ? ('&#9660; ' + ((pre.cuotas || 0) - nRest) + ' cuotas menos') : '');
      cards += card('Cuota mensual', pre.cuota ? money(pre.cuota) : '', money(cuotaDespues), '');
    } else if (mode === 'fijarCuota') {
      cards += card('Nueva cuota fija', pre.cuota ? money(pre.cuota) : '', money(cuotaDespues), 'Cuota pactada');
      cards += card('Plazo restante', (pre.cuotas || 0) + ' cuotas', nRest + ' cuotas', '');
    } else {
      cards += card('Cuota mensual', pre.cuota ? money(pre.cuota) : '', money(cuotaDespues),
        (pre.cuota && pre.cuota > cuotaDespues) ? ('&#9660; ' + money(pre.cuota - cuotaDespues) + ' / mes') : '');
      cards += card('Intereses por pagar', pre.intereses ? money(pre.intereses) : '', money(intDespues),
        (pre.intereses && pre.intereses > intDespues) ? ('&#9660; ' + money(pre.intereses - intDespues) + ' ahorrados') : '');
    }
    impactoHTML = '<div class="ab-st">Impacto del abono</div><div class="ab-imp">' + cards + '</div>';
  }

  // ── Bloque "¿Quieres liquidar la deuda hoy?" (va entre Impacto y Cronograma) ──
  // En la variante corta solo se muestra si aporta algo distinto al saldo ya listado
  // en el Resumen (es decir, cuando hay mora o parciales en curso que lo modifican).
  var liqHTML = '';
  if (!esPazYSalvo && (esCapInt || liquidacion !== saldoDespues)) {
    var liqDet = 'Capital ' + money(_L.capitalPendiente) +
      (intMora > 0 ? ' + mora ' + money(intMora) + ' (' + _L.moraCount + ' cuota' + (_L.moraCount>1?'s':'') + ' a ' + moraMesTxt + ')' : '') +
      (_L.moraConsolidada > 0 ? ' + mora consolidada ' + money(_L.moraConsolidada) : '') +
      (_L.cargaPendiente > 0 ? ' + intereses de la unificación ' + money(_L.cargaPendiente) : '') +
      (partialPend > 0 ? ' &minus; parciales ' + money(partialPend) : '') + ', sin los intereses futuros del cronograma.';
    liqHTML = '<div class="ab-liq"><div><div class="ab-liq-q">&iquest;Quieres liquidar la deuda hoy?</div>' +
      '<div class="ab-liq-s">' + liqDet + '</div></div>' +
      '<div class="ab-liq-v">' + money(liquidacion) + '</div></div>';
  }

  // ── Bloque CRONOGRAMA ACTUALIZADO (solo variante completa) ──
  var cronoHTML = '';
  if (!esPazYSalvo && esCapInt && nRest > 0) {
    var filas = pend.map(function(p){
      return '<tr><td class="c">' + p.cuotaN + '</td><td>' + fmtD(p.fechaPago) + '</td>' +
        '<td class="r">' + money(p.interesPeriodo) + '</td><td class="r">' + money(p.abonoCapital) + '</td>' +
        '<td class="r"><strong>' + money(p.cuotaTotal) + '</strong>' +
        ((p.partialPaid||0) > 0 ? '<br><span style="font-size:9px;opacity:.75">Abonado ' + money(Math.round(p.partialPaid)) + '</span>' : '') +
        '</td><td class="r">' + money(p.saldoFinal) + '</td></tr>';
    }).join('');
    // Fase 3: el TOTAL declara lo que AUN se debe. Un parcial sobre una cuota Pendiente ahora
    // SOBREVIVE al abono (Bug #44), asi que sumar la cuota entera lo re-cobraria — y contradiria
    // al bloque de liquidacion de este mismo recibo, que si resta los parciales. La CELDA de cada
    // fila sigue en `cuotaTotal` (doctrina v1.18.0) con la sub-linea "Abonado X", igual que el
    // cronograma PDF. Sin parciales, estos totales son identicos a los anteriores.
    var tInt = pend.reduce(function(s, p){ return s + pendienteDeCuota(p).interes; }, 0);
    var tCap = pend.reduce(function(s, p){ return s + pendienteDeCuota(p).capital; }, 0);
    var tCuo = tInt + tCap;
    var yaAbon = pend.reduce(function(s, p){ return s + Math.round(p.partialPaid || 0); }, 0);
    cronoHTML = '<div class="ab-st">Cronograma actualizado &mdash; ' + nRest + ' cuota' + (nRest === 1 ? '' : 's') + ' restante' + (nRest === 1 ? '' : 's') + '</div>' +
      '<table class="ab-t"><thead><tr><th style="text-align:center">Cuota</th><th>Vence</th><th style="text-align:right">Interés</th>' +
      '<th style="text-align:right">Abono a capital</th><th style="text-align:right">Valor cuota</th><th style="text-align:right">Saldo</th></tr></thead><tbody>' +
      filas + '<tr class="tot"><td class="c" colspan="2">TOTAL A PAGAR' +
      (yaAbon > 0 ? ' <span style="font-weight:400;font-size:9px">(neto de ' + money(yaAbon) + ' ya abonado)</span>' : '') +
      '</td><td class="r">' + money(tInt) +
      '</td><td class="r">' + money(tCap) + '</td><td class="r">' + money(tCuo) + '</td><td class="r">&mdash;</td></tr></tbody></table>';
  }

  // ── Bloque "Como se aplico tu pago" (solo liquidacion con intereses) ──────────────────
  // Espejo del desglose del Estado de Liquidacion: mismo orden, mismos rotulos y las mismas
  // sub-lineas, redactadas en pasado. Los dos papeles de la misma operacion --el que se manda
  // ANTES de cobrar y el que se entrega DESPUES-- se leen uno junto al otro y cuadran renglon
  // a renglon. Ese emparejamiento es la razon de ser del bloque; no es decoracion.
  var dsgHTML = '';
  if (esLiquidacion) {
    // El CAPITAL absorbe el residuo del redondeo, no los intereses: es lo que hace el resto
    // del proyecto (capital = obligacion - interes) y deja las filas sumando EXACTAMENTE el
    // titular. Que un desglose no cuadre con su propio total es justo el defecto que este
    // documento viene a corregir, asi que no puede reintroducirse por un centavo.
    var uMora  = uni(liq.intMora);
    // 3.2.0 (Fase 4) — la mora consolidada viene DENTRO de `liq.total` (es deuda ya causada,
    // no depende del checkbox), asi que hay que restarla aqui o el capital se la comeria.
    var uMoraC = uni(liq.moraConsolidada || 0);
    // Unificacion (post-4.0.0): igual que la mora consolidada, viene dentro de `liq.total`.
    var uCarga = uni(liq.cargaPendiente || 0);
    var uExtra = uni(intExtraPag);
    var uPart  = uni(liq.partialPend);
    // Credito abierto (2026-12-10): el interes devengado al dia viene dentro de `liq.total`.
    var uDev   = uni(liq.esDiario ? (liq.interesDevengado || 0) : 0);
    var uCap   = uni(totalRecibido) - uMora - uMoraC - uCarga - uExtra - uDev + uPart;
    var uOrig  = uni(originalCOP);
    var filasD = dsgRow('Aplicado a capital',
      fmtUni(uOrig) + ' prestados &minus; ' + fmtUni(Math.max(0, uOrig - uCap)) + ' ya amortizados',
      fmtUni(uCap), '');
    if (uMora > 0) {
      filasD += dsgRow('Intereses atrasados cubiertos',
        liq.moraCount + ' cuota' + (liq.moraCount > 1 ? 's' : '') +
        ' vencida' + (liq.moraCount > 1 ? 's' : '') + ' &nbsp;&middot;&nbsp; ' +
        (CN ? 'lo que quedó tras la condonación' : fmtUni(uni(liq.moraValorMes)) + ' por mes' + (liq.moraUniforme ? '' : ' (promedio)')),
        fmtUni(uMora), C.amber);
    }
    if (uMoraC > 0) {
      filasD += dsgRow('Intereses atrasados consolidados',
        'Vencidos antes del cambio de día de cobro &nbsp;&middot;&nbsp; estaban dentro de la cuota del ' +
        fmtD(liq.moraConsolidadaFecha),
        fmtUni(uMoraC), C.amber);
    }
    if (uCarga > 0) {
      filasD += dsgRow('Intereses de la unificación',
        'Intereses de los préstamos unificados que aún no se habían cobrado',
        fmtUni(uCarga), C.amber);
    }
    if (uDev > 0) {
      filasD += dsgRow('Interés acumulado cubierto',
        liq.diasDevengados + ' día(s) de interés hasta el día del pago' + (CN ? ' &nbsp;&middot;&nbsp; lo que quedó tras la condonación' : ''),
        fmtUni(uDev), C.amber);
    }
    if (uPart > 0) {
      filasD += dsgRow('Abonos parciales ya recibidos', 'Se descontaron del total',
        '&minus; ' + fmtUni(uPart), C.blue);
    }
    if (uExtra > 0) {
      // 3.2.0 — si el periodo era irregular, lo cobrado fueron DIAS de ese periodo, no un mes.
      // 3.3.0 — en Semanal y Quincenal el periodo en curso es una semana o una quincena.
      filasD += dsgRow(liq.periodoIrregular ? 'Interés del periodo en curso' : 'Interés ' + periodoEnCursoDe(loan.frecuencia),
        liq.periodoIrregular
          ? 'periodo del ' + fmtD(liq.periodoDesde) + ' al ' + fmtD(liq.periodoHasta) + ' &nbsp;&middot;&nbsp; pactado con el deudor'
          : detalleInteresEnCurso(loan.frecuencia, loan.tasaMensual) + ' &nbsp;&middot;&nbsp; pactado con el deudor',
        fmtUni(uExtra), C.amber);
    }
    dsgHTML = '<div class="ab-st">Cómo se aplicó tu pago</div><div class="ab-dsg">' + filasD + '</div>' +
      // Lo condonado va APARTE del desglose: no entro, asi que no suma al total recibido.
      (CN ? '<div class="ab-cond" style="margin-top:7px;padding:8px 11px;border:1px dashed ' + C.bd2 + ';border-radius:8px;font-size:10.5px;line-height:1.5;color:' + C.text2 + '">' +
        '<b style="color:' + C.text + '">Intereses condonados por acuerdo: ' + fmtUni(uni(CN.condonado)) + '</b> &nbsp;&middot;&nbsp; ' + esc(CN.sub) +
        '. No los pagaste y ya no se deben: no están en el total recibido.</div>' : '');
  }

  // ── Bloque RESUMEN (Paz y Salvo + variante corta) ──
  var resumenHTML = '';
  if (esLiquidacion) {
    // El desglose de arriba ya conto la historia del dinero. "Saldo anterior" y "Abono
    // aplicado" imprimirian por tercera vez la misma cifra de capital y, peor, volverian a
    // insinuar que el capital fue todo lo que entro -- que es exactamente el defecto.
    resumenHTML = '<div class="ab-st">Resumen</div><div class="ab-panel">' +
      row('Modalidad', esc(opModalidad(loan.modalidad))) +
      row('Monto original del préstamo', esUSD ? fmtUSD(loan.montoOrigen) : fmt(loan.montoOrigen)) +
      rowTot('Nuevo saldo pendiente', money(saldoDespues)) + '</div>';
  } else if (esPazYSalvo || cortoSinCrono) {
    resumenHTML = '<div class="ab-st">Resumen</div><div class="ab-panel">' +
      row('Modalidad', esc(opModalidad(loan.modalidad))) +
      row('Monto original del préstamo', esUSD ? fmtUSD(loan.montoOrigen) : fmt(loan.montoOrigen)) +
      row('Saldo anterior', money(saldoAntes)) +
      row('Abono aplicado', '&minus; ' + montoTxt) +
      rowTot('Nuevo saldo pendiente', money(saldoDespues)) + '</div>';
  }

  var pazHTML = esPazYSalvo
    ? '<div class="ab-paz"><div class="ab-paz-t">PAZ Y SALVO</div><div class="ab-paz-s">Con este ' +
      (esLiquidacion ? 'pago' : 'abono') + ' queda <b>cancelada la totalidad</b> del préstamo. No queda saldo pendiente.</div></div>'
    : '';
  var notaHTML = (!esPazYSalvo && esCapInt)
    ? '<div class="ab-nota"><b>Recálculo aplicado:</b> ' + (
        mode === 'modificarPlazo' ? 'se ajustó el número de cuotas restantes manteniendo el ritmo de pago.'
        : mode === 'fijarCuota'   ? 'se fijó el valor de la cuota; el plazo se ajustó en consecuencia.'
        : 'se mantuvo el plazo original y se redujo el valor de la cuota.'
      ) + ' El abono se aplicó 100% a capital, por lo que no genera intereses futuros sobre ese monto.</div>'
    : '';
  var deudorMeta = [ campoValido(loan.cedula) ? ('C.C. ' + esc(String(loan.cedula).trim())) : '',
                     campoValido(loan.telefono) ? ('Tel. ' + esc(String(loan.telefono).trim())) : '' ].filter(Boolean).join(' &nbsp;&middot;&nbsp; ');
  var titulo = esPazYSalvo ? 'Paz y Salvo' : 'Recibo de Abono a Capital';

  var html = [
    '<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + titulo + '</title>',
    '<style>',
    '*{margin:0;padding:0;box-sizing:border-box}',
    rbTokens(C),
    'body{font-family:' + RB_LETRA + ';padding:22px;max-width:660px;margin:0 auto;color:var(--r-text);background:var(--r-bg);line-height:1.3;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased}',
    '.ab-head{display:flex;justify-content:space-between;align-items:center;gap:12px;padding-bottom:11px;border-bottom:1px solid var(--r-bd)}',
    '.ab-brand{display:flex;align-items:center;gap:11px}',
    '.ab-logo{width:34px;height:34px;border-radius:11px;background:var(--r-text);color:var(--r-bg);display:flex;align-items:center;justify-content:center;flex-shrink:0}',
    '.ab-wm{font-size:17px;font-weight:600;letter-spacing:-.02em;color:var(--r-text);line-height:1.15}',
    '.ab-sub{font-size:11.5px;color:var(--r-muted);margin-top:1px}',
    '.ab-meta{text-align:right}',
    '.ab-type{font-size:11.5px;font-weight:500;color:var(--r-muted)}',
    '.ab-num{font-size:13.5px;font-weight:600;color:var(--r-text);margin-top:2px}',
    '.ab-date{font-size:11.5px;color:var(--r-muted);margin-top:2px}',
    '.ab-st{font-size:12.5px;font-weight:600;color:var(--r-text);margin:12px 0 4px}',
    '.ab-name{font-size:16px;font-weight:600;letter-spacing:-.01em;color:var(--r-text)}',
    '.ab-cc{font-size:12px;color:var(--r-muted);margin-top:2px}',
    // Lo recibido: la cifra en tinta sobre una tarjeta neutra; el verde va en el rotulo y la fecha.
    '.ab-total{margin:12px 0 4px;padding:13px 16px;text-align:center;border:1px solid var(--r-bd);border-radius:18px;background:var(--r-card)}',
    '.ab-tl{font-size:12.5px;font-weight:600;color:var(--r-green)}',
    '.ab-ta{font-size:32px;font-weight:600;color:var(--r-text);line-height:1.1;margin:2px 0 0;letter-spacing:-.035em}',
    '.ab-chip{display:inline-block;margin-top:7px;background:var(--r-green-bg);color:var(--r-green);border-radius:99px;padding:2px 11px;font-size:11.5px;font-weight:500}',
    '.ab-imp{display:flex;gap:8px;margin-top:4px}',
    '.ab-card{flex:1;border:1px solid var(--r-bd);border-radius:14px;padding:9px 10px;text-align:center;background:var(--r-card)}',
    '.ab-cl{font-size:11px;font-weight:500;color:var(--r-text-2)}',
    '.ab-old{font-size:11px;color:var(--r-muted);text-decoration:line-through;margin-top:3px}',
    '.ab-new{font-size:15px;font-weight:600;color:var(--r-text);margin-top:1px}',
    '.ab-delta{font-size:10.5px;color:var(--r-green);font-weight:600;margin-top:1px}',
    '.ab-panel{border:1px solid var(--r-bd);border-radius:14px;padding:4px 14px;margin-top:4px;background:var(--r-card)}',
    '.ab-row{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:4px 0;border-bottom:1px solid var(--r-bd)}',
    '.ab-row:last-child{border-bottom:none}',
    '.ab-lab{font-size:12px;color:var(--r-muted)}',
    '.ab-val{font-size:13px;font-weight:500;color:var(--r-text);text-align:right}',
    '.ab-row-tot{border-top:1px solid var(--r-bd-2);padding-top:7px;margin-top:2px}',
    '.ab-row-tot .ab-lab{font-weight:600;color:var(--r-text)}',
    '.ab-row-tot .ab-val{font-size:15px;font-weight:600}',
    // El cronograma: lineas finas y cabecera en tinta suave, sin rejilla.
    'table.ab-t{width:100%;border-collapse:collapse;margin-top:4px}',
    '.ab-t th{border-bottom:1px solid var(--r-bd-2);padding:3px 7px 5px;font-size:10px;font-weight:500;color:var(--r-muted);text-align:left}',
    '.ab-t td{border-bottom:1px solid var(--r-bd);padding:4px 7px;font-size:10.5px}',
    '.ab-t td.r{text-align:right}',
    '.ab-t td.c{text-align:center}',
    '.ab-t tr.tot td{font-weight:600;border-top:1px solid var(--r-bd-2);border-bottom:0;padding-top:6px}',
    '.ab-paz{margin:12px 0 4px;padding:13px 16px;text-align:center;background:var(--r-green-bg);border:1px solid var(--r-green-bd);border-radius:16px}',
    '.ab-paz-t{font-size:17px;font-weight:700;letter-spacing:.08em;color:var(--r-green)}',
    '.ab-paz-s{font-size:12.5px;color:var(--r-text);margin-top:4px}' + (esLiquidacion
      ? '.ab-dsg{border:1px solid var(--r-bd);border-radius:14px;padding:2px 14px;margin-top:4px;background:var(--r-card)}' +
        '.ab-d{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:8px 0;border-bottom:1px solid var(--r-bd)}' +
        '.ab-d:last-child{border-bottom:none}' +
        '.ab-d .t{font-size:12.5px;font-weight:600}' +
        '.ab-d .s{font-size:11px;color:var(--r-muted);margin-top:2px}' +
        '.ab-d .v{font-size:15px;font-weight:600;white-space:nowrap}'
      : ''),
    '.ab-liq{margin-top:10px;padding:11px 14px;background:var(--r-blue-bg);border:1px solid ' + C.blueBd + ';border-radius:14px;display:flex;justify-content:space-between;align-items:center;gap:12px}',
    '.ab-liq-q{font-size:12.5px;font-weight:600;color:var(--r-blue)}',
    '.ab-liq-s{font-size:11px;color:var(--r-muted);margin-top:2px;line-height:1.4}',
    '.ab-liq-v{font-size:20px;font-weight:600;letter-spacing:-.02em;color:var(--r-blue);white-space:nowrap}',
    '.ab-nota{margin-top:9px;padding:8px 12px;background:var(--r-amber-bg);border:1px solid var(--r-amber-bd);border-radius:12px;font-size:11.5px;line-height:1.45;color:var(--r-amber)}',
    '.ab-foot{margin-top:14px;padding-top:9px;border-top:1px solid var(--r-bd);text-align:center;color:var(--r-muted);font-size:11px;line-height:1.5}',
    '.ab-foot b{color:var(--r-text);font-weight:600}',
    rbImpresionPapel(dark),
    '</style></head><body>' + RB_MARCO_ABRE,
    '<div class="ab-head"><div class="ab-brand">',
    '<div class="ab-logo">' + RB_LOGO + '</div>',
    '<div><div class="ab-wm">Cartera</div><div class="ab-sub">Gestión de cartera de crédito</div></div></div>',
    '<div class="ab-meta"><div class="ab-type">' + titulo + '</div><div class="ab-num">' + abCode + '</div><div class="ab-date">Emisión: ' + fechaEmision + '</div></div></div>',
    '<div class="ab-st">' + (esLiquidacion ? 'Liquidación pagada por' : 'Abono realizado por') + '</div>',
    '<div class="ab-name">' + esc(loan.nombre) + '</div>',
    (deudorMeta ? '<div class="ab-cc">' + deudorMeta + '</div>' : ''),
    '<div class="ab-total"><div class="ab-tl">' + heroRotulo + '</div>',
    '<div class="ab-ta">' + heroTxt + '</div>',
    '<div><span class="ab-chip">' + heroChip + fmtD(opts.fecha || nowStr()) + '</span></div></div>',
    // Concatenado, NO un elemento propio del array: un elemento vacio deja igual su separador
    // y ese byte movia los golden de documentos que no habian cambiado (leccion de v2.9.8).
    pazHTML + dsgHTML,
    resumenHTML,
    impactoHTML,
    liqHTML,
    cronoHTML,
    notaHTML,
    '<div class="ab-foot">' + (esPazYSalvo
        ? 'Este documento certifica que el préstamo fue cancelado en su totalidad.'
        : 'Este documento certifica el abono a capital recibido y el saldo resultante.') +
      '<br>Generado por <b>Cartera</b> &nbsp;&middot;&nbsp; ' + abCode + ' &nbsp;&middot;&nbsp; ' + fechaEmision + '</div>',
    RB_MARCO_CIERRA + '</body></html>'
  ].join('\n');

  // Nombre de archivo con el monto (mas util al buscar que un consecutivo) y la fecha del abono.
  // Punto 5 (post-4.0.0): lo arma `nombrePdf`; el Paz y salvo nombra el prestamo, porque tres
  // generadores lo emiten y antes salian todos como "Paz y Salvo [Cliente]".
  var montoFname = esUSD
    ? montoArchivo((+opts.montoUSD > 0) ? +opts.montoUSD : (trm > 0 ? monto / trm : 0), true)
    : montoArchivo(monto, false);
  var fechaAb = opts.fecha || nowStr();
  var fname = esPazYSalvo ? nombrePdf('pazYSalvo', loan.nombre, [prestamoArchivo(loan), fechaAb])
                          : nombrePdf('reciboAbono', loan.nombre, [montoFname, fechaAb]);
  if (window.electronAPI && window.electronAPI.printPDF) {
    window.electronAPI.printPDF(html, fname);
  } else {
    var w = window.open('', '_blank', 'width=680,height=800');
    w.document.write(html); w.document.close();
    w.onload = function() { w.print(); };
  }
}
