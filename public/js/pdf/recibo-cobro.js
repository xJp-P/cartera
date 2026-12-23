// public/js/pdf/recibo-cobro.js — el RECIBO DE PAGO: el de un cobro en cascada y el del boton "Pagó".
//
// ── LOS DOS BOTONES, UN SOLO RECIBO (2026-12-11, decision del PO sobre una maqueta con sus pagos) ──
// El boton "Pagó" emitia el recibo de v1.x (`generateRecibo`, ya borrado), que el PO encontro seco.
// Ahora emite este, con UN paso (`pasoDePago`, core/dominio.js), y por eso este recibo sabe ademas:
// decir "vence el" de una cuota pagada antes de vencer, la puntualidad de un pago que salda una
// cuota, "sus intereses ya estaban pagados" cuando todo fue a capital, los dias de atraso de lo
// vencido, y nombrar "Pago único" un prestamo de una sola cuota. El nombre del archivo lleva las
// cuotas que el pago toco.
//
// Un cobro en cascada son N movimientos contra endpoints distintos (`/partial` por cada cuota
// vencida, `/abono` por el remanente), pero para el cliente fue UNA sola entrega de dinero. Este
// documento es el papel que se le devuelve: cuanto entrego, a que se fue y que le queda.
//
// ── EL DISENO (post-4.1.6, opcion A del PO sobre un prototipo con su cobro real) ─────────────
// Es la GEMELA de la Propuesta de Abono (el papel de ANTES): la misma linea de los recibos y las
// mismas piezas, para que los dos papeles de una operacion se lean igual. El de 3.5.0 explicaba el
// pago en frases y el PO lo encontro "soso". Ahora, en este orden:
//   1. UNA cifra protagonista: lo que entro, de quien y cuando.
//   2. "Como se aplico tu pago": una TABLA (concepto, fecha, intereses, capital), una fila por
//      movimiento, SIN fila de total (el total es la cifra de arriba) y sin columnas que ninguna
//      fila usa. La cuota que quedo a medias dice cuanto falta; la condonada en parte, cuanto se
//      condono.
//   3. "Asi quedo tu credito": tarjetas con el valor de ANTES en letra pequena (capital, tu proxima
//      cuota, lo que te falta por pagar), y notas: verde si el pago lo dejo al dia, ambar con lo
//      que le falta para ponerse al dia, y la del congelamiento.
//   4. "Lo que esta vencido": SOLO las cuotas atrasadas, una por fila, con su total.
//   5. Un cierre que certifica el pago.
//
// ── MAS INFORMATIVO (2026-12-11, version B del PO sobre una maqueta con los datos de prueba) ──
// "Te falta por pagar" no decia que sumaba los intereses de las cuotas que aun no vencen, y al lado
// del capital se leia como una contradiccion. El punto 3 paso a ser tres bloques:
//   - "Avance de tu prestamo": cuantas cuotas van y cuanto capital se ha devuelto (con la barra de
//     cuotas), cuanto bajo el capital con este pago (la suma de la columna Capital de la tabla) y el
//     capital pendiente, SIEMPRE (decision del PO, 2026-12-23): se callaba si "Para cancelar todo hoy" era
//     la misma cifra, o sea en todo cliente al dia, y "Este pago bajo tu capital en" quedaba solo.
//     Los intereses pagados hasta hoy NO van (decision del PO, post-4.3.2).
//   - "Lo que te falta por pagar": tu proxima cuota; "Si sigues con tus cuotas" (lo que falta de cada
//     cuota, con su capital y sus intereses, sumados fila por fila en la moneda visible); y "Para
//     cancelar todo hoy" (`computeLiquidacion` SIN el interes por adelantado, que lo decide el
//     acreedor al liquidar; lo vencido tal como se imprime y el resto convertido una vez, la regla del
//     recibo general), con cuanto se ahorraria y hasta cuando vale (`valeHasta`).
//   - "Tus proximas cuotas": las tres siguientes con sus intereses y su capital. Solo sin nada vencido
//     (con mora manda la tabla de lo vencido, y asi la hoja no crece) y en plazo fijo.
// Bajo la cifra protagonista va que fue el pago ("Pago de tu cuota 4 de 14").
//
// ── LAS CONDONADAS NO SON CUOTAS PAGADAS (2026-12-13, Bug #105) ──────────────
// Una cuota que el perdon salda sin dinero queda guardada 'Pagado' (`esCondonada` es un rotulo), y la
// version B la contaba en "Llevas N cuotas pagadas" y la pintaba de verde en la barra: con 5 condonadas
// decia 12 pagadas donde entraron 7. Ahora se cuentan aparte ("7 cuotas pagadas y 5 condonadas"), van en
// gris en la barra y en su leyenda, y el avance dice cuantos intereses se condonaron. Era la regla de
// 4.1.6, que la version B perdio al reescribir el bloque.
//
// ── PRESTAMO CONGELADO EN LA VERSION B (2026-12-13, maqueta aprobada por el PO) ──
// Congelado, la version B apagaba la barra, «Si sigues» y «Tus proximas cuotas», y en solo intereses
// tambien las cifras: el recibo se veia como el viejo. Ahora: una franja «Prestamo congelado» bajo la
// cifra (en el lugar de la del Paz y salvo; sustituye la nota del final), que en solo intereses dice
// cuanto vuelve a costar cada periodo al descongelar; la barra vuelve, con las cuotas que el
// congelamiento dejo sin generar rayadas («N en pausa hasta que se descongele»; en solo intereses, una
// cola rayada); y la cuota de cierre dice sus dias, no «cuota 8 de 14». «Si sigues» y «Tus proximas
// cuotas» siguen fuera: congelado no hay cuotas por delante.
//
// ── POR QUE NO ALCANZABAN LOS RECIBOS QUE YA EXISTIAN ────────────────────────
// `generateReciboAbono` describe UN abono y `generateRecibo` el pago de UNA cuota. Y nada en
// el esquema ata los movimientos de un mismo cobro: `payments` no tiene columna de
// correlacion, el id `-ab-` no existe si el cobro fue solo de mora, y agrupar por fecha
// fusionaria dos cobros del mismo dia. Por eso la correlacion se pasa como parametro, desde
// quien acaba de ejecutarla.
//
// ── DE DONDE SALEN LOS DATOS (regla que no se negocia) ───────────────────────
// De `cobro.pasos`, que es `estado.hechos` del orquestador: lo que EFECTIVAMENTE se aplico.
// NUNCA de `plan.pasos`. Si un paso falla, un recibo armado desde el plan declara dinero que no
// se registro (Bug #45). Coherente con eso, `_doCobroCascada` solo llama aqui cuando la cadena
// entera tuvo exito. Lo que queda por pagar sale de las filas PERSISTIDAS y recargadas tras el
// cobro: si un abono regenero el cronograma, esto ya refleja el nuevo. El saldo es `saldoConCaja`,
// nunca el del motor (doctrina v2.3.0: el papel no puede contradecir a la app).

