const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const C = require('../backend/Core.js');

const turnos = C.mapaTurnos(C.TURNOS_DEFAULT);
const hmac = (clave, texto) => crypto.createHmac('sha256', clave).update(texto).digest();

test('código de puesto con su horario y tarea', () => {
  const r = C.interpretarCelda('3tm', turnos);
  assert.ok(r.ok);
  assert.deepStrictEqual([r.turno.codigo, r.turno.entrada, r.turno.tarea], ['3TM', '06:00', '3. Aceites']);
});

test('puesto con horario cambiado mantiene la tarea', () => {
  const r = C.interpretarCelda('4INT 10-18', turnos);
  assert.ok(r.ok);
  assert.deepStrictEqual([r.turno.codigo, r.turno.entrada, r.turno.salida, r.turno.tarea], ['4INT', '10:00', '18:00', '4. Limpieza']);
});

test('horario especial sin puesto y con media hora', () => {
  const r = C.interpretarCelda('20:30-24', turnos);
  assert.ok(r.ok);
  assert.deepStrictEqual([r.turno.codigo, r.turno.entrada, r.turno.salida], ['ESP', '20:30', '24:00']);
});

test('franco no ficha, celda vacía no asigna', () => {
  assert.strictEqual(C.interpretarCelda('F', turnos).turno.ficha, false);
  assert.strictEqual(C.interpretarCelda('  ', turnos).turno, null);
});

test('errores de escritura', () => {
  assert.strictEqual(C.interpretarCelda('REVISAR', turnos).ok, false);
  assert.strictEqual(C.interpretarCelda('9TM', turnos).ok, false);
  assert.strictEqual(C.interpretarCelda('F 10-18', turnos).ok, false);
  assert.strictEqual(C.interpretarCelda('25-30', turnos).ok, false);
});

test('entrada: se presentan 30 min antes; 05:35 es tarde para un turno de las 06:00', () => {
  assert.strictEqual(C.horaPresentarse('06:00'), '05:30');
  assert.strictEqual(C.horaPresentarse('22:00'), '21:30');
  assert.strictEqual(C.horaPresentarse('00:15'), '23:45');
  assert.strictEqual(C.estadoLlegada('06:00', '05:10').estado, 'Temprano');
  assert.strictEqual(C.estadoLlegada('06:00', '05:29').estado, 'Temprano');
  assert.strictEqual(C.estadoLlegada('06:00', '05:30').estado, 'A horario');
  assert.strictEqual(C.estadoLlegada('06:00', '05:34').estado, 'A horario');
  assert.deepStrictEqual(C.estadoLlegada('06:00', '05:35'), { estado: 'Tarde', diferenciaMin: 5 });
  assert.deepStrictEqual(C.estadoLlegada('06:00', '06:02'), { estado: 'Tarde', diferenciaMin: 32 });
});

test('llegada que cruza la medianoche', () => {
  const r = C.estadoLlegada('00:00', '23:25');
  assert.deepStrictEqual([r.estado, r.diferenciaMin], ['Temprano', -5]);
  assert.deepStrictEqual(C.estadoLlegada('00:10', '23:41'), { estado: 'A horario', diferenciaMin: 1 });
});

test('salida: a su hora o después es fuera de ciclo; turnos que cruzan la medianoche', () => {
  assert.deepStrictEqual(C.estadoSalida('06:00', '14:00', 13 * 60 + 40), { estado: 'Salida OK', diferenciaMin: -20 });
  assert.deepStrictEqual(C.estadoSalida('06:00', '14:00', 14 * 60), { estado: 'Fuera de ciclo', diferenciaMin: 0 });
  assert.strictEqual(C.finDeTurnoMin('16:00', '24:00'), 1440);
  assert.strictEqual(C.finDeTurnoMin('22:00', '06:00'), 1800);
  assert.strictEqual(C.estadoSalida('22:00', '06:00', 1440 + 5 * 60 + 45).estado, 'Salida OK');
  assert.deepStrictEqual(C.estadoSalida('22:00', '06:00', 1440 + 6 * 60 + 10), { estado: 'Fuera de ciclo', diferenciaMin: 10 });
  assert.strictEqual(C.estadoSalida('16:00', '24:00', 1440 + 3).estado, 'Fuera de ciclo');
});

