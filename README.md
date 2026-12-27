# Asistencia por QR

Registro de entrada del personal de playa. Cada empleado escanea con su celular el QR de la pantalla de la estación, se saca una selfie y el sistema compara la hora con su turno del cronograma.

**Estado:** pasos 1 a 4 de 5 (backend, pantalla del QR, web del empleado y portal del encargado). Falta el paso 5: avisos del turno.

👉 **Para instalarlo seguí [INSTALACION.md](INSTALACION.md).**

## Cómo funciona

```
Pantalla de la estación ──pide QR cada 15 s──▶ ┐
Celular del empleado ──vincular / fichar──▶    ├─ Apps Script (web app) ──▶ Google Sheets + Drive (selfies)
Portal del encargado ──subir cronograma, ver día──▶ ┘
```

- **Cronograma:** el encargado completa el Excel (una fila por empleado, un código por día: `3TM`, `4INT 10-18`, `F`…). El portal lo lee y lo manda al backend, que lo pasa a una fila por empleado y día.
- **QR:** cambia cada 15 segundos (HMAC con un secreto del servidor). Se acepta el vigente y el anterior, así que un QR sirve entre 15 y 30 segundos. Se valida **apenas se escanea** (`reclamarQr`) y el celular recibe un ticket de un solo uso, atado a ese celular, que dura 2 minutos.
- **Fichaje en 4 pasos:** QR → entrada o salida (se sugiere la que corresponde) → ubicación → selfie. La ubicación se compara con la de la estación (sección Ubicación del portal): si distancia + margen del GPS ≤ radio, sigue; si distancia − margen > radio, rechaza, quema el ticket y anota el intento en la hoja `Intentos` **con lat/lon y la dirección aproximada** (solo de los rechazados); en el medio pide reintentar. De los fichajes válidos solo se guarda la distancia. La hora que queda es la del último paso. Con el control apagado se ficha sin ubicación.
- **Celular vinculado:** el empleado entra con su código de facturación y un PIN de 4 números. El celular queda pendiente hasta que el encargado lo aprueba. Se guarda solo el hash del token y del PIN.
- **Entrada:** se presentan 30 minutos antes de la hora del turno. Turno 06:00: hasta 05:29 *Temprano*, 05:30 a 05:34 *A horario*, desde 05:35 *Tarde*. Una entrada por día.
- **Salida (hoja `Salidas`):** sin tarde ni temprano. Fichar a la hora de salida o después es *Fuera de ciclo* (el relevo no llegó 30 min antes); antes, *Salida OK*. Si entró y pasó 1 h de la salida sin fichar: *Sin salida*. La salida del turno noche (06:00) cierra el turno del día anterior.
- **Presentismo:** 3 llegadas tarde en el mes calendario lo pierden; cada falta sin justificar es un apercibimiento. El empleado ve un cartel verde (0 tardes), ámbar (1-2) o rojo (3 o más).
- **Francos a devolver (hoja `Francos`):** se anotan al cambiar un F por un turno de trabajo desde el portal, con `*` en el Excel (`2TM*`) o a mano.
- **Anuncios (hoja `Anuncios`):** con fecha desde/hasta; el empleado los ve al fichar la entrada. Al subir un cronograma se crea uno automático por 7 días y se manda mail a los encargados.
- **Cronograma de quincena:** la plantilla tiene "Desde el día" y "Hasta el día"; se reemplazan solo esos días.
- **Seguridad:** 5 PIN incorrectos bloquean ese código 15 minutos. Reiniciar el PIN o dar de baja a un empleado desvincula sus celulares, y un empleado dado de baja no puede fichar.
- **Caché:** las hojas Empleados y Turnos se guardan 10 minutos en la caché de Apps Script. Se borra sola cuando el sistema las cambia o cuando alguien edita esas hojas a mano.
- **Fecha de arranque:** propiedad `FECHA_ARRANQUE` (se carga en el portal, sección Cronograma). Los turnos anteriores se ignoran en todo el sistema (día, panel, resumen, avisos, Mis llegadas).
- **Faltas justificadas:** se guardan en la hoja `Justificaciones` y no cuentan como falta en el panel ni en el resumen (se muestran aparte).
- **Cambios de un día:** se aplican sobre el cronograma y quedan anotados en la hoja `Cambios`. Si se vuelve a subir el Excel de ese mes, los cambios se pisan.
- **Avisos por mail:** un activador cada 5 minutos avisa al encargado quién no fichó cuando faltan 29 min para su entrada (una vez por persona y día, hasta 2 horas después de la entrada). Otro manda un resumen a las 23:30 y otro, los lunes a las 8, el resumen semanal (propiedades `SEMANAL_ACTIVO` y `SEMANAL_EMAILS`, se cargan desde el portal). Usa MailApp (unos 100 mails por día gratis por cuenta).
- **Cierre de mes:** copia registros y cronograma a un archivo aparte en Drive y limpia la planilla. Antes guarda los totales por empleado en la hoja `Historico`, así el panel del año sigue mostrando los meses cerrados.

