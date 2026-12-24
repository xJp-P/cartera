// tests/lib/montar-app.js — la App ENTERA con un React minimo que SI tiene memoria.
//
// `load-frontend.js` da los simbolos con un React de mentira que no corre efectos ni guarda estado: sirve para un
// componente suelto. Para probar lo que la App hace SOLA (pedir los datos al abrirse, guardar los datos de un papel,
// volver a pedirlos cuando cambia el dia) hacen falta estado, efectos y dependencias: los cierres viejos de `App` son
// reales y ya mordieron (Bug #40). Lo usan `documentos` y `tareas-del-dia`, contra el server real.
//
//   const X = cargarFrontend({ fetch }).sandbox; const app = montarApp(X);
//   app.pintar()         renderiza App y corre los efectos cuyas dependencias cambiaron
//   app.el(Componente)   vuelve a pintar y devuelve el primer elemento de ese tipo (con sus props), o null
//   app.toast()          el texto del aviso que se esta mostrando
//   app.texto()          todo el texto que dibuja (no entra en los componentes hijos)
//   app.clic(texto)      pulsa el primer boton que dice (o cuyo `title` es) ese texto
//
// Con `montarApp(X, X.V4Meta, props)` se monta otro componente en vez de App; `props` se puede cambiar entre pintadas.
// Un solo montaje a la vez por sandbox: los hooks de `X` quedan apuntando al ultimo.
//
//   const { fetch, peticiones, quieto } = fetchVigilado(async (u, o) => ...);   // se le pasa a cargarFrontend
//   await quieto();   espera a que la App termine lo que pidio (y lo que pidio al recibirlo)
//
// `quieto` cuenta las respuestas en camino. Esperar «tantos milisegundos sin peticiones nuevas» dependia de la carga del
// equipo: con varias suites a la vez, la respuesta podia llegar despues.

function montarApp(X, Componente, props) {
  const celdas = []; let i = 0, efectos = [], arbol = null;
  const igual = (a, b) => a && b && a.length === b.length && a.every((x, k) => Object.is(x, b[k]));
  const memo = (hacer, deps) => { const k = i++; if (!celdas[k] || !igual(celdas[k].deps, deps)) celdas[k] = { v: hacer(), deps }; return celdas[k].v; };
  X.useState = init => { const k = i++; if (!celdas[k]) celdas[k] = { v: typeof init === 'function' ? init() : init };
    return [celdas[k].v, v => { celdas[k].v = typeof v === 'function' ? v(celdas[k].v) : v; }]; };
  X.useMemo = memo;
  X.useCallback = (fn, deps) => memo(() => fn, deps);
  X.useRef = X.React.useRef = init => { const k = i++; if (!celdas[k]) celdas[k] = { v: { current: init } }; return celdas[k].v; };
  X.useEffect = (fn, deps) => { const k = i++; if (!celdas[k] || !igual(celdas[k].deps, deps)) { celdas[k] = { deps }; efectos.push(fn); } };
  const pintar = () => { i = 0; efectos = []; arbol = (Componente || X.App)(props || {}); efectos.forEach(f => f()); return arbol; };
  const buscar = (n, tipo) => { if (!n || typeof n !== 'object') return null; if (n.type === tipo) return n;
    for (const c of n.children || []) { const r = buscar(c, tipo); if (r) return r; } return null; };
  const texto = n => typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(texto).join(' ') : n && n.children ? texto(n.children) : '';
  const boton = (n, t) => { if (!n || typeof n !== 'object') return null; if (n.type === 'button' && ((n.props || {}).title === t || texto(n).trim() === t)) return n;
    for (const c of n.children || []) { const r = boton(c, t); if (r) return r; } return null; };
  return { pintar, texto: () => texto(pintar()), clic: t => boton(pintar(), t).props.onClick({}), el: tipo => buscar(pintar(), tipo), toast: () => { const f = n => !n || typeof n !== 'object' ? null
    : /^toast/.test((n.props || {}).className || '') ? n.children.join('') : (n.children || []).map(f).filter(Boolean)[0]; return f(pintar()) || ''; } };
}

function fetchVigilado(responder) {
  const peticiones = []; let enCamino = 0;
  const pedir = async (u, o) => {
    peticiones.push(((o && o.method) || 'GET') + ' ' + u); enCamino++;
    // El cuerpo se lee aqui, para que «ya llego» quiera decir que llego entero.
    try { const r = await responder(u, o), cuerpo = await r.text(); return new Response(cuerpo, { status: r.status, headers: r.headers }); }
    finally { enCamino--; }
  };
  const quieto = async () => {
    for (let calma = 0, n = -1; calma < 3;) {
      await new Promise(ok => setTimeout(ok, 12));
      if (enCamino === 0 && n === peticiones.length) calma++; else { calma = 0; n = peticiones.length; }
    }
  };
  return { fetch: pedir, peticiones, quieto };
}

module.exports = { montarApp, fetchVigilado };
