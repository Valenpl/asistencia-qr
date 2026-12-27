// Simulación mínima de los servicios de Apps Script para probar Api.js en Node.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

function firmar(buf) { return Array.from(buf).map((b) => (b > 127 ? b - 256 : b)); }

function crearHoja(nombre) {
  const h = {
    nombre, datos: [], congeladas: 0,
    getName: () => nombre,
    getLastRow: () => h.datos.length,
    getLastColumn: () => h.datos.reduce((m, f) => Math.max(m, f.length), 0),
    getDataRange: () => ({ getValues: () => (h.datos.length ? h.datos.map((f) => f.slice()) : [[]]) }),
    appendRow: (fila) => { h.datos.push(fila.map(limpiar)); },
    getRange: (r, c, nr = 1, nc = 1) => {
      const rango = {
        setValues: (vals) => { for (let i = 0; i < nr; i++) { while (h.datos.length < r + i) h.datos.push([]); for (let j = 0; j < nc; j++) h.datos[r - 1 + i][c - 1 + j] = limpiar(vals[i][j]); } return rango; },
        setValue: (v) => { while (h.datos.length < r) h.datos.push([]); h.datos[r - 1][c - 1] = limpiar(v); return rango; },
        setFontWeight: () => rango
      };
      return rango;
    },
    deleteRows: (ini, n) => { h.datos.splice(ini - 1, n); },
    setFrozenRows: (n) => { h.congeladas = n; }
  };
  return h;
}
function limpiar(v) { return typeof v === 'string' && v.startsWith("'") ? v.slice(1) : (v === undefined ? '' : v); }

function crearLibro(nombre) {
  const hojas = [crearHoja('Hoja 1')];
  const id = crypto.randomUUID();
  return {
    nombre, hojas, getId: () => id, getUrl: () => 'https://docs.google.com/spreadsheets/d/' + id,
    getSheetByName: (n) => hojas.find((h) => h.nombre === n) || null,
    insertSheet: (n) => { const h = crearHoja(n); hojas.push(h); return h; },
    getSheets: () => hojas.slice(),
    deleteSheet: (h) => { hojas.splice(hojas.indexOf(h), 1); }
  };
}

function crearCarpeta(nombre) {
  const c = { nombre, carpetas: [], archivos: [], id: crypto.randomUUID() };
  c.getId = () => c.id;
  c.createFolder = (n) => { const x = crearCarpeta(n); c.carpetas.push(x); entorno.carpetas[x.id] = x; return x; };
  c.getFoldersByName = (n) => { const l = c.carpetas.filter((x) => x.nombre === n); let i = 0; return { hasNext: () => i < l.length, next: () => l[i++] }; };
  c.createFile = (blob) => { const f = { id: crypto.randomUUID(), blob }; c.archivos.push(f); entorno.archivos[f.id] = f; return { getId: () => f.id }; };
  return c;
}

const entorno = { carpetas: {}, archivos: {} };

function crearEntorno(ahoraInicial) {
  let ahora = ahoraInicial;
  entorno.mails = []; entorno.activadores = [];
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(ahora); }
    static now() { return ahora; }
  }
  const props = {};
  const cache = {};
  const libro = crearLibro('Asistencia');
  const creados = [];
  const ctx = {
    console: { log: () => {}, error: (...a) => console.error(...a) },
    Date: FakeDate, JSON, Math, Object, Array, String, parseInt, isNaN, RegExp, Error,
    SpreadsheetApp: {
      getActive: () => libro, openById: () => libro,
      create: (n) => { const l = crearLibro(n); creados.push(l); return l; }
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); } }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, txt) => firmar(crypto.createHash('sha256').update(txt, 'utf8').digest()),
      computeHmacSha256Signature: (txt, clave) => firmar(crypto.createHmac('sha256', clave).update(txt).digest()),
      getUuid: () => crypto.randomUUID(),
      base64Decode: (s) => firmar(Buffer.from(s, 'base64')),
      base64Encode: (b) => Buffer.from(b.map((x) => x & 255)).toString('base64'),
      newBlob: (bytes, tipo, nombre) => ({ bytes, tipo, nombre }),
      formatDate: (d, tz, fmt) => {
        const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
        return fmt.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute).replace('ss', p.second);
      }
    },
    CacheService: { getScriptCache: () => ({ get: (k) => (k in cache ? cache[k] : null), put: (k, v) => { cache[k] = String(v); }, remove: (k) => { delete cache[k]; } }) },
    MailApp: { sendEmail: (m) => { entorno.mails.push(m); }, getRemainingDailyQuota: () => 100 },
    ScriptApp: { WeekDay: { MONDAY: 'MONDAY' },
      getProjectTriggers: () => entorno.activadores.map((n) => ({ getHandlerFunction: () => n })),
      deleteTrigger: (tr) => { const i = entorno.activadores.indexOf(tr.getHandlerFunction()); if (i >= 0) entorno.activadores.splice(i, 1); },
      newTrigger: (n) => { const b = { timeBased: () => b, everyMinutes: () => b, atHour: () => b, nearMinute: () => b, everyDays: () => b, onWeekDay: () => b, create: () => { entorno.activadores.push(n); } }; return b; } },
    Maps: { newGeocoder: () => { const g = { setLanguage: () => g, reverseGeocode: (lat, lon) => ({ results: [{ formatted_address: 'Calle Falsa 123, a ' + lat.toFixed(3) + ',' + lon.toFixed(3) }] }) }; return g; } },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    DriveApp: {
      createFolder: (n) => { const c = crearCarpeta(n); entorno.carpetas[c.id] = c; return c; },
      getFolderById: (id) => entorno.carpetas[id],
      getFileById: (id) => ({ moveTo: () => {}, getBlob: () => { const f = entorno.archivos[id]; return { getContentType: () => f.blob.tipo, getBytes: () => f.blob.bytes }; } })
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ setMimeType: () => ({ contenido: s }) }) },
    Session: { getScriptTimeZone: () => 'America/Argentina/Buenos_Aires' }
  };
  vm.createContext(ctx);
  for (const f of ['Core.js', 'Datos.js', 'Api.js', 'Mejoras.js', 'Ubicacion.js', 'Fase3.js', 'V2.js', 'Setup.js', '../test/fixtures/empleados.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'backend', f), 'utf8'), ctx, { filename: f });
  }
  return {
    ctx, libro, props, creados, mails: entorno.mails, activadores: entorno.activadores,
    fijarHora: (ms) => { ahora = ms; },
    llamar: (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).contenido)
  };
}

module.exports = { crearEntorno };
