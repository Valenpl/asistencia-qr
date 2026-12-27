const test = require('node:test');
const assert = require('node:assert');
const { crearEntorno } = require('./gas-mock.js');
const diciembre = require('./fixtures/diciembre-2026.json');

// Hora de Buenos Aires (UTC-3) → ms
const art = (fecha, hora) => Date.parse(`${fecha}T${hora}:00-03:00`);
const SELFIE = 'data:image/jpeg;base64,' + Buffer.from('foto').toString('base64');

test('circuito completo: importar, vincular, aprobar, fichar, ver el día, cerrar el mes', () => {
  const g = crearEntorno(art('2026-12-01', '10:00'));
  g.ctx.setup();
  const admin = g.props.ADMIN_KEY;
  const pantalla = g.props.PANTALLA_KEY;

  // Importar: sin forzar avisa las 2 celdas a revisar; forzando importa el resto.
  let r = g.llamar({ accion: 'importarCronograma', adminKey: admin, datos: diciembre });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.errores.length, 2);
  r = g.llamar({ accion: 'importarCronograma', adminKey: admin, datos: diciembre, forzar: true });
  assert.ok(r.ok);
  assert.ok(r.asignaciones > 250);

  // Clave de admin incorrecta
  assert.strictEqual(g.llamar({ accion: 'pendientes', adminKey: 'x' }).ok, false);

  // El código 3 vincula su celular; queda pendiente.
  r = g.llamar({ accion: 'vincular', codigo: '3', pin: '1234', descripcion: 'Android' });
  assert.ok(r.ok);
  const token = r.token;
  assert.strictEqual(g.llamar({ accion: 'vincular', codigo: '3', pin: '9999' }).ok, false, 'PIN distinto se rechaza');
  assert.strictEqual(g.llamar({ accion: 'vincular', codigo: '777', pin: '1234' }).ok, false, 'código inexistente');

  g.fijarHora(art('2026-12-01', '13:32'));
  let qr = g.llamar({ accion: 'qr', pantallaKey: pantalla });
  assert.ok(qr.ok);
  r = g.llamar({ accion: 'fichar', token, w: qr.w, t: qr.t, selfie: SELFIE });
  assert.match(r.error, /todavía no fue aprobado/);

  const pend = g.llamar({ accion: 'pendientes', adminKey: admin });
  assert.strictEqual(pend.dispositivos.length, 1);
  assert.strictEqual(pend.dispositivos[0].tokenHash, undefined, 'no expone el hash');
  assert.ok(g.llamar({ accion: 'aprobar', adminKey: admin, id: pend.dispositivos[0].id }).ok);

  // Próximo turno antes de fichar: hoy 5TT a las 14:00 (Aplicaciones)
  r = g.llamar({ accion: 'estadoDispositivo', token });
  assert.deepStrictEqual([r.estado, r.proximoTurno.fecha, r.proximoTurno.entrada, r.proximoTurno.tarea], ['aprobado', '2026-12-01', '14:00', '5. Aplicaciones']);

  // QR de otra pantalla o sin selfie
  assert.strictEqual(g.llamar({ accion: 'qr', pantallaKey: 'otra' }).ok, false);
  assert.match(g.llamar({ accion: 'fichar', token, w: qr.w, t: qr.t }).error, /selfie/);

  // Ficha 13:32 para entrar 14:00 (se presenta 13:30) → A horario (+2)
  r = g.llamar({ accion: 'fichar', token, w: qr.w, t: qr.t, selfie: SELFIE });
  assert.ok(r.ok, r.error);
  assert.deepStrictEqual([r.registro.estado, r.registro.diferenciaMin, r.registro.tarea], ['A horario', 2, '5. Aplicaciones']);
  assert.match(g.llamar({ accion: 'fichar', token, w: qr.w, t: qr.t, selfie: SELFIE }).error, /Ya registraste/);

  // QR viejo (más de 90 s) se rechaza
  g.fijarHora(art('2026-12-01', '13:34'));
  assert.match(g.llamar({ accion: 'fichar', token, w: qr.w, t: qr.t, selfie: SELFIE }).error, /venció/);

  // Vista del día: código 3 a horario; código 4 (1TM 05:00) sin fichar
  const dia = g.llamar({ accion: 'dia', adminKey: admin, fecha: '2026-12-01' });
  const por = Object.fromEntries(dia.filas.map((f) => [f.nombre, f]));
  assert.strictEqual(por['Empleado Tres'].estado, 'A horario');
  const foto = g.llamar({ accion: 'selfie', adminKey: admin, id: por['Empleado Tres'].selfieId });
  assert.strictEqual(foto.dataUrl, SELFIE);
  assert.strictEqual(g.llamar({ accion: 'selfie', adminKey: admin, id: 'otro' }).ok, false);
  assert.strictEqual(por['Empleado Cuatro'].estado, 'Sin fichar');

  // Carga manual para el código 2 (2TM 06:00) a las 06:20 → Tarde
  r = g.llamar({ accion: 'cargaManual', adminKey: admin, codigo: '2', fecha: '2026-12-01', hora: '06:20', nota: 'Sin batería' });
  assert.deepStrictEqual([r.registro.estado, r.registro.origen], ['Tarde', 'manual']);

  // Al día siguiente, el código 4 figura como "No vino" el 1/12 y el resumen lo cuenta
  g.fijarHora(art('2026-12-02', '09:00'));
  const res = g.llamar({ accion: 'resumenMes', adminKey: admin, mes: 12, anio: 2026 });
  const c4 = res.empleados.find((e) => e.codigo === '4');
  assert.strictEqual(c4.faltas, 1);
  const c2 = res.empleados.find((e) => e.codigo === '2');
  assert.deepStrictEqual([c2.tarde, c2.promedioTardeMin], [1, 50]);

  // Panel: día, mes y año dan los mismos totales mientras haya un solo mes
  const pDia = g.llamar({ accion: 'panel', adminKey: admin, periodo: 'dia', fecha: '2026-12-01' });
  assert.ok(pDia.ok);
  assert.deepStrictEqual([pDia.totales.aHorario, pDia.totales.tarde], [1, 1]);
  const pMes = g.llamar({ accion: 'panel', adminKey: admin, periodo: 'mes', fecha: '2026-12-15' });
  assert.deepStrictEqual([pMes.totales.tarde, pMes.totales.faltas], [1, pMes.empleados.reduce((s, e) => s + e.faltas, 0)]);
  assert.ok(pMes.totales.faltas >= 1);

  // No se puede cerrar el mes en curso; en enero sí
  assert.strictEqual(g.llamar({ accion: 'cerrarMes', adminKey: admin, mes: 12, anio: 2026 }).ok, false);
  g.fijarHora(art('2027-01-02', '09:00'));
  const pMesFinal = g.llamar({ accion: 'panel', adminKey: admin, periodo: 'mes', fecha: '2026-12-01' });
  r = g.llamar({ accion: 'cerrarMes', adminKey: admin, mes: 12, anio: 2026 });
  assert.ok(r.ok);
  assert.strictEqual(r.registros, 2);
  assert.strictEqual(g.libro.getSheetByName('Registros').getLastRow(), 1, 'Registros queda solo con encabezado');
  assert.strictEqual(g.creados[0].getSheetByName('Registros').getLastRow(), 3, 'archivo del mes con 2 registros');

  // Después del cierre el panel del año (y el resumen del mes) salen del histórico
  const pAnio = g.llamar({ accion: 'panel', adminKey: admin, periodo: 'anio', fecha: '2026-06-01' });
  assert.deepStrictEqual([pAnio.totales.aHorario, pAnio.totales.tarde, pAnio.totales.faltas], [pMesFinal.totales.aHorario, 1, pMesFinal.totales.faltas]);
  const c2h = g.llamar({ accion: 'resumenMes', adminKey: admin, mes: 12, anio: 2026 }).empleados.find((e) => e.codigo === '2');
  assert.deepStrictEqual([c2h.tarde, c2h.promedioTardeMin], [1, 50]);
});

