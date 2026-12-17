// public/js/core/cascada.js — imputacion en CASCADA de un cobro sobre un credito.
//
// Responde a UNA pregunta: "el cliente entrego X, ¿contra que se aplica?".
// Devuelve un PLAN — una lista de pasos, cada uno con el endpoint que lo ejecuta
// y el desglose que se le muestra al usuario. NO ejecuta nada y NO toca React.
//
// ── POR QUE EXISTE ────────────────────────────────────────────────────────────
// Hasta v2.6.2 el dinero que entraba se registraba por una de tres puertas y cada
// una imputaba distinto: `/abono` mandaba el 100% a capital, `/partial` cobraba
// contra UNA cuota concreta, y `Liquidar` cerraba todo de golpe. Elegir mal no
// perdia plata —el capital adeudado sale igual en los tres casos— pero SI cambiaba
// que parte de la deuda quedaba rindiendo interes: un abono puro amortiza el
// capital vivo (que rinde la tasa pactada) y deja intacto el interes de mora ya
// causado (que NO rinde nada, porque una fila En Mora esta congelada: la auto-mora
// solo cambia `estadoPago`, no existe interes moratorio en el motor). Es decir, se
// pagaba primero el activo que rendia y se dejaba vivo el que no.
//
// El orden que implementa este modulo es el del art. 1653 del Codigo Civil
// ("el pago se imputara primeramente a los intereses") y es el mismo que
// `imputarCobros` ya aplicaba para PRESENTAR un parcial. La asimetria era que la
// cascada existia al mostrar el dinero pero no al recibirlo.
//
// ── LO QUE ESTE MODULO NO HACE (a proposito) ─────────────────────────────────
// No inventa matematica nueva ni toca el motor. La cascada es (a) el ORDEN en que
// se llaman endpoints que YA existen y (b) el desglose que se muestra. En
// particular `/partial` no recibe un reparto interes/capital: recibe un monto y
// acumula `partialPaid`; el reparto lo deriva despues `imputarCobros` con esta
// MISMA cascada, asi que el desglose del preview y el que vera el usuario en el
// Flujo de Caja coinciden por construccion, no por coincidencia.
//
// Tampoco cascadea CAPITAL hacia las cuotas En Mora por la via del abono: eso es
// exactamente la Opcion B que el Bug #36 rechazo, porque contaria el capital dos
// veces (en la fila '-ab-' y en el `abonoCapital` de la cuota En Mora). Aqui la
// mora se cobra con `/partial`, que es la herramienta que el proyecto ya designo
// para eso, y el abono recibe SOLO el remanente.

import { esAbono } from './ids.js';
import { _tasaPeriodo } from './calculo.js';
import { esTransitoria, interesTransitoria, cierreDeCuota, saldoConCaja, hoyLocalISO } from './dominio.js';

// Suma con redondeo a peso entero (doctrina de enteros de v2.2.0, Bug #43).
function r0(n){ return Math.round(n||0); }
// Redondeo a centavo de dolar.
function r2(n){ return Math.round((n||0)*100)/100; }
// Centavo de dolar HACIA ABAJO. Solo lo usa el paso del interes del mes: garantiza que
// `round(usd * trm)` no supere el interes en pesos, asi que TODO lo que ese paso cobra es
// interes y el papel no puede declarar como interes unos pesos que la base imputa a capital.
function piso2(n){ return Math.floor((n||0)*100+1e-9)/100; }

