/**
 * Api.js — punto de entrada de la web app (Implementar > Aplicación web).
 * Todas las llamadas son POST con un JSON { accion, ...datos }.
 * Las páginas mandan Content-Type text/plain para evitar el preflight de CORS.
 */

var ACCIONES_PUBLICAS = {
  qr: accionQr_,
  vincular: accionVincular_,
  estadoDispositivo: accionEstadoDispositivo_,
  fichar: accionFichar_,
  pulso: accionPulso_,
  reclamarQr: function (r) { return accionReclamarQr_(r); },
  verificarUbicacion: function (r) { return accionVerificarUbicacion_(r); },
  // Las de Mejoras.js van envueltas: en Apps Script el orden de carga de los archivos no está garantizado.
  misLlegadas: function (r) { return accionMisLlegadas_(r); }
};

var ACCIONES_ADMIN = {
  pendientes: accionPendientes_,
  aprobar: accionAprobar_,
  rechazar: accionRechazar_,
  panel: accionPanel_,
  inicio: accionInicio_,
  celulares: accionCelulares_,
  justificar: function (r) { return accionJustificar_(r); },
  quitarJustificacion: function (r) { return accionQuitarJustificacion_(r); },
  cambiarTurno: function (r) { return accionCambiarTurno_(r); },
  cambios: function (r) { return accionCambios_(r); },
  turnoDe: function (r) { return accionTurnoDe_(r); },
  selfiesDia: function (r) { return accionSelfiesDia_(r); },
  marcarRevision: function (r) { return accionMarcarRevision_(r); },
  avisos: function (r) { return accionAvisos_(r); },
  avisoPrueba: function (r) { return accionAvisoPrueba_(r); },
  ubicacion: function (r) { return accionUbicacion_(r); },
  arranque: function (r) { return accionArranque_(r); },
  manuales: function (r) { return accionManuales_(r); },
  borrarManual: function (r) { return accionBorrarManual_(r); },
  mesEmpleado: function (r) { return accionMesEmpleado_(r); },
  previaCierre: function (r) { return accionPreviaCierre_(r); },
  presentismo: function (r) { return accionPresentismo_(r); },
  francos: function (r) { return accionFrancos_(r); },
  anuncios: function (r) { return accionAnuncios_(r); },
  semanal: function (r) { return accionSemanal_(r); },
  semanalPrueba: function (r) { return accionSemanalPrueba_(r); },
  empleados: accionEmpleados_,
  altaEmpleado: accionAltaEmpleado_,
  importarCronograma: accionImportarCronograma_,
  dia: accionDia_,
  resumenMes: accionResumenMes_,
  cargaManual: accionCargaManual_,
  cerrarMes: accionCerrarMes_,
  selfie: accionSelfie_
};

function doGet() {
  return json_({ ok: true, sistema: 'asistencia-qr', estacion: prop_('ESTACION') });
}

function doPost(e) {
  LEIDAS_ = {};
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var accion = req.accion;
    if (ACCIONES_PUBLICAS[accion]) return json_(ACCIONES_PUBLICAS[accion](req));
    if (ACCIONES_ADMIN[accion]) {
      if (!req.adminKey || req.adminKey !== prop_('ADMIN_KEY')) return json_({ ok: false, error: 'Clave de administrador incorrecta.' });
      return json_(ACCIONES_ADMIN[accion](req));
    }
    return json_({ ok: false, error: 'Acción desconocida.' });
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    return json_({ ok: false, error: 'Error interno: ' + (err && err.message ? err.message : err) });
  }
}

// ---------- Utilidades

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function prop_(clave) {
  return PropertiesService.getScriptProperties().getProperty(clave) || '';
}

function zona_() {
  return Session.getScriptTimeZone() || 'America/Argentina/Buenos_Aires';
}

function ahora_() {
  var d = new Date();
  return {
    ms: d.getTime(),
    fecha: Utilities.formatDate(d, zona_(), 'yyyy-MM-dd'),
    hora: Utilities.formatDate(d, zona_(), 'HH:mm'),
    fechaHora: Utilities.formatDate(d, zona_(), 'yyyy-MM-dd HH:mm:ss')
  };
}

function hmacGas_(clave, texto) {
  return Utilities.computeHmacSha256Signature(texto, clave);
}

function hash_(texto) {
  return base64Url(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, texto, Utilities.Charset.UTF_8));
}

function hashPin_(codigo, pin) {
  return hash_(prop_('QR_SECRET') + '|pin|' + String(codigo).toUpperCase() + '|' + pin);
}

function dispositivoPorToken_(token) {
  if (!token) return null;
  var h = hash_(String(token));
  return leer_('Dispositivos').filter(function (d) { return d.tokenHash === h; })[0] || null;
}

function conLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

// ---------- Pantalla de la estación

