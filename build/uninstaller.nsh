; Al desinstalar a mano en Windows: preguntar si se borran tambien los datos.
;
; La carpeta de hoy es ${APP_PACKAGE_NAME}: el `name` de package.json, el mismo del que Electron saca la suya. Con el
; nombre escrito a mano, al renombrar la app se seguia borrando la carpeta vieja y los datos se quedaban (hasta la 4.3.6).
; Las otras dos son de versiones anteriores. Al usuario se le muestran exactamente las carpetas que se borrarian.
;
; Es lo unico que borra datos del usuario. Lo prueba tests/desinstalador.js.

!macro carpetasDeDatos _accion
  !insertmacro ${_accion} "${APP_PACKAGE_NAME}"
  !insertmacro ${_accion} "cartera-prestamos"
  !insertmacro ${_accion} "Cartera de Prestamos"
!macroend

!macro anotarCarpeta _nombre
  ${If} ${FileExists} "$APPDATA\${_nombre}\*.*"
    StrCpy $R0 "$R0$APPDATA\${_nombre}$\n"
  ${EndIf}
!macroend

!macro borrarCarpeta _nombre
  !if "${_nombre}" == ""
    !error "borrarCarpeta necesita un nombre: sin el, borraria las carpetas de todos los programas"
  !endif
  RMDir /r "$APPDATA\${_nombre}"
!macroend

!macro customUnInstall
  ; Al actualizar, el instalador corre este desinstalador en silencio y con --updated: ni pregunta ni borra.
  ${IfNot} ${Silent}
  ${AndIfNot} ${isUpdated}
    ; Electron guarda los datos por usuario, tambien si la app se instalo para todos.
    SetShellVarContext current

    StrCpy $R0 ""
    !insertmacro carpetasDeDatos anotarCarpeta
    StrCmp $R0 "" conservar
    ; El boton por defecto es No: un Enter de mas no puede borrar la cartera.
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "¿Quieres borrar también tus datos de Cartera?$\n$\nSe borraría para siempre todo lo que hay en:$\n$R0$\nAhí están tu configuración y la base de datos con tus préstamos y pagos. Si moviste la base a otra carpeta, esa no se borra.$\n$\nSi eliges No, no se borra nada y Cartera encuentra tus datos si la vuelves a instalar." IDNO conservar
    !insertmacro carpetasDeDatos borrarCarpeta

    ; Si algo quedo (un archivo en uso), se dice: nadie debe creer que sus datos se borraron si siguen ahi.
    StrCpy $R0 ""
    !insertmacro carpetasDeDatos anotarCarpeta
    StrCmp $R0 "" conservar
    MessageBox MB_OK|MB_ICONEXCLAMATION "No se pudo borrar todo. Cierra los programas que estén usando estos archivos y borra a mano:$\n$\n$R0"
    conservar:

    ${If} $installMode == "all"
      SetShellVarContext all
    ${EndIf}
  ${EndIf}
!macroend