test('alta de empleado nuevo y reinicio de PIN', () => {
  const g = crearEntorno(art('2026-12-10', '10:00'));
  g.ctx.setup();
  const admin = g.props.ADMIN_KEY;
  assert.ok(g.llamar({ accion: 'altaEmpleado', adminKey: admin, codigo: '41', nombre: 'Nuevo Empleado' }).creado);
  assert.ok(g.llamar({ accion: 'vincular', codigo: '41', pin: '1111' }).ok);
  assert.strictEqual(g.llamar({ accion: 'vincular', codigo: '41', pin: '2222' }).ok, false);
  assert.ok(g.llamar({ accion: 'altaEmpleado', adminKey: admin, codigo: '41', nombre: 'Nuevo Empleado', reiniciarPin: true }).actualizado);
  assert.ok(g.llamar({ accion: 'vincular', codigo: '41', pin: '2222' }).ok);
  const emp = g.llamar({ accion: 'empleados', adminKey: admin }).empleados.find((e) => e.codigo === '41');
  assert.strictEqual(emp.pinHash, undefined);
  assert.strictEqual(emp.tienePin, true);
});

test('fichar sin turno asignado queda registrado y marcado', () => {
  const g = crearEntorno(art('2026-12-01', '10:00'));
  g.ctx.setup();
  const admin = g.props.ADMIN_KEY;
  g.llamar({ accion: 'importarCronograma', adminKey: admin, datos: diciembre, forzar: true });
  // Empleado Noventa y dos (92) no tiene turnos en diciembre
  const token = g.llamar({ accion: 'vincular', codigo: '92', pin: '1234' }).token;
  const id = g.llamar({ accion: 'pendientes', adminKey: admin }).dispositivos[0].id;
  g.llamar({ accion: 'aprobar', adminKey: admin, id });
  const qr = g.llamar({ accion: 'qr', pantallaKey: g.props.PANTALLA_KEY });
  const r = g.llamar({ accion: 'fichar', token, w: qr.w, t: qr.t, selfie: SELFIE });
  assert.strictEqual(r.registro.estado, 'Sin turno asignado');
  const dia = g.llamar({ accion: 'dia', adminKey: admin, fecha: '2026-12-01' });
  assert.ok(dia.filas.some((f) => f.codigo === '92' && f.estado === 'Sin turno asignado'));
});

