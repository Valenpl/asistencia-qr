const test = require('node:test');
const assert = require('node:assert');
const { crearEntorno } = require('./gas-mock.js');
const diciembre = require('./fixtures/diciembre-2026.json');

const art = (fecha, hora) => Date.parse(`${fecha}T${hora}:00-03:00`);
const SELFIE = 'data:image/jpeg;base64,' + Buffer.from('foto').toString('base64');

test('pulso de la pantalla: actividad al escanear y último fichaje sin nombres', () => {
  const g = crearEntorno(art('2026-12-02', '05:55'));
  g.ctx.setup();
  const admin = g.props.ADMIN_KEY, pk = g.props.PANTALLA_KEY;
  g.llamar({ accion: 'importarCronograma', adminKey: admin, datos: diciembre, forzar: true });
  const token = g.llamar({ accion: 'vincular', codigo: '2', pin: '1234' }).token;
  g.llamar({ accion: 'aprobar', adminKey: admin, id: g.llamar({ accion: 'pendientes', adminKey: admin }).dispositivos[0].id });
  assert.strictEqual(g.llamar({ accion: 'pulso', pantallaKey: 'mala' }).ok, false);
  let q = g.llamar({ accion: 'qr', pantallaKey: pk });
  assert.strictEqual(q.actividad, false); assert.strictEqual(q.ultimoFichaje, 0);
  const r = g.llamar({ accion: 'reclamarQr', token, w: q.w, t: q.t });
  const p1 = g.llamar({ accion: 'pulso', pantallaKey: pk });
  assert.strictEqual(p1.actividad, true); assert.strictEqual(p1.ultimoFichaje, 0);
  assert.ok(g.llamar({ accion: 'fichar', token, ticket: r.ticket, selfie: SELFIE }).ok);
  const p2 = g.llamar({ accion: 'pulso', pantallaKey: pk });
  assert.ok(p2.ultimoFichaje > 0);
  assert.deepStrictEqual(Object.keys(p2).sort(), ['actividad', 'ahoraMs', 'ok', 'ultimoFichaje', 'ultimoTipo']);
});

test('panel del mes trae la serie por día', () => {
  const g = crearEntorno(art('2026-12-04', '23:00'));
  g.ctx.setup();
  const admin = g.props.ADMIN_KEY;
  g.llamar({ accion: 'importarCronograma', adminKey: admin, datos: diciembre, forzar: true });
  g.llamar({ accion: 'cargaManual', adminKey: admin, codigo: '2', fecha: '2026-12-02', hora: '05:28', nota: 'x' });
  const p = g.llamar({ accion: 'panel', adminKey: admin, periodo: 'mes', fecha: '2026-12-04' });
  assert.ok(Array.isArray(p.serie));
  const d2 = p.serie.find((x) => x.clave === '2026-12-02');
  assert.ok(d2 && d2.aTiempo >= 1, JSON.stringify(p.serie));
  assert.ok(p.serie.every((x) => x.clave <= '2026-12-04'));
  const anio = g.llamar({ accion: 'panel', adminKey: admin, periodo: 'anio', fecha: '2026-12-04' });
  assert.ok(anio.serie.every((x) => x.clave.length === 7));
});
