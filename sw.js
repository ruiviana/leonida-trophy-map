// Offline support for the installed app.
// The page and its scripts are kept so the app opens without a connection; GTAVIMap's data is
// cached as it loads. Map tiles (fetched in pieces) and pictures are left to the browser's own cache.
const VERSION = '20261220d';
const SHELL = 'shell-' + VERSION;
const DATA = 'data-v1';
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'favicon.svg',
  'css/style.css?v=' + VERSION, 'js/trophies.js?v=' + VERSION, 'js/app.js?v=' + VERSION,
  'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css', 'vendor/pmtiles.js',
  'icons/icon-192.png', 'icons/apple-touch-icon.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('shell-') && k !== SHELL).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Try the network, keep a copy, fall back to the copy when offline.
async function networkFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
    if (hit) return hit;
    throw err;
  }
}
// Use the saved copy if there is one; otherwise fetch and keep it.
async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
  return res;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);
  if (req.mode === 'navigate' && url.origin === location.origin) { e.respondWith(networkFirst(req, SHELL)); return; }
  if (url.origin === location.origin) {
    // the page's own files: versioned, so a saved copy is always the right one
    if (url.pathname.includes('/snapshot/')) { e.respondWith(networkFirst(req, DATA)); return; }
    e.respondWith(cacheFirst(req, SHELL).catch(() => fetch(req)));
    return;
  }
  if (url.hostname === 'jeanropke.github.io') {
    if (url.pathname.includes('/images/icons/')) e.respondWith(cacheFirst(req, DATA));
    else if (url.pathname.endsWith('.json')) e.respondWith(networkFirst(req, DATA));
    return;
  }
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') e.respondWith(cacheFirst(req, DATA));
});
