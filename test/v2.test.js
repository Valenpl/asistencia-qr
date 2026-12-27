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
function celular(g, a, codigo) {
  const token = g.llamar({ accion: 'vincular', codigo, pin: '1234' }).token;
  a('aprobar', { id: a('pendientes').dispositivos.find((d) => d.codigoEmpleado === codigo).id });
  return token;
}
/** Escanea el QR a esa hora y ficha (entrada o salida). Devuelve { reclamo, r }. */
function fichar(g, token, fecha, hora, tipo) {
  g.fijarHora(art(fecha, hora));
  const q = g.llamar({ accion: 'qr', pantallaKey: g.props.PANTALLA_KEY });
  const reclamo = g.llamar({ accion: 'reclamarQr', token, w: q.w, t: q.t });
  const r = g.llamar({ accion: 'fichar', token, ticket: reclamo.ticket, selfie: SELFIE, tipo });
  return { reclamo, r };
}

test('entrada y salida en el mismo día: sugerencia, salida OK / fuera de ciclo, sin repetir', () => {
  const { g, a } = preparar('2026-12-01', '05:00');
  const token = celular(g, a, '2');   // 2TM 06-14 (se presenta 05:30)
  let x = fichar(g, token, '2026-12-01', '05:34', 'entrada');
  assert.strictEqual(x.reclamo.sugerido, 'entrada');
  assert.deepStrictEqual([x.r.tipo, x.r.registro.estado, x.r.registro.presentarse], ['entrada', 'A horario', '05:30']);
  assert.deepStrictEqual(x.r.presentismo, { mes: '2026-12', tardes: 0, faltas: 0, estado: 'Bien' });
  // Otra entrada el mismo día: no
  x = fichar(g, token, '2026-12-01', '09:00', 'entrada');
  assert.strictEqual(x.reclamo.sugerido, 'salida');
  assert.strictEqual(x.reclamo.entradaHoy, '05:34');
  assert.match(x.r.error, /Ya registraste tu entrada hoy a las 05:34/);
  // Salida 13:40 (antes de las 14): OK
  x = fichar(g, token, '2026-12-01', '13:40', 'salida');
  assert.deepStrictEqual([x.r.tipo, x.r.registro.estado, x.r.registro.fechaTurno, x.r.registro.salidaEsperada], ['salida', 'Salida OK', '2026-12-01', '14:00']);
  assert.strictEqual(g.llamar({ accion: 'pulso', pantallaKey: g.props.PANTALLA_KEY }).ultimoTipo, 'salida');
  x = fichar(g, token, '2026-12-01', '13:45', 'salida');
  assert.match(x.r.error, /Ya registraste tu salida a las 13:40/);
  // Al otro día sale 14:05 → fuera de ciclo (el relevo no llegó)
  fichar(g, token, '2026-12-02', '05:20', 'entrada');
  x = fichar(g, token, '2026-12-02', '14:05', 'salida');
  assert.deepStrictEqual([x.r.registro.estado, x.r.registro.diferenciaMin], ['Fuera de ciclo', 5]);
  const dia = a('dia', { fecha: '2026-12-02' }).filas.find((f) => f.codigo === '2');
  assert.deepStrictEqual([dia.presentarse, dia.salidaFichada.hora, dia.salidaFichada.estado], ['05:30', '14:05', 'Fuera de ciclo']);
  // La selfie de la salida se puede ver desde el portal
  const sel = g.libro.getSheetByName('Salidas');
  const id = String(sel.datos[1][sel.datos[0].indexOf('selfieId')]);
  assert.strictEqual(a('selfie', { id }).dataUrl, SELFIE);
});

test('turno noche: la salida de las 06 del día siguiente cierra el turno de ayer', () => {
  const { g, a } = preparar('2026-12-04', '21:00');
  const token = celular(g, a, '30');   // 4/12 TN 22-06, 5/12 F
  let x = fichar(g, token, '2026-12-04', '21:31', 'entrada');
  assert.strictEqual(x.r.registro.estado, 'A horario');
  x = fichar(g, token, '2026-12-05', '05:50', 'salida');
  assert.strictEqual(x.reclamo.sugerido, 'salida', 'turno abierto de ayer');
  assert.deepStrictEqual([x.r.registro.fechaTurno, x.r.registro.fecha, x.r.registro.estado, x.r.registro.diferenciaMin], ['2026-12-04', '2026-12-05', 'Salida OK', -10]);
  // Carga manual de la salida de un TN: se carga con el día del turno y queda en el día siguiente
  const r = a('cargaManual', { tipo: 'salida', codigo: '30', fecha: '2026-12-04', hora: '06:15' });
  assert.match(r.error, /ya tiene la salida/);
});

