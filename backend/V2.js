/**
 * V2.js — entrada y salida, presentismo, francos a devolver, anuncios para empleados,
 * mail semanal y aviso de cronograma nuevo.
 *
 * Reglas (pedido de la empresa, 27/12/2026):
 *   - Entrada: se presentan 30 min antes del turno (ver estadoLlegada en Core.js).
 *   - Salida: sin tarde/temprano. Fichar a la hora de salida o después = "Fuera de ciclo"
 *     (el relevo no llegó 30 min antes). Si no fichan la salida: "Sin salida".
 *   - Presentismo: 3 llegadas tarde en el mes calendario lo pierden. Cada falta sin justificar = 1 apercibimiento.
 */

var MESES_ = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
var TIPOS_ANUNCIO = ['Importante', 'Promoción', 'Info'];

function nombreMes_(prefijo) { return MESES_[parseInt(prefijo.slice(5, 7), 10) - 1] + ' ' + prefijo.slice(0, 4); }
function mismo_(a, b) { return String(a).toUpperCase() === String(b).toUpperCase(); }

// ---------- Salida

/**
 * Turno que cierra una salida fichada ahora: el de hoy o el de ayer (turnos que cruzan la medianoche).
 * Prefiere el que tiene entrada sin salida. Devuelve { fecha, a, reg, salida } o null.
 */
function turnoParaSalida_(codigo, t) {
  var ayer = sumarDias(t.fecha, -1), ahoraMin = minutosDelDia(t.hora);
  var regs = leer_('Registros').filter(function (r) { return mismo_(r.codigoEmpleado, codigo) && (r.fecha === t.fecha || r.fecha === ayer); });
  var salidas = leer_('Salidas').filter(function (s) { return mismo_(s.codigoEmpleado, codigo); });
  var cands = [];
  [t.fecha, ayer].forEach(function (f, i) {
    var a = asignacion_(codigo, f);
    var ficha = a && a.ficha === 'true';
    var reg = regs.filter(function (r) { return r.fecha === f; })[0] || null;
    if (!ficha && !reg) return;
    var rel = ahoraMin + (i ? 1440 : 0);
    if (ficha) {
      // Ventana razonable: desde 1 h antes de presentarse hasta 6 h después de la salida.
      if (rel < minutosDelDia(a.entrada) - ANTICIPO_MIN - 60 || rel > finDeTurnoMin(a.entrada, a.salida) + 360) return;
    } else if (i) return;   // fichó sin turno: solo cuenta hoy
    cands.push({ fecha: f, a: ficha ? a : null, reg: reg, salida: salidas.filter(function (s) { return s.fechaTurno === f; })[0] || null, hoy: !i });
  });
  var puntos = function (c) { return (c.reg && !c.salida ? 4 : 0) + (!c.salida ? 2 : 0) + (c.hoy ? 1 : 0); };
  cands.sort(function (x, y) { return puntos(y) - puntos(x); });
  return cands[0] || null;
}