/** La pantalla pide el QR vigente cada pocos segundos con su clave. */
function accionQr_(req) {
  if (!req.pantallaKey || req.pantallaKey !== prop_('PANTALLA_KEY')) return { ok: false, error: 'Pantalla no autorizada.' };
  var ms = Date.now();
  var v = ventanaQr(ms);
  var estacion = prop_('ESTACION');
  var vence = (v + 1) * VENTANA_QR_SEG * 1000;
  var p = pulsoPantalla_();
  return { ok: true, estacion: estacion, w: v, t: tokenQr(prop_('QR_SECRET'), estacion, v, hmacGas_), venceEnMs: vence - ms, ahoraMs: ms,
    actividad: p.actividad, ultimoFichaje: p.ultimoFichaje, ultimoTipo: p.ultimoTipo };
}

/**
 * La pantalla del QR muestra "Entrada registrada" cuando alguien termina de fichar.
 * Para no consultar todo el tiempo, solo pregunta seguido mientras hay alguien a mitad de fichaje
 * (escaneó el QR en los últimos 3 minutos). No devuelve nombres.
 */
function pulsoPantalla_() {
  var c = CacheService.getScriptCache();
  return { actividad: !!c.get('pantalla:actividad'), ultimoFichaje: parseInt(c.get('pantalla:ultimo') || '0', 10), ultimoTipo: c.get('pantalla:tipo') || 'entrada' };
}
function marcarActividad_() { CacheService.getScriptCache().put('pantalla:actividad', '1', 180); }
function accionPulso_(req) {
  if (!req.pantallaKey || req.pantallaKey !== prop_('PANTALLA_KEY')) return { ok: false, error: 'Pantalla no autorizada.' };
  var p = pulsoPantalla_();
  return { ok: true, actividad: p.actividad, ultimoFichaje: p.ultimoFichaje, ultimoTipo: p.ultimoTipo, ahoraMs: Date.now() };
}

// ---------- Empleado

var MAX_INTENTOS_PIN = 5;   // después se bloquea 15 minutos para ese código

function accionVincular_(req) {
  return conLock_(function () {
    var emp = empleado_(req.codigo, true);
    if (!emp || emp.activo === 'No') return { ok: false, error: 'No encontramos ese código de empleado.' };
    if (!pinValido(req.pin)) return { ok: false, error: 'El PIN tiene que ser de 4 números.' };
    var cache = CacheService.getScriptCache(), claveIntentos = 'pin:' + emp.codigo.toUpperCase();
    var intentos = parseInt(cache.get(claveIntentos), 10) || 0;
    if (intentos >= MAX_INTENTOS_PIN) return { ok: false, error: 'Demasiados intentos con PIN incorrecto. Probá de nuevo en 15 minutos o pedile al encargado que reinicie el PIN.' };
    var ph = hashPin_(emp.codigo, req.pin);
    if (!emp.pinHash) {
      actualizar_('Empleados', emp._fila, { pinHash: ph });
    } else if (emp.pinHash !== ph) {
      cache.put(claveIntentos, String(intentos + 1), 900);
      return { ok: false, error: 'PIN incorrecto. Si no lo recordás, pedile al encargado que lo reinicie.' };
    }
    cache.remove(claveIntentos);
    var token = Utilities.getUuid() + Utilities.getUuid();
    var t = ahora_();
    agregar_('Dispositivos', {
      id: Utilities.getUuid().slice(0, 8), tokenHash: hash_(token), codigoEmpleado: emp.codigo, nombre: emp.nombre,
      descripcion: String(req.descripcion || '').slice(0, 120), estado: 'pendiente', creado: t.fechaHora, aprobado: ''
    });
    return { ok: true, token: token, estado: 'pendiente', nombre: emp.nombre };
  });
}

function accionEstadoDispositivo_(req) {
  var d = dispositivoPorToken_(req.token);
  if (!d) return { ok: false, error: 'Este celular no está vinculado.' };
  var emp = empleado_(d.codigoEmpleado);
  if (!emp || emp.activo === 'No') return { ok: true, estado: 'baja', nombre: d.nombre, codigo: d.codigoEmpleado };
  var res = { ok: true, estado: d.estado, nombre: d.nombre, codigo: d.codigoEmpleado };
  if (d.estado === 'aprobado') { res.proximoTurno = proximoTurno_(d.codigoEmpleado); res.presentismo = presentismoDe_(d.codigoEmpleado); }
  return res;
}

/** Turno de hoy si todavía no fichó, si no el próximo día con turno. */
function proximoTurno_(codigo) {
  var t = ahora_();
  var c = String(codigo).toUpperCase();
  var yaFicho = leer_('Registros').some(function (r) { return r.fecha === t.fecha && r.codigoEmpleado.toUpperCase() === c; });
  var futuras = leer_('Cronograma').filter(function (a) {
    return a.codigoEmpleado.toUpperCase() === c && a.ficha === 'true' && (a.fecha > t.fecha || (a.fecha === t.fecha && !yaFicho));
  }).sort(function (a, b) { return a.fecha < b.fecha ? -1 : 1; });
  var a = futuras[0];
  return a ? { fecha: a.fecha, entrada: a.entrada, presentarse: horaPresentarse(a.entrada), salida: a.salida, turno: a.turno, valor: a.valor, tarea: a.tarea } : null;
}

