// public/js/pdf/recibo-general.js — el RECIBO DE COBRO GENERAL de un deudor (3.5.0; «Tu deuda hoy» y el interés en curso, post-4.0.0).
//
// Un solo papel con TODA la deuda del deudor y el estado general de sus creditos, para mandarselo
// cuando hay que ponerse al dia. Es un AVISO DE COBRO, no un comprobante: no certifica ningun pago
// y lo dice en el pie (misma doctrina que la Propuesta de Abono).
//
// ── EL DISENO ────────────────────────────────────────────────────────────────
//   1. UNA cifra arriba: lo que debe para ponerse al dia (ambar), o, al dia, su proxima cuota.
//   2. "Tu deuda hoy" (punto 4 del PO, post-4.0.0): TRES cifras con nombre propio, para que no
//      quede duda de cuanto debe en total:
//        - Vencido: lo que necesita para ponerse al dia;
//        - Debes hoy: lo que pagaria si liquida TODO hoy (capital + intereses vencidos - lo ya
//          abonado, con el interes de una cuota que venza hoy, y el de la que sigue si se eligio
//          cobrarlo por adelantado en el modal previo). Dice si lo lleva o no, de que cuota y de que
//          dia a que dia, y hasta cuando vale (2026-12-17: los dos casos decian lo mismo);
//        - Si sigues con tus cuotas: todas las cuotas que le quedan (lo vencido mas lo que viene,
//          con sus intereses).
//      Con varios creditos, una fila por credito y el total; con uno, tres tarjetas. Debajo, una
//      frase que explica la diferencia (cuanto se ahorraria liquidando hoy).
//   3. "Lo que esta vencido": cuota por cuota, cuando vencio, los dias de mora y cuanto falta.
//   4. ("Tus opciones de pago" se integro en "Tu deuda hoy": lo minimo es la cifra grande,
//      liquidar es "Debes hoy"; lo demas va en una lista con guiones (2026-12-17). Quedar al dia y
//      ADELANTAR la proxima cuota solo se dice si se marco cobrar su interes por adelantado.)
//   5. "Asi va tu credito": la barra de cuotas y su leyenda (sus cifras ya estan arriba).
//   6. "Como pagar" y el aviso de que no es un comprobante, con la fecha de corte.
//
// ── DE DONDE SALEN LAS CIFRAS ────────────────────────────────────────────────
// Ninguna formula nueva: `pendCuota`, `pendienteDeCuota`, `computeLiquidacion` (el valor de
// liquidar, el mismo de Liquidar deuda, con la MISMA casilla del interes por adelantado y su
// `valeHasta`) y `saldoConCaja`. El modelo vive en `modeloReciboGeneral`, que usan el
// generador Y el modal previo: la cifra que el modal anuncia es la que se imprime, por construccion.
// `hasta` es un PARAMETRO: el documento depende del dia.
// Una cuota Pendiente cuya fecha ya paso se trata como vencida (la auto-mora del backend).
//
// FUERA: los creditos de Interes Diario (su papel es el Estado de Cuenta); el documento lo dice.

import { fmt, fmtUSD } from '../core/format.js';
import { nowStr } from '../core/ui.js';
import { esCondonada, condonadoDe, computeLiquidacion, diasEntre, esDiario, pendCuota, pendienteDeCuota, interesProxTxt, rotuloInteresProx, interesHoyTxt, saldoConCaja, estaCongelado, cierreDeCuota } from '../core/dominio.js';
import { esAbono, esCuotaRegular } from '../core/ids.js';
import { opModalidad } from '../core/operacion.js';
import { nombrePdf } from './nombres.js';
import { rbCss, rbPaleta, rbCabecera, rbLarga, rbMedia, rbCorta, rbEsc, rbPlural, rbPrimerNombre, rbIniciales, rbMoneda, rbMixto,
         rbTarjeta, rbRejilla, rbBarraCuotas, rbLeyenda, rbEmitir, RB_ICONO_OK, RB_ICONO_RELOJ, RB_MARCO_ABRE, RB_MARCO_CIERRA } from './recibo-estilo.js';

// El boton solo se ofrece cuando hay algo que imprimir: un credito activo con cuotas.
export function puedeReciboGeneral(loans){
  return (loans || []).some(function(l){ return l && l.estado === 'Activo' && !esDiario(l); });
}

