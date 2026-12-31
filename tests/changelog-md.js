// tests/changelog-md.js — escribe CHANGELOG.md desde los textos de la ventana «Novedades».
//
// Los dos llevan LO MISMO, version por version y en el mismo orden. Para que no se separen, el .md no se
// escribe a mano: se genera desde `public/js/datos/changelogs.js`. `tests/arranque.js` (seccion E) falla si
// el archivo guardado no es exactamente el que sale de aqui.
//
// Uso, cada vez que se agregan o corrigen novedades:
//   node tests/changelog-md.js

const fs = require('fs');
const path = require('path');

const DATOS = path.join(__dirname, '..', 'public', 'js', 'datos', 'changelogs.js');
const MD = path.join(__dirname, '..', 'CHANGELOG.md');

// El modulo es un solo `export const` de texto inerte: se lee sin depender de que este Node acepte modulos ES.
function leerNovedades() {
  const m = /export const CHANGELOGS = (\{[\s\S]*\});\s*$/.exec(fs.readFileSync(DATOS, 'utf8'));
  if (!m) throw new Error('changelogs.js ya no es un solo `export const CHANGELOGS = {...};`');
  return new Function('return ' + m[1])();
}

function changelogMd(cl) {
  const versiones = Object.keys(cl).map(v =>
    '## ' + v + '\n\n' + cl[v].map(s => '### ' + s[0] + '\n\n' + s.slice(1).join('\n\n')).join('\n\n'));
  return '# Novedades de Cartera\n\n' +
    'Lo que cambió en cada versión, de la más nueva a la primera. Son los mismos textos de la ventana «Novedades» de la app.\n\n' +
    versiones.join('\n\n') + '\n';
}

module.exports = { leerNovedades, changelogMd, MD };

if (require.main === module) {
  const cl = leerNovedades();
  fs.writeFileSync(MD, changelogMd(cl));
  console.log('CHANGELOG.md: ' + Object.keys(cl).length + ' versiones.');
}