/** Guarda una salida. fechaTurno: si viene (carga manual) se usa ese turno; si no, se busca con turnoParaSalida_. */
function registrarSalida_(codigo, nombre, fecha, hora, fechaHora, origen, nota, selfieId, dispositivoId, distanciaM, fechaTurno) {
  var fTurno = fechaTurno, a = null;
  if (fTurno) { a = asignacion_(codigo, fTurno); if (a && a.ficha !== 'true') a = null; }
  else { var c = turnoParaSalida_(codigo, { fecha: fecha, hora: hora }); fTurno = c ? c.fecha : fecha; a = c ? c.a : null; }
  var s = {
    id: Utilities.getUuid().slice(0, 8), fechaHora: fechaHora, fecha: fecha, hora: hora, codigoEmpleado: codigo, nombre: nombre,
    turno: a ? a.valor : '', fechaTurno: fTurno, salidaEsperada: a ? a.salida : '', diferenciaMin: '', estado: 'Sin turno asignado',
    selfieId: selfieId || '', dispositivoId: dispositivoId || '', origen: origen, nota: nota || '', distanciaM: distanciaM === undefined ? '' : distanciaM
  };
  if (a) {
    var rel = minutosDelDia(hora) + (fecha > fTurno ? 1440 : 0);
    // Carga manual de un turno que cruza la medianoche: "06:00" del TN es del día siguiente.
    if (fecha === fTurno && origen === 'manual' && finDeTurnoMin(a.entrada, a.salida) > 1440 && minutosDelDia(hora) < minutosDelDia(a.entrada)) {
      rel += 1440; s.fecha = sumarDias(fTurno, 1); s.fechaHora = s.fecha + ' ' + hora + ':00';
    }
    var e = estadoSalida(a.entrada, a.salida, rel);
    s.estado = e.estado; s.diferenciaMin = e.diferenciaMin;
  }
  agregar_('Salidas', s);
  if (origen === 'qr') { var cache = CacheService.getScriptCache(); cache.put('pantalla:ultimo', String(Date.now()), 600); cache.put('pantalla:tipo', 'salida', 600); }
  return s;
}

/** Qué le conviene fichar ahora: si ya entró hoy (o tiene un turno abierto de ayer), la salida. */
function situacionHoy_(codigo, t) {
  var entrada = leer_('Registros').filter(function (r) { return r.fecha === t.fecha && mismo_(r.codigoEmpleado, codigo); })[0] || null;
  var ts = turnoParaSalida_(codigo, t);
  var abierto = ts && ts.reg && !ts.salida;
  return {
    entradaHoy: entrada ? entrada.hora : '',
    salidaHecha: ts && ts.salida ? ts.salida.hora : '',
    sugerido: entrada || abierto ? 'salida' : 'entrada'
  };
}

/** Minutos desde la medianoche de "fecha" hasta ahora (hasta 2 días; más = muchísimo). */
function minutosDesdeDia_(fecha, t) {
  if (t.fecha === fecha) return minutosDelDia(t.hora);
  if (t.fecha === sumarDias(fecha, 1)) return minutosDelDia(t.hora) + 1440;
  return t.fecha > fecha ? 99999 : -1;
}

/** Mapa "CODIGO|fechaTurno" → salida. */
function mapaSalidas_() {
  var m = {};
  leer_('Salidas').forEach(function (s) { m[s.codigoEmpleado.toUpperCase() + '|' + s.fechaTurno] = s; });
  return m;
}

/** Estado de la salida de un turno con entrada: la salida fichada, "Sin salida" o '' (todavía no terminó). */
function estadoSalidaDe_(a, salida, t) {
  if (salida) return { hora: salida.hora, estado: salida.estado, diferenciaMin: salida.diferenciaMin, origen: salida.origen };
  if (!a || a.ficha !== 'true' || !a.salida) return null;
  if (minutosDesdeDia_(a.fecha, t) >= finDeTurnoMin(a.entrada, a.salida) + SIN_SALIDA_MIN) return { hora: '', estado: 'Sin salida' };
  return null;
}

// ---------- Presentismo

/**
 * Por empleado, en el mes (AAAA-MM): llegadas tarde (con fechas), faltas sin justificar (= apercibimientos),
 * salidas fuera de ciclo y sin salida. Suma los totales de Historico si el mes ya se cerró.
 */
