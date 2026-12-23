// public/js/pdf/recibo-corte.js — Comprobante de un CORTE de interes diario.
//
// Es el equivalente del Recibo de Pago para esta modalidad: se entrega al deudor justo despues de
// registrar un corte, y certifica que ese dinero entro.
//
// ── EL DISENO (2026-12-11, pedido del PO: "que no se impriman mas recibos de disenos antiguos") ──
// La linea de los recibos (`rbCss`), la misma del recibo de "Cobrar": una cifra protagonista con lo
// que entro, "Como se aplico tu pago" como TABLA (los intereses con sus dias x el interes de cada
// dia, el abono a capital), "Asi quedo tu credito" en tarjetas (capital, interes por cobrar y lo que
// genera cada dia desde manana, cada una con su "antes"), una nota con lo que costaria cancelarlo hoy
// y un cierre que lo certifica. Si el corte lo salda, la franja PAZ Y SALVO con el prestamo.
//
// El estado PREVIO no se pide por parametro: se deriva excluyendo este corte del ledger, con el mismo
// `estadoDiario` que usa la pantalla. Asi el recibo no puede contradecir a la app aunque el llamador
// pase datos incompletos.

import { fmt, fmtUSD } from '../core/format.js';
import { nowStr } from '../core/ui.js';
import { estadoDiario, congeladoAbierto, explicaDevengo, textoDevengo } from '../core/dominio.js';
import { opModalidad } from '../core/operacion.js';
import { nombrePdf, montoArchivo, prestamoArchivo } from './nombres.js';
import { rbCss, rbPaleta, rbCabecera, rbLarga, rbMedia, rbEsc, rbCampoValido, rbPrimerNombre, rbIniciales, rbMoneda, rbTarjeta, rbRejilla,
         rbEmitir, RB_ICONO_OK, RB_ICONO_TIP, RB_MARCO_ABRE, RB_MARCO_CIERRA, rbPazYSalvo, RB_PAZ_CSS } from './recibo-estilo.js';

