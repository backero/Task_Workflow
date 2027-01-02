// Minimal service worker — exists only so Chrome/Android will treat this as an
// installable PWA. Deliberately does NOT cache pages, the JS bundle, or API
// responses: this is a live-data dashboard (attendance status, sockets), so
// anything beyond "always hit the network" would risk showing stale data on
// a phone. Only the static icons are safe to cache since they never change
// without also changing filename.
const STATIC_CACHE = 'backero-static-v1';
const STATIC_ASSETS = ['/pwa-icon-192.png', '/pwa-icon-512.png', '/favicon.png'];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(STATIC_CACHE).then((cache) => cache.addAll(STATIC_ASSETS)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== STATIC_CACHE).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (STATIC_ASSETS.some((path) => event.request.url.endsWith(path))) {
    event.respondWith(caches.match(event.request).then((cached) => cached || fetch(event.request)));
  }
  // Everything else (HTML, JS bundle, API calls, sockets): fall through to
  // the network untouched, exactly as if there were no service worker.
});
