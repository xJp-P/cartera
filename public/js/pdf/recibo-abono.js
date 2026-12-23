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
// Mismo orden y mismos rotulos, y debajo una frase en pasado que le habla al cliente (2026-12-23, `pz*`):
// el papel de ANTES y el de DESPUES cuadran renglon a renglon. Una sola columna de valores (los abonos parciales ya
// recibidos RESTAN, y no se sabe si cubrieron interes o capital). El CAPITAL absorbe el residuo
// del redondeo en dolares (Bug #31): las filas suman exactamente el titular. Lo condonado va
// APARTE, en una nota: no entro, asi que no suma.
//
// DOCTRINA (v2.3.0): los PDF NO son una excepcion a lo que muestra la app (`saldoConCaja`).

import { fmt, fmtUSD, fmtD, mayusIni } from '../core/format.js';
import { nowStr } from '../core/ui.js';
import { saldoConCaja, esDiario, rotuloInteresProx, rotuloInteresHoy, listaCuotas, fechaPer, rangoPer } from '../core/dominio.js';
import { esAbono } from '../core/ids.js';
import { opModalidad } from '../core/operacion.js';
import { nombrePdf, prestamoArchivo } from './nombres.js';
import { elqAtrasados, elqDevengo } from './estado-liquidacion.js';
import { rbCss, rbPaleta, rbCabecera, rbLarga, rbEsc, rbCampoValido, rbPrimerNombre, rbIniciales, rbMoneda,
         rbEmitir, RB_ICONO_OK, RB_ICONO_TIP, RB_MARCO_ABRE, RB_MARCO_CIERRA, rbPazYSalvo, RB_PAZ_CSS } from './recibo-estilo.js';

// ── LAS FRASES DE CADA RENGLON (2026-12-23, redaccion aprobada por el PO variante por variante) ──
// Una sola frase por renglon, en pasado y de "tu" (es un papel para el cliente), que cabe en una linea: nunca
// pedazos pegados con " · ". Donde el tiempo no cambia nada es la misma del Estado de liquidacion (`elq*`).
var PZ_ACUERDO = ', según lo acordado';

export function pzCapital(prestado, aplicado, money) {
  if (aplicado <= 0) return 'Ya habías devuelto los ' + money(prestado) + ' prestados';
  return prestado > aplicado ? 'De los ' + money(prestado) + ' prestados ya habías devuelto ' + money(prestado - aplicado)
    : 'Devolviste completos los ' + money(prestado) + ' prestados';
}
// `cobradas` (con una condonacion, Bug #108): las cuotas cuyo interes SI se cobro, por su numero; contar las que
// seguian vencidas incluia las de C+I condonadas enteras (En Mora con interes 0).
export function pzAtrasados(loan, liq, money, cobradas) {
  if (loan.modalidad === 'Pago Unico') return 'Es la ganancia pactada de tu pago único, que ya había vencido';
  if (!cobradas || !cobradas.length) return elqAtrasados(loan, liq, money);
  function lista(cs) { return listaCuotas(cs.map(function(x){ return x.n; })); }
  var partes = cobradas.filter(function(x){ return x.parte; });
  var t = 'Es el interés de ' + (cobradas.length === 1 ? 'la cuota vencida ' : 'las cuotas vencidas ') + lista(cobradas);
  if (!partes.length) return t;
  return partes.length === cobradas.length ? t + ' que no se condonó'
    : t + '; de ' + (partes.length === 1 ? 'la ' : 'las ') + lista(partes) + ', solo lo que no se condonó';
}
export function pzCuotaHoy(c, anioRef) {
  var cuando = c.venceHoy ? 'vencía el día en que pagaste' : 'había vencido el ' + fechaPer(c.hasta, anioRef);
  if (c.ganancia) return 'Tu pago único ' + cuando;
  return mayusIni(cuando) + (c.cierre ? '' : ' y cubre el periodo completo, ' + rangoPer(c.desde, c.hasta, anioRef));
}
// Interes diario. Si se condono y la cuenta no lo resta a la vista, se dice.
export function pzDevengo(x, M, condonado) {
  var t = x.abierto <= 0 ? 'Es lo que había quedado por pagar en el último corte' : elqDevengo(x, M);
  return t + (condonado && x.neto >= 0 ? ', ya sin lo condonado' : '');
}
// `dias`: los que se cobraron de un periodo irregular (los elige el acreedor en la ventana; `liq` se computo sin
// ellos). Sin el dato (un papel guardado antes de que viajara), solo el periodo.
export function pzInteresProx(liq, dias, anioRef) {
  var q = liq.prox, adel = 'pagaste por adelantado' + PZ_ACUERDO;
  if (!q) return 'Es un periodo de interés al ' + liq.tasaMensual + '% mensual, que ' + adel;
  if (q.cierre) {
    if (!(liq.cierreDias > 0)) return 'Vencía el ' + fechaPer(q.hasta, anioRef) + ' y lo ' + adel;
    return liq.cierreDias === 1 ? 'Es el día que corrió antes de congelar y lo ' + adel : 'Son los ' + liq.cierreDias + ' días que corrieron antes de congelar y los ' + adel;
  }
  if (liq.periodoIrregular) {
    var n = liq.diasPeriodo, rango = rangoPer(liq.periodoDesde, liq.periodoHasta, anioRef);
    if (!(dias > 0)) return 'Es interés del periodo que va ' + rango + ' y lo ' + adel;
    if (dias < n) return 'Cubre ' + dias + ' de los ' + n + ' días del periodo, que va ' + rango + PZ_ACUERDO;
    return 'Cubre ' + (n === 1 ? 'el único día' : 'los ' + n + ' días') + ' del periodo, ' + rango + ', y lo ' + adel;
  }
  return 'Cubre ' + rangoPer(q.desde, q.hasta, anioRef) + ' y lo ' + adel.replace('pagaste', 'pagaste completo');
}
// Lo condonado, en la nota aparte: { b: lo que va en negrilla, t: el resto }. `CN.sub`: de que cuotas.
export function pzCondonado(CN, diario, money) {
  var ini = 'Por acuerdo se te condonaron ' + money(CN.condonado), fin = ' No los pagaste ni los debes, por eso no están en el total recibido.';
  if (diario) return { b: ini + ' del interés acumulado.', t: fin };
  if (CN.soloDe) return { b: ini + ' del interés de la cuota #' + CN.soloDe + '.', t: fin };
  return { b: ini + ' de intereses', t: ': ' + CN.sub + '.' + fin };
}

