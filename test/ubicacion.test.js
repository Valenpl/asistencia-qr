const test = require('node:test');
const assert = require('node:assert');
const { crearEntorno } = require('./gas-mock.js');
const diciembre = require('./fixtures/diciembre-2026.json');

const art = (fecha, hora) => Date.parse(`${fecha}T${hora}:00-03:00`);
const SELFIE = 'data:image/jpeg;base64,' + Buffer.from('foto').toString('base64');
// Estación de prueba (un punto cualquiera) y puntos a cierta distancia hacia el norte (1° de latitud ≈ 111 195 m)
const EST = { lat: -34.6, lon: -58.4 };
const alNorte = (m) => ({ lat: EST.lat + m / 111195, lon: EST.lon });

function preparar(hora) {
  const g = crearEntorno(art('2026-12-02', hora));
  g.ctx.setup();
  const admin = g.props.ADMIN_KEY;
  g.llamar({ accion: 'importarCronograma', adminKey: admin, datos: diciembre, forzar: true });
  const a = (accion, datos) => g.llamar(Object.assign({ accion, adminKey: admin }, datos || {}));
  const token = g.llamar({ accion: 'vincular', codigo: '2', pin: '1234' }).token;
  a('aprobar', { id: a('pendientes').dispositivos.find((d) => d.codigoEmpleado === '2').id });
  const qr = () => g.llamar({ accion: 'qr', pantallaKey: g.props.PANTALLA_KEY });
  return { g, a, token, qr };
}

test('distancia y regla distancia ± margen', () => {
  const { g } = preparar('05:55');
  const d = g.ctx.distanciaMetros(EST.lat, EST.lon, alNorte(100).lat, EST.lon);
  assert.ok(Math.abs(d - 100) < 1, 'haversine ' + d);
  assert.strictEqual(g.ctx.evaluarUbicacion(70, 20, 100), 'dentro');
  assert.strictEqual(g.ctx.evaluarUbicacion(80, 50, 100), 'impreciso');
  assert.strictEqual(g.ctx.evaluarUbicacion(30, 400, 100), 'impreciso');
  assert.strictEqual(g.ctx.evaluarUbicacion(4000, 20, 100), 'lejos');
});

test('sin ubicación configurada: ticket y fichaje como antes', () => {
  const { g, token, qr } = preparar('05:55');
  const q = qr();
  const r = g.llamar({ accion: 'reclamarQr', token, w: q.w, t: q.t });
  assert.ok(r.ok); assert.strictEqual(r.pideUbicacion, false);
  const f = g.llamar({ accion: 'fichar', token, ticket: r.ticket, selfie: SELFIE });
  assert.ok(f.ok, f.error); assert.strictEqual(f.registro.hora, '05:55');
  // El camino viejo (w, t) sigue andando mientras el control está apagado
  assert.match(g.llamar({ accion: 'fichar', token, ticket: r.ticket, selfie: SELFIE }).error, /Escaneá el QR de nuevo/, 'ticket de un solo uso');
});