// ── Contexto economico del credito, en la MISMA base que valida el backend ────
// Espejo de la FASE 1 de POST /api/loans/:id/abono. Si esto y el backend
// divergen, el usuario ve un techo y recibe un 400 (esa fue la clase de falla del
// Bug #36), asi que se calcula con las mismas reglas y los mismos filtros.
export function contextoCascada(loan, allPays, hoy){
  var lp=(allPays||[]).filter(function(p){ return String(p.prestamoId)===String(loan.id); });
  var esUSD=loan.moneda==='USD';
  var trm=+loan.trmAcordada||0;
  var originalCOP=esUSD?r0(loan.montoOrigen*trm):r0(loan.montoOrigen);
  // esSingleCuota: en Prestamo/Pago Unico el `abonoCapital` de una fila En Mora es el
  // SALDO VIVO, no capital ya pagado -> no se resta (misma excepcion que el backend).
  var esSingleCuota=loan.modalidad==='Prestamo'||loan.modalidad==='Pago Unico';
  var capPagadas=lp.filter(function(p){ return p.estadoPago==='Pagado'; })
    .reduce(function(s,p){ return s+p.abonoCapital; },0);
  // Sin filtro '-ab-', igual que el backend: cualquier fila En Mora cuenta.
  var moraRows=lp.filter(function(p){ return p.estadoPago==='En Mora'; });
  var moraCap=moraRows.reduce(function(s,p){ return s+p.abonoCapital; },0);
  var saldoAbonable=esSingleCuota
    ? Math.max(0, originalCOP-capPagadas)
    : Math.max(0, originalCOP-capPagadas-moraCap);
  // Las cuotas que la cascada puede cobrar: regulares En Mora, mas antigua primero.
  // Se excluyen los '-ab-' porque /partial los rechaza explicitamente.
  var moraCuotas=moraRows.filter(function(p){ return !esAbono(p); })
    .sort(function(a,b){
      var d=String(a.fechaPago||'').localeCompare(String(b.fechaPago||''));
      return d!==0?d:((a.cuotaN||0)-(b.cuotaN||0));
    });
  // ── LA CUOTA QUE VENCE HOY (2026-12-17, aprobado por el PO, Bug #106) ───────
  // La auto-mora la marca al dia siguiente de vencer: ese dia seguia 'Pendiente' y la cascada no la veia.
  // Lo que sobraba de las vencidas se iba a abono a capital y la cuota de hoy quedaba sin pagar. Ahora se
  // cobra aqui, despues de las vencidas y antes del capital, con el mismo `/partial`, SIN marcarla en mora.
  // Su capital SI esta en `saldoAbonable` (no es mora), asi que al saldarla el techo del abono baja.
  var hoyISO=hoy||hoyLocalISO();
  var porFecha=function(a,b){
    var d=String(a.fechaPago||'').localeCompare(String(b.fechaPago||''));
    return d!==0?d:((a.cuotaN||0)-(b.cuotaN||0));
  };
  var pendientes=lp.filter(function(p){ return !esAbono(p)&&p.estadoPago==='Pendiente'; }).sort(porFecha);
  var hoyCuotas=pendientes.filter(function(p){ return p.fechaPago&&String(p.fechaPago)<=hoyISO&&r0(p.cuotaTotal)-r0(p.partialPaid||0)>0; });
  var regularConsumed=lp.filter(function(p){
    return !esAbono(p)&&(p.estadoPago==='Pagado'||p.estadoPago==='En Mora');
  }).length;
  // La cuota del PERIODO EN CURSO: la regular Pendiente mas proxima DESPUES de hoy. Es la unica
  // contra la que tiene sentido cobrar su interes por adelantado — ese interes es suyo,
  // no una obligacion nueva, asi que se cobra como un parcial sobre ella y no como
  // un cargo inventado. La vencida y la que vence hoy ya las recoge el paso A.
  var proximaCuota=pendientes.filter(function(p){ return String(p.fechaPago||'')>hoyISO; })[0]||null;
  // Lo que queda por cobrar de INTERES en esa cuota. Se descuenta lo ya abonado con
  // la misma cascada que usa `imputarCobros` (interes primero), para no cobrar dos
  // veces un interes que un parcial anterior ya cubrio.
  var interesMesPend=0;
  if(proximaCuota){
    var intTot=r0(proximaCuota.interesPeriodo);
    var yaPag=r0(proximaCuota.partialPaid||0);
    interesMesPend=Math.max(0, intTot-Math.min(yaPag, intTot));
  }
  // En Capital + Intereses e Intereses el interes de cada cuota es `saldo * tasa`, y el abono
  // REGENERA las cuotas Pendientes sobre el saldo nuevo: el interes del periodo baja con el
  // capital. En Prestamo (0%) y Pago Unico (ganancia fija pactada) no depende del capital.
  var interesRecalculable=loan.modalidad==='Capital + Intereses'||loan.modalidad==='Intereses';
  return {
    lp:lp, esUSD:esUSD, trm:trm, originalCOP:originalCOP, esSingleCuota:esSingleCuota,
    interesRecalculable:interesRecalculable,
    tasaPeriodo:_tasaPeriodo((+loan.tasaMensual||0)/100, loan.frecuencia||'Mensual'),
    capPagadas:capPagadas, moraCap:moraCap, saldoAbonable:saldoAbonable,
    moraCuotas:moraCuotas, hoyCuotas:hoyCuotas, hoy:hoyISO, regularConsumed:regularConsumed,
    proximaCuota:proximaCuota, interesMesPend:interesMesPend,
    capitalPendiente:Math.max(0, originalCOP-capPagadas),
  };
}

