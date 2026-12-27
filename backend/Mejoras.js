/**
 * Mejoras.js — justificar faltas, cambiar el turno de un día, avisos por mail,
 * revisión de selfies y "Mis llegadas" del empleado.
 */

var MOTIVOS_FALTA = ['Enfermedad', 'Permiso', 'Trámite', 'Problema de transporte', 'Otro'];

// ---------- Justificar faltas

function justificacion_(codigo, fecha) {
  var c = String(codigo).toUpperCase();
  return leer_('Justificaciones').filter(function (j) { return j.fecha === fecha && j.codigoEmpleado.toUpperCase() === c; })[0] || null;
}

/** Mapa "CODIGO|fecha" → justificación, para cruzar rápido. */
function mapaJustificaciones_() {
  var m = {};
  leer_('Justificaciones').forEach(function (j) { m[j.codigoEmpleado.toUpperCase() + '|' + j.fecha] = j; });
  return m;
}

function accionJustificar_(req) {
  return conLock_(function () {
    var emp = empleado_(req.codigo);
    if (!emp) return { ok: false, error: 'Empleado no encontrado.' };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(req.fecha || ''))) return { ok: false, error: 'Fecha inválida.' };
    if (MOTIVOS_FALTA.indexOf(req.motivo) < 0) return { ok: false, error: 'Elegí un motivo.' };
    var c = emp.codigo.toUpperCase();
    var ya = leer_('Registros').some(function (r) { return r.fecha === req.fecha && r.codigoEmpleado.toUpperCase() === c; });
    if (ya) return { ok: false, error: 'Ese día ya tiene una entrada registrada: no es una falta.' };
    borrarDonde_('Justificaciones', function (j) { return j.fecha === req.fecha && j.codigoEmpleado.toUpperCase() === c; });
    agregar_('Justificaciones', { fecha: req.fecha, codigoEmpleado: emp.codigo, nombre: emp.nombre, motivo: req.motivo,
      detalle: String(req.detalle || '').slice(0, 200), certificado: req.certificado ? 'Sí' : 'No', cargado: ahora_().fechaHora });
    return { ok: true };
  });
}

function accionQuitarJustificacion_(req) {
  return conLock_(function () {
    var c = String(req.codigo || '').toUpperCase();
    var n = borrarDonde_('Justificaciones', function (j) { return j.fecha === req.fecha && j.codigoEmpleado.toUpperCase() === c; });
    return n ? { ok: true } : { ok: false, error: 'No había justificación.' };
  });
}

// ---------- Cambiar el turno de un día

/**
 * req: { fecha, codigo, valor }  → cambia el turno de ese día (valor = código como en el Excel: 2TM, F, 4INT 10-18…)
 *      { fecha, codigo, con }    → intercambia los turnos de ese día entre dos empleados
 */