test('control de ubicación: dentro, impreciso, lejos (quema el ticket y lo anota) y hora final', () => {
  const { g, a, token, qr } = preparar('05:55');
  assert.strictEqual(a('ubicacion', { guardar: true, activa: true, radio: 100 }).ok, false, 'sin coordenadas no se activa');
  const u = a('ubicacion', { guardar: true, activa: true, lat: EST.lat, lon: EST.lon, radio: 100 });
  assert.deepStrictEqual([u.activa, u.radio], [true, 100]);

  // El camino viejo queda bloqueado
  let q = qr();
  assert.strictEqual(g.llamar({ accion: 'fichar', token, w: q.w, t: q.t, selfie: SELFIE }).ok, false);

  // QR vencido: 30 s después ya no sirve
  q = qr(); g.fijarHora(art('2026-12-02', '05:55') + 31000);
  assert.strictEqual(g.llamar({ accion: 'reclamarQr', token, w: q.w, t: q.t }).motivo, 'qr');

  // Lejos: se quema el ticket y queda el intento
  q = qr();
  let r = g.llamar({ accion: 'reclamarQr', token, w: q.w, t: q.t });
  assert.ok(r.ok && r.pideUbicacion);
  assert.strictEqual(g.llamar({ accion: 'fichar', token, ticket: r.ticket, selfie: SELFIE }).motivo, 'ubicacion', 'sin ubicación no ficha');
  const lejos = alNorte(4200);
  let v = g.llamar({ accion: 'verificarUbicacion', token, ticket: r.ticket, lat: lejos.lat, lon: lejos.lon, precision: 20 });
  assert.deepStrictEqual([v.ok, v.motivo, v.distanciaM], [false, 'lejos', 4200]);
  const cerca = alNorte(40);
  assert.strictEqual(g.llamar({ accion: 'verificarUbicacion', token, ticket: r.ticket, lat: cerca.lat, lon: cerca.lon, precision: 10 }).motivo, 'ticket', 'ticket quemado');

  // Impreciso: reintenta con el mismo ticket
  g.fijarHora(art('2026-12-02', '06:06'));
  q = qr();
  r = g.llamar({ accion: 'reclamarQr', token, w: q.w, t: q.t });
  v = g.llamar({ accion: 'verificarUbicacion', token, ticket: r.ticket, lat: cerca.lat, lon: cerca.lon, precision: 300 });
  assert.deepStrictEqual([v.ok, v.motivo], [false, 'impreciso']);
  // Ticket en otro celular: no sirve
  const otro = g.llamar({ accion: 'vincular', codigo: '3', pin: '1234' }).token;
  a('aprobar', { id: a('pendientes').dispositivos.find((d) => d.codigoEmpleado === '3').id });
  assert.strictEqual(g.llamar({ accion: 'verificarUbicacion', token: otro, ticket: r.ticket, lat: cerca.lat, lon: cerca.lon, precision: 10 }).motivo, 'ticket');
  v = g.llamar({ accion: 'verificarUbicacion', token, ticket: r.ticket, lat: cerca.lat, lon: cerca.lon, precision: 10 });
  assert.deepStrictEqual([v.ok, v.distanciaM], [true, 40]);

  // La hora que vale es la del final (06:07), no la del escaneo (06:06)
  g.fijarHora(art('2026-12-02', '06:06') + 90000);
  const f = g.llamar({ accion: 'fichar', token, ticket: r.ticket, selfie: SELFIE });
  assert.ok(f.ok, f.error);
  assert.deepStrictEqual([f.registro.hora, f.registro.distanciaM], ['06:07', 40]);

  // El portal ve distancia e intentos
  const dia = a('dia', { fecha: '2026-12-02' });
  assert.strictEqual(dia.filas.find((x) => x.codigo === '2').distanciaM, '40');
  assert.strictEqual(dia.intentos.length, 1);
  assert.deepStrictEqual([dia.intentos[0].distanciaM, dia.intentos[0].despues.hora], ['4200', '06:07']);
  // Del intento rechazado queda desde dónde fue (lat/lon y dirección); del fichaje válido, solo la distancia
  assert.ok(dia.intentos[0].lat && dia.intentos[0].lon);
  assert.match(dia.intentos[0].direccion, /Calle Falsa/);
  const hoja = g.libro.getSheetByName('Intentos').datos;
  assert.deepStrictEqual(hoja[0], ['fechaHora', 'fecha', 'hora', 'codigoEmpleado', 'nombre', 'distanciaM', 'precisionM', 'lat', 'lon', 'direccion', 'tipo']);
  assert.deepStrictEqual(g.libro.getSheetByName('Registros').datos[0].filter((c) => /lat|lon/.test(c)), []);
});

test('ticket vence a los 2 minutos', () => {
  const { g, token, qr } = preparar('05:55');
  const q = qr();
  const r = g.llamar({ accion: 'reclamarQr', token, w: q.w, t: q.t });
  g.fijarHora(art('2026-12-02', '05:55') + 121000);
  assert.strictEqual(g.llamar({ accion: 'fichar', token, ticket: r.ticket, selfie: SELFIE }).motivo, 'ticket');
});

test('fecha de arranque: los días anteriores no cuentan como falta', () => {
  const { a } = preparar('09:00');
  assert.ok(a('dia', { fecha: '2026-12-01' }).filas.length > 0);
  assert.strictEqual(a('arranque', { guardar: true, fecha: 'mal' }).ok, false);
  assert.strictEqual(a('arranque', { guardar: true, fecha: '2026-12-02' }).fecha, '2026-12-02');
  const d1 = a('dia', { fecha: '2026-12-01' });
  assert.deepStrictEqual([d1.filas.length, d1.arranque], [0, '2026-12-02']);
  assert.ok(a('dia', { fecha: '2026-12-02' }).filas.length > 0);
  const p = a('panel', { periodo: 'mes', fecha: '2026-12-02' });
  const antes = a('arranque', { guardar: true, fecha: '' });
  assert.strictEqual(antes.fecha, '');
  const p2 = a('panel', { periodo: 'mes', fecha: '2026-12-02' });
  assert.ok(p2.totales.faltas > p.totales.faltas, 'sin arranque vuelven las faltas del 1/12');
  // Fecha lejana, alguien ficha (queda sin turno) y después se adelanta la fecha: se recalcula
  a('arranque', { guardar: true, fecha: '2027-01-01' });
  const reg = a('cargaManual', { codigo: '2', fecha: '2026-12-02', hora: '06:20' }).registro;
  assert.strictEqual(reg.estado, 'Sin turno asignado');
  const r = a('arranque', { guardar: true, fecha: '2026-12-02' });
  assert.strictEqual(r.recalculados, 1);
  assert.notStrictEqual(a('dia', { fecha: '2026-12-02' }).filas.find((x) => x.codigo === '2').estado, 'Sin turno asignado');
});