test('inicio trae todo junto y la caché de empleados se actualiza al cambiar', () => {
  const g = crearEntorno(art('2026-12-10', '10:00'));
  g.ctx.setup();
  const admin = g.props.ADMIN_KEY;
  let r = g.llamar({ accion: 'inicio', adminKey: admin, periodo: 'mes' });
  assert.ok(r.ok && r.panel.ok && r.pendientes.ok && r.empleados.ok);
  const antes = r.empleados.empleados.length;
  g.llamar({ accion: 'altaEmpleado', adminKey: admin, codigo: '41', nombre: 'Nuevo Empleado' });
  r = g.llamar({ accion: 'inicio', adminKey: admin, periodo: 'mes' });
  assert.strictEqual(r.empleados.empleados.length, antes + 1, 'la caché no queda vieja después de un alta');
  g.llamar({ accion: 'altaEmpleado', adminKey: admin, codigo: '41', nombre: 'Nombre Cambiado' });
  assert.ok(g.llamar({ accion: 'empleados', adminKey: admin }).empleados.some((e) => e.nombre === 'Nombre Cambiado'));
  // Edición a mano de la planilla: onEdit limpia la caché
  const h = g.libro.getSheetByName('Empleados');
  g.ctx.onEdit({ range: { getSheet: () => h } });
  assert.ok(g.llamar({ accion: 'vincular', codigo: '41', pin: '1234' }).ok);
});

test('seguridad: baja de empleado, reinicio de PIN y límite de intentos', () => {
  const g = crearEntorno(art('2026-12-10', '10:00'));
  g.ctx.setup();
  const admin = g.props.ADMIN_KEY;
  const token = g.llamar({ accion: 'vincular', codigo: '3', pin: '1234' }).token;
  const id = g.llamar({ accion: 'pendientes', adminKey: admin }).dispositivos[0].id;
  g.llamar({ accion: 'aprobar', adminKey: admin, id });
  assert.strictEqual(g.llamar({ accion: 'celulares', adminKey: admin }).dispositivos.length, 1);

  // Reiniciar el PIN desvincula el celular viejo
  const r = g.llamar({ accion: 'altaEmpleado', adminKey: admin, codigo: '3', nombre: 'Empleado Tres', reiniciarPin: true });
  assert.strictEqual(r.celularesDadosDeBaja, 1);
  const qr = g.llamar({ accion: 'qr', pantallaKey: g.props.PANTALLA_KEY });
  assert.match(g.llamar({ accion: 'fichar', token, w: qr.w, t: qr.t, selfie: SELFIE }).error, /dado de baja/);

  // Empleado dado de baja no puede fichar aunque tenga un celular aprobado
  const t2 = g.llamar({ accion: 'vincular', codigo: '4', pin: '1111' }).token;
  g.llamar({ accion: 'aprobar', adminKey: admin, id: g.llamar({ accion: 'pendientes', adminKey: admin }).dispositivos[0].id });
  g.llamar({ accion: 'altaEmpleado', adminKey: admin, codigo: '4', nombre: 'Empleado Cuatro', activo: 'No' });
  assert.ok(!g.llamar({ accion: 'fichar', token: t2, w: qr.w, t: qr.t, selfie: SELFIE }).ok);
  assert.strictEqual(g.llamar({ accion: 'estadoDispositivo', token: t2 }).estado, 'baja');

  // 5 PIN incorrectos bloquean ese código
  g.llamar({ accion: 'vincular', codigo: '2', pin: '1111' });
  for (let i = 0; i < 5; i++) assert.match(g.llamar({ accion: 'vincular', codigo: '2', pin: '9999' }).error, /PIN incorrecto/);
  assert.match(g.llamar({ accion: 'vincular', codigo: '2', pin: '1111' }).error, /Demasiados intentos/);
});