// ── EL PLAN ───────────────────────────────────────────────────────────────────
// `entrada` = { obligacionCOP, obligacionUSD, cajaCOP }
//   - obligacion: cuanta DEUDA extingue el pago. En un credito USD la deuda esta
//     denominada en dolares y se valua a la TRM PACTADA (doctrina CAJA vs
//     OBLIGACION, Bugs #37 y #50), asi que la manda el campo USD.
//   - caja: los pesos que entraron de verdad, a la TRM del dia. Solo alimenta el
//     ledger `recibos` / "Cobros del Mes"; NUNCA decide cuanta deuda se extingue.
//
// En creditos USD la aritmetica de la cascada se hace EN DOLARES (centavos) y el
// COP se deriva al final con `round(usd*trm)` — la MISMA formula que aplica el
// backend sobre el mismo input. Hacerlo al reves (cascada en COP y luego dividir)
// deja al backend recalculando una obligacion distinta de la planeada, que en el
// borde de "saldar la cuota exacta" se pasa por unos pesos y produce un 400.
// `opts` — los DOS overrides que la fusion del modal trajo del abono directo:
//   omitirMora        : salta el paso A (las vencidas y la que vence hoy) y manda todo a capital. Es la imputacion que
//                       el art. 1653 permite CONSENTIR al acreedor, y la unica cosa
//                       que el boton "Abono directo a capital" hacia y la cascada no.
//                       Queda como decision explicita y auditable, no como un camino
//                       paralelo escondido en otro modal.
//   incluirInteresMes : cobra por adelantado el interes del periodo EN CURSO, que aun
//                       no vence. Va en direccion CONTRARIA al override anterior: no
//                       exceptua el 1653, lo refuerza cobrando mas interes antes del
//                       capital.
// Los dos son opcionales y por defecto `false`: sin ellos el plan es identico al de
// v2.7.0, que es lo que mantiene verdes las secciones A-G de `cascada-cobro`.
export function planCascada(loan, allPays, entrada, opts){
  var o=opts||{};
  var ctx=contextoCascada(loan, allPays, o.hoy);
  var esUSD=ctx.esUSD, trm=ctx.trm;
  var omitirMora=!!o.omitirMora;
  // Adelantar el interes de la cuota que sigue dejando sin pagar la que vence hoy no tiene sentido.
  var incluirInteresMes=!!o.incluirInteresMes&&!(omitirMora&&ctx.hoyCuotas.length>0);
  var pasos=[];
  var err=null;

  // Unidad de trabajo: dolares (2 decimales) en USD, pesos enteros en COP.
  var restante=esUSD ? r2(entrada.obligacionUSD) : r0(entrada.obligacionCOP);
  var totalObl=restante;
  if(!(totalObl>0)) return vacio(ctx, 'El monto debe ser mayor a 0');
  if(esUSD&&!(trm>0)) return vacio(ctx, 'El crédito no tiene TRM pactada válida');

  var aUSD=function(cop){ return r2(cop/trm); };
  var aCOP=function(usd){ return r0(usd*trm); };
  // `cero` en la unidad de trabajo: medio centavo en USD, medio peso en COP.
  var EPS=esUSD?0.005:0.5;

  // ── PASO A — cuotas En Mora, de la mas antigua a la mas nueva, y la que vence hoy ──
  // Dentro de cada cuota el reparto es interes -> capital. No se le manda al
  // backend: se calcula aqui SOLO para mostrarlo, y `imputarCobros` lo reproduce
  // con la misma regla cuando la fila ya este persistida.
  var moraPagadaCap=0;   // capital de cuotas que quedaran SALDADAS (cambia de bucket)
  var hoyPagadaCap=0;    // lo mismo, de la que vence hoy: ese capital no estaba en el bucket "mora"
  var exigibles=ctx.moraCuotas.concat(ctx.hoyCuotas);
  for(var i=0;omitirMora?false:(i<exigibles.length&&restante>EPS);i++){
    var p=exigibles[i], esHoy=i>=ctx.moraCuotas.length;
    var pendCOP=Math.max(0, r0(p.cuotaTotal)-r0(p.partialPaid||0));
    if(pendCOP<=0) continue;
    var pendU=esUSD?aUSD(pendCOP):pendCOP;
    var aplica=Math.min(restante, pendU);
    // Si lo que queda cubre la cuota salvo por ruido de redondeo, se salda ENTERA.
    // Sin esto un residuo de centavos dejaria la cuota En Mora por unos pesos y
    // ademas se perderia la exencion `completaUSD` del backend.
    var salda=(pendU-aplica)<=EPS;
    if(salda) aplica=pendU;

    // Reparto interes -> capital (misma cascada que imputarCobros).
    var yaPag=r0(p.partialPaid||0);
    var intTot=r0(p.interesPeriodo);
    var capTot=r0(p.abonoCapital);
    if(capTot<=0&&(r0(p.cuotaTotal)-intTot)>0) capTot=r0(p.cuotaTotal)-intTot; // capital fantasma (Bugs #30/#34)
    var intYa=Math.min(yaPag, intTot);
    var capYa=Math.max(0, yaPag-intYa);
    // ANCLAJE AL SALDAR (espejo de la rama `completa` de /partial, que escribe
    // `partialPaid = cuotaTotal`). Como el usuario teclea dolares con 2 decimales,
    // `round(usd*trm)` no cae en el peso exacto de la cuota: medido en el caso real
    // de una cuota de USD 361,25 se pasa 12 pesos. Sin anclar, el plan afirmaria
    // haber extinguido mas obligacion de la que existe y el desglose interes+capital
    // no cuadraria contra la cuota. El backend descarta ese sobrante via `completaUSD`,
    // asi que la obligacion realmente extinguida ES `pendCOP`.
    var aplicaCOP=salda?pendCOP:(esUSD?aCOP(aplica):aplica);
    var aInt=Math.min(aplicaCOP, Math.max(0, intTot-intYa));
    var aCap=Math.min(aplicaCOP-aInt, Math.max(0, capTot-capYa));

    pasos.push({
      tipo:'partial', payId:p.id, cuotaN:p.cuotaN, fechaPago:p.fechaPago,
      // `venceHoy`: no es una cuota vencida y ningun rotulo puede llamarla asi. `porVencer`: sigue
      // 'Pendiente' (al saldarla, el cronograma que se regenera empieza en la siguiente).
      venceHoy:esHoy&&String(p.fechaPago)===ctx.hoy, porVencer:esHoy,
      obligacionCOP:aplicaCOP,
      // En USD se manda el dolar exacto de la cuota cuando salda: es lo que
      // dispara `completaUSD` en el backend y evita el 400 por centavos.
      obligacionUSD:esUSD?aplica:0,
      interes:aInt, capital:aCap, salda:salda,
      restanteCuota:Math.max(0, pendCOP-aplicaCOP),
    });
    restante=r2(restante-aplica);
    if(salda){ if(esHoy) hoyPagadaCap+=r0(p.abonoCapital); else moraPagadaCap+=r0(p.abonoCapital); }
  }

  // ── PASO A2 — interes del periodo EN CURSO (opcional) ──────────────────────
  // Se cobra como un PARCIAL sobre la proxima cuota, no como una obligacion nueva:
  // ese interes YA existe dentro de esa cuota, asi que pagarlo por adelantado es
  // literalmente abonar a ella. Modelarlo de otra forma —por ejemplo colgandolo de
  // la fila del abono, como hace la liquidacion con `intExtra`— lo COBRARIA DOS
  // VECES: la cuota regenerada seguiria pidiendo su interes completo.
  //
  // Va DESPUES de la mora y ANTES del abono: el orden que pidio el negocio, y el
  // unico coherente con el art. 1653 (todo el interes exigible antes que el capital).
  //
  // ── EL INTERES SE LIQUIDA SOBRE EL CAPITAL QUE DEJA EL ABONO (regla del PO) ──
  // Si el mismo cobro trae abono a capital, el backend REGENERA la proxima cuota sobre el
  // saldo reducido y su interes baja. Cobrar aqui el interes de HOY dejaba el papel y la
  // base contradiciendose: medido en produccion, el recibo declaro 147.739 de "interes del
  // mes", la cuota renacio con 42.681, e `imputarCobros` mando los 105.074 de diferencia a
  // capital — y encima esos 105.074 NO bajaban la base del interes, porque un parcial no
  // re-amortiza. Ahora el paso cobra el interes de la cuota REGENERADA.
  //
  // Hay dependencia circular —el interes depende del abono y el abono de lo que el
  // interes deja libre— y se resuelve como punto fijo: I = interes(saldo - abono(R - I)).
  // Converge en 2-3 vueltas porque cada una arrastra solo la tasa del periodo (~8%). Si el
  // redondeo lo deja oscilando entre dos valores se toma el MENOR: con el menor el paso es
  // interes puro y queda, a lo sumo, un peso de interes pendiente en la cuota; con el mayor
  // ese peso se imputaria a capital y el papel volveria a decir otra cosa que la base.
  // Sin abono (no alcanza, o no hay techo) la cuota no se regenera y su interes es el de hoy.
  var capPagDespues=ctx.capPagadas+moraPagadaCap+hoyPagadaCap;
  var capMoraDespues=ctx.esSingleCuota?0:Math.max(0, ctx.moraCap-moraPagadaCap);
  var saldoAbonableDespues=Math.max(0, ctx.originalCOP-capPagDespues-capMoraDespues);
  var techoU=esUSD?aUSD(saldoAbonableDespues):saldoAbonableDespues;
  // Espejo del PASO B de abajo, con su mismo anclaje: el abono en COP que quedaria.
  var abonoCOPPara=function(restU){
    if(!(restU>EPS)||!(techoU>0)) return 0;
    var ab=Math.min(restU, techoU);
    var cubre=(techoU-ab)<=EPS;
    if(cubre) ab=techoU;
    return esUSD?(cubre?saldoAbonableDespues:aCOP(ab)):ab;
  };
  // Lo que toma el paso para cubrir un interes (en COP) dado, en la unidad de trabajo.
  var tomaDelPaso=function(intCOP){
    var u=esUSD?piso2(intCOP/trm):intCOP;
    var ap=Math.min(restante, u);
    if((u-ap)<=EPS) ap=u;
    return ap;
  };
  var yaPagProx=ctx.proximaCuota?r0(ctx.proximaCuota.partialPaid||0):0;
  // Interes con el que el abono REGENERARA la proxima cuota. Si esa cuota es la transitoria
  // de un cambio de dia, el motor la re-deriva con sus dias reales sobre el capital nuevo
  // (3.2.0): el mes completo haria cobrar un interes que la cuota regenerada no tiene, y la
  // diferencia terminaria imputada a capital (la clase del Bug #66).
  var proxTransitoria=!!ctx.proximaCuota&&esTransitoria(loan, ctx.proximaCuota.cuotaN);
  // La cuota de cierre de un congelamiento (post-4.1.6) tiene el interes FIJO: sus dias ya corrieron
  // con el capital de entonces y el motor la regenera igual tras un abono. Solo desaparece si el
  // abono salda todo el capital (no queda cronograma), como el periodo en curso de cualquier credito.
  var proxCierre=!!ctx.proximaCuota&&!!cierreDeCuota(loan, ctx.proximaCuota.cuotaN);
  var interesPendSobre=function(saldoCOP){
    var I=proxCierre
      ? (saldoCOP>0?r0(ctx.proximaCuota.interesPeriodo):0)
      : proxTransitoria
      ? interesTransitoria(loan, r0(Math.max(0, saldoCOP)), ctx.proximaCuota.fechaPago)
      : r0(Math.max(0, saldoCOP)*ctx.tasaPeriodo);
    return Math.max(0, I-Math.min(yaPagProx, I));
  };
  if(incluirInteresMes&&ctx.proximaCuota&&ctx.interesMesPend>0&&restante>EPS){
    var intMesCOP=ctx.interesMesPend;
    if(ctx.interesRecalculable&&techoU>0){
      var vistos={};
      for(var it=0;it<25;it++){
        var aboC=abonoCOPPara(r2(restante-tomaDelPaso(intMesCOP)));
        var sig=aboC>0?interesPendSobre(saldoAbonableDespues-aboC):ctx.interesMesPend;
        if(sig===intMesCOP) break;
        if(vistos[sig]){ intMesCOP=Math.min(intMesCOP, sig); break; }
        vistos[intMesCOP]=true;
        intMesCOP=sig;
      }
    }
    var apMes=intMesCOP>0?tomaDelPaso(intMesCOP):0;
    // NO se ancla al peso del interes. El anclaje solo es legitimo donde el backend
    // va a forzar `partialPaid = cuotaTotal` (rama `completaUSD` de /partial), y este
    // paso NUNCA completa la cuota: solo cubre su interes. El backend valua la
    // obligacion como `round(montoUSD * trm)`, asi que el plan declara EXACTAMENTE
    // esa formula sobre el mismo input. Y el dolar va redondeado HACIA ABAJO (`piso2`):
    // redondeado al centavo mas cercano se pasaba del interes —medido: 147.739 de
    // interes, 147.755 extinguidos— y esos 16 pesos terminaban imputados a capital.
    var apMesCOP=esUSD?aCOP(apMes):apMes;
    var pendProxCOP=Math.max(0, r0(ctx.proximaCuota.cuotaTotal)-r0(ctx.proximaCuota.partialPaid||0));
    // Con capital saldado por el abono no hay periodo que liquidar: el interes es cero.
    if(apMes>0) pasos.push({
      tipo:'partial', esInteresMes:true,
      payId:ctx.proximaCuota.id, cuotaN:ctx.proximaCuota.cuotaN, fechaPago:ctx.proximaCuota.fechaPago,
      obligacionCOP:apMesCOP, obligacionUSD:esUSD?apMes:0,
      interes:apMesCOP, capital:0,
      // Cobrar el interes NO salda la cuota: su capital sigue debiendose.
      salda:false, restanteCuota:Math.max(0, pendProxCOP-apMesCOP),
    });
    restante=r2(restante-apMes);
  }

  // ── Techo del abono DESPUES del paso A ─────────────────────────────────────
  // (calculado arriba, antes del paso A2, porque el interes del mes lo necesita).
  // En Capital + Intereses e Intereses el techo es INVARIANTE ante la mora: saldar una cuota En
  // Mora solo mueve su capital del bucket "mora" al bucket "pagadas", y el backend
  // resta los dos. Con la que vence hoy SI baja: su capital estaba en el techo. En Prestamo / Pago Unico la mora NO se resta, asi que ahi si
  // baja. Se recalcula en vez de asumirlo para que las cuatro modalidades salgan
  // por el mismo camino.

  // ── PASO B — remanente al abono extraordinario a capital ───────────────────
  if(restante>EPS&&techoU>0){
    var abo=Math.min(restante, techoU);
    var cubreTecho=(techoU-abo)<=EPS;
    if(cubreTecho) abo=techoU;
    // Anclaje del techo (doctrina v2.0.0): si el dolar cubre el techo, el capital
    // se ancla al peso exacto. Sin esto sobrarian unos pesos de capital fantasma
    // imposibles de saldar, porque round(usd*trm) casi nunca da el techo justo.
    var aboCOP=esUSD?(cubreTecho?saldoAbonableDespues:aCOP(abo)):abo;
    pasos.push({
      tipo:'abono', obligacionCOP:aboCOP, obligacionUSD:esUSD?abo:0,
      interes:0, capital:aboCOP, anclado:cubreTecho,
    });
    restante=r2(restante-abo);
  }

  // ── Sobrante: dinero que no cabe en ninguna obligacion viva ────────────────
  var sobranteCOP=restante>EPS?(esUSD?aCOP(restante):r0(restante)):0;
  if(sobranteCOP>0){
    err='El monto supera todo lo que este crédito debe hoy. Sobran '+
        (esUSD?('USD '+r2(restante).toFixed(2)):('$'+sobranteCOP.toLocaleString('es-CO')))+
        '. Revisa el valor recibido o usa Liquidar deuda.';
  }

  // ── Reparto de la CAJA entre los pasos ─────────────────────────────────────
  // La caja se reparte proporcional a la obligacion de cada paso y el ULTIMO paso
  // absorbe el residuo, para que la suma sea EXACTAMENTE lo que el usuario dijo
  // haber recibido. Si no cuadrara al peso, "Cobros del Mes" quedaria descuadrado.
  // En creditos COP caja == obligacion y esto es identidad.
  var aplicadoCOP=pasos.reduce(function(s,x){ return s+x.obligacionCOP; },0);
  var cajaTotal=esUSD?r0(entrada.cajaCOP):aplicadoCOP;
  if(pasos.length&&cajaTotal>0&&aplicadoCOP>0){
    var acum=0;
    for(var k=0;k<pasos.length;k++){
      if(k===pasos.length-1){ pasos[k].cajaCOP=Math.max(0, cajaTotal-acum); }
      else { pasos[k].cajaCOP=r0(cajaTotal*pasos[k].obligacionCOP/aplicadoCOP); acum+=pasos[k].cajaCOP; }
    }
  } else {
    pasos.forEach(function(x){ x.cajaCOP=x.obligacionCOP; });
  }

  // `interesMora` y `capitalMora` son lo EXIGIBLE que se cobro (lo vencido y lo que vence hoy); lo de hoy
  // va ademas aparte (`interesHoy`, `capitalHoy`), porque no es mora.
  var deHoy=pasos.filter(function(x){ return x.porVencer; });
  // El interes del mes se totaliza APARTE del vencido: en el desglose y en el recibo
  // son rubros distintos (uno estaba exigible, el otro no) y confundirlos haria que
  // el papel afirmara que se cobro mora que no existia.
  var totIntMora=pasos.filter(function(x){ return x.tipo==='partial'&&!x.esInteresMes; })
    .reduce(function(s,x){ return s+x.interes; },0);
  var totIntMes=pasos.filter(function(x){ return x.esInteresMes; })
    .reduce(function(s,x){ return s+x.interes; },0);
  var totInt=totIntMora+totIntMes;
  var totCapMora=pasos.filter(function(x){ return x.tipo==='partial'; }).reduce(function(s,x){ return s+x.capital; },0);
  var totAbono=pasos.filter(function(x){ return x.tipo==='abono'; }).reduce(function(s,x){ return s+x.obligacionCOP; },0);

  return {
    ok:!err, error:err, pasos:pasos, ctx:ctx,
    totales:{
      interesMora:totIntMora, interesMes:totIntMes, capitalMora:totCapMora, abonoCapital:totAbono,
      interesHoy:deHoy.reduce(function(s,x){ return s+x.interes; },0), capitalHoy:deHoy.reduce(function(s,x){ return s+x.capital; },0),
      aplicado:aplicadoCOP, sobrante:sobranteCOP,
      caja:esUSD?r0(entrada.cajaCOP):aplicadoCOP,
    },
    // Estado en que queda el credito (alimenta el preview del cronograma). Las cuotas consumidas incluyen
    // la de hoy si el cobro la salda: el motor regenera desde la siguiente.
    regularConsumedTras:ctx.regularConsumed+deHoy.filter(function(x){ return x.salda; }).length,
    saldoAbonableDespues:saldoAbonableDespues,
    saldoTrasCascada:Math.max(0, saldoAbonableDespues-totAbono),
    moraRestante:ctx.moraCuotas.reduce(function(s,p){
      var paso=pasos.filter(function(x){ return x.payId===p.id; })[0];
      var pend=Math.max(0, r0(p.cuotaTotal)-r0(p.partialPaid||0));
      return s+(paso?paso.restanteCuota:pend);
    },0),
  };
}

