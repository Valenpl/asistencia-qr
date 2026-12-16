/**
 * Datos.js — lectura y escritura en la planilla.
 * Cada hoja tiene encabezados en la fila 1. Todo se guarda como texto
 * (con apóstrofo) para que Sheets no convierta "06:00" o "3" en otra cosa.
 */

var HOJAS = {
  Empleados: ['codigo', 'nombre', 'activo', 'pinHash', 'email', 'telefono', 'alta'],
  Turnos: ['codigo', 'nombre', 'entrada', 'salida', 'tarea', 'ficha'],
  Cronograma: ['fecha', 'codigoEmpleado', 'nombre', 'valor', 'turno', 'entrada', 'salida', 'tarea', 'ficha', 'importado'],
  Dispositivos: ['id', 'tokenHash', 'codigoEmpleado', 'nombre', 'descripcion', 'estado', 'creado', 'aprobado'],
  Registros: ['id', 'fechaHora', 'fecha', 'hora', 'codigoEmpleado', 'nombre', 'turno', 'entradaEsperada', 'diferenciaMin', 'estado', 'tarea', 'selfieId', 'dispositivoId', 'origen', 'nota'],
  Importaciones: ['fechaHora', 'mes', 'anio', 'empleados', 'asignaciones', 'errores'],
  // Totales por empleado de cada mes cerrado: el panel anual sigue andando después de limpiar la planilla.
  Historico: ['mes', 'codigo', 'nombre', 'diasConTurno', 'temprano', 'aHorario', 'tarde', 'faltas', 'sinTurno', 'minutosTarde']
};

function libro_() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActive();
}

function hoja_(nombre) {
  var libro = libro_();
  var h = libro.getSheetByName(nombre);
  if (!h && HOJAS[nombre]) {
    // Hojas agregadas en versiones nuevas: se crean solas, sin volver a correr setup().
    h = libro.insertSheet(nombre);
    h.getRange(1, 1, 1, HOJAS[nombre].length).setValues([HOJAS[nombre]]).setFontWeight('bold');
    h.setFrozenRows(1);
  }
  if (!h) throw new Error('Falta la hoja "' + nombre + '". Corré setup().');
  return h;
}

/** Devuelve las filas como objetos. Agrega _fila (número de fila en la hoja). */
function leer_(nombre) {
  var h = hoja_(nombre);
  var valores = h.getDataRange().getValues();
  var cols = HOJAS[nombre];
  var out = [];
  for (var i = 1; i < valores.length; i++) {
    var o = { _fila: i + 1 };
    var vacia = true;
    for (var j = 0; j < cols.length; j++) {
      var v = valores[i][j];
      o[cols[j]] = v === null || v === undefined ? '' : String(v);
      if (o[cols[j]] !== '') vacia = false;
    }
    if (!vacia) out.push(o);
  }
  return out;
}

function comoTexto_(v) {
  if (v === null || v === undefined || v === '') return '';
  return "'" + String(v);
}

function filaDe_(nombre, obj) {
  return HOJAS[nombre].map(function (c) { return comoTexto_(obj[c]); });
}

function agregar_(nombre, obj) {
  hoja_(nombre).appendRow(filaDe_(nombre, obj));
}

function agregarVarios_(nombre, objs) {
  if (!objs.length) return;
  var h = hoja_(nombre);
  var filas = objs.map(function (o) { return filaDe_(nombre, o); });
  h.getRange(h.getLastRow() + 1, 1, filas.length, HOJAS[nombre].length).setValues(filas);
}

function actualizar_(nombre, fila, cambios) {
  var h = hoja_(nombre);
  var cols = HOJAS[nombre];
  Object.keys(cambios).forEach(function (k) {
    var j = cols.indexOf(k);
    if (j >= 0) h.getRange(fila, j + 1).setValue(comoTexto_(cambios[k]));
  });
}

/** Borra las filas que cumplen la condición (de abajo hacia arriba, en bloques contiguos). */
function borrarDonde_(nombre, condicion) {
  var h = hoja_(nombre);
  var filas = leer_(nombre).filter(condicion).map(function (o) { return o._fila; }).sort(function (a, b) { return b - a; });
  var i = 0;
  while (i < filas.length) {
    var fin = filas[i], ini = fin;
    while (i + 1 < filas.length && filas[i + 1] === ini - 1) { i++; ini = filas[i]; }
    h.deleteRows(ini, fin - ini + 1);
    i++;
  }
  return filas.length;
}

function turnos_() {
  var lista = leer_('Turnos');
  return mapaTurnos(lista.length ? lista : TURNOS_DEFAULT);
}

function empleado_(codigo) {
  var c = String(codigo).trim().toUpperCase();
  return leer_('Empleados').filter(function (e) { return e.codigo.toUpperCase() === c; })[0] || null;
}

function asignacion_(codigoEmpleado, fecha) {
  var c = String(codigoEmpleado).toUpperCase();
  return leer_('Cronograma').filter(function (a) { return a.fecha === fecha && a.codigoEmpleado.toUpperCase() === c; })[0] || null;
}
