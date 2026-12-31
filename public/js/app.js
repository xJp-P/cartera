// public/js/app.js — la aplicacion completa.
//
// Movido desde el <script> inline de index.html en la Etapa 3 (B1) del refactor.
// Codigo VERBATIM: en este paso NO se divide nada. B1 existe unicamente para
// probar que los modulos ES funcionan en Electron, de modo que si fallan, falle
// aca y sea un `git revert` de un solo commit.
//
// Por que funcionan sin bundler: desktop/main.js hace loadURL sobre
// http://127.0.0.1:3420, no file://. Con file:// el origen seria opaco y el
// navegador rechazaria los modulos por CORS.
//
// DOS CAMBIOS DE SEMANTICA QUE TRAE `type="module"` (verificados antes de mover):
//  1. STRICT MODE implicito. Se comprobo que el bloque parsea como modulo ES:
//     sin `with`, sin octales legacy, sin parametros duplicados, sin eval.
//  2. AMBITO PROPIO: los `var`/`function` de nivel superior YA NO caen en
//     `window`. Se verifico que el codigo no dependia de eso (0 referencias a
//     `window.<simbolo top-level>`). React y ReactDOM siguen siendo globales
//     porque los dos <script src="/vendor/..."> son CLASICOS y corren ANTES:
//     un modulo es diferido por definicion.
//
// El `createRoot(...)` del final ahora corre tras parsearse el HTML (los modulos
// son diferidos), asi que #root existe con mas garantia que antes, no menos.

import { CHANGELOGS } from './datos/changelogs.js';

// Hubs del frontend — Etapa 3/B3 del refactor.
// React y ReactDOM NO se importan: son globales que dejan los <script> clasicos
// de /vendor (ver core/react.js).
import { h, useState, useEffect, useMemo, useCallback, createRoot } from './core/react.js';
import { API, setErrorHandler } from './core/api.js';
import { fmt, fmtD } from './core/format.js';
import { properCase, nowStr, addDays } from './core/ui.js';
import { vigilarDia } from './core/reloj.js';
import { cobrosDe, imputarCobros, pendCuota, computeLiquidacion, gananciaDe, ratioCapitalizado, preguntaInteresMes, rotuloInteresHoy, previoCobro, pasoDePago } from './core/dominio.js';
import { Ico } from './componentes/iconos.js';
import { generateCronogramaPDF } from './pdf/cronograma.js';
import { generatePropuestaUnificacion } from './pdf/unificacion.js';
import { emitirDocumento, volverAGenerar } from './pdf/documentos.js';

// Vistas — Etapa 3/B7. El estado sigue en `App` y baja por props.
import { DashView } from './vistas/DashView.js';
import { CobrosView } from './vistas/CobrosView.js';
import { CarteraView, ctLeerMemoria, ctGuardarMemoria } from './vistas/CarteraView.js';
import { PortfolioView } from './vistas/PortfolioView.js';
import { CalcView } from './vistas/CalcView.js';
import { HistorialView } from './vistas/HistorialView.js';
import { DebtsView } from './vistas/DebtsView.js';
import { DevView } from './vistas/DevView.js';

// Modales — Etapa 3/B7. `App` los monta como hermanos y les pasa props.
import { PayModal } from './modales/PayModal.js';
import { PreflightMoraModal } from './modales/PreflightMoraModal.js';
import { planCascada } from './core/cascada.js';
import { CobroModal } from './modales/CobroModal.js';
import { CondonarModal } from './modales/CondonarModal.js';
import { CongelarModal, DescongelarModal } from './modales/CongelarModal.js';
import { UnificarModal } from './modales/UnificarModal.js';
import { ReciboGeneralModal, abrirReciboGeneral } from './modales/ReciboGeneralModal.js';
import { generateReciboGeneral } from './pdf/recibo-general.js';
import { CambiarDiaModal } from './modales/CambiarDiaModal.js';
import { CorteModal } from './modales/CorteModal.js';
import { LiquidarModal } from './modales/LiquidarModal.js';
import { CronogramaPdfModal } from './modales/CronogramaPdfModal.js';
import { RestructureModal } from './modales/RestructureModal.js';
import { LoanModal } from './modales/LoanModal.js';
import { DebtModal } from './modales/DebtModal.js';
import { DebtPayModal } from './modales/DebtPayModal.js';
import { DeleteDebtModal } from './modales/DeleteDebtModal.js';
import { ConfirmUndoModal } from './modales/ConfirmUndoModal.js';
import { ConfirmModal } from './modales/ConfirmModal.js';
import { V4Arranque, NovedadesModal, NOVEDADES_RETARDO_MS, NV_CLAVE_VISTA, nvPorMostrar } from './componentes/arranque.js';
import { esAbono, esCuotaRegular } from './core/ids.js';
import { opBuscarGlobal } from './core/operacion.js';

'use strict';




// ── Input numérico con formato automático (1.000.000) ──
// Acepta coma o punto como decimal; solo deja digitos y un unico punto decimal.