function vacio(ctx, msg){
  return { ok:false, error:msg, pasos:[], ctx:ctx,
    totales:{interesMora:0,interesMes:0,capitalMora:0,abonoCapital:0,interesHoy:0,capitalHoy:0,aplicado:0,sobrante:0,caja:0},
    regularConsumedTras:ctx.regularConsumed,
    saldoAbonableDespues:ctx.saldoAbonable, saldoTrasCascada:ctx.saldoAbonable,
    moraRestante:ctx.moraCuotas.reduce(function(s,p){ return s+Math.max(0,(p.cuotaTotal||0)-(p.partialPaid||0)); },0) };
}

// Las cuotas Pendientes que siguen por pagar DESPUES del cobro, en orden (la de hoy sale si el plan la
// salda). Son las que se emparejan, una a una, con las filas del preview del cronograma.
export function pendientesTras(loan, allPays, plan){
  var saldadas={};
  (plan&&plan.pasos||[]).forEach(function(x){ if(x.porVencer&&x.salda) saldadas[x.payId]=true; });
  return (allPays||[]).filter(function(p){
      return String(p.prestamoId)===String(loan.id)&&!esAbono(p)&&p.estadoPago==='Pendiente'&&!saldadas[p.id]; })
    .sort(function(a,b){ return (a.cuotaN||0)-(b.cuotaN||0); });
}

