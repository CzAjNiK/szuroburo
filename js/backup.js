// Kopia zapasowa w tym samym pliku ZIP co na Androidzie, więc dane przechodzą w obie strony. Odpowiednik: Backup.kt
import { MEMORY, LIVE } from './rides.js';
import { prefs, tx, req } from './db.js';
import { Tracks, RideClock, row as pointRow } from './tracks.js';
import { parseGarage, rawGarage, restoreGarage } from './garage.js';
import { changed } from './settings.js';

const FORMAT = 1, MAX_BYTES = 500 * 1024 * 1024, NOT_OURS = 'To nie jest kopia zapasowa tej aplikacji', TRACK = /^tracks\/([A-Za-z0-9-]{1,80})\.(json|jsonl)$/;
const SETTINGS = ['app_settings', 'ui_settings', 'reminder_settings'], enc = new TextEncoder(), dec = new TextDecoder();

// --- ZIP ---
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ n >>> 1 : n >>> 1; return n >>> 0; });
const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ c >>> 8; return (c ^ 0xFFFFFFFF) >>> 0; };
const pass = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
async function deflate(bytes) { try { return await pass(bytes, new CompressionStream('deflate-raw')); } catch { return null; } }
/** Pliki trafiają do archiwum po kolei, więc w pamięci jest tylko jeden naraz. */
class Zip {
  constructor() { this.parts = []; this.index = []; this.at = 0; }
  push(b) { this.parts.push(new Blob([b])); this.at += b.length; }
  async add(name, text) {
    const raw = enc.encode(text), packed = await deflate(raw), body = packed || raw, id = enc.encode(name), head = new DataView(new ArrayBuffer(30)), d = new Date();
    const info = [20, 0x0800, packed ? 8 : 0, d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, d.getFullYear() - 1980 << 9 | d.getMonth() + 1 << 5 | d.getDate()], sizes = [crc32(raw), body.length, raw.length];
    head.setUint32(0, 0x04034B50, true); info.forEach((v, i) => head.setUint16(4 + i * 2, v, true)); sizes.forEach((v, i) => head.setUint32(14 + i * 4, v, true)); head.setUint16(26, id.length, true);
    const row = new DataView(new ArrayBuffer(46)); row.setUint32(0, 0x02014B50, true); row.setUint16(4, 20, true); info.forEach((v, i) => row.setUint16(6 + i * 2, v, true)); sizes.forEach((v, i) => row.setUint32(16 + i * 4, v, true)); row.setUint16(28, id.length, true); row.setUint32(42, this.at, true);
    this.index.push([new Uint8Array(row.buffer), id]); this.push(new Uint8Array(head.buffer)); this.push(id); this.push(body);
  }
  finish() {
    const start = this.at, n = this.index.length; for (const [row, id] of this.index) { this.push(row); this.push(id); }
    const end = new DataView(new ArrayBuffer(22)); end.setUint32(0, 0x06054B50, true); end.setUint16(8, n, true); end.setUint16(10, n, true); end.setUint32(12, this.at - start, true); end.setUint32(16, start, true); this.push(new Uint8Array(end.buffer));
    return new Blob(this.parts, { type: 'application/zip' });
  }
}
/** Rozmiary czyta ze spisu na końcu pliku, bo Android zapisuje je dopiero za danymi. */
async function unzip(blob) {
  const tail = Math.max(0, blob.size - 65557), end = new DataView(await blob.slice(tail).arrayBuffer()); let at = end.byteLength - 22;
  while (at >= 0 && end.getUint32(at, true) !== 0x06054B50) at--; if (at < 0) throw new Error(NOT_OURS);
  const count = end.getUint16(at + 10, true), size = end.getUint32(at + 12, true), start = end.getUint32(at + 16, true); if (start + size > blob.size || count === 0xFFFF) throw new Error(NOT_OURS);
  const dir = new DataView(await blob.slice(start, start + size).arrayBuffer()), files = new Map(); let p = 0, total = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > size || dir.getUint32(p, true) !== 0x02014B50) throw new Error(NOT_OURS);
    const n = dir.getUint16(p + 28, true), name = dec.decode(new Uint8Array(dir.buffer, p + 46, n)), method = dir.getUint16(p + 10, true), packed = dir.getUint32(p + 20, true), full = dir.getUint32(p + 24, true), from = dir.getUint32(p + 42, true);
    p += 46 + n + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true); if (name.endsWith('/')) continue;
    if (!['backup.json', 'garage.json', 'settings.json'].includes(name) && !TRACK.test(name) || method !== 0 && method !== 8) throw new Error(NOT_OURS);
    if ((total += full) > MAX_BYTES) throw new Error('Kopia jest za duża');
    files.set(name, async () => { const h = new DataView(await blob.slice(from, from + 30).arrayBuffer()), data = from + 30 + h.getUint16(26, true) + h.getUint16(28, true), b = new Uint8Array(await blob.slice(data, data + packed).arrayBuffer()), out = method ? await pass(b, new DecompressionStream('deflate-raw')) : b; if (out.length !== full) throw new Error(NOT_OURS); return dec.decode(out); });
  }
  return files;
}

