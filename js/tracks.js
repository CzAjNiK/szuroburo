// Zapisane trasy, GPX i zegar nagrania. Odpowiednik: TripStorage.kt i RideClock z TripTrackingService.kt
import { tx, req, prefs, uuid } from './db.js';
import { lineLength, clamp } from './geo.js';

const metas = new Map();
const xml = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const APP = 'SzuroBuro Garage&Ride';
const MAX_IMPORT = 20 * 1024 * 1024;
export const row = p => [p.lat, p.lon, p.alt || 0, p.speed || 0, p.time];
const point = a => ({ lat: a[0], lon: a[1], alt: a[2], speed: a[3], time: a[4] });
const finite = (v, d = 0) => Number.isFinite(+v) && v !== null && v !== '' ? +v : d;
const inWorld = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

export const Tracks = {
  async init() { metas.clear(); for (const m of await tx('tracks', 'readonly', s => req(s.getAll()))) metas.set(m.id, m); },
  records: () => [...metas.values()].map(o => ({ id: o.id, bikeId: o.bikeId || 0, started: o.started || 0, durationMs: o.durationMs || 0, distanceKm: finite(o.distanceKm), status: o.status || '', name: o.name || '' })).sort((a, b) => b.started - a.started),
  meta: id => metas.get(id),
  async saveMeta(o) { metas.set(o.id, o); await tx('tracks', 'readwrite', s => { s.put(o); }, true); },
  async create(bikeId, p) {
    const id = uuid(), o = { id, bikeId, started: p.time, startLat: p.lat, startLon: p.lon, startAlt: p.alt, startSpeed: p.speed, startTime: p.time, durationMs: 0, distanceKm: 0, status: 'recording' };
    await tx(['tracks', 'points'], 'readwrite', (t, s) => { t.put(o); s.add({ t: id, p: [row(p)] }); }, true); metas.set(id, o); return id;
  },
  append: (id, p) => Tracks.appendAll(id, [p]),
  appendAll: (id, points) => points.length ? tx('points', 'readwrite', s => { for (let i = 0; i < points.length; i += 5000) s.add({ t: id, p: points.slice(i, i + 5000).map(row) }); }, true) : Promise.resolve(),
  points: async id => (await tx('points', 'readonly', s => req(s.index('t').getAll(id)))).flatMap(r => r.p.map(point)),
  addPoi: (id, poi) => tx('pois', 'readwrite', s => { s.add({ t: id, poi }); }, true),
  pois: async id => (await tx('pois', 'readonly', s => req(s.index('t').getAll(id)))).map(r => r.poi),
  async rename(id, name) { const o = metas.get(id); if (o) await Tracks.saveMeta({ ...o, name: name.trim() }); },
  async finish(id, durationMs, status = 'finished') { const p = await Tracks.points(id); await Tracks.saveMeta({ ...(metas.get(id) || { id }), durationMs, distanceKm: lineLength(p) / 1000, status }); },
  /** Domyka nagrania przerwane zamknięciem aplikacji, żeby dało się ich użyć albo je usunąć. */
  async recoverInterrupted(activeId) {
    const found = Tracks.records().filter(r => r.status === 'recording' && r.id !== activeId);
    for (const r of found) { const p = await Tracks.points(r.id); await Tracks.finish(r.id, p.length < 2 ? 0 : Math.max(0, p[p.length - 1].time - p[0].time), 'recovered'); }
    return found;
  },
  /** Podmienia przebieg trasy, zostawiając jej nazwę i rodzaj. */
  async replace(id, line) {
    const o = metas.get(id), now = Date.now(); if (!o) return; const points = line.map((p, i) => ({ lat: p.lat, lon: p.lon, alt: 0, speed: 0, time: now + i })), next = { ...o, startLat: line[0].lat, startLon: line[0].lon, distanceKm: lineLength(line) / 1000 };
    await tx(['tracks', 'points'], 'readwrite', async (t, s) => { for (const k of await req(s.index('t').getAllKeys(id))) s.delete(k); s.add({ t: id, p: points.map(row) }); t.put(next); }, true); metas.set(id, next);
  },
  async delete(id, force = false) {
    const o = metas.get(id); if (!o || o.status === 'recording' && !force) return false;
    await tx(['tracks', 'points', 'pois'], 'readwrite', async (t, ...rest) => { t.delete(id); for (const s of rest) for (const k of await req(s.index('t').getAllKeys(id))) s.delete(k); });
    metas.delete(id); return true;
  },
  async totalSize() { let n = 0; await tx('points', 'readonly', s => new Promise((ok, fail) => { const c = s.openCursor(); c.onsuccess = () => { const v = c.result; if (!v) return ok(); n += v.value.p.length * 48 + 60; v.continue(); }; c.onerror = () => fail(c.error); })); return n; },

  async gpx(id) {
    const name = metas.get(id)?.name || `SzuroBuro ${id}`, points = await Tracks.points(id), pois = await Tracks.pois(id);
    return `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="${xml(APP)}" xmlns="http://www.topografix.com/GPX/1/1">`
      + pois.map(p => `<wpt lat="${p.lat}" lon="${p.lon}"><time>${new Date(p.time).toISOString()}</time><name>${xml(p.title)}</name><desc>${xml(`${p.type} \u2022 ${p.note}${p.mth != null ? ` \u2022 ${p.mth} mth` : ''}`)}</desc></wpt>`).join('')
      + `<trk><name>${xml(name)}</name><trkseg>` + points.map(p => `<trkpt lat="${p.lat}" lon="${p.lon}"><ele>${p.alt}</ele><time>${new Date(p.time).toISOString()}</time></trkpt>`).join('') + '</trkseg></trk></gpx>';
  },
  /** Ślad dla ekipy: sama geometria, bez godzin, prędkości i prywatnych punktów. */
  sharedGpx: (track, name) => `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="${xml(APP)}" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${xml(name)}</name><trkseg>` + track.map(p => `<trkpt lat="${p.lat}" lon="${p.lon}"><ele>${p.alt || 0}</ele></trkpt>`).join('') + '</trkseg></trk></gpx>',
  /** Wyliczona trasa zajmuje jedno miejsce na liście: nowy plan zastępuje poprzedni. */
  async savePlanned(bikeId, route, name) {
    for (const r of Tracks.records()) if (r.status === 'planned') await Tracks.delete(r.id);
    const now = Date.now(), track = route.map((p, i) => ({ lat: p.lat, lon: p.lon, alt: 0, speed: 0, time: now + i }));
    return Tracks.store(bikeId, track, [], 0, 'planned', name);
  },
  async store(bikeId, points, pois, duration, status, name) {
    const id = await Tracks.create(bikeId, points[0]); await Tracks.appendAll(id, points.slice(1));
    for (const p of pois) await Tracks.addPoi(id, p);
    await Tracks.finish(id, duration, status); if (name) await Tracks.rename(id, name);
    return id;
  },
  async importText(text, bikeId, name = '') {
    if (new Blob([text]).size > MAX_IMPORT) throw new Error('Plik trasy jest za duży');
    let r; try { r = text.trimStart().replace(/^\uFEFF/, '').startsWith('<') ? parseGpx(text) : parseJsonLines(text); } catch { throw new Error('Nie można odczytać wybranego pliku'); }
    if (!r.points.length) throw new Error('Plik nie zawiera poprawnych punktów śladu');
    return Tracks.store(bikeId, r.points, r.pois, r.timed ? Math.max(0, r.points[r.points.length - 1].time - r.points[0].time) : 0, 'imported', name.trim() || r.name);
  },
  gpxTrack: text => parseGpx(text).points
};

