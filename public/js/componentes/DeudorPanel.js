// public/js/componentes/DeudorPanel.js — el panel del deudor (3.5.0).
//
// Reemplaza al modal "perfil del deudor" (DebtorModal) y vive AL LADO de la lista, en Cobros y en
// Cartera: un deudor, todos sus prestamos como pestanas, y el prestamo elegido con sus acciones,
// sus cifras, su cronograma y lo recaudado, en una sola superficie que no tapa la lista. Como no
// se cierra al abrir un modal de accion, ya no hace falta el ida y vuelta `fromDeudor`: tras
// cobrar o liquidar, el panel se redibuja solo con los datos frescos.
//
// Las cifras salen de `modeloDeudor` / `modeloPrestamo` (core/operacion.js), sin formulas propias.
//
// Rediseño v4 (Cobros y Cartera, fases 2 y 3 de la integracion): el diseño del panel lo pone el CSS
// bajo `.v4p` (public/css/panel.css), que lleva la raiz de las dos pestañas; la TRM de cada compra de
// dolares se lee "TRM $ 3.550" (antes "@ $ 3.550").

import { Ico } from './iconos.js';
import { FlujoCajaPanel } from './FlujoCajaPanel.js';
import { GananciaBimonetaria, notaCOPGanancia } from './GananciaBimonetaria.js';
import { CronogramaPdfModal } from '../modales/CronogramaPdfModal.js';
import { esCondonada, condonadoDe, preguntaInteresMes, esDiario, pendCuota, pendienteDeCuota, faltaUSD, imputarCobros, dolaresPorPago,
  estaCongelado, congeladoAbierto, congelamientosDe, cierreDeCuota, diasEntre } from '../core/dominio.js';
import { cgPuedeCongelar, cgPrimeraCongelada } from '../core/congelar.js';
import { copToUsd, fmt, fmtN, fmtUSD } from '../core/format.js';
import { esAbono } from '../core/ids.js';
import { modeloDeudor, opModalidad, opIniciales, opCorta, opCortaAnio, opRel, opPlazo, opFrecuencia, opPuedeCambiarDia } from '../core/operacion.js';
import { h, useState } from '../core/react.js';
import { properCase } from '../core/ui.js';
import { generateCronogramaPDF } from '../pdf/cronograma.js';
import { generateEstadoCuentaDiario } from '../pdf/estado-cuenta.js';
import { generateFacturaCobroDiario } from '../pdf/factura-cobro.js';
import { puedeReciboGeneral } from '../pdf/recibo-general.js';
import { usdLinea, usdPiezas } from './CifraUSD.js';

var DP_EST = {
  mora: ['En mora', 'red'], hoy: ['Cobra hoy', 'yellow'], semana: ['Cobra esta semana', 'yellow'], aldia: ['Al día', 'green'],
  abierto: ['Crédito abierto', 'blue'], finalizado: ['Finalizado', 'green'], cancelado: ['Cancelado', 'red'],
  condonado: ['Intereses condonados', 'yellow'], inactivo: ['Sin préstamos activos', 'text3']
};
function dpChip(estado, extra){
  var e = DP_EST[estado] || DP_EST.aldia;
  return h('span', { className: 'op-chip', style: { color: 'var(--' + e[1] + ')', background: e[1] === 'text3' ? 'var(--bg3)' : 'var(--' + e[1] + '-bg)' } }, e[0] + (extra || ''));
}
function dpUsd(m, cop){ return m.esUSD ? usdLinea(copToUsd(cop, m.trm)) : null; }
// Unificar (post-4.0.0): hacen falta al menos dos prestamos activos EN LA MISMA MONEDA.
export function dpPuedeUnificar(activos){
  var c = {};
  (activos || []).forEach(function(l){ if (l && l.estado === 'Activo') { var m = l.moneda || 'COP'; c[m] = (c[m] || 0) + 1; } });
  return Object.keys(c).some(function(m){ return c[m] >= 2; });
}
function dpMonto(m){ return m.esUSD ? 'USD ' + fmtN(m.loan.montoOrigen) : fmt(m.loan.montoOrigen); }
// "Total recibido" en dolares (post-4.1.4): los dolares REGISTRADOS, la misma cifra del pie del flujo de
// caja. Si hay pagos sin dolares registrados (de antes de que la app los pidiera), se dice cuantos quedan fuera.
function dpTotalUSD(m){
  if (!m.esUSD) return null;
  if (!(m.recTotalUSD > 0)) return h('div', { className: 'dp-sub' }, 'sin dólares registrados');
  return [h('span', { key: 'u' }, usdLinea(fmtUSD(m.recTotalUSD))),
    m.recSinUSD > 0 && h('div', { key: 's', className: 'dp-sub' }, 'no incluye ' + m.recSinUSD + ' pago' + (m.recSinUSD === 1 ? '' : 's') + ' sin dólares registrados')];
}