import { fmt, fmtUSD } from '../core/format.js';
import { nowStr } from '../core/ui.js';
import { saldoConCaja, esDiario, pendCuota, condonadoDe, esCondonada, congeladoAbierto, congelamientosDe, cierreDeCuota, pendienteDeCuota, imputarCobros, computeLiquidacion,
         tasaDelPeriodo } from '../core/dominio.js';
import { esAbono } from '../core/ids.js';
import { opModalidad } from '../core/operacion.js';
import { nombrePdf, montoArchivo, prestamoArchivo } from './nombres.js';
import { rbCss, rbPaleta, rbCabecera, rbLarga, rbMedia, rbCorta, rbEsc, rbCampoValido, rbPlural, rbPrimerNombre, rbIniciales,
         rbMoneda, rbTarjeta, rbRejilla, rbEmitir, rbBarraCuotas, rbBarraCss, rbLeyenda, RB_ICONO_OK, RB_ICONO_TIP, RB_ICONO_PAUSA, RB_MARCO_ABRE, RB_MARCO_CIERRA, rbPazYSalvo, RB_PAZ_CSS } from './recibo-estilo.js';

// `cobro` = { fecha, pasos, pre, observaciones }
//   - pasos: los del orquestador ya aplicados. Cada uno trae `obligacionCOP` (deuda
//     extinguida), `cajaCOP` (pesos reales que entraron), `interes` y `capital`; los `partial`
//     ademas `payId`, `cuotaN`, `fechaPago`, `salda` y `restanteCuota`, y en USD el
//     `obligacionUSD` exacto.
//   - pre: snapshot ANTERIOR al cobro (`_snapshotAbono` / `previoCobro`): `saldoCaja`, y `cuota` +
//     `cuotaN` (la proxima de antes), para el "antes $X" de la proxima cuota cuando un abono la regenero.
// 2 variantes: RECIBO (credito con saldo vivo) y PAZ Y SALVO (el cobro lo salda).
// Hasta cuantas cuotas vencidas la tabla viaja con el pie (ver el cierre, abajo): una tabla mas larga se parte.
export const RC_VENCIDAS_EN_CIERRE = 8;

