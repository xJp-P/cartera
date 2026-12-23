// public/js/pdf/estado-liquidacion.js — ESTADO DE LIQUIDACION.
//
// El documento que se le entrega al deudor cuando pide cerrar el credito: "esto es
// lo que debes pagar HOY para quedar a paz y salvo, y este es el respaldo de por que".
// Lo dispara el boton secundario de `LiquidarModal`, ANTES de confirmar — el flujo
// real es generar el papel, cobrar, y solo entonces confirmar.
//
// ── DOCTRINA (lo que NO se puede tocar sin romper algo) ──────────────────────
//
// 1. EL TOTAL SALE DE `computeLiquidacion`, NUNCA se recalcula aqui. Es la unica
//    fuente de verdad del valor de liquidacion y ya la consumen otras 5 superficies;
//    una copia mas seria una fuente de divergencia (por eso se centralizo en v1.19.0).
//    En particular NO se migra a `saldoConCaja`: computeLiquidacion resta los pagos
//    parciales APARTE del total, asi que hacerlo los restaria dos veces.
//
// 2. EL RESPALDO SI usa `imputarCobros`, que es lo correcto para una tabla historica:
//    reparte cada cobro entre interes y capital en cascada (Bug #45). Las dos cosas
//    conviven sin contradecirse porque miden cosas distintas — el desglose mide lo que
//    FALTA, la tabla mide lo que YA ENTRO.
//
// 3. `hasta` ES UN PARAMETRO, no `new Date()` por dentro. El valor de liquidacion
//    depende del dia (el interes sigue corriendo), asi que quien lo genera fija la
//    fecha. Sin esto el documento no seria reproducible ni testeable con reloj
//    congelado, y `pdf-render` no podria tener golden.
//
// 4. FECHA DE VALIDEZ VISIBLE. Un estado de liquidacion caduca: manana el interes
//    devengo mas y el papel ya no cuadra. Se dice explicitamente para que nadie
//    aparezca dos semanas despues exigiendo el monto impreso.

import { fmt, fmtD, copToUsd, fmtUSD, mayusIni } from '../core/format.js';
import { nowStr, properCase } from '../core/ui.js';
import { computeLiquidacion, imputarCobros, esDiario, rotuloInteresProx, interesProxTxt, rotuloInteresHoy, esCondonada, condonadoDe, dolaresPagadosFila, listaCuotas, fechaPer, rangoPer } from '../core/dominio.js';
import { esAbono, esCorte } from '../core/ids.js';
import { opModalidad } from '../core/operacion.js';
import { rbPaleta, rbTokens, rbImpresionPapel, rbMoneda, RB_LETRA, RB_LOGO, RB_MARCO_ABRE, RB_MARCO_CIERRA } from './recibo-estilo.js';
import { nombrePdf, prestamoArchivo } from './nombres.js';

