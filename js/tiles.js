// Kafelki mapy z pamięcią offline i zadania liczone w osobnym wątku. Odpowiednik: MapCache w AppSettings.kt
import { tx, req, prefs } from './db.js';
import { settings } from './settings.js';

const SOURCES = {
  osm: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
  sat: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`
};
const FRESH = 30 * 86400000, counter = prefs('map_cache');
let added = 0, trimming = null;

export const TileCache = {
  size: () => counter.get('bytes', 0),
  async clear() { await tx('tiles', 'readwrite', s => { s.clear(); }); counter.set({ bytes: 0 }); },
  /** Usuwa najstarsze kafelki, gdy pamięć mapy przekroczy limit z ustawień. */
  trim() {
    return trimming ??= (async () => {
      const limit = settings.cacheMb * 1048576; let over = counter.get('bytes', 0) - limit; if (over <= 0) return;
      over += limit * .1; let freed = 0;
      await tx('tiles', 'readwrite', s => new Promise((ok, fail) => { const c = s.index('at').openCursor(); c.onsuccess = () => { const v = c.result; if (!v || freed >= over) return ok(); freed += v.value.data.byteLength; v.delete(); v.continue(); }; c.onerror = () => fail(c.error); }));
      counter.set({ bytes: Math.max(0, counter.get('bytes', 0) - freed) });
    })().catch(() => { }).finally(() => { trimming = null; });
  }
};
export async function tile(url, signal) {
  const [layer, z, x, y] = url.slice(5).split('/'), key = `${layer}/${z}/${x}/${y}`;
  const old = await tx('tiles', 'readonly', s => req(s.get(key))).catch(() => null);
  if (old && Date.now() - old.at < FRESH) return old.data;
  try {
    const r = await fetch(SOURCES[layer](z, x, y), { signal }); if (!r.ok) throw new Error(`Kafelek ${r.status}`);
    const data = await r.arrayBuffer();
    tx('tiles', 'readwrite', s => { s.put({ key, at: Date.now(), data }); }).then(() => { counter.set({ bytes: counter.get('bytes', 0) + data.byteLength - (old?.data.byteLength || 0) }); if (++added % 150 === 0) TileCache.trim(); }).catch(() => TileCache.trim());
    return data;
  } catch (e) { if (old) return old.data; throw e; }
}
let registered = false;
export function registerTiles() { if (registered) return; registered = true; window.maplibregl.addProtocol('sbmt', async (p, abort) => ({ data: (await tile(p.url.replace('sbmt://', 'sbmt:'), abort.signal)).slice(0) })); }

/** Planer terenowy i drogi liczą się poza głównym wątkiem, żeby mapa nie zacinała się w trasie. */
let worker = null, next = 0; const waiting = new Map();
export function ask(type, args) {
  if (!worker) {
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => { const w = waiting.get(data.id); if (!w) return; waiting.delete(data.id); data.error !== undefined ? w.fail(new Error(data.error)) : w.ok(data.result); };
    worker.onerror = () => { waiting.forEach(w => w.fail(new Error('Nie udało się policzyć trasy.'))); waiting.clear(); worker.terminate(); worker = null; };
  }
  return new Promise((ok, fail) => { const id = ++next; waiting.set(id, { ok, fail }); worker.postMessage({ id, type, args }); });
}