// ── Cobrable total ────────────────────────────────────────────────────────────
// Techo natural del cobro: toda la mora pendiente + la cuota que vence hoy + todo el capital amortizable.
// Es lo maximo que la cascada puede colocar; por encima queda sobrante.
export function cobrableTotal(loan, allPays, hoy){
  var ctx=contextoCascada(loan, allPays, hoy);
  var loQueFalta=function(s,p){ return s+Math.max(0, Math.round(p.cuotaTotal)-Math.round(p.partialPaid||0)); };
  var mora=ctx.moraCuotas.reduce(loQueFalta,0);
  var venceHoy=ctx.hoyCuotas.reduce(loQueFalta,0);
  // Techo del abono una vez saldada TODA la mora. La expresion es la misma en las
  // cuatro modalidades: al saldarse, el capital de la mora pasa al bucket "pagadas".
  // En Capital + Intereses e Intereses, sin una cuota que venza hoy, coincide con `ctx.saldoAbonable`
  // (invariante, porque el backend ya restaba ese capital); en Prestamo / Pago Unico
  // baja, porque alli la mora no se restaba.
  // La cuota que vence hoy se salda antes del abono: su capital ya va en `venceHoy`.
  var capPagDespues=ctx.capPagadas+ctx.moraCuotas.concat(ctx.hoyCuotas).reduce(function(s,p){ return s+Math.round(p.abonoCapital); },0);
  var techo=Math.max(0, ctx.originalCOP-capPagDespues);
  // `interesMes` NO entra en `total`: es OPCIONAL (depende de un checkbox), asi que
  // sumarlo al techo por defecto anunciaria como cobrable algo que el usuario todavia
  // no decidio cobrar. El modal lo suma cuando el check esta activo.
  // Con la regla del capital reducido, pagar TODO el capital deja el periodo sin interes:
  // lo maximo cobrable es mora + capital, y sumar el interes de hoy anunciaria un techo que
  // el plan rechazaria como sobrante. Solo suma donde el interes no depende del capital, o
  // donde no hay abono posible y la cuota no se regenera.
  var interesMesSumaTecho=!ctx.interesRecalculable||techo<=0;
  return { mora:mora, venceHoy:venceHoy, abonable:techo, total:mora+venceHoy+techo, interesMes:ctx.interesMesPend,
           interesMesSumaTecho:interesMesSumaTecho, ctx:ctx };
}