function accionCambiarTurno_(req) {
  return conLock_(function () {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(req.fecha || ''))) return { ok: false, error: 'Fecha inválida.' };
    var emp = empleado_(req.codigo);
    if (!emp) return { ok: false, error: 'Empleado no encontrado.' };
    var mapa = turnos_();
    var motivo = String(req.motivo || '').slice(0, 200);
    var cambios = [];
    if (req.con) {
      var otro = empleado_(req.con);
      if (!otro) return { ok: false, error: 'Compañero no encontrado.' };
      if (otro.codigo.toUpperCase() === emp.codigo.toUpperCase()) return { ok: false, error: 'Elegí otro compañero.' };
      var a1 = asignacion_(emp.codigo, req.fecha), a2 = asignacion_(otro.codigo, req.fecha);
      cambios.push({ emp: emp, valor: a2 ? a2.valor : 'F' }, { emp: otro, valor: a1 ? a1.valor : 'F' });
    } else {
      cambios.push({ emp: emp, valor: String(req.valor || '').trim() });
    }
    // Validar todo antes de escribir
    var interpretados = [];
    for (var i = 0; i < cambios.length; i++) {
      var r = interpretarCelda(cambios[i].valor, mapa);
      if (!r.ok) return { ok: false, error: '"' + cambios[i].valor + '": ' + r.motivo };
      interpretados.push(r.turno);
    }
    var t = ahora_();
    var resultado = [];
    cambios.forEach(function (cb, i) {
      var tu = interpretados[i];
      var actual = leerHoja_('Cronograma').filter(function (a) { return a.fecha === req.fecha && a.codigoEmpleado.toUpperCase() === cb.emp.codigo.toUpperCase(); })[0];
      var fila = { fecha: req.fecha, codigoEmpleado: cb.emp.codigo, nombre: cb.emp.nombre, valor: tu.valor, turno: tu.turno, entrada: tu.entrada,
        salida: tu.salida, tarea: tu.tarea, ficha: tu.ficha ? 'true' : 'false', importado: 'cambio ' + t.fechaHora };
      if (actual) actualizar_('Cronograma', actual._fila, fila); else agregar_('Cronograma', fila);
      agregar_('Cambios', { fechaHora: t.fechaHora, fecha: req.fecha, codigoEmpleado: cb.emp.codigo, nombre: cb.emp.nombre,
        antes: actual ? actual.valor : '(sin turno)', ahora: tu.valor, motivo: motivo });
      recalcularRegistro_(cb.emp.codigo, req.fecha, tu);
      // Le sacaron el franco (no en un intercambio entre compañeros): queda para devolver.
      var franco = !req.con && francoPorCambio_(cb.emp, req.fecha, actual, tu, motivo);
      resultado.push({ nombre: cb.emp.nombre, antes: actual ? actual.valor : '(sin turno)', ahora: tu.valor, francoADevolver: !!franco });
    });
    return { ok: true, cambios: resultado };
  });
}

/** Si el empleado ya fichó ese día, recalcula el estado con el turno nuevo. */
function recalcularRegistro_(codigo, fecha, tu) {
  var c = String(codigo).toUpperCase();
  var r = leerHoja_('Registros').filter(function (x) { return x.fecha === fecha && x.codigoEmpleado.toUpperCase() === c; })[0];
  if (!r) return;
  if (!tu.ficha) { actualizar_('Registros', r._fila, { turno: tu.valor, entradaEsperada: '', diferenciaMin: '', estado: 'Fichó en día libre', tarea: '' }); return; }
  var e = estadoLlegada(tu.entrada, r.hora);
  actualizar_('Registros', r._fila, { turno: tu.valor, entradaEsperada: tu.entrada, diferenciaMin: e.diferenciaMin, estado: e.estado, tarea: tu.tarea });
}

function accionCambios_(req) {
  var prefijo = fechaISO(parseInt(req.anio, 10), parseInt(req.mes, 10), 1).slice(0, 7);
  var lista = leer_('Cambios').filter(function (x) { return x.fecha.slice(0, 7) === prefijo; }).map(sinInternos_)
    .sort(function (a, b) { return a.fechaHora < b.fechaHora ? 1 : -1; });
  return { ok: true, cambios: lista };
}

/** Turno de un empleado un día (para mostrar el "antes" en el portal). */
function accionTurnoDe_(req) {
  var a = asignacion_(req.codigo, req.fecha);
  return { ok: true, turno: a ? { valor: a.valor, entrada: a.entrada, tarea: a.tarea, ficha: a.ficha === 'true' } : null };
}

// ---------- Revisión de selfies