export function generateReciboCobro(loan, allPays, cobro, opts) {
  cobro = cobro || {}; opts = opts || {};
  if (!loan) return;
  // Un credito de interes diario no pasa por la cascada: su comprobante es el del CORTE.
  if (esDiario(loan)) return;
  var pasos = (cobro.pasos || []).filter(Boolean);
  // Sin movimientos aplicados no hay nada que certificar.
  if (!pasos.length) return;

  var C = rbPaleta(document.documentElement.getAttribute('data-theme') === 'dark');
  var mon = rbMoneda(loan), uni = mon.uni, fmtUni = mon.fmtUni, money = mon.money, esUSD = mon.esUSD;
  var pre = cobro.pre || {};
  var esIndef = loan.modalidad === 'Intereses';
  // Un prestamo de UNA sola cuota (Pago unico, Prestamo sin interes) no tiene "cuotas": se nombra por
  // lo que se pacto, un pago unico (decision del PO, 2026-12-11).
  var unaCuota = loan.modalidad === 'Prestamo' || loan.modalidad === 'Pago Unico';
  var fechaCobro = cobro.fecha || nowStr();
  var emision = nowStr();
  var anio = String(fechaCobro).slice(0, 4);
  // Cuantas cuotas tiene el prestamo: "cuota 5 de 14". Sin plazo fijo (solo intereses) o de una sola cuota, no se dice.
  var totalCuotas = (esIndef || unaCuota) ? 0 : (+loan.plazoMeses || 0);
  var deM = totalCuotas > 1 ? ' de ' + totalCuotas : '';

  // CAJA: los pesos que entraron de verdad (doctrina CAJA vs OBLIGACION). El orquestador
  // reparte la caja entre los pasos y el ultimo absorbe el residuo: la suma es EXACTAMENTE lo
  // que el usuario declaro haber recibido.
  var cajaCOP = pasos.reduce(function(s, p){ return s + Math.round(p.cajaCOP || 0); }, 0);
  var oblUSD = esUSD ? pasos.reduce(function(s, p){ return s + (+p.obligacionUSD || 0); }, 0) : 0;
  // USD protagonista: el cliente entrego dolares y esa es la cifra que reconoce.
  var recibidoTxt = esUSD ? fmtUSD(oblUSD) : fmt(cajaCOP);

  // ── Estado del credito DESPUES (datos ya persistidos y recargados) ─────────
  var lp = (allPays || []).filter(function(p){ return String(p.prestamoId) === String(loan.id); });
  var regs = lp.filter(function(p){ return !esAbono(p); }).sort(function(a, b){ return a.cuotaN - b.cuotaN; });
  var porId = {}; regs.forEach(function(p){ porId[p.id] = p; });
  var saldoDespues = saldoConCaja(loan, lp);
  var esPazYSalvo = saldoDespues <= 0 || loan.estado === 'Finalizado';
  // Un "PAZ Y SALVO" con saldo > 0 seria un documento que se contradice a si mismo.
  if (esPazYSalvo) saldoDespues = 0;
  var saldoAntes = (pre.saldoCaja != null) ? pre.saldoCaja : ((pre.saldo != null) ? pre.saldo : saldoDespues);
  var pend = regs.filter(function(p){ return p.estadoPago === 'Pendiente'; });
  var vencidas = regs.filter(function(p){ return p.estadoPago === 'En Mora' && pendCuota(p) > 0; })
    .sort(function(a, b){ return String(a.fechaPago).localeCompare(String(b.fechaPago)) || a.cuotaN - b.cuotaN; });
  // Congelado (post-4.1.6): mientras siga congelado no corren intereses ni nacen cuotas, asi que el
  // recibo no puede decir que cada mes se pagan intereses ni sumar las cuotas que quedan como si
  // fueran toda la deuda (en C+I solo queda la de cierre: el capital no vive en ninguna cuota).
  var cong = congeladoAbierto(loan);
  // Una fecha de otro anio lo lleva escrito.
  function fechaV(f){ return f ? (String(f).slice(0, 4) !== anio ? rbLarga(f) : rbMedia(f)) : ''; }
  // La fecha de una cuota contra el dia del pago: el boton "Pagó" tambien salda cuotas que aun no
  // vencen, y decir "venció" de una cuota pagada a tiempo seria acusar un atraso que no existe.
  function cuandoDe(f){ return !f ? '' : (String(f).slice(0, 10) < String(fechaCobro) ? 'venció el ' : 'vence el ') + fechaV(f); }
  function diasDe(f){ return Math.round((new Date(String(fechaCobro) + 'T12:00:00') - new Date(String(f).slice(0, 10) + 'T12:00:00')) / 86400000); }

  // ── 2. COMO SE APLICO TU PAGO: una fila por movimiento ─────────────────────
  // Los importes van en la MONEDA VISIBLE y con su clase (`r-i` interes vencido, `r-m` interes del
  // mes, `r-k` capital de una cuota vencida, `r-a` abono): la prueba los suma y exige que el papel
  // cuadre con la obligacion realmente extinguida. El capital de cada fila se ANCLA a su total
  // (capital = obligacion - interes, doctrina v1.18.0): absorbe el residuo de redondeo de las
  // filas legacy (Bug #43) y en USD no se pierde el centavo (Bug #31).
  // Que logra un abono a capital. Solo habla de los intereses que vienen donde los hay: un prestamo sin
  // interes o de ganancia pactada no los tiene, congelado no corren y, si quedo saldado, ya no viene ninguno.
  var subAbono = esPazYSalvo ? 'salda el capital que quedaba'
    : (unaCuota || !((+loan.tasaMensual || 0) > 0)) ? 'baja tu saldo'
    : cong ? 'baja tu saldo y, cuando se descongele, los intereses' : 'baja tu saldo y los intereses que vienen';
  var filas = pasos.map(function(p){
    var t = uni(p.obligacionCOP);
    if (p.tipo === 'abono') return { c: 'Abono a capital', sub: subAbono, cuando: '', i: 0, k: t, ci: '', ck: 'r-a' };
    var fila = p.payId ? porId[p.payId] : null;
    var fecha = p.fechaPago || (fila && fila.fechaPago) || '';
    var n = fila ? fila.cuotaN : p.cuotaN;
    // El interes del PERIODO EN CURSO: la cuota NO vencio, se pago por adelantado (Bug #61: una
    // prueba real declaraba atrasada una cuota del 19 en un cobro del 3).
    if (p.esInteresMes) return { c: 'Interés de la cuota ' + n, sub: '', cuando: fecha ? 'vence el ' + fechaV(fecha) + ' · por adelantado' : 'por adelantado',
      i: t, k: 0, ci: 'r-m', ck: '' };
    var x = Math.min(t, uni(p.interes));
    // Lo que falta sale de la fila persistida, no de `restanteCuota`, que se calcula al PLANEAR:
    // si despues un abono regenera el cronograma esa cifra deja de ser cierta.
    var falta = fila ? pendCuota(fila) : Math.max(0, p.restanteCuota || 0);
    // Una cuota que se salda y que antes se condono en parte vale menos que su cuota: sin decirlo,
    // parece un error (post-4.1.6, primera condonacion con monto en produccion).
    var cond = fila ? condonadoDe(fila) : 0;
    // Una cuota cuyo interes ya habia cubierto un pago anterior: todo este pago fue a capital, y sin
    // decirlo la fila parece haberle perdonado los intereses.
    var yaInt = (x === 0 && cond === 0 && fila && fila.interesPeriodo > 0) ? 'sus intereses ya estaban pagados' : '';
    var sub = [(!p.salda && falta > 0) ? 'te faltan ' + money(falta) : '', cond > 0 ? money(cond) + ' de intereses se condonaron' : '', yaInt].filter(Boolean).join(' · ');
    return { c: unaCuota ? 'Pago único' + (p.salda ? ' · saldado' : ' · en parte') : 'Cuota ' + n + (p.salda ? ' · saldada' : ' · en parte'), sub: sub, cuando: cuandoDe(fecha),
      i: x, k: Math.max(0, t - x), ci: 'r-i', ck: 'r-k' };
  });
  // Una columna que ninguna fila usa no se imprime (en solo intereses no hay capital).
  var conI = filas.some(function(f){ return f.i > 0; }), conK = filas.some(function(f){ return f.k > 0; });
  var guion = '<span class="muted">—</span>';
  function celda(v, cls){ return '<td class="n">' + (v > 0 ? '<span class="' + cls + '">' + fmtUni(v) + '</span>' : guion) + '</td>'; }
  var aplicacionHTML = '<div class="r-sec"><div class="r-sec-t">Cómo se aplicó tu pago' +
    (pasos.length > 1 && conI && conK ? ' · primero lo vencido, luego el capital' : '') + '</div>' +
    (conI && conK ? '<div class="r-sec-d">Los intereses pagan el uso del dinero en el periodo; el capital es lo que baja tu deuda.</div>' : '') +
    '<table class="r-t"><thead><tr><th>Concepto</th><th></th>' + (conI ? '<th class="n">Intereses</th>' : '') + (conK ? '<th class="n">Capital</th>' : '') + '</tr></thead><tbody>' +
    filas.map(function(f){
      return '<tr><td>' + f.c + (f.sub ? '<span class="rc-sub">' + f.sub + '</span>' : '') + '</td><td class="muted">' + f.cuando + '</td>' +
        (conI ? celda(f.i, f.ci) : '') + (conK ? celda(f.k, f.ck) : '') + '</tr>';
    }).join('') + '</tbody></table></div>';

  // ── PAZ Y SALVO: la misma franja del de una liquidacion, con el prestamo que se cancelo ──────
  var pazHTML = esPazYSalvo ? rbPazYSalvo(loan, esUSD ? fmtUSD(loan.montoOrigen) : fmt(loan.montoOrigen), opModalidad(loan.modalidad)) : '';
  // CONGELADO: la franja en el lugar de la del Paz y salvo (nunca van juntas). En solo intereses dice cuanto
  // vuelve a costar cada periodo sobre el capital de hoy (la regla de la Propuesta de abono).
  var congH = esPazYSalvo ? null : congeladoAbierto(loan), hieloHTML = '';
  if (congH) {
    var rH = !esDiario(loan) && loan.modalidad === 'Intereses' ? tasaDelPeriodo((+loan.tasaMensual || 0) / 100, loan.frecuencia || 'Mensual') : 0;
    var alH = loan.frecuencia === 'Semanal' ? 'a la semana' : loan.frecuencia === 'Quincenal' ? 'a la quincena' : 'al mes';
    var interesH = rH > 0 ? Math.round(saldoDespues * rH) : 0;
    hieloHTML = '<div class="r-hielo">' + RB_ICONO_PAUSA + '<div><span class="r-hielo-t">PRÉSTAMO CONGELADO</span> desde el <b>' + rbLarga(congH.desde) +
      '</b>: no corren intereses ni se generan cuotas.' +
      (interesH > 0 ? ' Al descongelarlo vuelven a correr: <b>' + money(interesH) + ' ' + alH + '</b> sobre tu capital de hoy.' : '') + '</div></div>';
  }

  // ── 3-4. ASI QUEDO TU CREDITO y LO QUE ESTA VENCIDO ────────────────────────
  var secciones = [], vencidoHTML = '';
  // CSS que solo algunos recibos usan: se emite solo si hace falta (las lineas base de los demas no se mueven).
  var cssExtra = !hieloHTML ? [] : [
    '.r-hielo{margin-top:9px;display:flex;gap:10px;align-items:flex-start;padding:7px 16px;border-radius:14px;border:1px solid ' + C.blueBd + ';background:var(--r-blue-bg);font-size:12px;line-height:1.45;color:var(--r-text-2)}',
    '.r-hielo svg{color:var(--r-blue);flex:none;margin-top:1px}',
    '.r-hielo-t{font-weight:700;letter-spacing:.06em;color:var(--r-blue)}',
    '.r-hielo b{color:var(--r-text);font-weight:600}',
    '.rc-avance .r-av{margin:5px 0 6px}', '.r-dos{grid-template-columns:1fr 1.3fr}'];
  if (!esPazYSalvo) {
    var prox = pend[0] || null;
    // Lo vencido es la suma de sus filas de "Lo que esta vencido", cada una ya convertida (mon.sumaU).
    var moraU = mon.sumaU(vencidas.map(pendCuota)), proxU = prox ? uni(pendCuota(prox)) : 0;
    // Lo que queda (vencidas y por vencer, desde las filas persistidas). El total es la SUMA de lo que
    // falta de cada cuota ya convertida (4.1.4), igual que la Propuesta (cascada J).
    var porPagar = regs.filter(function(p){ return p.estadoPago !== 'Pagado' && pendCuota(p) > 0; });
    var totalFaltaU = mon.sumaU(porPagar.map(pendCuota));

    var capU = uni(saldoDespues);
    // En dolares, si todo lo que falta ya vencio y es solo capital, ese capital es la suma de "Lo que esta vencido"
    // (cada fila ya convertida): el saldo convertido aparte diferia un centavo, y la tarjeta llegaba a decir
    // "+ intereses USD $0.01" sin que quedara ninguno (2026-12-23). Solo el redondeo: un centavo por fila.
    if (esUSD && porPagar.length === vencidas.length && !porPagar.some(function(p){ return pendienteDeCuota(p).interes > 0; }) &&
        Math.abs(totalFaltaU - capU) <= vencidas.length) capU = totalFaltaU;
    var capTxt = fmtUni(capU);
    // Lo que falta, partido en capital + intereses. El capital es el MISMO "Capital pendiente" del papel
    // (`saldoConCaja`) y los intereses, lo demas: asi suman el total y el capital no difiere del de las otras
    // tarjetas (sumar los intereses de 19 cuotas en dolares, cada una redondeada, lo corria 7 centavos). Si las
    // cuotas no contienen ese capital (difieren mas que el redondeo de sus filas), se parte fila por fila.
    var capFilasU = totalFaltaU - Math.min(totalFaltaU, mon.sumaU(porPagar.map(function(p){ return Math.min(pendCuota(p), pendienteDeCuota(p).interes); })));
    var capFutU = (capU <= totalFaltaU && Math.abs(capFilasU - capU) <= porPagar.length + 1) ? capU : capFilasU;
    var intFutU = totalFaltaU - capFutU;
    var ultima = porPagar.length ? porPagar[porPagar.length - 1] : null;
    // Lo que bajo el capital con este pago = la suma de la columna Capital de la tabla de arriba (el papel
    // no se contradice ni por un centavo).
    var bajoU = filas.reduce(function(a, f){ return a + f.k; }, 0);

    var tar = [];
    var cardProx = null;
    if (prox) {
      var abProx = Math.round(prox.partialPaid || 0);
      var cierreProx = cong ? cierreDeCuota(loan, prox.cuotaN) : null;
      var esCierre = !!cierreProx;
      // "antes": si un abono de este cobro regenero la cuota, lo que valia antes (`pre.cuota`). Solo de la
      // MISMA cuota: si el pago salda la proxima, la que sigue es otra (la de cierre, una transitoria) y su
      // "antes" seria el valor de la que se acaba de pagar (2026-12-11). Un `pre` sin `cuotaN` (llamador
      // viejo) solo lo dice si hubo un abono, que es lo unico que regenera cuotas.
      var mismaCuota = pre.cuotaN != null ? +pre.cuotaN === +prox.cuotaN : pasos.some(function(p){ return p.tipo === 'abono'; });
      var antesCuota = (mismaCuota && abProx === 0 && pre.cuota && uni(pre.cuota) !== uni(prox.cuotaTotal)) ? 'antes ' + money(pre.cuota) : '';
      cardProx = { l: esCierre ? 'Tu cuota de cierre' : 'Tu próxima cuota', v: fmtUni(proxU),
        // La de cierre no dice «cuota 8 de 14» (no es una cuota del plazo): dice sus dias.
        s: [(unaCuota || esCierre ? '' : 'cuota ' + prox.cuotaN + deM + ' · ') + 'vence el ' + rbCorta(prox.fechaPago, anio),
            esCierre ? (cierreProx.dias > 0 ? rbPlural(cierreProx.dias, 'día', 'días') + ' de interés antes de congelar' : 'los días de interés antes de congelar') : '',
            abProx > 0 ? 'ya abonaste ' + money(abProx) + ' de ' + money(prox.cuotaTotal) : '', antesCuota].filter(Boolean).join(' · ') };
    }
    // "Si sigues con tus cuotas": lo que falta de cada cuota, con sus intereses (2026-12-11: el rotulo dice
    // que no es el capital). No va en `Intereses` (sus cuotas son de puro interes y el capital vence fuera
    // de ellas: la suma anunciaria MENOS deuda de la que hay) ni congelado (solo queda la de cierre). Un
    // prestamo de una sola cuota no tiene "cuotas": lo que falta es para terminar el prestamo.
    var cardTotal = (!esIndef && !cong && totalFaltaU > 0)
      ? (unaCuota ? { l: 'Te falta por pagar', v: fmtUni(totalFaltaU), s: 'para terminar tu préstamo' }
                  : { l: 'Si sigues con tus cuotas', v: fmtUni(totalFaltaU),
                      s: [intFutU > 0 ? 'capital ' + fmtUni(capFutU) + ' + intereses ' + fmtUni(intFutU) : 'solo capital',
                          porPagar.length > 1 && ultima ? rbPlural(porPagar.length, 'cuota', 'cuotas') + ', la última el ' + rbCorta(ultima.fechaPago, anio) : ''].filter(Boolean).join(' · ') })
      : null;
    // "Para cancelar todo hoy": la cifra de "Liquidar deuda" SIN el interes de la proxima cuota (eso lo
    // decide el acreedor al liquidar) y CON el de una cuota que venza hoy. Vale hasta la vispera de la
    // proxima (`valeHasta`, 2026-12-17): ese dia su interes ya se suma. Lo vencido va tal como se imprime y el resto se convierte una vez
    // (la regla del recibo general). No en un prestamo de una sola cuota: su ganancia es pactada.
    var cardLiq = null;
    if (!unaCuota) {
      var liq = computeLiquidacion(loan, lp, {});
      var moraCOP = vencidas.reduce(function(a, p){ return a + pendCuota(p); }, 0);
      var liqU = moraU + uni(Math.max(0, liq.total - moraCOP));
      var vale = liq.valeHasta;
      // DE QUE ESTA HECHA la cifra (2026-12-17, pedido del PO: con el interes de la cuota adelantado era MENOR
      // que el "Capital pendiente" del mismo papel y decia "solo tu capital pendiente"). Parte del capital que
      // el papel imprime (`capU`), que ya trae el que va dentro de las cuotas vencidas: de ellas solo se suman
      // sus INTERESES ("y lo vencido" lo contaba dos veces). Y resta lo que este o un pago anterior adelanto de
      // los intereses de una cuota por vencer.
      var hoyN = (liq.cuotasHoy || []).map(function(c){ return +c.cuotaN; });
      var deHoy = pend.filter(function(p){ return hoyN.indexOf(+p.cuotaN) !== -1; });
      var sumaInt = function(ps){ return ps.reduce(function(a, p){ return a + pendienteDeCuota(p).interes; }, 0); };
      var adelantos = pend.filter(function(p){ return hoyN.indexOf(+p.cuotaN) === -1; })
        .map(function(p){ return { p: p, x: imputarCobros(p).totales.interes }; }).filter(function(a){ return a.x > 0; });
      var partes = ['tu capital pendiente', sumaInt(vencidas) > 0 ? 'los intereses vencidos' : '',
        (liq.cargaPendiente > 0 || liq.moraConsolidada > 0) ? 'los intereses ya causados' : '',
        sumaInt(deHoy) > 0 ? 'el interés de la cuota que vence hoy' : ''].filter(Boolean);
      // SOLO capital: es la cifra de "Capital pendiente", no lo vencido mas el resto convertidos cada uno por su
      // lado (en dolares diferian un centavo bajo "solo tu capital pendiente", 2026-12-23). Solo el REDONDEO: una
      // diferencia mayor seria un error y no se esconde. Si todo lo que falta ya vencio, manda la suma de esas filas.
      if (partes.length === 1 && !adelantos.length && liq.total > moraCOP && Math.abs(liqU - capU) <= vencidas.length + 1) liqU = capU;
      var ahorroU = cardTotal ? Math.max(0, totalFaltaU - liqU) : 0;
      // Con capital y nada mas, el adelanto es la resta de las dos cifras impresas: la cuenta cierra a la vista.
      var adelU = !adelantos.length ? 0 : partes.length === 1 ? Math.max(0, capU - liqU)
        : uni(adelantos.reduce(function(s, a){ return s + a.x; }, 0));
      var queEs = partes.length === 1 ? (adelU > 0 ? '' : 'solo ') + partes[0] : partes.slice(0, -1).join(', ') + ' y ' + partes[partes.length - 1];
      if (adelU > 0) queEs += (partes.length > 1 ? ',' : '') + ' menos los ' + fmtUni(adelU) + ' que ya adelantaste' +
        (adelantos.length !== 1 ? '' : cierreDeCuota(loan, adelantos[0].p.cuotaN) ? ' de tu cuota de cierre' : ' de la cuota ' + adelantos[0].p.cuotaN);
      // Esa tarjeta explica mas que sus vecinas: mas ancha, y el avance un poco mas junto, para que el recibo mas
      // cargado (cuatro movimientos en un cobro) siga en UNA hoja.
      if (adelU > 0) cssExtra = cssExtra.concat(['.r-tres{grid-template-columns:1fr 1.05fr 1.35fr}', '.rc-av-cif{margin-top:6px;padding-top:5px}']);
      if (liqU > 0) cardLiq = { l: 'Para cancelar todo hoy', v: fmtUni(liqU),
        s: [queEs, ahorroU > 0 ? 'pagarías ' + fmtUni(ahorroU) + ' menos que si sigues con tus cuotas' : '',
            !vale ? '' : String(vale) === String(nowStr()) ? 'vale solo por hoy' : 'vale hasta el ' + rbCorta(vale, anio)].filter(Boolean).join(' · ') };
    }
    if (cardProx && cardTotal && cardProx.v === cardTotal.v && vencidas.length === 0) {
      // Una sola cuota y nada vencido: el total y el proximo pago son el MISMO numero, una tarjeta.
      tar.push({ l: 'Te falta un solo pago', v: cardProx.v, s: cardProx.s });
    } else {
      if (cardProx) tar.push(cardProx);
      if (cardTotal) tar.push(cardTotal);
    }
    if (cardLiq) tar.push(cardLiq);
    // Ninguna tarjeta repite una cifra que otra ya muestra (en un prestamo sin intereses que cobrar,
    // cancelar hoy ES lo que falta).
    tar = tar.filter(function(t, i){ return !tar.slice(0, i).some(function(u){ return u.v === t.v; }); });

    // ── Avance de tu prestamo ──
    // Una cuota condonada (el perdon la salda sin dinero) NO es una cuota pagada (Bug #105).
    var pagadas = regs.filter(function(p){ return p.estadoPago === 'Pagado' && !esCondonada(p); }).length;
    var nCond = regs.filter(esCondonada).length;
    var condTot = regs.reduce(function(a, p){ return a + condonadoDe(p); }, 0);
    var porVenir = pend.filter(function(p){ return !prox || p.cuotaN !== prox.cuotaN; }).length;
    // Congelado con plazo: las cuotas que el congelamiento dejo sin generar y que vuelven al descongelar (en
    // C+I el plazo suma las cuotas de cierre). Sin plazo (solo intereses), la barra termina en una cola rayada.
    var nCierres = congelamientosDe(loan).filter(function(c){ return !c.perdona && Math.round(+c.interes || 0) > 0; }).length;
    var enPausa = (cong && !esIndef && !unaCuota) ? Math.max(0, (+loan.plazoMeses || 0) + nCierres - regs.length) : 0;
    var prestU = esUSD ? Math.round((+loan.montoOrigen || 0) * 100) : Math.round(+loan.montoOrigen || 0);
    var devU = Math.max(0, prestU - capU), pct = prestU > 0 ? Math.round(devU / prestU * 100) : 0;
    var devueltoTxt = 'has devuelto <b>' + fmtUni(devU) + '</b> de los <b>' + fmtUni(prestU) + '</b> que te prestamos (' + pct + ' %).';
    // Sin el acumulado de intereses pagados (decision del PO, post-4.3.2): solo el capital.
    var cifras = [bajoU > 0 ? '<div><span>Este pago bajó tu capital en</span><b>' + fmtUni(bajoU) + '</b></div>' : '',
                  '<div><span>Capital pendiente</span><b>' + capTxt + '</b></div>',
                  // Lo condonado por acuerdo (no entro dinero y ya no se debe).
                  condTot > 0 ? '<div><span>Intereses condonados por acuerdo</span><b>' + money(condTot) + '</b></div>' : ''].filter(Boolean);
    // Congelado SI hay barra (tambien en solo intereses, que sin congelar no la lleva: plazo indefinido).
    var barra = !unaCuota && regs.length > 1 && (cong || !esIndef);
    var colaH = !!(barra && cong && esIndef);
    if (barra && (nCond || enPausa || colaH)) cssExtra = cssExtra.concat(rbBarraCss(C, { condonadas: nCond > 0, pausa: enPausa > 0 || colaH }));
    var avanceHTML = '<div class="r-sec"><div class="r-sec-t">Avance de tu préstamo</div><div class="r-tar rc-avance">' +
      '<div class="rc-av-fr">' + (esIndef
        // Solo intereses: el capital se devuelve al final, asi que "0 % devuelto" no informaria nada. Congelado
        // no se dice que cada cuota paga intereses (no corren); la cifra del capital esta en las tarjetas.
        ? 'Llevas <b>' + rbPlural(pagadas, 'cuota pagada', 'cuotas pagadas') + '</b>' +
          (nCond ? ' y <b>' + rbPlural(nCond, 'condonada', 'condonadas') + '</b> por acuerdo' : '') + '. En este préstamo ' +
          (cong ? 'el capital se devuelve al final.' : 'cada cuota paga los intereses del periodo y el capital se devuelve al final.')
        : unaCuota ? 'Has ' + devueltoTxt.slice(4)
        : 'Llevas <b>' + pagadas + (totalCuotas > 1 ? ' de ' + totalCuotas : '') + ' cuotas</b> pagadas' +
          (nCond ? ', <b>' + rbPlural(nCond, 'condonada', 'condonadas') + '</b> por acuerdo,' : '') + ' y ' + devueltoTxt) + '</div>' +
      // Congelado, las cuotas que se quitaron van rayadas al final (o una cola, sin plazo).
      (barra ? rbBarraCuotas(regs, prox ? prox.cuotaN : null, { condonadas: true, pausa: enPausa, cola: colaH }) +
        '<div class="r-av-ley">' + [rbLeyenda('green-2', rbPlural(pagadas, 'pagada', 'pagadas')),
          nCond ? rbLeyenda('muted', rbPlural(nCond, 'condonada', 'condonadas')) : '',
          vencidas.length ? rbLeyenda('red-2', rbPlural(vencidas.length, 'vencida', 'vencidas')) : '',
          prox ? rbLeyenda('blue', esCierre ? 'la de cierre' : 'la próxima') : '', porVenir && !cong ? rbLeyenda('bd-2', porVenir + ' por venir') : '',
          enPausa ? '<span><i class="pz"></i>' + enPausa + ' en pausa hasta que se descongele</span>' : '',
          colaH ? '<span><i class="pz"></i>congelado desde el ' + rbCorta(cong.desde, anio) + '</span>' : ''].filter(Boolean).join('') + '</div>' : '') +
      '<div class="rc-av-cif">' + cifras.join('') + '</div></div></div>';

    // ── Tus proximas cuotas: las tres siguientes, solo sin nada vencido y en plazo fijo. VALOR DE LA CUOTA
    // es la cuota entera (columnas universales); lo ya abonado va como sub-linea. ──
    var proxHTML = '';
    if (!esIndef && !cong && !unaCuota && pend.length > 1 && vencidas.length === 0) {
      var tres = pend.slice(0, 3).map(function(p){
        var vu = uni(p.cuotaTotal), iu = Math.min(vu, uni(p.interesPeriodo));
        return { p: p, v: vu, i: iu, k: vu - iu };
      });
      // "Cada cuota paga menos intereses" solo si es verdad en las que se muestran (una transitoria o una
      // carga de unificacion lo rompen).
      var baja = tres.every(function(f, i){ return i === 0 || (f.i <= tres[i - 1].i && f.k >= tres[i - 1].k); }) && tres[0].i > tres[tres.length - 1].i;
      proxHTML = '<div class="r-sec"><div class="r-sec-t">Tus próximas cuotas' + (baja ? '<span class="rc-sec-dd"> · ' + (loan.frecuencia === 'Mensual' ? 'cada mes' : 'en cada cuota') + ' pagas menos intereses y abonas más a tu capital</span>' : '') + '</div>' +
        '<table class="r-t"><thead><tr><th>Cuota</th><th>Vence</th><th class="n">Intereses</th><th class="n">Capital</th><th class="n">Valor de la cuota</th></tr></thead><tbody>' +
        tres.map(function(f, i){
          var ab = Math.round(f.p.partialPaid || 0);
          return '<tr><td>' + f.p.cuotaN + deM + (i === 0 ? ' <span class="chip prox">la próxima</span>' : '') +
            (ab > 0 ? '<span class="rc-sub">ya abonaste ' + money(ab) + '</span>' : '') + '</td><td>' + rbCorta(f.p.fechaPago, anio) +
            '</td><td class="n">' + fmtUni(f.i) + '</td><td class="n">' + fmtUni(f.k) + '</td><td class="n"><b>' + fmtUni(f.v) + '</b></td></tr>';
        }).join('') + '</tbody></table>' +
        (pend.length > 3 ? '<div class="r-sec-d rc-despues">' + (pend.length === 4 ? 'Después sigue 1 cuota, que' : 'Después siguen ' + (pend.length - 3) + ' cuotas; la última') +
          ' vence el ' + rbLarga(pend[pend.length - 1].fechaPago) + '.</div>' : '') + '</div>';
    }

    var notas = '';
    // El pago saldo todo lo vencido: dicho en verde. "Habia mora" = el cobro aplico dinero a cuotas vencidas.
    // "Quedaste al dia" solo si el pago tenia algo VENCIDO que saldar (una cuota pagada a tiempo no).
    var habiaMora = pasos.some(function(p){ var f = p.fechaPago || (p.payId && porId[p.payId] ? porId[p.payId].fechaPago : '');
      return p.tipo === 'partial' && !p.esInteresMes && f && String(f).slice(0, 10) < String(fechaCobro); });
    if (habiaMora && vencidas.length === 0) notas += '<div class="r-tip verde">' + RB_ICONO_OK + '<span><b>Quedaste al día:</b> este pago saldó todo lo vencido.</span></div>';
    // La puntualidad, cuando el pago salda UNA cuota (lo que decia el recibo viejo del boton "Pagó").
    var p0 = pasos.length === 1 && pasos[0].tipo === 'partial' && pasos[0].salda && !pasos[0].esInteresMes ? pasos[0] : null;
    var f0 = p0 ? (p0.fechaPago || (porId[p0.payId] ? porId[p0.payId].fechaPago : '')) : '';
    if (f0) {
      var d0 = diasDe(f0);
      if (d0 < 0) notas += '<div class="r-tip verde">' + RB_ICONO_OK + '<span><b>Pagaste ' + rbPlural(-d0, 'día', 'días') + ' antes</b> del vencimiento. ¡Gracias por tu cumplimiento!</span></div>';
      else if (d0 === 0) notas += '<div class="r-tip verde">' + RB_ICONO_OK + '<span><b>Pagaste a tiempo.</b> ¡Gracias por tu cumplimiento!</span></div>';
      else notas += '<div class="r-tip">' + RB_ICONO_TIP + '<span>Este pago llegó con <b>' + rbPlural(d0, 'día', 'días') + ' de retraso</b>. Procura pagar a tiempo para evitar inconvenientes.</span></div>';
    }
    if (vencidas.length && unaCuota) notas += '<div class="r-tip ambar">' + RB_ICONO_TIP + '<span>Te faltan <b>' + fmtUni(moraU) + '</b> para <b>terminar de pagar tu préstamo</b>.</span></div>';
    else if (vencidas.length) notas += '<div class="r-tip ambar">' + RB_ICONO_TIP + '<span>Para ponerte al día te faltan <b>' + fmtUni(moraU) + '</b> (' +
      rbPlural(vencidas.length, 'cuota vencida', 'cuotas vencidas') + ')' +
      // UNA sola cifra es "ponerte al día"; la otra dice que mas cubre (su fecha ya esta en la tarjeta).
      (prox ? '. Con <b>' + fmtUni(moraU + proxU) + '</b> pagas también ' + (String(prox.fechaPago) === emision ? 'la cuota que vence hoy.' : esCierre ? 'tu cuota de cierre.' : 'tu próxima cuota.')
            : (!esIndef && !cong ? '. Con ese pago <b>terminas de pagar tu préstamo</b>.' : '.')) + '</span></div>';
    // Congelado: lo dice la franja bajo la cifra (`hieloHTML`), no una nota aqui.
    secciones = [avanceHTML, '<div class="r-sec"><div class="r-sec-t">Lo que te falta por pagar</div>' +
      rbRejilla(tar.map(function(t){ return rbTarjeta('', t.l, t.v, t.s); })) + notas + '</div>', proxHTML].filter(Boolean);

    // Tabla "Lo que esta vencido" (post-4.1.6, decision del PO): SOLO las cuotas atrasadas, una
    // por fila. Si no cabe, sigue en la hoja siguiente con los titulos repetidos (`r-venc`).
    if (vencidas.length) {
      // UN formato de fecha en toda la tabla: si alguna fila es de otro anio, todas lo llevan.
      var conAnio = vencidas.some(function(p){ return String(p.fechaPago).slice(0, 4) !== anio; });
      vencidoHTML = '<div class="r-sec r-venc"><div class="r-sec-t">Lo que está vencido</div><table class="r-t"><thead><tr>' + (unaCuota ? '' : '<th>Cuota</th>') + '<th>Venció</th><th>Atraso</th><th class="n">Te falta</th></tr></thead><tbody>' +
        vencidas.map(function(p){
          var ab = Math.round(p.partialPaid || 0);
          return '<tr>' + (unaCuota ? '' : '<td>' + p.cuotaN + '</td>') + '<td>' + (conAnio ? rbLarga(p.fechaPago) : rbMedia(p.fechaPago)) + '</td><td>' +
            rbPlural(Math.max(0, diasDe(p.fechaPago)), 'día', 'días') + '</td><td class="n">' +
            (condonadoDe(p) > 0 ? '<span class="sub">se condonó ' + money(condonadoDe(p)) + '</span>' : '') +
            (ab > 0 ? '<span class="sub">ya abonaste ' + money(ab) + ' de ' + money(p.cuotaTotal) + '</span>' : '') + '<b>' + money(pendCuota(p)) + '</b></td></tr>';
        }).join('') +
        // Con una sola cuota vencida el total repetiria su cifra.
        (vencidas.length > 1 ? '<tr class="r-tot"><td colspan="' + (unaCuota ? 2 : 3) + '">Total vencido</td><td class="n">' + fmtUni(moraU) + '</td></tr>' : '') + '</tbody></table></div>';
      secciones.push(vencidoHTML);
    }
  }
  // El CIERRE del recibo (la ultima seccion, las observaciones y el pie) va junto: si no cabe al final de
  // la hoja pasa ENTERO a la siguiente, asi el pie nunca queda solo (la regla del cronograma, post-4.1.6).
  // Una tabla de lo vencido larga no entra al cierre: puede partirse y el pie sigue a sus ultimas filas.
  var cierreHTML = (secciones.length && !(vencidoHTML && vencidas.length > RC_VENCIDAS_EN_CIERRE)) ? secciones.pop() : '';

  // Que fue este pago, en una linea bajo la cifra protagonista ("Pago de tu cuota 4 de 14").
  var nsQ = [], nsP = [], nsI = [], conAbono = false;
  pasos.forEach(function(p){
    if (p.tipo === 'abono') { conAbono = true; return; }
    var n = p.payId && porId[p.payId] ? porId[p.payId].cuotaN : p.cuotaN;
    var lista = p.esInteresMes ? nsI : p.salda ? nsQ : nsP;
    if (n != null && lista.indexOf(+n) === -1) lista.push(+n);
  });
  [nsQ, nsP].forEach(function(ns){ ns.sort(function(a, b){ return a - b; }); });
  // "4", "2 y 3", "1 a 5" (seguidas) o "1, 3 y 4".
  function yLista(ns){
    if (ns.length > 2 && ns[ns.length - 1] - ns[0] === ns.length - 1) return ns[0] + ' a ' + ns[ns.length - 1];
    return ns.length === 1 ? String(ns[0]) : ns.slice(0, -1).join(', ') + ' y ' + ns[ns.length - 1];
  }
  // Las saldadas se PAGARON; la que quedo en parte solo recibio un abono (2026-12-17: decia "Pago de tus
  // cuotas 1, 2 y 3" con la 3 a medias).
  function deCuotas(verbo, ns, m){ return !ns.length ? '' : verbo + (ns.length === 1 ? ' tu cuota ' : ' tus cuotas ') + yLista(ns) + m; }
  var p1 = pasos.filter(function(p){ return p.tipo === 'partial' && !p.esInteresMes; });
  var queTxt = '';
  if (unaCuota && p1.length) queTxt = (p1[0].salda ? 'Pago' : 'Abono') + ' de tu préstamo de pago único';
  else if (nsQ.length || nsP.length) queTxt = [deCuotas('Pago de', nsQ, nsQ.length === 1 ? deM : ''),
    deCuotas(nsQ.length ? 'abono a' : 'Abono a', nsP, !nsQ.length && nsP.length === 1 ? deM : '')].filter(Boolean).join(' y ');
  else if (nsI.length) queTxt = 'Intereses de tu cuota ' + nsI[0] + deM + ' por adelantado';
  if (conAbono) queTxt = queTxt ? queTxt + ' y abono a capital' : 'Abono a capital';
  if (unaCuota && conAbono && !p1.length) queTxt = 'Abono a capital de tu préstamo de pago único';

  var obsHTML = rbCampoValido(cobro.observaciones) ? '<div class="r-obs"><b>Observaciones:</b> ' + rbEsc(String(cobro.observaciones).trim()) + '</div>' : '';

  var codigo = 'RC-' + rbIniciales(loan.nombre) + '-' + String(loan.id || '').slice(-3) + '-' + String(fechaCobro).slice(8, 10) + String(fechaCobro).slice(5, 7);
  var contacto = [rbCampoValido(loan.cedula) ? 'C.C. ' + rbEsc(String(loan.cedula).trim()) : '',
                  rbCampoValido(loan.telefono) ? 'Tel. ' + rbEsc(String(loan.telefono).trim()) : ''].filter(Boolean);
  var titulo = esPazYSalvo ? 'Paz y salvo' : 'Recibo de pago';
  var nombre1 = rbEsc(rbPrimerNombre(loan.nombre));

  var html = [
    '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>' + titulo + '</title><style>'
  ].concat(rbCss(C)).concat([
    '.r-t tr.r-tot td{border-bottom:0;font-weight:600;padding-top:7px}',
    '.r-t .muted{color:var(--r-muted)}',
    '.r-t .rc-sub{display:block;font-size:11.5px;color:var(--r-muted);font-weight:400}',
    '.r-sec.r-venc{break-inside:auto}',
    '.rc-final{break-inside:avoid}',
    '.rc-que{font-size:13px;color:var(--r-text-2);margin:-3px 0 4px}',
    '.r-sec-d{font-size:11.5px;color:var(--r-muted);margin:-3px 0 5px}',
    '.r-sec-d.rc-despues{margin:5px 0 0}',
    '.rc-sec-dd{font-weight:400;color:var(--r-muted);font-size:12px}',
    '.rc-avance{padding:10px 16px}',
    '.rc-av-fr{font-size:12.5px;color:var(--r-text-2);margin-bottom:2px}',
    '.rc-av-fr b{color:var(--r-text)}',
    '.rc-av-cif{display:flex;gap:28px;margin-top:8px;padding-top:7px;border-top:1px solid var(--r-bd)}',
    '.rc-av-cif span{display:block;font-size:11.5px;color:var(--r-muted)}',
    '.rc-av-cif b{font-size:15px;font-weight:600;letter-spacing:-.02em}',
    '.r-tip.verde{background:var(--r-green-bg);color:var(--r-green)}',
    '.r-tip.verde svg{color:var(--r-green)}',
    '.r-tip.ambar{background:var(--r-amber-bg);color:var(--r-amber)}',
    '.r-tip.ambar svg{color:var(--r-amber)}',
    '.r-tip.verde b,.r-tip.ambar b{color:inherit}',
    RB_PAZ_CSS,
    '.r-obs{margin-top:8px;font-size:12px;color:var(--r-muted)}'
  ]).concat(cssExtra).concat([
    '</style></head><body>' + RB_MARCO_ABRE,
    rbCabecera(esPazYSalvo ? 'Paz y salvo' : 'Recibo de pago', codigo, emision),
    '<div class="r-hero"><div class="r-hero-l"><small>Recibimos tu pago</small><div class="r-monto">' + recibidoTxt + '</div>' +
      (queTxt ? '<div class="rc-que">' + queTxt + '</div>' : ''),
    // 3.7.0 (decision del PO): un credito en dolares se imprime SOLO en dolares: el hero no lleva
    // "Equivalen a $X · TRM del dia". La caja en pesos sigue registrada en la app (doctrina CAJA vs OBLIGACION).
    '<div class="r-quien"><b>' + rbEsc(loan.nombre) + '</b> <span>· ' + contacto.concat([rbLarga(fechaCobro)]).join(' · ') + '</span></div></div>',
    '<div class="r-sello">' + RB_ICONO_OK + '</div></div>',
    // La franja del congelamiento va en el MISMO elemento que la del Paz y salvo (nunca van juntas): un
    // elemento mas en el arreglo agregaria un salto de linea a todos los recibos y moveria sus lineas base.
    pazHTML + hieloHTML, aplicacionHTML, secciones.join('\n'),
    '<div class="rc-final">' + cierreHTML + obsHTML + '<div class="r-pie"><div>' + (esPazYSalvo
        ? '<b>¡Felicidades, ' + nombre1 + '!</b>Este documento certifica que recibimos ' + recibidoTxt + ' el ' + rbLarga(fechaCobro) + ' y que tu crédito quedó cancelado en su totalidad.'
        : '<b>Gracias por tu pago, ' + nombre1 + '.</b>Este recibo certifica que recibimos ' + recibidoTxt + ' el ' + rbLarga(fechaCobro) + ' y cómo se aplicó a tu crédito.') +
      '</div><div class="r-pie-d">' + codigo + '<br>Generado por Cartera</div></div></div>',
    RB_MARCO_CIERRA + '</body></html>'
  ]).join('\n');

  // Punto 5 (post-4.0.0): `nombrePdf` arma el nombre (monto y fecha del cobro; el Paz y salvo, el prestamo).
  // 2026-12-11 (pedido del PO): antes del monto, las cuotas que el pago toco ("cuota 6", "cuotas 2 y 3",
  // "cuotas 4 a 6"). Un pago unico no tiene cuotas, y un abono a capital no toca ninguna.
  function cuotasArchivo(){
    if (unaCuota) return '';
    var ns = [];
    pasos.forEach(function(p){
      if (p.tipo !== 'partial') return;
      var n = p.payId && porId[p.payId] ? porId[p.payId].cuotaN : p.cuotaN;
      if (n != null && ns.indexOf(+n) === -1) ns.push(+n);
    });
    ns.sort(function(a, b){ return a - b; });
    if (!ns.length) return '';
    if (ns.length === 1) return 'cuota ' + ns[0];
    if (ns.length > 2 && ns[ns.length - 1] - ns[0] === ns.length - 1) return 'cuotas ' + ns[0] + ' a ' + ns[ns.length - 1];
    return 'cuotas ' + ns.slice(0, -1).join(', ') + ' y ' + ns[ns.length - 1];
  }
  rbEmitir(html, esPazYSalvo ? nombrePdf('pazYSalvo', loan.nombre, [prestamoArchivo(loan), fechaCobro])
                             : nombrePdf('reciboCobro', loan.nombre, [cuotasArchivo(), montoArchivo(esUSD ? oblUSD : cajaCOP, esUSD), fechaCobro]));
}
