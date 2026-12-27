const test = require('node:test');
const assert = require('node:assert');
const { crearEntorno } = require('./gas-mock.js');
const diciembre = require('./fixtures/diciembre-2026.json');

const art = (fecha, hora) => Date.parse(`${fecha}T${hora}:00-03:00`);
const SELFIE = 'data:image/jpeg;base64,' + Buffer.from('foto').toString('base64');

function preparar(fecha, hora) {
  const g = crearEntorno(art(fecha, hora));
  g.ctx.setup();
  const admin = g.props.ADMIN_KEY;
  g.llamar({ accion: 'importarCronograma', adminKey: admin, datos: diciembre, forzar: true });
  const a = (accion, datos) => g.llamar(Object.assign({ accion, adminKey: admin }, datos || {}));
  return { g, a };
}
function celularAprobado(g, a, codigo) {
  const token = g.llamar({ accion: 'vincular', codigo, pin: '1234' }).token;
  a('aprobar', { id: a('pendientes').dispositivos.find((d) => d.codigoEmpleado === codigo).id });
  return token;
}

test('justificar una falta: deja de contar como falta y se puede quitar', () => {
  const { g, a } = preparar('2026-12-02', '09:00');
  // El 1/12 el código 4 (1TM) no vino
  let dia = a('dia', { fecha: '2026-12-01' });
  assert.strictEqual(dia.filas.find((f) => f.codigo === '4').estado, 'No vino');
  assert.strictEqual(a('justificar', { codigo: '4', fecha: '2026-12-01', motivo: 'Cualquiera' }).ok, false, 'motivo inválido');
  assert.ok(a('justificar', { codigo: '4', fecha: '2026-12-01', motivo: 'Enfermedad', detalle: 'Certificado', certificado: true }).ok);
  dia = a('dia', { fecha: '2026-12-01' });
  const f4 = dia.filas.find((f) => f.codigo === '4');
  assert.deepStrictEqual([f4.estado, f4.justificacion.motivo, f4.justificacion.certificado], ['Justificada', 'Enfermedad', 'Sí']);
  const p = a('panel', { periodo: 'dia', fecha: '2026-12-01' });
  const e4 = p.empleados.find((e) => e.codigo === '4');
  assert.deepStrictEqual([e4.faltas, e4.justificadas], [0, 1]);
  assert.ok(a('quitarJustificacion', { codigo: '4', fecha: '2026-12-01' }).ok);
  assert.strictEqual(a('dia', { fecha: '2026-12-01' }).filas.find((f) => f.codigo === '4').estado, 'No vino');
  // No se justifica un día que tiene entrada
  a('cargaManual', { codigo: '2', fecha: '2026-12-01', hora: '06:00' });
  assert.match(a('justificar', { codigo: '2', fecha: '2026-12-01', motivo: 'Permiso' }).error, /no es una falta/);
});

test('cambiar el turno de un día, intercambiar y recalcular una entrada ya hecha', () => {
  const { g, a } = preparar('2026-12-01', '09:00');
  // Código 3: 5TT 14:00 el 1/12 → pasa a 4INT 10-18
  let r = a('cambiarTurno', { fecha: '2026-12-01', codigo: '3', valor: '4INT 10-18', motivo: 'Pedido' });
  assert.ok(r.ok, r.error);
  assert.deepStrictEqual([r.cambios[0].antes, r.cambios[0].ahora], ['5TT', '4INT 10-18']);
  assert.strictEqual(a('turnoDe', { codigo: '3', fecha: '2026-12-01' }).turno.entrada, '10:00');
  assert.strictEqual(a('cambiarTurno', { fecha: '2026-12-01', codigo: '3', valor: 'XYZ' }).ok, false, 'código inválido');
  // Intercambio entre 2 (2TM) y 4 (1TM)
  r = a('cambiarTurno', { fecha: '2026-12-01', codigo: '2', con: '4' });
  assert.ok(r.ok, r.error);
  assert.strictEqual(a('turnoDe', { codigo: '2', fecha: '2026-12-01' }).turno.valor, '1TM');
  assert.strictEqual(a('turnoDe', { codigo: '4', fecha: '2026-12-01' }).turno.valor, '2TM');
  assert.strictEqual(a('cambios', { mes: 12, anio: 2026 }).cambios.length, 3);
  // Si ya fichó, se recalcula: el 3 ficha 09:32 (A horario con 4INT 10-18, se presenta 09:30); lo pasan a 1TM 05:00 → Tarde
  const token = celularAprobado(g, a, '3');
  const qr = g.llamar({ accion: 'qr', pantallaKey: g.props.PANTALLA_KEY });
  g.fijarHora(art('2026-12-01', '09:32'));
  assert.strictEqual(g.llamar({ accion: 'fichar', token, w: qr.w, t: qr.t, selfie: SELFIE }).ok, false, 'QR viejo');
  const qr2 = g.llamar({ accion: 'qr', pantallaKey: g.props.PANTALLA_KEY });
  assert.strictEqual(g.llamar({ accion: 'fichar', token, w: qr2.w, t: qr2.t, selfie: SELFIE }).registro.estado, 'A horario');
  a('cambiarTurno', { fecha: '2026-12-01', codigo: '3', valor: '1TM' });
  assert.strictEqual(a('dia', { fecha: '2026-12-01' }).filas.find((f) => f.codigo === '3').estado, 'Tarde');
});