/**
 * Fichar. Camino normal: { token, ticket, selfie } después de reclamarQr y verificarUbicacion (Ubicacion.js).
 * Camino viejo { token, w, t, selfie }: solo mientras el control de ubicación está apagado.
 */
function accionFichar_(req) {
  if (req.ticket) return accionFicharConTicket_(req);
  if (configUbicacion_().activa) return { ok: false, error: 'Actualizá la página y escaneá el QR de nuevo.', motivo: 'ticket' };
  return conLock_(function () {
    var d = dispositivoPorToken_(req.token);
    if (!d) return { ok: false, error: 'Este celular no está vinculado.' };
    if (d.estado !== 'aprobado') return { ok: false, error: d.estado === 'pendiente' ? 'Tu celular todavía no fue aprobado por el encargado.' : 'Este celular fue dado de baja.' };
    var emp = empleado_(d.codigoEmpleado);
    if (!emp || emp.activo === 'No') return { ok: false, error: 'Estás dado de baja en el sistema. Hablá con el encargado.' };

    var t = ahora_();
    var qr = validarQr(req.t, req.w, prop_('ESTACION'), prop_('QR_SECRET'), t.ms, hmacGas_);
    if (!qr.ok) return { ok: false, error: qr.motivo };

    var previo = leer_('Registros').filter(function (r) { return r.fecha === t.fecha && r.codigoEmpleado.toUpperCase() === d.codigoEmpleado.toUpperCase(); })[0];
    if (previo) return { ok: false, error: 'Ya registraste tu entrada hoy a las ' + previo.hora + '.' };

    if (!req.selfie) return { ok: false, error: 'Falta la selfie.' };
    var selfieId = guardarSelfie_(req.selfie, d.codigoEmpleado, t);

    var reg = registrarEntrada_(d.codigoEmpleado, d.nombre, t.fecha, t.hora, t.fechaHora, 'qr', '', selfieId, d.id);
    return { ok: true, registro: reg };
  });
}

function accionFicharConTicket_(req) {
  return conLock_(function () {
    var x = ticketDe_(req);
    if (x.error) return { ok: false, error: x.error, motivo: x.motivo };
    if (!x.tk.ubicacionOk) return { ok: false, error: 'Falta confirmar tu ubicación.', motivo: 'ubicacion' };
    var t = ahora_();   // la hora que vale es la de este momento, no la del escaneo
    var p = puedeFichar_(req.token, t);
    if (p.error) { quemarTicket_(req.ticket); return { ok: false, error: p.error }; }
    var salida = req.tipo === 'salida', cod = p.d.codigoEmpleado;
    if (salida) {
      var ts = turnoParaSalida_(cod, t);
      if (ts && ts.salida) { quemarTicket_(req.ticket); return { ok: false, error: 'Ya registraste tu salida a las ' + ts.salida.hora + '.', estado: 'yaFicho' }; }
    } else {
      var previo = leer_('Registros').filter(function (r) { return r.fecha === t.fecha && mismo_(r.codigoEmpleado, cod); })[0];
      if (previo) { quemarTicket_(req.ticket); return { ok: false, error: 'Ya registraste tu entrada hoy a las ' + previo.hora + '.', estado: 'yaFicho' }; }
    }
    if (!req.selfie) return { ok: false, error: 'Falta la selfie.', motivo: 'selfie' };
    var selfieId = guardarSelfie_(req.selfie, cod, t);
    quemarTicket_(req.ticket);
    if (salida) {
      var s = registrarSalida_(cod, p.d.nombre, t.fecha, t.hora, t.fechaHora, 'qr', '', selfieId, p.d.id, x.tk.distanciaM);
      return { ok: true, tipo: 'salida', registro: s };
    }
    var reg = registrarEntrada_(cod, p.d.nombre, t.fecha, t.hora, t.fechaHora, 'qr', '', selfieId, p.d.id, x.tk.distanciaM);
    // Al entrar ve los anuncios vigentes y cómo viene con el presentismo del mes.
    return { ok: true, tipo: 'entrada', registro: reg, anuncios: anunciosVigentes_(t.fecha), presentismo: presentismoDe_(cod) };
  });
}

function registrarEntrada_(codigo, nombre, fecha, hora, fechaHora, origen, nota, selfieId, dispositivoId, distanciaM) {
  var a = asignacion_(codigo, fecha);
  var reg = {
    id: Utilities.getUuid().slice(0, 8), fechaHora: fechaHora, fecha: fecha, hora: hora, codigoEmpleado: codigo, nombre: nombre,
    turno: '', entradaEsperada: '', diferenciaMin: '', estado: 'Sin turno asignado', tarea: '', selfieId: selfieId || '',
    dispositivoId: dispositivoId || '', origen: origen, nota: nota || '', distanciaM: distanciaM === undefined ? '' : distanciaM
  };
  if (a && a.ficha === 'true') {
    var e = estadoLlegada(a.entrada, hora);
    reg.turno = a.valor; reg.entradaEsperada = a.entrada; reg.diferenciaMin = e.diferenciaMin; reg.estado = e.estado; reg.tarea = a.tarea;
    reg.presentarse = horaPresentarse(a.entrada);
  } else if (a) {
    reg.turno = a.valor; reg.estado = 'Fichó en día libre';
  }
  agregar_('Registros', reg);
  if (origen === 'qr') { var cache = CacheService.getScriptCache(); cache.put('pantalla:ultimo', String(Date.now()), 600); cache.put('pantalla:tipo', 'entrada', 600); }
  return reg;
}

