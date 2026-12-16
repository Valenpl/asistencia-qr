/**
 * Core.js — lógica pura del sistema de asistencia (sin APIs de Google).
 * Corre igual en Apps Script y en Node (para los tests).
 */

var TOLERANCIA_TARDE_MIN = 5;      // hasta +5 min es "A horario"
var TOLERANCIA_TEMPRANO_MIN = 10;  // 10 min antes o más es "Temprano"
var VENTANA_QR_SEG = 15;           // el QR de la pantalla cambia cada 15 s
var QR_VENTANAS_VIEJAS = 1;        // además del vigente se acepta el anterior: un QR sirve entre 15 y 30 s desde que aparece
                                   // (se valida apenas se escanea; después el celular trabaja con un ticket, ver Ubicacion.js)

var TURNOS_DEFAULT = [
  { codigo: '1TM', nombre: 'Puesto 1 · Mañana 5 a 13', entrada: '05:00', salida: '13:00', tarea: '1. Aplicaciones', ficha: true },
  { codigo: '2TM', nombre: 'Puesto 2 · Mañana 6 a 14', entrada: '06:00', salida: '14:00', tarea: '2. Turno', ficha: true },
  { codigo: '3TM', nombre: 'Puesto 3 · Mañana 6 a 14', entrada: '06:00', salida: '14:00', tarea: '3. Aceites', ficha: true },
  { codigo: '4INT', nombre: 'Puesto 4 · Intermedio 8 a 16', entrada: '08:00', salida: '16:00', tarea: '4. Limpieza', ficha: true },
  { codigo: '5TT', nombre: 'Puesto 5 · Tarde 14 a 22', entrada: '14:00', salida: '22:00', tarea: '5. Aplicaciones', ficha: true },
  { codigo: '6TT', nombre: 'Puesto 6 · Tarde 14 a 22', entrada: '14:00', salida: '22:00', tarea: '6. Turno', ficha: true },
  { codigo: '7TT', nombre: 'Puesto 7 · Tarde 16 a 24', entrada: '16:00', salida: '24:00', tarea: '7. Aceites', ficha: true },
  { codigo: 'TM5', nombre: 'Refuerzo mañana 5 a 13', entrada: '05:00', salida: '13:00', tarea: '', ficha: true },
  { codigo: 'TM6', nombre: 'Refuerzo mañana 6 a 14', entrada: '06:00', salida: '14:00', tarea: '', ficha: true },
  { codigo: 'INT', nombre: 'Refuerzo intermedio 8 a 16', entrada: '08:00', salida: '16:00', tarea: '', ficha: true },
  { codigo: 'TT14', nombre: 'Refuerzo tarde 14 a 22', entrada: '14:00', salida: '22:00', tarea: '', ficha: true },
  { codigo: 'TT15', nombre: 'Refuerzo tarde 15 a 23', entrada: '15:00', salida: '23:00', tarea: '', ficha: true },
  { codigo: 'TT16', nombre: 'Refuerzo tarde 16 a 24', entrada: '16:00', salida: '24:00', tarea: '', ficha: true },
  // Horario del turno noche a confirmar con la estación.
  { codigo: 'TN', nombre: 'Noche (sereno)', entrada: '22:00', salida: '06:00', tarea: '', ficha: true },
  { codigo: 'F', nombre: 'Franco', entrada: '', salida: '', tarea: '', ficha: false },
  { codigo: 'V', nombre: 'Vacaciones', entrada: '', salida: '', tarea: '', ficha: false },
  { codigo: 'L', nombre: 'Licencia / enfermedad', entrada: '', salida: '', tarea: '', ficha: false },
  { codigo: 'OE', nombre: 'En otra estación', entrada: '', salida: '', tarea: '', ficha: false },
  { codigo: 'CAP', nombre: 'Capacitación o reunión fuera', entrada: '', salida: '', tarea: '', ficha: false }
];

/** Arma un mapa código → turno a partir de una lista (la hoja Turnos o los default). */
function mapaTurnos(lista) {
  var m = {};
  (lista || TURNOS_DEFAULT).forEach(function (t) {
    m[String(t.codigo).trim().toUpperCase()] = {
      codigo: String(t.codigo).trim().toUpperCase(),
      nombre: t.nombre || '',
      entrada: t.entrada ? normalizarHora(t.entrada) : '',
      salida: t.salida ? normalizarHora(t.salida) : '',
      tarea: t.tarea || '',
      ficha: t.ficha === true || String(t.ficha).toLowerCase() === 'sí' || String(t.ficha).toLowerCase() === 'si' || String(t.ficha).toLowerCase() === 'true'
    };
  });
  return m;
}

