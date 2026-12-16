// Service worker mínimo: hace que la web se pueda instalar como app.
// No guarda nada en caché: siempre se usa la última versión publicada.
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
