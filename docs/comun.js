// Funciones compartidas por las páginas.
(function () {
  var cfg = window.ASISTENCIA_CONFIG || {};

  function api(accion, datos) {
    if (!cfg.API_URL || cfg.API_URL.indexOf('PEGAR') === 0) {
      return Promise.reject(new Error('Falta configurar la URL del sistema (docs/config.js).'));
    }
    var cuerpo = Object.assign({ accion: accion }, datos || {});
    return fetch(cfg.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // evita el preflight de CORS
      body: JSON.stringify(cuerpo),
      redirect: 'follow'
    }).then(function (r) {
      if (!r.ok) throw new Error('El sistema no respondió (' + r.status + ').');
      return r.json();
    }).catch(function (e) {
      if (e instanceof TypeError) throw new Error('Sin conexión. Revisá los datos o el wifi y probá de nuevo.');
      throw e;
    });
  }

  function guardar(clave, valor) { try { localStorage.setItem('asistencia.' + clave, valor); } catch (e) {} }
  function leer(clave) { try { return localStorage.getItem('asistencia.' + clave); } catch (e) { return null; } }
  function borrar(clave) { try { localStorage.removeItem('asistencia.' + clave); } catch (e) {} }

  var DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  var MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  function fechaLarga(iso) {
    var p = iso.split('-');
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    return DIAS[d.getDay()] + ' ' + d.getDate() + ' de ' + MESES[d.getMonth()];
  }

  function hoyISO() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function horaActual() {
    var d = new Date();
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  window.Asistencia = { api: api, guardar: guardar, leer: leer, borrar: borrar, fechaLarga: fechaLarga, hoyISO: hoyISO, horaActual: horaActual, cfg: cfg };
})();