/** "5" → "05:00", "20:30" → "20:30". Devuelve null si no es una hora válida (0 a 24). */
function normalizarHora(valor) {
  var s = String(valor).trim();
  var m = s.match(/^(\d{1,2})(?::(\d{2}))?$/);
  if (!m) return null;
  var h = parseInt(m[1], 10);
  var min = m[2] ? parseInt(m[2], 10) : 0;
  if (h > 24 || min > 59 || (h === 24 && min > 0)) return null;
  return (h < 10 ? '0' : '') + h + ':' + (min < 10 ? '0' : '') + min;
}

function minutosDelDia(hhmm) {
  var p = hhmm.split(':');
  return parseInt(p[0], 10) * 60 + parseInt(p[1], 10);
}

/**
 * Interpreta lo que el encargado escribió en una celda del cronograma.
 *   "3TM"         → puesto 3 con su horario y tarea
 *   "4INT 10-18"  → puesto 4 (tarea Limpieza) pero de 10 a 18
 *   "10-18"       → horario especial sin puesto
 *   "F", "V"…     → no trabaja (ficha: false)
 * Devuelve { ok, turno } o { ok: false, motivo }. Celda vacía → { ok: true, turno: null }.
 */
function interpretarCelda(valor, turnos) {
  if (valor === null || valor === undefined) return { ok: true, turno: null };
  var s = String(valor).trim().toUpperCase().replace(/\s+/g, ' ');
  if (s === '') return { ok: true, turno: null };

  if (turnos[s]) return { ok: true, turno: copiarTurno(turnos[s], s) };

  var conHora = s.match(/^([A-Z0-9]+) (\d{1,2}(?::\d{2})?) ?- ?(\d{1,2}(?::\d{2})?)$/);
  if (conHora) {
    var base = turnos[conHora[1]];
    if (!base) return { ok: false, motivo: 'El código "' + conHora[1] + '" no existe' };
    if (!base.ficha) return { ok: false, motivo: '"' + conHora[1] + '" es un día sin trabajar, no lleva horario' };
    var e1 = normalizarHora(conHora[2]), s1 = normalizarHora(conHora[3]);
    if (!e1 || !s1) return { ok: false, motivo: 'Horario inválido' };
    var t = copiarTurno(base, s);
    t.entrada = e1; t.salida = s1; t.horarioCambiado = true;
    return { ok: true, turno: t };
  }

  var soloHora = s.match(/^(\d{1,2}(?::\d{2})?) ?- ?(\d{1,2}(?::\d{2})?)$/);
  if (soloHora) {
    var e2 = normalizarHora(soloHora[1]), s2 = normalizarHora(soloHora[2]);
    if (!e2 || !s2) return { ok: false, motivo: 'Horario inválido' };
    return { ok: true, turno: { codigo: 'ESP', valor: s, nombre: 'Horario especial', entrada: e2, salida: s2, tarea: '', ficha: true, horarioCambiado: true } };
  }

  return { ok: false, motivo: 'Código no reconocido' };
}

function copiarTurno(t, valor) {
  return { codigo: t.codigo, valor: valor, nombre: t.nombre, entrada: t.entrada, salida: t.salida, tarea: t.tarea, ficha: t.ficha, horarioCambiado: false };
}

function diasDelMes(mes, anio) {
  return new Date(anio, mes, 0).getDate();
}

function fechaISO(anio, mes, dia) {
  return anio + '-' + (mes < 10 ? '0' : '') + mes + '-' + (dia < 10 ? '0' : '') + dia;
}

/**
 * Convierte la grilla del Excel en asignaciones (una por empleado y día).
 * entrada: { mes, anio, filas: [{ codigo, nombre, dias: [valor día 1, …, día 31] }] }
 * salida:  { asignaciones: [...], errores: [{ fila, nombre, dia, valor, motivo }] }
 */
