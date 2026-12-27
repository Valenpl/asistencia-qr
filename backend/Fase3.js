/**
 * Fase3.js — borrar una carga manual, ver el mes de un empleado día por día
 * y la vista previa antes de cerrar un mes.
 */

// ---------- Cargas manuales

/** Las últimas cargas a mano (entradas y salidas), de la fecha más nueva a la más vieja. */
function accionManuales_() {
  var entradas = leer_('Registros').filter(function (r) { return r.origen === 'manual'; }).map(function (r) {
    return { id: r.id, tipo: 'Entrada', fechaHora: r.fechaHora, fecha: r.fecha, hora: r.hora, codigo: r.codigoEmpleado, nombre: r.nombre, estado: r.estado, nota: r.nota };
  });
  var salidas = leer_('Salidas').filter(function (s) { return s.origen === 'manual'; }).map(function (s) {
    return { id: s.id, tipo: 'Salida', fechaHora: s.fechaHora, fecha: s.fechaTurno, hora: s.hora, codigo: s.codigoEmpleado, nombre: s.nombre, estado: s.estado, nota: s.nota };
  });
  var lista = entradas.concat(salidas)
    .sort(function (a, b) { return a.fechaHora < b.fechaHora ? 1 : (a.fechaHora > b.fechaHora ? -1 : 0); })
    .slice(0, 10);
  lista.forEach(function (x) { delete x.fechaHora; });
  return { ok: true, manuales: lista };
}

/** Borra una carga manual (nunca un fichaje con QR) y lo deja anotado en la hoja Auditoria. */
function accionBorrarManual_(req) {
  return conLock_(function () {
    var hoja = 'Registros';
    var r = leer_('Registros').filter(function (x) { return x.id === req.id; })[0];
    if (!r) { hoja = 'Salidas'; r = leer_('Salidas').filter(function (x) { return x.id === req.id; })[0]; }
    if (!r) return { ok: false, error: 'Esa carga ya no existe.' };
    if (r.origen !== 'manual') return { ok: false, error: 'Solo se pueden borrar cargas manuales, nunca un fichaje con QR.' };
    borrarDonde_(hoja, function (x) { return x.id === req.id; });
    agregar_('Auditoria', { fechaHora: ahora_().fechaHora, accion: hoja === 'Salidas' ? 'Borrar salida manual' : 'Borrar carga manual',
      detalle: r.nombre + ' (' + r.codigoEmpleado + ') ' + r.fecha + ' ' + r.hora + (r.nota ? ' · ' + r.nota : '') });
    return { ok: true, nombre: r.nombre, fecha: r.fecha, hora: r.hora };
  });
}

// ---------- El mes de un empleado