function guardarSelfie_(dataUrl, codigo, t) {
  var m = String(dataUrl).match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
  if (!m) throw new Error('Formato de selfie inválido');
  var bytes = Utilities.base64Decode(m[2]);
  if (bytes.length > 1500000) throw new Error('La selfie es demasiado grande');
  var raiz = DriveApp.getFolderById(prop_('SELFIES_FOLDER_ID'));
  var nombreCarpeta = t.fecha.slice(0, 7);
  var it = raiz.getFoldersByName(nombreCarpeta);
  var carpeta = it.hasNext() ? it.next() : raiz.createFolder(nombreCarpeta);
  var ext = m[1].split('/')[1];
  var archivo = carpeta.createFile(Utilities.newBlob(bytes, m[1], t.fecha + '_' + t.hora.replace(':', '') + '_' + codigo + '.' + ext));
  return archivo.getId();
}

// ---------- Encargado

function accionPendientes_() {
  return { ok: true, dispositivos: leer_('Dispositivos').filter(function (d) { return d.estado === 'pendiente'; }).map(sinInternos_) };
}

/** Celulares aprobados, para poder darlos de baja (celular perdido, cambio de equipo, empleado que se va). */
function accionCelulares_() {
  return { ok: true, dispositivos: leer_('Dispositivos').filter(function (d) { return d.estado === 'aprobado'; }).map(sinInternos_) };
}

/** Da de baja todos los celulares de un empleado. Devuelve cuántos. */
function bajaCelularesDe_(codigo) {
  var c = String(codigo).toUpperCase(), n = 0;
  leer_('Dispositivos').filter(function (d) { return d.codigoEmpleado.toUpperCase() === c && d.estado !== 'baja'; }).forEach(function (d) {
    actualizar_('Dispositivos', d._fila, { estado: 'baja' }); n++;
  });
  return n;
}

function accionAprobar_(req) { return cambiarEstadoDispositivo_(req.id, 'aprobado'); }
function accionRechazar_(req) { return cambiarEstadoDispositivo_(req.id, 'baja'); }

function cambiarEstadoDispositivo_(id, estado) {
  return conLock_(function () {
    var d = leer_('Dispositivos').filter(function (x) { return x.id === id; })[0];
    if (!d) return { ok: false, error: 'Dispositivo no encontrado.' };
    actualizar_('Dispositivos', d._fila, { estado: estado, aprobado: estado === 'aprobado' ? ahora_().fechaHora : d.aprobado });
    return { ok: true };
  });
}

function sinInternos_(o) {
  var c = {};
  Object.keys(o).forEach(function (k) { if (k !== '_fila' && k !== 'tokenHash' && k !== 'pinHash') c[k] = o[k]; });
  return c;
}

function accionEmpleados_() {
  return { ok: true, empleados: leer_('Empleados').map(function (e) { var c = sinInternos_(e); c.tienePin = !!e.pinHash; return c; }) };
}

function accionAltaEmpleado_(req) {
  return conLock_(function () {
    var codigo = String(req.codigo || '').trim().toUpperCase();
    var nombre = String(req.nombre || '').trim();
    if (!codigo || !nombre) return { ok: false, error: 'Faltan código o nombre.' };
    var e = empleado_(codigo, true);
    if (e) {
      var activo = req.activo || 'Sí';
      actualizar_('Empleados', e._fila, { nombre: nombre, activo: activo, pinHash: req.reiniciarPin ? '' : e.pinHash });
      // Reiniciar el PIN o dar de baja también desvincula sus celulares: el viejo deja de servir.
      var celulares = (req.reiniciarPin || activo === 'No') ? bajaCelularesDe_(codigo) : 0;
      if (req.reiniciarPin) CacheService.getScriptCache().remove('pin:' + codigo);
      return { ok: true, actualizado: true, celularesDadosDeBaja: celulares };
    }
    agregar_('Empleados', { codigo: codigo, nombre: nombre, activo: 'Sí', alta: ahora_().fecha });
    return { ok: true, creado: true };
  });
}