// ── La cuota con pago parcial: una franja bajo su fila (post-4.1.5, aprobada por el PO sobre un prototipo) ──
// Reglas del PO:
//   - "Abonó" = lo que REALMENTE entró: los dólares que entregó el cliente y los PESOS DE CAJA (el registro de
//     pagos), con la TRM a la que entraron. Nunca la deuda valorada a la TRM pactada.
//   - "Falta" = deuda: en dólares `faltaUSD` (la cifra del formulario de pago y la factura) y en pesos "a la TRM
//     pactada", con esa etiqueta: los pesos reales dependen de la TRM del día en que pague.
//   - Como los pesos ya no suman la cuota, la línea del EFECTO TRM nombra la diferencia. Es el `ajuste` de
//     `imputarCobros`: la misma cifra que el flujo de caja muestra para cada pago.
//   - Con varios pagos, un renglón por pago (dólares, pesos, TRM y efecto de cada uno) y el efecto NETO.
//   - En pesos no hay TRM: lo que entró es lo que se abonó, sin línea de efecto.
// La celda "Valor cuota" queda con la cuota y sus dólares juntos: antes "abonó · falta" iba en medio y los
// dólares de la cuota ENTERA se leían como lo que faltaba.
function dpParcial(m, x){
  var esUSD = m.esUSD && m.trm > 0;
  var imp = imputarCobros(x);
  var dp = esUSD ? dolaresPorPago(x) : [];
  var usd = Math.round((+x.montoUSDRecibido || 0) * 100) / 100;
  var caja = imp.totales.cobrado;
  var eventos = imp.eventos.map(function(e, k){
    var u = dp[k] || {};
    return { fecha: e.fecha, cop: e.cop, ajuste: Math.round(e.ajuste), usd: u.usd != null ? u.usd : null, trm: u.trm || null,
      nPagos: u.nPagos || 1, enOtroPago: !!u.enOtroPago };
  });
  return { esUSD: esUSD, caja: caja, usd: usd > 0 ? usd : null, trmIngreso: usd > 0 && caja > 0 ? caja / usd : null,
    eventos: eventos, varios: eventos.length > 1, efecto: esUSD ? Math.round(imp.totales.ajuste) : 0,
    faltaCOP: pendCuota(x), faltaUSD: esUSD ? faltaUSD(x, m.trm) : 0, pend: pendienteDeCuota(x),
    pct: x.cuotaTotal > 0 ? Math.min(100, Math.round((x.partialPaid || 0) / x.cuotaTotal * 100)) : 0 };
}
function dpTRM(n){ return new Intl.NumberFormat('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n || 0); }
function dpSigno(v){ return (v < 0 ? '−' : '+') + fmt(Math.abs(v)); }
function dpParcialFranja(d, x){
  var evs = d.eventos;
  var cuando = evs.length === 1 ? 'el ' + opCortaAnio(evs[0].fecha)
    : evs.length > 1 ? 'en ' + evs.length + ' pagos, el último el ' + opCortaAnio(evs[evs.length - 1].fecha) : '';
  var abono = d.esUSD
    ? [h('span', { key: 'u', className: 'dp-parc-v' }, d.usd != null ? usdPiezas(fmtUSD(d.usd)) : '—'),
       h('span', { key: 'c', className: 'dp-parc-c' }, d.caja > 0
         ? 'entraron ' + fmt(d.caja) + (d.trmIngreso ? ' · TRM ' + (d.varios ? 'promedio ' : '') + dpTRM(d.trmIngreso) : '')
         : 'pesos no registrados')]
    : h('span', { className: 'dp-parc-v' }, fmt(d.caja));
  var falta = d.esUSD
    ? [h('span', { key: 'u', className: 'dp-parc-v' }, usdPiezas(fmtUSD(d.faltaUSD))),
       h('span', { key: 'c', className: 'dp-parc-c' }, fmt(d.faltaCOP) + ' a la TRM pactada')]
    : h('span', { className: 'dp-parc-v' }, fmt(d.faltaCOP));
  var nota = d.pend.interes <= 0 ? 'Ya cubrió el interés de la cuota: lo que falta es capital.'
    : d.pend.capital <= 0 ? 'Lo que falta es interés.'
    : 'Falta ' + fmt(d.pend.interes) + ' de interés y ' + fmt(d.pend.capital) + ' de capital.';
  // El efecto se calla por debajo de $5: es el residuo de redondeo de las filas viejas (Bug #43), como en el flujo.
  var efecto = d.esUSD && Math.abs(d.efecto) > 5 && h('div', { className: 'dp-parc-efecto' },
    h('b', { className: d.efecto < 0 ? 'neg' : 'pos' }, 'Efecto TRM ' + (d.varios ? 'neto ' : '') + dpSigno(d.efecto)),
    ': el cliente pagó los dólares completos de ' + (d.varios ? 'estos abonos' : 'este abono') + '; la diferencia es cambiaria, no deuda.');
  var celdaEf = function(v){ return h('span', { className: 'r ' + (v < 0 ? 'neg' : v > 0 ? 'pos' : '') }, Math.abs(v) > 5 ? dpSigno(v) : '—'); };
  var detalle = d.varios && h('div', { className: 'dp-parc-pagos' + (d.esUSD ? ' usd' : '') },
    h('div', { className: 'dp-parc-pf cab' }, h('span', null, 'Pago'),
      d.esUSD && h('span', { className: 'r' }, 'Dólares'), h('span', { className: 'r' }, 'Entraron'),
      d.esUSD && h('span', { className: 'r' }, 'TRM del ingreso'), d.esUSD && h('span', { className: 'r' }, 'Efecto TRM')),
    evs.map(function(e, k){
      return h('div', { key: k, className: 'dp-parc-pf' }, h('span', null, opCortaAnio(e.fecha)),
        d.esUSD && h('span', { className: 'r' }, e.usd != null ? usdPiezas(fmtUSD(e.usd)) : (e.enOtroPago ? 'en el último' : '—')),
        h('span', { className: 'r' }, fmt(e.cop)),
        d.esUSD && h('span', { className: 'r' }, e.trm ? dpTRM(e.trm) + (e.nPagos > 1 ? ' prom.' : '') : '—'),
        d.esUSD && celdaEf(e.ajuste));
    }),
    h('div', { className: 'dp-parc-pf tot' }, h('span', null, 'Total'),
      d.esUSD && h('span', { className: 'r' }, d.usd != null ? usdPiezas(fmtUSD(d.usd)) : '—'),
      h('span', { className: 'r' }, fmt(d.caja)),
      d.esUSD && h('span', { className: 'r' }, d.trmIngreso ? dpTRM(d.trmIngreso) + ' prom.' : '—'),
      d.esUSD && celdaEf(d.efecto)));
  return h('div', { key: x.id + '-parc', className: 'dp-crono-parc' },
    h('span', null),
    h('div', { className: 'dp-parc-cuerpo' },
      h('div', { className: 'dp-parc-t' }, h('b', null, 'Pago parcial'), ' ', cuando),
      h('div', { className: 'dp-parc-cifras' },
        h('div', { className: 'dp-parc-b' }, h('div', { className: 'dp-parc-l' }, 'Abonó'), abono),
        h('div', { className: 'dp-parc-b falta' }, h('div', { className: 'dp-parc-l' }, 'Falta'), falta),
        h('div', { className: 'dp-parc-barra' },
          h('div', { className: 'op-bar' }, h('div', { style: { width: d.pct + '%', background: 'var(--blue)' } })),
          h('div', { className: 'dp-parc-pct' }, d.pct + '% de la cuota'))),
      detalle,
      efecto,
      h('div', { className: 'dp-parc-nota' }, nota)));
}

// ── Congelar préstamo (post-4.1.6, aprobado por el PO sobre una maqueta) ─────────────
// La marca, el aviso y la franja del cronograma. El préstamo sigue Activo: lo vencido se sigue
// debiendo; desde el congelamiento no corren intereses ni nacen cuotas, hasta descongelarlo.
export function dpChipCongelado(desde){
  return h('span', { className: 'op-chip dp-chip-hielo', style: { color: 'var(--blue)', background: 'var(--blue-bg)' } }, '❄ Congelado desde ' + opCorta(desde));
}
function dpAvisoCongelado(l, m){
  var c = congeladoAbierto(l);
  if (!c) return null;
  // Credito abierto (Fase 2): no hay cuotas; el interes diario deja de correr.
  if (esDiario(l)) return h('div', { className: 'dp-hielo-aviso' },
    h(Ico, { name: 'snow', size: 16, color: 'var(--blue)', sw: 2 }),
    h('div', null, h('b', null, 'Congelado desde el ' + opCortaAnio(c.desde) + '.'), ' No corre el interés diario. ',
      m.dv && m.dv.interesPendiente > 0 ? 'Lo devengado hasta ese día (' + fmt(m.dv.interesPendiente) + ' por cobrar) se sigue debiendo. '
        : 'Lo devengado hasta ese día ya está cobrado. ',
      'El capital no cambia. Puedes registrar un corte: cobrar lo devengado o abonar a capital.'));
  var venc = m.enMora.length;
  return h('div', { className: 'dp-hielo-aviso' },
    h(Ico, { name: 'snow', size: 16, color: 'var(--blue)', sw: 2 }),
    h('div', null, h('b', null, 'Congelado desde el ' + opCortaAnio(c.desde) + '.'), ' No corren intereses ni se generan cuotas. ',
      venc ? (venc === 1 ? 'La cuota vencida se sigue debiendo. ' : 'Las ' + venc + ' cuotas vencidas se siguen debiendo. ') : '',
      c.perdona ? 'Se perdonaron los ' + c.dias + ' días del período en curso. '
        : 'La cuota del ' + opCortaAnio(c.fecha) + ' se cerró con ' + c.dias + ' días de interés (' + fmt(c.interes) + ' en vez de ' + fmt(c.cuotaAntes) + '). ',
      'El capital no cambia. Puedes cobrar lo vencido, abonar a capital o liquidar.'));
}
function dpFranjaHielo(key, c, diario){
  var dias = c.hasta ? diasEntre(c.desde, c.hasta) : 0;
  return h('div', { key: key, className: 'dp-hielo' }, h(Ico, { name: 'snow', size: 14, color: 'var(--blue)', sw: 2 }),
    c.hasta
      ? h('span', null, h('b', null, 'Congelado del ' + opCortaAnio(c.desde) + ' al ' + opCortaAnio(c.hasta)), ' · ' + dias + ' día' + (dias === 1 ? '' : 's') + (diario ? ' sin interés' : ' sin intereses ni cuotas'))
      : h('span', null, h('b', null, 'Congelado desde el ' + opCortaAnio(c.desde)), diario ? ' · no corre el interés' : ' · no corren intereses ni se generan cuotas'));
}

// ── Cronograma: las 7 columnas universales, abonos intercalados ────────────────────
function DpCronograma(p){
  var m = p.m, l = m.loan;
  // Congelar (post-4.1.6): la franja de cada congelamiento ya cerrado va antes de la primera cuota que
  // se generó al descongelar; la del abierto, al final (despues no hay nada).
  var congs = congelamientosDe(l), abierto = congeladoAbierto(l), franjaAntes = {}, puestas = {};
  var diario = esDiario(l), porFecha = {};
  if (diario) {
    // Credito abierto (Fase 2): cada congelamiento va antes del primer corte de esa fecha o posterior.
    congs.forEach(function(c, k){
      var x = m.timeline.filter(function(t){ return String(t.fechaPago) >= String(c.desde); })[0];
      if (x) (porFecha[x.id] = porFecha[x.id] || []).push([k, c]);
      else if (c.hasta) (porFecha._fin = porFecha._fin || []).push([k, c]);
    });
  } else congs.forEach(function(c){ if (c.hasta) franjaAntes[cgPrimeraCongelada(c)] = c; });
  if (diario) {
    if (!m.timeline.length && !congs.length) return h('div', { className: 'op-vacio' }, 'Todavía no hay cortes registrados.');
    var franjas = function(arr){ return (arr || []).map(function(a){ return dpFranjaHielo('hielo-' + a[0], a[1], true); }); };
    return h('div', { className: 'dp-crono' },
      h('div', { className: 'dp-crono-h' },
        h('span', null, '#'), h('span', null, 'Vence'), h('span', { className: 'r' }, 'Interés'), h('span', { className: 'r' }, 'Abono a capital'),
        h('span', { className: 'r' }, 'Valor cuota'), h('span', { className: 'r' }, 'Saldo'), h('span', { className: 'c' }, 'Estado')),
      m.timeline.map(function(x){ return franjas(porFecha[x.id]).concat(dpFilaCrono(p, m, x, null)); }),
      franjas(porFecha._fin),
      abierto && !m.timeline.some(function(t){ return String(t.fechaPago) >= String(abierto.desde); }) && dpFranjaHielo('hielo-abierto', abierto, true));
  }
  if (!m.timeline.length && !abierto) return h('div', { className: 'op-vacio' }, esDiario(l) ? 'Todavía no hay cortes registrados.' : 'Sin cuotas.');
  return h('div', { className: 'dp-crono' },
    h('div', { className: 'dp-crono-h' },
      h('span', null, '#'), h('span', null, 'Vence'), h('span', { className: 'r' }, 'Interés'), h('span', { className: 'r' }, 'Abono a capital'),
      h('span', { className: 'r' }, 'Valor cuota'), h('span', { className: 'r' }, 'Saldo'), h('span', { className: 'c' }, 'Estado')),
    m.timeline.map(function(x){
      var cf = !esAbono(x) && franjaAntes[x.cuotaN] && !puestas[x.cuotaN] ? franjaAntes[x.cuotaN] : null;
      if (cf) puestas[x.cuotaN] = true;
      var filaX = dpFilaCrono(p, m, x, cf);
      return cf ? [dpFranjaHielo('hielo-' + x.cuotaN, cf)].concat(filaX) : filaX;
    }),
    abierto && dpFranjaHielo('hielo-abierto', abierto));
}
function dpFilaCrono(p, m, x, cf){
  var l = m.loan, hoy = p.hoy, foco = p.focoPay;
  var proxId = m.prox ? m.prox.id : null;
  if (esAbono(x)) return h('div', { key: x.id, className: 'dp-crono-f abono' },
    h('span', null, '—'),
    h('span', null, opCortaAnio(x.fechaPago), x.observaciones && h('div', { className: 'dp-sub' }, x.observaciones)),
    h('span', { className: 'r muted' }, x.interesPeriodo > 0 ? fmt(x.interesPeriodo) : '—'),
    h('span', { className: 'r mono' }, fmt(x.abonoCapital), dpUsd(m, x.abonoCapital)),
    h('span', { className: 'r mono' }, fmt(x.cuotaTotal), dpUsd(m, x.cuotaTotal)),
    h('span', { className: 'r mono' }, fmt(x.saldoFinal)),
    h('span', { className: 'c' }, h('span', { className: 'op-chip', style: { color: 'var(--blue)', background: 'var(--blue-bg)' } }, 'Abono')));
  var est = x.estadoPago, parcial = est !== 'Pagado' && (x.partialPaid || 0) > 0;
  // La cuota de cierre de un congelamiento (sus dias corridos, sin capital) y la primera que nacio al
  // descongelar (los dias reales desde la reactivacion, si la transitoria sigue siendo la de ese dia).
  var cie = cierreDeCuota(l, x.cuotaN);
  var rea = cf && +l.periodoIrregularN === x.cuotaN && l.periodoIrregularDesde === cf.hasta && est === 'Pendiente' ? cf : null;
  var cls = 'dp-crono-f' + (est === 'En Mora' ? ' mora' : '') + (x.id === proxId && !cie ? ' prox' : '') + (x.id === foco ? ' foco' : '') + (est === 'Pagado' ? ' pagada' : '') + (esCondonada(x) ? ' condonada' : '') +
    (cie && est === 'Pendiente' ? ' cierre' : '') + (rea ? ' reanuda' : '');
  var capRec = Math.max(0, x.cuotaTotal - x.interesPeriodo);
  var capUSD = m.esUSD && m.trm > 0 ? Math.max(0, (Math.round(x.cuotaTotal / m.trm * 100) - Math.round(x.interesPeriodo / m.trm * 100)) / 100) : 0;
  var chip = esCondonada(x) ? ['Condonada', 'purple'] : est === 'Pagado' ? ['Pagada', 'green'] : est === 'En Mora' ? ['Mora', 'red'] : parcial ? ['Parcial', 'blue'] : cie ? ['Cierre', 'blue'] : x.id === proxId ? ['Próxima', 'yellow'] : ['Pendiente', 'text3'];
  var franja = parcial ? dpParcialFranja(dpParcial(m, x), x) : null;
  var fila = h('div', { key: x.id, className: cls + (franja ? ' con-parc' : '') },
    h('span', { className: 'muted' }, x.cuotaN),
    h('span', null, opCortaAnio(x.fechaPago),
      est === 'En Mora' && h('div', { className: 'dp-sub', style: { color: 'var(--red)' } }, 'vencida ' + opRel(hoy, x.fechaPago)),
      x.id === proxId && h('div', { className: 'dp-sub', style: { color: 'var(--yellow)' } }, opRel(hoy, x.fechaPago)),
      est === 'Pagado' && x.fechaRecaudo && x.fechaRecaudo !== x.fechaPago && h('div', { className: 'dp-sub' }, 'cobrada ' + opCorta(x.fechaRecaudo)),
      cie && h('div', { className: 'dp-sub dp-sub-hielo' }, 'cierre: ' + cie.dias + ' día' + (cie.dias === 1 ? '' : 's') + ' de interés (del ' + opCorta(cie.inicio) + ' al ' + opCorta(cie.desde) + '), sin capital'),
      rea && h('div', { className: 'dp-sub dp-sub-reanuda' }, 'primera tras descongelar: ' + diasEntre(rea.hasta, x.fechaPago) + ' días de interés desde el ' + opCorta(rea.hasta))),
    h('span', { className: 'r mono' }, fmt(x.interesPeriodo), m.esUSD && x.interesPeriodo > 0 ? dpUsd(m, x.interesPeriodo) : null,
      condonadoDe(x) > 0 && h('div', { className: 'dp-sub dp-condonado' }, x.interesPeriodo > 0
        ? 'se condonó ' + fmt(condonadoDe(x)) + ' de ' + fmt(x.interesPeriodo + condonadoDe(x)) : 'condonado ' + fmt(condonadoDe(x)))),
    h('span', { className: 'r mono' }, fmt(capRec), m.esUSD && capRec > 0 ? usdLinea(fmtUSD(capUSD)) : null),
    h('span', { className: 'r mono strong' }, fmt(x.cuotaTotal), dpUsd(m, x.cuotaTotal),
      cie && cie.cuotaAntes > 0 && h('div', { className: 'dp-sub' }, 'antes ' + fmt(cie.cuotaAntes))),
    h('span', { className: 'r mono' }, fmt(x.saldoFinal), dpUsd(m, x.saldoFinal)),
    h('span', { className: 'c' },
      est !== 'Pagado' && p.onPay
        ? h('button', { className: 'op-chip btn', title: 'Registrar el pago de esta cuota', style: { color: 'var(--' + chip[1] + ')', background: chip[1] === 'text3' ? 'var(--bg3)' : 'var(--' + chip[1] + '-bg)' }, onClick: function(){ p.onPay(x); } }, chip[0])
        : h('span', { className: 'op-chip', style: { color: 'var(--' + chip[1] + ')', background: chip[1] === 'text3' ? 'var(--bg3)' : 'var(--' + chip[1] + '-bg)' } }, chip[0])));
  return franja ? [fila, franja] : fila;
}

// ── Tarjetas laterales ────────────────────────────────────────────────────────────
function dpFila(label, valor, sub, color, nota){
  return h('div', { className: 'dp-fila' },
    h('div', null, h('div', { className: 'dp-fila-l' }, label), nota && h('div', { className: 'dp-sub' }, nota)),
    h('div', { className: 'r' }, h('div', { className: 'mono', style: { color: color || 'var(--text)', fontWeight: 600 } }, valor), sub));
}
function DpRecaudado(p){
  var m = p.m, l = m.loan;
  if (m.recTotal <= 0) return null;
  return h('div', { className: 'dp-card' },
    h('div', { className: 'dp-card-t' }, 'Recaudado a la fecha'),
    h('div', { className: 'dp-hero-mini' },
      h('span', null, 'Total recibido'),
      h('div', { className: 'r' }, h('div', { className: 'mono' }, fmt(m.recTotal)), dpTotalUSD(m))),
    dpFila(l.estado === 'Cancelado' ? 'Capital recuperado' : 'Capital recuperado', fmt(m.recCap), dpUsd(m, m.recCap)),
    dpFila('Intereses cobrados', (m.recInt > 0 ? '+' : '') + fmt(m.recInt), m.esUSD && m.recInt > 0 ? usdLinea(fmtUSD(m.gp.usd)) : null, m.recInt > 0 ? 'var(--green)' : 'var(--text3)'),
    m.esUSD && dpFila('Efecto TRM', (m.recTRM > 0 ? '+' : m.recTRM < 0 ? '-' : '') + fmt(Math.abs(m.recTRM)), null,
      m.recTRM > 0 ? 'var(--green)' : m.recTRM < 0 ? 'var(--red)' : 'var(--text3)',
      m.recTRM === 0 ? 'sin datos de TRM al cobro' : m.recTRM > 0 ? 'la TRM subió al cobrar' : 'la TRM bajó al cobrar'),
    m.capAbonos > 0 && dpFila('Abonos a capital', fmt(m.capAbonos), dpUsd(m, m.capAbonos)),
    m.esUSD
      ? h('div', { className: 'dp-gb' }, h(GananciaBimonetaria, { compacto: true, titulo: m.esPrest ? 'Resultado total' : 'Ganancia total',
          colorTitulo: m.recGan < 0 ? 'var(--red)' : 'var(--text2)', usd: m.gp.usd, cop: m.recGan,
          notaUSD: m.esPrest ? 'Sin interés pactado' : 'Intereses pagados en dólares', notaCOP: notaCOPGanancia(m.gp, m.esPrest, m.recTRM) }))
      : !m.esPrest && dpFila('Ganancia', (m.gp.cop > 0 ? '+' : '') + fmt(m.gp.cop), null, m.gp.cop > 0 ? 'var(--green)' : 'var(--text3)'));
}
function DpProyeccion(p){
  var m = p.m, l = m.loan;
  if (l.modalidad === 'Intereses' && m.activo){
    var renta = Math.round(m.saldoMotor * (+l.tasaMensual || 0) / 100);
    var pausa = estaCongelado(l);
    return h('div', { className: 'dp-card' }, h('div', { className: 'dp-card-t' }, 'Rendimiento'),
      pausa
        ? dpFila('Renta mensual', 'En pausa', null, 'var(--blue)', 'congelado desde el ' + opCorta(l.congeladoDesde) + ': no corre interés')
        : dpFila('Renta mensual', '+' + fmt(renta), dpUsd(m, renta), 'var(--green)', 'saldo ' + fmt(m.saldoMotor) + ' × ' + l.tasaMensual + '%'),
      dpFila('Intereses cobrados', '+' + fmt(m.recInt), null, 'var(--green)'));
  }
  if (m.gananciaEsperada == null || m.gananciaEsperada <= 0) return null;
  var pct = Math.min(100, Math.round(m.recInt / m.gananciaEsperada * 100));
  return h('div', { className: 'dp-card' }, h('div', { className: 'dp-card-t' }, 'Intereses del crédito'),
    h('div', { className: 'dp-bar-t' }, h('span', { style: { color: 'var(--green)' } }, pct + '% cobrado'), h('span', { className: 'mono' }, fmt(m.recInt) + ' de ' + fmt(m.gananciaEsperada))),
    h('div', { className: 'op-bar' }, h('div', { style: { width: pct + '%', background: 'var(--green)' } })),
    m.gananciaEsperada > m.recInt && dpFila('Por cobrar', fmt(m.gananciaEsperada - m.recInt), dpUsd(m, m.gananciaEsperada - m.recInt), 'var(--yellow)'));
}
function DpExtras(p){
  var m = p.m, l = m.loan, out = [];
  if (m.dv) out.push(h('div', { key: 'dv', className: 'dp-card' }, h('div', { className: 'dp-card-t' }, 'Interés por días'),
    dpFila('Devengado por cobrar', fmt(m.dv.interesPendiente), dpUsd(m, m.dv.interesPendiente), 'var(--blue)',
      m.dv.diasActivosDesdeUltimoCorte + ' día' + (m.dv.diasActivosDesdeUltimoCorte === 1 ? '' : 's') + ' × ' + fmt(Math.round(m.dv.capitalVivo * (+l.tasaMensual || 0) / 100 / 30)) + '/día' +
        (m.dv.diasCongeladosDesdeUltimoCorte > 0 ? ' · ' + m.dv.diasCongeladosDesdeUltimoCorte + ' congelados sin interés' : '')),
    estaCongelado(l) && dpFila('Ritmo', 'En pausa', null, 'var(--blue)', 'congelado desde el ' + opCorta(l.congeladoDesde) + ': no corre interés'),
    dpFila('Último corte', m.dv.fechaUltimoCorte ? opCortaAnio(m.dv.fechaUltimoCorte) : 'sin cortes aún')));
  if (m.lotes){
    var u = m.lotes.reduce(function(s, c){ return s + (+c.monto || 0); }, 0), c = m.lotes.reduce(function(s, x){ return s + (+x.monto || 0) * (+x.tasa || 0); }, 0);
    out.push(h('div', { key: 'lotes', className: 'dp-card' }, h('div', { className: 'dp-card-t' }, 'Compras de dólares · TRM promedio ' + fmt(Math.round(c / (u || 1)))),
      m.lotes.map(function(x, i){ return dpFila('Compra ' + (i + 1) + ' · USD ' + fmtN(+x.monto), 'TRM ' + fmt(+x.tasa)); }),
      dpFila('Total invertido', fmt(c))));
  }
  if (l.estado === 'Cancelado' && !m.condonado){
    var cp = Math.round(l.capitalPerdido || 0), ip = Math.round(l.interesesPerdidos || 0);
    out.push(h('div', { key: 'perd', className: 'dp-card', style: { borderColor: 'var(--red-bd)' } }, h('div', { className: 'dp-card-t', style: { color: 'var(--red)' } }, 'Cierre forzoso'),
      dpFila('Capital que quedó debiendo', fmt(cp), dpUsd(m, cp), 'var(--red)'),
      dpFila('Intereses que quedó debiendo', fmt(ip), dpUsd(m, ip), 'var(--red)'),
      dpFila('Total perdido', '-' + fmt(cp + ip), null, 'var(--red)')));
  }
  return out;
}

// ── El panel ──────────────────────────────────────────────────────────────────────
export function DeudorPanel(props){
  var hoy = props.hoy, loans = props.loans, pays = props.pays;
  var M = modeloDeudor(props.deudor, loans, pays, hoy);
  var todos = M.activos.concat(M.cerrados);
  var inicial = props.focoLoan && todos.some(function(m){ return m.loan.id === props.focoLoan; }) ? props.focoLoan : (todos[0] ? todos[0].loan.id : null);
  var _s = useState(inicial); var sel = _s[0], setSel = _s[1];
  var _h = useState(!M.activos.length || M.cerrados.some(function(m){ return m.loan.id === inicial; })); var verHist = _h[0], setVerHist = _h[1];
  var _m = useState(false); var menu = _m[0], setMenu = _m[1];
  var _c = useState(null); var cronoPdf = _c[0], setCronoPdf = _c[1];
  var m = todos.filter(function(x){ return x.loan.id === sel; })[0] || todos[0] || null;
  var l = m ? m.loan : null;
  var d = M.d;
  var tel = d.telefono && d.telefono !== '0' ? d.telefono : null;
  var cc = d.cedula && d.cedula !== '0' ? d.cedula : null;

  function accion(fn, arg){ setMenu(false); if (fn) fn(arg); }
  function pdf(){
    if (esDiario(l)) generateEstadoCuentaDiario(l, m.lp, {});
    else if (preguntaInteresMes(l, m.lp)) setCronoPdf(l.id);
    else generateCronogramaPDF(l, m.lp, document.documentElement.getAttribute('data-theme') === 'dark');
  }
  function tab(x){
    var on = x.loan.id === sel;
    return h('button', { key: x.loan.id, className: 'dp-tab' + (on ? ' on' : '') + ' e-' + x.estado, onClick: function(){ setSel(x.loan.id); setMenu(false); if (props.onLoan) props.onLoan(x.loan.id); } },
      h('div', { className: 'dp-tab-1' }, h('i', { className: 'dp-dot' }), h('span', { className: 'mono' }, dpMonto(x)), x.esUSD && h('span', { className: 'dp-usdtag' }, 'USD')),
      h('div', { className: 'dp-tab-2' }, (x.loan.unificaDe ? 'Unificación · ' : '') + opModalidad(x.loan.modalidad, true) + ' · ' + opCorta(x.loan.fechaInicio) + (estaCongelado(x.loan) ? ' · ❄ congelado' : '')),
      x.activo
        ? h('div', { className: 'dp-tab-3 mono' }, 'debe ' + fmt(x.saldo))
        : h('div', { className: 'dp-tab-3' }, x.loan.unificadoEn ? 'unificado' : (x.estado === 'cancelado' ? 'cancelado ' : 'pagado ') + (x.fechaFin ? opCorta(x.fechaFin) : '')));
  }

  var acciones = null, figuras = null;
  if (m && m.activo){
    var esC = l.modalidad === 'Capital + Intereses';
    var cong = estaCongelado(l);
    var puedeFecha = opPuedeCambiarDia(l) && !cong;
    var puedeCongelar = !!props.onCongelar && cgPuedeCongelar(l, m.lp, hoy);
    var intMora = m.enMora.reduce(function(s, p){ return s + p.interesPeriodo; }, 0);
    var puedeCondonar = l.modalidad !== 'Prestamo' && l.modalidad !== 'Pago Unico' && (esDiario(l) ? (m.dv && m.dv.interesPendiente > 0) : intMora > 0);
    acciones = h('div', { className: 'dp-acc' },
      cong && props.onDescongelar && h('button', { className: 'op-btn hielo', onClick: function(){ accion(props.onDescongelar, l); } },
        h(Ico, { name: 'snow', size: 15, color: 'var(--blue)', sw: 2.2 }), 'Descongelar'),
      h('button', { className: 'op-btn' + (cong ? '' : ' pri'), onClick: function(){ accion(esDiario(l) ? props.onCorte : props.onCobro, l); } },
        h(Ico, { name: esDiario(l) ? 'receipt' : 'dollar', size: 15, color: cong ? 'var(--text2)' : '#fff', sw: 2.3 }), esDiario(l) ? 'Registrar corte' : 'Registrar cobro'),
      h('button', { className: 'op-btn', onClick: function(){ accion(props.onLiquidar, l); } }, h(Ico, { name: 'check', size: 15, color: 'var(--green)', sw: 2.4 }), 'Liquidar'),
      h('button', { className: 'op-btn', onClick: pdf }, h(Ico, { name: 'download', size: 15, color: 'var(--text2)', sw: 2.2 }), esDiario(l) ? 'Estado de cuenta' : 'Cronograma PDF'),
      esDiario(l) && h('button', { className: 'op-btn', onClick: function(){ generateFacturaCobroDiario(l, m.lp, props.datosPago, {}); } }, h(Ico, { name: 'receipt', size: 15, color: 'var(--text2)', sw: 2.2 }), 'Cobrar interés (PDF)'),
      h('div', { className: 'dp-mas' },
        h('button', { className: 'op-btn' + (menu ? ' on' : ''), onClick: function(){ setMenu(!menu); } }, 'Más', h(Ico, { name: 'chevdown', size: 14, color: 'var(--text2)', sw: 2.3 })),
        menu && h('div', { className: 'dp-menu' },
          h('div', { className: 'dp-menu-t' }, 'Ajustar el crédito'),
          esC && !cong && h('button', { onClick: function(){ accion(props.onReestructurar, l); } }, h(Ico, { name: 'calc', size: 14, color: 'var(--text2)' }), 'Reestructurar cuotas'),
          puedeFecha && h('button', { onClick: function(){ accion(props.onCambiarDia, l); } }, h(Ico, { name: 'calendar', size: 14, color: 'var(--text2)' }), 'Cambiar día de pago'),
          puedeCongelar && h('button', { onClick: function(){ accion(props.onCongelar, l); } }, h(Ico, { name: 'snow', size: 14, color: 'var(--blue)' }), 'Congelar préstamo'),
          cong && h('div', { className: 'dp-menu-nota' }, (esC ? 'Reestructurar y cambiar el día de pago' : 'Cambiar el día de pago') + ': descongélalo primero.'),
          puedeCondonar && h('button', { onClick: function(){ accion(props.onCondonar, l); } }, h(Ico, { name: 'shield', size: 14, color: 'var(--text2)' }), 'Condonar intereses'),
          h('button', { onClick: function(){ accion(props.onEdit, l); } }, h(Ico, { name: 'edit', size: 14, color: 'var(--text2)' }), 'Editar datos'),
          h('div', { className: 'dp-menu-t' }, 'Cerrar'),
          h('button', { onClick: function(){ accion(props.onForceClose, l); } }, h(Ico, { name: 'x', size: 14, color: 'var(--yellow)' }), 'Cerrar préstamo (forzar)'),
          h('button', { className: 'peligro', onClick: function(){ accion(props.onDelete, l.id); } }, h(Ico, { name: 'trash', size: 14, color: 'var(--red)' }), 'Eliminar préstamo'))));
    var L = m.liq || { total: 0, intMora: 0, moraConsolidada: 0, partialPend: 0 };
    figuras = h('div', { className: 'dp-figs' },
      h('div', { className: 'dp-fig' }, h('div', { className: 'dp-fig-l' }, 'Saldo pendiente'), h('div', { className: 'dp-fig-v mono' }, fmt(m.saldo)), dpUsd(m, m.saldo),
        h('div', { className: 'dp-fig-s' }, m.pct + '% del capital recuperado')),
      m.dv
        ? h('div', { className: 'dp-fig' }, h('div', { className: 'dp-fig-l' }, 'Interés devengado'), h('div', { className: 'dp-fig-v mono', style: { color: 'var(--blue)' } }, fmt(m.dv.interesPendiente)), dpUsd(m, m.dv.interesPendiente),
            h('div', { className: 'dp-fig-s' }, cong
              ? 'congelado desde el ' + opCorta(l.congeladoDesde) + ': no corre'
              : m.dv.diasActivosDesdeUltimoCorte + ' días desde el último corte' + (m.dv.diasCongeladosDesdeUltimoCorte > 0 ? ' (sin ' + m.dv.diasCongeladosDesdeUltimoCorte + ' congelados)' : '')))
        : h('div', { className: 'dp-fig' }, h('div', { className: 'dp-fig-l' }, cong ? 'Lo que queda por vencer' : 'Próxima cuota'),
            m.prox ? [h('div', { key: 'v', className: 'dp-fig-v mono', style: { color: m.dProx === 0 ? 'var(--yellow)' : 'var(--text)' } }, fmt(pendCuota(m.prox))), h('span', { key: 'u' }, dpUsd(m, pendCuota(m.prox))),
              h('div', { key: 's', className: 'dp-fig-s' }, 'cuota ' + m.prox.cuotaN + ' · ' + opCorta(m.prox.fechaPago) + ' · ' + opRel(hoy, m.prox.fechaPago) +
                (cong && cierreDeCuota(l, m.prox.cuotaN) ? ' · la de cierre; después, nada' : ''))]
              : [h('div', { key: 'v', className: 'dp-fig-v', style: { color: 'var(--text3)' } }, '—'),
                 cong && h('div', { key: 's', className: 'dp-fig-s' }, 'congelado: no se generan cuotas')]),
      h('div', { className: 'dp-fig' + (m.enMora.length ? ' mal' : '') }, h('div', { className: 'dp-fig-l' }, 'En mora'),
        m.enMora.length
          ? [h('div', { key: 'v', className: 'dp-fig-v mono', style: { color: 'var(--red)' } }, fmt(m.moraMonto)), h('span', { key: 'u' }, dpUsd(m, m.moraMonto)),
             h('div', { key: 's', className: 'dp-fig-s' }, m.enMora.length + ' cuota' + (m.enMora.length > 1 ? 's' : '') + ' · la más vieja hace ' + m.moraDias + ' días')]
          : [h('div', { key: 'v', className: 'dp-fig-v', style: { color: 'var(--green)' } }, 'Al día'), h('div', { key: 's', className: 'dp-fig-s' }, 'ninguna cuota vencida')]),
      h('div', { className: 'dp-fig' }, h('div', { className: 'dp-fig-l' }, 'Liquidar hoy'), h('div', { className: 'dp-fig-v mono', style: { color: 'var(--yellow)' } }, fmt(L.total)), dpUsd(m, L.total),
        h('div', { className: 'dp-fig-s' }, 'capital' + (L.intMora > 0 ? ' + intereses en mora' : '') + (L.interesHoy > 0 ? (L.cuotasHoy[0].ganancia ? ' + ganancia pactada' : ' + interés de la cuota ' + L.cuotasHoy[0].cuotaN) + ', que vence hoy' : '') + (L.moraConsolidada > 0 ? ' + mora consolidada' : '') + (L.cargaPendiente > 0 ? ' + intereses de la unificación' : '') + (m.dv ? ' + interés devengado' : '') + (L.partialPend > 0 ? ' − abonos parciales' : ''))));
  } else if (m){
    var meses = m.fechaFin ? Math.max(0, Math.round((new Date(m.fechaFin + 'T12:00:00') - new Date(l.fechaInicio + 'T12:00:00')) / (30.44 * 864e5))) : null;
    acciones = h('div', { className: 'dp-acc' },
      !esDiario(l) && h('button', { className: 'op-btn', onClick: function(){ generateCronogramaPDF(l, m.lp, document.documentElement.getAttribute('data-theme') === 'dark'); } }, h(Ico, { name: 'download', size: 15, color: 'var(--text2)', sw: 2.2 }), 'Cronograma PDF'),
      h('button', { className: 'op-btn', onClick: function(){ accion(props.onEdit, l); } }, h(Ico, { name: 'edit', size: 15, color: 'var(--text2)', sw: 2.2 }), 'Editar'),
      h('button', { className: 'op-btn peligro', onClick: function(){ accion(props.onDelete, l.id); } }, h(Ico, { name: 'trash', size: 15, color: 'var(--red)', sw: 2.2 }), 'Eliminar'));
    var cancel = l.estado === 'Cancelado', perd = Math.round((l.capitalPerdido || 0) + (l.interesesPerdidos || 0));
    var unifEn = l.unificadoEn ? loans.filter(function(x){ return x.id === l.unificadoEn; })[0] || null : null;
    figuras = h('div', { className: 'dp-figs' },
      h('div', { className: 'dp-fig' }, h('div', { className: 'dp-fig-l' }, 'Capital prestado'), h('div', { className: 'dp-fig-v mono' }, dpMonto(m)), m.esUSD && h('div', { className: 'dp-fig-s' }, fmt(m.orig) + ' · TRM ' + fmtN(m.trm))),
      h('div', { className: 'dp-fig' }, h('div', { className: 'dp-fig-l' }, 'Total recibido'), h('div', { className: 'dp-fig-v mono' }, fmt(m.recTotal)), dpTotalUSD(m)),
      m.condonado
        ? h('div', { className: 'dp-fig' }, h('div', { className: 'dp-fig-l' }, 'Intereses condonados'), h('div', { className: 'dp-fig-v mono', style: { color: 'var(--yellow)' } }, fmt(Math.round(l.interesesPerdidos || 0))),
            h('div', { className: 'dp-fig-s' }, 'capital recuperado al 100%'))
      : cancel
        ? h('div', { className: 'dp-fig mal' }, h('div', { className: 'dp-fig-l' }, 'Pérdida'), h('div', { className: 'dp-fig-v mono', style: { color: 'var(--red)' } }, '-' + fmt(perd)))
        : h('div', { className: 'dp-fig' }, h('div', { className: 'dp-fig-l' }, m.esPrest && m.esUSD ? 'Efecto TRM' : 'Ganancia'),
            h('div', { className: 'dp-fig-v mono', style: { color: m.recGan < 0 ? 'var(--red)' : 'var(--green)' } }, (m.recGan > 0 ? '+' : '') + fmt(m.recGan)),
            m.esUSD && !m.esPrest && usdLinea('+' + fmtUSD(m.gp.usd))),
      // Unificacion (post-4.0.0): no se pago ni se perdio; su deuda paso al prestamo nuevo.
      l.unificadoEn
        ? h('div', { className: 'dp-fig' }, h('div', { className: 'dp-fig-l' }, 'Pasó al préstamo nuevo'),
            h('div', { className: 'dp-fig-v mono' }, fmt(Math.round((l.capitalTrasladado || 0) + (l.interesTrasladado || 0)))),
            h('div', { className: 'dp-fig-s' }, 'capital ' + fmt(Math.round(l.capitalTrasladado || 0)) + ((l.interesTrasladado || 0) > 0 ? ' + intereses ' + fmt(Math.round(l.interesTrasladado)) : '') +
              (unifEn ? ' · unificado el ' + opCortaAnio(unifEn.fechaInicio) : '')))
        : h('div', { className: 'dp-fig' }, h('div', { className: 'dp-fig-l' }, cancel ? 'Cerrado el' : 'Pagado el'), h('div', { className: 'dp-fig-v' }, m.fechaFin ? opCortaAnio(m.fechaFin) : '—'),
            meses != null && h('div', { className: 'dp-fig-s' }, 'duró ' + (meses < 1 ? 'menos de un mes' : meses + (meses === 1 ? ' mes' : ' meses')))));
  }

  var deudaUSD = M.saldoUSD > 0 ? usdLinea('incluye ' + fmtUSD(M.saldoUSD)) : null;
  return h('aside', { className: 'dp' + (props.superpuesto ? ' superpuesto' : '') },
    h('div', { className: 'dp-head' },
      props.superpuesto && h('button', { className: 'dp-x', onClick: props.onClose, title: 'Volver' }, h(Ico, { name: 'chevleft', size: 18, color: 'var(--text2)', sw: 2.4 })),
      h('div', { className: 'op-avatar grande e-' + M.estado }, opIniciales(d.nombre)),
      h('div', { style: { minWidth: 0, flex: 1 } },
        h('div', { className: 'dp-nombre' }, properCase(d.nombre), ' ', dpChip(M.estado, M.estado === 'mora' ? ' · ' + M.moraDias + ' días' : '')),
        h('div', { className: 'dp-meta' },
          tel && h('button', { className: 'dp-tel', title: 'Copiar teléfono', onClick: function(){ try { navigator.clipboard.writeText(tel); } catch (_){} if (props.showToast) props.showToast('Teléfono copiado'); } },
            h(Ico, { name: 'phone', size: 12, color: 'var(--blue)', sw: 2.2 }), tel),
          cc && h('span', null, 'CC ' + cc),
          h('span', null, M.mods.length + ' préstamo' + (M.mods.length === 1 ? '' : 's') + ' · ' + M.activos.length + ' activo' + (M.activos.length === 1 ? '' : 's')),
          M.ultimo && h('span', null, 'último pago ' + opCorta(M.ultimo.fecha) + ' · ' + fmt(M.ultimo.cop)))),
      h('div', { className: 'dp-head-acc' },
        // Del deudor, no de un prestamo: por eso va en la cabecera y no entre las acciones del credito.
        // Lo abre App (`onReciboGeneral`): antes pregunta por el interes por adelantado.
        props.onReciboGeneral && puedeReciboGeneral(M.activos.map(function(x){ return x.loan; })) && h('button', { className: 'op-btn sm',
          title: 'Recibo de cobro general (PDF): lo vencido, lo que debe hoy y lo que le queda, y el estado de cada crédito',
          onClick: function(){ props.onReciboGeneral(d.nombre, M.activos.map(function(x){ return x.loan; })); } },
          h(Ico, { name: 'clipboard', size: 14, color: 'var(--text2)', sw: 2.3 }), 'Recibo general'),
        // Unificar (post-4.0.0): del deudor, como el recibo general. Hace falta mas de un prestamo activo
        // en la misma moneda (una unificacion es en una sola moneda).
        props.onUnificar && dpPuedeUnificar(M.activos.map(function(x){ return x.loan; })) && h('button', { className: 'op-btn sm',
          title: 'Unificar sus préstamos activos en uno nuevo (con propuesta y constancia para el cliente)',
          onClick: function(){ props.onUnificar(d, M.activos.map(function(x){ return x.loan; })); } },
          h(Ico, { name: 'refresh', size: 14, color: 'var(--text2)', sw: 2.3 }), 'Unificar'),
        h('button', { className: 'op-btn sm', onClick: function(){ props.onNewLoan(d); }, title: 'Nuevo préstamo a ' + properCase(d.nombre) }, h(Ico, { name: 'plus', size: 14, color: 'var(--text2)', sw: 2.4 }), 'Préstamo'),
        !props.superpuesto && props.onClose && h('button', { className: 'dp-x', onClick: props.onClose, title: 'Cerrar panel' }, h(Ico, { name: 'x', size: 15, color: 'var(--text2)', sw: 2.4 })))),
    h('div', { className: 'dp-kpis' },
      h('div', { className: 'dp-kpi' }, h('div', { className: 'dp-fig-l' }, 'Te debe'), h('div', { className: 'dp-kpi-v mono' }, fmt(M.saldo)), deudaUSD),
      h('div', { className: 'dp-kpi' + (M.mora ? ' mal' : '') }, h('div', { className: 'dp-fig-l' }, 'Vencido'), h('div', { className: 'dp-kpi-v mono', style: { color: M.mora ? 'var(--red)' : 'var(--text3)' } }, M.mora ? fmt(M.mora) : '$ 0'),
        M.moraN > 0 && h('div', { className: 'dp-fig-s' }, M.moraN + ' cuota' + (M.moraN > 1 ? 's' : ''))),
      h('div', { className: 'dp-kpi' }, h('div', { className: 'dp-fig-l' }, 'Te ha pagado'), h('div', { className: 'dp-kpi-v mono' }, fmt(M.cobrado)), h('div', { className: 'dp-fig-s' }, 'en toda la relación')),
      h('div', { className: 'dp-kpi' }, h('div', { className: 'dp-fig-l' }, 'Ganancia'), h('div', { className: 'dp-kpi-v mono', style: { color: 'var(--green)' } }, (M.ganancia > 0 ? '+' : '') + fmt(M.ganancia)),
        M.gananciaUSD > 0 && usdLinea('+' + fmtUSD(M.gananciaUSD) + ' en dólares'))),
    todos.length > 0 && h('div', { className: 'dp-tabs' },
      M.activos.map(tab),
      M.cerrados.length > 0 && h('button', { className: 'dp-tab hist' + (verHist ? ' abierto' : ''), onClick: function(){ setVerHist(!verHist); } },
        h('div', { className: 'dp-tab-1' }, h(Ico, { name: verHist ? 'chevleft' : 'clock', size: 13, color: 'var(--text3)', sw: 2.3 }), verHist ? 'Ocultar' : 'Historial'),
        h('div', { className: 'dp-tab-2' }, M.cerrados.length + ' cerrado' + (M.cerrados.length > 1 ? 's' : ''))),
      verHist && M.cerrados.map(tab)),
    !m && h('div', { className: 'op-vacio' }, 'Este deudor no tiene préstamos.'),
    m && h('section', { className: 'dp-loan' },
      h('div', { className: 'dp-loan-h' },
        h('div', { style: { minWidth: 0 } },
          h('div', { className: 'dp-loan-t' }, dpMonto(m), m.esUSD && h('span', { className: 'dp-loan-cop mono' }, ' · ' + fmt(m.orig)), ' ', dpChip(m.estado),
            estaCongelado(l) && [' ', h('span', { key: 'cg' }, dpChipCongelado(l.congeladoDesde))]),
          h('div', { className: 'dp-loan-s' }, [opModalidad(l.modalidad), opFrecuencia(l), (+l.tasaMensual > 0 ? String(l.tasaMensual).replace('.', ',') + '% mensual' : 'sin interés'), opPlazo(l), 'desde ' + opCortaAnio(l.fechaInicio)].join(' · '),
            m.esUSD && ' · TRM ' + fmtN(m.trm))),
        m.activo && !esDiario(l) && l.modalidad !== 'Intereses' && h('div', { className: 'dp-prog', title: m.pagadas + ' de ' + m.total + ' cuotas pagadas' },
          h('div', { className: 'dp-prog-t' }, m.pagadas + '/' + m.total + ' cuotas' + (estaCongelado(l) ? ' · en pausa' : '')),
          h('div', { className: 'op-bar' }, h('div', { style: { width: (m.total ? m.pagadas / m.total * 100 : 0) + '%', background: m.enMora.length ? 'var(--red)' : 'var(--green)' } })))),
      m.activo && dpAvisoCongelado(l, m),
      acciones,
      figuras,
      h('div', { className: 'dp-cuerpo' },
        h('div', { className: 'dp-cuerpo-main' },
          h('div', { className: 'dp-sec-t' }, esDiario(l) ? 'Cortes registrados' : 'Cronograma', l.modalidad === 'Intereses' && h('span', { className: 'dp-sec-n' },
            estaCongelado(l) ? 'pagadas, vencidas y la de cierre · congelado: no se generan cuotas' : 'pagadas, vencidas y la próxima · las siguientes se generan solas')),
          h(DpCronograma, { m: m, hoy: hoy, focoPay: props.focoPay, onPay: m.activo ? props.onPay : null })),
        h('div', { className: 'dp-cuerpo-lado' },
          h(DpRecaudado, { m: m }), h(DpProyeccion, { m: m }), DpExtras({ m: m })),
        // Post-4.1.4: el flujo de caja es el TERCER hijo de la rejilla. Con el panel en dos columnas
        // baja a una franja de borde a borde (la columna de la derecha ya termino); en una sola
        // columna el CSS lo deja justo bajo el cronograma, como antes (`.dp-cuerpo-ancho`).
        h(FlujoCajaPanel, { loan: l, pays: pays }))),
    cronoPdf && h(CronogramaPdfModal, { loan: l, pays: m.lp, onClose: function(){ setCronoPdf(null); } }));
}
