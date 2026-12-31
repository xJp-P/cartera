// public/js/datos/changelogs.js — las novedades de cada version publicada: los textos de la ventana «Novedades»
// (NovedadesModal, componentes/arranque.js) y del CHANGELOG.md, que se escribe desde aqui con
// `node tests/changelog-md.js`. Texto inerte, sin logica.
//
// De la mas nueva a la primera. Cada version: lista de [subtitulo, parrafo, parrafo...].
//
// COMO SE ESCRIBEN (lo vigila tests/arranque.js, seccion E):
//   - para quien USA la app: que puede hacer ahora y para que le sirve. Sencillo y sobrio, sin tecnicismos,
//     exclamaciones ni emojis, con todas sus tildes;
//   - parrafos de hasta 300 caracteres y subtitulos de hasta 32;
//   - nada inventado, ningun dato real de clientes (el repositorio es publico) ni operaciones internas;
//   - solo versiones PUBLICADAS: lo de una version que no llego a salir va en la siguiente que si.

export const CHANGELOGS = {
  '4.5.0': [
    ['Novedades de cada versión', 'La versión de la app se ve arriba a la derecha, junto al botón del tema. Al hacer clic se abre la ventana «Novedades», con los cambios de todas las versiones.', 'También aparece sola, una vez, después de cada actualización.'],
    ['Cierre de las ventanas', 'Ninguna ventana se cierra con un clic afuera ni con la tecla Esc: solo con su botón. Así un clic por error no cierra lo que estás haciendo.', 'La búsqueda de la lupa tiene ahora su propia × para cerrarla.'],
  ],
  '4.4.0': [
    ['PDF desde el Historial', 'Cada pago, cobro, liquidación, corte, condonación o unificación que hagas desde esta versión tiene un botón para volver a generar su documento, aunque no lo hayas generado ese día.', 'Conserva las cifras y la fecha originales. Si deshiciste la acción, sale con el sello «ANULADO».'],
    ['Cambio de día', 'Si dejas la app abierta de un día para otro, se actualiza sola y marca las cuotas que vencieron.', 'Se corrigió que un abono a capital hecho a la mañana siguiente cambiara el interés de la cuota vencida la noche anterior.'],
    ['Documentos más claros', 'En las tarjetas de los recibos, las propuestas y las constancias, cada dato va en su propio renglón.', 'El Estado de liquidación, el Paz y salvo y la ventana de Liquidar deuda explican cada valor con una frase.', 'El recibo de pago muestra siempre el capital pendiente.'],
    ['Liquidar con condonación', 'El Paz y salvo y el Historial nombran las cuotas cuyos intereses se cobraron y las que se condonaron.'],
    ['Correcciones', 'El recibo de cobro general en dólares muestra completos los intereses condonados.', 'Deshacer ya no avisa de cambios que hizo la propia app.', 'Pagar por adelantado las cuotas de un préstamo de solo intereses ya no lo cierra si todavía se debe el capital.'],
    ['Instalador de Windows', 'La descarga es más liviana. Al desinstalar puedes borrar también tus datos: la app muestra qué carpetas se borrarían y la opción marcada es «No».'],
  ],
  '4.3.6': [
    ['Recibo de cobro general', 'Si no incluyes el interés de la próxima cuota, la nota de «Debes hoy» solo dice hasta qué día vale y qué cuota vence ese día.'],
  ],
  '4.3.5': [
    ['Interés de la próxima cuota', 'En Liquidar deuda, la casilla dice de qué cuota es el interés, entre qué fechas corre y cuántos días van. Cobra el interés exacto de esa cuota; antes podía cobrar de más si había cuotas vencidas.', 'El día en que vence una cuota, su interés ya está en el total.'],
    ['Recibo de cobro general', '«Debes hoy» dice si lleva el interés de la próxima cuota, hasta qué día vale y cómo se forma la cifra.'],
    ['Recibo de pago', '«Para cancelar todo hoy» explica de qué está hecho y cuánto se ahorra el cliente frente a seguir con sus cuotas.'],
    ['Propuesta de abono', 'En un préstamo congelado o de pago único dice lo que de verdad quedaría por pagar.'],
    ['Interés diario', 'En todos sus documentos, los días por el interés de cada día dan la cifra impresa.'],
    ['Textos de los documentos', 'En préstamos quincenales y semanales, lo atrasado se dice por quincena o por semana. La factura de una cuota vencida ya no habla de intereses de mora, que la app no cobra.'],
  ],
  '4.3.4': [
    ['Cuotas condonadas', 'El recibo de pago cuenta aparte las cuotas pagadas y las condonadas, y dice cuántos intereses se perdonaron.'],
    ['Préstamos congelados', 'Su recibo de pago dice desde cuándo está congelado y, si es de solo intereses, cuánto vuelve a costar cada periodo al descongelarlo.'],
  ],
  '4.3.3': [
    ['Recibo de pago', 'El avance del préstamo queda más limpio: ya no muestra los intereses pagados hasta hoy.'],
  ],
  '4.3.2': [
    ['Recibo de pago', 'Debajo de la cifra dice qué fue el pago, por ejemplo «Pago de tu cuota 4 de 14», y muestra el avance del préstamo.', 'Lo que falta se ve en tres caminos: la próxima cuota, seguir con las cuotas o cancelar todo hoy.', 'Si no hay nada vencido, muestra también las próximas cuotas.'],
    ['Pie de página', 'Si el recibo pasa a otra hoja, el pie ya no queda solo.'],
  ],
  '4.3.1': [
    ['Recibo al registrar un pago', 'El botón «Pagó» genera el mismo recibo que «Cobrar»: cómo se aplicó el pago, si llegó a tiempo y cómo quedó el préstamo.'],
    ['Paz y salvo y recibo de corte', 'Estrenan el diseño de los demás recibos. Las cifras no cambian.'],
    ['Factura de un pago único', 'Dice «Pago único» en vez de «Cuota #1». El código de la factura es el mismo.'],
    ['Reporte de préstamos activos', 'Agrega el total en pesos de toda la cartera, con los dólares a la TRM pactada en cada préstamo.'],
  ],
  '4.3.0': [
    ['Condonar al liquidar', 'En Liquidar deuda puedes perdonar parte o todo el interés vencido en el mismo paso. Eliges cuánto y en qué cuotas, y el total cambia al instante.', 'Lo condonado no cuenta como cobrado, y sale explicado en el Estado de liquidación y en el Paz y salvo.'],
    ['Liquidar un crédito diario', 'Se cobran todo el interés acumulado y todo el capital en un solo corte.'],
    ['Cuotas con abonos', 'Al liquidar se conserva lo que el cliente ya había abonado a una cuota, y lo que paga ese día entra completo en los cobros del mes.'],
  ],
  '4.2.1': [
    ['Quincenas de calendario', 'Los préstamos quincenales nuevos cobran en dos días fijos del mes, como el 5 y el 20, con 24 cuotas al año.', 'Los que ya existían siguen cobrando cada 14 días.'],
    ['Pagos en dólares', 'El Resumen, Cobros y el Estado de liquidación muestran los dólares que entregó el cliente. El Historial dice los dólares y los pesos que entraron.'],
    ['Ganancia con la TRM a favor', 'Si el cliente paga con una TRM más alta que la pactada, esa diferencia ahora suma a la ganancia en pesos.'],
    ['Unificar préstamos', 'La comparación explica por qué cambian los intereses por cobrar y hasta qué fecha los cuenta.'],
    ['Préstamos con plazo terminado', 'La app ya no ofrece cobrar el interés del periodo en curso cuando todas las cuotas vencieron.'],
    ['Correcciones', 'Los préstamos de solo intereses tienen siempre 3 cuotas por venir, y las que siguen a un abono se calculan con el saldo correcto.', 'El resumen de un préstamo nuevo nombra bien el interés diario y el total de un pago único en dólares.'],
  ],
  '4.1.7': [
    ['Congelar un préstamo', 'Pausa los intereses desde la fecha que elijas, sin plazo, hasta que lo descongeles. Lo vencido se sigue debiendo y se puede cobrar, condonar o liquidar.', 'Los días que ya corrieron se cobran en una cuota de cierre, o los puedes perdonar.'],
    ['Descongelar', 'El interés vuelve a correr desde ese día, y la primera cuota cobra solo los días reales.'],
    ['Recibo de pago', 'Una tabla muestra los intereses y el capital de cada cuota, y unas tarjetas dicen cómo quedó el préstamo y si el cliente quedó al día.'],
    ['Propuesta de abono', 'Estrena el estilo del recibo y muestra cuánto bajaría el capital.'],
    ['Condonar un monto', 'Solo quedan marcadas las cuotas a las que llega el monto. Si desmarcas una, pasa a la siguiente.'],
    ['Documentos', 'El Estado de liquidación muestra lo condonado en cada cuota, y el pie del cronograma ya no queda solo en otra hoja.'],
  ],
  '4.1.6': [
    ['Condonar un monto exacto', 'Escribes cuánto vas a perdonar y la app lo aplica desde la cuota vencida más vieja. Antes de confirmar ves cómo queda la deuda.', 'Puedes generar una constancia en PDF con lo condonado.'],
    ['Cuotas condonadas', 'Se ven como «Condonada» en el cronograma, en Cobros y en los documentos.'],
    ['Cuotas con un abono', 'Debajo de la cuota ves lo que entró y lo que falta. En dólares, cada pago muestra sus dólares, sus pesos y su TRM.'],
    ['Recibos', 'Listan cada cuota vencida con su fecha y su valor, sin agruparlas.'],
    ['Correcciones', 'En los créditos de interés diario, el interés perdonado ya no vuelve a aparecer.', 'Si una cuota en dólares se paga en varias partes, cada pago conserva el efecto de su propia TRM.'],
  ],
  '4.1.5': [
    ['Flujo de caja', 'En ventanas amplias ocupa todo el ancho del panel del cliente.', 'En préstamos en dólares muestra los dólares que entregó el cliente en cada pago y la TRM a la que entraron.'],
    ['Total recibido en dólares', 'Suma los dólares registrados y avisa si algún pago no los tiene.'],
  ],
  '4.1.4': [
    ['Cambiar el nombre de un cliente', 'El cambio llega a todos sus préstamos y cuotas, y se puede deshacer de una vez. El formulario avisa antes cuántos préstamos cambian.', 'Las facturas ya entregadas se siguen encontrando con su código anterior.'],
    ['Clientes duplicados', 'Un mismo nombre con las tildes escritas de otra forma ya no crea otro cliente.'],
    ['Cuotas en dólares', 'Si el cliente paga lo que la app dice que le falta, la cuota queda saldada.', 'Los totales de los documentos suman las cuotas tal como se imprimen.'],
    ['En la calle', 'La tarjeta del Resumen dice qué parte de lo prestado ya volvió, en porcentaje y en pesos.'],
    ['Avisos que no engañan', 'Sincronizar y guardar los datos de pago solo anuncian que todo salió bien cuando de verdad fue así.'],
    ['Panel del cliente', 'Ya no se esconde bajo el encabezado al bajar hasta el final.'],
  ],
  '4.1.1': [
    ['Nombres de los PDF', 'Cada archivo se guarda con el documento, el cliente, un detalle y la fecha, para reconocerlo y ordenarlo con facilidad.', 'Los caracteres que Windows o Mac no aceptan se reemplazan solos.'],
    ['Historial', 'Al unificar préstamos sumando los intereses al capital, el registro muestra el capital del préstamo nuevo.'],
  ],
  '4.1.0': [
    ['Unificar préstamos', 'Une los préstamos activos de un cliente en uno solo. Eliges la fecha, la tasa, el plazo y qué hacer con los intereses pendientes.', 'Antes de confirmar puedes enviarle una propuesta en PDF y, al unificar, una constancia. Se puede deshacer.'],
    ['Lo que rinde un préstamo', 'Antes de crearlo ves la ganancia en intereses y el total que vas a recibir.'],
    ['Recibo de cobro general', 'El bloque «Tu deuda hoy» muestra lo vencido, lo que cuesta liquidar hoy y lo que pagaría si sigue con sus cuotas.', 'La app pregunta antes si incluir el interés del periodo en curso.'],
    ['Cierre forzoso', 'Si una cuota tenía un abono, ese dinero se conserva y se descuenta de la pérdida.'],
  ],
  '4.0.0': [
    ['Diseño nuevo', 'Toda la app estrena diseño, en tema claro y oscuro: las pestañas, las ventanas, la calculadora y la pantalla de inicio.', 'Lo pagado va en verde, lo vencido en rojo y los abonos en azul, igual en toda la app.'],
    ['Documentos', 'Los PDF tienen la misma línea, siguen el tema que uses y pesan cerca de la mitad.'],
    ['Las mismas cifras', 'El cambio es solo de aspecto: ningún valor ni regla cambió.'],
  ],
  '3.7.1': [
    ['Resumen', 'El día se lee en tres puntos: lo que vence hoy, lo de los próximos 7 días y lo vencido. Al tocar uno se abre Cobros en esa parte.', 'La tarjeta «Por cobrar» reúne lo vencido y lo de hoy, una fila por persona, y lo que entra esta semana.'],
    ['Rendimiento', 'Cada préstamo muestra cuánto capital te ha devuelto.'],
  ],
  '3.7.0': [
    ['Rendimiento', 'Una tabla reúne todos tus préstamos, con filtros, orden por columna y la rentabilidad mensual y acumulada de cada uno.', 'El análisis del negocio, con el flujo de caja y dónde está tu capital, ahora vive aquí.'],
    ['Historial', 'Las acciones se agrupan por día, con buscador y filtros por periodo y por tipo.'],
    ['Buscadores', 'Ya no distinguen tildes ni mayúsculas. La búsqueda general también encuentra una cuota por el código de su factura.'],
    ['Dólares', 'Los documentos de un préstamo en dólares se imprimen solo en dólares. En pantalla, los dólares que acompañan a los pesos van en gris.'],
    ['Cartera', 'Recuerda el filtro, el orden y la persona que tenías abierta, aunque cierres la app.'],
    ['Ortografía', 'Toda la app se escribe con sus tildes y nombra cada modalidad completa.'],
  ],
  '3.6.0': [
    ['Cartera', 'Al volver a la pestaña siguen elegidos el filtro, el orden y la persona que tenías abierta.'],
    ['Documentos de varias hojas', 'Todas las hojas dejan el mismo margen, y los títulos de una tabla se repiten cuando sigue en la siguiente.'],
    ['Ortografía en los PDF', 'Los documentos se imprimen con sus tildes y con el nombre completo de cada modalidad.'],
  ],
  '3.5.0': [
    ['Cobros', 'Reemplaza a Pagos. Todo lo que hay que cobrar, ordenado por urgencia y con el total de cada tramo.', 'Las cuotas vencidas de un mismo préstamo se ven como una sola deuda. La vista «Cobrado» muestra lo que entró en el mes, día por día.'],
    ['Cartera', 'Une las pestañas Cartera y Deudores: cada persona con sus préstamos, y primero quien necesita atención.', 'El perfil del cliente se abre en un panel al lado de la lista y sigue abierto después de cobrar.'],
    ['Recibo de cobro general', 'Un solo documento con toda la deuda vencida de un cliente, sus opciones de pago y el estado de cada préstamo.'],
    ['Recibo de pago', 'Una cifra grande con lo que recibiste, a qué se aplicó y cuánto falta para ponerse al día.'],
    ['Cambiar el día de pago', 'Tiene su propia ventana. Ya no cobra dos veces los intereses de las cuotas vencidas ni olvida los abonos a capital.'],
  ],
  '3.4.1': [
    ['Resumen', 'La meta del mes y el radar de la cartera usan todo el alto de su tarjeta y ya no cortan la lista.'],
  ],
  '3.4.0': [
    ['Resumen', 'Se renovó por completo y aprovecha todo el ancho de la pantalla. Una frase dice lo que vence hoy, lo que entra en la semana y lo vencido.', 'Cinco cifras clave, entre ellas la posición neta: lo que te deben menos lo que debes.'],
    ['Agenda y radar', 'La agenda muestra lo que entra cada día. El radar ordena los préstamos según cuál necesita atención primero.'],
    ['Flujo de caja', 'Los últimos 12 meses, separados en intereses y capital, con los 3 siguientes proyectados.'],
    ['Meta del mes', 'Los cortes de los créditos de interés diario ya no cuentan como cuotas por cobrar.'],
  ],
  '3.3.0': [
    ['Primer pago', 'La fecha del primer pago también se elige en préstamos semanales y quincenales.'],
    ['Días de gracia', 'Si el primer pago cae más lejos que un periodo normal, puedes perdonar los días de más o cobrarlos todos.', 'Si liquidas dentro de esos días, no se cobra interés por adelantado.'],
    ['Interés en curso', 'En préstamos semanales y quincenales, al liquidar se cobra una semana o una quincena, no un mes completo.'],
  ],
  '3.2.0': [
    ['Fecha del primer pago', 'Al crear un préstamo mensual eliges cuándo es el primer pago, y si la primera cuota cobra un mes completo o solo los días reales.', 'También sirve para dar meses de gracia.'],
    ['Liquidar en el primer periodo', 'Eliges cuántos días de interés cobrar y ves el total antes de confirmar.'],
    ['Cambio de día de pago', 'Se corrigieron el interés de la cuota que sigue al cambio, las fechas al editar el préstamo y el valor para liquidar.'],
  ],
  '3.1.0': [
    ['Cronograma en PDF', 'Antes de descargarlo decides si el valor de liquidación incluye el interés del mes en curso, y ves la cifra que se va a imprimir.'],
  ],
  '3.0.1': [
    ['Mac', 'Se corrigió que la app se cerrara al generar un PDF en macOS 27.'],
  ],
  '3.0.0': [
    ['Ganancia', 'Una sola cuenta en toda la app, que ahora incluye el interés de los pagos parciales y de los abonos.', 'En préstamos en dólares se ve en las dos monedas: lo recibido en dólares y lo que quedó en pesos después de la TRM.'],
    ['Pagos parciales', 'Recalcular el cronograma ya no borra lo que una cuota había recibido.'],
    ['Interés por adelantado', 'Se calcula sobre el capital que queda después del abono del mismo cobro.'],
  ],
  '2.9.9': [
    ['Paz y salvo', 'Al liquidar, muestra el total recibido y cuánto fue a capital, a intereses atrasados y al interés del mes. Antes solo mostraba el capital.'],
  ],
  '2.9.8': [
    ['Cuotas con un abono', 'En la app y en la propuesta, la cuota que ya tiene dinero dice en su propia fila cuánto lleva abonado y cuánto falta.'],
  ],
  '2.9.7': [
    ['Recibos y propuestas', 'La cifra principal es lo que el cliente tiene que pagar en su próxima fecha, no el valor de la cuota.', 'Si toda la deuda cabe en un solo pago, se muestra una sola tarjeta con cuánto y cuándo.'],
    ['Registrar cobro', 'Sobre el cronograma, una franja dice cuánto va a pagar el cliente y en qué fecha.'],
  ],
  '2.9.6': [
    ['Registrar cobro', 'Es la única ventana para recibir dinero y reemplaza a «Abono directo a capital».', 'Desde ahí decides si el abono baja la cuota, cambia el plazo o fija el valor de la cuota.', 'También puedes cobrar por adelantado el interés del mes, o destinar todo a capital.'],
    ['Propuesta para el cliente', 'Genera un PDF que muestra cómo quedaría el préstamo con un abono, sin registrar nada.'],
    ['Recibo de cobro', 'Agrega la lista de lo que queda por pagar y empieza con el total, la misma cifra de la propuesta.'],
    ['Intereses cobrados', 'La proyección de ganancias y lo recaudado a la fecha muestran la misma cifra.'],
  ],
  '2.9.4': [
    ['Cobros en dólares', 'Se corrigió la lectura de los centavos al registrar un cobro: 12.50 se tomaba como 1.250.', 'La ventana y el recibo muestran las mismas cifras, y los valores suman exactamente el total.'],
    ['Mis Deudas', 'Una línea en cada tarjeta muestra cuánto llevas abonado, sin abrirla.'],
  ],
  '2.9.3': [
    ['Mis Deudas', 'Cada deuda se ve como una cuenta corriente: el saldo como cifra principal y todos sus movimientos debajo, cada uno con el saldo que dejó.', 'El monto inicial es el primer movimiento, así que la cuenta cuadra a la vista.'],
    ['Registrar un cargo', 'Un botón nuevo permite anotar que la deuda creció, incluso si ya estaba pagada.'],
  ],
  '2.9.0': [
    ['Registrar cobro', 'Escribes cuánto recibiste y la app lo reparte en orden: intereses vencidos, capital vencido y, al final, abono a capital. Ves el reparto antes de confirmar.', 'Genera un solo recibo por todo el dinero, o un Paz y Salvo si el préstamo queda saldado.'],
    ['Condonar intereses', 'Perdona el interés de las cuotas vencidas y deja intacto el capital. No cuenta como un pago y se puede deshacer.'],
    ['Rendimiento', 'Un préstamo que devolvió todo su capital ya no aparece como pérdida: dice «Intereses condonados».'],
  ],
  '2.6.2': [
    ['Cronograma tentativo', 'La última cuota ya no aparece uno o dos pesos por debajo de las demás.'],
  ],
  '2.6.1': [
    ['Pagos en dólares', 'La deuda baja por los dólares que entrega el cliente, a la tasa pactada. Antes podía quedar saldo si la tasa había bajado.', 'Los dólares recibidos son obligatorios, y la ventana muestra cuánto se ganó o se perdió por el cambio.'],
  ],
  '2.6.0': [
    ['Estado de liquidación', 'Un documento para entregar antes de cerrar un préstamo: desglosa el capital, los intereses atrasados y los abonos hasta el total a pagar.', 'Incluye el historial de pagos y dice hasta qué fecha vale.'],
    ['Liquidar deuda', 'La casilla del interés adicional explica qué se cobra y por qué.'],
  ],
  '2.5.0': [
    ['Interés diario', 'Una modalidad sin cuotas ni plazo: el interés se genera cada día sobre el capital que se debe, y el cliente paga o abona cuando quiera.', 'Cada movimiento se registra como un corte. Puedes crear el crédito con una fecha pasada.'],
    ['Documentos nuevos', 'El Estado de cuenta explica cómo se generó el interés, y el Recibo de corte certifica lo recibido.'],
    ['Correcciones', 'La meta del mes ya no cuenta como pendiente un dinero que ya se había cobrado.', 'Sincronizar avisa si algún préstamo no se pudo recalcular.'],
  ],
  '2.4.0': [
    ['Mejoras internas', 'Se reorganizó la app por dentro y se agregaron pruebas automáticas. No cambia ninguna cifra ni pantalla.'],
  ],
  '2.3.0': [
    ['Pagos parciales', 'Cada abono a una cuota se refleja de inmediato en el saldo, el capital y los intereses. Primero cubre el interés y el resto baja el capital.', 'Ya no se pierden al abonar a capital, reestructurar o cambiar el día de cobro.'],
    ['Recibos', 'El de cobro ya no pide intereses que un abono había cubierto. El de pago dice a qué se aplicó el dinero y solo se genera si el pago quedó registrado.'],
    ['Documentos', 'El reporte de préstamos y el cronograma muestran el mismo saldo que la pantalla.'],
    ['Efecto TRM', 'En préstamos en dólares, el flujo de caja muestra cuánto se ganó o se perdió por el cambio en cada cobro.'],
  ],
  '2.2.0': [
    ['Flujo de caja', 'En el perfil de cada deudor ves lo que entró de verdad: cuánto, en qué fecha y si llegó a tiempo.', 'Cada movimiento dice cuánto fue interés, cuánto capital y el saldo que quedó.'],
    ['Cronograma', 'Todas las cuotas valen exactamente lo pactado; la última podía variar en un peso.'],
    ['Correcciones', 'El reporte de préstamos activos descuenta bien los pagos parciales, y ya no aparecen botones de Deshacer que no correspondían.'],
  ],
  '2.1.1': [
    ['Inicio de la app', 'Se corrigió que la versión 2.1.0 se quedara en una pantalla negra al abrir.'],
  ],
  '2.1.0': [
    ['Deshacer', 'Desde el Historial puedes revertir un pago, un abono, una liquidación o cualquier otro cambio, y todo vuelve a como estaba.', 'Se deshace primero lo más reciente de cada préstamo. La app avisa si es una acción vieja o si movió dinero.'],
    ['Cuotas pagadas', 'Cambiar el día de pago ya no puede borrar el pago de una cuota cuando quedaban otras más viejas en mora.'],
    ['Transacciones del mes', 'Incluyen los abonos parciales, en la fecha en que recibiste el dinero.'],
  ],
  '2.0.0': [
    ['Abonos con cuotas en mora', 'La ventana separa cuánto puedes abonar a capital y cuánto está retenido en las cuotas vencidas. Si el dinero alcanza para más, te lleva a liquidar la deuda.'],
    ['Abonos en dólares', 'Registras aparte los dólares del abono y los pesos que recibiste, y ves la ganancia o la pérdida por el cambio.'],
    ['Mensajes de error', 'Dicen cuál es el máximo, por qué y cómo cobrar el resto.'],
  ],
  '1.19.0': [
    ['Liquidar con cuotas en mora', 'Se corrigió el error que impedía liquidar un préstamo de capital + intereses con cuotas vencidas.', 'La ventana muestra el desglose completo, y el total es el mismo en la pantalla y en los documentos.'],
  ],
  '1.18.2': [
    ['Doble clic', 'Los botones que guardan algo se bloquean mientras terminan, para no registrar dos veces lo mismo.', 'Si algo falla, la ventana queda abierta con el error a la vista.'],
    ['Préstamos sin intereses', 'Ya no aparecen con saldo pendiente cuando están pagados. Los que tenían ese error se corrigen solos.'],
  ],
  '1.18.0': [
    ['Cronogramas', 'La app y los PDF usan las mismas columnas y los mismos nombres. Cada cuota separa el interés y el abono a capital.', 'El saldo es el que queda después de pagar la cuota, y los abonos aparecen en la fecha en que se hicieron.'],
    ['Correcciones', 'En dólares, el interés y el capital de cada cuota suman exactamente su valor.'],
  ],
  '1.17.1': [
    ['Recibo de abono', 'Al registrar un abono a capital puedes generar un PDF con el monto, el nuevo saldo y el cronograma actualizado.', 'Dice cuánto cuesta liquidar la deuda hoy. Si el abono salda el préstamo, sale como Paz y Salvo.'],
    ['Abonos duplicados', 'Se corrigió que un doble clic pudiera registrar el mismo abono dos veces.'],
  ],
  '1.16.1': [
    ['Cambiar la fecha de pago', 'Si el nuevo día adelantaría el cobro, la primera cuota pasa al mes siguiente y cobra todos los días que corresponden.', 'La ventana muestra la fecha exacta de esa primera cuota.'],
  ],
  '1.16.0': [
    ['Factura de cobro', 'Cada cuota pendiente puede generar un PDF para cobrarla, con un mensaje según si está en mora, vence hoy o está por vencer.', 'Lleva un código que también sirve para buscar la cuota en Pagos.'],
    ['Datos de pago', 'En Desarrollador escribes tus cuentas y aparecen en la factura, en «Cómo pagar».'],
    ['Reporte de préstamos', 'Los totales muestran también los dólares cuando hay préstamos en esa moneda.'],
  ],
  '1.15.3': [
    ['Actualizaciones en Windows', 'Se corrigió el error que impedía descargar una versión nueva. Si la descarga falla, la app lo intenta otra vez.'],
  ],
  '1.15.2': [
    ['Reporte de préstamos', 'Al pie explica qué significan los estados Al día, Pendiente y En mora, y los colores de las filas.'],
  ],
  '1.15.1': [
    ['Reporte de préstamos', 'Muestra la fecha de la próxima cuota por cobrar y detalla aparte las vencidas, también en dólares.'],
    ['Recibo de pago', 'Aclara cuando la cuota cobró solo los días de un cambio de fecha.'],
  ],
  '1.15.0': [
    ['Reporte de préstamos', 'Un PDF con todos los préstamos activos: la cuota que sigue, el saldo y el estado de cada uno. Primero van los que están en mora.'],
    ['Cambiar la fecha de pago', 'La primera cuota cobra solo los días reales de su periodo, no un mes completo más los días extra.'],
  ],
  '1.13.2': [
    ['Préstamos de una sola cuota', 'Al cobrar esa cuota, el préstamo pasa solo a Finalizado.'],
  ],
  '1.13.1': [
    ['Pago rápido', 'Los préstamos sin interés y los de pago único ya se cobran con el botón rápido de Pagos.'],
  ],
  '1.13.0': [
    ['Total recibido', 'Los préstamos cerrados empiezan por lo que realmente entró y lo separan en capital, intereses y efecto de la TRM.'],
    ['Recaudado a la fecha', 'Los préstamos activos muestran cuánto se ha cobrado hasta hoy y cómo se reparte.'],
  ],
  '1.12.9': [
    ['Recibo de pago', 'Agradece el pago puntual o anticipado, y dice los días de retraso si llegó tarde.'],
    ['Ganancias', 'El Inicio ya no cuenta como ganancia el capital de los préstamos sin interés.'],
  ],
  '1.12.8': [
    ['Rendimiento', 'La ganancia en dólares muestra los dólares recibidos. Las pérdidas van en rojo y dicen si fueron de capital o de intereses.', 'En préstamos sin interés, la diferencia por el cambio se llama «Efecto TRM».'],
    ['Proyección de ganancias', 'El perfil del deudor compara lo cobrado con la ganancia esperada.'],
  ],
  '1.12.7': [
    ['Recibo de pago', 'La fecha de recaudo es la que elegiste al registrar el pago, no la del día en que generas el recibo.'],
  ],
  '1.12.6': [
    ['Pagos en dólares', 'Si recibes todos los dólares de la cuota, queda pagada aunque la TRM haya bajado.', 'Las listas y el recibo muestran los dólares recibidos.'],
  ],
  '1.12.5': [
    ['Pago único', 'Al editar un préstamo, el formulario carga bien la ganancia pactada.'],
  ],
  '1.12.4': [
    ['Cuotas', 'Se corrigió un error que subía el valor de las cuotas cuando el préstamo entraba en mora.'],
  ],
  '1.12.3': [
    ['Préstamos en dólares', 'Se corrigió la tasa que se muestra antes de crear el préstamo.'],
    ['Documentos', 'Los PDF salen sin los márgenes blancos del sistema.'],
  ],
  '1.12.1': [
    ['Pantalla de carga', 'Muestra el nombre nuevo, «Cartera».'],
    ['Novedades', 'La ventana vuelve a aparecer después de cada actualización.'],
  ],
  '1.12.0': [
    ['Cartera', 'La app cambia de nombre, porque ya no solo lleva lo que te deben, sino también lo que tú debes.'],
    ['Mis Deudas', 'Una sección para tus propias deudas. Los abonos bajan el saldo, los cargos lo suben y cada deuda tiene su estado de cuenta.'],
    ['Menú', 'Agrupa Préstamos y Deudas, y recuerda cómo lo dejaste.'],
    ['Clientes y acreedores', 'Al crear un préstamo o una deuda, la app sugiere los que ya existen mientras escribes.'],
  ],
  '1.11.4': [
    ['Cobros del mes', 'Cada pago parcial y cada abono a capital suman el mismo día en que los recibes.'],
  ],
  '1.11.3': [
    ['Clientes existentes', 'Al crear un préstamo puedes elegir a un cliente que ya tienes, sin volver a escribir sus datos.'],
    ['Calculadora', 'Si escribes el total que pagaste en pesos, calcula la tasa de cambio.'],
    ['Documentos', 'El cronograma incluye la fecha en que termina el préstamo, y el recibo felicita al cliente cuando termina de pagar.'],
    ['Ganancias', 'La gráfica muestra los últimos 12 meses.'],
  ],
  '1.11.2': [
    ['Pantalla de carga', 'Durante una actualización, el porcentaje aparece junto a la barra.'],
  ],
  '1.11.1': [
    ['Gráficas del Inicio', 'Al pasar el cursor ves la fecha y el monto exacto de cada punto.'],
    ['Transacciones del mes', 'La lista muestra todas las del mes, en el orden en que las registraste.'],
  ],
  '1.11.0': [
    ['Recaudo del mes', 'Puedes ver el recaudo de los meses anteriores y de los siguientes.'],
    ['Tendencias', 'Las tarjetas de ganancias y cobros incluyen una pequeña gráfica.'],
    ['Cartera', 'Cada barra de avance muestra su porcentaje.'],
  ],
  '1.10.3': [
    ['Mejoras internas', 'Ajustes de mantenimiento y estabilidad.'],
  ],
  '1.10.2': [
    ['Pagos en mora', 'La tarjeta del Inicio muestra todos los pagos vencidos, no solo los primeros.'],
    ['Efecto de la TRM', 'El texto dice si fue ganancia o pérdida, según el resultado.'],
  ],
  '1.10.1': [
    ['Préstamos en dólares cerrados', 'En Cartera ves cuánto ganaste por intereses, cuánto por la TRM y el total.'],
  ],
  '1.10.0': [
    ['Pago único', 'Una modalidad para negocios cortos: una sola cuota en una fecha exacta. La ganancia se pacta como porcentaje o como monto fijo.', 'Un abono baja el capital, pero la ganancia pactada se mantiene.'],
  ],
  '1.9.5': [
    ['Si falla una actualización', 'Además de cerrar la app, puedes continuar con la versión que tienes.', 'Durante la descarga se ve el porcentaje.'],
  ],
  '1.9.4': [
    ['Si falla una actualización', 'La app lo avisa y pide cerrarla para intentarlo de nuevo, en vez de seguir con la versión anterior sin decir nada.'],
  ],
  '1.9.3': [
    ['Inicio sin conexión', 'Si no se puede buscar una actualización, eliges entre continuar o cerrar la app.', 'La pantalla de carga muestra cuánto falta para que termine la búsqueda.'],
  ],
  '1.9.2': [
    ['Recaudo del mes', 'La meta cuenta solo las cuotas que vencen en el mes. Lo recibido incluye también la mora recuperada.'],
    ['Actualizaciones al abrir', 'La app busca e instala las versiones nuevas antes de abrir tus datos.'],
    ['Sincronizar datos', 'Se corrigió que subiera el valor de las cuotas pendientes en préstamos de capital + intereses.'],
  ],
  '1.9.1': [
    ['Inicio', 'Estrena diseño, con cuatro tarjetas principales, accesos rápidos y las listas en una cuadrícula.'],
    ['Perfil del préstamo', 'Los botones se agrupan en cobrar, ajustar y cronograma.'],
    ['Novedades', 'El título queda fijo mientras se desplaza la lista.'],
  ],
  '1.9.0': [
    ['Abonos a capital', 'Eliges si el abono mantiene el plazo, lo cambia o fija el valor de la cuota.'],
    ['Reestructurar cuotas', 'Recalcula el cronograma sin necesidad de un abono.'],
    ['Préstamos con movimientos', 'Al editarlos, el monto, la tasa y las fechas quedan bloqueados para cuidar lo pactado.', 'Las cuotas pagadas y las vencidas ya no cambian al recalcular.'],
    ['Préstamos duplicados', 'El botón de crear se bloquea después del primer clic.'],
  ],
  '1.8.7': [
    ['Cronograma tentativo', 'Se puede ver desde el formulario de un préstamo nuevo.'],
    ['Decimales en dólares', 'Puedes escribir los centavos con punto o con coma.'],
    ['Perfil del deudor', 'Cada préstamo se organiza en secciones, con el saldo pendiente como dato principal.'],
  ],
  '1.8.6': [
    ['Cambio de fecha de pago', 'Los días de más se conservan aunque sincronices o edites el préstamo.'],
  ],
  '1.8.5': [
    ['Ganancia', 'El Inicio y Rendimiento muestran el mismo valor. En dólares se separa lo ganado por intereses y por la TRM.'],
    ['Crear un préstamo', 'La tasa acepta coma o punto, y ves la cuota mientras escribes.'],
    ['Sincronizar datos', 'Ya no borra los días de más de un cambio de fecha.'],
  ],
  '1.8.4': [
    ['Compras de dólares', 'Si compraste los dólares en varias partes, registras cada una y la app calcula la tasa promedio.', 'El detalle queda en el perfil del deudor.'],
  ],
  '1.8.3': [
    ['Cambiar la fecha de pago', 'Mueve el día de cobro de un préstamo. La app calcula los días de más y muestra el desglose antes de confirmar.'],
    ['Recibo de pago', 'El nombre del archivo incluye el monto del préstamo.'],
    ['Lectura', 'Los totales se distinguen mejor de los valores individuales.'],
  ],
  '1.8.1': [
    ['Liquidar deuda', 'La ventana separa el capital y los intereses en mora, y permite incluir un mes más de intereses.'],
    ['Abono a capital', 'La ventana explica cómo se aplica el abono según el préstamo.'],
    ['Cronograma', 'Muestra el capital y el interés de cada cuota.'],
  ],
  '1.8.0': [
    ['Cierre forzoso', 'Cierra un préstamo que ya no se va a recuperar. Antes de confirmar ves cuánto se pierde.'],
    ['Préstamos terminados', 'Se distingue entre finalizados, que terminaron bien, y cancelados, que cerraron con pérdidas. Cada uno muestra su resumen.'],
  ],
  '1.7.10': [
    ['Saldos', 'Deudores, Inicio y Rendimiento descuentan los abonos parciales.'],
  ],
  '1.7.9': [
    ['Pagos parciales', 'El saldo del perfil y el cronograma en PDF descuentan lo abonado, y las cuotas con abono se ven marcadas.'],
  ],
  '1.7.8': [
    ['Pagos parciales', 'Los totales y las barras de avance descuentan lo que ya se abonó.', 'El recibo distingue entre abono parcial, pago final y pago completo.'],
    ['Pago rápido', 'El botón abre directamente la ventana de pago.'],
  ],
  '1.7.7': [
    ['Pagos parciales', 'Una cuota se puede pagar en varias partes. Antes de confirmar ves cuánto quedaría pendiente.'],
  ],
  '1.7.6': [
    ['Mejoras internas', 'Se ordenó la app por dentro. No cambia nada a la vista.'],
  ],
  '1.7.5': [
    ['Montos', 'Los puntos de miles aparecen mientras escribes.'],
  ],
  '1.7.4': [
    ['Lectura', 'Las letras son más grandes en toda la app.'],
  ],
  '1.7.3': [
    ['Recaudo del mes', 'Al tocarlo ves todas las cuotas del mes con su estado, y puedes abrir el perfil de cada deudor.'],
  ],
  '1.7.2': [
    ['Recibo y cronograma', 'El recibo dice cuántas cuotas quedan, y el archivo del cronograma lleva el monto y el nombre del cliente.'],
    ['Inicio', 'Las secciones quedan mejor separadas.'],
  ],
  '1.7.1': [
    ['Novedades', 'La ventana incluye los cambios del recibo, del cronograma y del Inicio.'],
  ],
  '1.7.0': [
    ['Diseño de escritorio', 'La app usa toda la ventana, con un menú lateral que se puede ocultar.'],
    ['Fechas', 'Usan la hora de tu computador.'],
    ['Liquidar deuda', 'Se hace desde el perfil del deudor, y su valor aparece al abonar a capital.'],
  ],
  '1.6.2': [
    ['Documentos', 'Los PDF se guardan directamente y respetan el tema claro u oscuro.'],
  ],
  '1.6.1': [
    ['Liquidar deuda', 'Un botón paga de una vez el capital y los intereses en mora, y cierra el préstamo.'],
    ['Abono a capital', 'Ya se puede abonar todo el capital, y la ventana muestra cuánto cuesta liquidar.'],
  ],
  '1.6.0': [
    ['Iconos', 'La app usa iconos propios, iguales en todos los equipos.'],
  ],
  '1.5.9': [
    ['Cronograma', 'Se ve en el perfil de cada deudor, sin descargar el PDF, también en dólares.', 'En préstamos de solo intereses muestra las cuotas pagadas y las que están en mora.'],
    ['Documentos', 'Todos los PDF muestran la tasa del préstamo, y el cronograma suma los intereses o el capital pagado.'],
  ],
  '1.5.8': [
    ['Novedades', 'Reúne en una sola ventana los cambios de los documentos, los saldos y las actualizaciones en Mac.'],
  ],
  '1.5.7': [
    ['Actualizaciones en Mac', 'Prueba interna. No cambia nada en la app.'],
  ],
  '1.5.6': [
    ['Actualizaciones en Mac', 'La app descarga, instala y vuelve a abrir sola la versión nueva.'],
  ],
  '1.5.5': [
    ['Actualizaciones en Mac', 'Prueba interna. No cambia nada en la app.'],
  ],
  '1.5.4': [
    ['Actualizaciones en Mac', 'La app lleva a la página de descarga para instalar la versión nueva a mano. En Windows sigue siendo automático.'],
  ],
  '1.5.3': [
    ['Actualizaciones en Mac', 'Se ajustó la instalación automática.'],
  ],
  '1.5.2': [
    ['Recibo de pago', 'Al registrar un pago puedes generar su recibo en PDF.'],
    ['Cronograma en PDF', 'Se descarga desde el perfil de cada deudor, con los abonos a capital y el valor de liquidación.'],
    ['Saldos', 'Se corrigió el saldo en los perfiles, en Cartera y en los abonos.'],
  ],
  '1.5.1': [
    ['Orden', 'Los préstamos y los deudores van del más reciente al más antiguo. Los deudores se separan en activos e inactivos.'],
    ['Dólares', 'La lista de deudores muestra el saldo en dólares.'],
  ],
  '1.5.0': [
    ['Préstamos sin interés', 'Solo piden la fecha del préstamo y la de devolución.'],
  ],
  '1.4.3': [
    ['Inicio', 'Se quitó la lista de los próximos 7 días, que repetía la de cuotas por vencer.'],
  ],
  '1.4.2': [
    ['Novedades', 'La ventana aparece bien después de actualizar.'],
  ],
  '1.4.1': [
    ['Dólares', 'Se corrigieron los decimales en el resumen de un préstamo nuevo.'],
  ],
  '1.4.0': [
    ['Frecuencia de cobro', 'Los préstamos pueden cobrarse cada semana, cada quincena o cada mes, también en la Calculadora.', 'El día de pago sale de la fecha de inicio.'],
    ['Próximas a vencer', 'Pagos muestra aparte las cuotas que vencen en 1 a 3 días.'],
  ],
  '1.3.0': [
    ['Ventanas', 'Las de novedades y las de errores se ven mejor y tienen textos más claros.'],
  ],
  '1.2.9': [
    ['Avisos y errores', 'La app explica mejor los errores y avisa si no encuentra la base de datos.'],
    ['Historial', 'Se corrigió la sección de acciones.'],
  ],
  '1.2.8': [
    ['Novedades', 'Después de actualizar, una ventana resume los cambios.'],
    ['Sincronizar datos', 'Vuelve a leer toda la base de datos, y el botón pasa a Desarrollador.'],
  ],
  '1.2.7': [
    ['Recibo de pago', 'En préstamos en dólares muestra solo dólares.'],
  ],
  '1.2.6': [
    ['Modalidades', 'La explicación de cada modalidad se lee mejor y se abre hacia abajo.'],
  ],
  '1.2.5': [
    ['Modalidades', 'La explicación de cada modalidad dice también cómo funcionan los abonos.'],
  ],
  '1.2.4': [
    ['Sincronizar datos', 'Se hace solo al abrir la app.'],
    ['Modalidades', 'Al crear un préstamo, una nota explica cada modalidad.'],
  ],
  '1.2.3': [
    ['Actualizaciones', 'Prueba interna. No cambia nada en la app.'],
  ],
  '1.2.2': [
    ['Actualizaciones', 'Un aviso dentro de la app dice cuándo hay una versión nueva.', 'Al actualizar ya no pregunta si quieres borrar tus datos.'],
  ],
  '1.2.1': [
    ['Actualizaciones', 'Prueba interna. No cambia nada en la app.'],
  ],
  '1.2.0': [
    ['Primera versión publicada', 'Lleva tus préstamos en pesos y en dólares: resumen, cartera, deudores, pagos, rendimiento y calculadora, en tema claro u oscuro.'],
    ['Actualizaciones', 'La app busca las versiones nuevas y las instala con un clic.'],
    ['Historial', 'Queda registro de los préstamos, pagos, abonos, ediciones y eliminaciones.'],
  ],
};