// ── EL MODELO (lo usan el generador y el modal previo) ───────────────────────
// `opts.hasta`: fecha de corte (hoy por defecto). `opts.interesMes`: true (todos) o {loanId: true}
// — los creditos en los que se cobra por adelantado el interes de la proxima cuota al liquidar (la casilla de
// Liquidar deuda, credito por credito).
export function modeloReciboGeneral(loansDeudor, allPays, opts) {
  opts = opts || {};
  var hasta = opts.hasta || nowStr();
  var activos = (loansDeudor || []).filter(function(l){ return l && l.estado === 'Activo' && !esDiario(l); })
    .sort(function(a, b){ return String(a.fechaInicio).localeCompare(String(b.fechaInicio)) || String(a.id).localeCompare(String(b.id)); });
  var diarios = (loansDeudor || []).filter(function(l){ return l && l.estado === 'Activo' && esDiario(l); });
  var incluye = function(l){ return opts.interesMes === true || !!(opts.interesMes && opts.interesMes[l.id]); };
  var mods = activos.map(function(l, i){
    var mon = rbMoneda(l);
    var lp = (allPays || []).filter(function(p){ return String(p.prestamoId) === String(l.id); }).map(function(p){
      return (esCuotaRegular(p) && p.estadoPago === 'Pendiente' && String(p.fechaPago) < hasta) ? Object.assign({}, p, { estadoPago: 'En Mora' }) : p;
    });
    var regs = lp.filter(esCuotaRegular).sort(function(a, b){ return a.cuotaN - b.cuotaN; });
    var venc = regs.filter(function(p){ return p.estadoPago === 'En Mora' && pendCuota(p) > 0; })
      .sort(function(a, b){ return String(a.fechaPago).localeCompare(String(b.fechaPago)) || a.cuotaN - b.cuotaN; });
    var pend = regs.filter(function(p){ return p.estadoPago === 'Pendiente' && pendCuota(p) > 0; });
    var L = computeLiquidacion(l, lp, { hasta: hasta, incluyeProxMes: incluye(l) });
    var L0 = L.incluyeProxMes ? computeLiquidacion(l, lp, { hasta: hasta }) : L;
    var esIndef = l.modalidad === 'Intereses';
    // Congelado (post-4.1.6): no corren intereses ni nacen cuotas, asi que "si sigues con tus cuotas"
    // no aplica (sumaria solo la de cierre y anunciaria MENOS deuda: el capital vive fuera de ellas).
    var cong = estaCongelado(l);
    // Lo vencido es una SUMA de cuotas: se suma ya convertido a la moneda visible, como sus filas en
    // "Lo que esta vencido" (4.1.4). En dolares convertir la suma daba un centavo de mas.
    var vencU = mon.sumaU(venc.map(pendCuota));
    var vencCOP = venc.reduce(function(s, p){ return s + pendCuota(p); }, 0);
    var m = {
      l: l, i: i, mon: mon, lp: lp, regs: regs, venc: venc, pend: pend, prox: pend[0] || null, esIndef: esIndef, cong: cong,
      deN: esIndef ? '' : ' de ' + regs.length,
      vencU: vencU,
      intVencU: mon.uni(venc.reduce(function(s, p){ return s + pendienteDeCuota(p).interes; }, 0)),
      proxU: pend[0] ? mon.uni(pendCuota(pend[0])) : 0,
      // Liquidar, en la moneda visible: capital + intereses vencidos (+ mora consolidada + carga de
      // una unificacion) + el interes de la cuota que vence hoy + el de la que sigue, si se eligio
      // cobrarlo por adelantado - lo ya abonado = `L.total`, exacto. El capital absorbe el residuo del
      // redondeo (Bug #31).
      // "Debes hoy" = lo vencido TAL COMO SE IMPRIME + el resto de la liquidacion, convertido una vez
      // (4.1.4). Sin esto, un credito con todo vencido decia "Vencido USD 1,600.00" y "Debes hoy USD
      // 1,600.01" en la misma fila, y la nota del ahorro llegaba a imprimir "USD $-0.01". En pesos es
      // exactamente `L.total`; en dolares puede diferir un centavo de la pantalla de Liquidar deuda.
      liq: L, liqU: vencU + mon.uni(L.total - vencCOP), liqIntU: mon.uni(L.intMora + (L.moraConsolidada || 0) + (L.cargaPendiente || 0)),
      liqHoyU: mon.uni(L.interesHoy || 0), liqParcU: mon.uni(L.partialPend), liqMesU: mon.uni(L.intExtra || 0), inclMes: !!L.incluyeProxMes,
      // El interes de la proxima cuota que se podria cobrar por adelantado (para el modal), con o sin la casilla.
      mesPosible: L0.aplicaInteres && !L0.enGracia && !L0.plazoTerminado && L0.capitalPendiente > 0 ? L.intProxMes : 0, L0: L0,
      // Hasta que dia vale "Debes hoy": la vispera de la proxima cuota, o su vencimiento si su interes ya va
      // incluido (`valeHasta`, 2026-12-17). Antes prometia el dia del vencimiento en los dos casos.
      validoHasta: L.valeHasta,
      // "Si sigues con tus cuotas": todas las que quedan, sin saldar. En `Intereses` no aplica: sus
      // cuotas son de puro interes y el capital va aparte (la suma anunciaria MENOS deuda).
      faltaU: (esIndef || cong) ? null : mon.sumaU(regs.filter(function(p){ return p.estadoPago !== 'Pagado'; }).map(pendCuota)),
      capU: mon.uni(saldoConCaja(l, lp)),
      abonos: lp.filter(function(p){ return esAbono(p) && p.estadoPago === 'Pagado'; })
    };
    m.liqCapU = m.liqU - m.liqIntU - m.liqHoyU - m.liqMesU + m.liqParcU;
    return m;
  });
  function suma(campo, filtro){
    var t = { cop: 0, usd: 0 };
    mods.forEach(function(m){ if (filtro && !filtro(m)) return; if (m[campo] == null) return; t[m.mon.esUSD ? 'usd' : 'cop'] += m[campo]; });
    return t;
  }
  var soloUSD = mods.length > 0 && mods.every(function(m){ return m.mon.esUSD; });
  return {
    hasta: hasta, activos: activos, diarios: diarios, mods: mods, varios: activos.length > 1, soloUSD: soloUSD,
    vencT: suma('vencU'), intVencT: suma('intVencU'), proxT: suma('proxU'), liqT: suma('liqU'), liqCapT: suma('liqCapU'),
    liqIntT: suma('liqIntU'), liqHoyT: suma('liqHoyU'), liqParcT: suma('liqParcU'), liqMesT: suma('liqMesU'), faltaT: suma('faltaU'),
    hayIndef: mods.some(function(m){ return m.esIndef && !m.cong; }), capIndefT: suma('capU', function(m){ return m.esIndef && !m.cong; }),
    hayCong: mods.some(function(m){ return m.cong; }), capCongT: suma('capU', function(m){ return m.cong; }),
    // Para el modal: los creditos donde la pregunta del interes en curso tiene respuesta.
    conMes: mods.filter(function(m){ return m.mesPosible > 0; }),
    monto: function(t){ return soloUSD ? fmtUSD((t.usd || 0) / 100) : rbMixto(t); }
  };
}

