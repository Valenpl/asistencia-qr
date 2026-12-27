# Instalación paso a paso

Tiempo estimado: 45 minutos la primera vez. Todo se hace con la **cuenta de Google de la empresa**, no con la personal: el sistema queda a nombre de quien lo instala (planilla, selfies y web app).

Qué vas a necesitar:

- La compu donde tenés clonado el repo.
- El archivo `EmpleadosIniciales.js` con la lista real (está en los archivos del proyecto, carpeta `asistencia-qr`). **No se sube a GitHub.**
- Un rato con la cuenta de la empresa abierta en el navegador.

---

## Parte A. Preparar la compu (una sola vez)

**A1. Node.js.** Instalá la versión LTS desde https://nodejs.org. Comprobá en una terminal:

```bash
node -v    # tiene que decir v20 o más
```

**A2. clasp** (la herramienta de Google para subir código a Apps Script):

```bash
npm install -g @google/clasp
clasp -v
```

**A3. Activar la API de Apps Script.** Con la cuenta de la empresa, entrá a https://script.google.com/home/usersettings y poné **API de Google Apps Script → Activada**. Sin esto `clasp push` falla con "User has not enabled the Apps Script API".

**A4. Iniciar sesión en clasp con la cuenta de la empresa:**

```bash
clasp login
```

Se abre el navegador: elegí la cuenta de la empresa y aceptá. Si en tu compu ya habías hecho `clasp login` con tu cuenta personal, primero hacé `clasp logout`.

---

## Parte B. Crear la planilla y subir el backend

**B1. Crear la planilla.** En Google Drive (cuenta de la empresa): **Nuevo → Hojas de cálculo de Google**. Nombre: `Asistencia QR - PUMA LNG`. Dejala vacía.

**B2. Abrir su proyecto de Apps Script.** En la planilla: **Extensiones → Apps Script**. Se abre el editor. Ponele nombre arriba a la izquierda (`Asistencia QR`).

**B3. Copiar el ID del proyecto.** En el editor: ícono de engranaje **Configuración del proyecto** → **ID de la secuencia de comandos** → copiar.

**B4. Conectar el repo con ese proyecto.** En la carpeta del repo:

```bash
git pull
cp .clasp.json.example .clasp.json
```

Abrí `.clasp.json` y reemplazá `PEGAR_ACA_EL_ID_DEL_PROYECTO_DE_APPS_SCRIPT` por el ID. Queda así:

```json
{
  "scriptId": "1AbC...tu-id...",
  "rootDir": "backend"
}
```

(`.clasp.json` está en `.gitignore`, no se sube.)

**B5. Poner la lista real de empleados.** Copiá `EmpleadosIniciales.js` de los archivos del proyecto a `backend/EmpleadosIniciales.js`. Comprobá que git no lo ve:

```bash
git status    # no tiene que aparecer EmpleadosIniciales.js
```

**B6. Revisar qué se va a subir y subirlo:**

```bash
clasp status
```

Tiene que listar estos archivos y **ninguno más**: `appsscript.json`, `Api.js`, `Core.js`, `Datos.js`, `Setup.js`, `EmpleadosIniciales.js`. Si aparece algún `*.example.js`, no pasa nada grave, pero avisame. Después:

```bash
clasp push
```

Si pregunta "Manifest file has been updated. Do you want to push and overwrite?", respondé **y**.

Recargá el editor de Apps Script: tienen que aparecer los archivos.

> **Plan B sin clasp:** en el editor, botón **+ → Secuencia de comandos** por cada `.js` de `backend/` (mismo nombre, sin `.js`) y pegás el contenido. Para el manifiesto: **Configuración del proyecto → Mostrar el archivo de manifiesto "appsscript.json" en el editor**, y pegás `backend/appsscript.json`.

---

## Parte C. Inicializar (una sola vez)

**C1. Correr `setup`.** En el editor, abrí `Setup.gs`, elegí la función **setup** en el desplegable de arriba y tocá **Ejecutar**.

**C2. Permisos.** Te va a pedir autorización:

1. **Revisar permisos** → elegir la cuenta de la empresa.
2. Aparece "Google no verificó esta app". Es normal porque la app es tuya: **Configuración avanzada → Ir a Asistencia QR (no seguro)**.
3. **Permitir** (acceso a Hojas de cálculo y Drive).

**C3. Guardar las claves.** En el **Registro de ejecución** aparecen dos líneas:

```
ADMIN_KEY (portal del encargado): ....
PANTALLA_KEY (pantalla del QR): ....
```

