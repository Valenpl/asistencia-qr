const test = require('node:test');
const assert = require('node:assert');
const { crearEntorno } = require('./gas-mock.js');
const diciembre = require('./fixtures/diciembre-2026.json');

const art = (fecha, hora) => Date.parse(`${fecha}T${hora}:00-03:00`);

function preparar(fecha, hora) {
  const g = crearEntorno(art(fecha, hora));
  g.ctx.setup();
  const admin = g.props.ADMIN_KEY;
  g.llamar({ accion: 'importarCronograma', adminKey: admin, datos: diciembre, forzar: true });
  const a = (accion, datos) => g.llamar(Object.assign({ accion, adminKey: admin }, datos || {}));
  return { g, a };
}

test('borrar una carga manual: vuelve a ser falta y queda en Auditoria', () => {
  const { g, a } = preparar('2026-12-03', '09:00');
  assert.ok(a('cargaManual', { codigo: '4', fecha: '2026-12-01', hora: '05:02', nota: 'Sin batería' }).ok);
  const lista = a('manuales').manuales;
  assert.strictEqual(lista.length, 1);
  assert.deepStrictEqual([lista[0].codigo, lista[0].fecha, lista[0].hora, lista[0].nota], ['4', '2026-12-01', '05:02', 'Sin batería']);
  assert.strictEqual(a('dia', { fecha: '2026-12-01' }).filas.find((f) => f.codigo === '4').estado, 'A horario');
  const r = a('borrarManual', { id: lista[0].id });
  assert.ok(r.ok, r.error);
  assert.strictEqual(a('manuales').manuales.length, 0);
  assert.strictEqual(a('dia', { fecha: '2026-12-01' }).filas.find((f) => f.codigo === '4').estado, 'No vino');
  const aud = g.libro.getSheetByName('Auditoria').datos;
  assert.strictEqual(aud.length, 2);
  assert.match(String(aud[1][2]), /2026-12-01 05:02/);
  assert.strictEqual(a('borrarManual', { id: lista[0].id }).ok, false, 'ya no existe');
});

test('no se puede borrar un fichaje con QR', () => {
  const { g, a } = preparar('2026-12-03', '09:00');
  a('cargaManual', { codigo: '4', fecha: '2026-12-01', hora: '05:02' });
  const hoja = g.libro.getSheetByName('Registros');
  const cols = hoja.datos[0], fila = hoja.datos[1];
  fila[cols.indexOf('origen')] = 'qr';
  const id = String(fila[cols.indexOf('id')]).replace(/^'/, '');
  const r = a('borrarManual', { id });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /Solo se pueden borrar cargas manuales/);
});

test('mes de un empleado día por día', () => {
  const { a } = preparar('2026-12-05', '12:00');
  a('cargaManual', { codigo: '4', fecha: '2026-12-01', hora: '05:20' });
  a('justificar', { codigo: '4', fecha: '2026-12-02', motivo: 'Enfermedad', certificado: true });
  const r = a('mesEmpleado', { codigo: '4', anio: 2026, mes: 12 });
  assert.ok(r.ok, r.error);
  assert.ok(r.dias.length >= 4 && r.dias.every((d) => d.fecha <= '2026-12-05'));
  assert.ok(r.dias.every((d, i) => i === 0 || r.dias[i - 1].fecha < d.fecha), 'ordenado por fecha');
  const d1 = r.dias.find((d) => d.fecha === '2026-12-01'), d2 = r.dias.find((d) => d.fecha === '2026-12-02');
  assert.deepStrictEqual([d1.estado, d1.origen, d1.hora], ['Tarde', 'manual', '05:20']);
  assert.deepStrictEqual([d2.estado, d2.justificacion.motivo], ['Justificada', 'Enfermedad']);
  assert.strictEqual(r.totales.tarde, 1); assert.strictEqual(r.totales.justificadas, 1);
  assert.strictEqual(r.totales.promedioTardeMin, 20);
  assert.strictEqual(a('mesEmpleado', { codigo: 'NOEXISTE', anio: 2026, mes: 12 }).ok, false);
});

test('vista previa del cierre: cuenta todo sin borrar nada', () => {
  const { a } = preparar('2027-01-05', '12:00');
  a('cargaManual', { codigo: '4', fecha: '2026-12-01', hora: '05:00' });
  a('justificar', { codigo: '4', fecha: '2026-12-02', motivo: 'Permiso' });
  const p = a('previaCierre', { anio: 2026, mes: 12 });
  assert.ok(p.ok);
  assert.strictEqual(p.terminado, true);
  assert.strictEqual(p.registros, 1);
  assert.ok(p.asignaciones > 100);
  assert.strictEqual(p.cambiosYJustificaciones, 1);
  assert.ok(p.faltasSinJustificar > 0);
  assert.strictEqual(a('previaCierre', { anio: 2026, mes: 12 }).registros, 1, 'no borra');
  assert.strictEqual(a('previaCierre', { anio: 2027, mes: 1 }).terminado, false);
});
