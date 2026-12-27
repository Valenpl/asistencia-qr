/**
 * Ubicacion.js — fichaje en 3 pasos contra el fraude de "me mandaron la foto del QR":
 *   1. reclamarQr: el QR se valida apenas se escanea y el celular recibe un ticket
 *      de un solo uso, atado a ese celular, que dura TICKET_SEG.
 *   2. verificarUbicacion: el celular manda su ubicación; el servidor calcula la distancia
 *      a la estación. Si está lejos el ticket se quema y queda anotado en "Intentos".
 *   3. fichar (Api.js) con el ticket + la selfie. La hora que vale es la de este paso.
 * De los fichajes válidos solo se guarda la distancia en metros. De los intentos rechazados por estar
 * lejos se guarda además dónde estaba el celular (lat/lon y dirección aproximada) para que el encargado lo vea.
 */

var TICKET_SEG = 120;
var RADIOS_PERMITIDOS = [50, 75, 100, 150, 200, 300];

function configUbicacion_() {
  var p = PropertiesService.getScriptProperties();
  var lat = parseFloat(p.getProperty('ESTACION_LAT')), lon = parseFloat(p.getProperty('ESTACION_LON'));
  var activa = p.getProperty('UBICACION_ACTIVA') === 'true' && !isNaN(lat) && !isNaN(lon);
  return { activa: activa, lat: isNaN(lat) ? null : lat, lon: isNaN(lon) ? null : lon, radio: parseInt(p.getProperty('ESTACION_RADIO'), 10) || 100 };
}

