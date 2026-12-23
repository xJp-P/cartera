// public/js/pdf/recibo-abono.js — el PAZ Y SALVO de una liquidacion ("Liquidar deuda").
//
// ── EL DISENO (2026-12-11, pedido del PO: "que no se impriman mas recibos de disenos antiguos") ──
// Es el de los recibos de 3.5.0 / post-4.1.6 (`rbCss`), el mismo del Paz y salvo de un cobro
// (`recibo-cobro.js`): una cifra protagonista con lo que entro, la franja PAZ Y SALVO con el
// prestamo que se cancelo, "Como se aplico tu pago" como TABLA y un cierre que lo certifica.
// Hasta 2026-12-10 era el recibo de abono de v1.17.0 re-pintado en v4 (tarjetas de impacto,
// cronograma actualizado, "Resumen"). Esas variantes solo las emitia `AbonoModal`, que se borro
// en 4.1.4: el unico camino que llega aqui es Liquidar deuda (`_doAbono` con `liquidar`), y una
// liquidacion siempre salda el prestamo. Un abono que no lo salda ya no emite nada desde aqui (el
// dinero que entra sin liquidar pasa por el cobro en cascada, que tiene su recibo).
//
// ── EL TITULAR DECLARA LA CAJA, NO EL CAPITAL (2.9.9, Bug #64) ───────────────────────────────
// Al liquidar, el deudor entrega capital + los intereses de las cuotas En Mora (+ el periodo en
// curso si se pacto, + la mora consolidada, + la carga de una unificacion, + el interes acumulado
// de un credito abierto). El backend reparte esa plata en DOS sitios --la fila `-ab-` y cada cuota
// vencida, para no contar el capital dos veces (Bug #35)--, asi que `opts.monto` (el capital que
// envia `LiquidarModal`) no es ni la caja ni ninguna fila. El total sale de `pre.liq`, el MISMO
// objeto de `computeLiquidacion` que vio la ventana: este papel y el Estado de Liquidacion no
// pueden declarar cifras distintas.
//
// ── "COMO SE APLICO TU PAGO" ES EL ESPEJO DEL ESTADO DE LIQUIDACION ───────────────────────────
// Mismo orden, mismos rotulos y las mismas sub-lineas, en pasado: el papel de ANTES y el de
// DESPUES cuadran renglon a renglon. Una sola columna de valores (los abonos parciales ya
// recibidos RESTAN, y no se sabe si cubrieron interes o capital). El CAPITAL absorbe el residuo
// del redondeo en dolares (Bug #31): las filas suman exactamente el titular. Lo condonado va
// APARTE, en una nota: no entro, asi que no suma.
//
// DOCTRINA (v2.3.0): los PDF NO son una excepcion a lo que muestra la app (`saldoConCaja`).

import { fmt, fmtUSD, fmtD } from '../core/format.js';
import { nowStr } from '../core/ui.js';
import { saldoConCaja, esDiario, rotuloInteresProx, detalleInteresProx, rotuloInteresHoy, detalleInteresHoy, textoDevengo, moraDetalle, listaCuotas } from '../core/dominio.js';
import { esAbono } from '../core/ids.js';
import { opModalidad } from '../core/operacion.js';
import { nombrePdf, prestamoArchivo } from './nombres.js';
import { rbCss, rbPaleta, rbCabecera, rbLarga, rbEsc, rbCampoValido, rbPrimerNombre, rbIniciales, rbMoneda,
         rbEmitir, RB_ICONO_OK, RB_ICONO_TIP, RB_MARCO_ABRE, RB_MARCO_CIERRA, rbPazYSalvo, RB_PAZ_CSS } from './recibo-estilo.js';