function interpretarCronograma(datos, turnos) {
  var asignaciones = [], errores = [];
  var mes = parseInt(datos.mes, 10), anio = parseInt(datos.anio, 10);
  if (!(mes >= 1 && mes <= 12) || !(anio >= 2020 && anio <= 2100)) {
    return { asignaciones: [], errores: [{ fila: 0, nombre: '', dia: null, valor: '', motivo: 'Mes o año inválido' }] };
  }
  var nDias = diasDelMes(mes, anio);
  var vistos = {};

  (datos.filas || []).forEach(function (f, i) {
    var fila = i + 1;
    var codigo = f.codigo === null || f.codigo === undefined ? '' : String(f.codigo).trim().toUpperCase();
    var dias = f.dias || [];
    var tieneAlgo = dias.some(function (v) { return v !== null && v !== undefined && String(v).trim() !== ''; });
    if (!codigo && !tieneAlgo) return; // fila vacía
    if (!codigo) { errores.push({ fila: fila, nombre: f.nombre || '', dia: null, valor: '', motivo: 'Falta el código del empleado' }); return; }
    if (vistos[codigo]) { errores.push({ fila: fila, nombre: f.nombre || '', dia: null, valor: codigo, motivo: 'Empleado repetido (código ' + codigo + ')' }); return; }
    vistos[codigo] = true;

    for (var d = 1; d <= 31; d++) {
      var valor = dias[d - 1];
      var r = interpretarCelda(valor, turnos);
      if (d > nDias) {
        if (r.turno) errores.push({ fila: fila, nombre: f.nombre || '', dia: d, valor: String(valor), motivo: 'Ese día no existe en el mes' });
        continue;
      }
      if (!r.ok) { errores.push({ fila: fila, nombre: f.nombre || '', dia: d, valor: String(valor), motivo: r.motivo }); continue; }
      if (!r.turno) continue;
      asignaciones.push({
        fecha: fechaISO(anio, mes, d), codigoEmpleado: codigo, nombre: f.nombre || '',
        valor: r.turno.valor, turno: r.turno.codigo, entrada: r.turno.entrada, salida: r.turno.salida,
        tarea: r.turno.tarea, ficha: r.turno.ficha
      });
    }
  });
  return { asignaciones: asignaciones, errores: errores };
}

/**
 * Compara la hora de llegada con la esperada.
 * diferencia < 0 = llegó antes. Temprano: 10 min antes o más. A horario: hasta 5 min tarde. Tarde: más de 5.
 */
function estadoLlegada(entradaEsperada, horaReal) {
  var dif = minutosDelDia(horaReal) - minutosDelDia(entradaEsperada);
  if (dif < -720) dif += 1440;   // cruza la medianoche
  if (dif >= 720) dif -= 1440;
  var estado = dif <= -TOLERANCIA_TEMPRANO_MIN ? 'Temprano' : (dif <= TOLERANCIA_TARDE_MIN ? 'A horario' : 'Tarde');
  return { estado: estado, diferenciaMin: dif };
}

/** Número de ventana de 30 s para un instante (ms desde 1970). */
function ventanaQr(ms) {
  return Math.floor(ms / 1000 / VENTANA_QR_SEG);
}

/** Token del QR: HMAC-SHA256(secreto, "estacion:ventana"), primeros 16 caracteres en base64url. hmacFn(clave, texto) → bytes. */
function tokenQr(secreto, estacion, ventana, hmacFn) {
  return base64Url(hmacFn(secreto, estacion + ':' + ventana)).slice(0, 16);
}

/** Acepta el QR de la ventana actual o de las QR_VENTANAS_VIEJAS anteriores (entre 15 y 30 s de vida). */
function validarQr(token, ventanaDelToken, estacion, secreto, ahoraMs, hmacFn) {
  var actual = ventanaQr(ahoraMs);
  var v = parseInt(ventanaDelToken, 10);
  if (!(v <= actual && v >= actual - QR_VENTANAS_VIEJAS)) return { ok: false, motivo: 'El QR venció. Escaneá el que está en la pantalla ahora.' };
  if (tokenQr(secreto, estacion, v, hmacFn) !== String(token)) return { ok: false, motivo: 'QR inválido.' };
  return { ok: true };
}

function base64Url(bytes) {
  var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  var out = '', i;
  var b = [];
  for (i = 0; i < bytes.length; i++) b.push(bytes[i] & 255);
  for (i = 0; i < b.length; i += 3) {
    var n = (b[i] << 16) | ((b[i + 1] || 0) << 8) | (b[i + 2] || 0);
    out += chars[(n >> 18) & 63] + chars[(n >> 12) & 63];
    if (i + 1 < b.length) out += chars[(n >> 6) & 63];
    if (i + 2 < b.length) out += chars[n & 63];
  }
  return out;
}

/** PIN: 4 dígitos. */
function pinValido(pin) {
  return /^\d{4}$/.test(String(pin || ''));
}

if (typeof module !== 'undefined') {
  module.exports = {
    TURNOS_DEFAULT: TURNOS_DEFAULT, mapaTurnos: mapaTurnos, normalizarHora: normalizarHora, interpretarCelda: interpretarCelda,
    interpretarCronograma: interpretarCronograma, estadoLlegada: estadoLlegada, ventanaQr: ventanaQr, tokenQr: tokenQr,
    validarQr: validarQr, base64Url: base64Url, pinValido: pinValido, diasDelMes: diasDelMes, fechaISO: fechaISO
  };
}