function presentismoMes_(prefijo) {
  var t = ahora_();
  var res = {};
  var de = function (c, n) { var k = String(c).toUpperCase(); if (!res[k]) res[k] = { codigo: c, nombre: n, tardes: 0, fechasTarde: [], faltas: 0, fechasFalta: [], fueraDeCiclo: 0, fechasFueraCiclo: [], sinSalida: 0, fechasSinSalida: [], diasConTurno: 0 }; return res[k]; };
  var delMes = function (f) { return f.slice(0, 7) === prefijo; };
  var regs = {};
  leer_('Registros').filter(function (r) { return delMes(r.fecha); }).forEach(function (r) {
    regs[r.codigoEmpleado.toUpperCase() + '|' + r.fecha] = r;
    if (r.estado === 'Tarde') { var x = de(r.codigoEmpleado, r.nombre); x.tardes++; x.fechasTarde.push({ fecha: r.fecha, hora: r.hora, dif: parseInt(r.diferenciaMin, 10) || 0 }); }
  });
  var salidas = mapaSalidas_(), just = mapaJustificaciones_();
  leer_('Cronograma').filter(function (a) { return delMes(a.fecha) && a.ficha === 'true' && a.fecha <= t.fecha; }).forEach(function (a) {
    var k = a.codigoEmpleado.toUpperCase() + '|' + a.fecha, x = de(a.codigoEmpleado, a.nombre);
    x.diasConTurno++;
    if (!regs[k]) { if (a.fecha < t.fecha && !just[k]) { x.faltas++; x.fechasFalta.push({ fecha: a.fecha, turno: a.valor }); } return; }
    var s = estadoSalidaDe_(a, salidas[k], t);
    if (s && s.estado === 'Sin salida') { x.sinSalida++; x.fechasSinSalida.push({ fecha: a.fecha, salida: a.salida }); }
  });
  leer_('Salidas').filter(function (s) { return delMes(s.fechaTurno) && s.estado === 'Fuera de ciclo'; }).forEach(function (s) {
    var x = de(s.codigoEmpleado, s.nombre); x.fueraDeCiclo++;
    x.fechasFueraCiclo.push({ fecha: s.fechaTurno, hora: s.hora, salida: s.salidaEsperada, dif: parseInt(s.diferenciaMin, 10) || 0 });
  });
  leer_('Historico').filter(function (h) { return h.mes === prefijo; }).forEach(function (h) {
    var x = de(h.codigo, h.nombre);
    x.tardes += parseInt(h.tarde, 10) || 0; x.faltas += parseInt(h.faltas, 10) || 0; x.diasConTurno += parseInt(h.diasConTurno, 10) || 0;
  });
  var nombres = {};
  leer_('Empleados').forEach(function (e) { nombres[e.codigo.toUpperCase()] = e.nombre; });
  return Object.keys(res).map(function (k) {
    var x = res[k];
    if (nombres[k]) x.nombre = nombres[k];
    x.estado = estadoPresentismo(x.tardes);
    x.apercibimientos = x.faltas;
    return x;
  }).sort(function (a, b) { return b.tardes - a.tardes || b.faltas - a.faltas || (a.nombre < b.nombre ? -1 : 1); });
}

/** Portal: { anio, mes } → presentismo del mes. */
function accionPresentismo_(req) {
  var t = ahora_();
  var prefijo = req.anio && req.mes ? fechaISO(parseInt(req.anio, 10), parseInt(req.mes, 10), 1).slice(0, 7) : t.fecha.slice(0, 7);
  var lista = presentismoMes_(prefijo);
  var tot = { perdido: 0, enRiesgo: 0, bien: 0, apercibimientos: 0, fueraDeCiclo: 0, sinSalida: 0 };
  lista.forEach(function (x) {
    if (x.estado === 'Perdido') tot.perdido++; else if (x.estado === 'En riesgo') tot.enRiesgo++; else tot.bien++;
    tot.apercibimientos += x.apercibimientos; tot.fueraDeCiclo += x.fueraDeCiclo; tot.sinSalida += x.sinSalida;
  });
  return { ok: true, mes: prefijo, empleados: lista, totales: tot };
}

/** Para el cartel del empleado: cómo viene en el mes actual. */
function presentismoDe_(codigo) {
  var prefijo = ahora_().fecha.slice(0, 7);
  var x = presentismoMes_(prefijo).filter(function (e) { return mismo_(e.codigo, codigo); })[0];
  return { mes: prefijo, tardes: x ? x.tardes : 0, faltas: x ? x.faltas : 0, estado: x ? x.estado : 'Bien' };
}

// ---------- Francos a devolver

