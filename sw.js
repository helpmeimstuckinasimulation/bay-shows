// Bay Shows PWA - Service Worker
// Cache version — bump this to force full cache refresh
// Bump on every app release (index.html "BAY SHOWS PWA vX"): the app shell is
// served cache-first, so an unchanged sw.js leaves installed apps on the old
// index.html. apps-script/test/sw-version.test.js checks the two match.
const APP_VERSION   = '19.22';
const CACHE_VERSION = 'bay-shows-v29';
const DATA_CACHE = 'bay-shows-data-v1';
// Map library + OpenFreeMap tiles/fonts/sprites (v19.13). Kept across app
// releases so a new CACHE_VERSION doesn't re-download ~1 MB of MapLibre, and
// trimmed to MAP_CACHE_MAX entries (oldest first).
const MAP_CACHE = 'bay-shows-map-v1';
const MAP_CACHE_MAX = 3000;

// Base path matches GitHub Pages deployment at /bay-shows/
const BASE = '/bay-shows';

const STATIC_ASSETS = [
`${BASE}/`,
`${BASE}/index.html`,
`${BASE}/auth.html`,
`${BASE}/manifest.json`,
`${BASE}/icon-192.svg`,
`${BASE}/icon-512.svg`,
// Exact versions: must match the <script> tags (and SRI hashes) in index.html.
'https://unpkg.com/react@18.3.1/umd/react.production.min.js',
'https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js',
'https://fonts.googleapis.com/css2?family=JetBrains+Mono:ital,wght@0,300;0,400;0,500;0,700;1,300;1,400&display=swap',
];

// Install: pre-cache static shell
self.addEventListener('install', (event) => {
event.waitUntil(
caches.open(CACHE_VERSION).then((cache) => {
// cache: 'reload' skips the browser's HTTP cache (Pages sends max-age=600),
// so a page loaded in the last 10 minutes can't be precached as the new
// release's index.html.
return cache.addAll(STATIC_ASSETS.map((u) => new Request(u, { cache: 'reload' }))).catch((err) => {
console.warn('[SW] Pre-cache partial failure:', err);
});
}).then(() => self.skipWaiting())
);
});

// Activate: delete old caches
self.addEventListener('activate', (event) => {
event.waitUntil(
caches.keys().then((keys) =>
Promise.all(
keys
.filter((k) => k !== CACHE_VERSION && k !== DATA_CACHE && k !== MAP_CACHE)
.map((k) => caches.delete(k))
)
).then(() => self.clients.claim())
);
});

// Fetch strategy:
//   - Google auth endpoints -> always network, never cache
//   - Cloudflare Worker (/refresh) -> always network, never cache
//   - Apps Script -> network-first with DATA_CACHE fallback
//   - Google Fonts -> cache-first (long-lived)
//   - auth.html -> always network-first so Google OAuth redirect lands correctly
//   - Everything else -> cache-first with network fallback
self.addEventListener('fetch', (event) => {
const url = new URL(event.request.url);

// Google auth + Cloudflare Worker -- always network, never cache
if (
  url.hostname === 'accounts.google.com' ||
  url.hostname === 'oauth2.googleapis.com' ||
  url.hostname === 'bay-shows-auth.dranahan.workers.dev'
) {
event.respondWith(fetch(event.request));
return;
}

// Apps Script Web App -- network first, cache on success
if (url.hostname === 'script.google.com') {
event.respondWith(
fetch(event.request)
.then((response) => {
if (response.ok) {
const clone = response.clone();
caches.open(DATA_CACHE).then((cache) => cache.put(event.request, clone));
}
return response;
})
.catch(() => caches.match(event.request))
);
return;
}

// Map (v19.13). Style JSON and the TileJSON (/planet) point at the current
// dated tile set, so they go network-first; tiles, fonts, sprites and the
// versioned MapLibre build are immutable, so cache-first. Only what the user
// has looked at gets cached (no prefetching).
if (url.hostname === 'tiles.openfreemap.org' || (url.hostname === 'unpkg.com' && url.pathname.startsWith('/maplibre-gl@'))) {
const live = url.hostname === 'tiles.openfreemap.org' && (url.pathname.startsWith('/styles/') || url.pathname === '/planet' || url.pathname === '/planet/');
event.respondWith(live ? mapNetworkFirst(event.request) : mapCacheFirst(event.request));
return;
}

// Google Fonts -- cache first, very long TTL is fine
if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
event.respondWith(
caches.match(event.request).then((cached) => {
if (cached) return cached;
return fetch(event.request).then((response) => {
const clone = response.clone();
caches.open(CACHE_VERSION).then((cache) => cache.put(event.request, clone));
return response;
});
})
);
return;
}

// auth.html -- always network-first so the Google OAuth redirect (which lands
// on auth.html with ?access_token=...) is never served from stale cache.
if (url.pathname === BASE + '/auth.html' || url.pathname === '/auth.html') {
event.respondWith(
fetch(event.request).catch(() => caches.match(event.request))
);
return;
}

// App shell and CDN scripts -- cache first with network fallback.
// A navigation with a query string (a shared show's ?show=<id>, v19.20) is the
// same app shell: match it ignoring the query, and don't cache one copy per link.
const shellNav = event.request.mode === 'navigate' && url.search !== '';
event.respondWith(
caches.match(event.request, shellNav ? { ignoreSearch: true } : undefined).then((cached) => {
if (cached) return cached;
return fetch(event.request).then((response) => {
if (response.ok && event.request.method === 'GET' && !shellNav) {
const clone = response.clone();
caches.open(CACHE_VERSION).then((cache) => cache.put(event.request, clone));
}
return response;
}).catch(() => {
// Offline fallback -- only for non-auth navigations
if (event.request.mode === 'navigate') {
const dest = new URL(event.request.url);
if (dest.pathname.endsWith('auth.html')) return;
return caches.match(BASE + '/index.html') || caches.match('/index.html');
}
});
})
);
});

// Message handler: force refresh data cache
self.addEventListener('message', (event) => {
if (event.data && event.data.type === 'SKIP_WAITING') {
self.skipWaiting();
}
if (event.data && event.data.type === 'CLEAR_DATA_CACHE') {
caches.delete(DATA_CACHE).then(() => {
event.ports[0] && event.ports[0].postMessage({ cleared: true });
});
}
});

// ── Map cache helpers (v19.13) ──
let mapPuts = 0;
function mapStore(request, response) {
if (!response || !response.ok || request.method !== 'GET') return;
const clone = response.clone();
caches.open(MAP_CACHE).then((cache) => cache.put(request, clone)).then(() => {
if (++mapPuts % 100 === 0) trimMapCache();
});
}
function trimMapCache() {
return caches.open(MAP_CACHE).then((cache) => cache.keys().then((keys) => {
const extra = keys.length - MAP_CACHE_MAX;
if (extra <= 0) return;
return Promise.all(keys.slice(0, extra).filter((k) => !k.url.includes('maplibre-gl@')).map((k) => cache.delete(k)));
}));
}
function mapCacheFirst(request) {
return caches.open(MAP_CACHE).then((cache) => cache.match(request)).then((cached) => {
if (cached) return cached;
return fetch(request).then((response) => { mapStore(request, response); return response; });
});
}
function mapNetworkFirst(request) {
return fetch(request).then((response) => { mapStore(request, response); return response; })
.catch(() => caches.open(MAP_CACHE).then((cache) => cache.match(request)).then((cached) => cached || Response.error()));
}