// --- ustawienia; typ jak w SharedPreferences ---
const FLOATS = new Set(['threshold']);
const encode = values => Object.fromEntries(Object.entries(values).filter(([, v]) => ['boolean', 'number'].includes(typeof v)).map(([k, v]) => [k, { t: typeof v === 'boolean' ? 'b' : FLOATS.has(k) ? 'f' : 'i', v }]));
const decode = o => Object.fromEntries(Object.entries(o).filter(([, e]) => ['b', 'i', 'f'].includes(e?.t)).map(([k, e]) => [k, e.v]));
const lines = list => list.map(v => JSON.stringify(v) + '\n').join('');
const readLines = text => { const out = []; for (const l of text.split('\n')) if (l.trim()) try { out.push(JSON.parse(l)); } catch { } return out; };

export const Backup = {
  async write() {
    const raw = rawGarage(); if (!raw) throw new Error('Garaż jest jeszcze pusty');
    const zip = new Zip(); await zip.add('backup.json', JSON.stringify({ format: FORMAT, created: Date.now() })); await zip.add('garage.json', raw);
    await zip.add('settings.json', JSON.stringify(Object.fromEntries(SETTINGS.map(n => [n, encode(prefs(n).all())]))));
    for (const r of Tracks.records()) if (r.status !== 'recording' && r.status !== LIVE) { await zip.add(`tracks/${r.id}.json`, JSON.stringify(Tracks.meta(r.id))); await zip.add(`tracks/${r.id}.jsonl`, lines(await Tracks.points(r.id))); const pois = await Tracks.pois(r.id); if (pois.length) await zip.add(`tracks/${r.id}-poi.jsonl`, lines(pois)); }
    return zip.finish();
  },
  /** Sprawdza kopię, nie ruszając obecnych danych: {bikes, services, notes, tracks, created}. */
  async prepare(blob) {
    const files = await unzip(blob); if (!files.has('backup.json') || !files.has('garage.json')) throw new Error(NOT_OURS);
    const read = async (name, problem) => { try { return JSON.parse(await files.get(name)()); } catch { throw new Error(problem); } }, meta = await read('backup.json', NOT_OURS);
    if (!(meta.format >= 1)) throw new Error(NOT_OURS); if (meta.format > FORMAT) throw new Error('Kopia pochodzi z nowszej wersji aplikacji');
    let raw, garage; try { raw = await files.get('garage.json')(); garage = parseGarage(raw); } catch { throw new Error('Dane garażu w kopii są uszkodzone'); }
    if (!garage.bikes.length) throw new Error('Kopia nie zawiera żadnego motocykla');
    const ids = [...files.keys()].filter(n => /^tracks\/.*\.json$/.test(n)).map(n => TRACK.exec(n)[1]), metas = [];
    for (const id of ids) { const o = await read(`tracks/${id}.json`, 'Trasa w kopii jest uszkodzona'); if (o.id !== id) throw new Error('Trasa w kopii jest uszkodzona'); metas.push(o); }
    return { bikes: garage.bikes.length, services: garage.services.length, notes: garage.notes.length, tracks: metas.filter(o => o.status !== MEMORY).length, created: +meta.created || 0, raw, metas, files };
  },
  /** Zastępuje dane przygotowaną kopią. Dawny garaż zostaje w „data_before_restore”; trasy podmienia jedna transakcja, więc przerwanie niczego nie psuje. */
  async restore({ raw, metas, files }) {
    if (RideClock.prefs.get('trackId')) throw new Error('Najpierw zakończ nagrywanie trasy');
    const settings = files.has('settings.json') ? JSON.parse(await files.get('settings.json')()) : {}, points = [], pois = [];
    for (const o of metas) {
      const all = files.has(`tracks/${o.id}.jsonl`) ? readLines(await files.get(`tracks/${o.id}.jsonl`)()).filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon)) : [];
      for (let i = 0; i < all.length; i += 5000) points.push({ t: o.id, p: all.slice(i, i + 5000).map(pointRow) });
      if (files.has(`tracks/${o.id}-poi.jsonl`)) readLines(await files.get(`tracks/${o.id}-poi.jsonl`)()).forEach(poi => pois.push({ t: o.id, poi }));
    }
    await tx(['tracks', 'points', 'pois'], 'readwrite', async (t, p, q) => { await Promise.all([req(t.clear()), req(p.clear()), req(q.clear())]); metas.forEach(o => t.put(o)); points.forEach(r => p.add(r)); pois.forEach(r => q.add(r)); }, true);
    restoreGarage(raw); for (const n of SETTINGS) if (settings[n]) prefs(n).replace(decode(settings[n]));
    RideClock.prefs.set({ loadedTrackId: null, navTrackId: null, navAlong: null }); changed();
  }
};