// Descarta ""/null/undefined/"0" — sin esto salia "C.C. 0" en los documentos.
function campoValido(v){
  if (v === null || v === undefined) return false;
  var s = String(v).trim();
  return s !== '' && s !== '0';
}
// El texto del deudor y sus observaciones son TEXTO LIBRE: se escapan siempre. Un
// '<' en una nota no puede deformar un documento que se entrega impreso.
function esc(s){
  return String(s == null ? '' : s)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// ── LOS SUBTITULOS DEL DESGLOSE (2026-12-23, redaccion aprobada por el PO variante por variante) ──
// Cada renglon explica su cifra con UNA frase que se lee de corrido y cabe en una linea: nunca pedazos
// pegados con " · ". Hablan en tercera persona, como el resto del papel. Son propios de este documento: la
// ventana de Liquidar deuda y el Paz y salvo conservan los suyos (`detalleInteresProx`, `textoDevengo`...).
var ELQ_ACUERDO = ', según lo acordado';
function elqN(n, uno, varios) { return n + ' ' + (n === 1 ? uno : varios); }

export function elqCapital(prestado, pendiente, money) {
  var devuelto = Math.max(0, prestado - pendiente);
  if (pendiente <= 0) return 'Ya se devolvieron los ' + money(prestado) + ' prestados';
  return devuelto > 0 ? 'De los ' + money(prestado) + ' prestados ya se devolvieron ' + money(devuelto)
    : 'Aún no se ha devuelto nada de los ' + money(prestado) + ' prestados';
}
// "cada una", no "por mes": una cuota quincenal, de pocos dias o condonada en parte no vale eso por mes.
export function elqAtrasados(loan, L, money) {
  if (loan.modalidad === 'Pago Unico') return 'Es la ganancia pactada del pago único, que ya venció';
  var v = money(L.moraValorMes);
  if (L.moraCount === 1) return '1 cuota vencida, con ' + v + ' de interés';
  return L.moraCount + ' cuotas vencidas, ' + (L.moraUniforme ? 'cada una con ' + v + ' de interés' : 'con un promedio de ' + v + ' de interés cada una');
}
export function elqCuotaHoy(c, anioRef) {
  var cuando = c.venceHoy ? 'vence hoy' : 'venció el ' + fechaPer(c.hasta, anioRef);
  if (c.ganancia) return 'El pago único ' + cuando;
  return mayusIni(cuando) + (c.cierre ? '' : ' y cubre el periodo completo, ' + rangoPer(c.desde, c.hasta, anioRef));
}
// Lo que se perdona, cuota por cuota (`CN.por`: pesos por id, sobre las cuotas de hoy).
export function elqCondonados(CN, diario, money) {
  if (diario) return 'Se descuentan del interés acumulado';
  var filas = (CN.paysAntes || []).filter(function (p) { return CN.por[p.id] > 0; }).sort(function (a, b) {
    return String(a.fechaPago).localeCompare(String(b.fechaPago)) || ((a.cuotaN || 0) - (b.cuotaN || 0));
  });
  function entera(p) { return CN.por[p.id] >= Math.round(+p.interesPeriodo || 0); }
  var enteras = filas.filter(entera), parte = filas.filter(function (p) { return !entera(p); });
  var lista = listaCuotas(enteras.map(function (p) { return p.cuotaN; }));
  var t = enteras.length ? 'Se perdona todo el interés de ' + (enteras.length === 1 ? 'la cuota ' : 'las cuotas ') + lista : 'Se perdonan ';
  return parte.reduce(function (s, p, i) {
    var ultima = i === parte.length - 1;
    // "#4 y #5, y $ 30.000 de la cuota #6": la coma solo si la lista de antes ya trae su "y".
    var une = !enteras.length && i === 0 ? '' : !ultima ? ', ' : i === 0 && lista.indexOf(' y ') !== -1 ? ', y ' : ' y ';
    return s + une + money(CN.por[p.id]) + (!enteras.length && i === 0 ? ' del interés' : '') + ' de la cuota #' + p.cuotaN;
  }, t);
}
// El interes por adelantado (la casilla). En un periodo irregular los dias son los que se COBRAN, no los que van.
export function elqInteresProx(L, anioRef) {
  if (!L.prox) return 'Es un periodo de interés al ' + L.tasaMensual + '% mensual sobre el capital, que se cobra por adelantado' + ELQ_ACUERDO;
  if (L.prox.cierre) {
    var fin = 'vence el ' + fechaPer(L.prox.hasta, anioRef) + ' y se cobra por adelantado' + ELQ_ACUERDO;
    if (!(L.cierreDias > 0)) return mayusIni(fin);
    return (L.cierreDias === 1 ? 'Es el día que corrió' : 'Son los ' + L.cierreDias + ' días que corrieron') + ' antes de congelar; ' + fin;
  }
  if (L.periodoIrregular) {
    var rango = ' del periodo, que va ' + rangoPer(L.periodoDesde, L.periodoHasta, anioRef);
    if (L.diasCobrados < L.diasPeriodo) return 'Cobra ' + L.diasCobrados + ' de los ' + L.diasPeriodo + ' días' + rango + ELQ_ACUERDO;
    return 'Cobra ' + (L.diasPeriodo === 1 ? 'el único día' : 'los ' + L.diasPeriodo + ' días') + rango + ', por adelantado' + ELQ_ACUERDO;
  }
  var q = L.prox, van = q.corridos < 0 ? 'aún no empieza' : q.corridos === 0 ? 'empieza hoy'
    : (q.corridos === 1 ? 'va 1' : 'van ' + q.corridos) + ' de ' + elqN(q.dias, 'día', 'días');
  return 'Cubre ' + rangoPer(q.desde, q.hasta, anioRef) + ' (' + van + ') y se cobra completo por adelantado' + ELQ_ACUERDO;
}
// El interes acumulado de un credito abierto (`explicaDevengo`): dias x lo de cada dia, mas lo que quedo de un
// corte anterior o menos lo condonado. El ultimo sumando absorbe el redondeo, como en `textoDevengo`.
export function elqDevengo(x, M) {
  var cong = x.congelados;
  if (x.abierto <= 0) {
    if (x.neto > 0) return 'Es lo que quedó por pagar en el último corte';
    if (x.capital <= 0) return 'El capital ya se devolvió, así que no corre interés';
    return cong > 0 ? 'No hay días de interés por cobrar: hubo ' + elqN(cong, 'día congelado', 'días congelados') : 'Todavía no hay días de interés por cobrar';
  }
  var dias = elqN(x.dias, 'día', 'días'), porDia = ' a ' + M.money(x.interesDia) + ' por día';
  if (!x.neto) return dias + ' de interés' + porDia + (cong > 0 ? ', sin contar ' + elqN(cong, 'día congelado', 'días congelados') : '');
  var ab = M.uni(x.abierto), otro = M.uni(x.pendiente) - ab;
  return dias + porDia + (cong > 0 ? ' (sin contar ' + elqN(cong, 'congelado', 'congelados') + ')' : '') + (x.dias === 1 ? ' suma ' : ' suman ') + M.fmtUni(ab) +
    (otro >= 0 ? ', más ' + M.fmtUni(otro) + ' que venían de antes' : ', menos ' + M.fmtUni(-otro) + ' que se condonaron');
}

export function generateEstadoLiquidacion(loan, allPays, datosPago, opts) {
  opts = opts || {};
  if (!loan) return;
  var hasta = opts.hasta || nowStr();
  var dark  = document.documentElement.getAttribute('data-theme') === 'dark';
  var esUSD = loan.moneda === 'USD';
  var trm   = loan.trmAcordada || 1;
  var diario = esDiario(loan);

  // USD protagonista: una sola linea por rubro, no COP+USD (doctrina v1.16.0).
  function money(cop){ return esUSD ? copToUsd(cop, trm) : fmt(cop); }
  // Variante compacta para las celdas de la tabla: la tabla es monomoneda, asi que
  // el prefijo "USD " se repetiria en cada celda y roba ~28px de ancho (patron `fvT`
  // de v1.18.0, necesario aqui porque son 8 columnas).
  function moneyT(cop){ return esUSD ? String(copToUsd(cop, trm)).replace('USD ', '') : fmt(cop); }
  // Un importe que YA esta en dolares (lo que el cliente pago), con el mismo formato compacto de la tabla.
  function usdT(usd){ return fmtUSD(usd).replace('USD ', ''); }

  // ── UNICA fuente del total (ver doctrina 1) ────────────────────────────────
  var L = computeLiquidacion(loan, allPays, {
    incluyeProxMes: !!opts.incluyeProxMes,
    diasProxMes: opts.diasProxMes,     // 3.2.0: dias elegidos si el periodo en curso es irregular
    hasta: hasta
  });

  // CONDONAR EN EL MISMO PASO (2026-12-10): quien liquida con una condonacion llama con el estado YA
  // condonado (el total correcto) y `opts.condonacion` trae el de antes (`L0`): el desglose muestra los
  // intereses atrasados completos y resta lo que se condona, y el respaldo lista las cuotas de hoy.
  var CN = opts.condonacion && opts.condonacion.condonado > 0 ? opts.condonacion : null;
  var LA = CN ? CN.L0 : L;
  var pays = (allPays || []).filter(function(p){ return String(p.prestamoId) === String(loan.id); });
  var origCOP = esUSD ? Math.round(loan.montoOrigen * trm) : Math.round(loan.montoOrigen);
  // Con el estado de HOY, el mismo del capital del desglose y de las cuotas del respaldo: si la condonacion salda
  // una cuota que ya traia un abono, el estado condonado cuenta su capital como devuelto y la resta no daba la cifra.
  var capAmortizado = Math.max(0, origCOP - LA.capitalPendiente);
  // Lo condonado (post-4.1.6): ya no esta en el total; el papel lo dice para que no parezca que falta.
  var condonadoT = Math.max(0, Math.round(+loan.interesesCondonados || 0));

  var fechaEmision = new Date(hasta + 'T12:00:00')
    .toLocaleDateString('es-CO', {day:'2-digit', month:'long', year:'numeric'});
  // Lista blanca CON dieresis y diacriticos: un apellido con "ü" o "Ñ" conserva sus
  // iniciales en vez de saltar a las letras siguientes.
  var ini = properCase(loan.nombre || '').replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g,'').slice(0,2);
  var lqCode = 'LQ-' + (ini || 'XX') + '-' + String(loan.id).slice(-3) + '-' +
               String(hasta).slice(8,10) + String(hasta).slice(5,7);

  // Rediseño v4: la paleta del papel de recibo-estilo.js, en el tema de la app (claro, u oscuro v4).
  var C = rbPaleta(dark);

  function row(l, v, color){
    return '<div class="lq-row"><span class="lq-lab">' + l + '</span>' +
           '<span class="lq-val"' + (color ? ' style="color:' + color + '"' : '') + '>' + v + '</span></div>';
  }
  function dsg(titulo, sub, valor, color){
    return '<div class="lq-d"><div><div class="t">' + titulo + '</div>' +
           (sub ? '<div class="s">' + sub + '</div>' : '') + '</div>' +
           '<div class="v"' + (color ? ' style="color:' + color + '"' : '') + '>' + valor + '</div></div>';
  }

  // ── DESGLOSE ───────────────────────────────────────────────────────────────
  // Dos ramas porque el producto es distinto: en un credito con cuotas el interes
  // que falta vive en las filas En Mora; en uno abierto NO existe fila alguna — se
  // deriva del tiempo transcurrido, asi que hay que explicarlo en dias.
  var desglose = [];
  desglose.push(dsg('Capital pendiente',
    elqCapital(origCOP, LA.capitalPendiente, money),
    money(LA.capitalPendiente)));

  if (diario) {
    desglose.push(dsg('Interés acumulado', elqDevengo(LA.devengoDet, rbMoneda(loan)), money(LA.interesDevengado), C.amber));
  } else if (LA.moraCount > 0 && LA.intMora > 0) {
    desglose.push(dsg('Intereses atrasados', elqAtrasados(loan, LA, money), money(LA.intMora), C.amber));
  }
  // 3.2.0 (Fase 4) — la mora que el cambio de dia de cobro consolido dentro de la cuota
  // transitoria. No tiene fila `En Mora` que la respalde (se borraron), pero se debe igual,
  // asi que se cobra y se explica aparte en vez de desaparecer del total.
  if (L.moraConsolidada > 0) {
    desglose.push(dsg('Intereses atrasados consolidados',
      'Vencieron antes del cambio de día de cobro y quedaron dentro de la cuota del ' +
      fmtD(L.moraConsolidadaFecha),
      money(L.moraConsolidada), C.amber));
  }
  // La cuota que vence HOY (2026-12-17): ya esta en el total, con su nombre y sin llamarla vencida.
  (L.cuotasHoy || []).forEach(function(c){
    desglose.push(dsg(rotuloInteresHoy(c), elqCuotaHoy(c, hasta.slice(0, 4)), money(c.interes), C.amber));
  });
  // Unificacion (post-4.0.0): los intereses trasladados que aun viajan en cuotas por vencer.
  if (L.cargaPendiente > 0) {
    desglose.push(dsg('Intereses de la unificación',
      'Los traían los préstamos unificados y aún no se han cobrado',
      money(L.cargaPendiente), C.amber));
  }
  // Lo que se condona en esta liquidacion, restando, justo despues de los intereses que perdona.
  if (CN) {
    desglose.push(dsg('Intereses condonados por acuerdo', elqCondonados(CN, diario, money),
      '&minus; ' + money(CN.L0.total - L.total), C.muted));
  }
  if (LA.partialPend > 0) {
    desglose.push(dsg('Abonos parciales ya recibidos', 'Ya se pagaron, por eso se descuentan del total',
      '&minus; ' + money(LA.partialPend), C.blue));
  }
  if (L.incluyeProxMes && L.intExtra > 0) {
    // De que cuota es, de que dia a que dia corre (o cuantos dias, si el periodo no es de un mes).
    desglose.push(dsg(rotuloInteresProx(L),
      elqInteresProx(L, hasta.slice(0, 4)),
      money(L.intExtra), C.amber));
  }

  // ── RESPALDO ───────────────────────────────────────────────────────────────
  // La pregunta que evita la discusion: "¿por que debo esto?". Se responde con lo que
  // YA entro, no con lo que falta.
  // En dolares, el total recibido es la suma de la columna tal como se imprime (en centavos).
  var respaldo = '', notaRespaldo = '', totalRecibido = 0, totalUSDc = 0, hayCondonada = false, hayAbonoFila = false;

  if (diario) {
    var cortes = pays.filter(esCorte).sort(function(a,b){
      var c = String(a.fechaPago).localeCompare(String(b.fechaPago));
      return c !== 0 ? c : (a.cuotaN - b.cuotaN);
    });
    var fc = cortes.map(function(p){
      var interes = Math.round(+p.interesPeriodo || 0);
      var capital = Math.round(+p.abonoCapital || 0);
      totalRecibido += interes + capital;
      return '<tr><td>#' + p.cuotaN + '</td><td>' + fmtD(p.fechaPago) + '</td>' +
             '<td class="n">' + moneyT(interes) + '</td>' +
             '<td class="n">' + moneyT(capital) + '</td>' +
             '<td class="n">' + moneyT(interes + capital) + '</td></tr>';
    });
    if (!fc.length) {
      fc.push('<tr><td colspan="5" style="text-align:center;color:' + C.muted +
              '">Todavía no se ha registrado ningún corte en este crédito.</td></tr>');
    } else {
      fc.push('<tr class="tot"><td colspan="4">Total recibido a la fecha</td>' +
              '<td class="n">' + moneyT(totalRecibido) + '</td></tr>');
    }
    respaldo =
      '<table><thead><tr><th>Corte</th><th>Fecha</th><th class="n">Intereses</th>' +
      '<th class="n">Abono a capital</th><th class="n">Total</th></tr></thead><tbody>' + fc.join('') + '</tbody></table>';
    notaRespaldo = 'Cada corte es un movimiento real de caja. El interés se genera día a día sobre el ' +
                   'capital vivo, por eso un abono lo reduce desde ese mismo día.';
  } else {
    // Cuotas regulares + abonos INTERCALADOS por fecha (mismo comparador que el
    // cronograma, para que los dos documentos cuenten la misma secuencia).
    //
    // Solo HISTORIAL: lo ya ocurrido al dia de la liquidacion. Las cuotas futuras aun
    // pendientes no explican nada de lo que se debe hoy — y son justamente las que el
    // deudor deja de pagar al liquidar, asi que listarlas invita a la confusion que este
    // documento existe para evitar. Se incluye igual cualquier fila que YA tenga dinero
    // encima aunque su vencimiento sea futuro (un parcial en vuelo si es historia).
    var todas = (CN ? CN.paysAntes.filter(function(p){ return String(p.prestamoId) === String(loan.id); }) : pays).filter(function(p){ return !esCorte(p); });
    var filas = todas.filter(function(p){
      return String(p.fechaPago) <= String(hasta) || imputarCobros(p).totales.cobrado > 0;
    }).sort(function(a,b){
      var c = String(a.fechaPago).localeCompare(String(b.fechaPago));
      return c !== 0 ? c : ((a.cuotaN || 0) - (b.cuotaN || 0));
    });
    var omitidas = todas.length - filas.length;
    // Post-4.1.6 (pruebas del PO): una cuota que el perdon saldo sin dinero se rotula «Condonada»
    // (no «Pagado»), y bajo su interes va lo que se le condono, tambien en las condonadas en parte.
    hayCondonada = !!CN || filas.some(function(p){ return condonadoDe(p) > 0; });
    hayAbonoFila = filas.some(esAbono);
    var fr = filas.map(function(p){
      var imp = imputarCobros(p);
      var cobrado = imp.totales.cobrado;
      totalRecibido += cobrado;
      // Post-4.1.7 (regla del PO): en dolares, lo que el cliente pago es en DOLARES (los que entrego, o la
      // deuda que saldo si no se registraron). Antes se dividian los pesos que entraron entre la TRM
      // pactada: con la TRM a la baja, un pago de USD 460 se imprimia como $404.62.
      var pagU = esUSD ? dolaresPagadosFila(p, trm) : 0;
      totalUSDc += Math.round(pagU * 100);
      var evs = (imp.eventos || []);
      var recaudo = p.fechaRecaudo ? fmtD(p.fechaRecaudo)
                  : (evs.length ? fmtD(evs[evs.length - 1].fecha) : '&mdash;');
      var ab = esAbono(p);
      var interes = Math.round(+p.interesPeriodo || 0);
      // Capital reconciliado contra la cuota, no la columna cruda (doctrina v1.18.0).
      var capital = Math.round(+p.cuotaTotal || 0) - interes;
      var est = ab ? ['Abono','b-ok']
              : esCondonada(p)             ? ['Condonada','b-cond']
              : p.estadoPago === 'Pagado'  ? ['Pagado','b-ok']
              : p.estadoPago === 'En Mora' ? ['En mora','b-mora']
              : cobrado > 0                ? ['Parcial','b-par']
              : ['Pendiente','b-pen'];
      return '<tr' + (ab ? ' class="ab"' : '') + '>' +
        '<td>' + (ab ? '&mdash;' : (p.cuotaN || '')) + '</td>' +
        '<td>' + fmtD(p.fechaPago) + '</td>' +
        '<td class="n">' + moneyT(Math.round(+p.cuotaTotal || 0)) + '</td>' +
        '<td class="n">' + (ab ? '&mdash;' : moneyT(interes)) +
          (!ab && CN && CN.por[p.id] ? '<span class="lq-cd">se condona ' + moneyT(CN.por[p.id]) + '</span>' : !ab && condonadoDe(p) > 0 ? '<span class="lq-cd">se condonó ' + moneyT(condonadoDe(p)) + '</span>' : '') + '</td>' +
        '<td class="n">' + moneyT(ab ? Math.round(+p.abonoCapital || 0) : capital) + '</td>' +
        '<td class="n">' + (cobrado > 0 ? (esUSD ? usdT(pagU) : moneyT(cobrado)) : '&mdash;') + '</td>' +
        '<td>' + recaudo + '</td>' +
        '<td><span class="bdg ' + est[1] + '">' + est[0] + '</span></td></tr>';
    });
    if (!fr.length) {
      fr.push('<tr><td colspan="8" style="text-align:center;color:' + C.muted +
              '">Este crédito todavía no tiene movimientos registrados.</td></tr>');
    } else {
      fr.push('<tr class="tot"><td colspan="4">Capital amortizado a la fecha</td>' +
              '<td class="n">' + moneyT(capAmortizado) + '</td>' +
              '<td class="n">' + (esUSD ? usdT(totalUSDc / 100) : moneyT(totalRecibido)) + '</td>' +
              '<td colspan="2">Total recibido</td></tr>');
    }
    respaldo =
      '<table><thead><tr><th>#</th><th>Vence</th><th class="n">Valor cuota</th><th class="n">Interés</th>' +
      '<th class="n">Abono a capital</th><th class="n">Pagado</th><th>Recaudado</th><th>Estado</th></tr></thead><tbody>' +
      fr.join('') + '</tbody></table>';
    // Nunca recortar en silencio: si algo quedo fuera, el documento lo dice (doctrina
    // "no silent caps"). Sin esto la tabla parece el cronograma completo y no lo es.
    // Post-4.1.6: la frase de las filas azules solo si hay alguna (se imprimia siempre).
    notaRespaldo = [hayAbonoFila ? 'Las filas azules son abonos a capital, no cuotas del cronograma.' : '',
      L.partialPend > 0 ? 'Los abonos parciales ya están descontados del total a liquidar.' : '',
      omitidas > 0 ? (omitidas === 1 ? 'No se lista 1 cuota' : 'No se listan ' + omitidas + ' cuotas') + ' de vencimiento posterior al ' +
        fmtD(hasta) + ': ' + (omitidas === 1 ? 'queda cancelada' : 'quedan canceladas') + ' con esta liquidación.' : ''].filter(Boolean).join(' ');
  }

  var deudorMeta = [
    campoValido(loan.cedula)   ? 'C.C. ' + esc(loan.cedula)   : '',
    campoValido(loan.telefono) ? 'Tel. ' + esc(loan.telefono) : ''
  ].filter(Boolean).join(' &nbsp;&middot;&nbsp; ');

  var comoPagar = (datosPago && String(datosPago).trim())
    ? '<div class="lq-pagar"><div class="h">Cómo pagar</div><div class="b">' +
      esc(datosPago).replace(/\n/g, '<br>') + '</div></div>'
    : '';

  // ── VIGENCIA DEL VALOR ─────────────────────────────────────────────────────
  // Cuando caduca esta cifra depende del PRODUCTO, y decirlo mal es un error de
  // negocio en las dos direcciones: en un credito abierto el interes corre cada dia,
  // asi que manana el monto ya es otro; en uno de cuotas NO pasa nada hasta el
  // proximo vencimiento — y si ademas se esta cobrando el interes de este periodo,
  // el deudor queda cubierto justo hasta esa fecha. Anunciar "solo por hoy" en ese
  // caso presiona al cliente con un vencimiento que no existe.
  //
  // La fecha sale de las FILAS PERSISTIDAS del cronograma, nunca de `diaPago` ni de
  // un calculo de calendario: asi respeta sola cualquier prorroga o cambio de dia de
  // cobro (`fechaBaseCronograma`, /cambiar-dia-pago) hecho a ese credito en concreto.
  // Vive en `computeLiquidacion` (`valeHasta`, 2026-12-17): SIN el interes de la proxima cuota, la
  // vispera de que venza —ese dia su interes entra solo al total—; CON el, hasta que vence. Antes decia
  // el dia del vencimiento en los dos casos, y ese dia la app ya pedia mas.
  var vale = L.valeHasta, proxVenc = L.prox ? L.prox.hasta : null;
  // Una vigencia que termina HOY se dice asi (2026-12-17): "válido hasta el 17 de dic" se leia como un plazo.
  function validoTxt(f){ return String(f) === String(hasta) ? 'válido solo por hoy, ' + fmtD(f) : 'válido hasta el ' + fmtD(f); }
  var pagoUnico = loan.modalidad === 'Prestamo' || loan.modalidad === 'Pago Unico';
  var laCuota = pagoUnico ? 'el pago único' : L.prox ? 'la cuota ' + L.prox.cuotaN : '';

  var vigencia;
  if (L.capitalPendiente <= 0 && L.total <= 0) {
    vigencia = '<b>El capital ya fue devuelto en su totalidad.</b> Este documento deja constancia del cierre.';
  } else if (diario && L.congelado) {
    // Fase 2: congelado no corre el interes, asi que el valor no cambia de un dia a otro.
    vigencia = '<b>Este valor no cambia mientras el crédito siga congelado.</b> ' +
      'Está congelado desde el ' + fmtD(L.congeladoDesde) + ': no corre el interés diario. ' +
      'Si se descongela, el interés vuelve a correr y el monto a pagar cambia.';
  } else if (L.congelado && !diario) {
    // Post-4.1.6 (pruebas del PO): congelado no corren intereses, asi que el valor no cambia de un
    // dia a otro. Solo lo mueve la cuota de cierre, si queda por vencer y no se incluyo: ese dia vence.
    var cierreVence = !!proxVenc && !L.incluyeProxMes;
    vigencia = '<b>Este valor no cambia mientras el crédito siga congelado' + (cierreVence ? ' y hasta el ' + fmtD(vale) : '') + '.</b> ' +
      'Está congelado desde el ' + fmtD(L.congeladoDesde) + ': no corren intereses ni se generan cuotas.' +
      (cierreVence ? ' El ' + fmtD(proxVenc) + ' vence la cuota de cierre (los días de interés antes del congelamiento) y su interés se suma.' : '');
  } else if (diario) {
    vigencia = '<b>Este valor es válido únicamente para el ' + fmtD(hasta) + '.</b> ' +
      'El crédito genera intereses cada día, así que a partir del día siguiente el monto a pagar cambia. ' +
      'Si el deudor liquida en otra fecha, solicita un documento actualizado.';
  } else if (L.periodoIrregular && L.incluyeProxMes) {
    // 3.2.0 — se cobran DIAS de un periodo irregular: el interes cubre hasta donde llegan
    // esos dias (o solo hoy, si se cobraron menos de los ya corridos).
    vigencia = '<b>Este valor de liquidación es ' + validoTxt(L.validoHasta) + '.</b> ' +
      'Incluye ' + L.diasCobrados + ' días de interés de ' + laCuota + '. ' +
      'Si el pago se realiza después, se generarán nuevos intereses.';
  } else if (L.enGracia) {
    // 3.3.0 — se liquida dentro de los dias perdonados: todavia no corre interes, asi que no
    // se cobra nada por adelantado y el valor (el capital) no cambia hasta el primer pago.
    vigencia = '<b>Este valor de liquidación es ' + validoTxt(vale || L.graciaHasta) + '.</b> ' +
      'El crédito está en sus días de gracia: el interés empieza a correr el ' + fmtD(L.graciaHasta) +
      ', así que si liquida antes no se cobra interés por adelantado.';
  } else if (vale && L.incluyeProxMes) {
    vigencia = '<b>Este valor de liquidación es ' + validoTxt(vale) + '.</b> ' +
      'Incluye por adelantado el ' + interesProxTxt(L, hasta.slice(0, 4)) + ', de modo que el monto no cambia hasta esa fecha. ' +
      'Si el pago se realiza después, se generarán nuevos intereses.';
  } else if (vale) {
    vigencia = '<b>Este valor de liquidación es ' + validoTxt(vale) + '.</b> ' +
      (L.prox.interes > 0
        ? 'El ' + fmtD(proxVenc) + ' vence ' + laCuota + ' y ' + (pagoUnico ? 'la ganancia pactada' : 'su interés') + ' se suma, con lo que el monto a pagar aumenta.'
        : 'Ese día vence ' + laCuota + '.');
  } else {
    vigencia = '<b>Este valor corresponde al ' + fmtD(hasta) + '.</b> ' +
      'Si el pago se realiza más adelante, solicita un documento actualizado.';
  }

  // Un prestamo de una sola cuota no tiene tasa mensual (2026-12-17: decia "0% mensual"): el Pago Unico, su
  // ganancia pactada (como el cronograma); el Prestamo, que no lleva interes.
  var tasaTxt = diario
    ? (L.tasaMensual + '% mensual &nbsp;&middot;&nbsp; ' + money(L.interesDia) + ' por día')
    : loan.modalidad === 'Pago Unico'
      ? (origCOP > 0 && +loan.gananciaFija > 0 ? (Math.round(loan.gananciaFija / origCOP * 1000) / 10) + '% &nbsp;&middot;&nbsp; ganancia pactada de ' + money(+loan.gananciaFija) : 'sin ganancia pactada')
      : !(+L.tasaMensual > 0) ? 'Sin interés' : (L.tasaMensual + '% mensual');

  var html = [
    '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Estado de Liquidación - ' + esc(loan.nombre) + '</title><style>',
    '*{box-sizing:border-box}',
    // Una sola familia en todo el documento (Inter, como la app) con cifras tabulares: alinean en
    // columna sin la monoespaciada.
    rbTokens(C),
    'body{font-family:' + RB_LETRA + ';margin:0;padding:26px 30px;background:var(--r-bg);color:var(--r-text);font-size:12px;line-height:1.45;max-width:700px;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased}',
    '.lq-head{display:flex;justify-content:space-between;align-items:center;gap:16px;padding-bottom:11px;border-bottom:1px solid var(--r-bd);margin-bottom:14px}',
    '.lq-brand{display:flex;align-items:center;gap:10px}',
    '.lq-logo{width:32px;height:32px;border-radius:10px;background:var(--r-text);color:var(--r-bg);display:flex;align-items:center;justify-content:center;flex-shrink:0}',
    '.lq-wm{font-size:16px;font-weight:600;letter-spacing:-.02em}',
    '.lq-sub{font-size:10.5px;color:var(--r-muted);margin-top:1px}',
    '.lq-meta{text-align:right}',
    '.lq-type{font-size:11px;font-weight:500;color:var(--r-muted)}',
    '.lq-num{font-size:12.5px;font-weight:600;color:var(--r-text);margin-top:1px}',
    '.lq-date{font-size:10.5px;color:var(--r-muted);margin-top:1px}',
    '.lq-st{font-size:11px;color:var(--r-muted)}',
    '.lq-name{font-size:16px;font-weight:600;letter-spacing:-.01em;margin:1px 0}',
    '.lq-cc{font-size:10.5px;color:var(--r-muted)}',
    '.lq-sec{font-size:12px;font-weight:600;color:var(--r-text);margin:16px 0 6px}',
    '.lq-row{display:flex;justify-content:space-between;gap:12px;padding:5px 0;border-bottom:1px solid var(--r-bd);font-size:11.5px}',
    '.lq-lab{color:var(--r-muted)}',
    '.lq-val{font-weight:600;white-space:nowrap}',
    '.lq-sm{font-size:9.5px;color:var(--r-muted)}',
    '.lq-vig{margin-top:14px;padding:9px 13px;background:var(--r-amber-bg);border:1px solid var(--r-amber-bd);border-radius:12px;font-size:10.5px;line-height:1.5;color:var(--r-amber)}',
    '.lq-desg{margin-top:6px;border:1px solid var(--r-bd);border-radius:14px;overflow:hidden;background:var(--r-card)}',
    '.lq-d{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding:9px 13px;border-bottom:1px solid var(--r-bd)}',
    '.lq-d:last-child{border-bottom:none}',
    '.lq-d .t{font-size:11.5px;font-weight:600}',
    '.lq-d .s{font-size:9.5px;color:var(--r-muted);margin-top:1px}',
    '.lq-d .v{font-size:12.5px;font-weight:600;white-space:nowrap}',
    // El total a liquidar: la cifra en tinta sobre una tarjeta neutra (era un bloque rojo).
    '.lq-total{margin-top:11px;padding:13px 16px;border-radius:16px;display:flex;justify-content:space-between;align-items:center;gap:14px;background:var(--r-card);border:1px solid var(--r-bd-2)}',
    '.lq-total .q{font-size:12.5px;font-weight:600;color:var(--r-text)}',
    '.lq-total .qs{font-size:9.5px;color:var(--r-muted);margin-top:2px;font-weight:400}',
    '.lq-total .v{font-size:25px;font-weight:600;letter-spacing:-.03em;color:var(--r-text);white-space:nowrap}',
    // 8 columnas en ~640px utiles: padding lateral 4px, tipografia 9/10px y nowrap (el tratamiento
    // del cronograma desde v1.18.0); lineas finas y cabecera en tinta suave, sin rejilla.
    'table{width:100%;border-collapse:collapse;font-size:10px}',
    'th{text-align:left;color:var(--r-muted);font-size:9px;font-weight:500;padding:4px 4px 5px;border-bottom:1px solid var(--r-bd-2);white-space:nowrap}',
    'td{padding:4px;border-bottom:1px solid var(--r-bd);white-space:nowrap}',
    'td.n,th.n{text-align:right}',
    'tr.ab td{background:var(--r-blue-bg);color:var(--r-blue);font-weight:600}',
    'tr.tot td{font-weight:600;border-top:1px solid var(--r-bd-2);border-bottom:none}',
    '.bdg{display:inline-block;font-size:8.5px;font-weight:600;padding:1px 6px;border-radius:99px}',
    '.b-ok{background:var(--r-green-bg);color:var(--r-green)}',
    '.b-mora{background:var(--r-red-bg);color:var(--r-red)}',
    '.b-par{background:var(--r-amber-bg);color:var(--r-amber)}',
    '.b-pen{background:var(--r-soft-2);color:var(--r-text-2)}' +
      (hayCondonada ? '\n.b-cond{background:var(--r-soft-2);color:var(--r-muted)}\n.lq-cd{display:block;font-size:8px;font-weight:400;color:var(--r-muted)}' : '') +
      (condonadoT > 0 ? '\n.lq-condt{margin-top:5px}' : ''),
    '.lq-pagar{margin-top:13px;padding:10px 13px;background:var(--r-soft);border-radius:12px;break-inside:avoid}',
    '.lq-pagar .h{font-size:11px;font-weight:600;color:var(--r-text);margin-bottom:4px}',
    '.lq-pagar .b{font-size:10.5px;line-height:1.55}',
    '.lq-foot{margin-top:11px;padding-top:8px;border-top:1px solid var(--r-bd);text-align:center;color:var(--r-muted);font-size:9.5px;line-height:1.5}',
    '.lq-foot b{color:var(--r-text);font-weight:600}',
    // Inset de impresion 1.3cm y secciones mas juntas: el documento tiene que caber en UNA hoja
    // aun con desglose completo, respaldo y "Como pagar".
    rbImpresionPapel(dark, '.lq-sec{margin:11px 0 5px}'),
    '</style></head><body>' + RB_MARCO_ABRE,

    '<div class="lq-head"><div class="lq-brand">',
    '<div class="lq-logo">' + RB_LOGO + '</div>',
    '<div><div class="lq-wm">Cartera</div><div class="lq-sub">Gestión de cartera de crédito</div></div></div>',
    '<div class="lq-meta"><div class="lq-type">Estado de Liquidación</div><div class="lq-num">' + lqCode + '</div>',
    '<div class="lq-date">Emisión: ' + fechaEmision + '</div></div></div>',

    '<div class="lq-st">Liquidación del crédito de</div>',
    '<div class="lq-name">' + esc(loan.nombre) + '</div>',
    (deudorMeta ? '<div class="lq-cc">' + deudorMeta + '</div>' : ''),

    '<div class="lq-vig">' + vigencia + '</div>',

    '<div class="lq-sec">Condiciones del crédito</div>',
    row('Capital prestado', money(origCOP)),
    row('Modalidad', esc(opModalidad(loan.modalidad))),
    row('Tasa', tasaTxt),
    row('Fecha de inicio', fmtD(loan.fechaInicio)),
    (diario ? '' : row('Plazo', (loan.modalidad === 'Intereses' ? 'Indefinido'
              : loan.modalidad === 'Prestamo' || loan.modalidad === 'Pago Unico' ? 'Pago único'
              : (loan.plazoMeses || 0) + ' cuota' + ((loan.plazoMeses || 0) === 1 ? '' : 's') +
                (loan.frecuencia === 'Semanal' ? ' semanales' : loan.frecuencia === 'Quincenal' ? ' quincenales' : ' mensuales')))) +
      (L.congelado ? '\n' + row('Congelado', 'desde el ' + fmtD(L.congeladoDesde), C.blue) : ''),

    '<div class="lq-sec">Desglose de la liquidación</div>',
    '<div class="lq-desg">' + desglose.join('') + '</div>',

    '<div class="lq-total"><div><div class="q">Total a liquidar hoy</div>',
    '<div class="qs">Con este pago el crédito queda cancelado en su totalidad</div></div>',
    '<div class="v">' + money(L.total) + '</div></div>' +
      (CN ? '\n<div class="lq-sm lq-condt">Con esta liquidación se condonan ' + money(CN.condonado) + ' de intereses por acuerdo: ya están descontados del total.' +
        (condonadoT - CN.condonado > 0 ? ' Antes ya se habían condonado ' + money(condonadoT - CN.condonado) + '.' : '') + '</div>'
     : condonadoT > 0 ? '\n<div class="lq-sm lq-condt">Se condonaron ' + money(condonadoT) + ' de intereses por acuerdo: ya no están en este valor.</div>' : ''),

    '<div class="lq-sec">Respaldo &middot; historial del crédito al ' + fmtD(hasta) + '</div>',
    respaldo,
    '<div class="lq-sm" style="margin-top:5px">' + notaRespaldo + '</div>',

    comoPagar,

    '<div class="lq-foot">Documento informativo de liquidación. No constituye recibo de pago.',
    '<br>Generado por <b>Cartera</b> &nbsp;&middot;&nbsp; ' + lqCode + ' &nbsp;&middot;&nbsp; ' + fechaEmision + '</div>',
    RB_MARCO_CIERRA + '</body></html>'
  ].join('\n');

  // Sin `fmt()` en el nombre de archivo: inserta un espacio duro U+00A0 tras el '$'
  // que ensucia el nombre en disco (leccion de v1.17.1).
  var fname = nombrePdf('liquidacion', loan.nombre, [prestamoArchivo(loan), hasta]);
  if (window.electronAPI && window.electronAPI.printPDF) {
    window.electronAPI.printPDF(html, fname);
  } else {
    var w = window.open('', '_blank', 'width=750,height=800');
    w.document.write(html); w.document.close();
    w.onload = function(){ w.print(); };
  }
}