// ── HASTA CUANDO VALE "DEBES HOY" (2026-12-17) ───────────────────────────────
// El primer dia que la cifra cambia manda, y se dice por que: ese dia vence una cuota y su interes se
// suma. Lo usan el papel y su ventana. `null`: ninguna fecha la mueve (sin cuotas por vencer).
export function vigenciaGeneral(Mo) {
  var m = Mo.mods.filter(function(x){ return x.validoHasta; })
    .sort(function(a, b){ return String(a.validoHasta).localeCompare(String(b.validoHasta)) || a.i - b.i; })[0];
  if (!m) return null;
  var p = m.liq.prox, anio = Mo.hasta.slice(0, 4);
  var cual = (p.cierre ? 'la cuota de cierre' : p.ganancia ? 'el pago único' : 'la cuota ' + p.cuotaN) + (Mo.varios ? ' del crédito ' + (m.i + 1) : '');
  return { fecha: m.validoHasta, motivo: m.inclMes || p.interes <= 0 ? '' :
    'el ' + rbCorta(p.hasta, anio) + ' vence ' + cual + ' y se suma ' + (p.ganancia ? 'la ganancia pactada' : 'su interés') + ' (' + m.mon.money(p.interes) + ')' };
}
// El interes por adelantado de un credito, con su cuota y sus fechas: "interés de la cuota 9 (del 14 dic al 14 ene 2027)".
function interesMesDe(m, anio) { return interesProxTxt(m.liq, anio); }