Guardalas en un gestor de contraseñas. Si las perdés, están en **Configuración del proyecto → Propiedades de la secuencia de comandos**. Correr `setup` de nuevo no las cambia ni duplica nada.

**C4. Revisar la planilla.** Tienen que haber aparecido las hojas `Empleados` (13 filas), `Turnos`, `Cronograma`, `Dispositivos`, `Registros` e `Importaciones`. En Drive, dos carpetas nuevas: `Asistencia QR - Selfies` y `Asistencia QR - Meses cerrados`.

---

## Parte D. Publicar la web app

**D1.** En el editor: **Implementar → Nueva implementación**.

**D2.** Engranaje junto a "Seleccionar tipo" → **Aplicación web**. Completar:

- Descripción: `v1`
- Ejecutar como: **Yo** (la cuenta de la empresa)
- Quién tiene acceso: **Cualquier persona**

> "Cualquier persona" es necesario porque los empleados no inician sesión con Google. Lo que protege el sistema son las claves, el QR que cambia y la aprobación de cada celular.

**D3. Implementar** y copiar la **URL de la aplicación web** (termina en `/exec`).

**D4. Probarla.** Abrí esa URL en el navegador: tiene que mostrar algo como `{"ok":true,"sistema":"asistencia-qr","estacion":"PUMA-LNG"}`.

---

## Parte E. Conectar las páginas

**E1.** En el repo, editá `docs/config.js`:

```js
window.ASISTENCIA_CONFIG = {
  API_URL: 'https://script.google.com/macros/s/....../exec',
  ESTACION_NOMBRE: 'PUMA LNG'
};
```

**E2.** Subirlo:

```bash
git add docs/config.js
git commit -m "Configurar URL de la web app"
git push
```

GitHub Pages tarda 1 o 2 minutos en publicar. Se puede ver en la pestaña **Actions** del repo.

> La URL `/exec` queda pública en el repo. No es secreta: sin ADMIN_KEY, PANTALLA_KEY o un celular aprobado no se puede hacer nada.

---

## Parte F. Probar todo (15 minutos)

**F1. Portal del encargado:** https://valenpl.github.io/asistencia-qr/admin.html → pegar la ADMIN_KEY → **Entrar**.

- Pestaña **Empleados**: tienen que estar los 13.
- Pestaña **Cronograma**: subir `Cronograma_PUMA-LNG_2026-12.xlsx`. Va a marcar 2 celdas con `REVISAR` que quedaron dudosas en la conversión. Corregilas en el Excel y volvé a subirlo, o tocá **Cargar igual, sin las celdas con error**.

**F2. Pantalla:** en la tablet o PC de la estación abrir https://valenpl.github.io/asistencia-qr/pantalla.html → pegar la PANTALLA_KEY → **Pantalla completa**. El QR tiene que cambiar cada 15 segundos. Desactivá el apagado automático de pantalla de ese equipo.

**F3. Tu celular de prueba:**

1. Escaneá el QR con la cámara. Se abre la web.
2. Vinculate con un código de prueba (podés dar de alta un empleado `999 Prueba` desde el portal) y un PIN de 4 números.
3. En el portal, pestaña **Celulares**: aprobarlo.
4. En el celular, **Ya me aprobaron**. Escaneá de nuevo el QR: selfie con cuenta regresiva y resultado.
5. En el portal, pestaña **Día**: tiene que aparecer el registro, y en **Ver** la selfie.

**F4. Limpiar la prueba:** en la planilla, borrá a mano la fila de prueba en `Registros` y en `Dispositivos`, y en el portal dale de baja al empleado `999`.

---

## Parte G. Arrancar con los empleados

1. Subir el cronograma del mes que corresponda.
2. Cada empleado, el primer día: escanea el QR, pone su **código de facturación** y elige un PIN. Importante: que se vincule **desde el navegador que se abre al escanear**, porque el celular queda recordado ahí.
3. El encargado aprueba los celulares desde el portal. Comprobá que el nombre coincida con la persona que tiene el celular en la mano.
4. Si alguien cambia de celular o se olvida el PIN: portal → **Empleados → Reiniciar PIN**, y se vincula de nuevo.

---

## Cuando cambie el código

```bash
git pull
clasp push
```

Después, en el editor: **Implementar → Administrar implementaciones → lápiz → Versión: Nueva versión → Implementar**. Así **la URL no cambia** y no hay que tocar `config.js`. Si en lugar de eso hacés "Nueva implementación", se genera otra URL.

Los cambios en `docs/` (las páginas) solo necesitan `git push`.

### Permisos nuevos (actualización de los avisos por mail)