// opts = { monto, montoUSD, fecha, pre: { liq }, liquidar, intExtra, condonacion: { condonado, sub, cobradas } }
export function generateReciboAbono(loan, allPays, opts) {
  opts = opts || {};
  if (!loan) return;
  // Un credito de interes diario solo llega aqui al LIQUIDAR (2026-12-10): es un corte que lo cierra.
  if (esDiario(loan) && !opts.liquidar) return;
  var lp = (allPays || []).filter(function(p){ return p.prestamoId === loan.id; });
  // Solo el Paz y salvo (ver la cabecera): sin el prestamo saldado, nada que certificar aqui.
  if (!(saldoConCaja(loan, lp) <= 0 || loan.estado === 'Finalizado')) return;

  var C = rbPaleta(document.documentElement.getAttribute('data-theme') === 'dark');
  var mon = rbMoneda(loan), uni = mon.uni, fmtUni = mon.fmtUni, esUSD = mon.esUSD;
  var pre = opts.pre || {};
  var monto = Math.round(+opts.monto || 0);
  var fecha = opts.fecha || nowStr();
  // Liquidar con condonacion (2026-12-10): lo condonado no es caja; el papel lo nombra aparte.
  var CN = opts.condonacion && opts.condonacion.condonado > 0 ? opts.condonacion : null;
  var liq = (opts.liquidar && pre.liq) ? pre.liq : null;
  // El periodo en curso se persiste como `interesPeriodo` del abono: es caja. No viene dentro de
  // `liq.total` (se computo sin el), sino del parametro: lo que el usuario decidio cobrar.
  var intExtraPag = Math.round(+opts.intExtra || 0);
  var totalRecibido = liq ? Math.max(0, Math.round(liq.total || 0) + intExtraPag) : monto;
  // En dolares el titular de un abono es lo que el cliente entrego; el de una liquidacion, el total.
  var uTotal = (!liq && esUSD && +opts.montoUSD > 0) ? Math.round(+opts.montoUSD * 100) : uni(totalRecibido);
  var recibidoTxt = fmtUni(uTotal);

  // ── COMO SE APLICO TU PAGO ─────────────────────────────────────────────────
  var originalCOP = esUSD ? Math.round(loan.montoOrigen * mon.trm) : Math.round(loan.montoOrigen);
  var uOrig = uni(originalCOP);
  var filas = [];   // { c, sub, u (unidades visibles, con signo), cls }
  var uMora = 0, uMoraC = 0, uCarga = 0, uExtra = 0, uPart = 0, uDev = 0, hoyL = [];
  if (liq) {
    uMora  = uni(liq.intMora);
    // La mora consolidada (3.2.0, Fase 4) y la carga de una unificacion vienen DENTRO de `liq.total`.
    uMoraC = uni(liq.moraConsolidada || 0);
    uCarga = uni(liq.cargaPendiente || 0);
    // El interes de la cuota que vencia el dia del pago (2026-12-17): tambien viene dentro de `liq.total`.
    hoyL   = (liq.cuotasHoy || []).map(function(c){ return { c: c, u: uni(c.interes) }; });
    uExtra = uni(intExtraPag);
    uPart  = uni(liq.partialPend);
    // Credito abierto (2026-12-10): el interes devengado al dia viene dentro de `liq.total`.
    uDev   = uni(liq.esDiario ? (liq.interesDevengado || 0) : 0);
  }
  var uCap = uTotal - uMora - uMoraC - uCarga - uExtra - uDev + uPart - hoyL.reduce(function(s, x){ return s + x.u; }, 0);
  filas.push({ c: 'Aplicado a capital', sub: fmtUni(uOrig) + ' prestados − ' + fmtUni(Math.max(0, uOrig - uCap)) + ' ya amortizados', u: uCap, cls: 'r-k' });
  if (uMora > 0) filas.push({ c: 'Intereses atrasados cubiertos', cls: 'r-i', u: uMora,
    sub: (function(){
      // Con una condonacion (2026-12-23, Bug #108): las cuotas cuyo interes SI se cobro, por su numero. Antes
      // contaba todas las que seguian vencidas, tambien las de C+I condonadas enteras (En Mora con interes 0):
      // «5 cuotas vencidas» por el interes de 2. A la que se le condono una parte, «lo que quedó».
      var cob = CN && CN.cobradas;
      if (cob && cob.length) {
        var partes = cob.filter(function(x){ return x.parte; });
        return cob.length + (cob.length === 1 ? ' cuota vencida' : ' cuotas vencidas') + ' (' + listaCuotas(cob.map(function(x){ return x.n; })) + ')' +
          (!partes.length ? '' : ' · ' + (partes.length === cob.length ? '' : 'de ' + (partes.length === 1 ? 'la ' : 'las ') +
            listaCuotas(partes.map(function(x){ return x.n; })) + ', ') + 'lo que quedó tras la condonación');
      }
      var md = moraDetalle(loan, liq, function(v){ return fmtUni(uni(v)); });
      return md.cuotas + ' · ' + (CN ? 'lo que quedó tras la condonación' : md.valor); })() });
  if (uMoraC > 0) filas.push({ c: 'Intereses atrasados consolidados', cls: 'r-i', u: uMoraC,
    sub: 'vencidos antes del cambio de día de cobro · estaban dentro de la cuota del ' + fmtD(liq.moraConsolidadaFecha) });
  hoyL.forEach(function(x){ filas.push({ c: rotuloInteresHoy(x.c), cls: 'r-i', u: x.u,
    sub: detalleInteresHoy(x.c, fecha.slice(0, 4)).replace(/^vence hoy/, 'vencía el día de tu pago') }); });
  if (uCarga > 0) filas.push({ c: 'Intereses de la unificación', cls: 'r-i', u: uCarga,
    sub: 'intereses de los préstamos unificados que aún no se habían cobrado' });
  if (uDev > 0) filas.push({ c: 'Interés acumulado cubierto', cls: 'r-i', u: uDev,
    sub: textoDevengo(liq.devengoDet, mon) + ', hasta el día del pago' + (CN ? ' · lo que quedó tras la condonación' : '') });
  if (uPart > 0) filas.push({ c: 'Abonos parciales ya recibidos', cls: 'muted', u: -uPart, sub: 'ya los habías pagado: se descontaron del total' });
  if (uExtra > 0) filas.push({ cls: 'r-m', u: uExtra,
    // De que cuota es y de que dia a que dia corre (2026-12-17). En un periodo irregular, sus fechas (los
    // dias cobrados los eligio el acreedor en la ventana y `pre.liq` se computo sin ellos).
    c: rotuloInteresProx(liq),
    sub: (liq.periodoIrregular ? 'periodo del ' + fmtD(liq.periodoDesde) + ' al ' + fmtD(liq.periodoHasta)
                               : detalleInteresProx(liq, fecha.slice(0, 4)).split(' · ')[0]) + ' · por adelantado, pactado con el deudor' });
  var aplicacionHTML = '<div class="r-sec"><div class="r-sec-t">Cómo se aplicó tu pago</div>' +
    '<table class="r-t"><thead><tr><th>Concepto</th><th class="n">Valor</th></tr></thead><tbody>' +
    filas.map(function(f){
      return '<tr><td>' + f.c + (f.sub ? '<span class="rc-sub">' + f.sub + '</span>' : '') + '</td><td class="n"><span class="' + f.cls + '">' +
        (f.u < 0 ? '− ' + fmtUni(-f.u) : fmtUni(f.u)) + '</span></td></tr>';
    }).join('') + '</tbody></table>' +
    // Lo condonado va APARTE: no entro, asi que no suma al total recibido.
    (CN ? '<div class="r-tip">' + RB_ICONO_TIP + '<span><b>Intereses condonados por acuerdo: ' + fmtUni(uni(CN.condonado)) + '</b> · ' + rbEsc(CN.sub) +
      '. No los pagaste y ya no se deben: no están en el total recibido.</span></div>' : '') + '</div>';

  var nAbonos = lp.filter(function(p){ return esAbono(p); }).length;
  var codigo = 'AB-' + rbIniciales(loan.nombre) + '-' + String(loan.id || '').slice(-3) + '-' + String(nAbonos || 1).padStart(2, '0');
  var contacto = [rbCampoValido(loan.cedula) ? 'C.C. ' + rbEsc(String(loan.cedula).trim()) : '',
                  rbCampoValido(loan.telefono) ? 'Tel. ' + rbEsc(String(loan.telefono).trim()) : ''].filter(Boolean);
  var nombre1 = rbEsc(rbPrimerNombre(loan.nombre));

  var html = [
    '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Paz y salvo</title><style>'
  ].concat(rbCss(C)).concat([
    '.r-t .muted{color:var(--r-muted)}',
    '.r-t .rc-sub{display:block;font-size:11.5px;color:var(--r-muted);font-weight:400}',
    RB_PAZ_CSS,
    '</style></head><body>' + RB_MARCO_ABRE,
    rbCabecera('Paz y salvo', codigo, nowStr()),
    '<div class="r-hero"><div class="r-hero-l"><small>Recibimos tu pago</small><div class="r-monto">' + recibidoTxt + '</div>',
    '<div class="r-quien"><b>' + rbEsc(loan.nombre) + '</b> <span>· ' + contacto.concat([rbLarga(fecha)]).join(' · ') + '</span></div></div>',
    '<div class="r-sello">' + RB_ICONO_OK + '</div></div>',
    rbPazYSalvo(loan, esUSD ? fmtUSD(loan.montoOrigen) : fmt(loan.montoOrigen), opModalidad(loan.modalidad)),
    aplicacionHTML,
    '<div class="r-pie"><div><b>¡Felicidades, ' + nombre1 + '!</b>Este documento certifica que recibimos ' + recibidoTxt + ' el ' + rbLarga(fecha) +
      ' y que tu préstamo quedó cancelado en su totalidad.</div><div class="r-pie-d">' + codigo + '<br>Generado por Cartera</div></div>',
    RB_MARCO_CIERRA + '</body></html>'
  ]).join('\n');

  // Punto 5 (post-4.0.0): el Paz y salvo nombra el prestamo, porque dos generadores lo emiten.
  rbEmitir(html, nombrePdf('pazYSalvo', loan.nombre, [prestamoArchivo(loan), fecha]));
}