## Estructura

| Archivo | Qué hace |
|---|---|
| `backend/Core.js` | Lógica pura: códigos de turno, lectura del cronograma, tolerancias, token del QR. Se prueba en Node. |
| `backend/Datos.js` | Lectura y escritura de las hojas. |
| `backend/Api.js` | Web app: `doPost` con todas las acciones. |
| `backend/Mejoras.js` | Justificar faltas, cambiar el turno de un día, selfies del día, "Mis llegadas" y avisos por mail. |
| `backend/Ubicacion.js` | Ticket después de escanear, control de ubicación de la estación e intentos fuera de la estación. |
| `backend/Fase3.js` | Borrar cargas manuales, mes de un empleado y vista previa del cierre. |
| `backend/V2.js` | Salida, presentismo, francos a devolver, anuncios, mail semanal y aviso de cronograma nuevo. |
| `backend/Setup.js` | `setup()`: crea hojas, carpetas y claves. |
| `backend/EmpleadosIniciales.example.js` | Modelo de la lista de empleados (la real no se sube). |
| `docs/index.html` | Web del empleado: vincular el celular, selfie automática con cuenta regresiva, resultado y tarea del día, y pestaña "Mis llegadas" con su puntualidad del mes. |
| `docs/admin.html` | Portal del encargado: panel general (día, mes o año, torta y ranking por empleado), llegadas del día con selfies y faltas justificadas, resumen del mes (CSV), cronograma con cambios de un día, celulares, empleados, grilla de selfies, carga manual, avisos por mail y cierre de mes. |
| `docs/plantilla/Plantilla_Cronograma.xlsx` | Plantilla vacía del cronograma (sin datos reales). |
| `docs/pantalla.html` | Pantalla de la estación: QR que cambia cada 15 s, reloj y pasos. |
| `docs/config.js` | URL de la web app. **Lo único que hay que editar.** |
| `docs/vendor/` | Generador de QR (qrcode-generator, MIT) y lector de Excel (SheetJS 0.18.5, Apache-2.0). |
| `test/` | Pruebas de la lógica, del circuito completo con Apps Script simulado y de las páginas en navegador. |

## Puesta en marcha (una sola vez)

Resumen; el paso a paso detallado está en [INSTALACION.md](INSTALACION.md).

1. Con la cuenta de Google de la empresa, crear una planilla nueva: **Asistencia QR - [estación]**.
2. En la planilla: **Extensiones → Apps Script**. Copiar el ID del proyecto (Configuración del proyecto → ID de la secuencia de comandos).
3. En la compu:
   ```bash
   npm install -g @google/clasp
   clasp login
   cp .clasp.json.example .clasp.json   # pegar el scriptId
   cp backend/EmpleadosIniciales.example.js backend/EmpleadosIniciales.js   # cargar la lista real
   clasp push
   ```
   Sin clasp también se puede: crear en el editor un archivo por cada `.js` de `backend/` y pegar el contenido, y en Configuración activar "Mostrar el archivo de manifiesto appsscript.json" para pegar el manifiesto.