/** req: { codigo, anio, mes } → cada día del mes hasta hoy, con su turno, llegada y estado. */
function accionMesEmpleado_(req) {
  var emp = empleado_(req.codigo);
  if (!emp) return { ok: false, error: 'Empleado no encontrado.' };
  var prefijo = fechaISO(parseInt(req.anio, 10), parseInt(req.mes, 10), 1).slice(0, 7);
  var t = ahora_(), c = emp.codigo.toUpperCase();
  var deEl = function (x) { return x.fecha.slice(0, 7) === prefijo && x.codigoEmpleado.toUpperCase() === c; };
  var regs = {};
  leer_('Registros').filter(deEl).forEach(function (r) { regs[r.fecha] = r; });
  var just = {};
  leer_('Justificaciones').filter(deEl).forEach(function (j) { just[j.fecha] = j; });
  var cambios = {};
  leer_('Cambios').filter(deEl).forEach(function (x) { cambios[x.fecha] = true; });
  var salidas = {};
  leer_('Salidas').filter(function (s) { return s.fechaTurno.slice(0, 7) === prefijo && mismo_(s.codigoEmpleado, c); }).forEach(function (s) { salidas[s.fechaTurno] = s; });
  var dias = [];
  leer_('Cronograma').filter(function (a) { return deEl(a) && a.fecha <= t.fecha; }).forEach(function (a) {
    var r = regs[a.fecha]; delete regs[a.fecha];
    var j = just[a.fecha], estado;
    if (r) estado = r.estado;
    else if (a.ficha !== 'true') estado = 'Franco';
    else if (j) estado = 'Justificada';
    else if (a.fecha < t.fecha) estado = 'No vino';
    else estado = 'Pendiente';
    var dia = diaEmpleado_(a.fecha, a.valor, a.ficha === 'true' ? a.entrada : '', r, estado, !r && j ? j : null, !!cambios[a.fecha]);
    dia.salida = r || salidas[a.fecha] ? estadoSalidaDe_(a, salidas[a.fecha], t) : null;
    dias.push(dia);
  });
  Object.keys(regs).forEach(function (f) { var r = regs[f]; dias.push(diaEmpleado_(f, r.turno, r.entradaEsperada, r, r.estado, null, !!cambios[f])); });
  dias.sort(function (a, b) { return a.fecha < b.fecha ? -1 : 1; });
  var tot = { temprano: 0, aHorario: 0, tarde: 0, faltas: 0, justificadas: 0, minutosTarde: 0 };
  dias.forEach(function (d) {
    if (d.estado === 'Temprano') tot.temprano++; else if (d.estado === 'A horario') tot.aHorario++;
    else if (d.estado === 'Tarde') { tot.tarde++; tot.minutosTarde += parseInt(d.diferenciaMin, 10) || 0; }
    else if (d.estado === 'No vino') tot.faltas++; else if (d.estado === 'Justificada') tot.justificadas++;
  });
  tot.promedioTardeMin = tot.tarde ? Math.round(tot.minutosTarde / tot.tarde) : 0;
  return { ok: true, codigo: emp.codigo, nombre: emp.nombre, mes: prefijo, totales: tot, dias: dias };
}

function diaEmpleado_(fecha, turno, entrada, r, estado, j, cambio) {
  return { fecha: fecha, turno: turno, entrada: entrada, hora: r ? r.hora : '', diferenciaMin: r ? r.diferenciaMin : '', estado: estado,
    origen: r ? r.origen : '', selfieId: r ? r.selfieId : '', revision: r ? r.revision : '', cambio: cambio,
    justificacion: j ? { motivo: j.motivo, detalle: j.detalle, certificado: j.certificado } : null };
}

// ---------- Vista previa del cierre de mes

/** req: { anio, mes } → qué se va a archivar y qué quedó pendiente, sin tocar nada. */
function accionPreviaCierre_(req) {
  var prefijo = fechaISO(parseInt(req.anio, 10), parseInt(req.mes, 10), 1).slice(0, 7);
  var t = ahora_();
  var delMes = function (x) { return x.fecha.slice(0, 7) === prefijo; };
  var regs = leer_('Registros').filter(delMes);
  var asig = leer_('Cronograma').filter(delMes);
  var justs = leer_('Justificaciones').filter(delMes);
  var fichado = {}, justificado = {};
  regs.forEach(function (r) { fichado[r.codigoEmpleado.toUpperCase() + '|' + r.fecha] = true; });
  justs.forEach(function (j) { justificado[j.codigoEmpleado.toUpperCase() + '|' + j.fecha] = true; });
  var sinJustificar = asig.filter(function (a) {
    var k = a.codigoEmpleado.toUpperCase() + '|' + a.fecha;
    return a.ficha === 'true' && a.fecha < t.fecha && !fichado[k] && !justificado[k];
  }).length;
  return { ok: true, mes: prefijo, terminado: prefijo < t.fecha.slice(0, 7),
    registros: regs.length, asignaciones: asig.length,
    cambiosYJustificaciones: leer_('Cambios').filter(delMes).length + justs.length,
    intentos: leer_('Intentos').filter(delMes).length,
    salidas: leer_('Salidas').filter(function (s) { return s.fechaTurno.slice(0, 7) === prefijo; }).length,
    selfies: regs.filter(function (r) { return r.selfieId; }).length,
    aRevisar: regs.filter(function (r) { return r.revision; }).length,
    faltasSinJustificar: sinJustificar };
}
