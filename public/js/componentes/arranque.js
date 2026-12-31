// public/js/componentes/arranque.js — la ENTRADA a la app (rediseño v4) y la ventana «Novedades». Estilos en
// public/css/arranque.css.
//
//   V4Arranque     lo que se ve mientras llegan los datos (antes, "Cargando..." con un circulo verde): la
//                  misma marca y la misma barra fina de la ventana de arranque (desktop/splash.js), para
//                  que el paso del splash a la app no se note. Aparece con un retardo de 280 ms: si los
//                  datos llegan antes (lo normal), no se ve nada.
//   NovedadesModal la version que corre arriba y todas las anteriores debajo. Es la MISMA ventana en los dos
//                  casos: sola, una vez despues de actualizar, y desde la pildora de la version (.cab-version,
//                  en el encabezado de App).
// Nombres de nivel superior unicos (el arnes de pruebas aplana los modulos): V4Arranque, NovedadesModal y el
// prefijo nv / NV_.

import { h, useEffect, useRef } from '../core/react.js';
import { Ico } from './iconos.js';

export function V4Arranque(){
  return h('div', { className: 'v4a', role: 'status', 'aria-label': 'Abriendo tus datos' },
    h('div', { className: 'v4a-c' },
      h('div', { className: 'v4a-marca', 'aria-hidden': 'true' }, h(Ico, { name: 'briefcase', size: 21, sw: 2 })),
      h('div', { className: 'v4a-nombre' }, 'Cartera'),
      h('div', { className: 'v4a-msg' }, 'Abriendo tus datos'),
      h('div', { className: 'v4a-barra', 'aria-hidden': 'true' }, h('i'))));
}

// Cuanto espera la ventana para abrirse sola despues de que la app entra (decision del PO): medio segundo,
// para no cortar la entrada escalonada del Resumen.
export var NOVEDADES_RETARDO_MS = 500;

// La ultima version cuyas novedades ya se vieron. Con prefijo propio: en localhost, varias apps pueden
// compartir el almacenamiento.
export var NV_CLAVE_VISTA = 'cartera.ultima-version-vista';

// Por NUMERO, no por texto: la 1.10 va despues de la 1.9.
function nvComparar(a, b){
  var x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (var i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

// Lo que dibuja la ventana: de `desde` hacia atras. Una version mas nueva que la que corre no se muestra: su
// texto puede estar a medio escribir.
export function nvHistorial(desde, cl){
  return Object.keys(cl).filter(function(v){ return nvComparar(v, desde) <= 0; })
    .sort(function(a, b){ return nvComparar(b, a); })
    .map(function(v){
      return { version: v, secciones: cl[v].map(function(s){ return { titulo: s[0], parrafos: s.slice(1) }; }) };
    });
}

// La version desde la que la ventana se abre sola al arrancar, o null si no toca.
export function nvPorMostrar(version, vista, cl){
  return version && vista !== version && cl[version] ? version : null;
}

// Props: desde (la version de arriba), changelogs y onClose. Solo la cierra la ×: ni Escape ni un clic fuera
// (decision del PO).
export function NovedadesModal(props){
  var cuerpo = useRef(null), cerrarBoton = useRef(null);
  useEffect(function(){
    var antes = document.activeElement;
    // El foco entra en el texto: las flechas y AvPag lo desplazan desde el primer momento.
    cuerpo.current.focus({ preventScroll: true });
    function tecla(e){
      // Escape no la cierra, ni llega a lo que haya detras.
      if (e.key === 'Escape') e.stopPropagation();
      // Solo hay dos paradas: el texto y la ×.
      if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === cerrarBoton.current ? cuerpo : cerrarBoton).current.focus(); }
    }
    document.addEventListener('keydown', tecla, true);
    return function(){
      document.removeEventListener('keydown', tecla, true);
      if (antes && antes !== document.body && document.contains(antes)) antes.focus({ preventScroll: true });
    };
  }, []);
  return h('div', { className: 'nv-fondo' },
    h('div', { className: 'nv', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'nv-titulo' },
      h('div', { className: 'nv-cab' },
        h('h2', { id: 'nv-titulo' }, 'Novedades'),
        h('button', { type: 'button', className: 'nv-x', ref: cerrarBoton, onClick: props.onClose, 'aria-label': 'Cerrar' },
          h(Ico, { name: 'x', size: 14, sw: 2.2 }))),
      h('div', { className: 'nv-cuerpo', ref: cuerpo, tabIndex: 0, role: 'region', 'aria-labelledby': 'nv-titulo' },
        nvHistorial(props.desde, props.changelogs).map(function(v){
          return h('section', { key: v.version, className: 'nv-version' },
            h('h3', null, v.version),
            v.secciones.map(function(s, i){
              return h('div', { key: i, className: 'nv-seccion' }, h('h4', null, s.titulo),
                s.parrafos.map(function(p, j){ return h('p', { key: j }, p); }));
            }));
        }))));
}