test('grilla de selfies y marcar para revisar', () => {
  const { g, a } = preparar('2026-12-01', '13:58');
  const token = celularAprobado(g, a, '3');
  const qr = g.llamar({ accion: 'qr', pantallaKey: g.props.PANTALLA_KEY });
  const reg = g.llamar({ accion: 'fichar', token, w: qr.w, t: qr.t, selfie: SELFIE }).registro;
  let s = a('selfiesDia', { fecha: '2026-12-01' });
  assert.strictEqual(s.fotos.length, 1);
  assert.match(s.fotos[0].foto, /^data:image\/jpeg;base64,/);
  assert.ok(a('marcarRevision', { id: reg.id, marcar: true }).ok);
  assert.match(a('selfiesDia', { fecha: '2026-12-01' }).fotos[0].revision, /^Revisar/);
  assert.match(a('dia', { fecha: '2026-12-01' }).filas.find((f) => f.codigo === '3').revision, /^Revisar/);
  a('marcarRevision', { id: reg.id, marcar: false });
  assert.strictEqual(a('selfiesDia', { fecha: '2026-12-01' }).fotos[0].revision, '');
});

test('mis llegadas: el empleado ve su mes', () => {
  const { g, a } = preparar('2026-12-03', '09:00');
  const token = celularAprobado(g, a, '2');
  a('cargaManual', { codigo: '2', fecha: '2026-12-01', hora: '06:20' });
  const r = g.llamar({ accion: 'misLlegadas', token });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.mes, '2026-12');
  assert.ok(r.dias.length >= 2 && r.dias[0].fecha >= r.dias[1].fecha, 'del más nuevo al más viejo');
  assert.strictEqual(r.dias.find((d) => d.fecha === '2026-12-01').estado, 'Tarde');
  assert.strictEqual(r.totales.tarde, 1);
  assert.strictEqual(g.llamar({ accion: 'misLlegadas', token: 'otro' }).ok, false);
});

test('avisos: configuración, activadores, aviso de ausencia una sola vez y resumen', () => {
  const { g, a } = preparar('2026-12-01', '04:10');
  assert.strictEqual(a('avisos', { guardar: true, activos: true, emails: 'no-es-mail' }).ok, false);
  // Activadores de una versión anterior (revisión cada 10 min): se reemplazan.
  g.activadores.push('revisarAusencias', 'resumenDelDia');
  let r = a('avisos', { guardar: true, activos: true, emails: 'encargado@ejemplo.com', resumen: true });
  assert.ok(r.ok, r.error);
  assert.deepStrictEqual([r.activos, r.minutos, r.resumen], [true, 29, true]);
  assert.deepStrictEqual(g.activadores.sort(), ['resumenDelDia', 'resumenSemanal', 'revisarAusencias']);
  a('avisos', { guardar: true, activos: true, emails: 'encargado@ejemplo.com', resumen: true });
  assert.strictEqual(g.activadores.length, 3, 'no duplica activadores');
  // 1TM entra 05:00 (se presenta 04:30): a las 04:30 todavía no avisa, a las 04:31 (29 min antes) sí
  g.fijarHora(art('2026-12-01', '04:30'));
  g.ctx.revisarAusencias();
  assert.strictEqual(g.mails.length, 0);
  g.fijarHora(art('2026-12-01', '04:31'));
  g.ctx.revisarAusencias();
  assert.strictEqual(g.mails.length, 1);
  assert.match(g.mails[0].subject, /No fichó/);
  assert.match(g.mails[0].htmlBody, /tenía que estar 04:30/);
  g.fijarHora(art('2026-12-01', '04:41'));
  g.ctx.revisarAusencias();
  assert.strictEqual(g.mails.length, 1, 'no repite el aviso');
  assert.ok(a('avisoPrueba').ok);
  g.fijarHora(art('2026-12-01', '23:30'));
  g.ctx.resumenDelDia();
  assert.match(g.mails[g.mails.length - 1].subject, /Resumen de llegadas 2026-12-01/);
});