// ── App ───────────────────────────────────────────────────────────────────────
function App(){
  var s1=useState([]); var loans=s1[0]; var setLoans=s1[1];
  var s2=useState([]); var pays=s2[0]; var setPays=s2[1];
  var s3=useState({trm:'4100'}); var cfg=s3[0]; var setCfg=s3[1];
  var s4=useState(true); var loading=s4[0]; var setLoading=s4[1];
  var s5=useState('dashboard'); var view=s5[0]; var setView=s5[1];
  var s6=useState(null); var loanModal=s6[0]; var setLoanModal=s6[1];
  var s7=useState(null); var payModal=s7[0]; var setPayModal=s7[1];
  // v2.0.0 — modal de liquidacion ELEVADO a nivel App, invocable desde el panel del deudor y
  // desde el CTA del cobro. (El formulario de abono a capital, `AbonoModal`, se borro en 4.1.4:
  // no tenia entrada desde 2.9.6, cuando el cobro en cascada lo absorbio.)
  var s13=useState(null); var liquidarModal=s13[0]; var setLiquidarModal=s13[1];
  // Corte de un credito de interes diario. Nombre propio en vez de `sNN`: ya hay dos
  // `var s13` en este bloque (funciona por el orden de asignacion, pero no hace falta
  // sumar una tercera colision).
  var sCorte=useState(null); var corteModal=sCorte[0]; var setCorteModal=sCorte[1];
  // Cobro con imputacion en cascada (mora -> abono).
  var sCobro=useState(null); var cobroModal=sCobro[0]; var setCobroModal=sCobro[1];
  // Condonacion de intereses. NO es un cobro: modifica la obligacion sin mover caja.
  var sCond=useState(null); var condonarModal=sCond[0]; var setCondonarModal=sCond[1];
  // Congelar / descongelar (post-4.1.6): {loan}. Tampoco mueven caja: cambian lo que corre.
  var sCong=useState(null); var congelarModal=sCong[0]; var setCongelarModal=sCong[1];
  var sDescong=useState(null); var descongelarModal=sDescong[0]; var setDescongelarModal=sDescong[1];
  // Unificar (post-4.0.0): {nombre, ids} del deudor; los prestamos se leen frescos en cada render.
  var sUnif=useState(null); var unificarModal=sUnif[0]; var setUnificarModal=sUnif[1];
  // Recibo de cobro general (post-4.0.0, punto 4): {nombre, ids} del deudor, como la unificacion.
  var sRecGen=useState(null); var reciboGeneralModal=sRecGen[0]; var setReciboGeneralModal=sRecGen[1];
  // 3.5.0 — "Cambiar dia de pago", extraido del viejo perfil del deudor a su propio modal.
  var sCambioDia=useState(null); var cambioDiaModal=sCambioDia[0]; var setCambioDiaModal=sCambioDia[1];
  // 3.5.0 — a quien enfocar al abrir Cartera ({nombre, loanId, payId, t}) y que tramo abrir en
  // Cobros ({tramo, t}). La marca `t` remonta la vista para que el foco nuevo se aplique.
  var sFoco=useState(null); var foco=sFoco[0]; var setFoco=sFoco[1];
  // 3.6.0 — lo que Cartera recuerda entre visitas ({filtro, orden, sel, loan}). Vive aqui porque la
  // vista se desmonta al cambiar de pestana; la vista lo lee al montarse y lo escribe en cada clic.
  // 3.7.0 — y sobrevive al cierre de la app: se lee de localStorage UNA vez, en el primer render, y la
  // vista lo vuelve a guardar en cada cambio (`onMemoria: ctGuardarMemoria`).
  var memCartera=React.useRef(null);
  if(memCartera.current===null) memCartera.current=ctLeerMemoria();
  // 4.1.3 — renombrar a un cliente cambia su nombre en todos sus prestamos. Cobros y Cartera recuerdan
  // al deudor abierto POR NOMBRE, asi que tras guardar el panel se habria cerrado solo. Este mapa
  // {viejo: nuevo} les dice a quien seguir; se mantiene de UN paso (ver `anotarRenombre`).
  var renombres=React.useRef({});
  var sTramo=useState(null); var tramoCobros=sTramo[0]; var setTramoCobros=sTramo[1];
  // 3.1.0 — cronograma de un prestamo RECIEN creado: antes de imprimirlo se decide si su valor
  // de liquidacion incluye el interes del mes en curso (decision del PO: tambien aqui).
  var sCronoPdf=useState(null); var cronoPdfModal=sCronoPdf[0]; var setCronoPdfModal=sCronoPdf[1];
  var s13=useState(false); var menuOpen=s13[0]; var setMenuOpen=s13[1];
  var s14=useState(null); var calcData=s14[0]; var setCalcData=s14[1];
  var s15=useState(null); var toast=s15[0]; var setToast=s15[1];
  var s16=useState(false); var gSearch=s16[0]; var setGSearch=s16[1];
  var s17=useState(''); var gQ=s17[0]; var setGQ=s17[1];
  var s18=useState(false); var needsRestart=s18[0]; var setNeedsRestart=s18[1];
  var s19=useState(function(){return localStorage.getItem('theme')||'dark';}); var theme=s19[0]; var setTheme=s19[1];
  var s20=useState([]); var actLog=s20[0]; var setActLog=s20[1];
  // "La Bestia" Fase 2 — journal de operaciones reversibles (GET /api/undo). El Historial lo
  // cruza con activity_log por `undo_id` (enlace 1:1 escrito por mutacionAtomica).
  var s24=useState([]); var undoLog=s24[0]; var setUndoLog=s24[1];
  var s25=useState(null); var undoDlg=s25[0]; var setUndoDlg=s25[1];
  var sDocs=useState([]); var docs=sDocs[0]; var setDocs=sDocs[1];   // los documentos de cada accion (Historial)
  var sDebts=useState([]); var debts=sDebts[0]; var setDebts=sDebts[1];
  var sDebtModal=useState(null); var debtModal=sDebtModal[0]; var setDebtModal=sDebtModal[1];
  var sDebtPay=useState(null); var debtPayModal=sDebtPay[0]; var setDebtPayModal=sDebtPay[1];
  var sDebtDel=useState(null); var debtDelete=sDebtDel[0]; var setDebtDelete=sDebtDel[1];
  var sNavOpen=useState(function(){ try{ var v=JSON.parse(localStorage.getItem('navSections')); return (v&&typeof v==='object')?v:{prestamos:true,deudas:true}; }catch(_){ return {prestamos:true,deudas:true}; } });
  var navOpen=sNavOpen[0]; var setNavOpen=sNavOpen[1];
  var s21=useState(null); var globalUpdate=s21[0]; var setGlobalUpdate=s21[1];
  var s22=useState(null); var confirmDlg=s22[0]; var setConfirmDlg=s22[1];
  var s24=useState(null); var errorDlg=s24[0]; var setErrorDlg=s24[1];
  var s25=useState('win32'); var platform=s25[0]; var setPlatform=s25[1];
  // v1.9.0 — Reestructurar prestamo (sin abono) + preflight de cuotas proximas a mora
  var sRe=useState(null); var restructureModal=sRe[0]; var setRestructureModal=sRe[1];
  var sPre=useState(null); var preflightDlg=sPre[0]; var setPreflightDlg=sPre[1];
  var isMac=platform==='darwin';
  var sWide=useState(window.innerWidth>=768); var isDesktop=sWide[0]; var setIsDesktop=sWide[1];
  useEffect(function(){function onR(){setIsDesktop(window.innerWidth>=768);} window.addEventListener('resize',onR); return function(){window.removeEventListener('resize',onR);};},[]);
  // Conectar el canal de errores de API con el toast de la UI
  setErrorHandler(function(msg){ showToast(msg, 'error'); });
  // Chequear errores de arranque
  useEffect(function(){
    if(typeof window.electronAPI==='undefined'||!window.electronAPI.getStartupErrors) return;
    window.electronAPI.getStartupErrors().then(function(errs){
      if(errs && errs.length > 0) {
        setErrorDlg({title:'Aviso al iniciar', messages: errs.map(function(e){return e.message;})});
      }
    });
  },[]);
  function toggleTheme(){
    var next=theme==='dark'?'light':'dark';
    setTheme(next);localStorage.setItem('theme',next);
    document.documentElement.setAttribute('data-theme',next);
    guardarTemaArranque(next);
  }
  // Rediseño v4 (arranque): la ventana de arranque se dibuja antes de que exista esta pagina, asi que no
  // puede leer el localStorage. Electron guarda el tema en userData/apariencia.json cada vez que cambia
  // (y una vez al abrir, por si el archivo aun no existe); sin Electron no hace nada.
  function guardarTemaArranque(t){
    if(typeof window.electronAPI!=='undefined'&&window.electronAPI.guardarTema) window.electronAPI.guardarTema(t);
  }
  useEffect(function(){document.documentElement.setAttribute('data-theme',theme);guardarTemaArranque(theme);},[]);
  useEffect(function(){
    if(typeof window.electronAPI!=='undefined'&&window.electronAPI.getPlatform){
      window.electronAPI.getPlatform().then(function(p){setPlatform(p);});
    }
  },[]);
  useEffect(function(){
    if(typeof window.electronAPI==='undefined'||!window.electronAPI.onUpdateStatus) return;
    var unsub=window.electronAPI.onUpdateStatus(function(data){setGlobalUpdate(data);});
    return unsub;
  },[]);
  // ── La version que corre y sus novedades ──────────────────────────────────
  var s23=useState(''); var appVersion=s23[0]; var setAppVersion=s23[1];
  // `novedades`: la version desde la que se ven, o null si la ventana esta cerrada.
  var s23b=useState(null); var novedades=s23b[0]; var setNovedades=s23b[1];
  useEffect(function(){
    if(typeof window.electronAPI==='undefined'||!window.electronAPI.getAppVersion) return;
    window.electronAPI.getAppVersion().then(setAppVersion);
  },[]);
  // Se abre SOLA una vez por version (tambien en el primer arranque), cuando la app ya cargo y no hay un aviso
  // de inicio delante. Se anota como vista al abrirse, no antes: si algo la interrumpe, sale la proxima vez.
  // Con ?novedades en la direccion se abre siempre (para revisar los textos en el navegador).
  var novedadesListas=!loading&&!errorDlg;
  useEffect(function(){
    if(!novedadesListas||!appVersion) return;
    var vista=null;
    try{ vista=localStorage.getItem(NV_CLAVE_VISTA); }catch(_){ /* sin almacenamiento */ }
    var forzar=/[?&]novedades(&|$)/.test(window.location.search);
    var desde=forzar?appVersion:nvPorMostrar(appVersion,vista,CHANGELOGS);
    if(!desde) return;
    var t=setTimeout(function(){
      setNovedades(desde);
      try{ localStorage.setItem(NV_CLAVE_VISTA,appVersion); }catch(_){ /* sin almacenamiento */ }
    },NOVEDADES_RETARDO_MS);
    return function(){ clearTimeout(t); };
  },[novedadesListas,appVersion]);

  var toastTimer=React.useRef(null);
  function showToast(msg,type){
    type=type||'success';
    if(toastTimer.current) clearTimeout(toastTimer.current);
    setToast({msg:msg,type:type,out:false});
    toastTimer.current=setTimeout(function(){setToast(function(t){return t?Object.assign({},t,{out:true}):null;});
      setTimeout(function(){setToast(null);},300);
    },2000);
  }

  // El dia en que se pidio lo que esta en pantalla. Se toma al PEDIR, no al recibir: una carga que cruza la
  // medianoche cuenta como de ayer y se repite.
  var diaDatos=React.useRef(null);
  var reload=useCallback(function(){
    var dia=nowStr();
    return Promise.all([API.get('/api/loans'),API.get('/api/payments'),API.get('/api/config')])
      .then(function(res){
        if(res[0]) setLoans(res[0]);
        if(res[1]) setPays(res[1]);
        if(res[2]) setCfg(res[2]);
        if(res[0]&&res[1]) diaDatos.current=dia;
        setLoading(false);
        return res; // v1.17.0: expone los datos frescos (el Recibo de Abono los necesita)
      });
  },[]);
  // Bug #112 — con la app abierta de un dia para otro, los datos se vuelven a pedir solos (core/reloj.js).
  useEffect(function(){
    return vigilarDia(function(){ return diaDatos.current!==null&&diaDatos.current!==nowStr(); },reload);
  },[reload]);

  // Guarda pares clave/valor en config (PUT /api/config) y refresca el estado local.
  var saveConfig=useCallback(function(patch){
    return API.put('/api/config',patch).then(function(r){
      if(!r) return null;
      setCfg(function(c){return Object.assign({},c,patch);});
      return r;
    });
  },[]);

  // Mis Deudas: modulo independiente; se carga aparte de reload() (loans/pays/config)
  var loadDebts=useCallback(function(){
    return API.get('/api/debts').then(function(data){ if(data) setDebts(data); });
  },[]);

  // ⚠️ ORDEN DE HOOKS: estos dos useCallback DEBEN vivir aqui, junto al resto de hooks de App y
  // MUY por encima del `if(loading) return ...` que corta el render mientras cargan los datos.
  // Estuvieron mas abajo (junto a navTo) y provocaron la pantalla negra de v2.1.0: en el primer
  // render loading=true, el return temprano se disparaba y estos hooks NO se ejecutaban; al
  // terminar la carga el render pasaba de largo y aparecian 2 hooks nuevos -> React lanzaba el
  // error #310 ("rendered more hooks than during the previous render"), desmontaba el arbol y la
  // pantalla se quedaba con lo ultimo pintado: el fondo var(--bg) del spinner (casi negro).
  // Regla: NINGUN hook por debajo de un return condicional.

  var loadDocs=useCallback(function(){
    return fetch('/api/documentos').then(function(r){return r.json();}).catch(function(){return [];})
      .then(function(ds){ setDocs(Array.isArray(ds)?ds:[]); });
  },[]);

  // Carga el historial y el journal EN PARALELO: la fila del log solo sabe que es reversible
  // cuando su undo_id existe en el journal y ademas es el head LIFO de su agregado.
  var loadHistorial=useCallback(function(){
    return Promise.all([
      // 3.7.0: el historial COMPLETO (la pestana filtra por fechas y busca en el cliente).
      fetch('/api/activity?todo=1').then(function(r){return r.json();}).catch(function(){return [];}),
      fetch('/api/undo').then(function(r){return r.json();}).catch(function(){return [];}),
      loadDocs()
    ]).then(function(res){
      setActLog(Array.isArray(res[0])?res[0]:[]);
      setUndoLog(Array.isArray(res[1])?res[1]:[]);
      return res;
    });
  },[loadDocs]);

  // Ejecuta el undo y refresca TODO: el journal cambia de estado, el historial gana su entrada
  // compensatoria y los datos del prestamo/deuda vuelven al snapshot.
  var confirmarUndo=useCallback(function(entry){
    return API.post('/api/undo/'+entry.id,{}).then(function(r){
      if(!r){showToast('No se pudo deshacer','error');return;}
      if(r.error){showToast(r.error,'error');return;}
      setUndoDlg(null);
      return Promise.all([reload(),loadHistorial(),loadDebts()]).then(function(){
        // El backend avisa (sin bloquear) cuando el estado habia cambiado desde la operacion.
        showToast(r.warning?'Deshecho, con advertencias':'Operación deshecha');
      });
    });
  },[reload,loadHistorial,loadDebts]);

  // Crear o editar deuda. data.id presente -> PUT (editar); ausente -> POST (crear).
  var saveDebt=useCallback(function(data){
    var req=data.id?API.put('/api/debts/'+data.id,data):API.post('/api/debts',data);
    return req.then(function(r){
      if(!r) return; // en error, handleApiError ya mostro el toast
      setDebtModal(null);
      return loadDebts().then(function(){ showToast(data.id?'Deuda actualizada':'Deuda registrada'); });
    });
  },[loadDebts]);

  // Eliminar deuda (DELETE /api/debts/:id). El confirm() nativo se hace en la tarjeta.
  var deleteDebt=useCallback(function(id){
    return API.del('/api/debts/'+id).then(function(r){
      if(!r) return;
      return loadDebts().then(function(){ showToast('Deuda eliminada','error'); });
    });
  },[loadDebts]);

  // QA6: acreedores unicos (case-insensitive, Proper Case) para el autocompletado de DebtModal.
  var existingAcreedores=useMemo(function(){
    var seen={},out=[];
    debts.forEach(function(d){
      var n=properCase(d.acreedor||''); var k=n.toLowerCase();
      if(n&&!seen[k]){ seen[k]=1; out.push(n); }
    });
    out.sort(function(a,b){return a.localeCompare(b);});
    return out;
  },[debts]);

  // Abonar a una deuda (POST /api/debts/:id/pay). Cierra el modal y recarga la lista.
  var payDebt=useCallback(function(id,data){
    return API.post('/api/debts/'+id+'/pay',data).then(function(r){
      if(!r) return;
      var saldada=r.deuda&&r.deuda.estado==='Pagada';
      setDebtPayModal(null);
      return loadDebts().then(function(){ showToast(saldada?'Deuda saldada':'Abono registrado'); });
    });
  },[loadDebts]);

  useEffect(function(){
    API.post('/api/recalculate',{}).then(function(){return reload();});
    loadDebts();
  },[reload,loadDebts]);

  var openPayModal=useCallback(function(p){
    var loan=null;
    for(var i=0;i<loans.length;i++){if(loans[i].id===p.prestamoId){loan=loans[i];break;}}
    setPayModal({pay:p,loan:loan});
  },[loans]);

  // 4.1.3 — anota que `viejo` ahora se llama `nuevo`, en un solo paso: lo que apuntaba a `viejo` pasa a
  // `nuevo`, y `nuevo` deja de ser un nombre viejo (si se renombra de ida y vuelta no queda un ciclo).
  // La memoria de Cartera (la que sobrevive al cierre) tambien sigue al cliente.
  function anotarRenombre(viejo,nuevo){
    var m=renombres.current;
    delete m[nuevo];
    Object.keys(m).forEach(function(k){if(m[k]===viejo) m[k]=nuevo;});
    m[viejo]=nuevo;
    if(memCartera.current&&memCartera.current.sel===viejo){
      memCartera.current=Object.assign({},memCartera.current,{sel:nuevo});
      ctGuardarMemoria(memCartera.current);
    }
  }
  var saveLoan=useCallback(function(data){
    // Vinculacion automatica: si es nuevo, buscar deudor existente por nombre (case-insensitive).
    // 4.1.3: en NFC, como lo guarda el backend (un nombre pegado en NFD tambien encuentra al cliente).
    if(!data.id){
      var nombreNorm=data.nombre.normalize('NFC').trim().toLowerCase();
      var existente=loans.find(function(l){return l.nombre.normalize('NFC').trim().toLowerCase()===nombreNorm;});
      if(existente){
        // Auto-vincular: usar cedula/telefono del deudor existente si no se llenaron
        if(!data.cedula||data.cedula==='0') data.cedula=existente.cedula;
        if(!data.telefono||data.telefono==='0') data.telefono=existente.telefono;
        // Usar nombre exacto del existente para consistencia
        data.nombre=existente.nombre;
        // Validacion de duplicados: mismo nombre + mismo monto activo
        var dupActivo=loans.find(function(l){return l.nombre.normalize('NFC').trim().toLowerCase()===nombreNorm&&l.estado==='Activo'&&Math.round(l.montoCOP)===Math.round(data.montoCOP);});
        if(dupActivo){
          setConfirmDlg({title:'Préstamo duplicado',message:'Ya existe un préstamo activo para "'+existente.nombre+'" por '+fmt(data.montoCOP)+'.',okLabel:'Crear igual',tono:'aviso',onConfirm:function(){setConfirmDlg(null);doSaveLoan(data);}});
          return Promise.resolve();
        }
      }
    }
    return doSaveLoan(data);
  },[reload,loans]);
  function doSaveLoan(data){
    var isNew=!data.id;
    var previo=isNew?null:(loans.filter(function(l){return l.id===data.id;})[0]||null);
    var p=data.id?API.put('/api/loans/'+data.id,data):API.post('/api/loans',data);
    return p.then(function(r){
      if(!r)return;
      var savedLoan=r;
      if(previo&&savedLoan.nombre&&savedLoan.nombre!==previo.nombre) anotarRenombre(previo.nombre,savedLoan.nombre);
      return reload().then(function(res){
        var nRen=(!isNew&&savedLoan.renombrados)||0;
        setLoanModal(null);showToast(isNew?'Préstamo creado':(nRen?'Préstamo actualizado · el nombre cambió también en '+(nRen===1?'su otro préstamo':'sus otros '+nRen+' préstamos'):'Préstamo actualizado'));
        if(isNew&&savedLoan&&savedLoan.id){
          // 3.1.0 — si el credito puede cobrar el interes del mes, el modal del cronograma
          // REEMPLAZA a la confirmacion de abajo: hace la misma pregunta ("¿generar el PDF?")
          // y ademas la del interes. Encadenar los dos serian dos dialogos seguidos sobre la
          // misma accion. Usa las cuotas que `reload()` acaba de traer; si no llegaron, se cae
          // al camino de siempre, que las vuelve a pedir.
          var lNuevo=((res&&res[0])||[]).filter(function(x){return x.id===savedLoan.id;})[0]||savedLoan;
          var pNuevo=((res&&res[1])||[]).filter(function(p2){return p2.prestamoId===savedLoan.id;});
          if(pNuevo.length&&preguntaInteresMes(lNuevo,pNuevo)){
            setCronoPdfModal({loan:lNuevo,pays:pNuevo});
            return;
          }
          setConfirmDlg({title:'Cronograma PDF',message:'¿Deseas generar el cronograma de pagos en PDF para enviar al deudor?',okLabel:'Generar PDF',tono:'pri',onConfirm:function(){
            setConfirmDlg(null);
            API.get('/api/payments').then(function(allPays){
              var loanPays=allPays.filter(function(p2){return p2.prestamoId===savedLoan.id;});
              generateCronogramaPDF(savedLoan,loanPays,theme==='dark');
            });
          }});
        }
      });
    });
  }

  var delLoan=useCallback(function(id){
    setConfirmDlg({title:'Eliminar préstamo',message:'Se eliminará el préstamo y todo su cronograma de pagos. Esta acción no se puede deshacer.',okLabel:'Eliminar',tono:'peligro',onConfirm:function(){setConfirmDlg(null);API.del('/api/loans/'+id).then(function(r){if(!r)return;reload();showToast('Préstamo eliminado','error');});}});
  },[reload]);

  var forceCloseLoan=useCallback(function(loan){
    // Calcular pérdida estimada para mostrarla en la confirmación
    var lp=pays.filter(function(p){return p.prestamoId===loan.id;});
    var origCOP=loan.moneda==='USD'?Math.round(loan.montoOrigen*loan.trmAcordada):Math.round(loan.montoOrigen);
    var capPag=lp.filter(function(p){return p.estadoPago==='Pagado';}).reduce(function(s,p){return s+p.abonoCapital;},0);
    var capPerd=Math.max(0,Math.round(origCOP-capPag));
    var intPerd=Math.round(lp.filter(function(p){return p.estadoPago==='En Mora'&&!esAbono(p);}).reduce(function(s,p){return s+p.interesPeriodo;},0));
    var total=capPerd+intPerd;
    var msg='Cerrar a la fuerza el préstamo de '+loan.nombre+'. Se darán por perdidos:\n'
      +'• Capital pendiente: $'+capPerd.toLocaleString('es-CO')+'\n'
      +'• Intereses en mora: $'+intPerd.toLocaleString('es-CO')+'\n'
      +'• Total perdido: $'+total.toLocaleString('es-CO')+'\n'
      +'Las cuotas pendientes y en mora se eliminarán. El préstamo pasará a "Cancelado" y no se podrá reactivar.';
    setConfirmDlg({title:'Cerrar préstamo a la fuerza',message:msg,okLabel:'Cerrar préstamo',tono:'peligro',onConfirm:function(){
      setConfirmDlg(null);
      API.post('/api/loans/'+loan.id+'/force-close',{}).then(function(r){
        if(!r)return;
        if(r.error){showToast(r.error,'error');return;}
        reload();showToast('Préstamo cerrado — pérdida: $'+(r.totalPerdido||total).toLocaleString('es-CO'),'error');
      });
    }});
  },[pays,reload]);

  // EL PAPEL DE UNA ACCION YA REGISTRADA (2026-12-23). `resto(loan, pays)` agrega lo propio de cada documento
  // al credito y sus cuotas tal como quedaron (los de `fresh`, lo que devolvio el reload). Los datos se guardan
  // siempre, para volver a generar el papel desde el Historial; el PDF sale solo si `emitir`. No se espera: ni
  // la ventana de guardar ni un fallo del papel pueden frenar un movimiento que ya quedo registrado.
  function _documento(tipo,loanId,fresh,undo,emitir,resto){
    try{
      var fl=((fresh&&fresh[0])||loans).find(function(x){return String(x.id)===String(loanId);});
      var fp=((fresh&&fresh[1])||pays).filter(function(p){return String(p.prestamoId)===String(loanId);});
      var mas=fl&&resto(fl,fp);
      if(mas) emitirDocumento({tipo:tipo,datos:Object.assign({loan:fl,pays:fp},mas),undo:undo,emitir:emitir}).then(loadDocs);
    }catch(e){ console.error('No se pudo armar el documento',e); }
  }

  // El boton del Historial: con los nombres y los datos de pago de hoy.
  function abrirDocumento(d){ return volverAGenerar(d.id,loans,cfg.datos_pago).then(loadDocs); }

  // Corte de un credito abierto. Devuelve la promesa para que `_submitGuard` del modal
  // pueda liberarse (doctrina v1.18.1). Si `r` es null la escritura NO ocurrio —API.post
  // atrapa el error y resuelve null— asi que el modal NO se cierra y no se emite toast:
  // es el guard que faltaba en el Bug #33, donde un fallo mostraba "Pago registrado".
  var registrarCorte=useCallback(function(loanId,datos){
    return API.post('/api/loans/'+loanId+'/corte',datos).then(function(r){
      if(!r) return null;
      return reload().then(function(res){
        setCorteModal(null);
        // Recibo con el estado YA PERSISTIDO (mismo patron que _doAbono en v1.17.0): se
        // lee lo que el backend guardo, no se replica el motor.
        _documento('reciboCorte',loanId,res,[r.undoId],true,function(){ return {corteId:r.corte&&r.corte.id}; });
        showToast(r.saldado?'Corte registrado — crédito SALDADO':'Corte registrado');
        return r;
      });
    });
  },[reload]);

  // Devuelve la promesa con la respuesta para que DevView pueda mostrar los `omitidos`.
  // Desde la Etapa 1 este endpoint puede saltarse un prestamo (modalidad que el motor no
  // reconoce, o una regeneracion que huerfanaria un pago parcial) y seguir con los demas.
  // Un toast fijo de "Cronogramas recalculados" mentiria justo cuando hay algo que mirar.
  var recalculate=useCallback(function(){
    return API.post('/api/recalculate',{}).then(function(r){
      if(!r){showToast('No se pudo sincronizar','error');return null;}
      var om=(r.omitidos||[]).length;
      return reload().then(function(){
        // El detalle lo muestra DevView en un panel persistente: un toast de 2 segundos
        // no es sitio para una lista que el usuario tiene que leer y actuar.
        showToast(om>0?('Sincronizado — '+om+' omitido'+(om===1?'':'s')):'Cronogramas recalculados',om>0?'error':'success');
        return r;
      });
    });
  },[reload]);

  // v1.18.1 — se devuelve la promesa para que PayModal pueda liberar su guarda anti
  // doble-submit. Sin el `return`, el modal recibe undefined y la guarda quedaria colgada.
  // 2026-12-11 (decision del PO): el recibo del boton "Pagó" es el MISMO del cobro en cascada. Se
  // emite aqui y no en PayModal, porque necesita el credito como quedo: DESPUES del reload, con las
  // filas ya persistidas (la misma regla que `_doCobroCascada`). `recibo` lo arma PayModal ANTES de
  // escribir: {emitir (la casilla), antes (la cuota), pre (`previoCobro`), caja, usd}. Sin el, no hay recibo.
  function _emitirReciboPago(recibo,fresh,fecha,obs,undoId){
    if(!recibo) return;
    _documento('reciboPago',recibo.antes.prestamoId,fresh,[undoId],recibo.emitir,function(fl,fp){
      var desp=fp.find(function(p){return p.id===recibo.antes.id;});
      return desp&&{cobro:{fecha:fecha||nowStr(),pasos:[pasoDePago(recibo.antes,desp,recibo.caja,recibo.usd)],pre:recibo.pre,observaciones:obs||''}};
    });
  }
  var markPay=useCallback(function(id,status,fecha,obs,copRecibido,usdRecibido,recibo){
    fecha=fecha||null; obs=obs||''; copRecibido=copRecibido||0; usdRecibido=usdRecibido||0;
    return API.put('/api/payments/'+id,{estadoPago:status,fechaRecaudo:status==='Pagado'?(fecha||nowStr()):null,observaciones:obs,montoCOPRecibido:copRecibido,montoUSDRecibido:usdRecibido})
      .then(function(r){if(!r)return null;return reload().then(function(fresh){if(status==='Pagado')_emitirReciboPago(recibo,fresh,fecha,obs,r.undoId);return r;});})
      // v1.18.1: faltaba el guard `if(!r)`. Ante un fallo de API (API.put atrapa el error y
      // resuelve null) este .then corria igual: cerraba el modal y anunciaba "Pago registrado"
      // pese a que la escritura NO se habia hecho. markPartial ya lo tenia bien.
      // v2.3.0: resuelve con `r` (o null) para que el llamador sepa si la escritura ocurrio —
      // PayModal lo usa para emitir el recibo SOLO si el pago se registro de verdad.
      .then(function(r){if(!r)return null;setPayModal(null);showToast(status==='Pagado'?'Pago registrado':status==='En Mora'?'Marcado en mora':'Estado actualizado');return r;});
  },[reload]);

  var markPartial=useCallback(function(id,monto,fecha,obs,usdRecibido,recibo){
    return API.post('/api/payments/'+id+'/partial',{monto:monto,fecha:fecha||nowStr(),observaciones:obs||'',montoUSD:usdRecibido||0})
      .then(function(r){if(!r)return;return reload().then(function(fresh){_emitirReciboPago(recibo,fresh,fecha||nowStr(),obs,r.undoId);return r;});})
      // v2.3.0: resuelve con `r` (o null) — ver markPay.
      .then(function(r){if(!r)return null;setPayModal(null);showToast(r.completa?'Pago completado':'Pago parcial registrado ($'+(r.restante||0).toLocaleString('es-CO')+' restante)');return r;});
  },[reload]);

  var confirmarCalc=useCallback(function(data){
    setCalcData(null);
    setLoanModal({_prefill:{},_calcPrefill:data});
    setFoco(null);setView('cartera');
  },[]);

  // v1.9.0 — Helpers de aplicacion (abono + reestructurar). Cada uno verifica cuotas
  // proximas a mora (≤5 dias) cuando hay recalculo, y muestra PreflightMoraModal antes
  // de continuar.
  // v1.17.0 — snapshot PRE-abono para el Recibo de Abono: saldo, cuota, cuotas restantes e
  // intereses ANTES del recalculo. Tras el POST el cronograma anterior ya no existe en BD.
  function _snapshotAbono(loanId){
    var l=loans.find(function(x){return x.id===loanId;});
    if(!l) return {};
    var lp=pays.filter(function(p){return p.prestamoId===loanId;});
    var esUSD=l.moneda==='USD',trm=l.trmAcordada||1;
    var orig=esUSD?Math.round(l.montoOrigen*trm):Math.round(l.montoOrigen);
    var capPag=lp.filter(function(p){return p.estadoPago==='Pagado';}).reduce(function(s,p){return s+p.abonoCapital;},0);
    var pend=lp.filter(function(p){return !esAbono(p)&&p.estadoPago==='Pendiente';}).sort(function(a,b){return a.cuotaN-b.cuotaN;});
    // `saldo` (MOTOR) se conserva a proposito: la liquidacion envia `monto = L.capitalPendiente`,
    // que esta en esa misma base; parearlo con el saldo con caja imprimiria un Paz y Salvo con
    // "saldo anterior < monto aplicado". `saldoCaja` es el que se MUESTRA como "Saldo anterior".
    // `totalPorPagar` es lo que el credito debia ANTES del cobro en la base con la que
    // el Recibo de Cobro y la Propuesta de Abono lideran su bloque de tarjetas: la suma
    // de lo que falta de cada cuota viva, vencidas incluidas. NO es el saldo de capital
    // (lleva ademas los intereses de esas cuotas). Es el `totalAntes` de `proyeccionCobro`.
    // `pendPorPagar` es la misma cifra cuota por cuota (4.1.4). Desde 2026-12-11 el recibo de pago ya no
    // imprime el total de antes; se conservan porque los lee la prueba que ata la Propuesta y el recibo.
    // `liq` es el MISMO objeto que `LiquidarModal` acaba de mostrar en pantalla: se pide al
    // helper centralizado sobre el estado PREVIO, que es el que el modal tenia a la vista.
    // Sin esto el Paz y Salvo solo recibia `monto` (= capital pendiente) y titulaba con el,
    // callando los intereses de mora que el deudor SI pago (ver la ficha del Recibo de Abono).
    // Se computa siempre, no solo al liquidar: es barato y el generador decide si lo usa.
    // `saldoCaja`, `cuota`, `pendPorPagar` y `totalPorPagar` salen de `previoCobro`: la misma pieza
    // con la que el boton "Pagó" toma el estado previo de su recibo.
    return Object.assign(previoCobro(l,lp),{saldo:Math.max(0,orig-capPag),cuotas:pend.length,
            intereses:pend.reduce(function(s,p){return s+p.interesPeriodo;},0),plazo:l.plazoMeses,
            liq:computeLiquidacion(l,lp,{})});
  }
  function _doAbono(loanId,monto,fecha,obs,montoUSD,liquidar,recalcMode,recalcValor,genRecibo,intExtra,copRecibido,liqExtra){
    var pre=_snapshotAbono(loanId);
    // Liquidar con condonacion (2026-12-10): el Paz y Salvo titula con lo que entra, asi que su `liq`
    // es el del estado YA condonado (el mismo que la ventana calculo para el total), y nombra aparte
    // lo condonado. `esperado` es el total que la ventana mostro: el servidor lo exige igual.
    var cn=(liquidar&&liqExtra&&liqExtra.condonacion)||null;
    if(cn) pre.liq=computeLiquidacion(cn.loanD,cn.paysD.filter(function(p){return p.prestamoId===loanId;}),{});
    // 3.2.0 (Fase 4) — la mora que "Cambiar fecha" consolido dentro de la cuota transitoria
    // es deuda YA causada y vive en una cuota Pendiente que la liquidacion BORRA. El deudor
    // la paga (esta en el TOTAL que vio en el modal), asi que tiene que quedar registrada:
    // viaja como interes del abono, el mismo canal del mes en curso. Sale de `pre.liq`, el
    // mismo objeto que usa el Paz y Salvo, para que papel y caja no puedan divergir.
    // OJO: se suma SOLO en la peticion. Al recibo se le sigue pasando `intExtra` a secas,
    // porque `pre.liq.total` YA lleva la mora dentro y sumarla otra vez inflaria el titular.
    var moraCons=(liquidar&&pre.liq)?Math.max(0,Math.round(pre.liq.moraConsolidada||0)):0;
    if(moraCons>0) obs=obs+' + intereses en mora consolidados: $'+moraCons.toLocaleString('es-CO');
    // Unificacion (post-4.0.0): los intereses trasladados que aun viajan en cuotas Pendientes (la
    // carga) se borran con ellas al liquidar; el deudor los paga en el TOTAL, asi que entran por el
    // mismo canal. Igual que la mora consolidada: solo en la peticion, nunca en el recibo.
    var cargaPend=(liquidar&&pre.liq)?Math.max(0,Math.round(pre.liq.cargaPendiente||0)):0;
    if(cargaPend>0) obs=obs+' + intereses trasladados de la unificación: $'+cargaPend.toLocaleString('es-CO');
    moraCons+=cargaPend;
    // 2026-12-17 — el interes de la cuota que vence HOY: esta en el TOTAL que vio en la ventana y su fila
    // (Pendiente) se borra al liquidar. Mismo canal, y tampoco se le pasa aparte al recibo: `pre.liq` lo trae.
    var intHoy=(liquidar&&pre.liq)?Math.max(0,Math.round(pre.liq.interesHoy||0)):0;
    if(intHoy>0) obs=obs+pre.liq.cuotasHoy.map(function(c){return ' + '+rotuloInteresHoy(c).toLowerCase()+' (vencía el '+fmtD(c.hasta)+'): $'+c.interes.toLocaleString('es-CO');}).join('');
    moraCons+=intHoy;
    // v1.19.0 — intExtra (interes del proximo mes al liquidar, si el checkbox esta activo) viaja al
    // backend para registrarse como ingreso real; el backend lo ignora (0) fuera de la liquidacion.
    // v2.0.0 — montoCOPRecibido = CAJA REAL del abono (solo prestamos USD). NO toca el capital
    // (que va en `monto`, a TRM pactada): el backend lo persiste en la fila del abono para que el
    // desfase cambiario quede registrado. Si es 0 el backend conserva el valor derivado de antes.
    var cuerpo={monto:monto,fecha:fecha,observaciones:obs,montoUSD:montoUSD||0,liquidar:!!liquidar,recalcMode:recalcMode||null,recalcValor:recalcValor||null,intExtra:(intExtra||0)+moraCons,montoCOPRecibido:copRecibido||0};
    if(liquidar&&liqExtra){ if(liqExtra.esperado!=null) cuerpo.esperado=Math.round(liqExtra.esperado); if(liqExtra.condonar) cuerpo.condonar=liqExtra.condonar; }
    return API.post('/api/loans/'+loanId+'/abono',cuerpo)
      .then(function(r){
        if(!r)return;
        if(r.error){showToast(r.error,'error');return;}
        // v1.9.0 — await reload antes de cerrar, para que el panel del deudor no muestre datos viejos
        return reload().then(function(fresh){
          showToast(liquidar?(cn?'Deuda liquidada · se condonaron '+fmt(cn.condonado)+' de intereses':'Deuda liquidada'):'Abono registrado');
          // v1.17.0 — el Paz y salvo con el estado YA persistido (cronograma real regenerado
          // por el backend; no se replica aqui el motor financiero).
          // genRecibo!==false: la liquidacion (que no pasa el flag) mantiene el Paz y Salvo por defecto
          // `intExtra` (el mes en curso del checkbox) se persiste como `interesPeriodo` del
          // abono, asi que es caja real: sin el, el hero de la liquidacion se quedaria corto.
          _documento('pazYSalvo',loanId,fresh,[r.undoId],genRecibo!==false,function(){
            return {abono:{monto:monto,montoUSD:montoUSD,fecha:fecha,observaciones:obs,pre:pre,recalcMode:recalcMode,liquidar:!!liquidar,intExtra:intExtra||0,diasProx:(liqExtra&&liqExtra.diasProx)||null,
              condonacion:cn?{condonado:cn.condonado,sub:cn.sub,soloDe:cn.soloDe,cobradas:cn.cobradas}:null}};
          });
        });
      });
  }
  // ── ORQUESTADOR DE COBRO EN CASCADA ─────────────────────────────────────────
  // Recorre los pasos de `planCascada` contra los endpoints que YA existen:
  // `/partial` para cada cuota En Mora y `/abono` para el remanente. El backend no
  // se entera de que hay una cascada — solo ve las mismas peticiones de siempre.
  //
  // ESTRICTAMENTE EN SERIE, nunca `Promise.all`: cada paso muta el estado que lee el
  // siguiente (saldar una cuota En Mora mueve su capital de bucket, y `/abono`
  // regenera el cronograma). Lanzarlos en paralelo seria una carrera contra la misma
  // fila.
  //
  // AL PRIMER FALLO SE CORTA. Los helpers de API no rechazan: atrapan el error y
  // resuelven `null` (por eso aqui se comprueba `!r || r.error` y no hay `.catch`,
  // misma doctrina que `_submitGuard`). Seguir tras un fallo podria encadenar
  // escrituras sobre un estado que ya no es el que se planeo, asi que se devuelve
  // que SI se aplico y que no, y el modal lo muestra en vez de cerrarse.
  //
  // Cada paso es su propia entrada en el journal: si algo queda a medias, se
  // deshace pieza por pieza desde el Historial.
  // Puerta del cobro en cascada. Hace DOS cosas antes de ejecutar:
  //   1. si el cobro trae recalculo de plazo/cuota y hay cuotas Pendientes a punto de
  //      vencer, pasa por el PreflightMoraModal — la misma proteccion que el abono
  //      directo tenia y que la cascada no heredaba: regenerar el cronograma ABSORBE
  //      esas cuotas en vez de dejarlas como deuda independiente;
  //   2. si el usuario elige marcarlas En Mora, RE-PLANIFICA con datos frescos. Es
  //      obligatorio, no un lujo: al pasar una cuota a En Mora su capital cambia de
  //      bucket y el techo del abono BAJA, asi que ejecutar el plan viejo lo haria
  //      rebotar con un 400 a mitad de la cadena. El dinero recibido no cambia; lo
  //      que cambia es contra que se aplica, y ahora incluye esas cuotas.
  function _doCobroCascada(loanId,plan,fecha,obs,genRecibo,extra){
    var ex=extra||{};
    var rc={modo:(ex.modo||'mantener'),valor:(ex.valor===undefined?null:ex.valor)};
    var necesitaPre=(rc.modo==='modificarPlazo'||rc.modo==='fijarCuota')&&
      plan.pasos.some(function(p){ return p.tipo==='abono'; });
    // Una cuota que este mismo cobro salda (la que vence hoy, 2026-12-17) no esta en riesgo: no se pregunta.
    var enRiesgo=necesitaPre?_cuotasEnRiesgo(pays,loanId).filter(function(p){
      return !plan.pasos.some(function(x){ return x.payId===p.id&&x.salda; }); }):[];
    if(enRiesgo.length===0) return _ejecutarCascada(loanId,plan,fecha,obs,genRecibo,rc);
    var loanObj=loans.find(function(l){ return l.id===loanId; });
    setPreflightDlg({
      cuotas:enRiesgo, loan:loanObj,
      onMarkMora:function(){
        return _marcarMoraBatch(enRiesgo).then(function(){
          setPreflightDlg(null);
          return reload().then(function(fresh){
            var lFresh=(fresh&&fresh[0]||[]).find(function(l){ return l.id===loanId; })||loanObj;
            var pFresh=(fresh&&fresh[1])||[];
            // Mismo dinero, mismos overrides: solo se recalcula el reparto.
            var nuevo=ex.entrada?planCascada(lFresh,pFresh,ex.entrada,ex.opts||{}):plan;
            if(!nuevo||!nuevo.ok||!nuevo.pasos.length){
              return {ok:false,hechos:[],error:'Se marcaron las cuotas en mora, pero el reparto ya no cabe. Revisa el crédito y vuelve a registrar el cobro.',pasoFallido:null};
            }
            return _ejecutarCascada(loanId,nuevo,fecha,obs,genRecibo,rc);
          });
        });
      },
      onContinue:function(){ setPreflightDlg(null); return _ejecutarCascada(loanId,plan,fecha,obs,genRecibo,rc); },
      onCancel:function(){ setPreflightDlg(null); }
    });
  }
  function _ejecutarCascada(loanId,plan,fecha,obs,genRecibo,rc){
    // Estado PREVIO, capturado antes de la primera escritura: es lo que el recibo
    // imprime como "antes" del saldo y de la cuota. Despues de la cadena ya no existe.
    var pre=_snapshotAbono(loanId);
    var estado={ok:true,hechos:[],undo:[],error:null,pasoFallido:null};
    var cadena=plan.pasos.reduce(function(prev,paso){
      return prev.then(function(){
        if(!estado.ok) return;
        var pet=paso.tipo==='partial'
          // /partial: `monto` es CAJA, `montoUSD` define la OBLIGACION extinguida.
          ? API.post('/api/payments/'+paso.payId+'/partial',{
              monto:paso.cajaCOP,fecha:fecha,observaciones:obs,montoUSD:paso.obligacionUSD||0})
          // /abono: `monto` es el CAPITAL (a TRM pactada) y `montoCOPRecibido` la CAJA.
          // recalcMode 'mantener' = conserva el plazo y baja la cuota, que es lo que el
          // preview del modal dibuja con `filasPreview`.
          // `recalcMode` ya no esta clavado en 'mantener': lo decide el usuario en el
          // mismo modal (opciones absorbidas del abono directo). El preview que aprobo
          // se dibujo con `previewRecalculo`, el mismo helper, con este mismo modo.
          : API.post('/api/loans/'+loanId+'/abono',{
              monto:paso.obligacionCOP,fecha:fecha,observaciones:obs,
              montoUSD:paso.obligacionUSD||0,montoCOPRecibido:paso.cajaCOP,
              liquidar:false,recalcMode:rc.modo,recalcValor:rc.valor,intExtra:0});
        return pet.then(function(r){
          if(!r||r.error){
            estado.ok=false;
            estado.error=(r&&r.error)||'No se pudo contactar la aplicación.';
            estado.pasoFallido=paso;
            return;
          }
          estado.hechos.push(paso);
          estado.undo.push(r.undoId);   // los N movimientos de este cobro comparten UN recibo
        });
      });
    },Promise.resolve());
    return cadena.then(function(){
      return reload().then(function(fresh){
        if(estado.ok){
          setCobroModal(null);
          showToast(plan.pasos.length>1
            ? 'Cobro registrado en '+plan.pasos.length+' movimientos'
            : 'Cobro registrado');
          // RECIBO CONSOLIDADO — un cobro en cascada son N movimientos, pero para el
          // cliente fue UNA entrega: se emite un solo comprobante. Se alimenta de
          // `estado.hechos` (lo que se aplico), NUNCA de `plan.pasos` (lo que se
          // pretendia), y del cronograma YA persistido tras el reload; el motor no se
          // replica aqui.
          //
          // SOLO en exito total. En un fallo parcial la caja de los pasos aplicados es
          // MENOR que lo que el cliente entrego, asi que el recibo declararia menos
          // dinero del recibido — un papel que juega en contra del cliente. El modal se
          // queda abierto listando que si se aplico: esa es la via de recuperacion.
          _documento('reciboPago',loanId,fresh,estado.undo,genRecibo!==false,function(){
            return {cobro:{fecha:fecha,pasos:estado.hechos,pre:pre,observaciones:obs}};
          });
        } else {
          showToast(estado.error,'error');
        }
        return estado;
      });
    });
  }
  // ── CONDONACION DE INTERESES ────────────────────────────────────────────────
  // No emite recibo ni toca caja: lo que cambia es cuanto DEBE el cliente. Por eso
  // el toast habla de deuda y no de dinero recibido, y por eso el backend marca la
  // entrada del journal con `afectaCaja: false` (sin la falsa alarma del recibo).
  function _doCondonar(loanId,cuotas,obs,monto,genPdf){
    var body={observaciones:obs||''};
    // La foto de ANTES, para el "antes" de la constancia (lo vencido y "Debes hoy").
    var loanPre=loans.find(function(l){ return l.id===loanId; });
    var paysPre=pays.filter(function(p){ return p.prestamoId===loanId; });
    // El monto escrito (post-4.1.5): el backend lo reparte de la cuota mas vieja a la mas nueva.
    // Sin el, condona todo lo condonable de las cuotas elegidas.
    if(monto!=null) body.monto=monto;
    // Sin lista, el backend condona TODAS las cuotas en mora. En credito abierto no
    // hay cuotas que enviar, asi que el campo se omite en vez de mandar un array vacio.
    if(cuotas&&cuotas.length) body.cuotas=cuotas;
    return API.post('/api/loans/'+loanId+'/condonar-intereses',body).then(function(r){
      // Los helpers de API resuelven `null` en vez de rechazar: sin este guard el
      // modal se cerraria anunciando exito sobre una escritura que no ocurrio (Bug #33).
      if(!r){showToast('No se pudo contactar la aplicación.','error');return;}
      if(r.error){showToast(r.error,'error');return;}
      return reload().then(function(fresh){
        setCondonarModal(null);
        showToast('Intereses condonados: '+fmt(r.condonado||0));
        // CONSTANCIA DE CONDONACION (post-4.1.5): el soporte del acuerdo. Se arma con lo APLICADO —la
        // respuesta del backend (que se condono en cada cuota) y el cronograma ya persistido tras el
        // reload—, nunca con lo que el modal planeaba. Solo si la escritura ocurrio.
        _documento('condonacion',loanId,fresh,[r.undoId],genPdf!==false,function(){
          return {condonacion:{fecha:nowStr(),condonado:r.condonado,cuotas:r.cuotas||[],observaciones:obs,pre:{loan:loanPre,pays:paysPre}}};
        });
      });
    });
  }
  // ── CONGELAR / DESCONGELAR (post-4.1.6, Fase 1) ───────────────────────────
  // El modal manda la decision (fecha, cobrar o perdonar los dias corridos, primer pago); el backend
  // lo recalcula todo y deja una entrada para deshacer. Sin caja ni recibo. Mismo guard que la
  // condonacion: los helpers de API resuelven null en vez de rechazar (Bug #33).
  function _doCongelar(loanId,body){
    return API.post('/api/loans/'+loanId+'/congelar',body).then(function(r){
      if(!r){showToast('No se pudo contactar la aplicación.','error');return;}
      if(r.error){showToast(r.error,'error');return;}
      return reload().then(function(){
        setCongelarModal(null);
        showToast(r.cierre?'Préstamo congelado: la cuota de cierre queda en '+fmt(r.cierre.interes):'Préstamo congelado');
      });
    });
  }
  function _doDescongelar(loanId,body){
    return API.post('/api/loans/'+loanId+'/descongelar',body).then(function(r){
      if(!r){showToast('No se pudo contactar la aplicación.','error');return;}
      if(r.error){showToast(r.error,'error');return;}
      return reload().then(function(){
        setDescongelarModal(null);
        showToast(r.primera?'Préstamo descongelado: primera cuota de '+fmt(r.primera.cuota):'Préstamo descongelado');
      });
    });
  }
  // ── UNIFICAR (post-4.0.0) ──────────────────────────────────────────────────
  // El modal manda las DECISIONES y lo que el usuario vio; el server lo recalcula todo, cierra los
  // viejos sin perder caja, crea el nuevo y deja UNA entrada para deshacer. La constancia se emite
  // solo si la escritura ocurrio (mismo patron que los recibos: nunca un papel de algo no hecho).
  function _doUnificar(body,plan,genDoc){
    var nombre=unificarModal?unificarModal.nombre:'';
    return API.post('/api/unificaciones',body).then(function(r){
      if(!r){showToast('No se pudo contactar la aplicación.','error');return;}
      if(r.error){showToast(r.error,'error');return;}
      return reload().then(function(){
        setUnificarModal(null);
        showToast('Préstamos unificados en uno nuevo');
        // Su papel no sale del credito sino del plan que se vio en la ventana (el server lo exige igual).
        emitirDocumento({tipo:'unificacion',datos:{plan:plan,deudor:properCase(nombre),nuevoId:r.nuevoId},undo:[r.undoId],emitir:!!genDoc,datosPago:cfg.datos_pago}).then(loadDocs);
        navTo('cartera',{nombre:nombre,loanId:r.nuevoId});
      });
    });
  }
  function _doReestructurar(loanId,mode,valor){
    return API.post('/api/loans/'+loanId+'/reestructurar',{recalcMode:mode,recalcValor:valor})
      .then(function(r){
        if(!r)return;
        if(r.error){showToast(r.error,'error');return;}
        // v1.9.0 — await reload antes de cerrar
        return reload().then(function(){
          setRestructureModal(null);
          showToast('Préstamo reestructurado');
        });
      });
  }
  function _marcarMoraBatch(cuotas){
    var promises=cuotas.map(function(p){
      return API.put('/api/payments/'+p.id,{estadoPago:'En Mora',fechaRecaudo:null,observaciones:p.observaciones||'',montoCOPRecibido:0,montoUSDRecibido:0});
    });
    return Promise.all(promises);
  }
  // El abono a capital que usa Liquidar deuda. Desde 4.1.4 es su UNICO llamador (el formulario de
  // abono se borro), y Liquidar no recalcula el cronograma, asi que el pre-flight de mora que vivia
  // aqui ya no tenia por donde dispararse. Se devuelve la promesa: LiquidarModal libera su guarda
  // anti doble-submit con ella.
  var registrarAbono=useCallback(function(loanId,monto,fecha,obs,montoUSD,liquidar,recalcMode,recalcValor,genRecibo,intExtra,copRecibido,liqExtra){
    return _doAbono(loanId,monto,fecha,obs,montoUSD,liquidar,recalcMode,recalcValor,genRecibo,intExtra,copRecibido,liqExtra);
  },[reload,pays,loans]);
  var reestructurarPrestamo=useCallback(function(loanId,mode,valor){
    var enRiesgo=_cuotasEnRiesgo(pays,loanId);
    // v1.18.1: se devuelve la promesa para que RestructureModal libere su guarda (mismo
    // patron que registrarAbono). En la rama de pre-flight se devuelve undefined a proposito:
    // el modal libera de inmediato porque el control pasa al PreflightMoraModal.
    if(enRiesgo.length===0){return _doReestructurar(loanId,mode,valor);}
    var loanObj=loans.find(function(l){return l.id===loanId;});
    setPreflightDlg({
      cuotas:enRiesgo,loan:loanObj,
      // v1.18.1: se devuelve la promesa para que PreflightMoraModal libere su guarda.
      onMarkMora:function(){return _marcarMoraBatch(enRiesgo).then(function(){setPreflightDlg(null);return _doReestructurar(loanId,mode,valor);});},
      onContinue:function(){setPreflightDlg(null);return _doReestructurar(loanId,mode,valor);},
      onCancel:function(){setPreflightDlg(null);}
    });
  },[reload,restructureModal,pays,loans]);

  var metrics=useMemo(function(){
    var td=nowStr(),thisM=td.slice(0,7),nxtW=addDays(td,7);
    var active=loans.filter(function(l){return l.estado==='Activo';});
    // Cuotas del CRONOGRAMA. Excluye abonos y CORTES de interes diario: un corte es un
    // evento ya consumado, no una obligacion del mes — contarlo inflaria el ESPERADO
    // del Recaudo con dinero que ya entro. Antes se llamaba `noAbono`, nombre que con
    // el tercer tipo de fila paso a mentir.
    var esCuota=function(p){return esCuotaRegular(p);};
    var mp=pays.filter(function(p){return p.fechaPago.startsWith(thisM)&&esCuota(p);});
    var mora=pays.filter(function(p){return p.estadoPago==='En Mora'&&esCuota(p);});
    // v1.9.x — Recaudo del mes con logica de flujo de caja estricta. Mora arrastrada
    // ya no contamina el "esperado": solo cuenta lo que vence este mes. La mora
    // recuperada (cuotas de otros meses pagadas durante este mes) si suma al "recibido"
    // y aparece en la lista para visibilidad operativa.
    var moraRecuperadaMes=pays.filter(function(p){
      return esCuota(p)
        && !p.fechaPago.startsWith(thisM)
        && p.estadoPago==='Pagado'
        && p.fechaRecaudo
        && p.fechaRecaudo.startsWith(thisM);
    });
    // Ganancia real historica: `gananciaDe` (regla del PO, 2026-09-13), sobre TODAS las filas
    // — cuotas saldadas, parciales en vuelo y abonos—, porque el interes cobrado vive en las tres.
    // Es el MISMO helper del grafico mensual (DashView) y de Rendimiento, asi que el valor de la
    // tarjeta es la suma exacta de los puntos del grafico y de las ganancias por prestamo.
    var loanCurrency={},loanRatio={};loans.forEach(function(l){loanCurrency[l.id]=l.moneda;loanRatio[l.id]=ratioCapitalizado(l);});
    var totalInteresesRecibidos=pays.reduce(function(s,p){
      return s+gananciaDe(p, loanCurrency[p.prestamoId]==='USD', loanRatio[p.prestamoId]).total;
    },0);
    // Saldo real pendiente por préstamo activo (capital - capital recuperado)
    // KPI "Saldo Pendiente" del Inicio. Fase 3: capital vivo = original - CAPITAL IMPUTADO.
    // Antes restaba el parcial COMPLETO, mezclando interes dentro de una cifra de capital y
    // dando un numero distinto al del perfil del deudor para el mismo prestamo.
    var totalDeuda=active.reduce(function(s,l){
      var orig=l.moneda==='USD'?Math.round(l.montoOrigen*l.trmAcordada):Math.round(l.montoOrigen);
      var capImp=pays.filter(function(p){return p.prestamoId===l.id;})
        .reduce(function(a,p){return a+imputarCobros(p).totales.capital;},0);
      return s+Math.max(0,orig-Math.round(capImp));
    },0);
    // ESPERADO = SOLO cuotas con fechaPago en el mes actual (la meta real, sin mora arrastrada)
    var esperadoTot=mp.reduce(function(s,p){return s+p.cuotaTotal;},0);
    // RECIBIDO (Cobros del Mes) = flujo de caja real por FECHA DE TRANSACCION via cobrosDe():
    // ledger de recibos (cada parcial en su dia exacto + el pago final) con fallback a fechaRecaudo.
    // Incluye parciales EN CURSO y abonos a capital. Definicion IDENTICA a la curva diaria del
    // Resumen (`modeloResumen`, 3.4.0) -> la cifra == el ultimo punto de la curva, sin doble conteo.
    var recibidoTot=pays.reduce(function(s,p){
      return s+cobrosDe(p).reduce(function(a,e){return a+(e.fecha.slice(0,7)===thisM?e.cop:0);},0);
    },0);
    return {
      totalCartera:totalDeuda,
      activeCount:active.length,
      esperado:esperadoTot,
      recibido:recibidoTot,
      mora:mora,totalMora:mora.reduce(function(s,p){return s+pendCuota(p);},0),
      totalInteresesRecibidos:totalInteresesRecibidos,
      hoy:pays.filter(function(p){return p.estadoPago==='Pendiente'&&p.fechaPago===td;})
              .sort(function(a,b){return a.nombreCliente.localeCompare(b.nombreCliente);}),
      proximos:pays.filter(function(p){return p.estadoPago==='Pendiente'&&p.fechaPago>td&&p.fechaPago<=nxtW;})
                   .sort(function(a,b){return a.fechaPago.localeCompare(b.fechaPago);}),
      pronto:pays.filter(function(p){return p.estadoPago==='Pendiente'&&p.fechaPago>td&&p.fechaPago<=addDays(td,3);})
                 .sort(function(a,b){return a.fechaPago.localeCompare(b.fechaPago);}),
      // Lista expandida: cuotas del mes actual (todos los estados) + mora recuperada este mes
      // (NO incluye mora historica pendiente — esa vive en la tarjeta "Pagos en Mora")
      recaudoList:mp.concat(moraRecuperadaMes)
                   .sort(function(a,b){return a.fechaPago.localeCompare(b.fechaPago)||a.nombreCliente.localeCompare(b.nombreCliente);})
    };
  },[loans,pays]);

  // Deudores: agrupar loans por nombre
  var deudores=useMemo(function(){
    var map={};
    loans.forEach(function(l){
      var key=l.nombre;
      if(!map[key]) map[key]={nombre:l.nombre,cedula:l.cedula,telefono:l.telefono,loans:[],totalSaldo:0,totalSaldoUSD:0,mora:0};
      map[key].loans.push(l);
      if(l.estado==='Activo'){
        var origL=l.moneda==='USD'?Math.round(l.montoOrigen*l.trmAcordada):Math.round(l.montoOrigen);
        // Fase 2: el saldo mostrado descuenta el CAPITAL imputado, no el parcial completo. Restar
        // `partialPend` crudo descontaba de una cifra de capital una plata que en parte era interes,
        // y ademas contradecia al panel de Flujo de Caja del mismo perfil (medido: $200.000 de
        // diferencia entre la cabecera y la tabla, sobre el mismo prestamo).
        var capImpL=pays.filter(function(p){return p.prestamoId===l.id;})
          .reduce(function(s,p){return s+imputarCobros(p).totales.capital;},0);
        var saldoLoan=Math.max(0,origL-Math.round(capImpL));
        map[key].totalSaldo+=saldoLoan;
        if(l.moneda==='USD'&&l.trmAcordada>0) map[key].totalSaldoUSD+=Math.round(saldoLoan/l.trmAcordada*100)/100;
      }
    });
    // Add mora count per deudor
    pays.forEach(function(p){
      if(p.estadoPago==='En Mora'){
        var loan=null;
        for(var i=0;i<loans.length;i++){if(loans[i].id===p.prestamoId){loan=loans[i];break;}}
        if(loan&&map[loan.nombre]) map[loan.nombre].mora++;
      }
    });
    return Object.values(map).sort(function(a,b){
      var aActivos=a.loans.filter(function(l){return l.estado==='Activo';});
      var bActivos=b.loans.filter(function(l){return l.estado==='Activo';});
      // Activos primero, inactivos al final
      if(aActivos.length>0&&bActivos.length===0) return -1;
      if(aActivos.length===0&&bActivos.length>0) return 1;
      if(aActivos.length===0&&bActivos.length===0) return a.nombre.localeCompare(b.nombre);
      // Entre activos: más nuevo arriba, más viejo abajo
      var aFecha=aActivos.reduce(function(min,l){return l.fechaInicio<min?l.fechaInicio:min;},aActivos[0].fechaInicio);
      var bFecha=bActivos.reduce(function(min,l){return l.fechaInicio<min?l.fechaInicio:min;},bActivos[0].fechaInicio);
      return bFecha.localeCompare(aFecha);
    });
  },[loans,pays]);


  // Busqueda global: ignora tildes y reconoce codigos FC (`opBuscarGlobal`, core/operacion.js).
  var gResults=useMemo(function(){
    return opBuscarGlobal(gQ,deudores,loans,pays);
  },[gQ,deudores,loans,pays]);

  function openGSearch(){setGSearch(true);setGQ('');}
  function closeGSearch(){setGSearch(false);setGQ('');}

  // 3.5.0 — abrir un deudor (desde el Resumen, la busqueda o cualquier nombre) = ir a Cartera con
  // ese deudor, y si se sabe, ese prestamo, abierto en el panel. Antes abria el modal del perfil.
  function openDebtorByName(nombre,loanId,payId){
    navTo('cartera',{nombre:nombre,loanId:loanId||null,payId:payId||null});
  }
  // Las acciones del panel del deudor: las mismas puertas de siempre (modales de App). El panel
  // no se cierra al abrirlas, asi que ya no hay `fromDeudor` que restaurar al terminar.
  var accionesOp={
    onCobro:function(l){setCobroModal({loan:l});},
    onCorte:function(l){setCorteModal({loan:l});},
    onLiquidar:function(l){setLiquidarModal({loan:l});},
    onReestructurar:function(l){setRestructureModal({loan:l});},
    onCambiarDia:function(l){setCambioDiaModal({loan:l});},
    onCondonar:function(l){setCondonarModal({loan:l});},
    onCongelar:function(l){setCongelarModal({loan:l});},
    onDescongelar:function(l){setDescongelarModal({loan:l});},
    onUnificar:function(d,activos){setUnificarModal({nombre:d.nombre,ids:activos.map(function(l){return l.id;})});},
    // El recibo general es del DEUDOR: pregunta por el interes en curso (si aplica) y lo imprime.
    onReciboGeneral:function(nombre,ls){abrirReciboGeneral(ls,pays,nowStr(),cfg.datos_pago,function(){setReciboGeneralModal({nombre:nombre,ids:ls.map(function(l){return l.id;})});});},
    onEdit:function(l){setLoanModal(l);},
    onDelete:delLoan,
    onForceClose:forceCloseLoan,
    onNewLoan:function(d){setLoanModal({_prefill:{nombre:d.nombre,cedula:d.cedula,telefono:d.telefono}});}
  };

  // Mientras llegan los datos: la misma marca y la misma barra de la ventana de arranque (rediseño v4).
  if(loading) return h(V4Arranque);

  var navSections=[
    {key:'prestamos',label:'Préstamos',items:[
      ['dashboard','home','Resumen'],
      ['cobros','check2','Cobros'],
      ['cartera','users','Cartera'],
      ['rendimiento','trending','Rendimiento'],
      ['calculadora','calc','Calculadora'],
      ['historial','activity','Historial']
    ]},
    {key:'deudas',label:'Deudas',items:[
      ['deudas','wallet','Mis Deudas']
    ]}
  ];
  var navStandalone=[['desarrollador','settings','Desarrollador']];
  // Lista plana derivada (para el lookup de icono+label de la vista actual en el header).
  var nav=navSections.reduce(function(acc,s){return acc.concat(s.items);},[]).concat(navStandalone);

  // `destino` (opcional): en Cobros, el tramo que abrir ('vencido', 'semana'...); en Cartera, el
  // deudor a enfocar ({nombre, loanId, payId}). Sin el, la vista abre en su estado normal: un foco
  // viejo no puede reabrir a nadie al volver desde el menu.
  function navTo(id,destino){
    if(id==='cobros') setTramoCobros(destino?{tramo:destino,t:Date.now()}:null);
    if(id==='cartera') setFoco(destino?Object.assign({t:Date.now()},destino):null);
    setView(id);setMenuOpen(false);
    // 3.7.0: cada pestana abre desde arriba. El area de contenido es la misma para todas y conservaba el
    // desplazamiento de la anterior: el enlace del final del Resumen dejaba a Rendimiento a media pagina.
    try{ var mc=document.querySelector('.main-content'); if(mc) mc.scrollTop=0; }catch(_){}
    if(id==='historial') loadHistorial();
    if(id==='deudas') loadDebts();
  }

  // Acordeon del sidebar: alterna una seccion y persiste el estado en localStorage (sobrevive F5).
  function toggleNavSection(key){
    setNavOpen(function(prev){
      var next=Object.assign({},prev); next[key]=!next[key];
      try{ localStorage.setItem('navSections',JSON.stringify(next)); }catch(_){}
      return next;
    });
  }

  var sidebarCollapsed = menuOpen;
  function toggleSidebar(){ setMenuOpen(!menuOpen); }

  return h('div',{className:'app-layout'},
    // ── Sidebar ── (rediseño v4: estilos en public/css/base.css, clases .sidebar-* / .nav-*)
    h('div',{className:'sidebar'+(menuOpen?' collapsed':'')},
      h('div',{className:'sidebar-header'},
        h('span',{className:'sidebar-marca'},h(Ico,{name:'briefcase',size:18})),
        h('div',null,
          h('div',{className:'sidebar-nombre'},'Cartera'),
          h('div',{className:'sidebar-activos'},metrics.activeCount+' activos'))),
      h('div',{className:'sidebar-nav'},
        navSections.map(function(sec){
          var open=navOpen[sec.key]!==false;
          return h('div',{key:sec.key,className:'nav-grupo'},
            h('button',{className:'nav-seccion',onClick:function(){toggleNavSection(sec.key);}},
              h('span',null,sec.label),
              h(Ico,{name:open?'chevdown':'chevright',size:14})),
            open?sec.items.map(function(item){
              var id=item[0],icon=item[1],label=item[2];
              return h('button',{key:id,className:'nav-item'+(view===id?' active':''),onClick:function(){navTo(id);}},
                h(Ico,{name:icon,size:18}),label);
            }):null);
        }),
        h('div',{className:'nav-sep'}),
        navStandalone.map(function(item){
          var id=item[0],icon=item[1],label=item[2];
          return h('button',{key:id,className:'nav-item'+(view===id?' active':''),onClick:function(){navTo(id);}},
            h(Ico,{name:icon,size:18}),label);
        }))),
    // ── Main Area ── (encabezado: clases .mh-* de base.css)
    h('div',{className:'main-area'},
      h('div',{className:'main-header'},
        h('button',{className:'mh-menu',onClick:toggleSidebar},
          h(Ico,{name:'menu',size:22})),
        h('div',{className:'mh-titulo'},
          h(Ico,{name:nav.find(function(n){return n[0]===view;})?nav.find(function(n){return n[0]===view;})[1]:'home',size:18}),
          h('span',null,nav.find(function(n){return n[0]===view;})?nav.find(function(n){return n[0]===view;})[2]:'Inicio')),
        h('div',{style:{flex:1}}),
        h('div',{className:'mh-acciones'},
          metrics.pronto.length>0&&h('div',{className:'mh-badge pronto',onClick:function(){navTo('cobros','semana');},title:'Cuotas por vencer en 3 días'},
            h(Ico,{name:'clock',size:12}),metrics.pronto.length,' pronto'),
          metrics.mora.length>0&&h('div',{className:'mh-badge mora',onClick:function(){navTo('cobros','vencido');}},
            h(Ico,{name:'bell',size:12}),metrics.mora.length,' mora'),
          h('button',{className:'mh-btn',onClick:openGSearch},
            h(Ico,{name:'search',size:14})),
          // La version que corre: abre «Novedades», la misma ventana que sale sola al actualizar.
          appVersion&&h('button',{type:'button',className:'cab-version',onClick:function(){setNovedades(appVersion);},'aria-haspopup':'dialog','aria-label':'Versión '+appVersion+': ver las novedades',title:'Novedades de cada versión'},'v'+appVersion),
          h('button',{className:'mh-btn',onClick:toggleTheme,title:theme==='dark'?'Tema claro':'Tema oscuro'},
            h(Ico,{name:theme==='dark'?'sun':'moon',size:14})))),
      globalUpdate&&globalUpdate.status==='available'&&h('div',{style:{background:'var(--green-bg)',border:'1px solid var(--green-bd)',padding:'10px 20px',display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,flexShrink:0}},
        h('div',{style:{display:'flex',alignItems:'center',gap:8}},
          h(Ico,{name:'download',size:16,color:'var(--green)'}),
          h('span',{style:{fontSize:12,color:'var(--green)',fontWeight:600}},'Nueva versión v'+globalUpdate.version+' disponible')),
        h('div',{style:{display:'flex',gap:8}},
          h('button',{onClick:function(){window.electronAPI.downloadUpdate();},style:{background:'var(--green2)',color:'#fff',border:'none',borderRadius:8,padding:'6px 14px',fontSize:11,fontWeight:600,cursor:'pointer',fontFamily:'inherit'}},'Descargar'),
          h('button',{onClick:function(){setGlobalUpdate(null);},style:{background:'none',border:'none',cursor:'pointer',padding:4,display:'flex'}},
            h(Ico,{name:'x',size:14,color:'var(--green)'})))),
      globalUpdate&&globalUpdate.status==='downloading'&&h('div',{style:{background:'var(--blue-bg)',border:'1px solid var(--blue-bd)',padding:'10px 20px',display:'flex',alignItems:'center',gap:10,flexShrink:0}},
        h(Ico,{name:'download',size:16,color:'var(--blue)'}),
        h('div',{style:{flex:1}},
          h('div',{style:{fontSize:12,color:'var(--blue)',fontWeight:600,marginBottom:4}},'Descargando actualización... '+(globalUpdate.percent||0)+'%'),
          h('div',{style:{background:'var(--bg3)',borderRadius:6,height:5,overflow:'hidden'}},
            h('div',{style:{width:(globalUpdate.percent||0)+'%',height:'100%',background:'var(--blue)',borderRadius:6,transition:'width .3s'}})))),
      globalUpdate&&globalUpdate.status==='downloaded'&&h('div',{style:{background:'var(--green-bg)',border:'1px solid var(--green-bd)',padding:'10px 20px',display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,flexShrink:0}},
        h('div',{style:{display:'flex',alignItems:'center',gap:8}},
          h(Ico,{name:'check',size:16,color:'var(--green)'}),
          h('span',{style:{fontSize:12,color:'var(--green)',fontWeight:600}},'v'+globalUpdate.version+' lista para instalar')),
        h('button',{onClick:function(){window.electronAPI.installUpdate();},style:{background:'var(--green2)',color:'#fff',border:'none',borderRadius:8,padding:'6px 14px',fontSize:11,fontWeight:600,cursor:'pointer',fontFamily:'inherit'}},'Reiniciar e instalar')),
      h('div',{className:'main-content'},
      view==='dashboard'  && h(DashView,  {metrics:metrics,isEmpty:loans.length===0,onNav:navTo,loans:loans,pays:pays,onNameClick:openDebtorByName,onNewLoan:function(){navTo('cartera');setLoanModal('new');}}),
      // 3.5.0 — Cobros (antes Pagos) y Cartera (antes Cartera + Deudores), con el panel del
      // deudor al lado. La `key` remonta la vista cuando llega un tramo o un foco nuevo.
      view==='cobros'     && h(CobrosView,{key:'cb'+(tramoCobros?tramoCobros.t:0),tramo:tramoCobros?tramoCobros.tramo:null,renombres:renombres.current,loans:loans,pays:pays,deudores:deudores,hoy:nowStr(),acciones:accionesOp,onPay:openPayModal,datosPago:cfg.datos_pago,showToast:showToast}),
      view==='cartera'    && h(CarteraView,{key:'ct'+(foco?foco.t:0),foco:foco,memoria:memCartera.current,onMemoria:ctGuardarMemoria,renombres:renombres.current,loans:loans,pays:pays,deudores:deudores,hoy:nowStr(),acciones:accionesOp,onPay:openPayModal,onNuevo:function(){setLoanModal('new');},datosPago:cfg.datos_pago,showToast:showToast}),
      view==='rendimiento'&& h(PortfolioView,{loans:loans,pays:pays,onNav:navTo,onNameClick:openDebtorByName}),
      view==='calculadora'&& h(CalcView,   {onConfirm:confirmarCalc}),
      view==='historial'   && h(HistorialView,{actLog:actLog,undoLog:undoLog,documentos:docs,onDocumento:abrirDocumento,loans:loans,onNameClick:openDebtorByName,onUndo:function(entry){setUndoDlg(entry);},
        onRefresh:function(){loadHistorial().then(function(){showToast('Historial actualizado');});}}),
      view==='deudas'      && h(DebtsView,{debts:debts,onReload:loadDebts,onNew:function(){setDebtModal('new');},onPay:function(d,tipo){setDebtPayModal({debt:d,tipo:tipo||'abono'});},onEdit:function(d){setDebtModal(d);},onDelete:function(d){setDebtDelete(d);}}),
      view==='desarrollador'&& h(DevView,  {showToast:showToast,isMac:isMac,onNeedsRestart:function(){setNeedsRestart(true);},onSync:recalculate,onConfirm:function(cfg){setConfirmDlg(cfg);},loans:loans,pays:pays,datosPago:cfg.datos_pago,onSaveConfig:saveConfig}))
    ), /* end main-area */
    loanModal&&h(LoanModal,{loan:loanModal==='new'?null:loanModal,trm:cfg.trm,pays:pays,clientes:deudores,onSave:saveLoan,onClose:function(){setLoanModal(null);}}),
    payModal &&h(PayModal, {pay:payModal.pay,loan:payModal.loan,allPays:pays,onMark:markPay,onPartial:markPartial,onClose:function(){setPayModal(null);}}),
    debtModal&&h(DebtModal,{debt:debtModal==='new'?null:debtModal,onSave:saveDebt,onClose:function(){setDebtModal(null);},existingAcreedores:existingAcreedores}),
    // `key` por (deuda, tipo): sin el, al pasar de un modal a otro sin desmontar, React
    // REUTILIZA la instancia y `useState(tipoInicial)` —que solo siembra en el montaje—
    // se ignora. Medido: abrir "+ Cargo" y luego "Abonar" dejaba el selector en Cargo.
    debtPayModal&&h(DebtPayModal,{key:debtPayModal.debt.id+'|'+debtPayModal.tipo,debt:debtPayModal.debt,tipoInicial:debtPayModal.tipo,onSave:payDebt,onClose:function(){setDebtPayModal(null);}}),
    debtDelete&&h(DeleteDebtModal,{debt:debtDelete,onConfirm:function(){var id=debtDelete.id;setDebtDelete(null);deleteDebt(id);},onClose:function(){setDebtDelete(null);}}),
    cobroModal&&h(CobroModal,{loan:cobroModal.loan||cobroModal,pays:pays,onConfirm:_doCobroCascada,
      onClose:function(){setCobroModal(null);},
      // CTA a Liquidar: si el dinero supera todo lo que el credito
      // debe hoy, la herramienta correcta es Liquidar, no capar el monto en silencio.
      onRequestLiquidar:function(l){setCobroModal(null);setLiquidarModal({loan:l});}}),
    unificarModal&&h(UnificarModal,{deudor:properCase(unificarModal.nombre),hoy:nowStr(),pays:pays,
      loans:loans.filter(function(l){return unificarModal.ids.indexOf(l.id)!==-1&&l.estado==='Activo';}),
      onClose:function(){setUnificarModal(null);},
      onPropuesta:function(plan){generatePropuestaUnificacion(plan,properCase(unificarModal.nombre),{datosPago:cfg.datos_pago});},
      onConfirmar:_doUnificar}),
    reciboGeneralModal&&h(ReciboGeneralModal,{deudor:properCase(reciboGeneralModal.nombre),hoy:nowStr(),pays:pays,
      loans:loans.filter(function(l){return reciboGeneralModal.ids.indexOf(l.id)!==-1;}),
      onClose:function(){setReciboGeneralModal(null);},
      onGenerar:function(opts){
        generateReciboGeneral(loans.filter(function(l){return reciboGeneralModal.ids.indexOf(l.id)!==-1;}),pays,cfg.datos_pago,opts);
        setReciboGeneralModal(null);}}),
    condonarModal&&h(CondonarModal,{loan:condonarModal.loan||condonarModal,pays:pays,onConfirm:_doCondonar,
      onClose:function(){setCondonarModal(null);}}),
    congelarModal&&h(CongelarModal,{loan:congelarModal.loan,pays:pays,hoy:nowStr(),onConfirm:_doCongelar,
      onClose:function(){setCongelarModal(null);}}),
    descongelarModal&&h(DescongelarModal,{loan:descongelarModal.loan,pays:pays,hoy:nowStr(),onConfirm:_doDescongelar,
      onClose:function(){setDescongelarModal(null);}}),
    corteModal&&h(CorteModal,{loan:corteModal.loan||corteModal,pays:pays,onSave:registrarCorte,
      onClose:function(){setCorteModal(null);}}),
    // 3.5.0 — el modal publica el cambio el mismo (como lo hacia dentro del perfil) y muestra el
    // comprobante con lo que el backend registro; aqui solo se recargan los datos.
    cambioDiaModal&&h(CambiarDiaModal,{loan:cambioDiaModal.loan,pays:pays,onReload:reload,onClose:function(){setCambioDiaModal(null);}}),
    // v2.0.0 — LiquidarModal a nivel App. La logica de confirmacion es la MISMA de v1.19.0:
    // registrarAbono(...,liquidar=true,...) con el mismo obs y el mismo intExtra.
    // 3.1.0 — el cronograma de un prestamo recien creado (ver doSaveLoan). Desde el panel del
    // deudor el mismo modal lo abre DeudorPanel, sin pasar por aqui.
    cronoPdfModal&&h(CronogramaPdfModal,{loan:cronoPdfModal.loan,pays:cronoPdfModal.pays,
      titulo:'Cronograma PDF',okLabel:'Generar PDF',
      mensaje:'¿Deseas generar el cronograma de pagos en PDF para enviar al deudor?',
      onClose:function(){setCronoPdfModal(null);}}),
    liquidarModal&&h(LiquidarModal,{loan:liquidarModal.loan,pays:pays,datosPago:cfg.datos_pago,
      onClose:function(){setLiquidarModal(null);},
      onConfirm:function(loanId,monto,intExtra,liqExtra){
        // La observacion dice de que cuota es el interes que se cobro por adelantado (2026-12-17).
        var obs='Liquidación total'+(intExtra>0?' + '+((liqExtra&&liqExtra.interesDe)||'interés del periodo en curso')+' por adelantado: $'+Math.round(intExtra).toLocaleString('es-CO'):'');
        if(liqExtra&&liqExtra.condonacion) obs+=' — se condonaron $'+Math.round(liqExtra.condonacion.condonado).toLocaleString('es-CO')+' de intereses';
      // v1.18.1: se devuelve la promesa para que el modal de liquidacion libere su guarda (antes
      // la unica proteccion era accidental: el modal se desmontaba en el mismo click).
      // 2026-12-10: `liqExtra` trae el total que la ventana mostro y la condonacion del mismo paso.
      var _p=registrarAbono(loanId,monto,nowStr(),obs,0,true,null,null,undefined,intExtra,0,liqExtra);setLiquidarModal(null);return _p;}}),
    restructureModal&&h(RestructureModal,{loan:restructureModal.loan||restructureModal,pays:pays,onSave:reestructurarPrestamo,onClose:function(){setRestructureModal(null);}}),
    preflightDlg&&h(PreflightMoraModal,{cuotas:preflightDlg.cuotas,loan:preflightDlg.loan,onMarkMora:preflightDlg.onMarkMora,onContinue:preflightDlg.onContinue,onCancel:preflightDlg.onCancel}),
    confirmDlg&&h(ConfirmModal,Object.assign({},confirmDlg,{onCancel:function(){setConfirmDlg(null);}})),
    // "La Bestia" Fase 2 — confirmacion de deshacer, con los candados C (>24h) y D (recibo).
    undoDlg&&h(ConfirmUndoModal,{entry:undoDlg,onConfirm:confirmarUndo,onClose:function(){setUndoDlg(null);}}),
    // Las novedades de cada version (componentes/arranque.js): solas tras actualizar o desde la pildora.
    novedades&&h(NovedadesModal,{desde:novedades,changelogs:CHANGELOGS,onClose:function(){setNovedades(null);}}),
    // Ninguna ventana se cierra con un clic afuera ni con Escape, solo con su boton (regla del PO; `modales` I).
    errorDlg&&h('div',{className:'modal-overlay'},
      h('div',{className:'modal-panel',style:{maxWidth:400}},
        h('div',{className:'modal-handle'}),
        h('div',{style:{textAlign:'center',marginBottom:14}},
          h('div',{style:{marginBottom:6}},h(Ico,{name:'alert',size:28,color:'var(--yellow)'})),
          h('div',{style:{fontWeight:700,fontSize:17,color:'var(--yellow)'}},errorDlg.title||'Error')),
        h('div',{style:{marginBottom:16}},
          errorDlg.messages.map(function(msg,i){
            return h('div',{key:i,style:{padding:'8px 12px',marginBottom:6,background:'var(--yellow-bg)',border:'1px solid var(--yellow)',borderRadius:8,fontSize:13,color:'var(--text)',whiteSpace:'pre-wrap'}},msg);
          })),
        h('button',{onClick:function(){setErrorDlg(null);},style:{width:'100%',padding:'10px 0',background:'var(--bg4)',color:'var(--text)',border:'1px solid var(--border)',borderRadius:10,fontWeight:700,fontSize:14,cursor:'pointer'}},'Entendido'))),
    gSearch&&h('div',{className:'gsearch-overlay'},
      h('div',{className:'gsearch-box'},
        h('div',{style:{position:'relative'}},
          h('div',{style:{position:'absolute',left:14,top:'50%',transform:'translateY(-50%)',display:'flex'}},h(Ico,{name:'search',size:16,color:'var(--green)'})),
          h('input',{className:'gsearch-input',value:gQ,onChange:function(e){setGQ(e.target.value);},placeholder:'Buscar cliente, préstamo, pago o código FC-…',autoFocus:true}),
          h('button',{type:'button',className:'gsearch-x',onClick:closeGSearch,title:'Cerrar','aria-label':'Cerrar'},h(Ico,{name:'x',size:14,sw:2.4}))),
        gResults.length>0&&h('div',{className:'gsearch-results'},
          gResults.map(function(r,i){
            var catColor=r.type==='deudor'?'var(--blue)':r.type==='prestamo'?'var(--green)':r.type==='factura'?'var(--purple)':'var(--yellow)';
            var catBg=r.type==='deudor'?'var(--blue-bg)':r.type==='prestamo'?'var(--green-bg)':r.type==='factura'?'var(--purple-bg)':'var(--yellow-bg)';
            var catLabel=r.type==='deudor'?'DEUDOR':r.type==='prestamo'?'PRÉSTAMO':r.type==='factura'?'FACTURA':'PAGO';
            return h('div',{key:i,className:'gsearch-item',onClick:function(){
              closeGSearch();
              if(r.type==='deudor') openDebtorByName(r.data.nombre);
              else if(r.type==='prestamo') openDebtorByName(r.data.nombre,r.data.id);
              else if(r.type==='pago') openPayModal(r.data);
              // Una factura (incluso de una cuota ya pagada) abre su prestamo con esa cuota marcada.
              else if(r.type==='factura') openDebtorByName(r.data.nombreCliente,r.data.prestamoId,r.data.id);
            }},
              h('span',{className:'gsearch-cat',style:{background:catBg,color:catColor}},catLabel),
              h('div',{style:{flex:1,minWidth:0}},
                h('div',{style:{fontSize:13,fontWeight:600,color:'var(--text)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}},r.label),
                h('div',{style:{fontSize:11,color:'var(--text3)',marginTop:1}},r.sub)));
          })),
        gQ.length>=2&&gResults.length===0&&h('div',{style:{padding:'20px 16px',textAlign:'center',color:'var(--text3)',fontSize:12}},'Sin resultados para "'+gQ+'"'))),
    toast&&h('div',{className:'toast'+(toast.out?' out':''),style:{background:toast.type==='error'?'var(--red-bg)':'var(--green-bg)',border:'1px solid '+(toast.type==='error'?'var(--red-bd)':'var(--green-bd)'),color:toast.type==='error'?'var(--red)':'var(--green)'}},toast.msg),
    needsRestart&&h('div',{style:{position:'fixed',inset:0,background:'rgba(0,0,0,.92)',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',zIndex:999,backdropFilter:'blur(8px)'}},
      h(Ico,{name:'refresh-cw',size:40,color:'var(--green)'}),
      h('div',{style:{fontSize:18,fontWeight:700,color:'var(--text)',marginTop:16,marginBottom:8}},'Ruta actualizada'),
      h('div',{style:{fontSize:13,color:'var(--text3)',marginBottom:24,textAlign:'center',padding:'0 40px'}},'Debes reiniciar la app para usar la nueva ubicación de la base de datos.'),
      h('button',{onClick:function(){if(window.electronAPI) window.electronAPI.relaunch();},style:{background:'var(--green)',color:'#fff',border:'none',borderRadius:12,padding:'14px 48px',fontSize:15,fontWeight:700,cursor:'pointer',fontFamily:'inherit'}},'Reiniciar')));
}










// ── PreflightMoraModal (v1.9.0) ───────────────────────────────────────────────
// Modal de advertencia previo a abono/reestructurar cuando hay cuotas Pendientes
// con fechaPago - hoy <= 5 dias. El usuario elige: marcar en mora (preservar como
// deuda independiente), continuar sin marcar (se absorben), o cancelar.
//
// Helper: detecta cuotas en riesgo (fechaPago entre hoy y hoy+5 dias, estadoPago=Pendiente,
// y NO es un registro de abono).
function _cuotasEnRiesgo(allPays,loanId){
  var hoy=new Date(nowStr()+'T12:00:00').getTime();
  var limite=hoy+5*24*60*60*1000;
  return allPays.filter(function(p){
    if(String(p.prestamoId)!==String(loanId)) return false;
    if(p.estadoPago!=='Pendiente') return false;
    if(esAbono(p)) return false;
    var t=new Date(p.fechaPago+'T12:00:00').getTime();
    return t>=hoy&&t<=limite;
  }).sort(function(a,b){return a.cuotaN-b.cuotaN;});
}
















createRoot(document.getElementById('root')).render(h(App,null));