test('sin salida: con entrada y pasada 1 h de la salida sin fichar', () => {
  const { g, a } = preparar('2026-12-01', '05:00');
  const token = celular(g, a, '2');
  fichar(g, token, '2026-12-01', '05:40', 'entrada');   // tarde
  g.fijarHora(art('2026-12-01', '14:30'));
  assert.strictEqual(a('dia', { fecha: '2026-12-01' }).filas.find((f) => f.codigo === '2').salidaFichada, null, 'todavía no');
  g.fijarHora(art('2026-12-01', '15:00'));
  assert.strictEqual(a('dia', { fecha: '2026-12-01' }).filas.find((f) => f.codigo === '2').salidaFichada.estado, 'Sin salida');
  // El encargado la carga a mano
  const r = a('cargaManual', { tipo: 'salida', codigo: '2', fecha: '2026-12-01', hora: '14:20', nota: 'Se olvidó' });
  assert.ok(r.ok, r.error);
  assert.deepStrictEqual([r.registro.estado, r.registro.origen], ['Fuera de ciclo', 'manual']);
  const man = a('manuales').manuales;
  assert.deepStrictEqual([man[0].tipo, man[0].hora], ['Salida', '14:20']);
  assert.ok(a('borrarManual', { id: man[0].id }).ok);
  assert.strictEqual(a('dia', { fecha: '2026-12-01' }).filas.find((f) => f.codigo === '2').salidaFichada.estado, 'Sin salida');
});

test('presentismo: 3 tardes en el mes lo pierden, 1-2 en riesgo, faltas = apercibimientos', () => {
  const { g, a } = preparar('2026-12-05', '23:00');
  ['2026-12-01', '2026-12-02', '2026-12-03'].forEach((f) => a('cargaManual', { codigo: '2', fecha: f, hora: '05:40' }));   // 2TM: 3 tardes
  a('cargaManual', { codigo: '7', fecha: '2026-12-01', hora: '13:40' });   // 6TT 14:00 → tarde
  a('cargaManual', { codigo: '7', fecha: '2026-12-02', hora: '13:20' });
  const p = a('presentismo', { anio: 2026, mes: 12 });
  assert.ok(p.ok, p.error);
  const dos = p.empleados.find((e) => e.codigo === '2'), siete = p.empleados.find((e) => e.codigo === '7');
  assert.deepStrictEqual([dos.estado, dos.tardes, dos.fechasTarde.length], ['Perdido', 3, 3]);
  assert.deepStrictEqual([siete.estado, siete.tardes], ['En riesgo', 1]);
  assert.ok(siete.faltas >= 1 && siete.apercibimientos === siete.faltas, 'faltó el 3 y el 5 (1TM y 5TT)');
  assert.strictEqual(p.empleados[0].codigo, '2', 'primero los que lo perdieron');
  assert.strictEqual(p.totales.perdido, 1);
  // El empleado lo ve al abrir la app
  const token = celular(g, a, '2');
  assert.deepStrictEqual(g.llamar({ accion: 'estadoDispositivo', token }).presentismo, { mes: '2026-12', tardes: 3, faltas: 1, estado: 'Perdido' });
});

test('francos a devolver: por cambio de turno, por * en el Excel y a mano', () => {
  const { g, a } = preparar('2026-12-01', '09:00');
  // Código 2 tiene F el 6/12; se lo cambian a 2TM → franco para devolver
  let r = a('cambiarTurno', { fecha: '2026-12-06', codigo: '2', valor: '2TM', motivo: 'Faltó gente' });
  assert.ok(r.cambios[0].francoADevolver);
  let f = a('francos');
  assert.deepStrictEqual(f.pendientes.map((x) => [x.codigoEmpleado, x.fecha, x.origen]), [['2', '2026-12-06', 'Cambio de turno']]);
  // Lo vuelven a poner en franco: se saca de la lista
  a('cambiarTurno', { fecha: '2026-12-06', codigo: '2', valor: 'F' });
  assert.strictEqual(a('francos').pendientes.length, 0);
  // Un intercambio entre compañeros no cuenta como franco sacado
  r = a('cambiarTurno', { fecha: '2026-12-06', codigo: '2', con: '9' });
  assert.strictEqual(a('francos').pendientes.length, 0);
  // Excel con 2TM* el 20/12 para el código 4
  const datos = JSON.parse(JSON.stringify(diciembre));
  datos.filas.find((x) => String(x.codigo) === '4').dias[19] = '2TM*';
  a('importarCronograma', { datos, forzar: true });
  f = a('francos');
  assert.deepStrictEqual(f.pendientes.map((x) => [x.codigoEmpleado, x.fecha, x.origen]), [['4', '2026-12-20', 'Excel (*)']]);
  a('importarCronograma', { datos, forzar: true });
  assert.strictEqual(a('francos').pendientes.length, 1, 'subir el mismo Excel no lo duplica');
  // A mano y devuelto
  assert.strictEqual(a('francos', { agregar: { codigo: '7', fecha: '2026-12-02' } }).ok, true);
  assert.strictEqual(a('francos', { agregar: { codigo: '7', fecha: '2026-12-02' } }).ok, false, 'repetido');
  const id = a('francos').pendientes.find((x) => x.codigoEmpleado === '7').id;
  f = a('francos', { devolver: id, fecha: '2026-12-10' });
  assert.deepStrictEqual([f.pendientes.length, f.devueltos[0].devuelto], [1, '2026-12-10']);
  f = a('francos', { borrar: f.pendientes[0].id });
  assert.strictEqual(f.pendientes.length, 0);
});

