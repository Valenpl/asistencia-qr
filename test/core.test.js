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

test('tolerancias: 10 min antes es temprano, hasta 5 tarde es a horario', () => {
  assert.strictEqual(C.estadoLlegada('06:00', '05:50').estado, 'Temprano');
  assert.strictEqual(C.estadoLlegada('06:00', '05:51').estado, 'A horario');
  assert.strictEqual(C.estadoLlegada('06:00', '06:05').estado, 'A horario');
  assert.strictEqual(C.estadoLlegada('06:00', '06:06').estado, 'Tarde');
  assert.strictEqual(C.estadoLlegada('06:00', '06:06').diferenciaMin, 6);
});

test('llegada que cruza la medianoche', () => {
  const r = C.estadoLlegada('00:00', '23:55');
  assert.deepStrictEqual([r.estado, r.diferenciaMin], ['A horario', -5]);
});

test('QR: vale la ventana actual y las 2 anteriores, no más', () => {
  const ahora = Date.UTC(2026, 11, 15, 12, 0, 10);
  const v = C.ventanaQr(ahora);
  const t = C.tokenQr('secreto', 'PUMA-LNG', v, hmac);
  assert.strictEqual(t.length, 16);
  assert.ok(C.validarQr(t, v, 'PUMA-LNG', 'secreto', ahora, hmac).ok);
  assert.ok(C.validarQr(t, v, 'PUMA-LNG', 'secreto', ahora + 30000, hmac).ok);
  assert.ok(C.validarQr(t, v, 'PUMA-LNG', 'secreto', ahora + 60000, hmac).ok);
  assert.strictEqual(C.validarQr(t, v, 'PUMA-LNG', 'secreto', ahora + 90000, hmac).ok, false);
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