function accionSelfiesDia_(req) {
  var fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(req.fecha || '')) ? req.fecha : ahora_().fecha;
  var regs = leer_('Registros').filter(function (r) { return r.fecha === fecha && r.selfieId; })
    .sort(function (a, b) { return a.hora < b.hora ? -1 : 1; }).slice(0, 60);
  return { ok: true, fecha: fecha, fotos: regs.map(function (r) {
    var dataUrl = '';
    try { var b = DriveApp.getFileById(r.selfieId).getBlob(); dataUrl = 'data:' + b.getContentType() + ';base64,' + Utilities.base64Encode(b.getBytes()); } catch (err) { /* foto borrada */ }
    return { id: r.id, nombre: r.nombre, codigo: r.codigoEmpleado, hora: r.hora, estado: r.estado, turno: r.turno, revision: r.revision, foto: dataUrl };
  }) };
}

function accionMarcarRevision_(req) {
  return conLock_(function () {
    var r = leerHoja_('Registros').filter(function (x) { return x.id === req.id; })[0];
    if (!r) return { ok: false, error: 'Registro no encontrado.' };
    actualizar_('Registros', r._fila, { revision: req.marcar ? 'Revisar · ' + ahora_().fechaHora : '' });
    return { ok: true };
  });
}

// ---------- "Mis llegadas" (web del empleado)

function accionMisLlegadas_(req) {
  var d = dispositivoPorToken_(req.token);
  if (!d || d.estado !== 'aprobado') return { ok: false, error: 'Este celular no está habilitado.' };
  var emp = empleado_(d.codigoEmpleado);
  if (!emp || emp.activo === 'No') return { ok: false, error: 'Estás dado de baja en el sistema.' };
  var t = ahora_();
  var prefijo = t.fecha.slice(0, 7);
  var c = emp.codigo.toUpperCase();
  var regs = {};
  leer_('Registros').forEach(function (r) { if (r.fecha.slice(0, 7) === prefijo && r.codigoEmpleado.toUpperCase() === c) regs[r.fecha] = r; });
  var just = mapaJustificaciones_();
  var dias = [];
  leer_('Cronograma').forEach(function (a) {
    if (a.fecha.slice(0, 7) !== prefijo || a.fecha > t.fecha || a.codigoEmpleado.toUpperCase() !== c) return;
    var r = regs[a.fecha]; delete regs[a.fecha];
    var estado;
    if (r) estado = r.estado;
    else if (a.ficha !== 'true') estado = 'Libre';
    else if (just[c + '|' + a.fecha]) estado = 'Justificada';
    else if (a.fecha < t.fecha) estado = 'Falta';
    else estado = 'Hoy';
    dias.push({ fecha: a.fecha, turno: a.valor, entrada: a.ficha === 'true' ? a.entrada : '', hora: r ? r.hora : '', estado: estado, diferenciaMin: r ? r.diferenciaMin : '' });
  });
  Object.keys(regs).forEach(function (f) { var r = regs[f]; dias.push({ fecha: f, turno: r.turno, entrada: r.entradaEsperada, hora: r.hora, estado: r.estado, diferenciaMin: r.diferenciaMin }); });
  dias.sort(function (a, b) { return a.fecha < b.fecha ? 1 : -1; });
  var tot = { temprano: 0, aHorario: 0, tarde: 0, faltas: 0 };
  dias.forEach(function (x) {
    if (x.estado === 'Temprano') tot.temprano++; else if (x.estado === 'A horario') tot.aHorario++;
    else if (x.estado === 'Tarde') tot.tarde++; else if (x.estado === 'Falta') tot.faltas++;
  });
  return { ok: true, nombre: emp.nombre, mes: prefijo, totales: tot, dias: dias, presentismo: presentismoDe_(emp.codigo) };
}

// ---------- Avisos por mail al encargado

function configAvisos_() {
  var p = PropertiesService.getScriptProperties();
  return {
    activos: p.getProperty('AVISOS_ACTIVOS') === 'true',
    emails: p.getProperty('AVISOS_EMAILS') || '',
    minutos: AVISO_SIN_FICHAR_MIN,
    resumen: p.getProperty('AVISOS_RESUMEN') === 'true'
  };
}

function emailsValidos_(texto) {
  return String(texto || '').split(/[,;\s]+/).filter(function (e) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e); });
}

