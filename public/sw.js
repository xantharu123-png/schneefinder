// Hält die App und die letzten Wetterdaten auf dem Handy bereit, damit sie auch bei schlechtem Empfang öffnet.
// Beim Netz immer nachfragen, ob es Neues gibt: Sonst mischt der Browser bis zu 10 Minuten lang alte und neue Dateien.
// Immer zuerst das Netz; die gespeicherte Fassung kommt, wenn das Netz fehlt oder länger als 6 Sekunden braucht.
const LAGER = 'schneefinder-1';
const TEILE = ['./', 'style.css', 'app.js', 'auswertung.js', 'fahrzeit.js', 'ortswerte.js', 'schneehoehe.js', 'sonne.js', 'gelaende.js', 'icon.svg', 'manifest.webmanifest', 'data/wetter.json', 'data/laender.geojson', 'data/fahrt.json',
  'vendor/maplibre/maplibre-gl.css', 'vendor/maplibre/maplibre-gl.mjs', 'vendor/maplibre/maplibre-gl-worker.mjs'];

self.addEventListener('install', e => e.waitUntil(caches.open(LAGER).then(l => l.addAll(TEILE.map(t => new Request(t, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n !== LAGER).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  const netz = fetch(e.request, { cache: 'no-cache' }).then(async r => { if (r.ok) await (await caches.open(LAGER)).put(e.request, r.clone()); return r; });
  e.waitUntil(netz.catch(() => {}));
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(alt => (alt ? Promise.race([netz.catch(() => alt), new Promise(r => setTimeout(r, 6000, alt))]) : netz)));
});