export function generateReciboCorte(loan, allPays, corte, opts) {
  opts = opts || {};
  if (!loan || !corte) return;
  var C = rbPaleta(document.documentElement.getAttribute('data-theme') === 'dark');
  var mon = rbMoneda(loan), money = mon.money, esUSD = mon.esUSD;

  var fechaCorte = corte.fechaPago;
  var anio = String(fechaCorte).slice(0, 4);
  function fechaV(f){ return String(f).slice(0, 4) !== anio ? rbLarga(f) : rbMedia(f); }
  var intCobrado = Math.round(+corte.interesPeriodo || 0);
  var abonoCap   = Math.round(+corte.abonoCapital  || 0);
  var total      = intCobrado + abonoCap;

  // Estado DESPUES (el ledger ya trae este corte) y ANTES (excluyendolo).
  var mios = (allPays || []).filter(function(p){ return String(p.prestamoId) === String(loan.id); });
  var devPost = estadoDiario(loan, mios, fechaCorte);
  var devPre  = estadoDiario(loan, mios.filter(function(p){ return String(p.id) !== String(corte.id); }), fechaCorte);

  var interesDiaAntes  = Math.round(devPre.capitalVivo  * (+loan.tasaMensual || 0) / 100 / 30);
  var interesDiaDespues= Math.round(devPost.capitalVivo * (+loan.tasaMensual || 0) / 100 / 30);
  var saldado = devPost.capitalVivo === 0 && devPost.interesPendiente === 0;
  // Congelado al registrar el corte (post-4.1.6, Fase 2): no genera interes hasta descongelarlo.
  var cgR = congeladoAbierto(loan), congR = !!(cgR && String(fechaCorte) >= String(cgR.desde));

  // Iniciales con la lista blanca comun (con dieresis). Punto 5 (post-4.0.0): CT- (corte), no RC-,
  // que es el recibo del cobro en cascada. Nada busca este codigo.
  var codigo = 'CT-' + rbIniciales(loan.nombre) + '-' + String(loan.id).slice(-3) + '-' + String(corte.cuotaN).padStart(2, '0');

  // ── COMO SE APLICO TU PAGO ─────────────────────────────────────────────────
  // Los intereses dicen DE DONDE salen (dias x interes de cada dia), no una cifra caida del cielo.
  var filas = [];
  // Si el corte no los cobro todos, la cuenta explica lo que se habia acumulado, no lo que se pago.
  if (intCobrado > 0) filas.push({ c: 'Intereses', i: intCobrado, k: 0,
    sub: (function(){
      var x = explicaDevengo(loan, devPre), parte = intCobrado < devPre.interesPendiente;
      if (x.abierto <= 0 && x.neto > 0) return parte ? 'parte de los ' + money(devPre.interesPendiente) + ' que quedaron por pagar en el último corte' : 'quedaron por pagar en el último corte';
      return (parte ? 'parte de los ' + money(devPre.interesPendiente) + ' acumulados: ' : '') +
        textoDevengo(x, mon, 'el ' + fechaV(devPre.fechaUltimoCorte || loan.fechaInicio));
    })() });
  if (abonoCap > 0) filas.push({ c: 'Abono a capital', i: 0, k: abonoCap, sub: 'baja tu capital y el interés de cada día' });
  var conI = intCobrado > 0, conK = abonoCap > 0;
  function celda(v, cls){ return '<td class="n">' + (v > 0 ? '<span class="' + cls + '">' + money(v) + '</span>' : '<span class="muted">—</span>') + '</td>'; }
  var aplicacionHTML = '<div class="r-sec"><div class="r-sec-t">Cómo se aplicó tu pago</div>' +
    '<table class="r-t"><thead><tr><th>Concepto</th>' + (conI ? '<th class="n">Intereses</th>' : '') + (conK ? '<th class="n">Capital</th>' : '') + '</tr></thead><tbody>' +
    filas.map(function(f){
      return '<tr><td>' + f.c + (f.sub ? '<span class="rc-sub">' + f.sub + '</span>' : '') + '</td>' +
        (conI ? celda(f.i, 'r-i') : '') + (conK ? celda(f.k, 'r-a') : '') + '</tr>';
    }).join('') + '</tbody></table></div>';

  // ── ASI QUEDO TU CREDITO ───────────────────────────────────────────────────
  var quedoHTML = '';
  if (!saldado) {
    var tar = [
      rbTarjeta('', 'Capital', money(devPost.capitalVivo),
        abonoCap > 0 ? 'antes ' + money(devPre.capitalVivo) : 'sin cambio: este pago no incluyó abono'),
      rbTarjeta('', 'Interés por cobrar', money(devPost.interesPendiente),
        devPost.interesPendiente > 0 ? 'interés acumulado que aún no pagas' : 'estás al día con los intereses'),
      congR
        ? rbTarjeta('', 'Congelado desde el ' + fechaV(cgR.desde), 'En pausa',
            ['no genera interés hasta que se descongele', 'después, ' + money(interesDiaDespues) + '/día'])
        : rbTarjeta('', 'Desde mañana genera', money(interesDiaDespues) + ' / día',
            abonoCap > 0 ? 'antes ' + money(interesDiaAntes) + ' / día' : 'mientras no abones a capital')
    ];
    var liquidarHoy = devPost.capitalVivo + devPost.interesPendiente;
    quedoHTML = '<div class="r-sec"><div class="r-sec-t">Así quedó tu crédito</div>' + rbRejilla(tar) +
      '<div class="r-tip">' + RB_ICONO_TIP + '<span>Para cancelar tu crédito hoy pagarías <b>' + money(liquidarHoy) + '</b>' +
      (devPost.interesPendiente > 0 ? ' (el capital y el interés por cobrar)' : '') + '.' +
      (congR ? '' : ' Cada día que pasa suma ' + money(interesDiaDespues) + ' de interés.') + '</span></div></div>';
  }

  var obsHTML = rbCampoValido(corte.observaciones) ? '<div class="r-obs"><b>Observaciones:</b> ' + rbEsc(String(corte.observaciones).trim()) + '</div>' : '';
  var contacto = [rbCampoValido(loan.cedula) ? 'C.C. ' + rbEsc(String(loan.cedula).trim()) : '',
                  rbCampoValido(loan.telefono) ? 'Tel. ' + rbEsc(String(loan.telefono).trim()) : ''].filter(Boolean);
  var titulo = saldado ? 'Paz y salvo' : 'Recibo de corte';
  var nombre1 = rbEsc(rbPrimerNombre(loan.nombre));
  var recibidoTxt = money(total);

  var html = [
    '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>' + titulo + '</title><style>'
  ].concat(rbCss(C, quedoHTML)).concat([
    '.r-t .muted{color:var(--r-muted)}',
    '.r-t .rc-sub{display:block;font-size:11.5px;color:var(--r-muted);font-weight:400}',
    '.r-obs{margin-top:8px;font-size:12px;color:var(--r-muted)}',
    RB_PAZ_CSS,
    '</style></head><body>' + RB_MARCO_ABRE,
    rbCabecera(titulo, codigo, nowStr()),
    '<div class="r-hero"><div class="r-hero-l"><small>Recibimos tu pago</small><div class="r-monto">' + recibidoTxt + '</div>',
    '<div class="r-quien"><b>' + rbEsc(loan.nombre) + '</b> <span>· ' + contacto.concat([rbLarga(fechaCorte)]).join(' · ') + '</span></div></div>',
    '<div class="r-sello">' + RB_ICONO_OK + '</div></div>',
    saldado ? rbPazYSalvo(loan, esUSD ? fmtUSD(loan.montoOrigen) : fmt(loan.montoOrigen), opModalidad(loan.modalidad)) : '',
    aplicacionHTML, quedoHTML, obsHTML,
    '<div class="r-pie"><div>' + (saldado
        ? '<b>¡Felicidades, ' + nombre1 + '!</b>Este documento certifica que recibimos ' + recibidoTxt + ' el ' + rbLarga(fechaCorte) + ' y que tu crédito quedó cancelado en su totalidad.'
        : '<b>Gracias por tu pago, ' + nombre1 + '.</b>Este recibo certifica que recibimos ' + recibidoTxt + ' el ' + rbLarga(fechaCorte) + ' y cómo quedó tu crédito.') +
      '</div><div class="r-pie-d">' + codigo + '<br>Generado por Cartera</div></div>',
    RB_MARCO_CIERRA + '</body></html>'
  ]).join('\n');

  // Punto 5 (post-4.0.0): `nombrePdf` arma el nombre (monto y fecha del corte; el Paz y salvo, el prestamo).
  var montoFname = montoArchivo(esUSD ? (mon.trm > 0 ? total / mon.trm : 0) : total, esUSD);
  rbEmitir(html, saldado ? nombrePdf('pazYSalvo', loan.nombre, [prestamoArchivo(loan), fechaCorte])
                         : nombrePdf('reciboCorte', loan.nombre, [montoFname, fechaCorte]));
}
