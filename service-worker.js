const CACHE_NAME = 'funjar-shell-v6';
const SHELL_FILES = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './Jars/config.txt',
  './assets/funjar-logo-light.svg',
  './assets/funjar-mark.svg',
  './assets/fonts/press-start-2p-latin-400-normal.woff2',
  './assets/fonts/pixelify-sans-latin-wght-normal.woff2',
  './emulator/web/run.html',
  './emulator/web/src/main.js',
  './emulator/web/src/key.js',
  './emulator/web/src/eventqueue.js',
  './emulator/web/src/screenKbd.js',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(SHELL_FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith('funjar-shell-') && key !== CACHE_NAME).map(key => caches.delete(key)),
  )));
  self.clients.claim();
});

function isAppAsset(url) {
  return /\.(?:js|mjs|css|png|jpe?g|gif|svg|wasm|woff2?)$/i.test(url.pathname);
}

function networkFirst(request, event) {
  // 'no-cache' makes the browser check with the server (cheap 304 when unchanged).
  const fresh = request.mode === 'navigate'
    ? new Request(request.url, { cache:'no-cache', credentials:'same-origin' })
    : new Request(request, { cache:'no-cache' });
  return fetch(fresh).then(response => {
    if (response.ok) event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.put(request, response.clone())));
    return response;
  }).catch(async () => (await caches.match(request)) || Response.error());
}

function staleWhileRevalidate(request, event) {
  const fresh = fetch(request).then(async response => {
    if (response.ok) await (await caches.open(CACHE_NAME)).put(request, response.clone());
    return response;
  });
  event.waitUntil(fresh.then(() => undefined).catch(() => undefined));
  return caches.match(request).then(hit => hit || fresh);
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // CheerpJ reads JAR/ZIP files with byte ranges. Let the browser HTTP cache and
  // the server's range support handle them instead of storing partial responses.
  if (/\.(?:jar|zip)$/i.test(url.pathname)) return;

  // Pages, scripts, styles and the game list: always ask the server first so a
  // site update shows up on the next load (the server answers 304 when nothing
  // changed). The cache is only a fallback when offline. Before this, these
  // were served from cache first, so visitors kept seeing the previous version.
  if (request.mode === 'navigate' || /\.(?:html|m?js|css|json|txt)$/i.test(url.pathname)) {
    event.respondWith(networkFirst(request, event));
    return;
  }

  // Big files that rarely change (WASM, fonts, images): cache first, refresh in the background.
  if (isAppAsset(url)) event.respondWith(staleWhileRevalidate(request, event));
});
