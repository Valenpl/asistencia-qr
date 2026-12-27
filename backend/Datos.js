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
  Registros: ['id', 'fechaHora', 'fecha', 'hora', 'codigoEmpleado', 'nombre', 'turno', 'entradaEsperada', 'diferenciaMin', 'estado', 'tarea', 'selfieId', 'dispositivoId', 'origen', 'nota', 'revision', 'distanciaM'],
  Importaciones: ['fechaHora', 'mes', 'anio', 'empleados', 'asignaciones', 'errores'],
  // Totales por empleado de cada mes cerrado: el panel anual sigue andando después de limpiar la planilla.
  Justificaciones: ['fecha', 'codigoEmpleado', 'nombre', 'motivo', 'detalle', 'certificado', 'cargado'],
  // Intentos de fichar rechazados por estar lejos de la estación. Solo de estos rechazados se guarda
  // dónde estaba el celular (lat/lon y la dirección aproximada); de los fichajes válidos, solo la distancia.
  Intentos: ['fechaHora', 'fecha', 'hora', 'codigoEmpleado', 'nombre', 'distanciaM', 'precisionM', 'lat', 'lon', 'direccion', 'tipo'],
  // Fichajes de salida. fechaTurno = día en que empezó el turno (el TN que sale a las 06:00 es del día anterior).
  Salidas: ['id', 'fechaHora', 'fecha', 'hora', 'codigoEmpleado', 'nombre', 'turno', 'fechaTurno', 'salidaEsperada', 'diferenciaMin', 'estado', 'selfieId', 'dispositivoId', 'origen', 'nota', 'distanciaM'],
  // Francos que se le sacaron a alguien (trabajó en su franco) y hay que devolverle.
  Francos: ['id', 'fecha', 'codigoEmpleado', 'nombre', 'origen', 'nota', 'estado', 'devuelto', 'creado'],
  // Anuncios que ven los empleados al fichar la entrada, con fecha desde/hasta.
  Anuncios: ['id', 'texto', 'tipo', 'desde', 'hasta', 'creado', 'auto'],
  Cambios: ['fechaHora', 'fecha', 'codigoEmpleado', 'nombre', 'antes', 'ahora', 'motivo'],
  // Lo que se borra a mano desde el portal queda anotado acá.
  Auditoria: ['fechaHora', 'accion', 'detalle'],
  Historico: ['mes', 'codigo', 'nombre', 'diasConTurno', 'temprano', 'aHorario', 'tarde', 'faltas', 'sinTurno', 'minutosTarde', 'justificadas']
};

// Hojas que cambian poco: se guardan unos minutos en la caché de Apps Script para no leer la planilla en cada consulta.
var HOJAS_EN_CACHE = { Empleados: true, Turnos: true };
var CACHE_SEG = 600;

function claveCache_(nombre) { return 'hoja:' + nombre; }

// Lecturas ya hechas en esta misma consulta (se vacía al empezar cada doPost y al escribir).
var LEIDAS_ = {};

function olvidarCache_(nombre) {
  delete LEIDAS_[nombre];
  if (HOJAS_EN_CACHE[nombre]) CacheService.getScriptCache().remove(claveCache_(nombre));
}

/** Si alguien edita la planilla a mano, se descarta la caché para que el portal muestre el cambio enseguida. */
function onEdit(e) {
  var nombre = e && e.range ? e.range.getSheet().getName() : '';
  if (HOJAS_EN_CACHE[nombre]) olvidarCache_(nombre);
}

var LIBRO_ = null;
function libro_() {
  if (LIBRO_) return LIBRO_;
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  LIBRO_ = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActive();
  return LIBRO_;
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
  // Columnas agregadas en versiones nuevas: se completa el encabezado
  if (HOJAS[nombre] && h.getLastColumn() < HOJAS[nombre].length) h.getRange(1, 1, 1, HOJAS[nombre].length).setValues([HOJAS[nombre]]).setFontWeight('bold');
  return h;
}

/** Devuelve las filas como objetos. Agrega _fila (número de fila en la hoja). */
function leer_(nombre) {
  if (!LEIDAS_[nombre]) {
    var filas = leerConCache_(nombre);
    // Los turnos anteriores a la fecha de arranque del sistema no cuentan (ni faltas, ni avisos, ni panel).
    var arranque = nombre === 'Cronograma' ? fechaArranque_() : '';
    if (arranque) filas = filas.filter(function (a) { return a.fecha >= arranque; });
    LEIDAS_[nombre] = filas;
  }
  return LEIDAS_[nombre];
}

/** Fecha (AAAA-MM-DD) desde la que el sistema está en uso. Vacía = sin límite. */
function fechaArranque_() {
  var f = PropertiesService.getScriptProperties().getProperty('FECHA_ARRANQUE') || '';
  return /^\d{4}-\d{2}-\d{2}$/.test(f) ? f : '';
}

function leerConCache_(nombre) {
  if (HOJAS_EN_CACHE[nombre]) {
    var cache = CacheService.getScriptCache();
    var guardado = cache.get(claveCache_(nombre));
    if (guardado) return JSON.parse(guardado);
    var filas = leerHoja_(nombre);
    try { cache.put(claveCache_(nombre), JSON.stringify(filas), CACHE_SEG); } catch (err) { /* más de 100 KB: se lee siempre de la planilla */ }
    return filas;
  }
  return leerHoja_(nombre);
}

function leerHoja_(nombre) {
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
  olvidarCache_(nombre);
  hoja_(nombre).appendRow(filaDe_(nombre, obj));
}

function agregarVarios_(nombre, objs) {
  if (!objs.length) return;
  olvidarCache_(nombre);
  var h = hoja_(nombre);
  var filas = objs.map(function (o) { return filaDe_(nombre, o); });
  h.getRange(h.getLastRow() + 1, 1, filas.length, HOJAS[nombre].length).setValues(filas);
}

function actualizar_(nombre, fila, cambios) {
  olvidarCache_(nombre);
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
  olvidarCache_(nombre);
  var filas = leerHoja_(nombre).filter(condicion).map(function (o) { return o._fila; }).sort(function (a, b) { return b - a; });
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

/** fresco = true lee la planilla sin caché: usarlo siempre que después se escribe en esa fila. */
function empleado_(codigo, fresco) {
  var c = String(codigo).trim().toUpperCase();
  return (fresco ? leerHoja_('Empleados') : leer_('Empleados')).filter(function (e) { return e.codigo.toUpperCase() === c; })[0] || null;
}

function asignacion_(codigoEmpleado, fecha) {
  var c = String(codigoEmpleado).toUpperCase();
  return leer_('Cronograma').filter(function (a) { return a.fecha === fecha && a.codigoEmpleado.toUpperCase() === c; })[0] || null;
}
