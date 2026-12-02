// Service worker de la tienda online: hace la app instalable y permite abrirla sin conexion.
// Solo cachea el "esqueleto" de la app; los datos (menu, pedidos) siempre van a la red.
const CACHE = 'napoleon-tienda-v1';
const SHELL = ['/tienda', '/logo.jpg', '/icons/icon-192.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Navegaciones: red primero, y si no hay conexion, la ultima version guardada
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(response => {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put('/tienda', copy));
          return response;
        })
        .catch(() => caches.match('/tienda'))
    );
    return;
  }

  // Archivos estaticos con hash (JS/CSS de Vite) e imagenes: cache primero
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/') || url.pathname === '/logo.jpg') {
    event.respondWith(
      caches.match(request).then(cached => cached || fetch(request).then(response => {
        const copy = response.clone();
        caches.open(CACHE).then(cache => cache.put(request, copy));
        return response;
      }))
    );
  }
});