/** datos = { mes, anio, filas: [{ codigo, nombre, dias: [31 valores] }] } — el portal lee el Excel y manda esto. */
function accionImportarCronograma_(req) {
  return conLock_(function () {
    var datos = req.datos || {};
    var r = interpretarCronograma(datos, turnos_());
    var conocidos = {};
    leer_('Empleados').forEach(function (e) { conocidos[e.codigo.toUpperCase()] = e; });
    (datos.filas || []).forEach(function (f, i) {
      var c = String(f.codigo === null || f.codigo === undefined ? '' : f.codigo).trim().toUpperCase();
      if (c && !conocidos[c]) r.errores.push({ fila: i + 1, nombre: f.nombre || '', dia: null, valor: c, motivo: 'Ese código no está dado de alta' });
    });
    if (r.errores.length && !req.forzar) return { ok: false, errores: r.errores, asignacionesValidas: r.asignaciones.length };

    // Se reemplazan solo los días que trae el archivo (el mes entero o una quincena).
    var t = ahora_();
    var validas = r.asignaciones.filter(function (a) { return conocidos[a.codigoEmpleado]; });
    borrarDonde_('Cronograma', function (a) { return a.fecha >= r.desde && a.fecha <= r.hasta; });
    agregarVarios_('Cronograma', validas.map(function (a) {
      return { fecha: a.fecha, codigoEmpleado: a.codigoEmpleado, nombre: conocidos[a.codigoEmpleado].nombre, valor: a.valor, turno: a.turno,
        entrada: a.entrada, salida: a.salida, tarea: a.tarea, ficha: a.ficha ? 'true' : 'false', importado: t.fechaHora };
    }));
    agregar_('Importaciones', { fechaHora: t.fechaHora, mes: datos.mes, anio: datos.anio, empleados: (datos.filas || []).length, asignaciones: validas.length, errores: r.errores.length });
    var nombres = {};
    Object.keys(conocidos).forEach(function (k) { nombres[k] = conocidos[k].nombre; });
    var francos = francosPorImportacion_(validas, r.desde, r.hasta, nombres);
    LEIDAS_ = {};
    avisarCronogramaNuevo_(r.desde, r.hasta, (datos.filas || []).length, validas.length, francos);
    return { ok: true, asignaciones: validas.length, errores: r.errores, desde: r.desde, hasta: r.hasta, francos: francos };
  });
}

/** Llegadas de un día: quién tenía que venir, a qué hora llegó y quién falta. */
function accionDia_(req) {
  var t = ahora_();
  var fecha = req.fecha || t.fecha;
  var registros = leer_('Registros').filter(function (r) { return r.fecha === fecha; });
  var porCodigo = {};
  registros.forEach(function (r) { porCodigo[r.codigoEmpleado.toUpperCase()] = r; });
  var just = mapaJustificaciones_(), salidas = mapaSalidas_();
  var filas = leer_('Cronograma').filter(function (a) { return a.fecha === fecha && a.ficha === 'true'; }).map(function (a) {
    var r = porCodigo[a.codigoEmpleado.toUpperCase()];
    var j = just[a.codigoEmpleado.toUpperCase() + '|' + fecha];
    var estado;
    if (r) { estado = r.estado; delete porCodigo[a.codigoEmpleado.toUpperCase()]; }
    else if (j) estado = 'Justificada';
    else if (fecha < t.fecha) estado = 'No vino';
    else if (fecha === t.fecha && minutosDesde_(horaPresentarse(a.entrada), t.hora) >= TOLERANCIA_TARDE_MIN) estado = 'Sin fichar';
    else estado = 'Pendiente';
    var sal = salidas[a.codigoEmpleado.toUpperCase() + '|' + fecha];
    return { codigo: a.codigoEmpleado, nombre: a.nombre, turno: a.valor, tarea: a.tarea, entrada: a.entrada, presentarse: horaPresentarse(a.entrada),
      salida: a.salida, salidaFichada: r || sal ? estadoSalidaDe_(a, sal, t) : null,
      hora: r ? r.hora : '', diferenciaMin: r ? r.diferenciaMin : '', estado: estado, selfieId: r ? r.selfieId : '', origen: r ? r.origen : '',
      justificacion: !r && j ? { motivo: j.motivo, detalle: j.detalle, certificado: j.certificado } : null, revision: r ? r.revision : '', distanciaM: r ? r.distanciaM : '' };
  });
  Object.keys(porCodigo).forEach(function (k) {
    var r = porCodigo[k];
    var sal = salidas[k + '|' + fecha];
    filas.push({ codigo: r.codigoEmpleado, nombre: r.nombre, turno: r.turno, tarea: r.tarea, entrada: r.entradaEsperada, hora: r.hora,
      salidaFichada: sal ? { hora: sal.hora, estado: sal.estado, diferenciaMin: sal.diferenciaMin, origen: sal.origen } : null,
      diferenciaMin: r.diferenciaMin, estado: r.estado, selfieId: r.selfieId, origen: r.origen, revision: r.revision, distanciaM: r.distanciaM });
  });
  filas.sort(function (a, b) { return (a.entrada || '99') < (b.entrada || '99') ? -1 : (a.entrada === b.entrada ? (a.nombre < b.nombre ? -1 : 1) : 1); });
  return { ok: true, fecha: fecha, filas: filas, intentos: intentosDelDia_(fecha), ubicacionActiva: configUbicacion_().activa, arranque: fechaArranque_() };
}

function minutosDesde_(desde, hasta) {
  var p = desde.split(':'), q = hasta.split(':');
  return (parseInt(q[0], 10) * 60 + parseInt(q[1], 10)) - (parseInt(p[0], 10) * 60 + parseInt(p[1], 10));
}

