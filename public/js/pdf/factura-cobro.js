// public/js/pdf/factura-cobro.js — Documento PROSPECTIVO de cobranza (antes de pagar).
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
import { nowStr, facturaCode, fcCodigoDiario } from '../core/ui.js';
import { saldoConCaja, pendienteDeCuota, estadoDiario, faltaUSD, congeladoAbierto, explicaDevengo } from '../core/dominio.js';
import { opModalidad, opPlazo } from '../core/operacion.js';
import { rbPaleta, rbTokens, rbImpresionPapel, rbMoneda, rbPlural, RB_LETRA, RB_LOGO, RB_MARCO_ABRE, RB_MARCO_CIERRA } from './recibo-estilo.js';
import { nombrePdf } from './nombres.js';

// ── Recibo de Cobro / Factura (v1.16.0) ──────────────────────────────────────
// Documento PROSPECTIVO (antes de pagar) para gestion de cartera. Distinto de
// generateReciboCobro (que confirma un pago ya hecho). Reusa el pipeline printPDF.
export function generateFacturaCobro(pay, loan, allPays, datosPago, opts) {
  opts = opts || {};
  if (!loan) return;
  var esUSD = loan.moneda === 'USD';
  var trm = loan.trmAcordada || 1;
  var hoyStr = nowStr();
  // Estado por FECHA (TZ-safe, mediodia): >0 mora, ===0 hoy, <0 proxima
  var dr = Math.round((new Date(hoyStr + 'T12:00:00') - new Date(pay.fechaPago + 'T12:00:00')) / 86400000);
  var fcCode = facturaCode(pay);
  var fechaEmision = new Date().toLocaleDateString('es-CO', {day:'2-digit', month:'long', year:'numeric'});
  function esc(s){ return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

  // Saldo del prestamo (formula canonica: originalCOP - capital de cuotas Pagadas)
  var originalCOP = esUSD ? Math.round(loan.montoOrigen * trm) : Math.round(loan.montoOrigen);
  // Fase 3: saldo CON CAJA APLICADA. Antes filtraba por estadoPago==='Pagado', asi que el capital
  // ya cubierto por un parcial era invisible: el papel que recibia el cliente imprimia un saldo
  // clavado mientras su propio perfil en la app ya mostraba otro (medido: $172.426 de diferencia).
  var saldoPrestamo = saldoConCaja(loan, allPays);

  var yaPag = +pay.partialPaid || 0;
  var aPagar = yaPag > 0 ? Math.max(0, pay.cuotaTotal - yaPag) : pay.cuotaTotal;
  // Rubros que aun se deben, tras imputar lo ya abonado en cascada interes -> capital.
  var pend = pendienteDeCuota(pay);
  // USD: lo pendiente es `faltaUSD`, la MISMA cifra que muestran el cobro, el recibo de pago y el
  // formulario de pago, y la que el backend acepta como suficiente para saldar la cuota (4.1.4).
  // Hasta 4.1.3 esta factura media dolares contra dolares (cuota en USD - USD entregados): venia de
  // cuando `partialPaid` guardaba los pesos de CAJA y reconvertirlos exigia de mas (con USD 200 de
  // una cuota de USD 400 pedia USD 227.19). Desde v2.6.1 `partialPaid` es la obligacion a la TRM
  // pactada, asi que ese motivo ya no existe, y las dos formulas diferian en un centavo en el 0,7%
  // de las cuotas con un abono: la factura y el recibo del mismo cliente decian cifras distintas.
  var usdRec = +pay.montoUSDRecibido || 0;
  var pendUSD = (esUSD && usdRec > 0) ? faltaUSD(pay, trm) : null;
  function moneyPend(){ return pendUSD !== null ? fmtUSD(pendUSD) : money(aPagar); }
  function moneyYaPag(){ return (esUSD && usdRec > 0) ? fmtUSD(usdRec) : money(yaPag); }
  // Cuota transitoria (v1.14.0): interes prorrateado por cambio de dia de pago
  var esTransitoria = !!(pay.extraConsolidado && pay.extraConsolidado !== 0);
  // 2026-12-11 (decision del PO): un prestamo de UNA sola cuota (Prestamo, Pago Unico) no se cobra
  // como «Cuota #1» sino como «Pago único», igual que en el recibo de pago. El codigo FC- NO cambia:
  // se recalcula al imprimir y al buscar, y cambiarlo dejaria sin encontrar las facturas ya entregadas.
  var unaCuota = loan.modalidad === 'Prestamo' || loan.modalidad === 'Pago Unico';
  var estePago = unaCuota ? 'este pago' : 'esta cuota';

  // Rediseño v4: la paleta del papel de recibo-estilo.js, en el tema de la app. El color del
  // aviso sigue al estado de la cuota: rojo vencida, ambar hoy, azul proxima.
  var dark = document.documentElement.getAttribute('data-theme') === 'dark';
  var C = rbPaleta(dark);
  var heroC = { ac: dr > 0 ? C.red : dr === 0 ? C.amber : C.blue };

  var heroLabel, heroBig, heroMsg;
  if (dr > 0) {
    heroLabel = 'Aviso de mora';
    heroBig = '<div class="rc-hero-days">' + dr + '<span>' + (dr === 1 ? 'día' : 'días') + '</span></div>';
    heroMsg = 'Estás atrasado <b>' + dr + ' ' + (dr === 1 ? 'día' : 'días') + '</b> con ' + (unaCuota ? 'este pago' : 'el pago de esta cuota') + '.';
  } else if (dr === 0) {
    heroLabel = 'Recordatorio';
    heroBig = '<div class="rc-hero-days" style="font-size:28px;letter-spacing:0">HOY</div>';
    heroMsg = '<b>Hoy</b> es el día de ' + (unaCuota ? 'tu pago' : 'pago de tu cuota') + '.';
  } else {
    var faltan = -dr;
    heroLabel = 'Aviso de próximo vencimiento';
    heroBig = '<div class="rc-hero-days">' + faltan + '<span>' + (faltan === 1 ? 'día' : 'días') + '</span></div>';
    heroMsg = (unaCuota ? 'Tu pago' : 'Tu cuota') + ' vence en <b>' + faltan + ' ' + (faltan === 1 ? 'día' : 'días') + '</b>.';
  }
  // Proxima accion: exige el pago para la FECHA DE VENCIMIENTO REAL (sin dias de gracia)
  var proxAccion = dr > 0
    ? '<b>Acción requerida:</b> el plazo de pago venció el <b>' + fmtD(pay.fechaPago) + '</b>. Regulariza ' + estePago + ' de inmediato para evitar mayores intereses de mora.'
    : dr === 0
    ? '<b>Acción requerida:</b> ' + (unaCuota ? 'este pago' : 'el pago de esta cuota') + ' vence <b>hoy, ' + fmtD(pay.fechaPago) + '</b>. Realiza el pago durante el día.'
    : '<b>Próxima acción:</b> ' + (unaCuota ? 'ten listo este pago' : 'ten lista esta cuota para su pago') + ' a más tardar el <b>' + fmtD(pay.fechaPago) + '</b>.';

  // En prestamos USD el cliente paga en dolares -> el USD es la moneda protagonista y UNICA del
  // recibo (sin la doble fila COP+USD que duplicaba el alto de la columna). En COP se muestra COP.
  function money(cop){ return esUSD ? copToUsd(cop, trm) : fmt(cop); }
  function rowHTML(label, cop){ return '<div class="rc-row"><span class="rc-lab">' + label + '</span><span class="rc-val">' + money(cop) + '</span></div>'; }
  // Capital mostrado = Valor cuota - Interes (en la moneda visible) para que Interes + Capital cuadre
  // EXACTO con el total (en USD, redondear cada rubro por separado descuadraba 1 centavo).
  // Se ancla a lo PENDIENTE (aPagar / pend.interes), no a la cuota nominal, para que
  // Interes + Capital siga sumando EXACTO el total exigido cuando hay un parcial en curso.
  function moneyCapital(){
    if (esUSD) { var t = pendUSD !== null ? pendUSD : Math.round(aPagar / trm * 100) / 100, i = Math.round(pend.interes / trm * 100) / 100; return fmtUSD(t - i); }
    return fmt(aPagar - pend.interes);
  }

  var comoPagar = (datosPago && String(datosPago).trim())
    ? '<div class="rc-stitle">Cómo pagar</div><div class="rc-panel"><div class="rc-pay-body">' + esc(datosPago).replace(/\n/g, '<br>') + '</div></div>'
    : '';
  // Cedula/telefono validos: descarta vacio, null/undefined y el placeholder "0" (evita "C.C. 0").
  // Si ambos son invalidos, deudorMeta queda '' y la linea de contacto no se renderiza.
  function campoValido(v){ v = String(v == null ? '' : v).trim(); return v !== '' && v !== '0'; }
  var deudorMeta = [ campoValido(loan.cedula) ? ('C.C. ' + esc(String(loan.cedula).trim())) : '', campoValido(loan.telefono) ? ('Tel. ' + esc(String(loan.telefono).trim())) : '' ].filter(Boolean).join(' &nbsp;&middot;&nbsp; ');

  var html = [
    '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Factura de Cobro</title>',
    '<style>',
    '*{margin:0;padding:0;box-sizing:border-box}',
    rbTokens(C),
    'body{font-family:' + RB_LETRA + ';padding:22px;max-width:540px;margin:0 auto;color:var(--r-text);background:var(--r-bg);line-height:1.3;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased}',
    '.rc-head{display:flex;justify-content:space-between;align-items:center;gap:12px;padding-bottom:11px;border-bottom:1px solid var(--r-bd)}',
    '.rc-brand{display:flex;align-items:center;gap:11px}',
    '.rc-logo{width:34px;height:34px;border-radius:11px;background:var(--r-text);color:var(--r-bg);display:flex;align-items:center;justify-content:center;flex-shrink:0}',
    '.rc-wordmark{font-size:17px;font-weight:600;letter-spacing:-.02em;color:var(--r-text);line-height:1.15}',
    '.rc-brand-sub{font-size:11.5px;color:var(--r-muted);margin-top:1px}',
    '.rc-meta{text-align:right}',
    '.rc-doc-type{font-size:11.5px;font-weight:500;color:var(--r-muted)}',
    '.rc-doc-num{font-size:13.5px;font-weight:600;color:var(--r-text);margin-top:2px}',
    '.rc-doc-date{font-size:11.5px;color:var(--r-muted);margin-top:2px}',
    // El aviso: tarjeta neutra; el color (punto, rotulo y los dias) es el del estado de la cuota.
    '.rc-hero{margin:12px 0 4px;padding:11px 16px;border:1px solid var(--r-bd);border-radius:16px;background:var(--r-card)}',
    '.rc-hero-top{display:flex;align-items:center;gap:8px}',
    '.rc-hero-dot{width:8px;height:8px;border-radius:50%;background:' + heroC.ac + ';display:inline-block}',
    '.rc-hero-label{font-size:12.5px;font-weight:600;color:' + heroC.ac + '}',
    '.rc-hero-body{display:flex;align-items:baseline;gap:12px;margin-top:4px;flex-wrap:wrap}',
    '.rc-hero-days{font-size:36px;font-weight:600;color:' + heroC.ac + ';line-height:1;letter-spacing:-.03em}',
    '.rc-hero-days span{font-size:13px;font-weight:600;letter-spacing:0;margin-left:5px}',
    '.rc-hero-msg{font-size:13px;color:var(--r-text-2);flex:1 1 180px;min-width:170px}',
    '.rc-hero-msg b{color:var(--r-text);font-weight:600}',
    '.rc-stitle{font-size:12.5px;font-weight:600;color:var(--r-text);margin:12px 0 4px}',
    '.rc-deudor-name{font-size:16px;font-weight:600;letter-spacing:-.01em;color:var(--r-text)}',
    '.rc-deudor-meta{font-size:12px;color:var(--r-muted);margin-top:2px}',
    // El total a pagar: la cifra en tinta, sobre una tarjeta neutra.
    '.rc-total{margin:12px 0 4px;padding:13px 16px;text-align:center;border:1px solid var(--r-bd);border-radius:18px;background:var(--r-card)}',
    '.rc-total-label{font-size:12.5px;font-weight:500;color:var(--r-text-2)}',
    '.rc-total-amt{font-size:32px;font-weight:600;color:var(--r-text);line-height:1.1;margin:2px 0 0;letter-spacing:-.035em}',
    '.rc-total-chip{display:inline-block;background:var(--r-soft-2);color:var(--r-text-2);border-radius:99px;padding:2px 11px;font-size:11.5px;font-weight:500}',
    '.rc-total-sub{font-size:11.5px;color:var(--r-muted);margin-top:5px}',
    '.rc-total-dates{display:flex;gap:8px;margin-top:10px}',
    '.rc-tdate{flex:1;background:var(--r-soft);border-radius:12px;padding:6px 6px;text-align:center}',
    '.rc-tdate-lab{font-size:11px;font-weight:500;color:var(--r-muted)}',
    '.rc-tdate-val{font-size:13px;font-weight:600;color:var(--r-text);margin-top:2px}',
    '.rc-usd{font-size:10px;color:var(--r-muted);font-weight:500}',
    '.rc-row{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:4px 0;border-bottom:1px solid var(--r-bd)}',
    '.rc-row:last-child{border-bottom:none}',
    '.rc-lab{font-size:12px;color:var(--r-muted)}',
    '.rc-val{font-size:13px;font-weight:500;color:var(--r-text);text-align:right}',
    '.rc-row-tot{padding-top:7px;margin-top:2px;border-top:1px solid var(--r-bd-2)}',
    '.rc-row-tot .rc-lab{font-weight:600;color:var(--r-text)}',
    '.rc-row-tot .rc-val{font-size:15px;font-weight:600}',
    '.rc-panel{border:1px solid var(--r-bd);border-radius:14px;padding:5px 14px;margin-top:6px;background:var(--r-card)}',
    '.rc-pay-body{font-size:12px;color:var(--r-text);line-height:1.45;padding:3px 0}',
    '.rc-pay-ref{font-size:11px;color:var(--r-muted);margin-top:6px;padding-top:6px;border-top:1px solid var(--r-bd)}',
    '.rc-pay-ref b{color:var(--r-text)}',
    '.rc-next{margin-top:10px;padding:9px 14px;background:var(--r-amber-bg);border:1px solid var(--r-amber-bd);border-radius:12px}',
    '.rc-next-txt{font-size:12px;line-height:1.45;color:var(--r-amber)}',
    '.rc-next-txt b{color:var(--r-amber);font-weight:600}',
    '.rc-foot{margin-top:14px;padding-top:10px;border-top:1px solid var(--r-bd);text-align:center;color:var(--r-muted);font-size:11px;line-height:1.5}',
    '.rc-foot b{color:var(--r-text);font-weight:600}',
    rbImpresionPapel(dark),
    '</style></head><body>' + RB_MARCO_ABRE,
    '<div class="rc-head"><div class="rc-brand">',
    '<div class="rc-logo">' + RB_LOGO + '</div>',
    '<div><div class="rc-wordmark">Cartera</div><div class="rc-brand-sub">Gestión de cartera de crédito</div></div></div>',
    '<div class="rc-meta"><div class="rc-doc-type">Factura de Cobro</div><div class="rc-doc-num">' + fcCode + '</div><div class="rc-doc-date">Emisión: ' + fechaEmision + '</div></div></div>',
    '<div class="rc-hero"><div class="rc-hero-top"><span class="rc-hero-dot"></span><span class="rc-hero-label">' + heroLabel + '</span></div>',
    '<div class="rc-hero-body">' + heroBig + '<div class="rc-hero-msg">' + heroMsg + '</div></div></div>',
    '<div class="rc-stitle">Cobro dirigido a</div>',
    '<div><div class="rc-deudor-name">' + esc(pay.nombreCliente) + '</div>' + (deudorMeta ? '<div class="rc-deudor-meta">' + deudorMeta + '</div>' : '') + '</div>',
    '<div class="rc-total"><div class="rc-total-label">Total a pagar</div>',
    '<div class="rc-total-amt">' + moneyPend() + '</div>',
    '<div style="margin-top:8px"><span class="rc-total-chip">' + (unaCuota ? 'Pago único' : 'Cuota #' + pay.cuotaN) + '</span>' + (esTransitoria ? ' <span style="font-size:11px;color:' + C.amber + ';font-weight:600">(Cuota Transitoria / Interés Prorrateado)</span>' : '') + '</div>',
    (yaPag > 0 ? '<div class="rc-total-sub">Ya abonaste ' + moneyYaPag() + ' de ' + money(pay.cuotaTotal) + '</div>' : ''),
    '<div class="rc-total-dates">',
    '<div class="rc-tdate"><div class="rc-tdate-lab">' + (dr > 0 ? 'Venció el' : dr === 0 ? 'Vence hoy' : 'Vence el') + '</div><div class="rc-tdate-val" style="color:' + heroC.ac + '">' + fmtD(pay.fechaPago) + '</div></div>',
    '<div class="rc-tdate"><div class="rc-tdate-lab">Fecha de hoy</div><div class="rc-tdate-val">' + fmtD(hoyStr) + '</div></div>',
    '</div></div>',
    // Fase 3: con un parcial en curso el desglose muestra lo que AUN SE DEBE, no la composicion
    // nominal. Antes imprimia $227.574 de interes + $222.426 de capital bajo un "Total a pagar" de
    // $50.000: cobraba un interes que el parcial ya habia cubierto y las filas no sumaban el total.
    '<div class="rc-stitle">' + (yaPag > 0 ? 'Desglose de lo que falta' : unaCuota ? 'Desglose del pago' : 'Desglose de la cuota') + '</div><div>',
    (pend.interes > 0 ? rowHTML(esTransitoria ? 'Interés prorrateado' : 'Interés del periodo', pend.interes) : ''),
    (pend.capital > 0 ? '<div class="rc-row"><span class="rc-lab">Abono a capital</span><span class="rc-val">' + moneyCapital() + '</span></div>' : ''),
    '<div class="rc-row rc-row-tot"><span class="rc-lab">' + (yaPag > 0 ? 'Total pendiente' : unaCuota ? 'Valor del pago' : 'Valor de la cuota') + '</span><span class="rc-val">' + moneyPend() + '</span></div></div>',
    '<div class="rc-stitle">Detalle del préstamo</div><div class="rc-panel">',
    '<div class="rc-row"><span class="rc-lab">Modalidad</span><span class="rc-val">' + esc(opModalidad(loan.modalidad)) + '</span></div>',
    '<div class="rc-row"><span class="rc-lab">Monto original</span><span class="rc-val">' + (esUSD ? fmtUSD(loan.montoOrigen) : fmt(loan.montoOrigen)) + '</span></div>',
    // Un pago unico no tiene tasa mensual: su ganancia pactada como % del capital, como el cronograma (2026-12-17).
    (loan.modalidad === 'Pago Unico'
      ? (+loan.gananciaFija > 0 ? '<div class="rc-row"><span class="rc-lab">Tasa</span><span class="rc-val">' +
          (Math.round(loan.gananciaFija / Math.max(1, esUSD ? Math.round(loan.montoOrigen * trm) : Math.round(loan.montoOrigen)) * 1000) / 10) + '% (ganancia pactada)</span></div>' : '')
      : loan.tasaMensual > 0 ? '<div class="rc-row"><span class="rc-lab">Tasa</span><span class="rc-val">' + loan.tasaMensual + '% mensual</span></div>' : ''),
    (loan.modalidad !== 'Prestamo' && loan.modalidad !== 'Pago Unico' && loan.plazoMeses > 0 ? '<div class="rc-row"><span class="rc-lab">Plazo</span><span class="rc-val">' + (loan.modalidad === 'Intereses' ? 'Indefinido' : opPlazo(loan)) + '</span></div>' : ''),
    '<div class="rc-row"><span class="rc-lab">Saldo pendiente del préstamo</span><span class="rc-val">' + money(saldoPrestamo) + '</span></div>',
    '</div>',
    comoPagar,
    '<div class="rc-next"><div class="rc-next-txt">' + proxAccion + '</div></div>',
    '<div class="rc-foot">Este documento es una solicitud de cobro y no constituye un comprobante de pago.<br>Generado por <b>Cartera</b> &nbsp;&middot;&nbsp; ' + fcCode + ' &nbsp;&middot;&nbsp; ' + fechaEmision + '</div>',
    RB_MARCO_CIERRA + '</body></html>'
  ].join('\n');

  if (window.electronAPI && window.electronAPI.printPDF) {
    // Punto 5 (post-4.0.0): la cuota y su vencimiento (el codigo FC- sigue dentro del documento). Un
    // pago unico no nombra cuota (como el recibo de pago): solo el vencimiento.
    window.electronAPI.printPDF(html, nombrePdf('factura', (loan && loan.nombre) || pay.nombreCliente, (unaCuota ? [] : ['cuota ' + pay.cuotaN]).concat(['vence ' + pay.fechaPago])));
  } else {
    var w = window.open('', '_blank', 'width=560,height=760');
    w.document.write(html); w.document.close();
    w.onload = function() { w.print(); };
  }
}

// ── Factura de Cobro — INTERES DIARIO ─────────────────────────────────────────
// `generateFacturaCobro` (arriba) es prospectiva sobre una CUOTA: mensaje de mora /
// hoy / proximo vencimiento y exigencia a una fecha concreta. Un credito abierto NO
// VENCE NUNCA, asi que ese documento entero no aplica: no hay cuota, no hay fecha
// limite y no puede haber mora. Reutilizarlo obligaria a inventarle un vencimiento.
//
// Este cobra lo unico exigible hoy: el INTERES DEVENGADO. El capital vivo se informa
// —el deudor lo necesita para decidir si abona— pero NO se exige: el "Total a pagar"
// es solo el interes (decision de negocio). La liquidacion va como opcion secundaria.
export function generateFacturaCobroDiario(loan, allPays, datosPago, opts) {
  opts = opts || {};
  if (!loan) return;
  var hasta = opts.hasta || nowStr();
  var dark = document.documentElement.getAttribute('data-theme') === 'dark';
  var esUSD = loan.moneda === 'USD';
  var trm = loan.trmAcordada || 1;
  function money(cop){ return esUSD ? copToUsd(cop, trm) : fmt(cop); }
  function escD(s){ return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
  function okD(v){ if (v === null || v === undefined) return false; var s = String(v).trim(); return s !== '' && s !== '0'; }

  var dev = estadoDiario(loan, allPays, hasta);
  var interesDia = Math.round(dev.capitalVivo * (+loan.tasaMensual || 0) / 100 / 30);
  var fechaEmision = new Date().toLocaleDateString('es-CO', {day:'2-digit', month:'long', year:'numeric'});
  var fcCode = fcCodigoDiario(loan, hasta);
  // Congelado (post-4.1.6, Fase 2): lo devengado hasta el congelamiento se cobra; no corre mas.
  var cgD = congeladoAbierto(loan), congD = !!(cgD && String(hasta) >= String(cgD.desde));

  // Rediseño v4: la paleta del papel de recibo-estilo.js, en el tema de la app (claro, u oscuro v4).
  var K = rbPaleta(dark), C = K;
  function rowD(l, v, color){
    return '<div class="fd-row"><span class="fd-lab">' + l + '</span><span class="fd-val"' +
      (color ? ' style="color:' + color + '"' : '') + '>' + v + '</span></div>';
  }
  // Los dias y el interes por dia no dan el total si quedo interes de antes o se condono: se dice (2026-12-17).
  var dx = explicaDevengo(loan, dev), mx = rbMoneda(loan), otroU = mx.uni(dx.pendiente) - mx.uni(dx.abierto);
  var restoD = !dx.neto ? '' : (dx.abierto > 0 ? rowD('Interés de esos días', mx.fmtUni(mx.uni(dx.abierto))) + '\n' : '') +
    (otroU >= 0 ? rowD('Quedó por pagar en el último corte', mx.fmtUni(otroU)) : rowD('Condonado por acuerdo', '&minus;' + mx.fmtUni(-otroU))) + '\n';
  var metaD = [okD(loan.cedula) ? 'C.C. ' + escD(loan.cedula) : '', okD(loan.telefono) ? 'Tel. ' + escD(loan.telefono) : '']
    .filter(Boolean).join(' &nbsp;&middot;&nbsp; ');

  var htmlD = [
    '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Cobro - ' + escD(loan.nombre) + '</title><style>',
    '*{box-sizing:border-box}',
    rbTokens(C),
    'body{font-family:' + RB_LETRA + ';margin:0;padding:26px 30px;background:var(--r-bg);color:var(--r-text);font-size:12px;line-height:1.45;max-width:540px;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased}',
    '.fd-head{display:flex;justify-content:space-between;align-items:center;gap:16px;padding-bottom:11px;border-bottom:1px solid var(--r-bd);margin-bottom:14px}',
    '.fd-brand{display:flex;align-items:center;gap:10px}',
    '.fd-logo{width:32px;height:32px;border-radius:10px;background:var(--r-text);color:var(--r-bg);display:flex;align-items:center;justify-content:center;flex-shrink:0}',
    '.fd-wm{font-size:16px;font-weight:600;letter-spacing:-.02em}',
    '.fd-sub{font-size:10.5px;color:var(--r-muted);margin-top:1px}',
    '.fd-meta{text-align:right}',
    '.fd-type{font-size:11px;font-weight:500;color:var(--r-muted)}',
    '.fd-num{font-size:12.5px;font-weight:600;color:var(--r-text);margin-top:1px}',
    '.fd-date{font-size:10.5px;color:var(--r-muted);margin-top:1px}',
    '.fd-st{font-size:11px;color:var(--r-muted)}',
    '.fd-name{font-size:16px;font-weight:600;letter-spacing:-.01em;margin:1px 0}',
    '.fd-cc{font-size:10.5px;color:var(--r-muted)}',
    '.fd-sec{font-size:12px;font-weight:600;color:var(--r-text);margin:16px 0 6px}',
    '.fd-row{display:flex;justify-content:space-between;gap:12px;padding:5px 0;border-bottom:1px solid var(--r-bd);font-size:11.5px}',
    '.fd-lab{color:var(--r-muted)}',
    '.fd-val{font-weight:600;white-space:nowrap}',
    '.fd-sm{font-size:9.5px;color:var(--r-muted)}',
    '.fd-info{margin-top:12px;padding:9px 13px;background:var(--r-blue-bg);border:1px solid ' + C.blueBd + ';border-radius:12px;font-size:10.5px;line-height:1.5;color:var(--r-blue)}',
    // Lo que se cobra hoy (el interes devengado): la cifra en tinta, sobre una tarjeta neutra.
    '.fd-hero{margin:14px 0 2px;padding:14px;text-align:center;background:var(--r-card);border:1px solid var(--r-bd);border-radius:18px}',
    '.fd-hero .l{font-size:11.5px;font-weight:500;color:var(--r-text-2)}',
    '.fd-hero .a{font-size:29px;font-weight:600;letter-spacing:-.03em;color:var(--r-text);margin-top:2px}',
    '.fd-caja{margin-top:11px;padding:11px 14px;border-radius:14px;display:flex;justify-content:space-between;align-items:center;gap:12px;background:var(--r-blue-bg);border:1px solid ' + C.blueBd + '}',
    '.fd-caja .q{font-size:12px;font-weight:600;color:var(--r-blue)}',
    '.fd-caja .v{font-size:18px;font-weight:600;letter-spacing:-.02em;color:var(--r-blue);white-space:nowrap}',
    '.fd-pay{font-size:11px;line-height:1.6;white-space:pre-line;padding:8px 12px;background:var(--r-soft);border-radius:12px}',
    '.fd-foot{margin-top:17px;padding-top:9px;border-top:1px solid var(--r-bd);text-align:center;color:var(--r-muted);font-size:9.5px;line-height:1.55}',
    '.fd-foot b{color:var(--r-text);font-weight:600}',
    rbImpresionPapel(dark),
    '</style></head><body>' + RB_MARCO_ABRE,
    '<div class="fd-head"><div class="fd-brand">',
    '<div class="fd-logo">' + RB_LOGO + '</div>',
    '<div><div class="fd-wm">Cartera</div><div class="fd-sub">Gestión de cartera de crédito</div></div></div>',
    '<div class="fd-meta"><div class="fd-type">Cobro</div><div class="fd-num">' + fcCode + '</div>',
    '<div class="fd-date">Emisión: ' + fechaEmision + '</div></div></div>',
    '<div class="fd-st">Cobro a</div>',
    '<div class="fd-name">' + escD(loan.nombre) + '</div>',
    (metaD ? '<div class="fd-cc">' + metaD + '</div>' : ''),
    (congD
      ? '<div class="fd-info">Crédito abierto <b>congelado desde el ' + fmtD(cgD.desde) + '</b>: no corre el interés. Puedes pagar lo devengado hasta ese día o abonar a capital cuando quieras.</div>'
      : '<div class="fd-info">Crédito abierto: <b>no tiene fecha de vencimiento</b>. Puedes pagar los intereses generados o abonar a capital cuando quieras.</div>'),
    '<div class="fd-hero"><div class="l">Interés devengado al ' + fmtD(hasta) + '</div><div class="a">' + money(dev.interesPendiente) + '</div></div>',
    '<div class="fd-sec">De dónde sale</div>',
    rowD('Capital vivo', money(dev.capitalVivo)),
    rowD('Interés por día', congD ? 'En pausa (congelado)' : money(interesDia)),
    rowD('Días desde el último movimiento<div class="fd-sm">' +
      (dev.fechaUltimoCorte ? ('Último corte: ' + fmtD(dev.fechaUltimoCorte)) : ('Inicio del crédito: ' + fmtD(loan.fechaInicio))) +
      (dev.diasCongeladosDesdeUltimoCorte > 0 ? ' · sin ' + rbPlural(dev.diasCongeladosDesdeUltimoCorte, 'día congelado', 'días congelados') : '') + '</div>',
      String(dev.diasActivosDesdeUltimoCorte)),
    restoD + rowD('<b>Total a pagar</b>', '<b>' + money(dev.interesPendiente) + '</b>', K.text),
    '<div class="fd-caja"><span class="q">Si prefieres liquidar todo hoy</span><span class="v">' +
      money(dev.capitalVivo + dev.interesPendiente) + '</span></div>',
    (datosPago && String(datosPago).trim()
      ? '<div class="fd-sec">Cómo pagar</div><div class="fd-pay">' + escD(datosPago) + '</div>' : ''),
    '<div class="fd-foot">Generado por <b>Cartera</b> &nbsp;&middot;&nbsp; ' + fcCode + ' &nbsp;&middot;&nbsp; ' + fechaEmision + '</div>',
    RB_MARCO_CIERRA + '</body></html>'
  ].join('\n');

  var fnameD = nombrePdf('factura', loan.nombre, ['interés al ' + hasta]);
  if (window.electronAPI && window.electronAPI.printPDF) {
    window.electronAPI.printPDF(htmlD, fnameD);
  } else {
    var wD = window.open('', '_blank', 'width=560,height=800');
    wD.document.write(htmlD); wD.document.close();
    wD.onload = function() { wD.print(); };
  }
}
