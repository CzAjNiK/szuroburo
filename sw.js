// Praca bez zasięgu: cała aplikacja leży w pamięci telefonu. Mapy i dane ekipy zapisuje sama aplikacja (IndexedDB).
// Po każdej zmianie plików podnieś VERSION, inaczej telefony zostaną przy starej wersji.
const VERSION = 31, CACHE = `szuroburo-${VERSION}`;
const js = 'app appadmin backup bikes chat community crew crewtile db garage geo gta icons map mth photos places push ride rides route router screens sensors service settings share spots tiles trace tracks tutorial ui visits worker';
const logos = 'beta fantic gasgas honda husqvarna kawasaki ktm rieju sherco suzuki tmracing yamaha';
/** Ile zdjęć ma każdy temat z js/photos.js. */
const photos = { zawieszenie: 2, korba: 2, cylinder: 2, filtr: 1, naped: 2, olej: 1, swieca: 2, warsztat: 3, trasy: 3, notatki: 2, jazda: 12, skok: 5 };
const FILES = ['./', 'style.css', 'config.js', 'manifest.webmanifest', 'vendor/preact.js', 'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css', ...js.split(' ').map(n => `js/${n}.js`),
  ...'bg.jpg iconorlogo.jpg logo1.jpg awake.mp4 icon-180.png icon-192.png icon-512.png'.split(' ').map(n => `img/${n}`), ...logos.split(' ').map(n => `img/logo_${n}.webp`),
  ...Object.entries(photos).flatMap(([name, n]) => Array.from({ length: n }, (_, i) => `img/foto/${name}${i + 1}.webp`))];

// Nowa wersja czeka, aż stara zostanie zamknięta, więc nic nie zmieni się w trakcie nagrywania.
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(names => Promise.all(names.filter(n => n.startsWith('szuroburo-') && n !== CACHE).map(n => caches.delete(n)))).then(() => self.clients.claim())));

/** Powiadomienie z czatu. iPhone wymaga pokazania każdego, więc otwarty czat dopiero potem je zamyka. */
self.addEventListener('push', e => e.waitUntil((async () => {
  let m = {}; try { m = e.data.json(); } catch { }
  await self.registration.showNotification(m.nick || 'Czat ekipy', { body: m.body || 'Nowa wiadomość', icon: 'img/icon-192.png', tag: m.id || 'czat', lang: 'pl' });
  for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) c.postMessage({ type: 'czat' });
})()));
self.addEventListener('notificationclick', e => { e.notification.close(); e.waitUntil((async () => {
  const [open] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (!open) return self.clients.openWindow('./?czat');
  open.postMessage({ type: 'open-czat' }); return open.focus();
})()); });

/** Safari odtwarza film tylko z odpowiedzi na żądanie fragmentu pliku. */
async function part(response, range) {
  const data = await response.arrayBuffer(), m = /bytes=(\d+)-(\d*)/.exec(range), from = +m[1], to = m[2] ? Math.min(+m[2], data.byteLength - 1) : data.byteLength - 1;
  return new Response(data.slice(from, to + 1), { status: 206, headers: { 'Content-Type': response.headers.get('Content-Type') || 'video/mp4', 'Content-Range': `bytes ${from}-${to}/${data.byteLength}`, 'Content-Length': String(to - from + 1), 'Accept-Ranges': 'bytes' } });
}
self.addEventListener('fetch', e => {
  const { request } = e, url = new URL(request.url); if (request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE), found = await cache.match(request.mode === 'navigate' ? './' : request, { ignoreSearch: true }), range = request.headers.get('range');
    return !found ? fetch(request) : range && /bytes=\d/.test(range) ? part(found, range) : found;
  })());
});