test('presentismo y utilidades de fecha', () => {
  assert.deepStrictEqual([0, 1, 2, 3, 5].map(C.estadoPresentismo), ['Bien', 'En riesgo', 'En riesgo', 'Perdido', 'Perdido']);
  assert.strictEqual(C.sumarDias('2026-12-31', 1), '2027-01-01');
  assert.strictEqual(C.sumarDias('2027-03-01', -1), '2027-02-28');
});

test('cronograma de una quincena y franco trabajado con *', () => {
  const T = C.mapaTurnos();
  const r = C.interpretarCronograma({ mes: 12, anio: 2026, desde: 16, hasta: 31, filas: [{ codigo: '4', nombre: 'X', dias: Array.from({ length: 31 }, (_, i) => (i === 19 ? '2TM*' : '1TM')) }] }, T);
  assert.strictEqual(r.errores.length, 0);
  assert.deepStrictEqual([r.desde, r.hasta, r.asignaciones.length], ['2026-12-16', '2026-12-31', 16]);
  const f = r.asignaciones.find((a) => a.fecha === '2026-12-20');
  assert.deepStrictEqual([f.valor, f.turno, f.entrada, f.francoTrabajado], ['2TM*', '2TM', '06:00', true]);
  assert.strictEqual(C.interpretarCelda('F*', T).ok, false);
  assert.strictEqual(C.interpretarCelda('*', T).ok, false);
  assert.strictEqual(C.interpretarCelda('4INT 10-18*', T).turno.entrada, '10:00');
  assert.strictEqual(C.interpretarCronograma({ mes: 2, anio: 2027, desde: 20, hasta: 10, filas: [] }, T).errores[0].motivo, 'Rango de días inválido');
});

test('QR: vale la ventana actual y la anterior (15 a 30 s), no más', () => {
  const ahora = Date.UTC(2026, 11, 15, 12, 0, 10);
  const v = C.ventanaQr(ahora);
  const t = C.tokenQr('secreto', 'PUMA-LNG', v, hmac);
  assert.strictEqual(t.length, 16);
  assert.ok(C.validarQr(t, v, 'PUMA-LNG', 'secreto', ahora, hmac).ok);
  assert.ok(C.validarQr(t, v, 'PUMA-LNG', 'secreto', ahora + 15000, hmac).ok);
  assert.strictEqual(C.validarQr(t, v, 'PUMA-LNG', 'secreto', ahora + 30000, hmac).ok, false);
  assert.strictEqual(C.validarQr(t, v + 1, 'PUMA-LNG', 'secreto', ahora, hmac).ok, false, 'ventana futura');
  assert.strictEqual(C.validarQr(t, v, 'OTRA', 'secreto', ahora, hmac).ok, false);
  assert.strictEqual(C.validarQr('x' + t.slice(1), v, 'PUMA-LNG', 'secreto', ahora, hmac).ok, false);
});

test('base64url coincide con Node', () => {
  const b = hmac('k', 'texto');
  assert.strictEqual(C.base64Url(b), b.toString('base64url'));
});

test('cronograma de diciembre real: asignaciones y celdas a revisar', () => {
  const datos = require('./fixtures/diciembre-2026.json');
  const r = C.interpretarCronograma(datos, turnos);
  const revisar = r.errores.map((e) => `${e.nombre} ${e.dia}`);
  assert.deepStrictEqual(revisar.sort(), ['Empleado Dos 20', 'Empleado Tres 6']);
  const tres = r.asignaciones.find((a) => a.codigoEmpleado === '3' && a.fecha === '2026-12-01');
  assert.deepStrictEqual([tres.turno, tres.entrada, tres.tarea], ['5TT', '14:00', '5. Aplicaciones']);
  const sereno = r.asignaciones.filter((a) => a.codigoEmpleado === 'SER');
  assert.ok(sereno.every((a) => a.turno === 'TN'));
});

test('cronograma: empleado repetido, sin código y día inexistente', () => {
  const r = C.interpretarCronograma({ mes: 2, anio: 2027, filas: [
    { codigo: 3, nombre: 'Tres', dias: ['1TM'] },
    { codigo: 3, nombre: 'Tres bis', dias: ['F'] },
    { codigo: '', nombre: 'Sin código', dias: ['2TM'] },
    { codigo: 8, nombre: 'Ocho', dias: Array(29).fill(null).concat(['TT15']) }
  ] }, turnos);
  assert.deepStrictEqual(r.errores.map((e) => e.motivo), ['Empleado repetido (código 3)', 'Falta el código del empleado', 'Ese día no existe en el mes']);
});
