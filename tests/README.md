# Suite de verificación — Cartera

Instrumental de la **Etapa 0** del refactor de los dos monolitos
(`public/index.html`, `backend/server.js`).

Existe por una razón concreta: **el refactor es puramente organizativo**, así que
cualquier cambio de comportamiento es un error por definición. Esta suite es el
detector de humo. Se construyó y se dejó **en verde sobre el código sin tocar**
(v2.3.0, commit `1677663`) *antes* de mover una sola línea, para que a partir de
ahí cualquier rojo signifique "lo rompí yo".

---

## Cómo se corre

```bash
node tests/run-all.js
```

Eso es todo. Otros modos:

```bash
node tests/run-all.js --solo syntax,hooks-order
```

```bash
node tests/run-all.js --actualizar
```

Y para levantar la app real y mirarla en un navegador:

```bash
node tests/serve.js --puerto 3421
```

### Por qué se relanza solo bajo Electron

`better-sqlite3` está compilado para el **ABI de Electron** y **no carga en Node
standalone** (convención #5 del proyecto). Node v18 del sistema falla con
`ERR_DLOPEN_FAILED`; `ELECTRON_RUN_AS_NODE=1` da un Node v20.9 con el ABI correcto.

`run-all.js` y `serve.js` **detectan esto y se relanzan solos**, así que basta con
`node`. Si corrés un suite suelto, hacelo así:

```bash
ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron tests/e2e-api.js
```

> Esto mejora el plan original, que preveía *copiar* `server.js` a un entorno
> aislado con un binding de Node aparte. No hace falta: los tests hacen
> `require('../backend/server')` sobre el archivo **real, en su sitio**. Menos
> pasos y, sobre todo, cero riesgo de que la copia se desincronice del original.

---

## Qué hay adentro

| Suite | Qué protege |
|---|---|
| `syntax.js` | Sintaxis de `backend/`, `desktop/` y del frontend. Sigue validando cuando el inline se convierta en módulos ES. |
| `hooks-order.js` | Que ningún hook quede por debajo de un `return` condicional — **el Bug #40**, la pantalla negra de v2.1.0. |
| `props-dominio.js` | Invariantes de `imputarCobros`, `cobrosDe`, `saldoConCaja`, `pendienteDeCuota`, `flujoCajaDe` y `computeLiquidacion` sobre las 157 cuotas reales. |
| `pdf-render.js` | Que los generadores de PDF (14, entre ellos los dos recibos de 3.5.0 —el de pago del cobro y el de cobro general—, desde el rediseño v4 los tres del crédito abierto y, desde la unificación, la propuesta y la constancia) sigan produciendo la misma estructura de documento. Los recibos de 3.5.0 se envuelven en un marco que repite el margen en cada hoja; la suite lo quita antes de medir. Rediseño v4 de los documentos (2026-11-13): `PDF_GOLDEN_DISENO=1` reajusta una linea base cuando cambia SOLO la presentacion (tamaño, clases y digesto del texto; cualquier otro campo, en rojo) y `PDF_VOLCAR=<carpeta>` vuelca el HTML de cada caso, tambien en los dos temas; la seccion V4 exige, en los dos temas, Inter, el logo nuevo y el papel del tema (blanco u oscuro v4) en los documentos ya migrados. Desde la etapa post-4.0.0, que "Tu deuda hoy" del recibo general cuadre con Liquidar deuda en todos los deudores, a dos fechas y con o sin el interés en curso (también con un abono en vuelo), y que el total de cada columna sea la suma de sus filas. Y el nombre de archivo de cada documento (punto 5): `Documento - Cliente - detalle - fecha`, armado solo por `nombrePdf`, válido en Windows y Mac (también con un cliente de nombre tramposo), los dos «Recibo de pago» distinguibles, el código CT- del recibo de corte, y la limpieza del frontend idéntica a la de la capa nativa (`desktop/nombre-archivo.js`), que `print-pdf` aplica antes de armar la ruta. |
| `pdf-nativo.js` | La capa nativa que convierte ese HTML en PDF (`desktop/pdf.js`), dentro de un proceso Electron real: PDF valido, tamano carta, ninguna ventana oculta huerfana, y ninguna ventana offscreen en `desktop/` (Bug #69, el cierre en macOS 27). Desde v4 (con P4, los 12), ademas, que un documento rediseñado lleve SOLO la Inter fija que incrusta `desktop/pdf.js` (sin Type 3); `letrasExtra` permite, solo al reporte, la letra del sistema de sus glifos ↳ y ■ (Segoe UI Symbol). |
| `e2e-api.js` | Los 27 endpoints contra el `server.js` real, con *golden master* y round-trip de undo. Corre con el calendario congelado en el 31-jul-2026, la fecha de referencia del fixture, asi que no caduca con el dia en que se ejecuta. |
| `periodo-irregular.js` | La cuota transitoria (periodo irregular) derivada en el motor sobre el capital vivo: identica a la formula de siempre del cambio de dia, correcta inmediatamente despues de un abono y estable al reabrir la app; migracion exacta de las transitorias guardadas con el modelo viejo. Desde 3.2.0 tambien el primer pago elegido al crear (tiempos muertos de 1 a 400 dias, el formulario real), la liquidacion por dias variables durante ese periodo y la mora consolidada: cambiar el dia de cobro no puede mover el valor de liquidacion. Desde 3.3.0, el prorrateo por el periodo de cada frecuencia (semanal 7, quincenal 14, mensual intacto), el primer pago en las tres frecuencias cobrando o perdonando los dias muertos, `fechaInicioIntereses` y el cambio de dia respetando la gracia; y el formulario en las tres frecuencias: la pregunta segun sobren o falten dias, "Perdonar" preseleccionado cuando sobran, y lo que envia contra el server real; y la liquidacion de esos creditos: la casilla cobra una semana o una quincena (no un mes) y, dentro de los dias de gracia, cero interes adelantado, en el modal, los tres documentos y la caja. |
| `resumen.js` | La pestaña Resumen (3.4.0): su modelo recalculado aparte con los helpers del dominio (capital en la calle, mora por deudor, caja / interés / ganancia de cada mes, la curva del mes == "Cobros del Mes"), la meta del mes **sin** los cortes de interés diario (con el anti-vacío de que el fixture sí trae un corte en julio), la agenda de 7 / 14 / 30 días, y la vista real renderizada: sin excepciones, con sus cifras en pantalla, con la ortografía completa en escritorio y en teléfono, y sin rectángulos inválidos en el gráfico cuando el contenedor es angosto. Calendario congelado en el 31-jul-2026. |
| `operacion.js` | Cobros, Cartera y el panel del deudor (3.5.0), que reemplazan a las pestañas Cartera, Deudores y Pagos y al modal del perfil. El modelo contra el dominio: la bandeja de cobro particiona exactamente las cuotas por cobrar (sin abonos ni cortes) y sus tramos cuadran con el Resumen; cada préstamo del panel muestra el mismo saldo con caja, valor de liquidación y ganancia que los helpers (con un parcial en vuelo construido, porque el fixture no lo trae). Las vistas reales renderizadas: tramos, lo vencido agrupado por crédito con su cobro en cascada y plegado en acordeón (cuántas cuotas, cuánto suman, días de la más vieja), "Más adelante" plegado, la caja del mes, el orden por urgencia, los filtros y el foco. Las acciones del panel cableadas al préstamo correcto y gateadas por modalidad y frecuencia. El Recibo de cobro general en la fila agrupada de Cobros y en la cabecera del panel, con TODOS los créditos activos del deudor (y sin botón cuando no tiene créditos de cuotas); desde la etapa post-4.0.0 (sección L), su modal previo: abre solo si algún crédito puede cobrar el interés del periodo en curso (si no, imprime directo), sus tres cifras (Vencido · Debe hoy · Si sigue con sus cuotas) recalculadas con Liquidar deuda, marcar un crédito sube "Debe hoy" en su interés y el papel imprime lo mismo, la casilla de arriba marca todos y dice cuánto suman, y Cancelar no imprime. Y "Cambiar día de pago", extraído a su propio modal: su preview contra lo que registra el backend real, pulsando el botón real (C+I con mora, Intereses y un C+I con abono a capital, alargando y acortando el ciclo), con la regla de 3.5.0: las cuotas vencidas quedan intactas, el interés corre desde la última cuota ya facturada y el valor de liquidación no se mueve. Calendario congelado en el 31-jul-2026. |
| `deudas.js` | Mis deudas (rediseño v4). El ledger de cada deuda del fixture contra el saldo que guarda el backend: el saldo corrido de la vista termina exactamente en él, con la fila de apertura sintetizada solo si hubo monto de apertura (Bug #54), y el avance blindado contra datos corruptos. La vista real renderizada: lo que debes en total y "A quién le debes" recalculados aparte, los acreedores en Activos e Inactivos (agrupados sin distinguir mayúsculas), cada deuda como cuenta corriente (Cargado − Abonado = Saldo, sus movimientos con su etiqueta y su saldo), la barra fina de la tarjeta cerrada y sus tres condiciones, las acciones cableadas a la deuda correcta, sin colores en línea. Contra el server real: un abono, un cargo y la reactivación de una deuda pagada. Y las reglas de deudas.css, con el acordeón mudado desde styles.css. Calendario congelado en el 31-jul-2026. |
| `desarrollador.js` | Desarrollador (rediseño v4). El cable con Electron: cada método de `window.electronAPI` que llama la vista existe en `desktop/preload.js`, y App le sigue pasando las mismas props. Con un `electronAPI` que registra las llamadas: al montarse pide la ruta y la versión y se suscribe a las actualizaciones; "Cambiar ubicación" pasa la carpeta elegida a `setDbPath` y pide reiniciar solo si salió bien; "Restaurar" pasa por la confirmación; cada estado de las actualizaciones con su chip y su botón. Contra el backend real: los datos de pago se guardan con PUT /api/config (y el chip "Guardado" solo con respuesta real) y "Sincronizar" corre POST /api/recalculate. El reporte lanza el generador de siempre. Sin Electron, las acciones se apagan con un aviso. Y las reglas de dev.css. |
| `modales.js` | Los modales (rediseño v4). La base común de `componentes/base.js`: `Modal` (fondo, tarjeta con "ancho" y "alto", la X con su rótulo accesible; el fondo NO cierra, QA3), `Fld` y `ABtn` (el tono semántico como clase: principal, peligro, aviso, info o neutro; apagado = sin onClick), sin estilos en línea. La confirmación: sus clases, el tono, que solo la cierran sus botones, la casilla que viaja en onConfirm, y que App y Desarrollador la llaman con `tono` y no con un color. Los colores de estado de la cuota (`ST`) como tokens del tema. Los 18 modales renderizados con el fixture en 48 escenas (el préstamo nuevo con su ganancia en intereses y su total a recibir; unificar préstamos; el recibo general sin marcar, con un crédito marcado y en dólares) (pago completo y parcial, en dólares, abono con sus opciones de recálculo, cobro con fallo a mitad, liquidar, el comprobante de cambiar día, el préstamo nuevo en cada modalidad...): todos en la tarjeta común, el título con su clase, NINGÚN estilo en línea de los que el prototipo armonizaba con selectores de atributo (tintes y bordes de la paleta vieja, monoespaciada, mayúsculas, color de casillas, botones de relleno de color), cada acción con su tono, los montos a cobrar como cifras neutras, los selectores en pastilla y la casilla del interés del mes. Y la hoja modales.css: al final de index.html, sin `[style` ni `!important`, cada clase `v4m-` con su regla (y ninguna regla sin uso), los valores aprobados (fondo desenfocado, entrada con fundido y escala, campos de 44 px, anillo de foco, botones) y lo que salió de styles.css. Y que **ninguna ventana se cierra con un clic afuera ni con Escape**, solo con su botón: los 19 modales, la búsqueda global y el aviso al iniciar (con la App entera), más un barrido de toda capa a pantalla completa, para que una ventana nueva no se salte la regla. Calendario congelado en el 31-jul-2026. |
| `arranque.js` | El arranque y las novedades (rediseño v4, diseño de Control TC v7). La ventana de arranque de `desktop/splash.js` en los dos temas: cuatro vistas (carga, sin conexión, error de la descarga y error grave), la marca, la barra fina, la versión escapada, Inter solo si viene, cada botón con su canal IPC; y el código que `main.js` le ejecuta (mensaje, porcentaje, cuenta atrás, vistas, textos) corrido sobre ese HTML con un DOM mínimo: cada id que toca existe. El orquestador de `desktop/main.js` (estático): usa splash.js, no queda ningún cuadro nativo de error (la vista "La app no pudo iniciar" lo reemplaza, con "Copiar el detalle"), el puerto ocupado se recoge, el tema del arranque se guarda en `apariencia.json` por IPC (y el preload lo expone), la base de datos sigue conectándose DESPUÉS de decidir la actualización, y el paso a la app es un fundido. Dentro de la app: la pantalla de carga (`V4Arranque`, con 280 ms de retardo), index.html sin el círculo verde, la entrada del marco; y la ventana «Novedades» (`NovedadesModal`) con la píldora de la versión: muestra de la versión que corre hacia atrás y por número (la 1.10 después de la 1.9), nunca una más nueva; **solo la × la cierra** (ni Escape ni un clic fuera); el foco entra en el texto, `Tab` alterna y al cerrar vuelve; App la abre sola una vez por versión, medio segundo después de cargar. Y los textos (`datos/changelogs.js`): la versión de `package.json` tiene los suyos, el orden, los límites (32 y 300 letras), sin exclamaciones, emojis ni tecnicismos, y el `CHANGELOG.md` es exactamente el que sale de ellos (`node tests/changelog-md.js`). (El Historial v4 lo prueba `operacion` K.) |
| `calculadora.js` | La Calculadora (rediseño v4). La exactitud: la simulación (`clvSimular`) da exactamente lo mismo que el cálculo de antes del rediseño en más de 4.000 combinaciones (montos, tasas, plazos, frecuencias, modalidades y monedas), y el cronograma tentativo de Capital + Intereses coincide fila a fila con el que el motor del backend crearía, en las tres frecuencias. La vista: dos tarjetas (datos y resultado), los campos `.inp`, moneda, modalidad y frecuencia en pastilla, el estado vacío, la cuota grande y las cuatro cifras de la simulación, la conversión en dólares, el cronograma, "Confirmar y crear" (principal, con los mismos datos de siempre) y "Limpiar", sin colores en línea. Y calc.css: cada clase con su regla, los campos de 44 px con el anillo azul, sin el verde viejo, y `.fade-in` fuera de styles.css. |
| `unificacion.js` | Unificar los préstamos de un deudor (post-4.0.0), contra el server real. El cálculo del modal (`public/js/core/unificacion.js`) y el del server (`backend/core/unificacion.js`) dan las mismas cifras préstamo por préstamo, en varias fechas (también retroactivas), opciones y deudores en pesos y dólares; sin opciones, lo que pasa al nuevo es la suma de "Liquidar hoy"; sin cuotas por vencer no corre interés, y lo corrido nunca supera el interés de la cuota en curso. El cronograma que promete el modal es el del motor fila a fila (con la carga de intereses trasladados) en cientos de combinaciones. El flujo completo: ni un peso de caja se crea ni se pierde, la cuota con un abono en vuelo se cierra por lo abonado y conserva su ledger, los viejos quedan unificados con lo que trasladaron, liquidar el nuevo ese día da lo que se debía, el Historial lo registra, un movimiento viejo no se deshace mientras exista la unificación, y deshacerla devuelve todo byte a byte. En dólares y con fecha retroactiva sumando los intereses al capital: el capital en pesos exacto y la ganancia del capitalizado en proporción a lo cobrado. La carga sobrevive a editar, recalcular y a un abono que acorta el plazo, y la liquidación la cobra. El cierre forzoso ya no borra la caja de un abono en vuelo. El modal y la propuesta y constancia, renderizados. Calendario congelado en el 31-jul-2026. |
| `liquidar.js` | Liquidar deuda contra el server real, con abonos parciales encima (2026-12-10). Una cuota vencida con abono conserva el abono en su fecha y suma a su registro de caja lo que se pagó al liquidar; una cuota por vencer con abono (el interés del mes por adelantado) se cierra por lo abonado en vez de borrarse, y su abono cubre primero el interés que la liquidación sí cobra; también en dólares (la caja de cada pago con su TRM) y en un Pago único vencido o por vencer. Un crédito de interés diario se liquida con un solo corte de cierre (todo lo devengado y todo el capital vivo), sin cobrar el mes siguiente; un capital que no es el vivo se rechaza con la BD intacta, y el Paz y salvo se emite con el interés acumulado en su desglose (esa sección mueve el reloj al 20-ago). Condonar intereses en el mismo paso: la ventana manda el total que mostró (`esperado`) y el servidor condona y liquida en una operación (un movimiento en el Historial, un Deshacer); las cuotas perdonadas enteras quedan «Condonada» sin caja, la condonada en parte cobra lo que quedó, el Estado de liquidación y el Paz y salvo nombran lo condonado, en dólares el Historial suma al centavo, y un total distinto, un monto de más, una cuota ajena, un pago único o condonar sin liquidar se rechazan con la BD intacta; también en interés diario. En cada liquidación: ningún evento de caja anterior desaparece, lo que entra ese día es exactamente el total de `computeLiquidacion`, el capital recuperado es el prestado, en pesos no aparece efecto TRM, el préstamo queda Finalizado y deshacer lo devuelve byte a byte. Calendario congelado en el 31-jul-2026. |
| `textos-pdf.js` | Cada frase de los documentos explica la cifra que tiene al lado (2026-12-17), contra el server real: los préstamos se crean, se cobran, se congelan y se condonan con sus endpoints, se emite el documento y la cuenta que dice cada frase tiene que cerrar con lo impreso. A: recibo de pago («Para cancelar todo hoy» de qué está hecho, el ahorro, «Pago de / abono a»). B: propuesta de abono (congelado, pago único y préstamo sin interés dicen lo que de verdad quedaría). C: interés diario («N días × $X/día = $Y», más lo que quedó de antes o menos lo condonado, en estado de cuenta, liquidación, factura, recibo de corte, paz y salvo y las ventanas). D: constancia de condonación con un abono previo («Saldada», el capital que cambia). E: cada valor con su periodo (semana, quincena, mes o ganancia pactada) y el plazo y la tasa de un préstamo de una sola cuota. F: recibo general («Debes hoy = capital …» parte del capital de «de eso, capital», suma la cifra y nombra lo adelantado; pago único, congelado y la cuota que vence hoy). G: sin «(s)» (papel y servidor) y una vigencia que termina hoy dice «solo por hoy». Calendario congelado en el 17-dic-2026. |
| `documentos.js` | Volver a generar un PDF desde el Historial (2026-12-23), con la App real contra el server real. Se monta `App` entera (`lib/montar-app.js`), se abre cada ventana por su acción y se confirma. A: pagar (pesos, dólares, parcial), cobrar en varios movimientos, condonar, liquidar, el corte de un crédito abierto y unificar guardan los datos de su papel, se imprima o no; «En Mora» y un cobro a medias no guardan nada, y nunca viajan cuotas de otro cliente. B: con el reloj cinco meses después, en otro año, el papel vuelve a salir byte a byte igual al original salvo la marca. C: cuenta como generado solo si el PDF se guardó; cancelar no, y un error se avisa. D: deshacer uno de los movimientos anula el recibo entero (sello, monto tachado, pie, nombre de archivo) sin cambiar sus cifras, en claro y en oscuro. E: el nombre actual del cliente, el préstamo eliminado y los datos de pago vigentes. F: si no se pueden guardar los datos, el cobro y su papel siguen. G: una App recién abierta trae los documentos de antes. |
| `tareas-del-dia.js` | Lo que la app hace sola porque pasó el tiempo: las cuotas automáticas de solo intereses y la auto-mora (2026-12-24, **Bug #112**), contra el server real y con un reloj que se mueve. A: leer solo lee (las 8 lecturas, con trabajo atrasado en la base, no cambian nada); abrir la app y Sincronizar sí lo ponen al día. B: el primer movimiento del día da lo mismo que si antes se hubiera recargado, en 12 tipos de movimiento, y el caso del abono con sus cifras. C: 210 pasos al azar con semilla fija (pagos, abonos, revertir, congelar, cambiar el día, editar, crear, Sincronizar, deshacer, días que pasan): tras cada uno quedan 3 cuotas por venir y ninguna vencida sin marcar, sin leer nada. D: pagar por adelantado todas las cuotas seguidas no cierra un préstamo que aún debe el capital. E: deshacer es exacto y no avisa de un cambio que hizo la propia app; el aviso de verdad sigue. F: un préstamo con un dato roto no impide abrir ni cobrar. G: si la tarea falla, la petición siguiente la repite; y si la base deshace el movimiento entero (disco lleno), no queda anotado en el Historial. H: la `App` real vuelve a pedir sus datos sola al cambiar el día, una vez, al minuto o al volver a la ventana; reintenta si falla, y una carga que cruza la medianoche cuenta como de ayer. |
| `instalador.js` | Qué viaja en el instalador (2026-12-24), con el filtro **real** de electron-builder (las dos funciones con las que arma el paquete), para Windows y Mac. A: el código viaja una sola vez (sin `extraResources`, que hasta la 4.3.6 copiaba la raíz entera al lado del paquete). B: viaja todo `desktop/`, `backend/` y `public/`, y nada más de la raíz (ni pruebas, ni la base de datos, ni notas internas). C: todo lo que la app carga al correr está dentro: la lista no está copiada a mano, sale de lo que el servidor real deja en `require.cache`, el motor nativo de SQLite, el actualizador y los dos React de producción que se sirven. D: lo que se recorta es solo el código fuente de SQLite y las versiones de React que nadie sirve, y pesa lo que debe (si un patrón deja de coincidir, avisa). E: Windows lleva español e inglés con el nombre exacto de sus archivos. |
| `desinstalador.js` | Lo único que borra datos del usuario: la pregunta de `build/uninstaller.nsh` al desinstalar en Windows (2026-12-24, **Bug #113**). A: la carpeta sale del mismo `name` que usa Electron; las reglas del guion (una sola instrucción borra, solo dentro de `APPDATA` y con nombre; al actualizar ni pregunta ni borra; el botón elegido es «No»; muestra lo que borra), y que rechace 14 guiones dañados **solo leyéndolos**: uno que rompa una regla no se compila ni se ejecuta. B-E: el guion real, compilado con el NSIS de electron-builder y ejecutado con `$APPDATA` y los nombres cambiados por una carpeta temporal y nombres falsos: «Sí», «No», actualización, instalada para todos, sin datos, y una carpeta en uso que no se pudo borrar. Sin Windows, o sin ese NSIS en la caché, solo corre A. |

Y el andamiaje:

| Archivo | Rol |
|---|---|
| `lib/paths.js` | Rutas canónicas. |
| `lib/db.js` | **Único** punto por el que se obtiene una BD escribible: siempre una copia. |
| `lib/load-frontend.js` | **El punto de costura del refactor** (ver abajo). |
| `lib/montar-app.js` | La `App` entera (u otro componente) con un React mínimo que sí tiene estado, efectos y dependencias, y un `fetch` que sabe cuándo terminó de pedir. |
| `lib/report.js` | Aserciones y reporte, sin dependencias. |
| `serve.js` | Levanta el backend real sobre una copia, para abrir la app en un navegador. Con `--electron` simula el puente de Electron (la versión de `package.json`): sin él no hay píldora ni ventana «Novedades», y con `/?novedades` la ventana se abre siempre. |
| `changelog-md.js` | Escribe `CHANGELOG.md` desde los textos de la ventana «Novedades». Se corre cada vez que cambian. |
| `run-all.js` | Corre todo y devuelve un solo exit code. |
| `golden/` | Snapshots de referencia. |

---

## Las tres reglas que rigen este directorio

### 1. Prohibido el verde en vacío

Es **el** modo de fallo que esta suite existe para evitar. El `syntax.js` de la
sesión anterior se saltaba los `<script src=…>` y, si no encontraba bloque inline,
imprimía *"0 bloques validados"* y **salía con exit 0**. Un verde que no verificaba
nada, justo cuando el refactor iba a eliminar ese bloque inline.

Por eso, en toda esta suite:

- si un suite no logró afirmar nada, **sale con exit ≠ 0**;
- si falta un archivo de suite, `run-all.js` lo cuenta como **fallo**, nunca como éxito;
- `load-frontend.js` **lanza** si `index.html` ya no tiene inline, con instrucciones
  de qué actualizar, en vez de devolver 0 símbolos silenciosamente;
- `hooks-order.js` **se auto-prueba antes de opinar**: corre un control positivo y
  cuatro negativos, y si su propio analizador está ciego, lo reporta como fallo.

### 2. La BD de producción no se toca

`C:\Users\juanp\Desktop\bd_App_PTM_Backup\cartera.db` es la BD real del usuario.
Ningún test la abre para escribir. Las rutas escribibles salen **solo** de
`lib/db.js`, que copia a `%TEMP%\cartera-tests\` y **aborta** si alguna vez se le
pide devolver la ruta productiva.

### 3. Esto no reemplaza abrir la app

`new Function` valida **sintaxis, no ejecución** — la lección del Bug #40. Un error
en tiempo de render pasa limpio esa validación, y los arneses que renderizan
componentes *en aislamiento* tampoco lo ven, porque hay que atravesar el ciclo de
vida `loading` para que aparezca.

**Todo cambio que toque `App` o un camino de render se verifica cargando la app
real**, con 0 errores de consola:

```bash
node tests/serve.js --puerto 3421
```

Baseline registrado sobre v2.3.0 sin modificar: **0 mensajes de consola**, `#root`
con 488 elementos, datos reales en pantalla (`CAPITAL ORIGINAL $ 40.586.369`,
12 activos), tema oscuro aplicado. `window.electronAPI` queda `undefined` en un
navegador y el código lo maneja: es un camino legítimo, no un fallo.

---

## El punto de costura: `lib/load-frontend.js`

Los tests ejercitan el **código real** del frontend, no una reimplementación. Hoy
`public/index.html` lleva un único `<script>` inline (líneas 121-6593); el loader lo
extrae y lo **ejecuta en un contexto `vm`**, con lo que toda declaración top-level
(`function X`, `var X`) queda accesible:

```js
const { cargarFrontend } = require('./lib/load-frontend');
const { simbolos, captura } = cargarFrontend({ silenciarConsola: true });

simbolos.imputarCobros(pay);            // el helper real, no una copia
simbolos.generateFacturaCobro(...);     // el HTML aparece en captura.pdfs
```

Se ejecuta de verdad (no `new Function`) precisamente para que un error de carga
**falle acá** en vez de aparecer como pantalla negra. Y `Object.keys` sobre el
contexto evita mantener a mano una lista de 75 símbolos.

El entorno de navegador está stubeado: React/ReactDOM, `document`, `localStorage`,
y `window.electronAPI.printPDF`, que es por donde emiten los 5 generadores de PDF —
de ahí que el HTML resultante caiga en `captura.pdfs`.

> **Cuando la Etapa 3 convierta el inline en módulos ES, se cambia
> `cargarFrontend()` y nada más.** El resto del arnés no se entera. Y si alguien
> hace el cambio sin actualizar el loader, este lanza un error que dice exactamente
> qué tocar — no un falso verde.

---

## Nota sobre las cifras

Los conteos que imprimen los suites (157 cuotas, 26 préstamos, 29 componentes,
25 endpoints) salen de medir, no de asumir. Si el refactor los mueve, los suites
lo dicen: varios tienen umbrales mínimos (`>= 20 componentes`, `>= N endpoints`)
que fallan si de golpe están mirando al lugar equivocado.