function agregarFranco_(codigo, nombre, fecha, origen, nota) {
  var ya = leer_('Francos').some(function (f) { return f.fecha === fecha && mismo_(f.codigoEmpleado, codigo) && f.estado === 'Pendiente'; });
  if (ya) return false;
  agregar_('Francos', { id: Utilities.getUuid().slice(0, 8), fecha: fecha, codigoEmpleado: codigo, nombre: nombre, origen: origen,
    nota: String(nota || '').slice(0, 200), estado: 'Pendiente', devuelto: '', creado: ahora_().fechaHora });
  return true;
}

/** Cambiar turno (no intercambio): si tenía franco y ahora trabaja, se anota el franco a devolver; si vuelve a franco, se saca. */
function francoPorCambio_(emp, fecha, antes, ahora, motivo) {
  var eraFranco = antes && String(antes.turno).toUpperCase() === 'F';
  if (eraFranco && ahora.ficha) return agregarFranco_(emp.codigo, emp.nombre, fecha, 'Cambio de turno', motivo);
  if (!ahora.ficha) borrarDonde_('Francos', function (f) { return f.fecha === fecha && mismo_(f.codigoEmpleado, emp.codigo) && f.estado === 'Pendiente' && f.origen === 'Cambio de turno'; });
  return false;
}

/** Al importar: los "2TM*" del rango quedan como francos a devolver (se rehacen si se vuelve a subir el Excel). */
function francosPorImportacion_(asignaciones, desde, hasta, nombres) {
  borrarDonde_('Francos', function (f) { return f.origen === 'Excel (*)' && f.estado === 'Pendiente' && f.fecha >= desde && f.fecha <= hasta; });
  var n = 0;
  asignaciones.forEach(function (a) { if (a.francoTrabajado && agregarFranco_(a.codigoEmpleado, nombres[a.codigoEmpleado] || a.nombre, a.fecha, 'Excel (*)', '')) n++; });
  return n;
}

/** Portal: { agregar: { codigo, fecha, nota } } | { devolver: id, fecha } | { borrar: id } → lista. */
function accionFrancos_(req) {
  var r = conLock_(function () {
    var t = ahora_();
    if (req.agregar) {
      var emp = empleado_(req.agregar.codigo);
      if (!emp) return { ok: false, error: 'Elegí el empleado.' };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(req.agregar.fecha || ''))) return { ok: false, error: 'Poné el día que trabajó en su franco.' };
      if (!agregarFranco_(emp.codigo, emp.nombre, req.agregar.fecha, 'A mano', req.agregar.nota)) return { ok: false, error: 'Ese franco ya está anotado.' };
    }
    if (req.devolver || req.borrar) {
      var f = leerHoja_('Francos').filter(function (x) { return x.id === (req.devolver || req.borrar); })[0];
      if (!f) return { ok: false, error: 'Ese franco ya no está.' };
      if (req.devolver) {
        var dia = /^\d{4}-\d{2}-\d{2}$/.test(String(req.fecha || '')) ? req.fecha : t.fecha;
        actualizar_('Francos', f._fila, { estado: 'Devuelto', devuelto: dia });
      } else {
        borrarDonde_('Francos', function (x) { return x.id === req.borrar; });
        agregar_('Auditoria', { fechaHora: t.fechaHora, accion: 'Borrar franco a devolver', detalle: f.nombre + ' (' + f.codigoEmpleado + ') ' + f.fecha + ' · ' + f.origen });
      }
    }
    return { ok: true };
  });
  if (!r.ok) return r;
  var todos = leer_('Francos').map(sinInternos_).sort(function (a, b) { return a.fecha < b.fecha ? -1 : 1; });
  return { ok: true, pendientes: todos.filter(function (f) { return f.estado === 'Pendiente'; }),
    devueltos: todos.filter(function (f) { return f.estado === 'Devuelto'; }).sort(function (a, b) { return a.devuelto < b.devuelto ? 1 : -1; }).slice(0, 20) };
}

// ---------- Anuncios para empleados