/**
 * Totales por empleado entre dos fechas (AAAA-MM-DD, inclusive), con lo que hay en la planilla.
 * Faltas: días con turno ya pasados sin fichaje.
 */
function resumenRango_(desde, hasta) {
  var t = ahora_();
  var dentro = function (f) { return f >= desde && f <= hasta; };
  var regs = leer_('Registros').filter(function (r) { return dentro(r.fecha); });
  var asig = leer_('Cronograma').filter(function (a) { return dentro(a.fecha) && a.ficha === 'true'; });
  var res = {};
  function de(c, n) { var k = c.toUpperCase(); if (!res[k]) res[k] = nuevoResumen_(c, n); return res[k]; }
  var fichado = {};
  regs.forEach(function (r) {
    var x = de(r.codigoEmpleado, r.nombre);
    fichado[r.codigoEmpleado.toUpperCase() + '|' + r.fecha] = true;
    if (r.estado === 'Temprano') x.temprano++;
    else if (r.estado === 'A horario') x.aHorario++;
    else if (r.estado === 'Tarde') { x.tarde++; x.minutosTarde += parseInt(r.diferenciaMin, 10) || 0; }
    else x.sinTurno++;
  });
  var just = mapaJustificaciones_();
  asig.forEach(function (a) {
    var x = de(a.codigoEmpleado, a.nombre);
    var k = a.codigoEmpleado.toUpperCase() + '|' + a.fecha;
    if (a.fecha <= t.fecha) x.diasConTurno++;
    if (a.fecha <= t.fecha && !fichado[k] && just[k]) x.justificadas++;
    else if (a.fecha < t.fecha && !fichado[k]) x.faltas++;
  });
  return res;
}

function nuevoResumen_(codigo, nombre) {
  return { codigo: codigo, nombre: nombre, diasConTurno: 0, temprano: 0, aHorario: 0, tarde: 0, faltas: 0, sinTurno: 0, minutosTarde: 0, justificadas: 0 };
}

var CAMPOS_RESUMEN_ = ['diasConTurno', 'temprano', 'aHorario', 'tarde', 'faltas', 'sinTurno', 'minutosTarde', 'justificadas'];

/** Suma al resumen los meses ya cerrados (hoja Historico) cuyo AAAA-MM empiece con prefijo. */
function sumarHistorico_(res, prefijo) {
  leer_('Historico').filter(function (h) { return h.mes.indexOf(prefijo) === 0; }).forEach(function (h) {
    var k = h.codigo.toUpperCase();
    if (!res[k]) res[k] = nuevoResumen_(h.codigo, h.nombre);
    CAMPOS_RESUMEN_.forEach(function (c) { res[k][c] += parseInt(h[c], 10) || 0; });
  });
}

function listaResumen_(res) {
  var nombres = {};
  leer_('Empleados').forEach(function (e) { nombres[e.codigo.toUpperCase()] = e.nombre; });
  return Object.keys(res).map(function (k) {
    var x = res[k];
    if (nombres[k]) x.nombre = nombres[k];
    x.promedioTardeMin = x.tarde ? Math.round(x.minutosTarde / x.tarde) : 0;
    delete x.minutosTarde;
    return x;
  }).sort(function (a, b) { return a.nombre < b.nombre ? -1 : 1; });
}

/** Resumen por empleado del mes: días con turno, temprano, a horario, tarde, faltas y demora promedio. */
function accionResumenMes_(req) {
  var prefijo = fechaISO(parseInt(req.anio, 10), parseInt(req.mes, 10), 1).slice(0, 7);
  var res = resumenRango_(prefijo + '-01', prefijo + '-31');
  sumarHistorico_(res, prefijo);
  return { ok: true, mes: req.mes, anio: req.anio, empleados: listaResumen_(res) };
}

/** Todo lo que el portal necesita al abrir, en una sola consulta (Apps Script tarda en "despertar" en cada una). */
function accionInicio_(req) {
  return { ok: true, panel: accionPanel_(req), pendientes: accionPendientes_(), empleados: accionEmpleados_(),
    francosPendientes: leer_('Francos').filter(function (f) { return f.estado === 'Pendiente'; }).length };
}

/**
 * Panel general: totales y detalle por empleado de un día, un mes o un año.
 * req.periodo: 'dia' | 'mes' | 'anio'; req.fecha: AAAA-MM-DD dentro del período.
 */
