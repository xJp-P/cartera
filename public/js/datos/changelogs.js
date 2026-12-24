// public/js/datos/changelogs.js — novedades por version.
//
// Extraido de `app.js` en la Etapa 3 (B2) del refactor. Datos VERBATIM.
//
// Es texto inerte: ni una linea de logica. Vivia DENTRO del cuerpo de `App`,
// donde ocupaba 527 de sus ~1.310 lineas — mas de un tercio del componente mas
// grande de la app era una tabla de datos que se reconstruia en cada render.
//
// Lo consume el modal de novedades post-actualizacion: `App` compara la version
// que reporta Electron contra `localStorage.lastSeenVersion` y, si difieren y hay
// entrada para esa version, la muestra una sola vez.

export const CHANGELOGS = {
  '1.2.7': [
    'Recibo PDF en USD muestra solo dolares',
    'Fix spacing del tooltip de modalidad',
    'Tooltip de modalidad abre hacia abajo'
  ],
  '1.2.8': [
    'Changelog: resumen de novedades al actualizar',
    'Sincronizar datos re-lee la BD completa',
    'Boton de sincronizar movido a Desarrollador'
  ],
  '1.2.9': [
    'Mejor manejo de errores dentro de la app',
    'Aviso al iniciar si no se encuentra la base de datos',
    'Seccion de historial de acciones corregida',
    'Notificaciones mas integradas al diseño de la app'
  ],
  '1.3.0': [
    'Ventanas de cambios y errores mejoradas visualmente',
    'Textos de novedades mas claros y naturales'
  ],
  '1.4.0': [
    'Frecuencia de cobro: ahora puedes crear prestamos semanales, quincenales o mensuales',
    'El dia de pago se calcula automaticamente desde la fecha de inicio',
    'Nueva seccion en Pagos: "Proximas a vencer" para cuotas que vencen en 1-3 dias',
    'Valores en USD visibles en la seccion "Vencen en 3 dias" del Inicio',
    'La Calculadora tambien soporta frecuencias de cobro'
  ],
  '1.4.1': [
    'Correccion de decimales en USD en el resumen al crear prestamos'
  ],
  '1.4.2': [
    'Ventana de novedades ahora aparece correctamente al actualizar'
  ],
  '1.4.3': [
    'Inicio mas limpio: se elimino la seccion "Proximos 7 dias" (redundante con "Vencen en 3 dias")'
  ],
  '1.5.0': [
    'Modalidad "Prestamo" simplificada: solo pide fecha del prestamo y fecha de devolucion',
    'Se ocultan campos innecesarios (frecuencia, tasa, plazo) para prestamos sin interes',
    'El estado ya no se pide al crear un prestamo (siempre inicia como Activo)'
  ],
  '1.5.1': [
    'Orden mejorado: prestamos y deudores se organizan del mas reciente al mas antiguo',
    'Deudores separados en Activos e Inactivos con linea divisora',
    'Saldo en USD visible en la lista de deudores',
    '"Ganancia realizada" renombrada a "Ganancia obtenida" en Rendimiento'
  ],
  '1.5.2': [
    'Recibo PDF al registrar un pago (con opcion de activar/desactivar)',
    'Cronograma PDF desde el perfil de cada deudor',
    'Valor de liquidacion visible en el perfil y en el cronograma PDF',
    'PDFs se generan con el tema activo (claro u oscuro)',
    'Abonos a capital reflejados en el cronograma PDF',
    'Correccion general de saldos: formula unificada desde monto original menos capital pagado',
    'Saldo en perfil de deudores, cartera y abonos corregido con abonos incluidos'
  ],
  '1.5.3': [
    'Fix actualizacion automatica en Mac (firma de codigo desactivada)'
  ],
  '1.5.4': [
    'Mac: actualizaciones redirigen a GitHub Releases para descargar el .dmg manualmente',
    'Windows: actualizaciones automaticas sin cambios'
  ],
  '1.5.5': [
    'Test de actualizacion en Mac'
  ],
  '1.5.6': [
    'Mac: actualizacion automatica completa (descarga, instala y reinicia sin salir de la app)'
  ],
  '1.5.7': [
    'Test de actualizacion automatica en Mac'
  ],
  '1.5.8': [
    'Recibo PDF al registrar un pago (con opcion de activar/desactivar)',
    'Cronograma PDF desde el perfil de cada deudor',
    'Valor de liquidacion visible en el perfil y en el cronograma PDF',
    'PDFs se generan con el tema activo (claro u oscuro)',
    'Abonos a capital reflejados en el cronograma PDF',
    'Correccion general de saldos: formula unificada desde monto original menos capital pagado',
    'Saldo en perfil de deudores, cartera y abonos corregido con abonos incluidos',
    'Mac: actualizacion automatica completa (descarga, instala y reinicia sin salir de la app)'
  ],
  '1.5.9': [
    'Cronograma visible en el perfil de cada deudor (sin descargar PDF)',
    'Valores USD en cronograma del perfil (deuda, cuota, abonos)',
    'Cerrar abono a capital regresa al perfil del deudor',
    'Modalidad Intereses: cronograma y PDF solo muestran cuotas pagadas y en mora',
    'PDF Intereses: muestra total de intereses pagados',
    'PDF Capital + Intereses: muestra total de capital pagado',
    'Tasa % del prestamo visible en todos los PDFs',
    'Estado unificado en todos los cronogramas (Pagado, Mora, Pend.)',
    'Boton de cerrar modal reposicionado junto a la barra de arrastre'
  ],
  '1.6.0': [
    'Todos los emojis reemplazados por iconos SVG (consistentes en todos los dispositivos)',
    'Nuevos iconos: sparkle, clipboard, shield',
    'Iconos con colores tematicos en KPIs, titulos y estados vacios'
  ],
  '1.6.1': [
    'Boton "Liquidar deuda" en el perfil del deudor (paga capital + intereses en mora de un solo golpe)',
    'Dialogo de confirmacion estilizado con desglose de capital e intereses',
    'Abono a capital: muestra valor de liquidacion cuando hay cuotas en mora',
    'Abono del total del capital permitido (antes lo bloqueaba)',
    'Saldo del backend corregido: usa formula montoOrigen - capitalPagado',
    'Al liquidar: cuotas pendientes se eliminan, en mora se marcan pagadas, prestamo se cierra'
  ],
  '1.6.2': [
    'PDFs ahora respetan el tema activo (claro/oscuro) al 100%',
    'Recibo de pago con soporte completo de modo oscuro',
    'PDFs se guardan directamente con dialogo "Guardar como" (sin pasar por print)',
    'Fondos oscuros garantizados en PDF via Electron printToPDF'
  ],
  '1.7.0': [
    'Interfaz de escritorio: ventana completa con sidebar permanente',
    'Sidebar con navegacion, titulo y version de la app',
    'Header con nombre de la vista actual, badges de mora y busqueda',
    'Sidebar colapsable con boton hamburguesa',
    'Dashboard con KPIs en grid responsivo (se expanden al ancho)',
    'Fix zona horaria: fechas ahora usan hora local (no UTC)',
    'Liquidar deuda completa desde el perfil del deudor',
    'Valor de liquidacion visible en modal de abono a capital'
  ],
  '1.7.1': [
    'Recibo PDF mejorado: muestra cuantas cuotas quedan del total',
    'Recibo PDF: indica "... y N cuotas mas" cuando quedan mas de 3',
    'Espaciado corregido entre secciones del Dashboard',
    'Nombre sugerido al guardar cronograma PDF incluye monto y nombre'
  ],
  '1.7.2': [
    'Recibo PDF mejorado: muestra cuantas cuotas quedan del total',
    'Recibo PDF: indica "... y N cuotas mas" cuando quedan mas de 3',
    'Espaciado corregido entre secciones del Dashboard',
    'Nombre sugerido al guardar cronograma PDF incluye monto y nombre'
  ],
  '1.7.3': [
    'Recaudo del mes expandible: click para ver desglose de todas las cuotas del mes',
    'Desglose muestra fecha, nombre, tipo de pago y estado (pagado, mora, pendiente)',
    'Cuotas pagadas aparecen con check verde y opacidad reducida',
    'Nombres clickeables en el desglose para abrir perfil del deudor'
  ],
  '1.7.4': [
    'Tamaño de fuente aumentado en toda la app para mejor lectura en escritorio',
    'Boton "Ver cronograma" en perfil de deudor con color neutro (ya no se confunde con "Abono")'
  ],
  '1.7.5': [
    'Formato automatico de numeros: los montos se formatean con puntos de miles mientras escribes',
    'Aplica en: calculadora, crear prestamo, abonos, pagos USD y TRM'
  ],
  '1.7.6': [
    'Reorganizacion interna del codigo en carpetas /desktop y /backend',
    'Limpieza de codigo muerto y comentarios obsoletos',
    'Sin cambios visibles en la app — version de mantenimiento'
  ],
  '1.7.7': [
    'Pagos parciales en cuotas: abona una parte hoy y el resto despues',
    'Toggle "Pago completo / Pago parcial" en el modal de pago',
    'Cuotas con abono parcial muestran tag PARCIAL y sub-linea "Abonado $X de $Y" en la vista Pagos',
    'Campo de monto parcial con feedback en vivo: muestra cuanto quedaria pendiente al confirmar'
  ],
  '1.7.8': [
    'Boton rapido ✓ abre directamente el modal de pago (sin dialogo de confirmacion)',
    'Totales EN MORA, Vence Hoy y Proximas ya descuentan los abonos parciales recibidos',
    'Dashboard: sub-linea "Abonado $X de $Y" en listas de mora y recaudo del mes',
    'Barras de progreso en Cartera y Rendimiento basadas en monto recibido (no en conteo de cuotas)',
    'Recibo PDF diferenciado: "Abono Parcial", "Pago Final de Cuota" o "Pago Completo" segun corresponda'
  ],
  '1.7.9': [
    '— Novedades v1.7.7 al v1.7.9 —',
    'Pagos parciales en cuotas: abona una parte hoy y el resto despues',
    'Toggle "Pago completo / Pago parcial" en el modal de pago',
    'Cuotas con abono parcial muestran tag PARCIAL y sub-linea "Abonado $X de $Y" en la vista Pagos',
    'Campo de monto parcial con feedback en vivo: muestra cuanto quedaria pendiente al confirmar',
    'Boton rapido ✓ abre directamente el modal de pago (sin dialogo de confirmacion)',
    'Totales EN MORA, Vence Hoy y Proximas ya descuentan los abonos parciales recibidos',
    'Dashboard: sub-linea "Abonado $X de $Y" en listas de mora y recaudo del mes',
    'Barras de progreso en Cartera y Rendimiento basadas en monto recibido (no en conteo de cuotas)',
    'Recibo PDF diferenciado: "Abono Parcial", "Pago Final de Cuota" o "Pago Completo" segun corresponda',
    'Saldo pendiente en perfil del deudor descuenta correctamente los abonos parciales realizados',
    'Prestamos con abono parcial: tag "Parcial" y sub-linea visible sin necesidad de expandir',
    'Cronograma PDF: valor de liquidacion ajustado por abonos parciales acumulados',
    'Cronograma PDF: filas con pago parcial muestran monto pendiente y badge "Parcial"'
  ],
  '1.7.10': [
    'Deudores: saldo total en la card de cada deudor descuenta abonos parciales realizados',
    'Inicio: Cartera Activa descuenta abonos parciales de todos los prestamos activos',
    'Rendimiento: Saldo pendiente por prestamo y KPI global ya descuentan abonos parciales'
  ],
  '1.8.0': [
    'Nuevo boton "X" en Cartera para cerrar un prestamo a la fuerza cuando ya no se va a recuperar',
    'Antes de cerrar te muestra cuanto vas a perder: capital pendiente, intereses en mora y total',
    'Ahora se diferencia entre "Finalizado" (terminado con exito) y "Cancelado" (cerrado con perdidas)',
    'La pestaña Finalizados de Cartera agrupa ambos tipos con su etiqueta de color: verde para finalizado, rojo para cancelado',
    'Al expandir un prestamo terminado aparece un resumen claro: ganancia obtenida, capital recuperado, cuotas pagadas',
    'Si el prestamo fue cancelado, el resumen muestra ademas capital perdido, intereses perdidos y monto total perdido',
    'Ganancia y capital pueden mostrarse en negativo cuando el prestamo se cerro con perdidas',
    'Perfil del deudor: tarjetas del historial de creditos rediseñadas con banda de color y ganancia o perdida bien visible',
    'Rendimiento: las tarjetas de prestamos cancelados muestran la perdida total en rojo en vez de "Saldado"'
  ],
  '1.8.1': [
    'Liquidar deuda: nuevo modal con desglose claro (capital, intereses en mora, total a pagar)',
    'Opcion para incluir un mes adicional de intereses al liquidar — el total se actualiza al instante',
    'El boton de liquidar ahora dice solo "Liquidar deuda" (el monto se ve dentro del modal)',
    'Ventana de Abono a Capital: caja informativa que explica como se aplica tu abono segun el prestamo',
    'Aclara que el abono va al capital y NO descuenta intereses en mora (para eso usa Liquidar deuda)',
    'Cronograma del deudor: dos columnas nuevas (Capital e Interes) para ver el desglose de cada cuota'
  ],
  '1.8.2': [
    'Nuevo boton "Cambiar fecha de pago" en cada prestamo activo del perfil del deudor',
    'Permite mover el dia de pago (ej. del 15 al 30) calculando un prorrateo justo de los dias extra',
    'Si el cliente tiene cuotas en mora, se consolidan en la primera cuota nueva — un solo cobro',
    'Antes de confirmar veras el desglose: cuotas en mora + interes del mes + prorrateo + total',
    'Despues de confirmar aparece un comprobante visual con fecha nueva, primera cuota y cuotas siguientes',
    'Las cuotas en mora ya no apareceran en mora porque el sistema se reagenda automaticamente',
    'Aplica para modalidades Intereses y Capital + Intereses (no para prestamos sin interes)'
  ],
  '1.8.3': [
    'Recibo PDF ahora incluye el monto del prestamo en el nombre del archivo',
    'Util cuando un deudor tiene varios prestamos activos: identificas a cual corresponde el recibo',
    'Formato: "Recibo Prestamo $1.500.000 - Nombre del Cliente - Cuota 3.pdf"',
    'Ajuste tipografico general: jerarquia visual mas clara entre totales y valores individuales',
    'Inicio: totales de cada seccion en semibold, montos individuales mas ligeros',
    'Pagos: totales mas grandes (15px) y montos individuales mas pequeños (14px)',
    'Perfil del deudor, Cartera y Rendimiento: pesos balanceados sin saturar la lectura'
  ],
  '1.8.4': [
    'Prestamos en USD: ahora puedes registrar compras fraccionadas de dolares a distintas tasas',
    'Switch "¿Compraste el USD en varias partes/tasas?" al crear un prestamo USD',
    'Agrega cuantas filas necesites con monto USD y tasa COP de cada compra',
    'El sistema calcula automaticamente la tasa promedio ponderada y el total invertido en COP',
    'Bloquea la creacion si el total de compras excede el monto del prestamo',
    'Aviso amarillo si te faltan dolares por registrar (te deja crear igual)',
    'El desglose de compras queda visible en el perfil del deudor al expandir el prestamo'
  ],
  '1.8.5': [
    'Cambio de fecha de pago: ahora el prorrateo se conserva aunque presiones "Sincronizar datos"',
    'Antes el boton de sincronizar borraba el monto extra del prorrateo. Solucionado.',
    'Ganancia obtenida unificada en toda la app: Inicio y Rendimiento ahora muestran el mismo valor',
    'Para prestamos USD la ganancia incluye los intereses cobrados + la utilidad por subida de TRM al cobrar',
    'Nuevo desglose de ganancia para prestamos USD en el perfil del deudor:',
    '  • Ganancia interes (intereses puros del contrato)',
    '  • Ganancia/Perdida TRM (verde si subio al cobrar, rojo si bajo)',
    '  • Ganancia total',
    'Visible tanto en prestamos activos como finalizados',
    'Formulario de crear/editar prestamo mas robusto: la tasa y el plazo ya no pueden quedarse desactualizados',
    'Acepta indistintamente coma o punto como decimal (ej: 12,152 o 12.152)',
    'Debajo de la tasa aparece "Se aplicara: X% mensual" para verificar el valor exacto antes de guardar',
    'Debajo del plazo aparece la cuota mensual calculada en tiempo real'
  ],
  '1.8.6': [
    'Fix definitivo del prorrateo: ahora el monto extra del cambio de fecha sobrevive a cualquier accion',
    'Antes el prorrateo desaparecia si presionabas Sincronizar o editabas el prestamo despues',
    'Ahora el sistema guarda el extra a nivel del prestamo y lo aplica automaticamente cada vez que se regenera el cronograma',
    'Cuando pagas la cuota con prorrateo, el sistema lo limpia automaticamente para que no vuelva a aparecer'
  ],
  '1.8.7': [
    'Formulario de nuevo prestamo: ahora puedes "Ver cronograma tentativo" directamente desde el Resumen, igual que en la Calculadora',
    'Se eliminó el cuadro azul redundante de "Cuota mensual calculada" (ya estaba en el Resumen)',
    'Fix de decimales en USD: ahora puedes escribir "6.50" sin que el sistema te borre el punto',
    'Aplica para "USD recibidos" en cobros completos y parciales y "USD del abono" en el modal de abono a capital',
    'Acepta tanto coma como punto como decimal',
    'Rediseño completo de la vista expandida de cada prestamo en el perfil del deudor:',
    '  • Saldo pendiente como dato principal arriba (mas grande y prominente)',
    '  • Estructura tipo factura con secciones claras: Datos, Ganancias, Estado, Compras USD, Acciones',
    '  • Lineas divisorias entre cada seccion para mejor legibilidad',
    '  • Menos bordes de colores compitiendo entre si (mas limpio)',
    'Etiquetas estandarizadas: ahora se usa "Ganancia por intereses" tanto en prestamos COP como USD (antes habia inconsistencia)',
    'Para prestamos USD el desglose ahora tiene 3 lineas claras: Ganancia por intereses + Ganancia/Perdida por TRM + Ganancia total'
  ],
  '1.9.0': [
    'Nuevo: al hacer un abono a capital ahora puedes elegir entre 3 modos: mantener el plazo (default), modificar el plazo o fijar el valor de la cuota',
    'Nuevo: boton "Reestructurar cuotas" en el perfil del prestamo (modalidad Capital + Intereses) para recalcular el cronograma sin tener que hacer un abono',
    'En ambos flujos, si hay cuotas que vencen en los proximos 5 dias, aparece un aviso pre-vuelo que te deja marcarlas en Mora antes de continuar (o absorberlas)',
    'Para prestamos en USD, el valor de la cuota (modo "fijar cuota") se ingresa directamente en dolares y el sistema lo convierte automaticamente',
    'Las cuotas ya pagadas y las cuotas en Mora ahora se preservan intactas al hacer abonos, reestructurar, editar el prestamo o presionar "Sincronizar datos" (deuda historica garantizada)',
    'Editar prestamo: si el prestamo ya tiene actividad (pagos, abonos o mora), los campos sensibles (moneda, monto, tasa, modalidad, plazo, fechas, etc) quedan bloqueados con un aviso amarillo',
    'Solo quedan editables Nombre, Cedula, Telefono, Notas y Estado — para preservar la integridad del cronograma pactado',
    'Abonos USD ahora cuentan correctamente para la Ganancia/Perdida por TRM (igual que las cuotas regulares en USD)',
    'Anti-doble-click al crear prestamos: el boton se desactiva tras el primer click para evitar duplicados accidentales',
    'Cronograma en la pestaña Cartera ahora muestra las mismas columnas que el perfil del deudor: Capital + Interes + Deuda corrida + Cuota',
    'Tras una reestructuracion o abono, el perfil del deudor refresca los datos inmediatamente (ya no hace falta presionar Sincronizar)',
    'Mejora interna: las operaciones de abono y reestructurar son ahora atomicas — si algo falla, la base de datos no queda en estado intermedio'
  ],
  '1.9.2': [
    'Dashboard rediseñado por completo con un layout moderno tipo SaaS',
    'Nuevas tarjetas de KPIs con iconos en badges de color: Capital Original, Cobros del Mes, Saldo Pendiente y Ganancias',
    'Diferenciacion clara entre "Capital Original" (monto historico prestado) y "Saldo Pendiente" (capital actual por recuperar)',
    'Nueva barra de Acciones Rapidas: Nuevo prestamo, Pagos, Deudores y Calculadora',
    'Chips compactos arriba con conteo de deudores, prestamos COP/USD y cuotas en mora',
    'Las listas de "Vence Hoy", "Proximos 7 dias", "Mora" y "Transacciones recientes" ahora se organizan en una cuadricula 2x2 (en pantallas grandes)',
    'Las 4 secciones siempre se muestran con su titulo, incluso si no hay datos — con un mensaje amigable centrado',
    'Tipografia drastica en las cuotas: el valor a cobrar ahora es el protagonista visual (mas grande y bold), con el saldo del prestamo como dato secundario tenue',
    'En monitores grandes (>1180px) el dashboard ya no se estira de borde a borde — se mantiene centrado y compacto',
    'Botones de accion en el perfil del prestamo reorganizados en 3 niveles jerarquicos: Cobrar (verde), Ajustar cronograma (neutro) y Cronograma (ghost)',
    'Paleta de colores armonica entre los botones de Abono y Liquidacion (familia verde) — ya no compiten visualmente con tonos saturados',
    'Esta ventana de Novedades ahora tiene altura maxima y scroll interno: el titulo y el boton "Entendido" quedan fijos mientras la lista se desplaza comodamente',
    'Las 4 tarjetas del dashboard (Vence Hoy, Proximos, Mora, Transacciones) ahora tienen altura maxima fija con scroll interno: la simetria del grid 2x2 se preserva sin importar cuantos datos haya en cada una',
    'Nueva logica de "Recaudo del mes": el ESPERADO ahora cuenta solo las cuotas que vencen este mes (la mora arrastrada ya no contamina la meta). El RECIBIDO suma lo cobrado del mes mas la mora recuperada (cuotas viejas pagadas durante este mes).',
    'La barra de Recaudo cambia a dorado y muestra "META SUPERADA" cuando el % pasa de 100% (por ejemplo cuando se cobra cartera vencida)',
    'Fix critico: el boton "Sincronizar datos" ya no infla las cuotas Pendientes en prestamos Capital+Intereses con cuotas previamente pagadas. Antes usaba un saldo desactualizado y regeneraba cuotas con valores incorrectos (hasta 3x el monto real)',
    'Nueva pantalla de carga al abrir la app: ahora aparece una ventana ligera "Buscando actualizaciones..." mientras se verifica si hay version nueva en GitHub. Si la hay, se descarga e instala automaticamente sin tocar la base de datos. Solo si no hay actualizacion (o no hay internet) se procede a abrir la app normalmente.',
    'Esta proteccion garantiza que un bug en una version vieja nunca pueda corromper la base de datos: el codigo nuevo siempre se instala primero. El chequeo tiene un timeout de 60 segundos para no bloquear el inicio sin internet.'
  ],
  '1.9.3': [
    'La pantalla de carga al iniciar la app ahora muestra una cuenta regresiva de 60 segundos arriba del icono — sabes exactamente cuanto tiempo falta para que termine el chequeo de actualizaciones',
    'Si el chequeo no puede completarse (por ejemplo, sin internet), la pantalla ya no continua sola: ahora te muestra el mensaje "Problemas de conexion" y te da dos opciones claras: "Continuar" (abrir la app de todas formas, con el riesgo asumido) o "Cerrar app" (salir sin tocar nada)',
    'Esto da control total al usuario en situaciones de red inestable: si sabes que tu conexion esta floja pero quieres trabajar igual, sigues adelante; si prefieres reintentar mas tarde con buena senal, cierras la app limpiamente'
  ],
  '1.9.4': [
    'Mejora de seguridad: cuando la descarga de una actualizacion falla a mitad de camino (por ejemplo, se corta la conexion), la app ya no continua silenciosamente con la version anterior',
    'Ahora se muestra una pantalla de error con el mensaje "No se pudo descargar la nueva version" y un boton "Cerrar app" que es la unica accion disponible — esto te obliga a cerrar y abrir de nuevo para reintentar la actualizacion',
    'El objetivo: si una actualizacion existe es porque corrige algo importante (a veces un bug que puede afectar la base de datos). No queremos que sigas trabajando con la version vieja por error si la descarga fallo'
  ],
  '1.9.5': [
    'Cuando la descarga de una actualizacion falla, la pantalla de error ahora te da una segunda opcion ademas de "Cerrar app": el boton "Continuar de todos modos"',
    'Si elegis continuar, la app abre con la version actual asumiendo el riesgo — pensado para situaciones donde necesitas trabajar y el problema parece transitorio (servidor caido, WiFi inestable)',
    '"Cerrar app" sigue siendo la opcion recomendada y queda visible y primaria: cerrar y reabrir intenta la descarga de nuevo desde cero',
    'Asi tenes una puerta de escape sin perder la proteccion: la decision queda en vos en lugar de quedar bloqueado de tu herramienta de trabajo',
    'Mientras se descarga una actualizacion, ahora se muestra el porcentaje numerico junto a la barra (ej: "Descargando v1.9.5... 45%") para que tengas feedback exacto del avance'
  ],
  '1.10.0': [
    'Nueva modalidad de prestamo "Pago Unico" para negocios cortos: una sola cuota que vence en una fecha exacta que vos elegis, sin frecuencia ni cuotas periodicas',
    'Al crear un Pago Unico podes definir la ganancia de dos formas: por porcentaje sobre el capital (ej: 10%) o por monto fijo pactado (ej: prestar $300 y cobrar $50 de ganancia)',
    'Si elegis ganancia por monto fijo, la app calcula y te muestra en vivo el porcentaje equivalente; si elegis por porcentaje, te muestra el monto en dinero. Asi siempre ves las dos caras del trato',
    'Funciona con COP y con USD (con compras fraccionadas a distintas TRMs si aplica), igual que el resto de modalidades',
    'Cuando hagas un abono a capital sobre un Pago Unico, el capital baja pero la ganancia pactada se mantiene intacta — el deudor te termina pagando lo que se acordo desde el inicio',
    'Los KPIs del Inicio (Capital Original, Cobros del Mes, Saldo Pendiente, Ganancias) y las cards de Vence Hoy / Proximos 7 dias incluyen automaticamente los pagos unicos, sin cambios visuales necesarios'
  ],
  '1.10.1': [
    'En la pestaña Cartera, al desplegar el cronograma de un prestamo en dolares ya finalizado, ahora ves el resumen completo de ganancia: "Ganancia por intereses", "Ganancia/Perdida por TRM" y "Ganancia total"',
    'La ganancia/perdida por TRM (en verde si el dolar subio al cobrar, en rojo si bajo) ya estaba en la vista de Rendimiento; ahora tambien la tenes a mano directamente en Cartera sin cambiar de pestaña',
    'Aplica tanto a prestamos finalizados con exito como a los cerrados forzosamente (sobre lo que el deudor alcanzo a pagar). Los prestamos en pesos no muestran estas lineas porque no aplica'
  ],
  '1.10.2': [
    'La tarjeta "Pagos en Mora" del Inicio ahora muestra TODOS los pagos en mora (antes se cortaba en los primeros): la tarjeta mantiene su tamaño y el listado hace scroll interno cuando hay muchos',
    'El texto de ganancia/perdida por TRM ahora es dinamico en todas las vistas: dice "Ganancia por TRM" (verde) o "Perdida por TRM" (rojo) segun corresponda, en Cartera y en el perfil del deudor',
    'Antes en el perfil del deudor el titulo era fijo ("Ganancia/Perdida TRM"); ahora cambia segun el resultado real, igual que en la pestaña Cartera'
  ],
  '1.10.3': [
    'Mejoras internas de mantenimiento y estabilidad'
  ],
  '1.11.0': [
    'Cartera: cada barra de progreso ahora muestra el porcentaje exacto de avance (ej: 75%) junto a la barra',
    'Inicio: la tarjeta "Recaudo del mes" ahora tiene un selector de meses (‹ Mayo De 2026 ›) para navegar a periodos anteriores o futuros y revisar el recaudo de cada mes, sin afectar el resto del tablero',
    'Inicio: nuevos mini-graficos de tendencia en las tarjetas de KPIs — "Ganancias" muestra los ultimos 6 meses y "Cobros del Mes" la evolucion diaria del mes en curso, con ejes, cuadricula y valores de referencia'
  ],
  '1.11.1': [
    'Inicio: los mini-graficos de Ganancias y Cobros del Mes ahora son interactivos — pasa el cursor sobre un punto para ver el periodo y el monto exacto',
    'Los puntos con movimiento real se marcan en dorado; los dias o meses sin actividad quedan limpios (pero igual puedes ver su detalle al pasar el cursor)',
    'La tarjeta "Transacciones recientes" pasa a ser "Transacciones del Mes" y lista todas las transacciones del mes en curso (con scroll si hay muchas)',
    'Las transacciones del mismo dia se ordenan por la hora real en que las registraste (antes podian aparecer en desorden al compartir la misma fecha)'
  ],
  '1.11.2': [
    'Pantalla de carga mas prolija: textos sin puntos suspensivos y, durante una actualizacion, el porcentaje de descarga ahora se muestra junto a la barra de progreso'
  ],
  '1.11.3': [
    'Nuevo prestamo: ahora puedes asignar el credito a un cliente que ya existe — un buscador te deja elegirlo por nombre sin volver a escribir sus datos',
    'Calculadora de dolares: nuevo campo "Total pagado en COP" que calcula la tasa de cambio automaticamente (en el modo simple y en el desglose de varias compras)',
    'Inicio: la grafica de tendencia de "Ganancias" ahora muestra los ultimos 12 meses (antes 6)',
    'Cronograma PDF: ahora incluye la fecha de finalizacion del prestamo; para "Pago Unico" imprime la tasa/ganancia pactada y la frecuencia correcta (antes mostraba "Mensual")',
    'Recibo PDF: cuando un pago cancela la totalidad del prestamo, el recibo muestra un mensaje de felicitaciones'
  ],
  '1.11.4': [
    'Inicio: "Cobros del Mes" ahora refleja el flujo de caja real al instante — cada pago parcial suma al total y al mini-grafico el mismo dia en que lo recibes, sin esperar a que la cuota quede completa',
    'Inicio: los abonos a capital tambien se cuentan dentro de "Cobros del Mes" en su fecha de registro (antes quedaban fuera de ese indicador)'
  ],
  '1.12.0': [
    'La aplicacion estrena nombre: ahora se llama "Cartera". El cambio refleja que ya no solo administra lo que te deben (prestamos), sino tambien lo que tu debes (deudas) — tu cartera completa, en ambos sentidos, en un solo lugar',
    'Nuevo modulo "Mis Deudas" para llevar el control de tus propias obligaciones, con un sistema de cuenta rotativa de doble via: los abonos reducen el saldo y los cargos lo aumentan, ideal para cuentas que se mueven en ambos sentidos',
    'Cada deuda tiene su "Estado de cuenta" interactivo: una linea de tiempo en orden cronologico con todos los movimientos y una barra de progreso que muestra el avance real sobre el total (incluyendo los cargos)',
    'Mas proteccion para tu informacion: no puedes dejar una deuda con un monto menor a lo que ya abonaste, y las confirmaciones para eliminar usan ventanas propias de la app (claras y seguras) en lugar de los avisos del sistema',
    'Menu lateral renovado en formato acordeon (Prestamos y Deudas) que recuerda como lo dejaste la proxima vez que abres la app; tus acreedores se agrupan en Activos e Inactivos y se ordenan por antiguedad, igual que ya funcionaban los deudores',
    'Al crear un prestamo o una deuda, un buscador con autocompletado te sugiere clientes y acreedores que ya existen mientras escribes, con un diseño unificado en toda la app'
  ],
  '1.12.1': [
    'Ajuste visual: la pantalla de carga al iniciar ahora muestra el nuevo nombre "Cartera"',
    'Correccion: la ventana de novedades vuelve a aparecer automaticamente despues de cada actualizacion'
  ],
  '1.12.3': [
    'Hotfix: Correccion de calculo de tasa dinamica en previsualizacion bimonetaria.',
    'Mejora: Exportacion de PDFs eco-friendly sin margenes de sistema y actualizacion de metadatos corporativos.'
  ],
  '1.12.4': [
    'Hotfix critico: correccion matematica en el motor de amortizacion que inflaba las cuotas (in-app y en PDF) cuando el prestamo entraba en mora.'
  ],
  '1.12.5': [
    'Fix (Prestamos): corregida la inicializacion del modal de edicion de Pago Unico. Ahora reconstruye la ganancia como monto fijo absoluto, evitando calculos erroneos de porcentajes desbordados al cargar el formulario.'
  ],
  '1.12.6': [
    'Pagos en USD: si recibes la cuota completa en dolares pero la TRM bajo (entran menos pesos), el pago ya se marca como COMPLETO en vez de "parcial"; la diferencia queda registrada como perdida/ganancia por TRM.',
    'Pagos en USD: las "Transacciones del Mes", la lista de cobrados y el recibo ahora muestran los dolares realmente recibidos, no un valor recalculado desde los pesos a la tasa pactada.'
  ],
  '1.12.7': [
    'Recibo PDF: el campo "Fecha recaudo" ahora muestra la fecha real del pago que elegiste al registrarlo (antes imprimia siempre la fecha del dia en que se generaba el recibo). La "Fecha de emision" se mantiene con la fecha de impresion.'
  ],
  '1.12.8': [
    'Rendimiento: la ganancia en USD ahora muestra los dolares realmente recibidos (antes reconvertia los pesos por la TRM y daba un valor menor cuando el dolar se devaluaba).',
    'Rendimiento: los prestamos a 0% interes (modalidad Prestamo) ya no muestran su capital como ganancia; el resultado se etiqueta "Efecto TRM" y aclara si la diferencia viene de una subida o baja del dolar.',
    'Rendimiento: las ganancias negativas (perdida por TRM) se muestran en rojo.',
    'Rendimiento: los prestamos finalizados se ordenan del ultimo finalizado al mas antiguo.',
    'Rendimiento: en prestamos cerrados con perdida se especifica si proviene de intereses no cobrados, de capital no recuperado, o de ambos.',
    'Rendimiento: las tarjetas "Capital Colocado" y "Capital Recuperado" aclaran que suman solo prestamos activos.',
    'Perfil del deudor: nuevo bloque "Proyeccion de Ganancias" que compara lo ya cobrado contra la ganancia esperada del prestamo.'
  ],
  '1.12.9': [
    'Inicio: la tarjeta "Ganancias" usa la misma base de capital robusto que Rendimiento; ya no infla el historico contando el capital de prestamos a 0% interes (el total coincide en ambas vistas).',
    'Recibos PDF: mensaje dinamico segun la puntualidad del pago — agradecimiento si pagaste puntual o anticipado, o aviso con los dias exactos de retraso si llego tarde. El mensaje de liquidacion total ("Felicidades") mantiene prioridad.',
    'Rendimiento: las tarjetas "Capital Colocado" y "Capital Recuperado" aclaran que suman solo prestamos activos.',
    'Rendimiento y perfil del deudor: en prestamos a 0% interes en USD el resultado se rotula "Efecto TRM" e indica si la diferencia viene de una subida o baja del dolar; en prestamos cerrados con perdida se especifica si proviene de intereses no cobrados o de capital no recuperado.'
  ],
  '1.13.0': [
    'Prestamos cerrados: el resumen ahora arranca con "TOTAL RECIBIDO" (lo que realmente entro) y debajo desglosa capital, intereses y efecto TRM que lo componen — en Cartera y en el perfil del deudor.',
    'Prestamos activos: nuevo bloque "RECAUDADO A LA FECHA" que muestra cuanto se ha cobrado hasta hoy y como se reparte (capital recuperado a la fecha, intereses, efecto TRM), al final del cronograma en Cartera y en el perfil del deudor.',
    'La fila de capital en prestamos cerrados pasa a llamarse "Capital prestado": ya no dice "recuperado" cuando por una baja de la TRM en dolares recibiste menos pesos de los pactados.',
    'Las cifras en dolares (USD) muestran el valor real recibido/ganado y quedan consistentes entre Cartera, perfil del deudor y Rendimiento.'
  ],
  '1.13.1': [
    'Pago rapido (check verde) en Pagos: los prestamos a 0% interes (modalidad Prestamo) y los de pago unico ya se cobran directo con el check. Antes se bloqueaban mostrando por error una vista de "Detalle Abono Capital" que obligaba a liquidar desde el perfil del deudor.'
  ],
  '1.13.2': [
    'Prestamos a 0% interes (modalidad Prestamo) y de pago unico: al cobrar la ultima cuota, el prestamo ahora pasa automaticamente a Finalizado. Antes se quedaba en Activo aunque el saldo fuera $0 y seguia apareciendo como activo en todas las secciones.'
  ],
  '1.14.0': [
    'Cambiar fecha de pago: la primera cuota ahora es una "cuota transitoria" que cobra intereses solo por los dias REALES de su periodo (desde la ultima cuota pagada hasta la nueva fecha), en vez de un mes completo mas dias extra. Ya no se sobrecobra al adelantar la fecha de cobro.',
    'El modal desglosa la cuota transitoria: capital de la cuota (intacto) + intereses prorrateados (X dias) + total, para que se entienda de donde sale el monto; la mora previa se consolida por separado.',
    'Cambiar fecha de pago aplica solo a prestamos mensuales con cuotas periodicas (Intereses / Capital + Intereses).',
    'Mejoras internas de robustez en la identificacion de abonos a capital y el recalculo de cronogramas en todas las modalidades.'
  ],
  '1.15.0': [
    'Nuevo: "Descargar Reporte de Prestamos (PDF)" en la seccion Desarrollador. Genera un PDF con todos los prestamos activos: fecha, deudor, modalidad, tasa, la cuota por la que va el deudor (N/M o #N) con su valor en COP y USD, saldo pendiente y estado.',
    'Mapa de riesgo: los prestamos EN MORA aparecen primero (ordenados por el total de dinero vencido, de mayor a menor) y luego los AL DIA (por saldo pendiente). Bajo cada prestamo en mora se detallan sus cuotas atrasadas con los dias de retraso.',
    'El reporte totaliza el "capital total en la calle" al final y respeta el tema claro/oscuro activo.'
  ],
  '1.15.2': [
    'Reporte de Prestamos (PDF): la columna "Vencimiento" ahora muestra la fecha de la proxima cuota a cobrar (no la fecha de inicio del prestamo), y en prestamos con cuotas en mora la fila principal muestra el proximo ciclo regular pendiente mientras lo vencido se detalla en las sub-filas rojas.',
    'Reporte de Prestamos (PDF): el valor en USD tambien aparece en las cuotas en mora. Y cuando una cuota es transitoria (interes prorrateado por cambio de fecha), la fila principal conserva el numero y valor regular de referencia con la fecha del ciclo regular, y una sub-fila ambar detalla la cuota transitoria con su fecha y valor real a cobrar.',
    'Reporte de Prestamos (PDF): en prestamos con cuotas atrasadas, el badge de Estado de la fila principal dice "Pendiente" (neutral) en vez de "En mora", porque esa fila representa la proxima cuota que todavia no vence; las sub-filas rojas siguen alertando visualmente la mora del prestamo.',
    'Reporte de Prestamos (PDF): nueva seccion "Referencia de estados" al pie que explica, cada uno en su propia linea, los estados Al dia / Pendiente / En mora y el significado de las sub-filas roja (cuota vencida) y ambar (cuota transitoria).',
    'Recibo de Pago (PDF): si la cuota cobrada es transitoria, el recibo lo aclara con "(Cuota Transitoria / Interes Prorrateado)" junto al numero de cuota, para que tu archivo contable no quede descuadrado.'
  ],
  '1.15.3': [
    'Actualizacion automatica en Windows: corregido el error "No se pudo descargar la nueva version (ENOENT... rename temp-*.exe)" que aparecia al actualizar. Ahora la app descarga el instalador completo (no por partes) y, si falla, reintenta una vez limpiando los archivos temporales del updater, lo que evita ese fallo.'
  ],
  '1.16.0': [
    'Nuevo: Recibo de Cobro (Factura) en PDF desde la vista Pagos. Junto al boton verde de cobro, cada cuota pendiente tiene ahora un boton para generar un recibo formal de cobro, con un mensaje destacado que cambia segun el estado de la cuota: aviso de mora con los dias de atraso, recordatorio si vence hoy, o aviso de proximo vencimiento con los dias que faltan.',
    'El recibo muestra el total a pagar, el desglose de la cuota, los datos del prestamo y el saldo pendiente. En prestamos en dolares prioriza el USD como moneda principal, para un documento mas claro que entra siempre en una sola hoja. Si la cuota es transitoria (interes prorrateado por cambio de fecha), lo aclara junto al numero de cuota. Se descarga con el nombre "FC [Cliente] - C[Numero de cuota]".',
    'El recibo lleva un codigo de factura (FC-...) en el encabezado y el pie. Si el deudor no tiene cedula (o telefono) guardada, esos datos simplemente se omiten en vez de mostrar campos vacios o un "C.C. 0".',
    'Nuevo campo "Datos de pago" en la seccion Desarrollador: el texto que escribas ahi (cuentas, Nequi/Daviplata, a nombre de quien) aparece en el bloque "Como pagar" del recibo. Si lo dejas vacio, ese bloque no se muestra.',
    'Buscador de Pagos: ahora tambien puedes encontrar una cuota escribiendo su numero de factura (empieza a escribir "FC-").',
    'Reporte de Prestamos (PDF): el "Total vencido" y el "Capital total en la calle" ahora muestran ademas el equivalente sumado en dolares cuando hay prestamos en USD (ej: "Total vencido: $ 3.442.407 (Incluye USD $400.00)").'
  ],
  '1.16.1': [
    'Cambiar fecha de pago: corregido el calculo de la cuota transitoria cuando el nuevo dia adelantaria el cobro. Antes, mover el dia de pago a uno mas temprano (ej. del 30 al 15) proyectaba la primera cuota al mismo mes y prorrateaba solo unos pocos dias de interes; ahora la proyecta al mes siguiente ("nunca adelantar el cobro"), con el prorrateo de dias completo que corresponde a un aplazamiento. El aplazamiento se conserva aunque uses "Sincronizar" o edites el prestamo.',
    'El modal de cambio de fecha ahora muestra la fecha exacta proyectada de la primera cuota (ej. "PRIMERA CUOTA (15 de ago de 2026)") en vez de solo el numero del dia, y aclara que las siguientes se cobran el dia elegido de cada mes.'
  ],
  '1.17.0': [
    'Nuevo: Recibo de Abono a Capital en PDF. Cada vez que registras un abono —desde la vista Cartera, desde el perfil del deudor o al liquidar una deuda— se genera automaticamente un recibo que confirma el monto recibido, la fecha y el nuevo saldo pendiente.',
    'En prestamos de Capital + Intereses el recibo incluye el cronograma de pagos actualizado completo (cuota por cuota, con interes, abono a capital, valor y saldo) y un bloque de impacto que se adapta a como recalculaste: si mantuviste el plazo muestra cuanto bajo la cuota y cuantos intereses te ahorras; si modificaste el plazo muestra cuantas cuotas menos quedan; y si fijaste la cuota muestra la nueva cuota pactada.',
    'Si el abono salda el prestamo por completo, el documento se convierte en un Paz y Salvo que certifica que no queda saldo pendiente.',
    'En prestamos sin cronograma amortizable (Intereses, Prestamo y Pago Unico) se genera una version corta del recibo con el monto abonado, la fecha y el nuevo saldo.'
  ],
  '1.17.1': [
    'Corregido un error que podia registrar el MISMO abono dos veces cuando el boton recibia un doble clic (o un doble evento): se guardaba dos veces con milisegundos de diferencia y descontaba el doble del capital. Ahora el boton se bloquea y muestra "Registrando..." mientras se guarda el abono.',
    'El modal de abono tiene un nuevo check "Generar recibo de abono" para decidir si quieres el PDF o no, igual que ya existia al registrar un pago.',
    'El recibo de abono ahora incluye, entre el impacto y el cronograma, el valor exacto para liquidar la deuda hoy: "¿Quieres liquidar la deuda hoy?". Se calcula igual que el modal "Liquidar deuda" (capital pendiente + intereses en mora - abonos parciales en curso, sin los intereses futuros del cronograma), asi que las dos cifras siempre coinciden.',
    'El recibo de abono se descarga con el monto en el nombre del archivo (ej. "AB Nombre del Cliente - $560.000") en vez de un consecutivo, para que sea mas facil de encontrar.'
  ],
  '1.18.0': [
    'Todos los cronogramas de la app y de los PDF usan ahora las MISMAS columnas y los mismos nombres: # / Vence / Interes / Abono a capital / Valor cuota / Saldo / Estado. Antes cada pantalla usaba terminos distintos ("Fecha" o "Vence", "Capital" o "Abono a capital", "Deuda" o "Saldo") y costaba comparar un documento con otro.',
    'El Cronograma de Pagos en PDF ahora desglosa cuanto de cada cuota es interes y cuanto es abono a capital. Antes solo mostraba el valor total de la cuota.',
    'La columna "Saldo" muestra el saldo que queda DESPUES de pagar cada cuota, igual que en el Recibo de Abono. Antes la columna "Deuda" de la app mostraba el saldo ANTES de la cuota, lo que hacia que los numeros parecieran corridos un renglon frente al PDF y al recibo. Los valores no cambiaron: cambia cual de los dos saldos se muestra.',
    'Los abonos a capital aparecen ahora intercalados en la fecha en que se hicieron, dentro del cronograma de la app (en Cartera y en el perfil del deudor), con su propia fila azul marcada como "Abono". Antes se listaban aparte al final y no se veia en que punto del cronograma habian entrado.',
    'Corregido: en los prestamos sin intereses la cuota mostraba "$0" de abono a capital pese a que el saldo quedaba en cero. Ahora muestra el capital real, y en toda cuota se cumple que Interes + Abono a capital = Valor cuota.',
    'Corregido: en prestamos en dolares el desglose podia descuadrar un centavo (por ejemplo 363,25 + 96,74 = 459,99 en una cuota de 460,00). Ahora la suma es exacta.'
  ],
  '1.18.1': [
    'Blindaje contra el doble clic en TODAS las pantallas que guardan algo. En 1.17.1 se corrigio el abono, que llego a registrarse dos veces; ahora la misma proteccion cubre registrar un pago, reestructurar cuotas, cambiar la fecha de pago, liquidar una deuda, el aviso de cuotas proximas a vencer, y crear deudas o registrar movimientos en Mis Deudas. Mientras se guarda, el boton se bloquea y avisa que esta procesando.',
    'Corregido un error que podia mostrar "Pago registrado" aunque el pago NO se hubiera guardado: si fallaba la conexion, la pantalla se cerraba igual y anunciaba exito. Ahora, si algo falla, la ventana se queda abierta con el error a la vista.',
    'El boton de reestructurar se desbloqueaba a los 5 segundos aunque la operacion siguiera en curso. Ahora espera a que termine de verdad.',
    'Si una operacion falla o se cancela, el boton vuelve a habilitarse solo: ya no se queda bloqueado obligandote a cerrar y reabrir la ventana.'
  ],
  '1.18.2': [
    'Corregido de raiz un saldo fantasma en los prestamos sin intereses (modalidad "Prestamo"): algunos aparecian con saldo pendiente aunque ya estuvieran totalmente pagados. La app ahora guarda correctamente el capital de estos prestamos y sanea automaticamente los que ya existian, sin que tengas que hacer nada.'
  ],
  '1.19.0': [
    'Corregido un error critico que impedia LIQUIDAR un prestamo de Capital + Intereses que tuviera cuotas en mora: el sistema rebotaba el cobro con "El abono supera el saldo actual" aunque el cliente estuviera pagando exactamente lo que debia. Ahora la liquidacion se acepta correctamente y el prestamo se cierra.',
    'El modal "Liquidar deuda" ahora muestra el desglose completo y transparente: capital pendiente, intereses atrasados (con el numero de cuotas y su valor por mes), el interes adicional opcional del proximo mes, y el total a liquidar. Ese mismo valor aparece identico en el cronograma PDF y en el recibo de abono — todo sale de un unico calculo central, asi que nunca hay dos cifras distintas.',
    'Reporte de Prestamos Activos (PDF): las cuotas en mora ahora dicen "vencio el [fecha]" en vez de "vence el [fecha]", ya que esa fecha ya paso.'
  ],
  '2.0.0': [
    'Los abonos a capital ya no rebotan cuando el prestamo tiene cuotas en mora. Antes, si intentabas abonar un monto que incluia el capital retenido en esas cuotas, el sistema lo rechazaba con un error confuso aunque el cliente estuviera entregando exactamente lo que debia. Ahora el modal te muestra por separado cuanto es "abonable a capital" y cuanto esta retenido en mora, y topa el abono en la cifra correcta.',
    'Nuevo boton "Liquidar deuda" dentro del abono: si el dinero que recibiste supera el capital abonable porque alcanza tambien para cuotas en mora, el modal te explica por que y te lleva de un clic a la liquidacion, que si cobra capital + intereses atrasados de una sola vez.',
    'La liquidacion ahora se puede abrir desde cualquier parte de la app (antes solo existia dentro del perfil del deudor).',
    'Abonos en dolares con doble entrada: ahora registras por separado los USD del abono (que definen cuanto capital se descuenta, a la TRM pactada) y los COP que realmente recibiste. La app calcula en vivo la TRM implicita y te muestra en verde o rojo la ganancia o perdida por el movimiento del dolar. Antes esa diferencia cambiaria no quedaba registrada en ninguna parte.',
    'Mensajes de error mas claros al abonar: te dicen cual es el maximo, por que lo es, y a que herramienta acudir para cobrar el resto.'
  ],
  '2.2.0': [
    'NUEVO: "Ver flujo de caja" en el perfil de cada deudor. Dentro de un prestamo (activo o ya cerrado) puedes desplegar el historial REAL de movimientos: que entro, cuanto y en que fecha se recibio de verdad. No es el cronograma teorico, es lo que realmente paso, con los pagos de cuota, los abonos a capital, los pagos parciales y las liquidaciones en orden cronologico.',
    'Cada movimiento muestra cuanto fue interes y cuanto abono a capital, el saldo que iba quedando, y si el pago llego puntual o con cuantos dias de atraso. Al final, los totales cuadran con el resumen del prestamo.',
    'Los cobros muy antiguos (anteriores a que la app registrara el efectivo exacto) se marcan con un asterisco: la fecha es la real, pero el monto se reconstruye del valor de la cuota. Preferimos avisarlo antes que mostrar un dato como si fuera exacto.',
    'Corregido el redondeo del cronograma: la ultima cuota podia aparecer con $1 de diferencia frente a las demas (por ejemplo $105.999 en un credito de cuotas de $106.000), lo que parecia un error del recibo. Ahora todas las cuotas valen exactamente lo pactado.',
    'Ese mismo fix corrige un descuadre interno que no se veia: la suma de los abonos a capital podia superar en $1 el monto prestado. Ahora cuadra exacto, siempre.',
    '[BUGFIX v2.1.2] Fix de botones deshacer huerfanos y correccion de saldos parciales en PDF de prestamos activos.',
    '[HOTFIX v2.1.1] Esta es la version corregida del despliegue 2.1.0, que no alcanzaba a abrir (se quedaba en pantalla negra al iniciar). Ya esta solucionado y todo lo de abajo llega funcionando.',
    'NUEVO: boton Deshacer en el Historial. Si registras un pago, un abono, una liquidacion, una reestructuracion, un cierre forzoso, un cambio de fecha o cualquier movimiento de Mis Deudas por error, ahora puedes revertirlo y la app restaura el estado EXACTO que tenia antes: las cuotas, el saldo, las fechas y hasta los recibos internos vuelven como estaban.',
    'Solo se puede deshacer la ultima operacion de cada prestamo o deuda. Las anteriores muestran el boton apagado y te dicen cual tienes que deshacer primero, para que nunca se destape un movimiento sobre el que ya construiste otro.',
    'Antes de revertir aparece una confirmacion con el detalle de lo que se va a deshacer. Si la operacion tiene mas de 24 horas te lo advierte, y si movio dinero te recuerda que es probable que el cliente ya tenga un recibo PDF en sus manos con esa informacion.',
    'El historial NO se borra: la operacion queda marcada como revertida y se agrega el registro de que la deshiciste. Siempre queda la huella completa de lo que paso.',
    'Se guardan las ultimas 200 operaciones (o 90 dias) como puntos de retorno.',
    'Corregido un error que podia BORRAR el pago de una cuota: si un deudor te pagaba una cuota dejando otras mas viejas en mora y despues le cambiabas el dia de pago, ese pago desaparecia y su deuda subia sola. Ahora las cuotas ya pagadas quedan protegidas.',
    'La tarjeta "Transacciones del Mes" del Inicio ahora si muestra los abonos parciales, en la fecha real en que recibiste el dinero (antes solo listaba cuotas pagadas por completo, asi que un pago parcial no aparecia en ninguna parte).'
  ]
  ,'2.3.0': [
    'Los PAGOS PARCIALES ahora cuentan en toda la app. Antes, si un cliente abonaba una parte de la cuota, el dinero entraba pero el Capital recuperado, los Intereses cobrados y el Saldo no se movian hasta que la cuota quedaba completa. Ya no: cada peso se refleja en el momento en que entra.',
    'Cada pago se reparte entre interes y capital siguiendo la regla legal: primero cubre el interes del periodo y el sobrante baja el capital. Eso se ve fila por fila en el flujo de caja del deudor.',
    'Corregido el reparto absurdo del flujo de caja: si una cuota se pagaba en dos veces, el segundo pago cargaba con el interes y el capital COMPLETOS. Una fila de $50.000 llegaba a declarar $450.000 en rubros. Ahora cada fila cuadra: interes + capital = lo que entro.',
    'El saldo del prestamo baja con cada abono parcial, no de golpe cuando se cierra la cuota.',
    'IMPORTANTE: los pagos parciales ya no se pierden. Si registrabas un abono a capital, reestructurabas o cambiabas el dia de cobro mientras una cuota tenia un pago parcial encima, el registro de ese dinero se borraba y el sistema volvia a exigir la cuota completa. Corregido.',
    'RECIBO DE COBRO: ya no cobra intereses que el abono parcial habia cubierto. Antes el desglose mostraba los valores completos de la cuota debajo de un total ya descontado.',
    'RECIBO DE COBRO en dolares: ya no exige de mas cuando la TRM del dia fue menor a la pactada. Ahora mide lo que falta en dolares contra los dolares que el cliente entrego.',
    'RECIBO DE PAGO: cuando el pago es parcial, ahora dice a que se aplico el dinero (cuanto a interes y cuanto a capital). Antes esas dos lineas simplemente no se imprimian.',
    'RECIBO DE PAGO: solo se genera si el pago quedo realmente registrado. Antes se imprimia primero, asi que un fallo de conexion podia dejar en manos del deudor el comprobante de un pago que nunca se guardo.',
    'RECIBO DE ABONO: el cronograma que imprime ya descuenta lo que el deudor abono parcialmente; antes lo volvia a cobrar en el TOTAL A PAGAR.',
    'REPORTE DE PRESTAMOS ACTIVOS y CRONOGRAMA en PDF: muestran el mismo saldo que ves en pantalla. Antes los documentos y la app podian dar cifras distintas del mismo prestamo.',
    'NUEVO en el flujo de caja de prestamos en dolares: columna Efecto TRM, que muestra cuanto se perdio o gano por el cambio en cada cobro. Interes + Capital + Efecto TRM = lo que entro.'
  ],
  '2.4.0': [
    'Reorganizacion interna del codigo. La app funciona exactamente igual: no cambia ninguna cifra, ningun calculo ni ninguna pantalla.',
    'El proyecto pasa de dos archivos gigantes a modulos separados, lo que hace mas rapido y seguro corregir errores y agregar cosas nuevas.',
    'Se anadio una bateria de pruebas automaticas que revisa los saldos, los cobros, los 5 documentos PDF y los 25 servicios internos antes de cada entrega.'
  ],
  '2.5.0': [
    'NUEVA MODALIDAD: Interes Diario (credito abierto). El interes se genera cada dia sobre el capital vivo, sin cuotas ni plazo. El cliente paga intereses o abona a capital cuando quiera.',
    'Puedes crear el credito con fecha de inicio en el pasado: al guardarlo ya trae los dias de interes transcurridos, y el formulario te avisa cuantos son antes de confirmar.',
    'Cada movimiento se registra como un CORTE, que cobra los intereses y baja el capital en la misma operacion. El abono reduce el interes diario desde ese mismo dia.',
    'La tarjeta del credito muestra el interes devengado por cobrar con la formula a la vista (dias x interes por dia) y el valor para liquidar hoy.',
    'NUEVO documento ESTADO DE CUENTA: detalla como se genero el interes tramo por tramo, con los cortes intercalados, para que el deudor pueda verificar cada peso.',
    'NUEVO documento RECIBO DE CORTE: certifica el dinero recibido y muestra cuanto generara el credito desde manana frente a cuanto generaba antes.',
    'El Reporte de Prestamos Activos y el Recibo de Cobro entienden la modalidad nueva: muestran el interes devengado en vez de una cuota que no existe.',
    'La barra de progreso de un credito abierto mide el capital devuelto. Antes cualquier credito de este tipo aparecia al 100% aunque quedara capital por cobrar.',
    'Se corrigio que la meta mensual de recaudo contara como pendiente un dinero que ya se habia cobrado.',
    'Se corrigieron dos huecos que podian hacer perder el registro de un pago parcial al reconstruir un cronograma, y uno que dejaba un cierre forzoso sin contar los intereses.',
    'Sincronizar datos ahora avisa si algun prestamo no se pudo recalcular, en vez de decir que todo salio bien.'
  ],
  '2.6.0': [
    'NUEVO documento ESTADO DE LIQUIDACION: el papel que le entregas al deudor cuando pide cerrar el credito. Desglosa capital, intereses atrasados y abonos ya recibidos hasta el total exacto a pagar hoy.',
    'Se genera desde el modal de Liquidar deuda, ANTES de confirmar: primero entregas el documento y cobras, y solo despues cierras el credito.',
    'El documento incluye el historial del credito a la fecha (cuotas pagadas con su fecha real de recaudo y los abonos a capital), para que el deudor vea el respaldo de cada peso y no haya discusiones.',
    'Lleva fecha de validez visible: un valor de liquidacion caduca porque el credito sigue generando intereses. Asi nadie aparece semanas despues exigiendo un monto viejo.',
    'Si marcas o desmarcas el mes de interes adicional, el documento se recalcula solo: siempre imprime lo mismo que muestra la pantalla.',
    'La casilla del mes adicional ahora explica que se cobra y por que, en vez de solo preguntar.',
    'En los creditos de Interes Diario el modal de liquidacion ya muestra el interes acumulado con su formula. Antes el total incluia ese valor sin decir de donde salia.'
  ],
  '2.6.1': [
    'CORRECCION IMPORTANTE en los pagos de prestamos en dolares: la deuda ahora baja por los dolares que entrega el cliente, valuados a la tasa pactada. Antes se valuaba con los pesos del dia, asi que si la tasa habia bajado quedaba deuda pendiente aunque el cliente hubiera entregado los dolares acordados.',
    'Al registrar un pago de un prestamo en dolares, el campo de USD pasa a ser obligatorio: es el que define cuanta deuda se abona.',
    'El modal de pago muestra en vivo la tasa implicita de la operacion y cuanto se gano o se perdio por el cambio, antes de confirmar.',
    'Los pesos realmente recibidos se siguen registrando aparte como caja real, de modo que los cobros del mes y el flujo de caja no se alteran.',
    'El recibo de pago refleja el mismo criterio: el monto abonado y el saldo restante se expresan en los dolares que el cliente entrego.',
    'Se corrigio el registro de un pago afectado por este error.'
  ],
  '2.6.2': [
    'La ultima cuota del cronograma tentativo ya no se muestra 1 o 2 pesos por debajo del valor de las demas. Era un desvio de redondeo en la previsualizacion: el cronograma que se guardaba y el que sale en los PDF siempre estuvieron correctos.',
    'Afectaba por igual a la previsualizacion del formulario de nuevo prestamo y a la de la Calculadora; ahora ambas usan el mismo calculo que el motor, asi que no pueden volver a separarse.'
  ],
  '2.7.0': [
    'Nuevo boton "Registrar cobro": escribes cuanto dinero recibiste y la app lo reparte sola, en el orden correcto — primero los intereses vencidos, luego el capital de las cuotas vencidas y al final lo que sobre como abono extraordinario a capital.',
    'Antes, registrar un pago como "abono a capital" mandaba el 100% del dinero a capital y dejaba sin cobrar los intereses de las cuotas ya vencidas. Como una cuota en mora no genera intereses nuevos, eso amortizaba la parte del credito que si rendia y dejaba viva la que no.',
    'El modal muestra el desglose completo antes de confirmar y una previsualizacion de como queda el cronograma despues del cobro, con la cuota nueva y las que faltan.',
    'Cada cobro se registra como movimientos independientes y reversibles por separado desde el Historial.',
    'El boton anterior sigue disponible como "Abono directo a capital", para cuando quieras mandar todo el dinero a capital a proposito.'
  ],
  '2.8.0': [
    'El cobro en cascada ya entrega comprobante: un unico Recibo de Cobro en PDF por todo el dinero recibido, aunque por dentro se haya registrado como varios movimientos.',
    'El recibo muestra el total recibido, contra que se aplico cada peso (intereses vencidos, capital de las cuotas vencidas y abono a capital) y como queda el credito despues: saldo, valor de la cuota, cuantas faltan y cuando vence la proxima.',
    'Si el cobro alcanza a cancelar el credito completo, el documento sale como Paz y Salvo.',
    'En prestamos en dolares el recibo esta expresado en dolares, con los pesos realmente recibidos y la tasa del dia debajo.',
    'El recibo es opcional: un checkbox en el modal decide si se genera, igual que en los pagos y los abonos.',
    'Si algun movimiento del cobro llegara a fallar, no se emite recibo: un comprobante por menos dinero del que entrego el cliente seria peor que ninguno.'
  ],
  '2.9.0': [
    'Nuevo boton "Condonar intereses" en el perfil del deudor: para el acuerdo de "devuelveme el capital y te perdono los intereses". Perdona el interes de las cuotas vencidas y deja el capital intacto.',
    'Antes no habia forma correcta de hacerlo. Liquidar registraba como recibido el interes que en realidad se perdonaba, inflando los cobros del mes y las ganancias; y en los creditos de Capital + Intereses directamente no habia camino.',
    'Podes elegir que cuotas vencidas perdonar, o todas de una. En los creditos de interes diario condona el interes acumulado a la fecha.',
    'No registra ningun pago: no aparece en Cobros del Mes ni infla las ganancias. Despues cobras el capital con "Registrar cobro" y el credito se cierra solo, como Finalizado.',
    'Queda en el Historial con su propio color y se puede deshacer.',
    'Rendimiento deja de mostrar "Perdida total" en rojo cuando se recupero el 100% del capital y solo se perdonaron intereses: ahora dice "Intereses condonados".',
    'La cabecera del perfil del deudor (saldo, prestamos y cuotas en mora) se actualiza al instante despues de cualquier accion; antes se quedaba con los numeros de antes hasta cerrar y volver a abrir.'
  ],
  // 2.9.1, 2.9.2 y 2.9.3 se desarrollaron seguidas y nunca se publicaron por separado:
  // el usuario final recibe un solo instalador, asi que sus novedades van juntas aqui.
  '2.9.3': [
    'Mis Deudas cambia por completo: cada deuda se ve ahora como una cuenta corriente, no como un prestamo fijo.',
    'La tarjeta muestra el saldo como cifra principal y, debajo, TODOS los movimientos (cargos y abonos) sin abrir ninguna ventana aparte. Antes mostraba el "Monto original" del primer cargo como si fuera la deuda entera: una deuda de $2.110.000 se anunciaba como de $710.000.',
    'El monto inicial pasa a ser el primer movimiento de la lista, asi que la cuenta cuadra a la vista: Cargado - Abonado = Saldo. Antes ese monto no aparecia por ningun lado y los numeros no sumaban.',
    'Cada movimiento muestra el saldo que dejo, para poder seguir la cuenta sin sumar de cabeza.',
    'Al abrir un acreedor, cada prestamo aparece guardado: le das clic al que quieras y solo ese muestra su detalle. El encabezado ya avisa si la cuenta crecio ("cargado $X") sin necesidad de abrirlo.',
    'Los despliegues se abren y se cierran con una animacion suave, tanto el del acreedor como el de cada prestamo.',
    'Nuevo boton "+ Cargo" para registrar que la deuda crecio. Funciona incluso en deudas ya pagadas, que vuelven a quedar activas.',
    'La barra dejo de llamarse "Pagado" y ahora dice cuanto llevas abonado del total cargado: en una deuda que crece, un avance hacia el 100% retrocedia al entrar un cargo nuevo.',
    'Se quito el boton de estado de cuenta: sus movimientos ya viven dentro de la tarjeta, asi que abria una ventana con lo mismo que ya estabas viendo.'
  ],
  '2.9.4': [
    'Corregido un error importante al registrar un cobro en dolares: si escribias centavos (por ejemplo 12.50), la app planeaba un cobro de USD 1.250 en vez de USD 12,50, y dejaba confirmarlo. Ahora lee el monto tal como lo escribis.',
    'La pantalla de "Registrar cobro" y el recibo que sale de ella ya no muestran cifras distintas: en dolares, el capital de cada movimiento podia diferir en un centavo entre lo que aprobabas y lo que se imprimia.',
    'En esa misma pantalla, los rubros ahora suman exactamente el total en todos lados: en cada movimiento, en el resumen, en el cronograma de vista previa y en el recuadro de "Total que se puede cobrar hoy".',
    'El "efecto TRM" que se muestra al cobrar en dolares se calcula contra la deuda que realmente se extingue, no contra una cifra aproximada: antes se desviaba por unos pesos y, cuando la TRM del dia coincidia con la pactada, llegaba a mostrar cero habiendo diferencia.',
    'Mis Deudas: cada deuda muestra ahora su avance de pago sin abrirla. Una linea fina en el borde inferior de la tarjeta indica cuanto llevas abonado; antes habia que desplegar el detalle para verlo.',
    'Mis Deudas: al desplegar un acreedor, sus deudas ya no quedan pegadas a la tarjeta del acreedor siguiente. Ahora hay una separacion clara que deja ver donde termina uno y empieza el otro.'
  ],
  // 2.9.5 y 2.9.6 se desarrollaron seguidas y NUNCA se publicaron por separado: lo
  // ultimo que recibio el usuario final es 2.9.4, asi que sus novedades van juntas
  // aqui para que una sola actualizacion las anuncie todas.
  '2.9.6': [
    'Registrar cobro es ahora la unica puerta para el dinero que entra. Absorbio todo lo que hacia "Abono directo a capital", que desaparece: ya no hay que elegir entre dos ventanas que repartian el dinero con criterios distintos.',
    'Desde la misma ventana puedes decidir que pasa con el cronograma despues de abonar a capital: mantener el plazo y bajar la cuota, cambiar el numero de cuotas, o fijar cuanto quieres que valga la cuota. Antes esto solo existia en la ventana vieja.',
    'Esas opciones aparecen solo cuando el dinero alcanza para abonar a capital. Si el cobro apenas cubre intereses o cuotas vencidas, el cronograma no cambia y el bloque no se muestra.',
    'Nuevo: "Incluir intereses del mes actual". Cobra por adelantado el interes del periodo en curso antes de destinar el resto a capital. Aparece como un movimiento aparte, marcado "por adelantado", para que el recibo no lo confunda con una cuota vencida.',
    'Nuevo: "No cobrar las cuotas vencidas — destinar todo a capital". Para cuando pactas con el cliente que ese dinero va integro a capital. Las cuotas vencidas siguen debiendose con sus intereses.',
    'Si el cobro cambia el plazo o la cuota y hay cuotas a punto de vencer, la app vuelve a avisarte antes de regenerar el cronograma, como hacia el abono directo. Si eliges marcarlas vencidas, el reparto del dinero se recalcula solo.',
    'En el detalle de un prestamo, "Abonos a capital recibidos" mostraba el monto en pesos pintado de azul. El azul esta reservado a la linea en dolares, asi que en un prestamo en pesos no significaba nada. Ahora el peso va en el color normal. Se corrigio tambien en el resumen de los prestamos cerrados.',
    'La "Proyeccion de ganancias" y el bloque "Recaudado a la fecha" ya muestran siempre la misma cifra de intereses cobrados. Si habia un pago parcial en curso, la proyeccion no lo contaba y los dos bloques del mismo prestamo se contradecian.',
    'Nuevo boton "Enviar propuesta al cliente" dentro de Registrar cobro. Genera un PDF que muestra como quedaria el prestamo si el cliente abona X, con el cronograma resultante, SIN registrar nada. Para cuando te preguntan "si te abono 400, como quedamos?".',
    'El recibo de cobro ya no llama "vencida" a una cuota que todavia no vence cuando cobras el interes del mes por adelantado, ni la suma a los intereses vencidos.',
    'El recibo de cobro trae ahora "Lo que queda por pagar": la lista de cuotas pendientes con su valor, lo ya abonado en cada una y lo que falta.',
    'En ese mismo recibo, la tarjeta "Valor de la cuota" aclara cuanto llevas abonado de la proxima, para que no parezca que contradice el total pendiente.',
    'El recibo de cobro ahora encabeza con "Total por pagar", la misma cifra con la que abre la propuesta que le mandas al cliente antes de cobrar. Los dos papeles del mismo cobro lideraban con numeros distintos en el mismo lugar (uno el total, otro el saldo de capital) y parecian contradecirse aunque los dos estuvieran bien.',
    'Esa tarjeta no aparece en los prestamos de solo intereses: ahi las cuotas son de puro interes y el capital vence al final, asi que sumarlas habria anunciado menos deuda de la que hay.'
  ],
  '2.9.7': [
    'Los recibos y la propuesta ahora encabezan con lo que el cliente tiene que girar en su proxima fecha, no con el valor de la cuota. Cuando el cliente adelanta intereses, la cuota que figura en el contrato y el dinero que efectivamente transfiere dejan de coincidir, y el numero grande del papel era el que no iba a pagar.',
    'Si toda la deuda cabe en un solo pago, el papel deja de mostrar tres tarjetas con la misma cifra y muestra una sola: cuanto y cuando.',
    'Si el credito tiene cuotas vencidas, esa tarjeta ya no promete una fecha futura: hay dinero que se debe antes, y el papel lo dice.',
    'La ultima columna del detalle pasa a llamarse "A pagar" y lo ya abonado aparece restando, para que la fila se lea como una cuenta.',
    'Al registrar un cobro, arriba del cronograma aparece una franja con lo que el cliente va a pagar y en que fecha. La tabla sigue mostrando el valor contractual de la cuota; la franja muestra el dinero.',
    'Registrar cobro es ahora la unica puerta para el dinero que entra. Absorbio todo lo que hacia "Abono directo a capital", que desaparece: ya no hay que elegir entre dos ventanas que repartian el dinero con criterios distintos.',
    'Desde la misma ventana puedes decidir que pasa con el cronograma despues de abonar a capital: mantener el plazo y bajar la cuota, cambiar el numero de cuotas, o fijar cuanto quieres que valga la cuota. Antes esto solo existia en la ventana vieja.',
    'Esas opciones aparecen solo cuando el dinero alcanza para abonar a capital. Si el cobro apenas cubre intereses o cuotas vencidas, el cronograma no cambia y el bloque no se muestra.',
    'Nuevo: "Incluir intereses del mes actual". Cobra por adelantado el interes del periodo en curso antes de destinar el resto a capital. Aparece como un movimiento aparte, marcado "por adelantado", para que el recibo no lo confunda con una cuota vencida.',
    'Nuevo: "No cobrar las cuotas vencidas — destinar todo a capital". Para cuando pactas con el cliente que ese dinero va integro a capital. Las cuotas vencidas siguen debiendose con sus intereses.',
    'Si el cobro cambia el plazo o la cuota y hay cuotas a punto de vencer, la app vuelve a avisarte antes de regenerar el cronograma, como hacia el abono directo. Si eliges marcarlas vencidas, el reparto del dinero se recalcula solo.',
    'En el detalle de un prestamo, "Abonos a capital recibidos" mostraba el monto en pesos pintado de azul. El azul esta reservado a la linea en dolares, asi que en un prestamo en pesos no significaba nada. Ahora el peso va en el color normal. Se corrigio tambien en el resumen de los prestamos cerrados.',
    'La "Proyeccion de ganancias" y el bloque "Recaudado a la fecha" ya muestran siempre la misma cifra de intereses cobrados. Si habia un pago parcial en curso, la proyeccion no lo contaba y los dos bloques del mismo prestamo se contradecian.',
    'Nuevo boton "Enviar propuesta al cliente" dentro de Registrar cobro. Genera un PDF que muestra como quedaria el prestamo si el cliente abona X, con el cronograma resultante, SIN registrar nada. Para cuando te preguntan "si te abono 400, como quedamos?".',
    'El recibo de cobro ya no llama "vencida" a una cuota que todavia no vence cuando cobras el interes del mes por adelantado, ni la suma a los intereses vencidos.',
    'El recibo de cobro trae ahora "Lo que queda por pagar": la lista de cuotas pendientes con su valor, lo ya abonado en cada una y lo que falta.',
    'En ese mismo recibo, la tarjeta "Valor de la cuota" aclara cuanto llevas abonado de la proxima, para que no parezca que contradice el total pendiente.',
    'El recibo de cobro ahora encabeza con "Total por pagar", la misma cifra con la que abre la propuesta que le mandas al cliente antes de cobrar. Los dos papeles del mismo cobro lideraban con numeros distintos en el mismo lugar (uno el total, otro el saldo de capital) y parecian contradecirse aunque los dos estuvieran bien.',
    'Esa tarjeta no aparece en los prestamos de solo intereses: ahi las cuotas son de puro interes y el capital vence al final, asi que sumarlas habria anunciado menos deuda de la que hay.'
  ],
  '2.9.8': [
    'La cuota que ya tiene dinero adentro ahora lo dice en su propia fila, tanto en la app como en la propuesta: "esta cuota quedaria con X abonado, a pagar Y". Antes el encabezado anunciaba una cifra y la fila de esa misma fecha mostraba otra, sin nada que las uniera.',
    'Y como la tabla ya explica la resta, el titular dejo de repetirla en los dos documentos: queda solo el monto y la fecha. En el recibo lo explican sus columnas "Ya abonado" y "A pagar"; en la propuesta, la sub-linea de la fila.'
  ],
  '2.9.9': [
    'El Paz y Salvo de una liquidacion ya declara el TOTAL RECIBIDO. Antes encabezaba solo con el capital, asi que un cierre que incluia intereses atrasados imprimia menos dinero del que realmente habia entrado a caja.',
    'Y ahora explica el reparto: cuanto fue a capital, cuanto a los intereses atrasados y, si se cobro, cuanto al interes del mes en curso. Las cifras salen de la misma fuente que el Estado de Liquidacion, asi que los dos papeles de un mismo cierre cuadran renglon a renglon.'
  ],
  '3.0.0': [
    'Los pagos parciales ya no pierden lo recibido cuando el cronograma se recalcula. Un abono a capital podia borrar los pesos y dolares que una cuota ya habia recibido, y al pagar exactamente lo que indicaba el recibo la cuota quedaba abierta por unos pesos.',
    'El interes del mes que se cobra por adelantado se calcula sobre el capital que queda despues del abono del mismo cobro. El recibo, la propuesta y los registros declaran ahora la misma cifra de interes, y el "Total que se puede cobrar hoy" ya lo tiene en cuenta.',
    'Una sola formula de ganancia en toda la app: Inicio, Rendimiento, perfil del deudor y Cartera muestran la misma cifra, y ahora cuenta tambien el interes cobrado en pagos parciales y abonos.',
    'En los creditos en dolares la ganancia se lee en sus dos monedas, lado a lado: lo recibido en USD, intacto (si el cliente pago USD 50 de interes, son USD 50), y lo consolidado en pesos, que si descuenta la perdida por TRM de los intereses de cada cuota sin dejar la ganancia en negativo. En los prestamos sin interes, la cifra en pesos sigue mostrando el efecto TRM con su signo.'
  ],
  '3.0.1': [
    'Se corrigio un cierre inesperado de la app en macOS 27 al generar cualquier documento en PDF: recibos, cronogramas, liquidaciones y reportes. El documento que se genera es el mismo de antes.'
  ],
  '3.1.0': [
    'Antes de descargar el cronograma en PDF puedes decidir si su valor de liquidacion incluye el interes del mes en curso, con la misma casilla de Liquidar deuda. La cifra que se imprimira se ve en pantalla antes de descargar, y si incluye ese interes el PDF dice hasta que fecha es valida.',
    'La pregunta solo aparece en los creditos que cobran interes, tanto desde el perfil del deudor como al crear un prestamo nuevo. En los prestamos sin interes y de pago unico el PDF sale directo, como siempre.'
  ],
  '3.2.0': [
    'Al crear un prestamo de Intereses o Capital + Intereses con cobro mensual puedes elegir la fecha del primer pago. Si no cae un mes despues del inicio, eliges si la primera cuota cobra un mes completo o solo los dias reales del periodo (proporcional, la opcion por defecto), y ves las dos cifras antes de crear el prestamo.',
    'Sirve tambien para periodos de gracia: si el primer pago es a tres meses, la primera cuota cobra el interes de todos esos dias y el resto del cronograma queda igual. No hay un limite para esa fecha.',
    'Al liquidar un credito o descargar su cronograma durante ese primer periodo, el interes del periodo en curso ya no se cobra como un mes completo: eliges cuantos dias cobrar (por defecto, los que ya corrieron), ves el total antes de confirmar y los documentos dicen hasta que fecha vale.',
    'Se corrigio el calculo de la cuota que sigue a un cambio de dia de pago cuando se registraba un abono antes de pagarla: su interes ahora se recalcula sobre el capital que queda, y el cronograma que muestra el cobro coincide con el que se guarda.',
    'Se corrigio que al editar los datos de un prestamo al que se le habia cambiado el dia de pago, sus cuotas pendientes volvieran al dia de la fecha de inicio.',
    'Se corrigio el valor de liquidacion despues de un cambio de dia de cobro: los intereses ya vencidos que quedan dentro de la cuota siguiente vuelven a contar en el total, se explican en el modal y en los documentos, y se cobran al cerrar el credito.'
  ],
  '3.3.0': [
    'La fecha del primer pago ahora tambien se elige en los prestamos con cobro semanal y quincenal, no solo en los mensuales.',
    'Si el primer pago cae mas lejos que un periodo normal, la opcion preseleccionada es perdonar los dias de mas (dias de gracia): la primera cuota cobra una semana, una quincena o un mes normal, y una barra muestra desde que dia empieza a correr el interes. Si prefieres, puedes cobrar todos los dias. Si cae antes, sigue preseleccionado cobrar solo esos dias.',
    'Cuando el primer periodo se cobra por dias, su interes se mide con el periodo de la frecuencia: 7 dias de un credito semanal valen exactamente su cuota semanal, y 14 dias de uno quincenal, su cuota quincenal. En los mensuales no cambia nada.',
    'Al liquidar un credito semanal o quincenal, o al descargar su cronograma, la casilla del interes en curso ahora cobra una semana o una quincena, no un mes completo.',
    'Si un credito se liquida dentro de sus dias de gracia, no se cobra interes por adelantado: el modal y el Estado de Liquidacion explican desde que fecha empieza a correr el interes.',
    'Se corrigio que cambiar el dia de pago antes del primer pago volviera a cobrar los dias de gracia que se habian perdonado al crear el prestamo.'
  ],
  '3.4.0': [
    'El Resumen se renovo por completo y ahora aprovecha todo el ancho de la pantalla. Arriba, una frase resume el dia: lo que vence hoy, lo que entra en la semana y lo que esta vencido.',
    'Cinco cifras clave: el capital en la calle con lo ya recuperado, lo cobrado en el mes con su curva dia a dia, la ganancia del mes y de los ultimos 12 meses, la mora, y la nueva posicion neta: lo que te deben menos lo que debes en Mis Deudas.',
    'Agenda de cobro: una linea de tiempo de los proximos 7, 14 o 30 dias con lo que entra cada dia, y una columna con lo vencido por deudor. En pantallas angostas se muestra como lista. Toca un nombre para abrir su perfil.',
    'Radar de la cartera: cada prestamo activo ordenado por lo que necesita atencion primero, con su capital en la calle, el proximo cobro y su estado, y filtros por mora, cobros de la semana, dolares y creditos abiertos.',
    'Flujo de caja de los ultimos 12 meses separado en intereses y capital, con los 3 meses siguientes proyectados; donde esta tu capital por deudor, modalidad o moneda; y los ultimos movimientos de caja agrupados por dia.',
    'Se corrigio la meta del mes: los cortes de los creditos de interes diario ya no se cuentan como cuotas que vencen, asi que el porcentaje coincide con lo que realmente entro en el mes.'
  ],
  '3.4.1': [
    'En el Resumen, la lista de cuotas pendientes de la Meta del mes y la tabla del Radar de la cartera ahora usan todo el alto de su tarjeta: ya no se cortan antes de tiempo dejando un espacio vacio debajo.'
  ],
  '3.5.0': [
    'Nueva pestana Cobros (reemplaza a Pagos): todo lo que hay que cobrar ordenado por urgencia en cinco tramos (vencido, hoy, proximos 7 dias, este mes y mas adelante), cada uno con su total. Lo que vence en mas de 30 dias queda plegado para no alargar la lista.',
    'En Cobros, lo vencido se agrupa por credito: si alguien debe varias cuotas se ve como una sola deuda, y el boton Cobrar reparte en cascada lo que te entregue. Cada cuota tiene su boton Pago y su factura en PDF a un clic.',
    'Los creditos con varias cuotas vencidas aparecen plegados en una sola linea, con cuantas cuotas son, cuanto suman y los dias de mora de la mas vieja. Un clic las despliega una por una.',
    'Cobros tiene ademas la vista Cobrado: toda la plata que entro en el mes, dia por dia, separada en intereses, capital y efecto de la tasa de cambio.',
    'Cartera y Deudores se unieron en una sola pestana Cartera: cada persona con sus prestamos activos, ordenadas por lo que necesita atencion primero, con filtros (en mora, cobran esta semana, en dolares, sin prestamos activos), orden y busqueda por nombre o telefono.',
    'El perfil del deudor ya no es una ventana que tapa la lista: se abre en un panel al lado, en Cobros y en Cartera. Sus prestamos van como pestanas, con las acciones a la vista, el cronograma, lo recaudado y el flujo de caja, y los prestamos cerrados en su historial. Despues de cobrar o liquidar, el panel sigue abierto y se actualiza solo.',
    'Tocar un nombre en el Resumen o en la busqueda abre Cartera con esa persona y ese prestamo; los avisos de mora y de cuotas por vencer del encabezado abren Cobros en su tramo.',
    'Cambiar el dia de pago tiene ahora su propia ventana, y solo se ofrece en los prestamos donde se puede usar (solo intereses o capital + intereses, con cobro mensual).',
    'Nuevo recibo de pago al registrar un cobro: una sola cifra grande con lo que recibiste, una frase que explica a que se fue el dinero, cuanto le falta al cliente para ponerse al dia y su proxima cuota, la barra de avance del credito y una tabla corta de sus cuotas. Cabe en una hoja y se ve bien en el celular.',
    'Nuevo Recibo de cobro general: un solo documento con toda la deuda vencida de un cliente, sus opciones de pago (ponerse al dia, al dia mas la proxima cuota o liquidar) y el estado de cada uno de sus creditos. Se genera desde la fila del credito con varias cuotas vencidas en Cobros y desde el panel del deudor. Si el cliente tiene varios creditos, el total va arriba y el detalle de cada uno debajo.',
    'Se corrigio que cambiar el dia de pago de un prestamo con cuotas vencidas cobrara dos veces los intereses de esos meses. Ahora las cuotas vencidas se quedan como estan, y la primera cuota nueva solo cobra los dias que van desde la ultima cuota ya facturada.',
    'Se corrigio que cambiar el dia de pago despues de un abono a capital recalculara las cuotas como si el abono no se hubiera hecho.'
  ],
  '3.6.0': [
    'Cartera recuerda donde la dejaste: al volver a la pestana siguen elegidos el filtro, el orden y la persona que tenias abierta, con el mismo prestamo, en vez de volver a "Activos" y al primero de la lista. Si cerraste el panel, sigue cerrado. Al abrir a alguien desde el Resumen o la busqueda, esa persona manda.',
    'Todos los documentos PDF dejan el mismo margen en cada hoja: cuando un cronograma, un reporte o un estado de cuenta ocupa mas de una hoja, la segunda ya no arranca pegada al borde del papel, y en tema oscuro el fondo sigue llegando hasta el borde.',
    'Cuando una tabla sigue en la hoja siguiente, su fila de titulos se repite arriba, para que las columnas no queden sin nombre.',
    'Los documentos se imprimen con su ortografia completa: Cédula, Teléfono, Interés, Valor de liquidación, días... y la modalidad con su nombre completo (Préstamo sin interés, Pago único, Solo intereses, Interés diario).',
    'Se corrigio que un nombre u observacion con simbolos como < o & desacomodara el recibo de pago.'
  ],
  // 3.7.0: la primera entrada con ortografía completa, como el resto de la interfaz desde esta versión.
  '3.7.0': [
    'Cartera recuerda dónde la dejaste aunque cierres la aplicación: al volver a abrirla siguen elegidos el filtro, el orden y la persona (con su préstamo) que tenías abierta.',
    'El buscador ya no distingue tildes ni mayúsculas: "jose", "José" y "JOSÉ" encuentran a la misma persona en Cartera, en Cobros y en la búsqueda general. Lo mismo al escribir el nombre de un cliente o de un acreedor.',
    'La búsqueda general reconoce los códigos de factura (FC-…), escritos con o sin tilde: encuentra la cuota aunque ya esté pagada y te lleva directo a su préstamo.',
    'Las facturas de los créditos abiertos ya no pierden en su código las letras con tilde del nombre, y las que ya entregaste se siguen encontrando con su código de siempre. Los códigos de las facturas de cuotas no cambian.',
    'Toda la aplicación se escribe con su ortografía completa: ventanas, avisos, mensajes de error y el historial. La modalidad se muestra con su nombre completo (Solo intereses, Préstamo sin interés, Pago único, Interés diario).',
    'Dos avisos que todavía mandaban a la antigua pestaña Pagos ahora indican Cobros.',
    'Las cifras en dólares que acompañan a los pesos ya no van en azul: se muestran en gris, con el código «US$» más tenue, para que no compitan con el resto de la pantalla. En Cobros, además, ya no salen del mismo tamaño que la cifra en pesos.',
    'Los documentos de un crédito en dólares se imprimen solo en dólares: cronogramas, facturas, recibos, propuestas de abono, liquidaciones y estados de cuenta ya no muestran equivalencias en pesos ni la TRM. En el reporte de préstamos activos, las filas de esos créditos también van solo en dólares, y los totales muestran los pesos y los dólares por separado («$ X + USD Y»), sin convertirlos ni sumarlos entre sí.',
    'Rendimiento, renovado: arriba la ganancia obtenida, la rentabilidad de la cartera, el capital colocado y el saldo en la calle; debajo, una tabla con todos tus préstamos que puedes filtrar (activos, finalizados, en dólares, con pérdida) y ordenar por cualquier columna, con la rentabilidad de cada uno en dos columnas lado a lado: la mensual (cuánto rinde por mes, para comparar un préstamo viejo con uno nuevo) y la acumulada (cuánto ha rendido desde el inicio). Al tocar un préstamo se abre en Cartera. Y el análisis del negocio (flujo de caja y dónde está tu capital) ahora vive aquí.',
    'El Resumen queda más liviano: el radar, la meta del mes y los últimos movimientos van lado a lado, y un enlace lleva al análisis del negocio en Rendimiento.',
    'Historial, renovado: todas tus acciones agrupadas por día, con un buscador que no distingue tildes y filtros por periodo (hoy, 7 días, 30 días, este mes o las fechas que elijas) y por tipo (cobros, préstamos, Mis Deudas, deshechos). Si una acción nombra a un deudor, la abres en Cartera de un toque. El botón Deshacer sigue igual.',
    'Al cambiar de pestaña, la nueva se abre siempre desde arriba.'
  ],
  '3.7.1': [
    'El Resumen, terminado como en el diseño aprobado: el día se lee en tres puntos (lo que vence hoy, lo que entra en los próximos 7 días y lo vencido), y al tocar uno se abre Cobros justo ahí.',
    'Tres cifras en una sola franja: lo que tienes en la calle (con cuánto de lo prestado ya volvió), lo cobrado en el mes y la ganancia del mes con la de los últimos 12.',
    'Nueva tarjeta «Por cobrar»: lo vencido y lo de hoy, una fila por persona con sus días de atraso (si son muchas, la lista se desplaza como la de la meta del mes), y lo que entra esta semana, día por día. Al tocar una fila se abre esa persona en Cartera.',
    'Por cobrar, la meta del mes y los últimos movimientos van lado a lado y a la misma altura. La agenda de cobro y el radar salen del Resumen: lo que mostraban vive ahora en Por cobrar, en Cobros y en Cartera.',
    'En Rendimiento, debajo de la barra de «Recuperado» ahora ves cuánto capital te ha devuelto cada préstamo (y en dólares, si el crédito es en dólares): con el saldo de al lado, suman lo prestado.'
  ],
  '4.0.0': [
    'Rediseño completo de la aplicación: todas las pestañas, los modales, la calculadora y la pantalla de arranque estrenan el diseño V4, en tema claro y oscuro.',
    'Los documentos PDF (recibos, facturas, cronograma, estados de cuenta, liquidaciones y reportes) se rediseñaron con la misma línea: la letra de la app, el logo nuevo y el tema que tengas activo.',
    'Los PDF pesan cerca de la mitad que antes, gracias a la nueva letra incorporada en el documento.',
    'Estados más claros en pantalla y en papel: lo pagado en verde, lo vencido en rojo, los abonos en azul y lo pendiente en neutro, con el mismo lenguaje en toda la app.',
    'Ninguna cifra, fila ni regla de negocio cambió: el rediseño es solo visual, y cada documento se comparó con el anterior caso por caso, en los dos temas.'
  ],
  '4.1.0': [
    'Lo que rinde un préstamo, antes de crearlo: el formulario muestra la ganancia en intereses y el total a recibir (en Solo intereses, lo que te deja en un año; en Pago único, la ganancia pactada).',
    'Unificar préstamos: desde el panel de un cliente, sus préstamos activos se unen en uno solo. Eliges la fecha, qué hacer con los intereses pendientes (repartirlos en las cuotas, cobrarlos en la primera, sumarlos al capital o perdonarlos), la tasa y el plazo. Antes de confirmar puedes enviarle una propuesta en PDF y, al unificar, la constancia con su préstamo nuevo. Se puede deshacer desde el Historial.',
    'Cierre forzoso sin perder abonos: si una cuota tenía un abono parcial en curso, se cierra por lo abonado y la pérdida se calcula descontando ese dinero (antes ese dinero se borraba).',
    'Recibo de cobro general más claro: un bloque «Tu deuda hoy» con lo vencido, lo que debe si liquida hoy y lo que pagaría si sigue con sus cuotas, crédito por crédito y en total.',
    'El interés en curso, antes del recibo: al generar el recibo de cobro general, la app pregunta si incluir el interés del periodo en curso de cada crédito (la misma casilla de Liquidar deuda) y muestra las cifras tal como saldrán en el papel.'
  ],
  '4.1.1': [
    'Nombres de archivo claros en todos los PDF: cada documento se guarda como «Documento - Cliente - detalle - fecha» (por ejemplo, «Factura de cobro - Ana Ruiz - cuota 3 - vence 2026-11-30»), que se entiende al enviárselo al cliente y se ordena solo por fecha en la carpeta.',
    'Sin choques entre documentos: el paz y salvo, la liquidación y el cronograma nombran el préstamo, y el recibo de corte deja de compartir nombre y código con el recibo de pago.',
    'Nombres siempre válidos: los caracteres que Windows o Mac no aceptan (como / : ? *) se reemplazan solos, aunque estén en el nombre del cliente.',
    'Historial: al unificar préstamos sumando los intereses al capital, el registro muestra el capital del préstamo nuevo.'
  ],
  '4.1.2': [
    'La tarjeta «En la calle», más clara: el anillo dice qué porcentaje de lo prestado ya volvió y debajo ves cuánto capital es, en pesos, sin repetir la misma cifra dos veces.',
    'Sincronizar no anuncia un éxito falso: si la sincronización falla, la app lo dice y ya no muestra el aviso verde de que todo se recalculó.',
    'Datos de pago: el aviso de «guardados» solo aparece cuando de verdad se guardaron; si algo falla, ves el error.',
    'Registrar corte: el formulario de los créditos abiertos muestra su título, como los demás.'
  ],
  '4.1.3': [
    'El nombre del cliente, en todas partes: al cambiarlo en un préstamo cambia en todos sus préstamos y en todas sus cuotas, también las vencidas y las pagadas. El formulario te avisa antes de guardar cuántos préstamos más cambian, y los clientes que ya habías renombrado se corrigen solos al abrir la app.',
    'Facturas ya entregadas, encontradas igual: si el cambio de nombre cambió las iniciales del código, el buscador sigue encontrando las facturas con el código anterior.',
    'Deshacer un cambio de nombre: se deshace de una vez en todos sus préstamos, y si alguno tuvo movimientos después, la app te dice cuál deshacer primero.',
    'Sin clientes duplicados por las tildes: un nombre pegado con las tildes escritas de otra forma ya no crea otra persona en Cartera ni otro acreedor en Mis Deudas.'
  ],
  // 4.1.4 sale en el MISMO Build que 4.1.2 y 4.1.3 (ninguna se publico): el modal de novedades solo
  // muestra la entrada de la version instalada, asi que esta lleva tambien sus items.
  '4.1.4': [
    'Cuotas en dólares pagadas en dos partes: si el cliente paga lo que la app dice que le falta, la cuota queda saldada. Antes podía quedar abierta por unos pesos.',
    'El formulario de pago, más claro en dólares: al completar una cuota que ya tenía un abono, el campo de dólares trae lo que falta, la caja registra los pesos que escribiste y no deja completar con dólares que no alcanzan. En un pago parcial ya puedes pagar justo lo que falta.',
    'Totales en dólares que cuadran con sus filas: el recibo de pago, la propuesta de abono y el recibo de cobro general suman las cuotas tal como las imprimen, y ya no dicen USD 1,600.01 bajo cuatro cuotas de USD 400.00.',
    'La factura dice lo mismo que el cobro: lo que falta en dólares de una cuota con abono es la misma cifra en la factura, en el recibo y en el formulario de pago.',
    'El panel del cliente, siempre entero: al bajar hasta el final en Cobros o en Cartera, el panel de la derecha ya no se esconde bajo el encabezado.',
    'El nombre del cliente, en todas partes: al cambiarlo en un préstamo cambia en todos sus préstamos y en todas sus cuotas, también las vencidas y las pagadas. El formulario te avisa antes de guardar cuántos préstamos más cambian, y los clientes que ya habías renombrado se corrigen solos al abrir la app.',
    'Facturas ya entregadas, encontradas igual: si el cambio de nombre cambió las iniciales del código, el buscador sigue encontrando las facturas con el código anterior.',
    'Deshacer un cambio de nombre: se deshace de una vez en todos sus préstamos, y si alguno tuvo movimientos después, la app te dice cuál deshacer primero.',
    'Sin clientes duplicados por las tildes: un nombre pegado con las tildes escritas de otra forma ya no crea otra persona en Cartera ni otro acreedor en Mis Deudas.',
    'La tarjeta «En la calle», más clara: el anillo dice qué porcentaje de lo prestado ya volvió y debajo ves cuánto capital es, en pesos, sin repetir la misma cifra dos veces.',
    'Sincronizar no anuncia un éxito falso: si la sincronización falla, la app lo dice y ya no muestra el aviso verde de que todo se recalculó.',
    'Datos de pago: el aviso de «guardados» solo aparece cuando de verdad se guardaron; si algo falla, ves el error.',
    'Registrar corte: el formulario de los créditos abiertos muestra su título, como los demás.'
  ],
  '4.1.5': [
    'Flujo de caja a todo el ancho: en ventanas amplias ocupa todo el panel del cliente y ya no queda apretado al lado de las tarjetas.',
    'Dólares y TRM de cada pago: en los préstamos en dólares, el flujo de caja muestra los dólares que entregó el cliente en cada pago y la TRM a la que entraron. Antes mostraba los pesos convertidos a la TRM pactada, que no eran los dólares recibidos.',
    'El efecto de la TRM, en el pago en que ocurrió: si una cuota en dólares se paga en varias partes, cada pago muestra su propia TRM y su efecto, en vez de cargarlo todo al último.',
    '«Total recibido» en dólares cuadra con el flujo de caja: suma los dólares registrados y avisa si algún pago no los tiene. Ya no se queda un centavo corto.'
  ],
  '4.1.6': [
    'Cuotas con un abono, claras en el cronograma: debajo de la cuota ves lo que entró y lo que falta. En dólares, cada pago con sus dólares, los pesos que realmente entraron y su TRM, y una línea con el efecto de la TRM. En Cobros también ves cuánto abonó en dólares y cuántos pesos entraron.',
    'Pagos en dólares en varias partes, bien repartidos: si una cuota tenía un abono registrado antes de la versión 4.1.5 y llega uno nuevo, cada pago conserva su propio efecto de la TRM y la ganancia ya no sube por la diferencia.',
    'Condonar un monto exacto: escribes cuánto vas a perdonar y la app lo aplica de la cuota vencida más vieja a la más nueva. La última puede quedar condonada en parte y sigue vencida por lo que falta. Antes de confirmar ves cómo quedan lo vencido y lo que debe hoy.',
    'Cuotas «Condonada»: las cuotas que el perdón dejó saldadas sin dinero se ven como «Condonada» en el cronograma, en Cobros y en los PDF, y las condonadas en parte dicen cuánto se perdonó.',
    'Constancia de condonación en PDF: al condonar puedes generar el soporte del acuerdo (la casilla viene marcada): cuánto se condonó y en qué cuotas, cómo quedan lo vencido y lo que debe hoy, y que el capital no cambia. Aclara que no es un pago.',
    'Recibos cuota por cuota: el recibo de cobro general y el recibo de pago listan cada cuota vencida con su fecha y su valor, sin agruparlas. Si no caben en una hoja, la tabla sigue en la siguiente.',
    'Créditos de interés diario: la condonación ahora se sostiene y el interés perdonado no vuelve a aparecer.'
  ],
  '4.1.7': [
    'Congelar un préstamo: desde el panel del cliente pausas los intereses desde la fecha que elijas, sin plazo, hasta que lo descongeles. Lo vencido se sigue debiendo y lo puedes cobrar, condonar o liquidar. Funciona en préstamos de solo intereses, de capital + intereses y en créditos abiertos de interés diario. Los días del periodo que ya corrieron se cobran en una cuota de cierre, o los puedes perdonar.',
    'Descongelar: el interés vuelve a correr desde ese día y la primera cuota cobra solo los días reales. Congelar y descongelar se pueden deshacer desde el Historial, y los préstamos congelados se ven marcados en Cartera, Cobros, el Resumen y los PDF.',
    'Recibo de pago renovado: «Cómo se aplicó tu pago» es ahora una tabla con los intereses y el capital de cada cuota, y «Así quedó tu crédito» muestra en tarjetas el capital, tu próxima cuota y lo que falta, con su valor de antes. Dice si el pago dejó al cliente al día o cuánto le falta para ponerse al día, y solo lista lo que está vencido.',
    'Propuesta de abono renovada: con el mismo estilo del recibo, el monto del abono sale una sola vez y se ve cuánto bajaría el capital (y, en los préstamos de solo intereses, el interés de cada mes). Nada aparece tachado.',
    'Registrar cobro: la ventana muestra cuánto baja el capital con el cobro, y ya no dice «saldado» cuando una cuota vencida queda a medias.',
    'Condonar con monto, más claro: solo llevan palomita las cuotas a las que llega el monto; las demás aparecen atenuadas. Si desmarcas una cuota más vieja, el monto pasa a la siguiente.',
    'Estado de liquidación: las cuotas condonadas dicen «Condonada» y cuánto se condonó, y un préstamo congelado lo indica con su vigencia correcta.',
    'Cronograma en PDF: un préstamo congelado lleva una sola nota clara, y el pie del documento ya no queda solo en una hoja aparte.'
  ],
  '4.2.0': [
    'Quincenas de calendario: los préstamos quincenales nuevos cobran en dos días fijos del mes (por ejemplo, el 5 y el 20; o el 15 y el 30, y en febrero el último día), 24 cuotas al año con la mitad de la tasa mensual. El primer pago lo eliges tú, y puedes cobrar los días reales hasta ese pago o perdonar los días de más. Los quincenales que ya existían siguen cobrando cada 14 días.',
    'Pagos en dólares con sus dólares reales: «Últimos movimientos» del Resumen, Cobros → «Cobrado» y la columna «Pagado» del Estado de liquidación muestran los dólares que entregó el cliente, no los pesos divididos entre la TRM pactada. El Historial de un pago en dólares dice los dólares y los pesos que entraron.',
    'Ganancia en pesos con la TRM a favor: si el cliente paga en dólares con la TRM más alta que la pactada, esa diferencia ahora suma a la ganancia en pesos (antes solo restaba cuando la TRM bajaba). La ganancia cuadra con los intereses más el efecto TRM del panel.',
    'Unificar préstamos, más claro: la comparativa dice «Intereses por cobrar» con su fecha límite y explica por qué cambian (los días de interés ya corridos que no se marcan, lo condonado y las condiciones del préstamo nuevo). Los préstamos de solo intereses se proyectan con su propio calendario.',
    'Plazo terminado: cuando ya vencieron todas las cuotas de un préstamo de capital + intereses, Liquidar deuda, el cronograma en PDF y el recibo de cobro general ya no ofrecen cobrar el interés del periodo en curso.',
    'Préstamos de solo intereses: siempre quedan 3 cuotas por venir, y las cuotas nuevas después de un abono a capital se calculan con el saldo correcto.'
  ],
  '4.2.1': [
    'Quincenas de calendario: los préstamos quincenales nuevos cobran en dos días fijos del mes (por ejemplo, el 5 y el 20; o el 15 y el 30, y en febrero el último día), 24 cuotas al año con la mitad de la tasa mensual. El primer pago lo eliges tú, y puedes cobrar los días reales hasta ese pago o perdonar los días de más. Los quincenales que ya existían siguen cobrando cada 14 días.',
    'Pagos en dólares con sus dólares reales: «Últimos movimientos» del Resumen, Cobros → «Cobrado» y la columna «Pagado» del Estado de liquidación muestran los dólares que entregó el cliente, no los pesos divididos entre la TRM pactada. El Historial de un pago en dólares dice los dólares y los pesos que entraron.',
    'Ganancia en pesos con la TRM a favor: si el cliente paga en dólares con la TRM más alta que la pactada, esa diferencia ahora suma a la ganancia en pesos (antes solo restaba cuando la TRM bajaba). La ganancia cuadra con los intereses más el efecto TRM del panel.',
    'Unificar préstamos, más claro: la comparativa dice «Intereses por cobrar» con su fecha límite y explica por qué cambian (los días de interés ya corridos que no se marcan, lo condonado y las condiciones del préstamo nuevo). Los préstamos de solo intereses se proyectan con su propio calendario.',
    'Plazo terminado: cuando ya vencieron todas las cuotas de un préstamo de capital + intereses, Liquidar deuda, el cronograma en PDF y el recibo de cobro general ya no ofrecen cobrar el interés del periodo en curso.',
    'Préstamos de solo intereses: siempre quedan 3 cuotas por venir, y las cuotas nuevas después de un abono a capital se calculan con el saldo correcto.',
    'Préstamo nuevo en interés diario: el resumen dice «Interés diario» (antes decía «Cuota mensual») y ya no muestra un cronograma tentativo, porque un crédito abierto no tiene cuotas.',
    'Préstamo nuevo en dólares: en Préstamo sin interés y Pago único, la línea en dólares del resumen dice «Monto a devolver en USD» y «Total a cobrar en USD» (antes decía «Cuota mensual en USD»).'
  ],
  '4.3.0': [
    'Condonar al liquidar: en Liquidar deuda, si el préstamo tiene cuotas vencidas, puedes perdonar parte o todo su interés en el mismo paso. Escribes cuánto (o eliges «Todo») y qué cuotas, y ves cuáles quedan condonadas, cuál en parte y cuáles se cobran; el total se actualiza en vivo. Queda un solo movimiento en el Historial, que se puede deshacer, y lo condonado no cuenta como cobrado.',
    'Estado de liquidación y Paz y salvo con lo condonado: el Estado de liquidación muestra la línea «Intereses condonados por acuerdo» y cuánto se perdona de cada cuota, y el Paz y salvo dice lo condonado aparte del total recibido.',
    'Liquidar un crédito de interés diario: ya se puede (antes daba error). Se cobran todo el interés acumulado y todo el capital en un solo corte, sin interés por adelantado, y sale el Paz y salvo. También puedes condonar parte del interés acumulado.',
    'Liquidar con abonos en una cuota: lo que el cliente ya había abonado a una cuota se conserva, y lo que paga ese día entra completo en Cobros del mes, el Flujo de caja y la Ganancia. El Historial de cada liquidación dice cuánto entró y cuánto fue capital e intereses.'
  ],
  '4.3.1': [
    'Recibo de pago nuevo también en «Pagó»: al registrar el pago de una cuota, completo o en parte, sale el mismo recibo del cobro: cómo se aplicó el pago, si pagaste antes, a tiempo o con días de retraso, cómo quedó el crédito y lo que sigue vencido. En un préstamo de un solo pago dice «Pago único», y el nombre del archivo dice qué cuotas tocó el pago.',
    'Paz y salvo y recibo de corte con el diseño nuevo: el Paz y salvo de Liquidar deuda y el recibo de un corte de interés diario tienen la misma línea que los demás recibos. El recibo de corte muestra los días por el interés de cada día, cómo quedan el capital y el interés por cobrar, y cuánto costaría cancelarlo hoy. Las cifras no cambian.',
    'Factura de un pago único: en un préstamo sin interés o de pago único, la factura de cobro dice «Pago único» en vez de «Cuota #1», también en el nombre del archivo. El código FC no cambia, así que las facturas ya entregadas se siguen encontrando.',
    'Reporte de préstamos activos con total en pesos: bajo «Capital total en la calle», que sigue con pesos y dólares por separado, aparece el total consolidado en pesos, con los dólares a la TRM pactada de cada préstamo y el detalle de cada préstamo en dólares.'
  ],
  '4.3.2': [
    'Recibo de pago más completo: debajo de la cifra dice qué fue el pago (por ejemplo, «Pago de tu cuota 4 de 14») y trae el avance del préstamo: cuántas cuotas lleva pagadas, cuánto capital ha devuelto, cuánto bajó el capital con este pago y los intereses pagados hasta hoy. Si no hay nada vencido, muestra también las próximas cuotas.',
    'Lo que falta por pagar, en tres caminos: la próxima cuota; «Si sigues con tus cuotas», con cuánto es capital y cuánto intereses; y «Para cancelar todo hoy», con lo que el cliente se ahorraría en intereses y hasta cuándo vale. La Propuesta de abono usa el mismo rótulo, «Si sigues con tus cuotas», porque es la misma cifra.',
    'El pie del recibo nunca queda solo: si el recibo no cabe en una hoja (por ejemplo, con muchas cuotas vencidas), lo vencido y el pie pasan juntos a la hoja siguiente.',
    'Valor anterior de la próxima cuota: el recibo ya no muestra un «antes» que era de otra cuota. Solo lo muestra cuando un abono cambió el valor de esa misma cuota.'
  ],
  '4.3.3': [
    'Recibo de pago más limpio: el avance del préstamo ya no muestra los intereses pagados hasta hoy. Conserva las cuotas pagadas, la barra de avance, el capital devuelto, cuánto bajó el capital con este pago y el capital pendiente.'
  ],
  '4.3.4': [
    'Cuotas condonadas aparte en el recibo de pago: las cuotas cuyos intereses se perdonaron por acuerdo ya no se cuentan como pagadas. El avance dice, por ejemplo, «Llevas 7 cuotas pagadas y 5 condonadas por acuerdo», muestra los intereses condonados y la barra las pinta en gris.',
    'Recibo de pago de un préstamo congelado con el diseño actual: bajo la cifra, una franja dice desde cuándo está congelado y, en un préstamo de solo intereses, cuánto vuelve a costar cada mes al descongelarlo. La barra de avance vuelve, con las cuotas en pausa rayadas, y la cuota de cierre dice sus días de interés.'
  ],
  '4.3.5': [
    'Interés de la próxima cuota en Liquidar deuda: la casilla dice de qué cuota es, de qué fecha a qué fecha y cuántos días van, y cobra el interés exacto de esa cuota (antes lo calculaba sobre todo el capital, también el de las cuotas vencidas, y cobraba de más). El día en que vence una cuota, su interés ya está en el total sin marcarla en mora, y «Registrar cobro» lo cubre antes de abonar a capital.',
    'Recibo de cobro general más claro: «Debes hoy» dice si lleva el interés de la próxima cuota y hasta qué día vale, y explica su cuenta con el mismo capital que el papel muestra abajo. Las notas van en lista, la línea para adelantar la próxima cuota solo sale si incluyes su interés, y un pago único, un préstamo sin interés o uno congelado se nombran como son.',
    'Recibo de pago: «Para cancelar todo hoy» explica de qué está hecho, también cuando ya se adelantó interés de la cuota siguiente, y dice cuánto pagarías menos que si sigues con tus cuotas. Bajo la cifra, las cuotas saldadas y la que quedó a medias se nombran por separado.',
    'Propuesta de abono de un préstamo congelado o de pago único: dice lo que de verdad quedaría (la cuota de cierre con sus días, o el pago único con su capital y su ganancia pactada) en vez de anunciar un solo pago menor que el capital.',
    'Interés diario: en el estado de cuenta, la factura, el estado de liquidación y el recibo de corte, la cuenta de días por interés diario da la cifra impresa, y suma lo que quedó de un corte anterior o resta lo condonado.',
    'Constancia de condonación: una cuota que quedó saldada porque ya traía un abono dice «Saldada», y si ese abono pasa a capital, la constancia muestra cuánto baja el capital.',
    'Cada valor con su periodo: en préstamos quincenales y semanales, lo atrasado se dice por quincena o por semana y el plazo en quincenas o semanas. Un pago único ya no muestra «0% mensual».',
    'Textos más limpios en los documentos: sin «(s)», una vigencia que termina hoy dice «válido solo por hoy», y la factura de una cuota vencida ya no habla de intereses de mora, que la app no cobra.'
  ],
  '4.3.6': [
    'Recibo de cobro general más directo: si no incluyes el interés de la próxima cuota, la nota de «Debes hoy» solo dice hasta qué día vale y qué cuota vence ese día, sin anunciar su interés. La ventana previa dice lo mismo.'
  ],
  '4.4.0': [
    'Volver a generar un PDF desde el Historial: cada pago, cobro, liquidación, corte, condonación y unificación que hagas desde esta versión lleva un botón para volver a generar su recibo, paz y salvo o constancia, aunque no lo hayas generado ese día. Conserva las cifras y la fecha originales y lleva la marca «Generado de nuevo el…»; si deshiciste la acción, sale con el sello «ANULADO».',
    'La app se pone al día sola al cambiar la fecha: si la dejas abierta de un día para otro, la pantalla se actualiza sin recargar, y el primer movimiento del día ya encuentra vencida la cuota que venció anoche. Antes, un abono con todo a capital podía recalcularle el interés a esa cuota.',
    'Deshacer, más preciso: ya no advierte de cambios que hizo la propia app. Y pagar por adelantado todas las cuotas a la vista de un préstamo de solo intereses no lo cierra mientras deba el capital.',
    'Documentos más fáciles de leer: en las tarjetas de los recibos, la propuesta de abono y las constancias, cada dato va en su propio renglón. En el Estado de liquidación, el Paz y salvo y la ventana de Liquidar deuda, cada valor se explica con una frase completa.',
    'Recibo de pago: el «Capital pendiente» sale siempre en el avance del préstamo.',
    'Liquidar con condonación: el Paz y salvo y el Historial nombran las cuotas cuyos intereses se cobraron y las que se condonaron, y el Estado de liquidación muestra bien el capital ya devuelto.',
    'Recibo de cobro general en dólares: los intereses condonados salen completos (antes se imprimía la centésima parte), y se corrigió un centavo de diferencia entre cifras del mismo papel.',
    'Historial: los montos salen con punto de miles también en un computador en inglés.',
    'Instalador de Windows más liviano (unos 11 MB menos de descarga). Al desinstalar, si eliges borrar tus datos, ahora se borra la carpeta correcta; la opción marcada es «No» y se muestra qué se va a borrar.'
  ]
};