function anunciosVigentes_(fecha) {
  var orden = { 'Importante': 1, 'Promoción': 2, 'Info': 3 };
  return leer_('Anuncios').filter(function (a) { return a.desde <= fecha && a.hasta >= fecha; })
    .sort(function (a, b) { return (orden[a.tipo] || 4) - (orden[b.tipo] || 4) || (a.creado < b.creado ? 1 : -1); })
    .map(function (a) { return { texto: a.texto, tipo: a.tipo, hasta: a.hasta }; });
}

/** Portal: { guardar: { texto, tipo, desde, hasta } } | { borrar: id } → lista. */
function accionAnuncios_(req) {
  var t = ahora_();
  if (req.guardar || req.borrar) {
    var r = conLock_(function () {
      if (req.borrar) { borrarDonde_('Anuncios', function (a) { return a.id === req.borrar; }); return { ok: true }; }
      var g = req.guardar, texto = String(g.texto || '').trim().replace(/\s+/g, ' ');
      if (!texto) return { ok: false, error: 'Escribí el anuncio.' };
      if (texto.length > 200) return { ok: false, error: 'El anuncio tiene que ser corto: hasta 200 letras.' };
      var desde = /^\d{4}-\d{2}-\d{2}$/.test(String(g.desde || '')) ? g.desde : t.fecha;
      var hasta = /^\d{4}-\d{2}-\d{2}$/.test(String(g.hasta || '')) ? g.hasta : desde;
      if (hasta < desde) return { ok: false, error: 'La fecha "hasta" es anterior a "desde".' };
      agregar_('Anuncios', { id: Utilities.getUuid().slice(0, 8), texto: texto, tipo: TIPOS_ANUNCIO.indexOf(g.tipo) >= 0 ? g.tipo : 'Info',
        desde: desde, hasta: hasta, creado: t.fechaHora, auto: '' });
      return { ok: true };
    });
    if (!r.ok) return r;
  }
  var lista = leer_('Anuncios').map(sinInternos_).map(function (a) {
    a.estado = a.hasta < t.fecha ? 'Vencido' : (a.desde > t.fecha ? 'Programado' : 'Vigente'); return a;
  }).sort(function (a, b) { return (a.estado === 'Vencido') - (b.estado === 'Vencido') || (a.desde < b.desde ? 1 : -1); });
  // Los vencidos hace más de 30 días se limpian solos.
  var limite = sumarDias(t.fecha, -30);
  if (lista.some(function (a) { return a.hasta < limite; })) conLock_(function () { borrarDonde_('Anuncios', function (a) { return a.hasta < limite; }); });
  return { ok: true, anuncios: lista.filter(function (a) { return a.hasta >= limite; }), tipos: TIPOS_ANUNCIO };
}

/** Al importar un cronograma: anuncio automático para los empleados (7 días) + mail a los encargados. */
function avisarCronogramaNuevo_(desde, hasta, empleados, turnos, francos) {
  var t = ahora_();
  var prefijo = desde.slice(0, 7), ultimo = fechaISO(parseInt(prefijo.slice(0, 4), 10), parseInt(prefijo.slice(5, 7), 10), diasDelMes(parseInt(prefijo.slice(5, 7), 10), parseInt(prefijo.slice(0, 4), 10)));
  var mesTxt = MESES_[parseInt(prefijo.slice(5, 7), 10) - 1];
  var periodo = desde.slice(8) === '01' && hasta === ultimo ? mesTxt : 'del ' + parseInt(desde.slice(8), 10) + ' al ' + parseInt(hasta.slice(8), 10) + ' de ' + mesTxt;
  var clave = 'crono:' + desde + ':' + hasta;
  borrarDonde_('Anuncios', function (a) { return a.auto === clave; });
  agregar_('Anuncios', { id: Utilities.getUuid().slice(0, 8), texto: 'Ya está el cronograma ' + (periodo === mesTxt ? 'de ' : '') + periodo + '. Mirá tus turnos en "Mi turno".',
    tipo: 'Info', desde: t.fecha, hasta: sumarDias(t.fecha, 7), creado: t.fechaHora, auto: clave });
  var para = destinatariosEncargados_();
  if (!para.length) return;
  try {
    MailApp.sendEmail({ to: para.join(','), subject: 'Cronograma nuevo cargado: ' + periodo + ' · ' + prop_('ESTACION'),
      htmlBody: '<p>Ya está cargado el cronograma <b>' + esc_(periodo) + ' ' + prefijo.slice(0, 4) + '</b>: ' + empleados + ' empleados, ' + turnos + ' turnos' +
        (francos ? ', ' + francos + (francos === 1 ? ' franco trabajado' : ' francos trabajados') + ' para devolver' : '') + '.</p>' +
        '<p>Los empleados lo ven en la app (pestaña "Mi turno") y les aparece un anuncio por 7 días.</p>' });
  } catch (err) { console.log('No se pudo mandar el mail de cronograma: ' + err); }
}