function accionPanel_(req) {
  var t = ahora_();
  var fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(req.fecha || '')) ? req.fecha : t.fecha;
  var periodo = req.periodo === 'mes' || req.periodo === 'anio' ? req.periodo : 'dia';
  var prefijo = periodo === 'dia' ? fecha : (periodo === 'mes' ? fecha.slice(0, 7) : fecha.slice(0, 4));
  var desde = periodo === 'dia' ? fecha : prefijo + (periodo === 'mes' ? '-01' : '-01-01');
  var hasta = periodo === 'dia' ? fecha : prefijo + (periodo === 'mes' ? '-31' : '-12-31');
  var res = resumenRango_(desde, hasta);
  var serie = periodo === 'dia' ? [] : serieRango_(desde, hasta, periodo === 'mes' ? 10 : 7, periodo === 'anio' ? prefijo : '');
  if (periodo !== 'dia') sumarHistorico_(res, prefijo);
  var empleados = listaResumen_(res);
  var tot = { temprano: 0, aHorario: 0, tarde: 0, faltas: 0, sinTurno: 0, diasConTurno: 0, justificadas: 0 };
  empleados.forEach(function (e) { Object.keys(tot).forEach(function (c) { tot[c] += e[c]; }); });
  var pendientes = leer_('Dispositivos').filter(function (d) { return d.estado === 'pendiente'; }).length;
  var activos = leer_('Empleados').filter(function (e) { return e.activo !== 'No'; }).length;
  return { ok: true, periodo: periodo, fecha: fecha, desde: prefijo, totales: tot, empleados: empleados, serie: serie,
    celularesPendientes: pendientes, empleadosActivos: activos };
}

/**
 * Para el gráfico de tendencia: por día (largo 10) o por mes (largo 7) cuántos turnos hubo y cuántos llegaron a tiempo.
 * En el año suma también los meses ya cerrados (hoja Historico).
 */
function serieRango_(desde, hasta, largo, anioHistorico) {
  var t = ahora_(), por = {};
  var dentro = function (f) { return f >= desde && f <= hasta && f <= t.fecha; };
  var de = function (f) { var k = f.slice(0, largo); if (!por[k]) por[k] = { clave: k, aTiempo: 0, tarde: 0, faltas: 0 }; return por[k]; };
  var fichado = {}, just = mapaJustificaciones_();
  leer_('Registros').filter(function (r) { return dentro(r.fecha); }).forEach(function (r) {
    fichado[r.codigoEmpleado.toUpperCase() + '|' + r.fecha] = true;
    if (r.estado === 'Temprano' || r.estado === 'A horario') de(r.fecha).aTiempo++;
    else if (r.estado === 'Tarde') de(r.fecha).tarde++;
  });
  leer_('Cronograma').filter(function (a) { return dentro(a.fecha) && a.fecha < t.fecha && a.ficha === 'true'; }).forEach(function (a) {
    var k = a.codigoEmpleado.toUpperCase() + '|' + a.fecha;
    if (!fichado[k] && !just[k]) de(a.fecha).faltas++;
  });
  if (anioHistorico) leer_('Historico').filter(function (h) { return h.mes.indexOf(anioHistorico) === 0; }).forEach(function (h) {
    var x = de(h.mes + '-01');
    x.aTiempo += (parseInt(h.temprano, 10) || 0) + (parseInt(h.aHorario, 10) || 0); x.tarde += parseInt(h.tarde, 10) || 0; x.faltas += parseInt(h.faltas, 10) || 0;
  });
  return Object.keys(por).sort().map(function (k) { return por[k]; });
}

/**
 * Para quien no pudo fichar (sin celular, sin batería): queda marcado como manual.
 * tipo 'salida': fecha es el día del turno (el TN que sale 06:00 se carga con el día en que entró).
 */
function accionCargaManual_(req) {
  return conLock_(function () {
    var emp = empleado_(req.codigo);
    if (!emp) return { ok: false, error: 'Empleado no encontrado.' };
    var hora = normalizarHora(req.hora);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(req.fecha || '')) || !hora || hora === '24:00') return { ok: false, error: 'Fecha u hora inválida.' };
    if (req.tipo === 'salida') {
      var yaS = leer_('Salidas').some(function (s) { return s.fechaTurno === req.fecha && mismo_(s.codigoEmpleado, emp.codigo); });
      if (yaS) return { ok: false, error: 'Ese empleado ya tiene la salida de ese turno.' };
      var s = registrarSalida_(emp.codigo, emp.nombre, req.fecha, hora, req.fecha + ' ' + hora + ':00', 'manual', String(req.nota || 'Carga manual'), '', '', undefined, req.fecha);
      return { ok: true, registro: s, tipo: 'salida' };
    }
    var ya = leer_('Registros').some(function (r) { return r.fecha === req.fecha && r.codigoEmpleado.toUpperCase() === emp.codigo.toUpperCase(); });
    if (ya) return { ok: false, error: 'Ese empleado ya tiene una entrada ese día.' };
    var reg = registrarEntrada_(emp.codigo, emp.nombre, req.fecha, hora, req.fecha + ' ' + hora + ':00', 'manual', String(req.nota || 'Carga manual'), '', '');
    return { ok: true, registro: reg };
  });
}

