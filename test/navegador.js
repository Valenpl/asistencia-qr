// Prueba en navegador (no corre con npm test): levanta las páginas de docs/ contra el backend simulado
// y saca capturas en capturas/. Requiere: npm i -D playwright && npx playwright install chromium
// Uso: npm run navegador
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { crearEntorno } = require('./gas-mock.js');
const dic = require('./fixtures/diciembre-2026.json');

const DOCS = path.join(__dirname, '..', 'docs');
const g = crearEntorno(Date.now());
g.ctx.setup();
g.llamar({ accion: 'importarCronograma', adminKey: g.props.ADMIN_KEY, datos: dic, forzar: true });

const tipos = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const srv = http.createServer((req, res) => {
  if (req.url.startsWith('/api')) {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
      g.fijarHora(Date.now());
      const out = g.ctx.doPost({ postData: { contents: b } }).contenido;
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(out);
    });
    return;
  }
  const u = new URL(req.url, 'http://x');
  let f = u.pathname === '/' ? '/index.html' : u.pathname;
  if (f === '/config.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end("window.ASISTENCIA_CONFIG={API_URL:'/api',ESTACION_NOMBRE:'Estación de prueba'};"); return; }
  const p = path.join(DOCS, f);
  if (!fs.existsSync(p)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': tipos[path.extname(p)] || 'application/octet-stream' }); res.end(fs.readFileSync(p));
});

(async () => {
  await new Promise((r) => srv.listen(8080, r));
  const out = path.join(__dirname, '..', 'capturas'); fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const errores = [];
  // Pantalla (tablet apaisada)
  const tab = await browser.newPage({ viewport: { width: 1024, height: 640 } });
  tab.on('pageerror', (e) => errores.push('pantalla: ' + e.message));
  await tab.goto('http://localhost:8080/pantalla.html');
  await tab.fill('#clave', g.props.PANTALLA_KEY);
  await tab.click('#guardarClave');
  await tab.waitForSelector('#qr svg');
  await tab.waitForTimeout(1200);
  await tab.screenshot({ path: out + '/1-pantalla.png' });

  // Celular
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['camera'] });
  const cel = await ctx.newPage();
  cel.on('pageerror', (e) => errores.push('celular: ' + e.message));
  await cel.goto('http://localhost:8080/');
  await cel.waitForSelector('#vVincular:not(.oculto)');
  await cel.fill('#codigo', '3'); await cel.fill('#pin', '12');
  await cel.click('#btnVincular');
  await cel.screenshot({ path: out + '/2-pin-corto.png' });
  await cel.fill('#pin', '1234'); await cel.click('#btnVincular');
  await cel.waitForSelector('#vPendiente:not(.oculto)');
  await cel.screenshot({ path: out + '/3-pendiente.png' });
  const id = g.llamar({ accion: 'pendientes', adminKey: g.props.ADMIN_KEY }).dispositivos[0].id;
  g.llamar({ accion: 'aprobar', adminKey: g.props.ADMIN_KEY, id });
  await cel.click('#btnRevisar');
  await cel.waitForSelector('#vInicio:not(.oculto)');
  await cel.screenshot({ path: out + '/4-inicio.png' });

  // Escanear: tomamos la URL que tiene el QR de la pantalla
  const qr = g.llamar({ accion: 'qr', pantallaKey: g.props.PANTALLA_KEY });
  await cel.goto(`http://localhost:8080/index.html?w=${qr.w}&t=${qr.t}`);
  await cel.waitForSelector('#vSelfie:not(.oculto)');
  await cel.waitForTimeout(1500);
  await cel.screenshot({ path: out + '/5-selfie.png' });
  await cel.waitForSelector('#vResultado:not(.oculto)', { timeout: 15000 });
  await cel.screenshot({ path: out + '/6-resultado.png' });
  console.log('url despues de escanear:', cel.url());

  // Reusar el mismo QR: debe fallar (ya fichó)
  await cel.goto(`http://localhost:8080/index.html?w=${qr.w}&t=${qr.t}`);
  await cel.waitForSelector('#vError:not(.oculto)', { timeout: 15000 });
  await cel.screenshot({ path: out + '/7-repetido.png' });
  console.log('errores JS:', errores);
  const reg = g.libro.getSheetByName('Registros').datos;
  console.log('registros:', reg.length - 1, reg[1] && reg[1].slice(1, 12));
  await browser.close(); srv.close();
})().catch((e) => { console.error(e); process.exit(1); });