/** Encargados de avisos (si están activos) + destinatarios del semanal (si está activo), sin repetir. */
function destinatariosEncargados_() {
  var a = configAvisos_(), s = configSemanal_(), out = [];
  (a.activos ? emailsValidos_(a.emails) : []).concat(s.activo ? emailsValidos_(s.emails) : []).forEach(function (e) {
    if (out.map(function (x) { return x.toLowerCase(); }).indexOf(e.toLowerCase()) < 0) out.push(e);
  });
  return out;
}

// ---------- Ubicación de los intentos rechazados

/** Dirección aproximada de un punto (Google Maps de Apps Script). Si falla, vacío: igual quedan lat/lon. */
function direccionDe_(lat, lon) {
  try {
    if (typeof Maps === 'undefined') return '';
    var r = Maps.newGeocoder().setLanguage('es').reverseGeocode(lat, lon);
    return r && r.results && r.results[0] ? String(r.results[0].formatted_address || '') : '';
  } catch (err) { return ''; }
}

// ---------- Mail semanal (lunes 8:00, semana anterior de lunes a domingo)

function configSemanal_() {
  var p = PropertiesService.getScriptProperties();
  return { activo: p.getProperty('SEMANAL_ACTIVO') === 'true', emails: p.getProperty('SEMANAL_EMAILS') || '' };
}

/** Portal: { guardar, activo, emails } */
function accionSemanal_(req) {
  if (req.guardar) {
    var emails = emailsValidos_(req.emails);
    if (req.activo && !emails.length) return { ok: false, error: 'Poné al menos un mail válido.' };
    var p = PropertiesService.getScriptProperties();
    p.setProperty('SEMANAL_ACTIVO', req.activo ? 'true' : 'false');
    p.setProperty('SEMANAL_EMAILS', emails.join(', '));
    var act = instalarActivadores_();
    if (!act.ok) return act;
  }
  var c = configSemanal_(); c.ok = true;
  return c;
}

/** Lunes a domingo de la última semana completa antes de "fecha". */
function semanaAnterior_(fecha) {
  var p = fecha.split('-');
  var dow = new Date(Date.UTC(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10))).getUTCDay();   // 0 domingo
  var lunes = sumarDias(fecha, -((dow + 6) % 7) - 7);
  return { desde: lunes, hasta: sumarDias(lunes, 6) };
}