test('anuncios: aparecen al fichar la entrada mientras están vigentes; el cronograma nuevo crea uno', () => {
  const { g, a } = preparar('2026-12-01', '05:00');
  let r = a('anuncios');
  assert.strictEqual(r.anuncios.length, 1);
  assert.match(r.anuncios[0].texto, /Ya está el cronograma de diciembre/);
  assert.strictEqual(a('anuncios', { guardar: { texto: '' } }).ok, false);
  assert.strictEqual(a('anuncios', { guardar: { texto: 'x', desde: '2026-12-05', hasta: '2026-12-01' } }).ok, false);
  a('anuncios', { guardar: { texto: 'No andan las pulseras', tipo: 'Importante', desde: '2026-12-01', hasta: '2026-12-01' } });
  a('anuncios', { guardar: { texto: 'Promo 2x1 en lubricantes', tipo: 'Promoción', desde: '2026-12-02', hasta: '2026-12-08' } });
  const token = celular(g, a, '2');
  let x = fichar(g, token, '2026-12-01', '05:31', 'entrada');
  assert.deepStrictEqual(x.r.anuncios.map((n) => n.tipo), ['Importante', 'Info']);
  x = fichar(g, token, '2026-12-01', '13:50', 'salida');
  assert.strictEqual(x.r.anuncios, undefined, 'en la salida no');
  x = fichar(g, token, '2026-12-02', '05:31', 'entrada');
  assert.deepStrictEqual(x.r.anuncios.map((n) => n.texto), ['Promo 2x1 en lubricantes', 'Ya está el cronograma de diciembre. Mirá tus turnos en "Mi turno".']);
  r = a('anuncios');
  assert.deepStrictEqual(r.anuncios.map((n) => n.estado).sort(), ['Vencido', 'Vigente', 'Vigente']);
  a('anuncios', { borrar: r.anuncios.find((n) => n.tipo === 'Promoción').id });
  assert.strictEqual(a('anuncios').anuncios.length, 2);
});

test('cronograma de una quincena: reemplaza solo esos días, avisa y manda mail', () => {
  const { g, a } = preparar('2026-12-10', '09:00');
  a('avisos', { guardar: true, activos: true, emails: 'encargado@ejemplo.com' });
  a('semanal', { guardar: true, activo: true, emails: 'gerencia@ejemplo.com, encargado@ejemplo.com' });
  const antes = a('turnoDe', { codigo: '2', fecha: '2026-12-03' }).turno.valor;
  const datos = JSON.parse(JSON.stringify(diciembre));
  datos.desde = 16; datos.hasta = 31;
  datos.filas.forEach((f) => { f.dias = f.dias.map(() => 'TM6'); });
  const r = a('importarCronograma', { datos, forzar: true });
  assert.ok(r.ok, r.error);
  assert.deepStrictEqual([r.desde, r.hasta], ['2026-12-16', '2026-12-31']);
  assert.strictEqual(a('turnoDe', { codigo: '2', fecha: '2026-12-03' }).turno.valor, antes, 'la primera quincena queda igual');
  assert.strictEqual(a('turnoDe', { codigo: '2', fecha: '2026-12-20' }).turno.valor, 'TM6');
  const mail = g.mails[g.mails.length - 1];
  assert.match(mail.subject, /Cronograma nuevo cargado: del 16 al 31 de diciembre/);
  assert.strictEqual(mail.to, 'encargado@ejemplo.com,gerencia@ejemplo.com', 'sin repetir');
  assert.ok(a('anuncios').anuncios.some((n) => /del 16 al 31 de diciembre/.test(n.texto)));
});

test('mail semanal: lunes 8 con la semana anterior, activador y prueba', () => {
  const { g, a } = preparar('2026-12-07', '08:00');   // lunes
  assert.strictEqual(a('semanal', { guardar: true, activo: true, emails: 'nada' }).ok, false);
  assert.ok(a('semanal', { guardar: true, activo: true, emails: 'gerencia@ejemplo.com' }).ok);
  assert.ok(g.activadores.includes('resumenSemanal'));
  a('cargaManual', { codigo: '2', fecha: '2026-12-01', hora: '05:45' });
  a('francos', { agregar: { codigo: '7', fecha: '2026-12-02' } });
  g.ctx.resumenSemanal();
  const m = g.mails[g.mails.length - 1];
  assert.strictEqual(m.to, 'gerencia@ejemplo.com');
  assert.match(m.subject, /semana 30\/11 al 06\/12/);
  assert.match(m.htmlBody, /Presentismo de noviembre 2026/);
  assert.match(m.htmlBody, /Presentismo de diciembre 2026/);
  assert.match(m.htmlBody, /Empleado Dos/);
  assert.match(m.htmlBody, /Francos para devolver/);
  const p = a('semanalPrueba');
  assert.deepStrictEqual([p.ok, p.desde, p.hasta], [true, '2026-11-30', '2026-12-06']);
  assert.match(g.mails[g.mails.length - 1].subject, /^\[Prueba\]/);
});