/** Portal: fecha de arranque del sistema. { guardar?, fecha } (fecha vacía = sin límite). */
function accionArranque_(req) {
  if (req.guardar) {
    var f = String(req.fecha || '');
    if (f && !/^\d{4}-\d{2}-\d{2}$/.test(f)) return { ok: false, error: 'Fecha inválida.' };
    var recalculados = conLock_(function () {
      PropertiesService.getScriptProperties().setProperty('FECHA_ARRANQUE', f);
      LEIDAS_ = {};
      // Fichajes hechos mientras su día estaba fuera del arranque quedaron "Sin turno asignado": se recalculan.
      var n = 0;
      leerHoja_('Registros').forEach(function (r) {
        if (r.estado !== 'Sin turno asignado' || (f && r.fecha < f)) return;
        var a = asignacion_(r.codigoEmpleado, r.fecha);
        if (!a) return;
        recalcularRegistro_(r.codigoEmpleado, r.fecha, { valor: a.valor, entrada: a.entrada, tarea: a.tarea, ficha: a.ficha === 'true' });
        n++;
      });
      return n;
    });
    return { ok: true, fecha: fechaArranque_(), recalculados: recalculados };
  }
  return { ok: true, fecha: fechaArranque_() };
}

/** Copia registros y cronograma del mes a un archivo aparte y los saca de la planilla. */
function accionCerrarMes_(req) {
  return conLock_(function () {
    var mes = parseInt(req.mes, 10), anio = parseInt(req.anio, 10);
    var prefijo = fechaISO(anio, mes, 1).slice(0, 7);
    var t = ahora_();
    if (prefijo >= t.fecha.slice(0, 7)) return { ok: false, error: 'Solo se puede cerrar un mes que ya terminó.' };
    var regs = leer_('Registros').filter(function (r) { return r.fecha.slice(0, 7) === prefijo; });
    var asig = leer_('Cronograma').filter(function (a) { return a.fecha.slice(0, 7) === prefijo; });
    if (!regs.length && !asig.length) return { ok: false, error: 'No hay datos de ese mes.' };

    var archivo = SpreadsheetApp.create('Asistencia ' + prop_('ESTACION') + ' ' + prefijo);
    copiarA_(archivo, 'Registros', regs);
    copiarA_(archivo, 'Cronograma', asig);
    copiarA_(archivo, 'Justificaciones', leer_('Justificaciones').filter(function (j) { return j.fecha.slice(0, 7) === prefijo; }));
    copiarA_(archivo, 'Cambios', leer_('Cambios').filter(function (c) { return c.fecha.slice(0, 7) === prefijo; }));
    copiarA_(archivo, 'Intentos', leer_('Intentos').filter(function (i) { return i.fecha.slice(0, 7) === prefijo; }));
    copiarA_(archivo, 'Salidas', leer_('Salidas').filter(function (s) { return s.fechaTurno.slice(0, 7) === prefijo; }));
    var sobrante = archivo.getSheetByName('Hoja 1') || archivo.getSheetByName('Sheet1');
    if (sobrante && archivo.getSheets().length > 1) archivo.deleteSheet(sobrante);
    var carpetaId = prop_('ARCHIVO_FOLDER_ID');
    if (carpetaId) DriveApp.getFileById(archivo.getId()).moveTo(DriveApp.getFolderById(carpetaId));

    // Los totales del mes quedan en Historico para el panel anual.
    var crudo = resumenRango_(prefijo + '-01', prefijo + '-31');
    borrarDonde_('Historico', function (h) { return h.mes === prefijo; });
    agregarVarios_('Historico', Object.keys(crudo).map(function (k) {
      var fila = { mes: prefijo, codigo: crudo[k].codigo, nombre: crudo[k].nombre };
      CAMPOS_RESUMEN_.forEach(function (c) { fila[c] = crudo[k][c]; });
      return fila;
    }));

    borrarDonde_('Registros', function (r) { return r.fecha.slice(0, 7) === prefijo; });
    borrarDonde_('Cronograma', function (a) { return a.fecha.slice(0, 7) === prefijo; });
    borrarDonde_('Justificaciones', function (j) { return j.fecha.slice(0, 7) === prefijo; });
    borrarDonde_('Cambios', function (c) { return c.fecha.slice(0, 7) === prefijo; });
    borrarDonde_('Intentos', function (i) { return i.fecha.slice(0, 7) === prefijo; });
    borrarDonde_('Salidas', function (s) { return s.fechaTurno.slice(0, 7) === prefijo; });
    return { ok: true, url: archivo.getUrl(), registros: regs.length, asignaciones: asig.length };
  });
}

function copiarA_(libro, nombre, filas) {
  var h = libro.insertSheet(nombre);
  var cols = HOJAS[nombre];
  var datos = [cols].concat(filas.map(function (o) { return cols.map(function (c) { return comoTexto_(o[c]); }); }));
  h.getRange(1, 1, datos.length, cols.length).setValues(datos);
  h.setFrozenRows(1);
}

/** Devuelve la selfie como data URL para verla en el portal (las fotos quedan privadas en el Drive de la empresa). */
function accionSelfie_(req) {
  if (!req.id) return { ok: false, error: 'Falta la foto.' };
  var esDelSistema = leer_('Registros').some(function (r) { return r.selfieId === req.id; }) || leer_('Salidas').some(function (s) { return s.selfieId === req.id; });
  if (!esDelSistema) return { ok: false, error: 'Foto no encontrada.' };
  var blob = DriveApp.getFileById(req.id).getBlob();
  return { ok: true, dataUrl: 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes()) };
}
