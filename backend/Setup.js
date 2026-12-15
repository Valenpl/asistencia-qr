/**
 * Setup.js — se corre UNA vez desde el editor de Apps Script (función setup).
 * Crea las hojas, carga turnos y los empleados de EmpleadosIniciales.js (si existe), crea las carpetas de Drive
 * y genera las claves. Se puede volver a correr: no pisa lo que ya existe.
 */

var ESTACION_INICIAL = 'PUMA-LNG';

function setup() {
  var libro = SpreadsheetApp.getActive();
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SPREADSHEET_ID')) props.setProperty('SPREADSHEET_ID', libro.getId());

  Object.keys(HOJAS).forEach(function (nombre) {
    var h = libro.getSheetByName(nombre) || libro.insertSheet(nombre);
    if (h.getLastRow() === 0) {
      h.getRange(1, 1, 1, HOJAS[nombre].length).setValues([HOJAS[nombre]]).setFontWeight('bold');
      h.setFrozenRows(1);
    }
  });
  var sobrante = libro.getSheetByName('Hoja 1') || libro.getSheetByName('Sheet1');
  if (sobrante && sobrante.getLastRow() === 0 && libro.getSheets().length > 1) libro.deleteSheet(sobrante);

  if (leer_('Turnos').length === 0) {
    agregarVarios_('Turnos', TURNOS_DEFAULT.map(function (t) {
      return { codigo: t.codigo, nombre: t.nombre, entrada: t.entrada, salida: t.salida, tarea: t.tarea, ficha: t.ficha ? 'Sí' : 'No' };
    }));
  }
  if (leer_('Empleados').length === 0 && typeof EMPLEADOS_INICIALES !== 'undefined') {
    var hoy = Utilities.formatDate(new Date(), zona_(), 'yyyy-MM-dd');
    agregarVarios_('Empleados', EMPLEADOS_INICIALES.map(function (e) { return { codigo: e[0], nombre: e[1], activo: 'Sí', alta: hoy }; }));
  }

  if (!props.getProperty('ESTACION')) props.setProperty('ESTACION', ESTACION_INICIAL);
  ['ADMIN_KEY', 'PANTALLA_KEY', 'QR_SECRET'].forEach(function (k) {
    if (!props.getProperty(k)) props.setProperty(k, Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8));
  });
  if (!props.getProperty('SELFIES_FOLDER_ID')) props.setProperty('SELFIES_FOLDER_ID', DriveApp.createFolder('Asistencia QR - Selfies').getId());
  if (!props.getProperty('ARCHIVO_FOLDER_ID')) props.setProperty('ARCHIVO_FOLDER_ID', DriveApp.createFolder('Asistencia QR - Meses cerrados').getId());

  console.log('Listo. Claves (guardalas en un lugar seguro):');
  console.log('ADMIN_KEY (portal del encargado): ' + props.getProperty('ADMIN_KEY'));
  console.log('PANTALLA_KEY (pantalla del QR): ' + props.getProperty('PANTALLA_KEY'));
}