4. En el editor, elegir la función **`setup`** y ejecutarla. Aceptar los permisos. En el registro de ejecución aparecen la **ADMIN_KEY** (portal) y la **PANTALLA_KEY** (pantalla del QR). Guardarlas.
5. **Implementar → Nueva implementación → Aplicación web**. Ejecutar como: *yo*. Quién tiene acceso: *cualquier usuario*. Copiar la URL `.../exec`: es la que usan las páginas.
6. Si cambia el código: `clasp push` y en **Implementar → Administrar implementaciones** editar la existente con una versión nueva (así la URL no cambia).

7. En `docs/config.js` pegar la URL `/exec` en `API_URL` y el nombre de la estación. Hacer commit y push: GitHub Pages publica `docs/` sola.
8. **Pantalla de la estación:** en la tablet o PC abrir `https://valenpl.github.io/asistencia-qr/pantalla.html`, pegar la PANTALLA_KEY y tocar *Pantalla completa*. Conviene desactivar el apagado automático de pantalla.
9. **Empleados:** cada uno escanea el QR con la cámara del celular, se vincula con su código de facturación y un PIN, y el encargado lo aprueba. Es importante vincularse **desde el mismo navegador que abre la cámara** (el que se abre al escanear), porque el celular queda recordado en ese navegador.

Las claves quedan en **Configuración del proyecto → Propiedades de la secuencia de comandos**: `ESTACION`, `ADMIN_KEY`, `PANTALLA_KEY`, `QR_SECRET`, `SELFIES_FOLDER_ID`, `ARCHIVO_FOLDER_ID`, `SPREADSHEET_ID`.

## API

`POST` a la URL de la web app con un JSON y `Content-Type: text/plain`. Siempre responde `{ ok: true, ... }` o `{ ok: false, error }`.