Desde esta versión el sistema manda mails y crea activadores por tiempo, así que Google pide permisos nuevos una sola vez:

1. Después de `clasp push` (si pregunta si querés pisar el manifiesto `appsscript.json`, contestá **y**) y de la nueva versión, en el editor elegí el archivo **Mejoras.gs**, arriba la función **autorizarAvisos** y tocá **Ejecutar**.
2. Aceptá los permisos con la cuenta dueña del sistema (aparecen "Enviar correo electrónico en tu nombre" y "Permitir que se ejecute cuando no estés presente").
3. En el portal, sección **Avisos**: poné los mails, el tiempo de espera, activá y **Guardar**. Probá con **Mandar un mail de prueba**.

Los activadores quedan en el editor, menú **Activadores** (reloj): `revisarAusencias` cada 5 minutos, `resumenDelDia` a las 23:30 y `resumenSemanal` los lunes a las 8.

### Entrada y salida, presentismo y mail semanal (actualización v2)

Después de `git pull`, `clasp push` y la nueva versión:

1. En el editor, archivo **Mejoras.gs**, función **autorizarAvisos** → **Ejecutar**. Cambia la revisión de ausencias a cada 5 minutos y crea el activador del mail semanal (borra los viejos solo).
2. Portal → **Avisos por mail** → **Resumen semanal**: poné los mails (separados con comas), tildá **Resumen semanal activado**, **Guardar** y probá con **Mandar ahora la última semana**.
3. Bajá la plantilla nueva desde el portal (tiene "Desde el día" / "Hasta el día" para quincenas). Las plantillas viejas siguen andando como mes entero.
4. Avisales a los empleados: se presentan 30 min antes, ahora fichan también la salida (después de escanear eligen Entrada o Salida) y, si intentan fichar desde lejos, queda registrado desde dónde.

### Control de ubicación (actualización de seguridad)

No pide permisos nuevos de Google. Después de `git pull`, `clasp push` y la nueva versión:

1. **Estando en la estación**, abrí el portal (desde el celular o la compu de la playa) → sección **Ubicación** → **Usar mi ubicación actual**. Si la precisión sale alta (más de 50 m), salí a la playa y medí de nuevo.
2. Elegí el radio (100 m), dejá tildado **Control de ubicación activado** y **Guardar**.
3. Probá con tu celular: escaneá el QR, aceptá el permiso de ubicación y fichá. Desde tu casa tiene que decir "Tenés que estar en la estación" y aparecer en **Llegadas del día → Intentos fuera de la estación**.

Hasta que hagas el paso 1 el control queda apagado y se ficha como antes. Avisales a los empleados que la primera vez el celular les va a pedir permiso de ubicación y que tienen que tocar **Permitir**.

---

## Si algo falla

| Síntoma | Causa probable | Solución |
|---|---|---|
| `clasp push`: "User has not enabled the Apps Script API" | Falta el paso A3 | Activarlo y esperar un par de minutos |
| `clasp push`: "Could not find script" o permiso denegado | clasp está logueado con otra cuenta | `clasp logout`, `clasp login` con la de la empresa |
| La página dice "Falta configurar la URL del sistema" | `config.js` sin la URL o Pages no publicó aún | Revisar E1 y la pestaña Actions |
| Error de red o CORS en la página | La implementación no es "Cualquier persona" o la URL no termina en `/exec` | Revisar D2 y D3 |
| Cambié el backend y no se nota | Se hizo `clasp push` pero no se actualizó la versión de la implementación | Ver "Cuando cambie el código" |
| "Clave de administrador incorrecta" | Clave mal copiada (espacios) | Copiarla de Propiedades de la secuencia de comandos |
| El empleado dice "Este celular no está vinculado" después de haberse vinculado | Se vinculó desde otro navegador o borró los datos del navegador | Reiniciar PIN y vincularse desde el navegador que abre la cámara |
| "El QR venció" | Tardó más de 1 minuto o escaneó una foto vieja | Escanear de nuevo la pantalla |
| La selfie no abre la cámara | El navegador no tiene permiso de cámara | Permitir cámara para `valenpl.github.io` en el navegador del celular; si no, la web ofrece sacar la foto con la cámara del teléfono |

---

## Qué queda a nombre de quién

- **Planilla, web app, selfies y archivo mensual:** la cuenta de Google de la empresa. Si un día la mantiene otra persona, alcanza con darle acceso de editor a la planilla y al proyecto de Apps Script.
- **Páginas:** el repo `Valenpl/asistencia-qr` en GitHub. Si cambia el responsable, se transfiere el repo o se hace un fork.