function parseJsonLines(text) {
  const points = [], pois = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const o = JSON.parse(line), lat = Number(o.lat ?? NaN), lon = Number(o.lon ?? NaN); if (!inWorld(lat, lon)) continue;
    const time = finite(o.time, Date.now());
    if ('type' in o || 'title' in o) pois.push({ lat, lon, time, mth: o.mth ?? null, type: o.type || 'Punkt', title: o.title || 'Punkt trasy', note: o.note || '' });
    else points.push({ lat, lon, alt: finite(o.alt), speed: finite(o.speed), time });
  }
  return { points, pois, name: '', timed: true };
}
function parseGpx(text) {
  const doc = new DOMParser().parseFromString(text.trimStart().replace(/^\uFEFF/, ''), 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('Uszkodzony plik GPX');
  const all = name => [...doc.getElementsByTagNameNS('*', name)], child = (n, name) => [...n.children].find(c => c.localName.toLowerCase() === name)?.textContent.trim() || '';
  let timed = false, count = 0;
  const read = n => {
    const lat = parseFloat(n.getAttribute('lat')), lon = parseFloat(n.getAttribute('lon')); if (!inWorld(lat, lon)) return null;
    const t = Date.parse(child(n, 'time')); if (Number.isFinite(t) && n.localName !== 'wpt') timed = true;
    return { lat, lon, alt: finite(child(n, 'ele')), speed: 0, time: Number.isFinite(t) ? t : Date.now() + count++ * 1000 };
  };
  // Pliki z planerów tras mają często tylko <rtept>; ślad <trkpt> ma pierwszeństwo.
  const track = all('trkpt').map(read).filter(Boolean), points = track.length ? track : all('rtept').map(read).filter(Boolean);
  const pois = all('wpt').map(n => { const p = read(n); if (!p) return null; const d = child(n, 'desc'), cut = d.indexOf(' \u2022 '); return { lat: p.lat, lon: p.lon, time: p.time, mth: null, type: (cut < 0 ? d : d.slice(0, cut)) || 'Punkt', title: child(n, 'name') || 'Punkt trasy', note: cut < 0 ? '' : d.slice(cut + 3) }; }).filter(Boolean);
  const name = all('name').find(n => !['trkpt', 'rtept', 'wpt', 'author'].includes(n.parentNode.localName))?.textContent.trim() || '';
  return { points, pois, name, timed };
}

/** Jedno źródło czasu nagrania; pauzy nie wliczają się do czasu trasy. */
const clock = prefs('trip_service');
export const RideClock = {
  prefs: clock,
  start: (id, now = Date.now()) => clock.set({ trackId: id, started: now, pausedAt: 0, pausedTotal: 0, pauses: null }),
  paused: () => clock.get('pausedAt', 0) > 0,
  pause(now = Date.now()) { if (!RideClock.paused()) clock.set({ pausedAt: now }); },
  resume(now = Date.now()) { const at = clock.get('pausedAt', 0); if (at > 0) clock.set({ pausedTotal: clock.get('pausedTotal', 0) + Math.max(0, now - at), pausedAt: 0, pauses: [...clock.get('pauses', []), [at, now]] }); },
  /** Pauzy nagrania razem z trwającą. */
  pauses(now = Date.now()) { const at = clock.get('pausedAt', 0); return [...clock.get('pauses', []), ...(at > 0 && at <= now ? [[at, now]] : [])]; },
  elapsed(now = Date.now()) { return Math.max(0, (clock.get('pausedAt', 0) || now) - clock.get('started', now) - clock.get('pausedTotal', 0)); },
  clear: () => clock.set({ trackId: null, pausedAt: null, pausedTotal: null, pauses: null, lastFix: null })
};
export { clamp };