// ── PROYECCION DE LO QUE QUEDARIA POR PAGAR ──────────────────────────────────
// Alimenta la Propuesta de Abono: "si abonas X, cuanto te queda debiendo".
//
// Declara el TOTAL POR PAGAR y NO un saldo de capital, y la diferencia importa. El
// saldo de capital sale de `saldoConCaja`, que depende de `imputarCobros`; proyectar
// esa imputacion sobre un cronograma que todavia no existe obliga a una segunda
// implementacion, y esa copia se desincronizo: la propuesta prometia un saldo y el
// recibo entregaba otro sobre el MISMO cobro. El borde que lo destapo es real — un
// parcial que sobrevive al recalculo puede quedar siendo MAYOR que la cuota nueva, y
// ahi ninguna resta ingenua describe la imputacion.
//
// El total por pagar, en cambio, es suma de (cuota - lo ya abonado en ella) sobre las
// filas que quedarian, mas la mora que sobreviva: sale DIRECTO de la proyeccion y es
// exactamente lo que el recibo totaliza despues en "Lo que queda por pagar". Las dos
// cifras coinciden por construccion.
//
//   `filas`     — las del preview (`filasPreview`), ya con su `cuota`.
//   `pendOrden` — las cuotas Pendientes que siguen por pagar (`pendientesTras`), en el mismo
//                 orden que `filas`: son las que arrastran su abono a la fila proyectada
//                 correspondiente.
// ── EL CAPITAL ANTES Y DESPUES DEL COBRO (post-4.1.6, P.D. 4 de las pruebas del PO) ──
// La propuesta y la ventana de cobro no decian cuanto bajaba el capital, y en un credito congelado
// «Asi quedaria tu credito» salia vacio. La cifra tiene que ser EXACTAMENTE la que despues imprime el
// recibo («Saldo de capital» / «De eso, capital» = `saldoConCaja`), asi que no se resta a mano: se
// arman las filas como quedarian tras el cobro (lo que hacen /partial y /abono, y el cronograma que
// el preview ya promete) y se les aplica la MISMA formula. La seccion J de `cascada-cobro` exige que
// coincida con el recibo emitido tras ejecutar el cobro contra el servidor real.
export function capitalTrasCobro(loan, allPays, plan, filas){
  var lp=(allPays||[]).filter(function(p){ return String(p.prestamoId)===String(loan.id); });
  var pasos=(plan&&plan.pasos)||[];
  var esUSD=loan.moneda==='USD';
  var porPay={}; pasos.forEach(function(x){ if(x.payId) porPay[x.payId]=x; });
  var abono=pasos.filter(function(x){ return x.tipo==='abono'; }).reduce(function(s,x){ return s+r0(x.obligacionCOP); },0);
  // Con abono, el motor regenera las cuotas Pendientes (las del preview, por su numero).
  var porN={}; (abono>0&&filas?filas:[]).forEach(function(f){ if(f&&f.cuotaN!=null) porN[f.cuotaN]=f; });
  var filasDesp=lp.map(function(p){
    var q=Object.assign({},p), paso=porPay[p.id];
    if(paso){
      // Lo que escribe /partial: la deuda extinguida en partialPaid y el evento de caja en el registro.
      var ya=r0(p.partialPaid||0), obl=r0(paso.obligacionCOP);
      var rec; try{ rec=JSON.parse(p.recibos||'[]'); }catch(_){ rec=[]; }
      if(!Array.isArray(rec)) rec=[];
      var ev={fecha:p.fechaPago, cop:r0(paso.cajaCOP)};
      if(esUSD&&(+paso.obligacionUSD||0)>0){ ev.usd=+paso.obligacionUSD; ev.obl=paso.salda?Math.max(0,r0(p.cuotaTotal)-ya):obl; }
      rec.push(ev);
      q.recibos=JSON.stringify(rec);
      q.partialPaid=paso.salda?r0(p.cuotaTotal):ya+obl;
      q.montoCOPRecibido=r0(p.montoCOPRecibido||0)+r0(paso.cajaCOP);
      if(paso.salda){ q.estadoPago='Pagado'; q.fechaRecaudo=p.fechaPago; }
    }
    var f=porN[p.cuotaN];
    if(f&&!esAbono(p)&&q.estadoPago==='Pendiente'){
      q.interesPeriodo=r0(f.interes); q.cuotaTotal=r0(f.cuota); q.abonoCapital=Math.max(0,r0(f.cuota)-r0(f.interes));
    }
    return q;
  });
  // Lo que escribe /abono: una fila de capital.
  if(abono>0) filasDesp.push({ id:loan.id+'-ab-proyeccion', prestamoId:loan.id, cuotaN:0, fechaPago:null, estadoPago:'Pagado',
    interesPeriodo:0, abonoCapital:abono, cuotaTotal:abono, partialPaid:0, montoCOPRecibido:abono, fechaRecaudo:'1970-01-01', recibos:'[]' });
  return { antes:saldoConCaja(loan, lp), despues:saldoConCaja(loan, filasDesp) };
}

