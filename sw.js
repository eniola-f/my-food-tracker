// Keeps the app's own files on the phone so it opens without internet.
// Change VERSION whenever any file changes, or phones keep the old copy.
const VERSION = 'v1';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'logic.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png',
  'fonts/hanken-grotesk-latin-wght-normal.woff2', 'fonts/hanken-grotesk-latin-ext-wght-normal.woff2', 'fonts/hanken-grotesk-vietnamese-wght-normal.woff2'];
const CACHE = 'food-tracker-' + VERSION;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((k) => Promise.all(k.filter((n) => n.startsWith('food-tracker-') && n !== CACHE).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin || !u.href.startsWith(self.registration.scope)) return;
  e.respondWith(caches.open(CACHE).then((c) => c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true })).then((r) => r || fetch(e.request)));
});