function accionAvisos_(req) {
  if (req.guardar) {
    var emails = emailsValidos_(req.emails);
    if (req.activos && !emails.length) return { ok: false, error: 'Poné al menos un mail válido.' };
    var p = PropertiesService.getScriptProperties();
    p.setProperty('AVISOS_ACTIVOS', req.activos ? 'true' : 'false');
    p.setProperty('AVISOS_EMAILS', emails.join(', '));
    p.setProperty('AVISOS_RESUMEN', req.resumen ? 'true' : 'false');
    var activadores = instalarActivadores_();
    if (!activadores.ok) return activadores;
  }
  var c = configAvisos_();
  c.ok = true;
  c.cuotaRestante = cuotaMail_();
  return c;
}

function cuotaMail_() {
  try { return MailApp.getRemainingDailyQuota(); } catch (err) { return null; }
}

// Si cambia la frecuencia de algún activador, subir este número: se borran y se crean de nuevo.
var VERSION_ACTIVADORES = '2';
var FUNCIONES_ACTIVADAS = ['revisarAusencias', 'resumenDelDia', 'resumenSemanal'];

/** Crea los activadores por tiempo que falten. Necesita que el dueño haya autorizado los permisos nuevos. */
function instalarActivadores_() {
  try {
    var p = PropertiesService.getScriptProperties();
    var actuales = ScriptApp.getProjectTriggers();
    if (p.getProperty('ACTIVADORES_V') !== VERSION_ACTIVADORES) {
      actuales.forEach(function (tr) { if (FUNCIONES_ACTIVADAS.indexOf(tr.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(tr); });
      actuales = ScriptApp.getProjectTriggers();
    }
    var existentes = actuales.map(function (t) { return t.getHandlerFunction(); });
    // Cada 5 minutos: el mail de "no fichó" llega entre 29 y 24 min antes de la entrada.
    if (existentes.indexOf('revisarAusencias') < 0) ScriptApp.newTrigger('revisarAusencias').timeBased().everyMinutes(5).create();
    if (existentes.indexOf('resumenDelDia') < 0) ScriptApp.newTrigger('resumenDelDia').timeBased().atHour(23).nearMinute(30).everyDays(1).create();
    if (existentes.indexOf('resumenSemanal') < 0) ScriptApp.newTrigger('resumenSemanal').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(8).create();
    p.setProperty('ACTIVADORES_V', VERSION_ACTIVADORES);
    return { ok: true };
  } catch (err) {
    console.log('No se pudieron crear los activadores: ' + err);
    return { ok: false, error: 'No se pudieron crear los activadores (' + (err && err.message ? err.message : err) + '). Si es un tema de permisos, corré autorizarAvisos en el editor (ver INSTALACION.md).' };
  }
}

/** Correr UNA vez desde el editor después de actualizar: pide los permisos de mail y activadores. */
function autorizarAvisos() {
  console.log('Mails que quedan hoy: ' + MailApp.getRemainingDailyQuota());
  console.log(JSON.stringify(instalarActivadores_()));
}

function accionAvisoPrueba_() {
  var c = configAvisos_();
  var emails = emailsValidos_(c.emails);
  if (!emails.length) return { ok: false, error: 'Primero guardá al menos un mail.' };
  try {
    MailApp.sendEmail({ to: emails.join(','), subject: 'Prueba de avisos · Asistencia ' + prop_('ESTACION'),
      htmlBody: 'Si te llegó este mail, los avisos de asistencia están funcionando.' });
  } catch (err) {
    return { ok: false, error: 'No se pudo mandar: falta autorizar los permisos de mail (corré autorizarAvisos en el editor).' };
  }
  return { ok: true, enviadoA: emails };
}

/** Activador cada 5 minutos: avisa por mail quién no fichó cuando faltan 29 min para su entrada. */
function revisarAusencias() {
  LEIDAS_ = {};
  var c = configAvisos_();
  var emails = emailsValidos_(c.emails);
  if (!c.activos || !emails.length) return;
  var faltan = ausentesParaAvisar_();
  if (!faltan.length) return;
  var cache = CacheService.getScriptCache();
  var nuevos = faltan.filter(function (a) { return !cache.get('avisado:' + a.fecha + ':' + a.codigoEmpleado.toUpperCase()); });
  if (!nuevos.length) return;
  var t = ahora_();
  var lista = nuevos.map(function (a) { return '<li><b>' + esc_(a.nombre) + '</b>: ' + esc_(a.valor) + (a.tarea ? ' · ' + esc_(a.tarea) : '') + ', entra ' + a.entrada + ' (tenía que estar ' + horaPresentarse(a.entrada) + ')</li>'; }).join('');
  var asunto = nuevos.length === 1 ? 'No fichó: ' + nuevos[0].nombre + ' (' + nuevos[0].valor + ', entra ' + nuevos[0].entrada + ')' : 'No ficharon ' + nuevos.length + ' empleados';
  MailApp.sendEmail({ to: emails.join(','), subject: asunto,
    htmlBody: 'Son las ' + t.hora + ' y todavía no ficharon la entrada:<ul>' + lista + '</ul><span style="color:#5B6573">Si avisaron que no vienen, justificá la falta desde el portal.</span>' });
  nuevos.forEach(function (a) { cache.put('avisado:' + a.fecha + ':' + a.codigoEmpleado.toUpperCase(), '1', 21600); });
}

/** Asignaciones de hoy a las que faltan 29 min o menos para la entrada (hasta 2 h después), sin fichaje ni justificación. */
function ausentesParaAvisar_() {
  var t = ahora_();
  var fichados = {};
  leer_('Registros').forEach(function (r) { if (r.fecha === t.fecha) fichados[r.codigoEmpleado.toUpperCase()] = true; });
  var just = mapaJustificaciones_();
  return leer_('Cronograma').filter(function (a) {
    if (a.fecha !== t.fecha || a.ficha !== 'true') return false;
    var c = a.codigoEmpleado.toUpperCase();
    if (fichados[c] || just[c + '|' + a.fecha]) return false;
    var pasaron = minutosDesde_(a.entrada, t.hora);
    return pasaron >= -AVISO_SIN_FICHAR_MIN && pasaron <= 120;
  });
}

/** Activador diario 23:30: resumen del día al encargado. */
function resumenDelDia() {
  LEIDAS_ = {};
  var c = configAvisos_();
  var emails = emailsValidos_(c.emails);
  if (!c.activos || !c.resumen || !emails.length) return;
  var d = accionDia_({});
  var cuenta = {};
  d.filas.forEach(function (f) { cuenta[f.estado] = (cuenta[f.estado] || 0) + 1; });
  var filas = d.filas.map(function (f) {
    return '<tr><td style="padding:4px 10px">' + esc_(f.nombre) + '</td><td style="padding:4px 10px">' + esc_(f.turno) + '</td><td style="padding:4px 10px">' + esc_(f.entrada) + '</td><td style="padding:4px 10px"><b>' + esc_(f.hora || '—') + '</b></td><td style="padding:4px 10px">' + esc_(f.estado) + '</td></tr>';
  }).join('');
  var resumen = Object.keys(cuenta).map(function (k) { return k + ': ' + cuenta[k]; }).join(' · ');
  MailApp.sendEmail({ to: emails.join(','), subject: 'Resumen de llegadas ' + d.fecha + ' · ' + resumen,
    htmlBody: '<p>' + resumen + '</p><table style="border-collapse:collapse;font-family:sans-serif;font-size:14px"><tr><th align="left">Empleado</th><th align="left">Turno</th><th align="left">Entra</th><th align="left">Llegó</th><th align="left">Estado</th></tr>' + filas + '</table>' });
}

function esc_(s) {
  return String(s === undefined || s === null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
}