/** Distancia en metros entre dos puntos (fórmula de haversine). */
function distanciaMetros(lat1, lon1, lat2, lon2) {
  var R = 6371000, rad = Math.PI / 180;
  var dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
  var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Decide con la distancia y el margen de error del GPS (precisión, en metros):
 *   dentro:     distancia + margen ≤ radio (aun en el peor caso está adentro)
 *   lejos:      distancia − margen > radio (aun en el mejor caso está afuera)
 *   impreciso:  todo lo del medio
 */
function evaluarUbicacion(distancia, precision, radio) {
  if (distancia + precision <= radio) return 'dentro';
  if (distancia - precision > radio) return 'lejos';
  return 'impreciso';
}

function claveTicket_(id) { return 'ticket:' + id; }

function leerTicket_(id) {
  if (!id) return null;
  var s = CacheService.getScriptCache().get(claveTicket_(id));
  return s ? JSON.parse(s) : null;
}

function guardarTicket_(id, t, segundos) {
  CacheService.getScriptCache().put(claveTicket_(id), JSON.stringify(t), Math.max(1, segundos));
}

function quemarTicket_(id) { CacheService.getScriptCache().remove(claveTicket_(id)); }

/** Celular aprobado + empleado activo. Devuelve { d, emp } o { error }. Qué fichó ya (entrada/salida) se valida en fichar. */
function puedeFichar_(token, t) {
  var d = dispositivoPorToken_(token);
  if (!d) return { error: 'Este celular no está vinculado.', estado: 'sinVincular' };
  if (d.estado !== 'aprobado') return { error: d.estado === 'pendiente' ? 'Tu celular todavía no fue aprobado por el encargado.' : 'Este celular fue dado de baja.', estado: d.estado, nombre: d.nombre };
  var emp = empleado_(d.codigoEmpleado);
  if (!emp || emp.activo === 'No') return { error: 'Estás dado de baja en el sistema. Hablá con el encargado.', estado: 'baja' };
  return { d: d, emp: emp };
}

/** Paso 1: { token, w, t } del QR → ticket. */
function accionReclamarQr_(req) {
  var t = ahora_();
  var p = puedeFichar_(req.token, t);
  if (p.error) return { ok: false, error: p.error, estado: p.estado, nombre: p.nombre };
  var qr = validarQr(req.t, req.w, prop_('ESTACION'), prop_('QR_SECRET'), t.ms, hmacGas_);
  if (!qr.ok) return { ok: false, error: qr.motivo, motivo: 'qr' };
  var u = configUbicacion_();
  var id = Utilities.getUuid().replace(/-/g, '');
  guardarTicket_(id, { dispositivoId: p.d.id, vence: t.ms + TICKET_SEG * 1000, ubicacionOk: !u.activa, distanciaM: '' }, TICKET_SEG);
  marcarActividad_();
  var s = situacionHoy_(p.d.codigoEmpleado, t);
  return { ok: true, ticket: id, venceEnMs: TICKET_SEG * 1000, pideUbicacion: u.activa, nombre: p.d.nombre,
    sugerido: s.sugerido, entradaHoy: s.entradaHoy, salidaHecha: s.salidaHecha };
}

/** Ticket vigente y del mismo celular. Devuelve { tk, d } o { error, motivo }. */
function ticketDe_(req) {
  var tk = leerTicket_(req.ticket);
  if (!tk || tk.vence < Date.now()) return { error: 'Se terminó el tiempo. Escaneá el QR de nuevo.', motivo: 'ticket' };
  var d = dispositivoPorToken_(req.token);
  if (!d || d.id !== tk.dispositivoId) return { error: 'Este ticket no es de este celular. Escaneá el QR de nuevo.', motivo: 'ticket' };
  return { tk: tk, d: d };
}

/** Paso 2: { token, ticket, lat, lon, precision }. */
function accionVerificarUbicacion_(req) {
  var x = ticketDe_(req);
  if (x.error) return { ok: false, error: x.error, motivo: x.motivo };
  var u = configUbicacion_();
  if (!u.activa) { x.tk.ubicacionOk = true; guardarTicket_(req.ticket, x.tk, Math.ceil((x.tk.vence - Date.now()) / 1000)); return { ok: true, resultado: 'dentro' }; }
  var lat = parseFloat(req.lat), lon = parseFloat(req.lon), prec = parseFloat(req.precision);
  if (isNaN(lat) || isNaN(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return { ok: false, motivo: 'sinUbicacion', error: 'No llegó la ubicación del celular.' };
  if (isNaN(prec) || prec < 0) prec = 9999;
  var dist = distanciaMetros(lat, lon, u.lat, u.lon);
  var res = evaluarUbicacion(dist, prec, u.radio);
  var distR = Math.round(dist), precR = Math.round(prec);
  if (res === 'lejos') {
    quemarTicket_(req.ticket);
    var t = ahora_();
    agregar_('Intentos', { fechaHora: t.fechaHora, fecha: t.fecha, hora: t.hora, codigoEmpleado: x.d.codigoEmpleado, nombre: x.d.nombre, distanciaM: distR, precisionM: precR,
      lat: lat.toFixed(5), lon: lon.toFixed(5), direccion: direccionDe_(lat, lon), tipo: req.tipo === 'salida' ? 'Salida' : (req.tipo === 'entrada' ? 'Entrada' : '') });
    return { ok: false, motivo: 'lejos', distanciaM: distR, radio: u.radio, error: 'Tenés que estar en la estación.' };
  }
  if (res === 'impreciso') return { ok: false, motivo: 'impreciso', precisionM: precR, distanciaM: distR, radio: u.radio, error: 'No pudimos ubicarte bien.' };
  x.tk.ubicacionOk = true; x.tk.distanciaM = distR;
  guardarTicket_(req.ticket, x.tk, Math.ceil((x.tk.vence - Date.now()) / 1000));
  return { ok: true, resultado: 'dentro', distanciaM: distR };
}

/** Intentos rechazados de un día, con lo que pasó después. */
function intentosDelDia_(fecha) {
  var regs = {};
  leer_('Registros').forEach(function (r) { if (r.fecha === fecha) regs[r.codigoEmpleado.toUpperCase()] = r; });
  return leer_('Intentos').filter(function (i) { return i.fecha === fecha; }).map(function (i) {
    var r = regs[i.codigoEmpleado.toUpperCase()];
    return { hora: i.hora, codigo: i.codigoEmpleado, nombre: i.nombre, distanciaM: i.distanciaM, precisionM: i.precisionM,
      lat: i.lat, lon: i.lon, direccion: i.direccion, tipo: i.tipo,
      despues: r && r.hora >= i.hora ? { hora: r.hora, distanciaM: r.distanciaM, origen: r.origen } : null };
  }).sort(function (a, b) { return a.hora < b.hora ? 1 : -1; });
}

/** Portal: ver o guardar la ubicación de la estación. { guardar?, lat, lon, radio, activa } */
function accionUbicacion_(req) {
  var p = PropertiesService.getScriptProperties();
  if (req.guardar) {
    var lat = parseFloat(req.lat), lon = parseFloat(req.lon);
    var radio = parseInt(req.radio, 10);
    if (RADIOS_PERMITIDOS.indexOf(radio) < 0) radio = 100;
    if (req.activa) {
      if (isNaN(lat) || isNaN(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return { ok: false, error: 'Primero tomá la ubicación de la estación.' };
    }
    if (!isNaN(lat) && !isNaN(lon)) { p.setProperty('ESTACION_LAT', String(lat)); p.setProperty('ESTACION_LON', String(lon)); }
    p.setProperty('ESTACION_RADIO', String(radio));
    p.setProperty('UBICACION_ACTIVA', req.activa ? 'true' : 'false');
  }
  var u = configUbicacion_();
  u.ok = true; u.radios = RADIOS_PERMITIDOS;
  return u;
}
