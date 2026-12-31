# Cartera

App de escritorio para gestionar tu cartera de credito personal en ambos sentidos: lo que te deben (prestamos que otorgas) y lo que tu debes (tus propias deudas). Registra prestamos, cobra cuotas, genera recibos, lleva el seguimiento de tus deudores y controla tus obligaciones, todo en un solo lugar.

## Funcionalidades

- **Prestamos en COP y USD** con conversion automatica via TRM (incluye compras fraccionadas a distintas tasas); al crear puedes asignar el prestamo a un **cliente existente** (buscador por nombre) o registrar uno nuevo
- **5 modalidades:** Intereses (plazo indefinido), Capital + Intereses (amortizacion francesa), Prestamo (0% interes), Pago Unico (una cuota en fecha exacta + ganancia pactada por % o monto fijo), **Interes Diario** (credito abierto: el interes se genera cada dia sobre el capital vivo, sin cuotas ni plazo; el cliente paga intereses o abona a capital cuando quiera y cada movimiento se registra como un *corte*, con su recibo en PDF (los dias por el interes de cada dia, como quedan el capital y el interes por cobrar, y cuanto costaria cancelarlo hoy). Admite fecha de inicio en el pasado: al crearlo ya trae los dias transcurridos. Se liquida con un solo corte que cobra el interes acumulado y todo el capital)
- **Frecuencia de cobro:** semanal, quincenal o mensual. Los quincenales cobran en **quincenas de calendario**: dos dias fijos del mes (por ejemplo, el 5 y el 20; o el 15 y el 30, y en febrero el ultimo dia), 24 cuotas al ano con la mitad de la tasa mensual, asi que un ano cobra lo mismo que uno mensual. Los quincenales creados antes de la version 4.2.0 siguen cobrando cada 14 dias
- **Fecha del primer pago y dias de gracia:** al crear un prestamo de Intereses o Capital + Intereses, con cobro **mensual, quincenal o semanal**, eliges cuando se paga la primera cuota. Si cae **mas lejos** que un periodo normal, la opcion preseleccionada es **perdonar los dias de mas** (dias de gracia): la primera cuota cobra una semana, una quincena o un mes normal, y una barra muestra desde que dia corre el interes; si prefieres, cobras **todos los dias**. Si cae **antes**, eliges entre cobrar solo esos dias (por defecto) o el periodo completo. Siempre ves las dos cifras en vivo y no hay limite de fecha. El interes de los dias se mide con el periodo de la frecuencia: 7 dias de un credito semanal valen exactamente su cuota semanal. Al liquidar durante un primer periodo cobrado por dias eliges **cuantos dias** de interes cobrar; dentro de los dias de gracia no se cobra interes por adelantado
- **Lo que rinde un prestamo, antes de crearlo:** el formulario de prestamo nuevo muestra la **ganancia en intereses** y el **total a recibir** (capital + intereses); en Solo intereses, lo que te deja en un año; en Pago unico, la ganancia pactada; y en Interes diario, el interes de un dia y el de un mes, sin cronograma porque un credito abierto no tiene cuotas
- **Registrar cobro (imputacion en cascada):** escribes cuanto dinero recibiste y la app lo reparte sola en el orden correcto — primero los intereses de las cuotas vencidas, luego el capital de esas cuotas y al final lo que sobre como abono extraordinario a capital. Antes habia que decidir a mano por cual puerta entraba el dinero, y registrarlo como abono mandaba el 100% a capital dejando sin cobrar los intereses ya vencidos. El modal muestra el desglose completo antes de confirmar y una **previsualizacion del cronograma** tal como quedara despues del cobro. Cada cobro queda como movimientos independientes, reversibles por separado desde el Historial
- **Abonos a capital** dentro de **Registrar cobro**: lo que sobra despues de las cuotas vencidas va como abono extraordinario a capital, y eliges que pasa con el cronograma (mantener plazo, modificar plazo o fijar cuota), con la previsualizacion de como queda. En prestamos en USD pide **doble entrada**: los dolares, que definen el capital a descontar a la TRM pactada, y los COP realmente recibidos, con el efecto cambiario calculado en vivo
- **Pagos en dolares valuados a la tasa pactada:** cuando registras un pago de un prestamo en USD, el campo de dolares es obligatorio y es el que manda: si el cliente entrega USD 120 de una cuota de USD 250, la deuda baja USD 120 aunque ese dia la tasa rinda menos pesos. Los pesos que entraron se guardan aparte como caja real, y el modal te muestra en vivo la tasa implicita del pago y cuanto ganaste o perdiste por el cambio antes de confirmar
- **Pagos parciales que cuentan desde el primer peso:** si un cliente abona una parte de la cuota, el dinero se refleja de inmediato en el capital recuperado, los intereses cobrados y el saldo — en la app **y en todos los PDF**, que muestran siempre la misma cifra que la pantalla. Cada pago se reparte primero al interes del periodo y el sobrante baja el capital (orden de imputacion del Codigo Civil), y ese reparto se ve movimiento por movimiento en el flujo de caja del deudor, con una columna **Efecto TRM** en los prestamos en dolares para saber cuanto se gano o se perdio por el cambio en cada cobro, y los **dolares entregados** y la **TRM del ingreso** de cada pago. En el cronograma, debajo de una cuota con abono se ve lo que entro (en dolares, los pesos reales y su TRM, con el efecto de la TRM) y lo que falta. En ventanas amplias el flujo de caja ocupa todo el ancho del panel
- **Reestructuracion** de cronograma sin necesidad de abono (Capital + Intereses)
- **Recibo de pago en PDF al registrar un pago** (boton Pago), completo o en parte: es el mismo recibo del cobro en cascada (abajo), con la cuota saldada o a medias, si se pago antes, a tiempo o con dias de retraso, el avance del prestamo, lo que le falta por pagar y lo que sigue vencido. En un prestamo de un solo pago dice "Pago unico" y el nombre del archivo dice que cuotas toco el pago
- **Recibo de Cobro (Factura) en PDF** desde la vista Cobros: por cada cuota pendiente generas un recibo formal con un mensaje que cambia segun el estado de la cuota (aviso de mora con los dias de atraso, recordatorio si vence hoy, o aviso de proximo vencimiento con los dias que faltan). Muestra el total a pagar, el desglose de la cuota y el saldo, prioriza el dolar en prestamos en USD, lleva un codigo de factura (FC) y un bloque "Como pagar" configurable en Desarrollador. En un prestamo de un solo pago (sin interes o de pago unico) dice "Pago unico" en vez de "Cuota #1". Se descarga como "Factura de cobro - [Cliente] - cuota [N] - vence [fecha].pdf" (sin la cuota en un pago unico)
- **Paz y Salvo en PDF al liquidar una deuda**, con el mismo diseño de los recibos: sale solo al confirmar y muestra el total recibido y como se aplico (capital, intereses atrasados y el interes de la proxima cuota si se cobro por adelantado), con las mismas lineas del Estado de Liquidacion que se le mando antes al cliente. Si condonaste intereses al liquidar, los nombra aparte del total recibido
- **Condonar intereses:** para el acuerdo de "devuelveme el capital y te perdono los intereses". Desde el panel del deudor escribes **cuanto** vas a perdonar (o todo): se aplica de la cuota vencida mas vieja a la mas nueva, entre las que marques, y la ultima puede quedar condonada en parte. El interes deja de cobrarse mientras el capital queda intacto, y las cuotas que el perdon dejo saldadas se ven como **«Condonada»** en el cronograma y en los PDF. Al confirmar puedes generar la **constancia de condonacion en PDF**, el soporte del acuerdo para el cliente (cuanto se condono y en que cuotas, como quedan lo vencido y lo que debe hoy, y que no es un pago). **No registra ningun pago**, asi que no aparece en los cobros del mes ni infla las ganancias; despues cobras el capital normalmente y el credito se cierra como Finalizado. En los creditos de interes diario condona el interes acumulado a la fecha. Tambien puedes condonar **al liquidar**: en Liquidar deuda, una casilla perdona parte o todo el interes vencido en el mismo paso (con el monto y las cuotas, igual que aqui), el total se recalcula en vivo y queda un solo movimiento en el historial. Con un monto escrito, solo llevan palomita las cuotas a las que el monto llega; si desmarcas una mas vieja, el monto pasa a la siguiente. Queda en el historial y se puede deshacer
- **Congelar un prestamo:** desde el panel del deudor pausas los intereses desde la fecha que elijas, sin plazo, hasta que lo descongeles. Lo vencido se sigue debiendo y se puede cobrar, condonar o liquidar; los dias del periodo que ya corrieron se cobran en una cuota de cierre (o los perdonas). Funciona en prestamos de solo intereses, de capital + intereses y en creditos abiertos de interes diario (donde el devengo se detiene y lo ya devengado se conserva). Al descongelar, el interes vuelve a correr ese dia y la primera cuota cobra los dias reales. El prestamo congelado se ve marcado en Cartera, Cobros, el Resumen y los PDF, y congelar y descongelar se deshacen desde el Historial
- **Unificar prestamos:** desde el panel del deudor, los prestamos activos de un cliente (en la misma moneda) se unen en uno nuevo. Cada uno se liquida a la fecha que elijas (hoy o una anterior) y pasa al nuevo su capital y sus intereses vencidos; decides que hacer con esos intereses (repartirlos en las cuotas, cobrarlos en la primera, sumarlos al capital o perdonarlos), si se cobran los dias ya corridos del periodo en curso, la tasa y el plazo. Una comparativa muestra los **intereses por cobrar** hasta una fecha, unificado y si siguen como van, y explica por que cambian (los dias de interes ya corridos que no se cobran, lo condonado y las condiciones del prestamo nuevo). Antes de confirmar puedes enviarle al cliente una **propuesta en PDF**, y al unificar sale la **constancia** con su prestamo nuevo. No registra dinero, y se puede **deshacer** desde el Historial
- **Corregir el nombre de un cliente:** el cliente es una sola persona, asi que al cambiar su nombre en un prestamo cambia en **todos sus prestamos y en todas sus cuotas** (tambien las vencidas y las pagadas); el formulario avisa antes de guardar cuantos prestamos mas cambian, o si el nombre nuevo ya es el de otro cliente y sus prestamos quedaran juntos. Las facturas que ya le entregaste se siguen encontrando con su codigo anterior. Se deshace de una vez desde el Historial (si alguno de sus prestamos tuvo movimientos despues, primero se deshacen esos)
- **Recibo de pago del cobro en cascada en PDF**, con un check para generarlo o no: un unico recibo por todo el dinero que recibiste, aunque por dentro se haya registrado como varios movimientos. Arriba, una sola cifra con lo que entro, de quien y cuando, y que fue el pago ("Pago de tu cuota 4 de 14"); despues, **como se aplico** en una tabla (cada cuota saldada o a medias, el interes adelantado y el abono a capital, con sus intereses y su capital); luego el **avance del prestamo** (cuotas pagadas, con las condonadas por acuerdo aparte; capital devuelto, cuanto bajo el capital con este pago y el capital pendiente) y **lo que te falta por pagar** en tres caminos: la proxima cuota, "Si sigues con tus cuotas" (capital mas intereses) y "Para cancelar todo hoy" (con lo que se ahorraria en intereses y hasta cuando vale); si el pago lo dejo al dia o cuanto le falta para ponerse al dia, las proximas cuotas si no hay nada vencido, y lo que sigue vencido cuota por cuota. Tiene el mismo estilo de la **propuesta de abono**, el papel que se le manda antes de cobrar (desde la ventana de Registrar cobro), que muestra el monto una vez, cuanto bajaria el capital y, con el mismo rotulo del recibo, cuanto quedaria "si sigues con tus cuotas". En prestamos en dolares va expresado solo en dolares. Si el prestamo esta congelado, una franja lo dice bajo la cifra, la barra muestra las cuotas en pausa y la cuota de cierre dice sus dias de interes. Si el cobro alcanza a cancelar el credito, sale como Paz y Salvo. Cabe en una hoja carta; si no cabe (por ejemplo, con muchas cuotas vencidas), lo vencido y el pie pasan juntos a la hoja siguiente. Lleva codigo (RC) y se descarga como "Recibo de pago - [Cliente] - [cuotas que toco] - $[monto] - [fecha].pdf". Si algun movimiento fallara, no se emite: un comprobante por menos dinero del que entrego el cliente seria peor que ninguno
- **Recibo de cobro general en PDF**: un aviso de cobro con **toda la deuda de un cliente** en un solo papel. Arriba, lo que debe para ponerse al dia (cuantas cuotas y desde cuando); luego **"Tu deuda hoy"**, con tres cifras que no dejan duda de cuanto debe: lo **vencido**, lo que **debe hoy** si liquida todo (el mismo valor de Liquidar deuda) y lo que pagaria **si sigue con sus cuotas**, con renglones cortos que explican de que esta hecho cada valor, hasta cuando vale, cuanto se ahorra liquidando y, si incluyes el interes de la proxima cuota, cuanto cuesta quedar al dia y adelantarla. Despues, lo vencido cuota por cuota con los dias de mora, el estado de cada credito y el bloque "Como pagar". Si el cliente tiene varios creditos, "Tu deuda hoy" es una tabla credito por credito con su total (pesos y dolares por separado). Antes de generarlo, una ventana muestra esas cifras y pregunta, credito por credito, si se incluye el **interes de la proxima cuota** (la misma casilla de Liquidar deuda); si ningun credito lo admite, el recibo sale directo. Aclara que no certifica ningun pago. Se genera desde la fila del credito con varias cuotas vencidas en Cobros y desde la cabecera del panel del deudor; se descarga como "Recibo de cobro general - [Cliente] - [fecha].pdf"
- **Estado de Liquidacion en PDF** desde el modal de Liquidar deuda, antes de confirmar el cierre: desglosa capital pendiente, intereses atrasados —incluidos los que quedaron dentro de la cuota siguiente si alguna vez cambiaste el dia de cobro— (o el interes acumulado en los creditos abiertos), los abonos parciales ya recibidos, el interes de la cuota que vence ese dia y el **interes de la proxima cuota** si lo cobras por adelantado —el exacto de esa cuota; si el periodo en curso es irregular, los **dias** de interes que elijas; y nada mientras el credito este en sus dias de gracia—, hasta el total exacto a pagar ese dia. Si condonas intereses al liquidar, muestra la linea de lo condonado por acuerdo y cuanto se perdona de cada cuota. Incluye el historial del credito a la fecha —cuotas pagadas con su fecha real de recaudo y abonos a capital— para que el deudor vea el respaldo de cada peso, y lleva fecha de validez visible porque un valor de liquidacion caduca. Si marcas o desmarcas el interes de la proxima cuota, el documento se recalcula solo. Se descarga como "Estado de liquidación - [Cliente] - préstamo $[monto] - [fecha].pdf"
- **Cronograma PDF** con valor de liquidacion desde el panel de cada deudor, con el desglose de cuanto de cada cuota es interes y cuanto abono a capital. Antes de descargarlo decides si ese valor de liquidacion incluye el **interes de la proxima cuota** (la misma casilla de Liquidar deuda), ves en pantalla la cifra que se imprimira y, si lo incluye, el PDF indica hasta que fecha es valida. En los creditos sin interes, y cuando ya vencieron todas las cuotas de un credito de capital + intereses, el PDF sale directo
- **Cronogramas unificados:** todas las tablas de cuotas (en la app y en los PDF) usan las mismas columnas y los mismos nombres — Vence, Interes, Abono a capital, Valor cuota, Saldo y Estado — y los abonos a capital aparecen intercalados en la fecha en que se hicieron, para que puedas comparar cualquier documento con otro sin traducir terminos
- **Reporte de Prestamos Activos en PDF** (desde Desarrollador): mapa de riesgo con los prestamos en mora primero (ordenados por dinero vencido) y luego los al dia (por saldo pendiente), la cuota actual de cada deudor con su valor (en dolares, los prestamos en USD), las cuotas atrasadas detalladas y el capital total en la calle (con prestamos en las dos monedas, el total vencido y el capital en la calle muestran los pesos y los dolares por separado, "$ X + USD Y", sin convertirlos ni sumarlos entre si; debajo, el **total consolidado en pesos**, con los dolares a la TRM pactada de cada prestamo y el detalle de cada prestamo en dolares)
- **Resumen** que aprovecha todo el ancho de la pantalla: el dia en tres puntos (lo que vence hoy, lo que entra en los proximos 7 dias y lo vencido; cada uno abre Cobros en ese tramo); tres cifras en una franja (capital en la calle con lo que ya volvio, cobrado en el mes y ganancia del mes con la de los ultimos 12); y, lado a lado y a la misma altura, **Por cobrar** (lo vencido y lo de hoy, una fila por persona, y lo que entra esta semana), la **meta del mes** y los ultimos movimientos de caja. Al final, un enlace al analisis del negocio, que vive en Rendimiento
- **Cobros:** la bandeja del dia, con todo lo que hay que cobrar ordenado por urgencia en cinco tramos (vencido, hoy, proximos 7 dias, este mes y mas adelante, este ultimo plegado). Lo vencido se agrupa por credito (plegado en una sola linea con cuantas cuotas, cuanto suman y los dias de mora de la mas vieja) y se cobra de una vez con el cobro en cascada; cada cuota tiene su boton **Pago** y su factura en PDF a un clic. La vista **Cobrado** muestra toda la caja del mes, dia por dia, separada en intereses, capital y efecto TRM
- **Cartera:** cada deudor con sus prestamos activos, ordenados por lo que necesita atencion primero, con filtros (en mora, cobran esta semana, en dolares, sin prestamos activos), orden y busqueda por nombre o telefono. La pestana **recuerda donde la dejaste**: al volver siguen elegidos el filtro, el orden y la persona (con su prestamo) que tenias abierta, **tambien despues de cerrar y volver a abrir la aplicacion**
- **Cambiar el dia de pago** de un prestamo mensual: la primera cuota nueva cobra solo los dias que van desde la ultima cuota ya facturada hasta la nueva fecha (nunca se adelanta un cobro), y las cuotas vencidas se quedan como estan, para cobrarlas aparte. Antes de confirmar ves el desglose de esa primera cuota
- **Panel del deudor**, al lado de la lista en Cobros y en Cartera, sin taparla: sus prestamos como pestanas (los cerrados en su historial), las acciones a la vista (registrar cobro, liquidar, cronograma PDF y, en un menu, reestructurar, cambiar el dia de pago, condonar, editar, cerrar o eliminar), las cifras del credito, el cronograma, lo recaudado, la proyeccion de ganancia y el flujo de caja. Tocar un nombre en el Resumen o en la busqueda lo abre directamente
- **Mis Deudas (lo que tu debes):** modulo de cuenta rotativa de doble via para llevar el control de tus propias deudas. Cada deuda se ve como una **cuenta corriente**: el saldo como cifra principal y, en la misma tarjeta y sin abrir ventanas aparte, **todos los movimientos** — el monto inicial y cada cargo o abono posterior, con el saldo que dejo cada uno. La cuenta cuadra a la vista (**Cargado − Abonado = Saldo**), registras que la deuda crecio con el boton **+ Cargo** (que ademas reactiva una deuda ya pagada) y abonas con el boton verde. Al abrir un acreedor, cada prestamo aparece **guardado**: le das clic al que quieras y solo ese muestra su detalle, con una animacion suave. Los acreedores se agrupan en Activos e Inactivos
- **Rendimiento:** cuatro cifras (ganancia obtenida con la de los ultimos 12 meses, **rentabilidad de la cartera**, capital colocado con lo recuperado y saldo en la calle) y una **tabla de prestamos** que se filtra (activos, finalizados, en dolares, con perdida) y se ordena por cualquier columna: capital, recuperado (la barra con el porcentaje y, debajo, el capital que ya volvio), ganancia, **rentabilidad mensual** y **rentabilidad acumulada** en dos columnas lado a lado (la acumulada es la ganancia obtenida sobre el capital prestado; la mensual, esa misma cifra dividida por los meses que lleva el prestamo, para comparar uno viejo con uno nuevo; en dolares, las dos medidas en dolares), saldo y estado. Un toque en un prestamo lo abre en Cartera. Debajo, el **analisis del negocio**: el flujo de caja de 12 meses en intereses y capital con 3 meses proyectados, y donde esta tu capital por deudor, modalidad o moneda. La ganancia real por prestamo incluye el interes cobrado en pagos parciales y abonos. En los creditos en dolares se muestra en sus dos monedas, lado a lado: **recibido en USD** (los dolares de interes que entraron, intactos) y **consolidado en COP** (esa ganancia en pesos con el efecto de la TRM: suma lo que la TRM deja a favor y descuenta la perdida de los intereses de cada cuota, sin quedar en negativo). Es la misma cifra que muestran el Resumen y el panel del deudor
- **Calculadora** para simular prestamos antes de crearlos, con calculo automatico de la tasa de cambio desde el "Total pagado en COP"
- **Historial de acciones** (log de todo lo que hiciste), **agrupado por dia**, con buscador que no distingue tildes y filtros por **periodo** (hoy, 7 dias, 30 dias, este mes o un rango de fechas) y por **tipo** (cobros, prestamos, Mis Deudas, deshechos); si una accion nombra a un deudor, se abre en Cartera de un toque. Tiene **boton Deshacer**: revierte un pago, un abono, una liquidacion, una reestructuracion, un cierre forzoso, un cambio de fecha de pago o cualquier movimiento de Mis Deudas, y la app restaura el estado **exacto** que tenia antes (cuotas, saldo, fechas y recibos internos). Tres candados lo protegen: solo se puede deshacer la **ultima** operacion de cada prestamo o deuda (las anteriores muestran el boton apagado indicando cual va primero); antes de revertir aparece una **confirmacion** con el detalle, que **avisa si la operacion tiene mas de 24 horas** y, cuando movio dinero, **advierte que el cliente probablemente ya tiene un recibo PDF** con esa informacion; y el historial **nunca se borra** — la operacion queda marcada como revertida y se registra que la deshiciste. Se conservan las ultimas 200 operaciones (o 90 dias) como puntos de retorno
- **Volver a generar un PDF desde el Historial:** cada pago, cobro, liquidacion, corte de interes diario, condonacion y unificacion hecho desde la version 4.4.0 lleva un boton para volver a generar su documento (recibo de pago, paz y salvo, recibo de corte o constancia), aunque no se haya generado ese dia. Conserva las cifras, la fecha y las vigencias originales, con el diseño actual, y lleva la marca "Generado de nuevo el..."; si la accion se deshizo, sale con el sello **ANULADO**
- **Se pone al dia sola:** la app marca las cuotas vencidas y genera las siguientes de los prestamos de solo intereses al abrirse, al cambiar la fecha y despues de cada movimiento; si queda abierta de un dia para otro, la pantalla se actualiza sin recargar
- **Diseño V4 (4.0.0):** toda la aplicacion — pestañas, modales, calculadora y pantalla de arranque — y los **12 documentos PDF** comparten un mismo sistema visual, en claro y en oscuro: la letra Inter, el logo del maletin y una paleta donde el color solo aparece donde informa (pagado en verde, vencido en rojo, abonos en azul). Los PDF incorporan la letra en el documento y pesan cerca de la mitad; ninguna cifra, fila ni regla de negocio cambio con el rediseño
- **Novedades de cada version:** la version que corre se ve en el encabezado; al hacer clic se abre el historial completo de cambios, que tambien aparece solo una vez despues de cada actualizacion y esta en [CHANGELOG.md](CHANGELOG.md)
- **Tema claro/oscuro** (PDFs se generan con el tema activo)
- **Buscador que no distingue tildes:** en Cartera, en Cobros y en la busqueda general, "jose", "José" y "JOSÉ" encuentran a la misma persona. La busqueda general tambien reconoce los **codigos de factura (FC-...)**, escritos con o sin tilde: encuentra la cuota aunque ya este pagada y lleva directo a su prestamo
- **Creditos en dolares, en dolares:** los documentos PDF de un credito en USD (cronograma, facturas, recibos, propuestas, liquidaciones, estado de cuenta) muestran **solo dolares**, sin equivalencias en pesos ni la TRM: es la moneda que el cliente paga y entiende. En la app, la cifra en dolares que acompana a los pesos va en gris, con el codigo "US$" mas tenue, para no competir con el resto de la pantalla. Los pagos recibidos en dolares (ultimos movimientos, cobrado del mes, el Estado de Liquidacion y el historial) muestran los **dolares que entrego el cliente**, no los pesos divididos entre la TRM pactada
- **Ortografia completa en toda la aplicacion:** ventanas, avisos, mensajes de error, historial y documentos; la modalidad se muestra con su nombre completo (Solo intereses, Prestamo sin interes, Pago unico, Interes diario)
- **Documentos PDF con el mismo formato:** todos usan hoja carta con el mismo margen en **cada** hoja (la segunda hoja de un documento largo ya no arranca pegada al borde, y en tema oscuro el fondo llega hasta el borde), repiten los titulos de una tabla cuando sigue en la hoja siguiente y se imprimen con su ortografia completa (tildes y eñes en todos los rotulos)
- **Nombres de archivo claros:** todos los PDF se guardan como "Documento - Cliente - detalle - fecha" (por ejemplo "Factura de cobro - Ana Ruiz - cuota 3 - vence 2026-11-30.pdf"): se entienden al enviarlos al cliente, se ordenan solos por fecha en la carpeta, nombran el prestamo cuando hace falta distinguirlo y nunca llevan caracteres que Windows o Mac no acepten, aunque esten en el nombre del cliente
- **Actualizaciones automaticas** desde GitHub Releases (Windows y Mac), con arranque protegido que blinda la base de datos durante el chequeo de updates
- **Sincronizacion** via iCloud Drive, OneDrive, etc.