| Acción | Quién | Datos | Devuelve |
|---|---|---|---|
| `qr` | Pantalla | `pantallaKey` | `w`, `t`, `venceEnMs` |
| `vincular` | Empleado | `codigo`, `pin`, `descripcion` | `token` (guardarlo en el celular) |
| `estadoDispositivo` | Empleado | `token` | `estado`, `nombre`, `proximoTurno` |
| `reclamarQr` | Empleado | `token`, `w`, `t` (del QR) | `ticket` (2 min, un solo uso), `pideUbicacion` |
| `verificarUbicacion` | Empleado | `token`, `ticket`, `lat`, `lon`, `precision` | `ok`, o `motivo`: `lejos` (quema el ticket y anota el intento), `impreciso`, `ticket` |
| `fichar` | Empleado | `token`, `ticket`, `selfie` (data URL jpeg), `tipo` (`entrada` o `salida`). Con el control de ubicación apagado también acepta `w`, `t` | `tipo`, `registro`; en la entrada también `anuncios` y `presentismo` |
| `presentismo` | Encargado | `adminKey`, `mes`, `anio` | por empleado: tardes (con fechas), faltas, apercibimientos, salidas fuera de ciclo y sin salida |
| `francos` | Encargado | `adminKey`, `agregar?: { codigo, fecha, nota }`, `devolver?` (id), `borrar?` (id) | pendientes y devueltos |
| `anuncios` | Encargado | `adminKey`, `guardar?: { texto, tipo, desde, hasta }`, `borrar?` (id) | lista con estado |
| `semanal` / `semanalPrueba` | Encargado | `adminKey`, `guardar?`, `activo`, `emails` | configuración del mail semanal / lo manda ahora |
| `ubicacion` | Encargado | `adminKey`, `guardar?`, `lat`, `lon`, `radio`, `activa` | ubicación de la estación y radio |
| `pendientes` | Encargado | `adminKey` | celulares a aprobar |
| `aprobar` / `rechazar` | Encargado | `adminKey`, `id` | `rechazar` también da de baja un celular ya aprobado |
| `celulares` | Encargado | `adminKey` | celulares aprobados |
| `empleados` | Encargado | `adminKey` | lista |
| `altaEmpleado` | Encargado | `adminKey`, `codigo`, `nombre`, `activo?`, `reiniciarPin?` | alta o actualización |
| `importarCronograma` | Encargado | `adminKey`, `datos: { mes, anio, desde?, hasta?, filas: [{ codigo, nombre, dias[31] }] }`, `forzar?` | errores o cantidad importada (reemplaza solo los días desde..hasta) |
| `dia` | Encargado | `adminKey`, `fecha?` (AAAA-MM-DD) | quién tenía que venir, a qué hora llegó, quién falta, distancia e intentos fuera de la estación |
| `inicio` | Encargado | lo mismo que `panel` | `panel`, `pendientes` y `empleados` en una sola respuesta (lo usa el portal al abrir) |
| `panel` | Encargado | `adminKey`, `periodo` (`dia`, `mes` o `anio`), `fecha` | totales, detalle por empleado, celulares pendientes |
| `resumenMes` | Encargado | `adminKey`, `mes`, `anio` | por empleado: temprano, a horario, tarde, faltas, demora promedio |
| `cargaManual` | Encargado | `adminKey`, `tipo?` (`salida`), `codigo`, `fecha` (en la salida, el día del turno), `hora`, `nota` | registro marcado como manual |
| `selfie` | Encargado | `adminKey`, `id` (selfieId de un registro) | `dataUrl` (la foto) |
| `justificar` | Encargado | `adminKey`, `codigo`, `fecha`, `motivo` (Enfermedad, Permiso, Trámite, Problema de transporte, Otro), `detalle?`, `certificado?` | la falta deja de contar como falta |
| `quitarJustificacion` | Encargado | `adminKey`, `codigo`, `fecha` | |
| `cambiarTurno` | Encargado | `adminKey`, `fecha`, `codigo` y `valor` (código como en el Excel) o `con` (código del compañero para intercambiar), `motivo?` | antes y después; recalcula el fichaje si ya existía |
| `cambios` | Encargado | `adminKey`, `mes`, `anio` | cambios de turno hechos desde el portal |
| `turnoDe` | Encargado | `adminKey`, `codigo`, `fecha` | turno de ese día |
| `selfiesDia` | Encargado | `adminKey`, `fecha?` | fotos del día (hasta 60) |
| `marcarRevision` | Encargado | `adminKey`, `id`, `marcar` | anota "Revisar" en la columna `revision` |
| `avisos` | Encargado | `adminKey`, `guardar?`, `activos`, `emails`, `resumen` | configuración de avisos por mail |
| `avisoPrueba` | Encargado | `adminKey` | manda un mail de prueba |
| `misLlegadas` | Empleado | `token` | sus días del mes con estado y totales |
| `arranque` | Encargado | `adminKey`, `guardar?`, `fecha` (vacía = sin límite) | fecha de arranque del sistema |
| `cerrarMes` | Encargado | `adminKey`, `mes`, `anio` | URL del archivo del mes |

## Códigos del cronograma

| Código | Horario | Tarea |
|---|---|---|
| 1TM | 5 a 13 | 1. Aplicaciones |
| 2TM | 6 a 14 | 2. Turno |
| 3TM | 6 a 14 | 3. Aceites |
| 4INT | 8 a 16 | 4. Limpieza |
| 5TT | 14 a 22 | 5. Aplicaciones |
| 6TT | 14 a 22 | 6. Turno |
| 7TT | 16 a 24 | 7. Aceites |
| TM5, TM6, INT, TT14, TT15, TT16 | según el código | refuerzo, sin tarea |
| TN | 22 a 6 (**a confirmar**) | sereno |
| F, V, L, OE, CAP | no trabaja | |

Otra hora: código + horario (`4INT 10-18`) u horario solo (`10-18`, `20:30-24`). Trabaja en su franco: `*` al final (`2TM*`). Los horarios y tareas se cambian en la hoja **Turnos**.

## Pruebas

```bash
npm test            # lógica y circuito completo
npm run navegador   # páginas en Chrome con cámara simulada (necesita playwright)
```

## Pendientes

- Horario del turno noche y si el sereno ficha.
- Cómo se registra cuando otro cubre al sereno.
- Aviso al empleado con su turno (mail, Telegram o WhatsApp). El aviso al encargado ya está hecho.
- **GitHub Pages en un repo privado necesita GitHub Pro** (gratis con el GitHub Student Developer Pack). Si el repo pasa a público, revisar que no quede ningún dato personal.