function armarSemanal_(desde, hasta) {
  var t = ahora_();
  var res = resumenRango_(desde, hasta);
  var emp = listaResumen_(res);
  var tot = { turnos: 0, aTiempo: 0, tarde: 0, faltas: 0, justificadas: 0 };
  emp.forEach(function (e) { tot.turnos += e.diasConTurno; tot.aTiempo += e.temprano + e.aHorario; tot.tarde += e.tarde; tot.faltas += e.faltas; tot.justificadas += e.justificadas; });
  var pct = tot.aTiempo + tot.tarde + tot.faltas ? Math.round(tot.aTiempo * 100 / (tot.aTiempo + tot.tarde + tot.faltas)) : null;
  var dentro = function (f) { return f >= desde && f <= hasta; };
  var salidas = leer_('Salidas').filter(function (s) { return dentro(s.fechaTurno) && s.estado === 'Fuera de ciclo'; });
  var sinSalida = [];
  var regs = {}, mapaSal = mapaSalidas_();
  leer_('Registros').forEach(function (r) { regs[r.codigoEmpleado.toUpperCase() + '|' + r.fecha] = true; });
  leer_('Cronograma').filter(function (a) { return dentro(a.fecha) && a.ficha === 'true'; }).forEach(function (a) {
    var k = a.codigoEmpleado.toUpperCase() + '|' + a.fecha;
    if (!regs[k]) return;
    var s = estadoSalidaDe_(a, mapaSal[k], t);
    if (s && s.estado === 'Sin salida') sinSalida.push(a);
  });
  var meses = [desde.slice(0, 7)];
  if (hasta.slice(0, 7) !== meses[0]) meses.push(hasta.slice(0, 7));
  var intentos = leer_('Intentos').filter(function (i) { return dentro(i.fecha); });
  var francos = leer_('Francos').filter(function (f) { return f.estado === 'Pendiente'; });

  var fCorta = function (f) { return f.slice(8) + '/' + f.slice(5, 7); };
  var td = 'style="padding:5px 10px;border-bottom:1px solid #E4E7EB"', th = 'style="padding:5px 10px;text-align:left;border-bottom:2px solid #17212B"';
  var tabla = function (cab, filas) { return filas.length ? '<table style="border-collapse:collapse;font-size:14px;margin:6px 0 18px">' + '<tr>' + cab.map(function (c) { return '<th ' + th + '>' + c + '</th>'; }).join('') + '</tr>' + filas.map(function (f) { return '<tr>' + f.map(function (c) { return '<td ' + td + '>' + c + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>' : '<p style="color:#5B6573;margin:6px 0 18px">Nada para marcar.</p>'; };
  var h2 = function (s) { return '<h3 style="margin:18px 0 4px;font-size:16px">' + s + '</h3>'; };

  var html = '<div style="font-family:Arial,sans-serif;color:#17212B;max-width:680px">' +
    '<h2 style="margin:0 0 4px">Asistencia ' + esc_(prop_('ESTACION')) + ' · semana del ' + fCorta(desde) + ' al ' + fCorta(hasta) + '</h2>' +
    '<p style="margin:0 0 10px;font-size:15px">' + tot.turnos + ' turnos · <b>' + (pct === null ? '—' : pct + '%') + ' a tiempo</b> · <span style="color:#B91C1C">' + tot.tarde + ' llegadas tarde</span> · ' + tot.faltas + ' faltas sin justificar · ' + tot.justificadas + ' justificadas</p>';

  html += h2('Llegadas tarde y faltas de la semana');
  html += tabla(['Empleado', 'Turnos', 'A tiempo', 'Tarde', 'Faltas'], emp.filter(function (e) { return e.tarde || e.faltas; }).map(function (e) {
    return [esc_(e.nombre), e.diasConTurno, e.temprano + e.aHorario, e.tarde ? '<b style="color:#B91C1C">' + e.tarde + '</b>' : 0, e.faltas ? '<b>' + e.faltas + '</b>' : 0];
  }));

  meses.forEach(function (m) {
    var p = presentismoMes_(m);
    var perdido = p.filter(function (x) { return x.estado === 'Perdido'; }), riesgo = p.filter(function (x) { return x.estado === 'En riesgo'; }), aperc = p.filter(function (x) { return x.apercibimientos; });
    html += h2('Presentismo de ' + nombreMes_(m) + (m === t.fecha.slice(0, 7) ? ' (hasta hoy)' : ''));
    html += '<p style="margin:4px 0">' +
      '<b style="color:#B91C1C">Lo perdieron (3 o más tardes):</b> ' + (perdido.length ? perdido.map(function (x) { return esc_(x.nombre) + ' (' + x.tardes + ')'; }).join(', ') : 'nadie') + '<br>' +
      '<b style="color:#B45309">En riesgo (1 o 2 tardes):</b> ' + (riesgo.length ? riesgo.map(function (x) { return esc_(x.nombre) + ' (' + x.tardes + ')'; }).join(', ') : 'nadie') + '<br>' +
      '<b>Apercibimientos (1 por falta sin justificar):</b> ' + (aperc.length ? aperc.map(function (x) { return esc_(x.nombre) + ' (' + x.apercibimientos + ')'; }).join(', ') : 'ninguno') + '</p>';
  });

  html += h2('Salidas fuera de ciclo (fichó la salida a su hora o después)');
  html += tabla(['Empleado', 'Día', 'Salida', 'Fichó'], salidas.map(function (s) { return [esc_(s.nombre), fCorta(s.fechaTurno), esc_(s.salidaEsperada), '<b>' + esc_(s.hora) + '</b>']; }));
  if (sinSalida.length) { html += h2('Sin salida fichada'); html += tabla(['Empleado', 'Día', 'Turno'], sinSalida.map(function (a) { return [esc_(a.nombre), fCorta(a.fecha), esc_(a.valor)]; })); }

  html += h2('Francos para devolver');
  html += tabla(['Empleado', 'Trabajó en su franco el'], francos.map(function (f) { return [esc_(f.nombre), fCorta(f.fecha) + (f.nota ? ' · ' + esc_(f.nota) : '')]; }));

  if (intentos.length) {
    html += h2('Intentos de fichar desde afuera de la estación');
    html += tabla(['Empleado', 'Día y hora', 'Distancia', 'Desde dónde'], intentos.map(function (i) {
      var donde = i.direccion ? esc_(i.direccion) : (i.lat ? i.lat + ', ' + i.lon : '—');
      if (i.lat) donde = '<a href="https://www.google.com/maps?q=' + encodeURIComponent(i.lat + ',' + i.lon) + '">' + donde + '</a>';
      return [esc_(i.nombre), fCorta(i.fecha) + ' ' + esc_(i.hora), (parseInt(i.distanciaM, 10) >= 1000 ? (parseInt(i.distanciaM, 10) / 1000).toFixed(1) + ' km' : i.distanciaM + ' m'), donde];
    }));
  }
  html += '<p style="color:#5B6573;font-size:12px;margin-top:24px">Mail automático del sistema de asistencia. Llega los lunes a las 8 con la semana anterior.</p></div>';
  var asunto = 'Asistencia semana ' + fCorta(desde) + ' al ' + fCorta(hasta) + ' · ' + (pct === null ? 'sin turnos' : pct + '% a tiempo, ' + tot.tarde + ' tardes, ' + tot.faltas + ' faltas');
  return { asunto: asunto, html: html };
}

/** Activador lunes 8:00. */
function resumenSemanal() {
  LEIDAS_ = {};
  var c = configSemanal_(), emails = emailsValidos_(c.emails);
  if (!c.activo || !emails.length) return;
  var s = semanaAnterior_(ahora_().fecha);
  var m = armarSemanal_(s.desde, s.hasta);
  MailApp.sendEmail({ to: emails.join(','), subject: m.asunto, htmlBody: m.html });
}

/** Portal: manda ahora el mail de la última semana completa a los destinatarios guardados. */
function accionSemanalPrueba_() {
  var emails = emailsValidos_(configSemanal_().emails);
  if (!emails.length) return { ok: false, error: 'Primero guardá al menos un mail.' };
  var s = semanaAnterior_(ahora_().fecha);
  var m = armarSemanal_(s.desde, s.hasta);
  try { MailApp.sendEmail({ to: emails.join(','), subject: '[Prueba] ' + m.asunto, htmlBody: m.html }); }
  catch (err) { return { ok: false, error: 'No se pudo mandar: falta autorizar los permisos de mail (corré autorizarAvisos en el editor).' }; }
  return { ok: true, enviadoA: emails, desde: s.desde, hasta: s.hasta };
}