export function proyeccionCobro(loan, allPays, plan, filas, pendOrden){
  var lp=(allPays||[]).filter(function(p){ return String(p.prestamoId)===String(loan.id); });
  var reg=lp.filter(function(p){ return !esAbono(p)&&
    (p.estadoPago==='Pendiente'||p.estadoPago==='En Mora'); });
  // 4.1.4: ademas del total en pesos se devuelve la lista, cuota por cuota (`pendAntes`,
  // `pendDespues`): la Propuesta suma esas cifras ya convertidas a la moneda visible, igual que el
  // recibo suma sus filas. En dolares, convertir el total daba un centavo distinto (1,600.01 bajo
  // cuatro cuotas de 400.00).
  var pendAntes=reg.map(function(p){ return Math.max(0, r0(p.cuotaTotal)-r0(p.partialPaid||0)); });
  var totalAntes=pendAntes.reduce(function(s,x){ return s+x; },0);

  // Lo que cada cuota Pendiente llevara encima DESPUES del cobro: lo que ya tenia mas
  // lo que este cobro le suma (el paso del interes del mes apunta a una de ellas).
  function partialProy(p){
    var base=r0(p.partialPaid||0);
    var paso=(plan&&plan.pasos||[]).filter(function(x){ return x.payId===p.id; })[0];
    return base+(paso?r0(paso.obligacionCOP):0);
  }
  // Mora que SOBREVIVE al cobro: tambien es dinero por cobrar.
  var moraTrasLista=(plan&&plan.ctx?plan.ctx.moraCuotas:[]).map(function(p){
    var paso=(plan.pasos||[]).filter(function(x){ return x.payId===p.id; })[0];
    var pend=Math.max(0, r0(p.cuotaTotal)-r0(p.partialPaid||0));
    return paso?Math.max(0,paso.restanteCuota):pend;
  }).filter(function(x){ return x>0; });
  var moraTras=moraTrasLista.reduce(function(s,x){ return s+x; },0);

  var pend=pendOrden||[];
  var totalDespues=null, pendDespues=null;
  if(filas&&filas.length){
    pendDespues=moraTrasLista.slice();
    for(var i=0;i<filas.length;i++){
      var p=pend[i];
      pendDespues.push(Math.max(0, r0(filas[i].cuota)-(p?partialProy(p):0)));
    }
    totalDespues=pendDespues.reduce(function(s,x){ return s+x; },0);
  }
  var cap=capitalTrasCobro(loan, allPays, plan, filas);
  return {
    totalAntes:totalAntes, totalDespues:totalDespues,
    pendAntes:pendAntes, pendDespues:pendDespues,
    // El capital antes y despues (post-4.1.6): la misma cifra que imprimira el recibo.
    capitalAntes:cap.antes, capitalDespues:cap.despues,
    abonadoProxima:pend.length?partialProy(pend[0]):0,
    // La mora que el cobro NO salda. Se expone porque los documentos la necesitan para
    // ROTULAR bien la tarjeta de la cuota: con plata vencida encima, llamar "tu proximo
    // pago" a una cuota que vence dentro de un mes es falso — lo proximo es lo vencido.
    moraTras:moraTras,
  };
}