// `loansDeudor`: los prestamos del deudor (cualquier estado; se toman los activos con cuotas).
// `opts.hasta`: fecha de corte (por defecto hoy). `opts.interesMes`: ver `modeloReciboGeneral`.
export function generateReciboGeneral(loansDeudor, allPays, datosPago, opts) {
  opts = opts || {};
  var Mo = modeloReciboGeneral(loansDeudor, allPays, opts);
  var hasta = Mo.hasta, activos = Mo.activos, diarios = Mo.diarios, mods = Mo.mods, varios = Mo.varios, monto = Mo.monto;
  if (!activos.length) return;
  var C = rbPaleta(document.documentElement.getAttribute('data-theme') === 'dark');
  var anio = hasta.slice(0, 4);
  function hay(t){ return !!(t.cop || t.usd); }
  var vencT = Mo.vencT, intVencT = Mo.intVencT, proxT = Mo.proxT, liqT = Mo.liqT, liqCapT = Mo.liqCapT, liqIntT = Mo.liqIntT,
      liqHoyT = Mo.liqHoyT, liqParcT = Mo.liqParcT, liqMesT = Mo.liqMesT, faltaT = Mo.faltaT;
  var nVenc = mods.reduce(function(s, m){ return s + m.venc.length; }, 0);
  var conVenc = mods.filter(function(m){ return m.venc.length; });
  var hayVenc = nVenc > 0;
  var masVieja = null;
  mods.forEach(function(m){ if (m.venc[0] && (!masVieja || m.venc[0].fechaPago < masVieja.fechaPago)) masVieja = m.venc[0]; });
  var proxima = null;
  mods.forEach(function(m){ if (m.prox && (!proxima || m.prox.fechaPago < proxima.p.fechaPago)) proxima = { p: m.prox, m: m }; });
  var vige = vigenciaGeneral(Mo);
  var nombre = activos[0].nombre;
  var nombre1 = rbEsc(rbPrimerNombre(nombre));
  function rotulo(m){ return 'Crédito ' + (m.i + 1); }
  function montoPrestamo(m){ return m.mon.esUSD ? fmtUSD(+m.l.montoOrigen || 0) : fmt(m.l.montoOrigen); }
  var mixto = vencT.cop && vencT.usd;

  // ── 1. HERO ────────────────────────────────────────────────────────────────
  var hero;
  if (hayVenc) {
    var dias = diasEntre(masVieja.fechaPago, hasta);
    hero = '<div class="r-hero ambar"><div class="r-hero-l"><small>Para ponerte al día</small><div class="r-monto' + (mixto ? ' mixto' : '') + '">' + monto(vencT) + '</div>' +
      '<div class="r-quien"><b>' + rbEsc(nombre) + '</b> <span>· ' + rbPlural(nVenc, 'cuota vencida', 'cuotas vencidas') +
      (conVenc.length > 1 ? ' en ' + conVenc.length + ' créditos' : '') + (nVenc > 1 ? ', la más antigua del ' : ', del ') +
      (String(masVieja.fechaPago).slice(0, 4) !== anio ? rbLarga(masVieja.fechaPago) : rbMedia(masVieja.fechaPago)) + ' (' + rbPlural(dias, 'día', 'días') + ')</span></div></div><div class="r-sello">' + RB_ICONO_RELOJ + '</div></div>';
  } else if (proxima) {
    var pm = proxima.m;
    hero = '<div class="r-hero"><div class="r-hero-l"><small>Estás al día · tu próxima cuota</small><div class="r-monto">' + pm.mon.fmtUni(pm.proxU) + '</div>' +
      '<div class="r-quien"><b>' + rbEsc(nombre) + '</b> <span>· vence ' + (String(proxima.p.fechaPago) === hasta ? 'hoy, ' : 'el ') + rbLarga(proxima.p.fechaPago) + ' (cuota ' + proxima.p.cuotaN + pm.deN + (varios ? ', ' + rotulo(pm).toLowerCase() : '') + ')</span></div></div>' +
      '<div class="r-sello">' + RB_ICONO_OK + '</div></div>';
  } else {
    hero = '<div class="r-hero"><div class="r-hero-l"><small>Estás al día</small><div class="r-monto' + (liqT.cop && liqT.usd ? ' mixto' : '') + '">' + monto(liqT) + '</div>' +
      '<div class="r-quien"><b>' + rbEsc(nombre) + '</b> <span>· lo que falta para cerrar ' + (varios ? 'tus créditos' : 'tu crédito') + '</span></div></div>' +
      '<div class="r-sello">' + RB_ICONO_OK + '</div></div>';
  }

  // ── 2. TU DEUDA HOY (punto 4 del PO) ────────────────────────────────────────
  // Tres cifras con nombre propio. "Debes hoy" es la respuesta a "¿cuanto debo en total?".
  // Cada interes con su cuota (2026-12-17): "el interés del periodo en curso" no decia de cual, y el dia
  // en que vence una cuota no se sabia si era el que terminaba o el que empezaba. Con varios creditos el
  // total va aqui y cada credito dice el suyo en su fila.
  var conMesH = mods.filter(function(m){ return m.liqMesU > 0; }), conHoyH = mods.filter(function(m){ return m.liqHoyU > 0; });
  var hoyTxt = !conHoyH.length ? '' : varios ? 'el interés de ' + (conHoyH.length > 1 ? 'las cuotas que vencen hoy' : 'la cuota que vence hoy') : conHoyH[0].liq.cuotasHoy.map(interesHoyTxt).join(' + ');
  var mesTxt = !conMesH.length ? '' : varios ? 'interés por adelantado' : interesMesDe(conMesH[0], anio) + ' por adelantado';
  var detLiq = 'capital ' + monto(liqCapT) + (hay(liqIntT) ? ' + intereses vencidos ' + monto(liqIntT) : '') +
    (hay(liqHoyT) ? ' + ' + hoyTxt + ' ' + monto(liqHoyT) : '') +
    (hay(liqMesT) ? ' + ' + mesTxt + ' ' + monto(liqMesT) : '') + (hay(liqParcT) ? ' − lo ya abonado ' + monto(liqParcT) : '');
  var vigTxt = vige ? 'válido hasta el ' + rbCorta(vige.fecha, anio) + (vige.motivo ? ': ' + vige.motivo : '') : 'calculado al ' + rbCorta(hasta, anio);
  // "interés de la cuota 9": el de la casilla, para decir si "Debes hoy" lo lleva o no.
  function interesDeProx(m){ return 'i' + rotuloInteresProx(m.liq).slice(1); }
  var plazoMods = mods.filter(function(m){ return !m.esIndef && !m.cong; });
  var deuda;
  if (varios) {
    var filasD = mods.map(function(m){
      return '<tr><td>' + rotulo(m) + '<span class="sub"> · ' + montoPrestamo(m) + ' · ' + opModalidad(m.l.modalidad, true) + '</span></td>' +
        '<td class="n">' + (m.vencU ? '<span class="r-rojo">' + m.mon.fmtUni(m.vencU) + '</span>' : '—') + '</td>' +
        '<td class="n"><b>' + m.mon.fmtUni(m.liqU) + '</b>' + (m.liqHoyU > 0 ? '<span class="sub r-blk">con el ' + m.liq.cuotasHoy.map(interesHoyTxt).join(' y ').replace(/,$/, '') + '</span>' : '') +
        (m.liqMesU > 0 ? '<span class="sub r-blk">con el ' + interesMesDe(m, anio) + ' por adelantado</span>' : '') + '</td>' +
        '<td class="n">' + (m.cong ? '<span class="sub">congelado</span>' : m.faltaU == null ? '<span class="sub">sin plazo fijo</span>' : m.mon.fmtUni(m.faltaU)) + '</td></tr>';
    }).join('');
    deuda = '<table class="r-t r-deuda"><thead><tr><th>Crédito</th><th class="n">Vencido</th><th class="n">Debes hoy</th><th class="n">Si sigues con tus cuotas</th></tr></thead>' +
      '<tbody>' + filasD + '</tbody><tfoot><tr><td>Total</td><td class="n">' + (hay(vencT) ? monto(vencT) : '—') + '</td><td class="n">' + monto(liqT) + '</td>' +
      '<td class="n">' + (plazoMods.length ? monto(faltaT) : '—') + '</td></tr></tfoot></table>';
  } else {
    var m1 = mods[0];
    deuda = rbRejilla([
      rbTarjeta(hayVenc ? 'ambar' : '', 'Vencido', hayVenc ? monto(vencT) : monto({ cop: 0, usd: 0 }), hayVenc ? 'lo que necesitas para ponerte al día' : 'no tienes cuotas vencidas'),
      // Los dos recibos (con y sin la casilla) decian lo mismo aqui: ahora dice si lleva o no el interes
      // de la cuota que sigue, y de cual.
      rbTarjeta('r-fuerte', 'Debes hoy', monto(liqT), 'si liquidas todo hoy' + (m1.liqMesU > 0 ? ', con el ' + interesDeProx(m1) + ' por adelantado'
        : m1.mesPosible > 0 && m1.liq.prox ? ', sin el ' + interesDeProx(m1) + ' (vence el ' + rbCorta(m1.liq.prox.hasta, anio) + ')' : '')),
      m1.cong
        ? rbTarjeta('', 'Si sigues con tus cuotas', 'Congelado', 'desde el ' + rbCorta(m1.l.congeladoDesde, anio) + ' no corren intereses ni se generan cuotas; el capital (' + m1.mon.fmtUni(m1.capU) + ') se sigue debiendo')
      : m1.esIndef
        ? rbTarjeta('', 'Si sigues con tus cuotas', 'Sin plazo fijo', 'cada mes pagas los intereses; el capital (' + m1.mon.fmtUni(m1.capU) + ') cuando quieras')
        : rbTarjeta('', 'Si sigues con tus cuotas', monto(faltaT), 'todas las cuotas que te quedan, con sus intereses')
    ]);
  }
  // Lo que la tabla no dice, en renglones cortos (sin repetir sus cifras): de que esta hecho
  // "Debes hoy" y hasta cuando vale, cuanto se ahorra liquidando, y lo que cuesta quedar al dia
  // adelantando tambien la proxima cuota (`lineaAdelantar`). Reemplaza a "Tus opciones de pago" (punto 4
  // del PO): lo minimo ya es la cifra grande y liquidar ya es "Debes hoy". Cada punto es un elemento de
  // la lista, con su guion: juntos se leian como un solo parrafo (PO, 2026-12-17).
  // Cada moneda por su lado y nunca negativa: un ahorro de "USD $-0.01" no es un ahorro.
  var ahorro = plazoMods.length && !Mo.hayIndef && !Mo.hayCong
    ? { cop: Math.max(0, faltaT.cop - liqT.cop), usd: Math.max(0, faltaT.usd - liqT.usd) } : null;
  var proxN = mods.filter(function(m){ return m.prox; }).length;
  var notas = ['<b>Debes hoy</b> = ' + detLiq + ' · ' + vigTxt + '.'];
  // Lo que ya se condono (post-4.1.5), cada moneda por su lado: el cliente tiene que verlo en el papel.
  var condT = activos.reduce(function(t, l){
    var c = Math.round(+l.interesesCondonados || 0);
    if (c <= 0) return t;
    return l.moneda === 'USD' && +l.trmAcordada > 0 ? { cop: t.cop, usd: t.usd + Math.round(c / l.trmAcordada * 100) / 100 } : { cop: t.cop + c, usd: t.usd };
  }, { cop: 0, usd: 0 });
  if (hay(condT)) notas.push('Se te condonaron <b>' + monto(condT) + '</b> de intereses: ya no están en estas cifras.');
  // Congelado (post-4.1.6): se dice en el papel, con su fecha, y que el capital sigue debiendose.
  mods.filter(function(m){ return m.cong; }).forEach(function(m){
    notas.push((varios ? rotulo(m) + ': congelado' : 'Tu crédito está congelado') + ' desde el ' + rbCorta(m.l.congeladoDesde, anio) +
      ': no corren intereses ni se generan cuotas. Lo vencido y el capital (' + m.mon.fmtUni(m.capU) + ') se siguen debiendo.');
  });
  if (Mo.hayCong && plazoMods.length) notas.push('"Si sigues con tus cuotas" no incluye ' + (mods.filter(function(m){ return m.cong; }).length > 1 ? 'tus créditos congelados' : 'tu crédito congelado') + ' (capital ' + monto(Mo.capCongT) + ').');
  if (Mo.hayIndef && plazoMods.length) notas.push('"Si sigues con tus cuotas" no incluye el capital de tu crédito de solo intereses (' + monto(Mo.capIndefT) + '), que pagas cuando quieras.');
  if (ahorro && (ahorro.cop > 0 || ahorro.usd > 0)) notas.push('Liquidando hoy te ahorrarías <b>' + monto(ahorro) + '</b> de los intereses que traen tus cuotas.');
  var adelantar = lineaAdelantar();
  if (adelantar) notas.push(adelantar);
  else if (!hayVenc && proxN) notas.push((proxN > 1 ? 'Tus próximas cuotas: <b>' : 'Tu próxima cuota: <b>') + monto(proxT) + '</b>, ' +
    (proxN > 1 ? 'la primera vence ' : 'vence ') + (String(proxima.p.fechaPago) === hasta ? 'hoy' : 'el ' + rbCorta(proxima.p.fechaPago, anio)) + '.');
  notas.push(hayVenc
    ? 'Puedes pagar cualquier valor: se aplica primero a los intereses vencidos, después al capital vencido, y lo que sobre abona a tu crédito.'
    : 'Puedes adelantar cualquier valor: lo que pagues de más abona a tu crédito y baja los intereses que vienen.');
  var tuDeuda = '<div class="r-sec"><div class="r-sec-t">Tu deuda hoy</div>' + deuda + '<div class="r-notas">' + notas.map(function(t, i){
    return '<div class="r-nota' + (i === notas.length - 1 ? ' r-orden' : '') + '"><span>-</span><div>' + t + '</div></div>';
  }).join('') + '</div></div>';

  // ── QUEDAR AL DIA Y ADELANTAR LA CUOTA QUE SIGUE (2026-12-17, regla del PO) ──
  // Solo si se marco cobrar su interes por adelantado. Sin la casilla la linea sobraba: lo vencido ya
  // esta arriba, y "lo siguiente vence el 14 feb" hacia creer que se saltaba enero. Dice que cuota se
  // adelanta, cuando vence, cuanto interes lleva, el total y cuando seria el pago que sigue. Una cuota
  // que vence HOY (de cualquier credito) tambien hay que pagarla para que esa fecha sea cierta: se suma
  // y se nombra.
  function lineaAdelantar() {
    var tot = { cop: vencT.cop, usd: vencT.usd }, hoyC = [], adel = [], luego = [];
    mods.forEach(function(m){
      var futuras = m.pend.filter(function(p){ return String(p.fechaPago) > hasta; });
      var paga = m.pend.filter(function(p){ return String(p.fechaPago) <= hasta; });
      paga.forEach(function(p){ hoyC.push({ m: m, p: p }); });
      if (m.liqMesU > 0 && futuras[0]) { adel.push({ m: m, p: futuras[0] }); paga = paga.concat(futuras.shift()); }
      tot[m.mon.esUSD ? 'usd' : 'cop'] += m.mon.sumaU(paga.map(pendCuota));
      if (futuras[0]) luego.push({ m: m, p: futuras[0] });
    });
    if (!adel.length) return '';
    function cuota(x){ return (cierreDeCuota(x.m.l, x.p.cuotaN) ? 'la cuota de cierre' : 'la cuota ' + x.p.cuotaN) + (varios ? ' del crédito ' + (x.m.i + 1) + ',' : ''); }
    // "(incluye $ X de interés)", sobre lo que falta de esa cuota.
    function lleva(x){
      var ab = Math.round(x.p.partialPaid || 0), inter = pendienteDeCuota(x.p).interes, M = x.m.mon.money;
      if (ab > 0) return 'ya abonaste ' + M(ab) + (inter > 0 ? '; lo que falta incluye ' + M(inter) + ' de interés' : ' y su interés ya está pagado');
      return inter >= pendCuota(x.p) ? 'solo interés: ' + M(inter) : 'incluye ' + M(inter) + ' de interés';
    }
    function lista(a){ return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' y ' + a[a.length - 1]; }
    luego.sort(function(a, b){ return String(a.p.fechaPago).localeCompare(String(b.p.fechaPago)) || a.m.i - b.m.i; });
    var pasos = [];
    if (hayVenc) pasos.push('quedar al día');
    if (hoyC.length) pasos.push('pagar ' + lista(hoyC.map(function(x){ return cuota(x) + ' que vence hoy'; })));
    pasos.push('adelantar ' + (pasos.length ? 'también ' : '') + lista(adel.map(function(x){ return cuota(x) + ' del ' + rbCorta(x.p.fechaPago, anio) + ' (' + lleva(x) + ')'; })));
    var despues = luego[0] ? '; así tu siguiente pago sería el ' + rbCorta(luego[0].p.fechaPago, anio) + (varios ? ' (crédito ' + (luego[0].m.i + 1) + ')' : '')
      : Mo.hayCong ? '; después no habría más cuotas mientras siga congelado'
      : Mo.hayIndef ? '' : '; con eso terminarías de pagar ' + (varios ? 'tus créditos' : 'tu crédito');
    return 'Para ' + lista(pasos) + ': <b>' + monto(tot) + '</b>' + despues + '.';
  }

  // ── 3. LO QUE ESTA VENCIDO ─────────────────────────────────────────────────
  function chip(cls, t){ return '<span class="chip ' + cls + '">' + t + '</span>'; }
  var tablaVenc = '';
  if (hayVenc) {
    // UNA FILA POR CUOTA VENCIDA, siempre (post-4.1.5, pedido del PO con un recibo real): hasta
    // entonces las mas viejas se juntaban en una sola fila ("4 a 8 · 5 cuotas") para caber en una
    // hoja, y el cliente no sabia leerla. Si no caben, la tabla sigue en la hoja siguiente: el marco
    // repite el margen, el <thead> repite los titulos y ninguna fila se parte (`.r-t tr`). El total
    // va UNA vez, al final (en un <tfoot> Chromium lo repetia al pie de cada hoja). Si alguna cuota
    // es de otro año, todas las fechas llevan el año.
    var otroAnio = conVenc.some(function(m){ return m.venc.some(function(p){ return String(p.fechaPago).slice(0, 4) !== anio; }); });
    var fechaV = function(f){ return otroAnio ? rbLarga(f) : rbMedia(f); };
    var filas = '';
    conVenc.forEach(function(m){
      var col = varios ? '<td>' + rotulo(m) + '</td>' : '';
      m.venc.forEach(function(p){
        var d = diasEntre(p.fechaPago, hasta), ab = Math.round(p.partialPaid || 0), cond = condonadoDe(p);
        filas += '<tr>' + col + '<td>' + p.cuotaN + m.deN + '</td><td>' + fechaV(p.fechaPago) + '</td><td>' + chip('venc', rbPlural(d, 'día', 'días')) + '</td>' +
          '<td class="n">' + (cond > 0 ? '<span class="sub">se condonó ' + m.mon.money(cond) + '</span>' : '') +
          (ab > 0 ? '<span class="sub">ya abonaste ' + m.mon.money(ab) + ' de ' + m.mon.money(p.cuotaTotal) + '</span>' : '') + '<b>' + m.mon.money(pendCuota(p)) + '</b></td></tr>';
      });
    });
    var intTxt = hay(intVencT) ? ' <span class="sub">· de eso, intereses ' + monto(intVencT) + '</span>' : '';
    tablaVenc = '<div class="r-sec r-venc"><div class="r-sec-t">Lo que está vencido</div><table class="r-t"><thead><tr>' + (varios ? '<th>Crédito</th>' : '') +
      '<th>Cuota</th><th>Venció</th><th>Mora</th><th class="n">Te falta</th></tr></thead><tbody>' + filas +
      '<tr class="r-tot"><td colspan="' + (varios ? 4 : 3) + '">Total vencido' + intTxt + '</td><td class="n">' + monto(vencT) + '</td></tr></tbody></table></div>';
  }

  // ── 5. ASI VA TU CREDITO: la barra y su leyenda (las cifras ya estan en "Tu deuda hoy") ──
  function bloqueCredito(m){
    var nCond = m.regs.filter(esCondonada).length;
    var nPag = m.regs.filter(function(p){ return p.estadoPago === 'Pagado'; }).length - nCond;
    var porVenir = m.pend.length - (m.prox ? 1 : 0);
    var abonos = m.abonos.slice(0, 2).map(function(a){ return m.mon.money(a.abonoCapital) + ' el ' + rbCorta(a.fechaRecaudo || a.fechaPago, anio); }).join(', ') +
      (m.abonos.length > 2 ? ' y ' + (m.abonos.length - 2) + ' más' : '');
    var ley = '<div class="r-av-ley">' + rbLeyenda('green-2', rbPlural(nPag, 'pagada', 'pagadas')) +
      (nCond ? rbLeyenda('muted', rbPlural(nCond, 'condonada', 'condonadas')) : '') +
      (m.venc.length ? rbLeyenda('red', rbPlural(m.venc.length, 'vencida', 'vencidas')) : '') +
      (m.cong ? (m.prox && cierreDeCuota(m.l, m.prox.cuotaN) ? rbLeyenda('blue', 'la de cierre') : '') + '<span>congelado desde el ' + rbCorta(m.l.congeladoDesde, anio) + '</span>'
        : m.esIndef ? '<span>plazo indefinido</span>' : (m.prox ? rbLeyenda('blue', 'la próxima') : '') + rbLeyenda('track', porVenir + ' por venir')) +
      (abonos ? '<span>· abono a capital: ' + abonos + '</span>' : '') +
      '<span class="r-linea">de eso, capital <b>' + m.mon.fmtUni(m.capU) + '</b></span></div>';
    var titulo = varios
      ? rotulo(m) + ' · ' + montoPrestamo(m) + ' · ' + opModalidad(m.l.modalidad) + ' · desde el ' + rbLarga(m.l.fechaInicio)
      : 'Así va tu crédito · ' + montoPrestamo(m) + ' desde el ' + rbLarga(m.l.fechaInicio);
    return '<div class="r-sec r-credito"><div class="r-sec-t">' + titulo + '</div>' +
      (m.esIndef || m.cong ? '' : rbBarraCuotas(m.regs, m.prox ? m.prox.cuotaN : null)) + ley + '</div>';
  }
  var creditos = mods.map(bloqueCredito).join('') + (diarios.length
    ? '<div class="r-aparte">' + (diarios.length > 1 ? 'Tus ' + diarios.length + ' créditos abiertos' : 'Tu crédito abierto') +
      ' de interés diario no ' + (diarios.length > 1 ? 'están' : 'está') + ' en este documento: ' + (diarios.length > 1 ? 'tienen' : 'tiene') + ' su propio estado de cuenta.</div>'
    : '');

  // ── 6. COMO PAGAR ──────────────────────────────────────────────────────────
  var pagar = String(datosPago || '').trim()
    ? '<div class="r-sec"><div class="r-sec-t">Cómo pagar</div><div class="r-pagar">' + rbEsc(String(datosPago).trim()) + '</div></div>' : '';

  var codigo = 'CG-' + rbIniciales(nombre) + '-' + (varios ? activos.length + 'C' : String(activos[0].id || '').slice(-3)) + '-' + hasta.slice(8, 10) + hasta.slice(5, 7);
  var html = [
    '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Recibo de cobro general</title><style>'
  ].concat(rbCss(C)).concat([
    '.r-t .sub{white-space:normal}',
    '.r-linea{margin-left:auto;font-size:12.5px;color:var(--r-muted)}',
    '.r-linea b{color:var(--r-text);font-weight:600}',
    '.r-rojo{color:var(--r-red)}',
    '.r-aparte{margin-top:10px;font-size:12px;color:var(--r-muted)}',
    '.r-pagar{padding:7px 14px;border-radius:12px;background:var(--r-soft);font-size:12.5px;line-height:1.42;white-space:pre-wrap}',
    '.r-credito{break-inside:avoid}',
    // Lo vencido puede seguir en la hoja siguiente (sus filas no se parten) y su total va una vez, al final.
    '.r-sec.r-venc{break-inside:auto}',
    '.r-t tr.r-tot td{border-bottom:0;font-weight:600;padding-top:7px}',
    // "Tu deuda hoy": la columna "Debes hoy" es la respuesta a "cuanto debo": va mas marcada.
    '.r-deuda td:nth-child(3),.r-deuda th:nth-child(3){background:var(--r-soft)}',
    '.r-deuda tfoot td{font-size:14px}',
    '.r-blk{display:block;margin-right:0!important}',
    '.r-tar.r-fuerte{border-color:var(--r-text)}',
    '.r-notas{margin-top:7px;padding:7px 14px;border-radius:12px;background:var(--r-soft);font-size:12px;line-height:1.5;color:var(--r-text-2)}',
    '.r-notas b{color:var(--r-text)}',
    // Cada punto, con su guion y su sangria: las lineas largas no se confunden con el punto siguiente.
    '.r-nota{display:grid;grid-template-columns:11px 1fr}',
    '.r-nota+.r-nota{margin-top:4px}',
    '.r-notas .r-orden{color:var(--r-muted)}',
    '</style></head><body>' + RB_MARCO_ABRE,
    rbCabecera('Recibo de cobro general', codigo, hasta),
    hero, tuDeuda, tablaVenc,
    creditos,
    pagar,
    '<div class="r-pie"><div><b>' + (hayVenc ? nombre1 + ', ponerte al día es lo más importante.' : 'Gracias por estar al día, ' + nombre1 + '.') + '</b>' +
      'Este documento es un aviso de cobro: no certifica ningún pago. Cifras calculadas al ' + rbLarga(hasta) + '.</div>' +
      '<div class="r-pie-d">' + codigo + '<br>Generado por Cartera</div></div>',
    RB_MARCO_CIERRA + '</body></html>'
  ]).join('\n');

  rbEmitir(html, nombrePdf('cobroGeneral', nombre, [hasta]));
}