// opts = { monto, montoUSD, fecha, pre: { liq }, liquidar, intExtra, diasProx, condonacion: { condonado, sub, soloDe, cobradas } }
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
  var recibidoTxt = fmtUni(uTotal), money = function(cop){ return fmtUni(uni(cop)); }, anio = fecha.slice(0, 4);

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
  // En dolares el capital absorbe el centavo del redondeo: si no se habia devuelto nada (o ya se habia devuelto
  // todo), la frase lo dice por los pesos, no por ese centavo.
  var uCapReal = !liq ? uCap : liq.capitalPendiente <= 0 ? 0 : liq.capitalPendiente >= originalCOP ? uOrig : uCap;
  filas.push({ c: 'Aplicado a capital', sub: pzCapital(uOrig, uCapReal, fmtUni), u: uCap, cls: 'r-k' });
  if (uMora > 0) filas.push({ c: 'Intereses atrasados cubiertos', cls: 'r-i', u: uMora,
    sub: pzAtrasados(loan, liq, money, CN && CN.cobradas) });
  if (uMoraC > 0) filas.push({ c: 'Intereses atrasados consolidados', cls: 'r-i', u: uMoraC,
    sub: 'Vencieron antes del cambio de día de cobro y estaban dentro de la cuota del ' + fmtD(liq.moraConsolidadaFecha) });
  hoyL.forEach(function(x){ filas.push({ c: rotuloInteresHoy(x.c), cls: 'r-i', u: x.u,
    sub: pzCuotaHoy(x.c, anio) }); });
  if (uCarga > 0) filas.push({ c: 'Intereses de la unificación', cls: 'r-i', u: uCarga,
    sub: 'Los traían los préstamos unificados y aún no se habían cobrado' });
  if (uDev > 0) filas.push({ c: 'Interés acumulado cubierto', cls: 'r-i', u: uDev,
    sub: pzDevengo(liq.devengoDet, mon, !!CN) });
  if (uPart > 0) filas.push({ c: 'Abonos parciales ya recibidos', cls: 'muted', u: -uPart, sub: 'Ya los habías pagado, por eso se descontaron del total' });
  if (uExtra > 0) filas.push({ cls: 'r-m', u: uExtra,
    // De que cuota es y de que dia a que dia corre (2026-12-17).
    c: rotuloInteresProx(liq), sub: pzInteresProx(liq, +opts.diasProx || 0, anio) });
  var nota = CN ? pzCondonado(CN, esDiario(loan), money) : null;
  var aplicacionHTML = '<div class="r-sec"><div class="r-sec-t">Cómo se aplicó tu pago</div>' +
    '<table class="r-t"><thead><tr><th>Concepto</th><th class="n">Valor</th></tr></thead><tbody>' +
    filas.map(function(f){
      return '<tr><td>' + f.c + (f.sub ? '<span class="rc-sub">' + f.sub + '</span>' : '') + '</td><td class="n"><span class="' + f.cls + '">' +
        (f.u < 0 ? '− ' + fmtUni(-f.u) : fmtUni(f.u)) + '</span></td></tr>';
    }).join('') + '</tbody></table>' +
    // Lo condonado va APARTE: no entro, asi que no suma al total recibido.
    (nota ? '<div class="r-tip">' + RB_ICONO_TIP + '<span><b>' + nota.b + '</b>' + rbEsc(nota.t) + '</span></div>' : '') + '</div>';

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