## Como instalar en Mac

Descarga el instalador desde [Releases](https://github.com/xJp-P/cartera/releases):

- **Windows:** `Instalador-Windows-X.X.X.exe`
- **Mac:** `Instalador-Mac-X.X.X.dmg`

La app se actualiza automaticamente cuando hay una nueva version disponible.

### Nota para usuarios de Mac

Al abrir la app por primera vez, macOS puede mostrar un mensaje diciendo que la app **"esta danada y no puede abrirse"**. Esto ocurre porque la app no tiene un certificado de Apple Developer (que cuesta $99/ano), pero la app es completamente segura.

**Para solucionarlo, sigue estos pasos:**

1. **No** hagas click en "Mover al basurero" — dale a **Cancelar**
2. Abre la app **Terminal** (puedes buscarla en Spotlight con `Cmd + Espacio` y escribir "Terminal")
3. Copia y pega el siguiente comando en la Terminal y presiona **Enter**:

```bash
xattr -cr /Applications/Cartera.app
```

4. Cierra la Terminal
5. Abre la app normalmente — ahora deberia funcionar sin problemas

> Este paso solo es necesario **la primera vez** que instalas la app. Las actualizaciones posteriores no requieren repetirlo.

## Base de datos

La base de datos es un archivo SQLite (`cartera.db`) que se crea automaticamente la primera vez que abres la app.

| Sistema | Ubicacion por defecto |
|---|---|
| Windows | `%APPDATA%\cartera\cartera.db` |
| Mac | `~/Library/Application Support/cartera/cartera.db` |

Desde la seccion **Desarrollador** dentro de la app puedes cambiar la ubicacion de la base de datos a cualquier carpeta (por ejemplo, una carpeta de iCloud Drive o OneDrive para sincronizar entre equipos).

Al **desinstalar en Windows**, la app pregunta si quieres borrar tambien los datos (la opcion marcada es "No") y muestra las carpetas que se borrarian. Una base de datos que hayas movido a otra carpeta no se borra.

## Estructura del proyecto

```
├── desktop/
│   ├── main.js           # Ventana Electron + IPC handlers + auto-update
│   └── preload.js        # Bridge seguro entre Electron y frontend
├── backend/
│   ├── server.js         # Factory: abre la BD, arma el contexto y monta los routers
│   ├── core/             # engine (motor financiero puro) · atomic · cobros · errors · util
│   ├── db/               # schema (esquema y migraciones) · statements · housekeeping
│   └── routes/           # loans · payments · debts · recalculate · undo · vendor · config · activity
├── public/
│   ├── index.html        # Esqueleto HTML
│   ├── css/styles.css    # Hoja de estilos (temas claro/oscuro)
│   └── js/
│       ├── app.js        # Orquestador: estado global y composicion de vistas
│       ├── core/         # react · api · format · dominio · calculo · ui
│       ├── componentes/  # Ico · Modal/Fld/ABtn · SparklineChart · FlujoCajaPanel
│       ├── vistas/       # Las 9 vistas de la app
│       ├── modales/      # Los 13 modales
│       ├── pdf/          # Los 9 generadores de documentos
│       └── datos/        # changelogs
├── CHANGELOG.md          # Novedades de cada version (sale de public/js/datos/changelogs.js)
├── tests/                # Suite de verificacion (ver tests/README.md)
├── build/
│   ├── icon.ico          # Icono Windows
│   ├── icon.png          # Icono general
│   └── uninstaller.nsh   # Script de desinstalacion
└── .github/
    └── workflows/
        └── build.yml     # CI/CD: compila y publica releases
```

Modulos ES nativos, sin bundler ni paso de compilacion: la app se sirve por HTTP
desde el propio backend, asi que el navegador resuelve los `import` por si solo.

## Desarrollo local

```bash
# Instalar dependencias
npm install

# Ejecutar en modo desarrollo
npm start

# Compilar instaladores
npm run build:win    # Windows
npm run build:mac    # Mac
npm run build:all    # Ambos
```

## Stack tecnologico

| Componente | Tecnologia |
|---|---|
| Escritorio | Electron |
| Backend | Express (local en 127.0.0.1:3420) |
| Base de datos | SQLite (better-sqlite3) |
| Frontend | React 18 (UMD, sin build step) |
| Instalador | NSIS (Windows) / DMG (Mac) |
| Auto-update | electron-updater (Win) / custom updater (Mac) + GitHub Releases |

## Para desarrolladores

Toda la documentación interna vive en **`CLAUDE.md`**: arquitectura, esquema de BD, endpoints, modalidades, lógica de negocio, estado actual, historial de sprints, backlog y convenciones de trabajo.

---

Uso privado.
