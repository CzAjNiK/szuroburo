// Dane w telefonie: IndexedDB na ślady i pliki offline, localStorage na małe ustawienia. Działa też w worker.js (bez prefs).

const NAME = 'szuroburo', VERSION = 1;
let opening = null;
function open() {
  return opening ??= new Promise((ok, fail) => {
    const r = indexedDB.open(NAME, VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('tracks', { keyPath: 'id' });
      for (const s of ['points', 'pois']) d.createObjectStore(s, { autoIncrement: true }).createIndex('t', 't');
      for (const s of ['files', 'tiles']) d.createObjectStore(s, { keyPath: 'key' }).createIndex('at', 'at');
    };
    r.onsuccess = () => { const d = r.result; d.onclose = () => { opening = null; }; d.onversionchange = () => { d.close(); opening = null; }; ok(d); };
    r.onerror = () => { opening = null; fail(r.error); };
  });
}
export const req = r => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
/** Jedna transakcja; kończy się dopiero po zapisaniu danych. */
export async function tx(stores, mode, action, strict = false) {
  for (let attempt = 0; ; attempt++) {
    const d = await open();
    let t; try { t = d.transaction(stores, mode, strict ? { durability: 'strict' } : undefined); }
    // iOS potrafi zamknąć bazę, gdy aplikacja była w tle.
    catch (e) { opening = null; if (attempt) throw e; continue; }
    return new Promise((ok, fail) => {
      let result; t.oncomplete = () => ok(result); t.onerror = () => fail(t.error); t.onabort = () => fail(t.error || new Error('Zapis przerwany'));
      Promise.resolve(action(...[].concat(stores).map(s => t.objectStore(s)))).then(v => { result = v; }, e => { try { t.abort(); } catch { } fail(e); });
    });
  }
}

/** Pliki offline: teren, drogi, punkty, ślady i zdjęcia ekipy. */
export const Files = {
  get: key => tx('files', 'readonly', s => req(s.get(key))),
  put: (key, data, size = 0) => tx('files', 'readwrite', s => { s.put({ key, at: Date.now(), data, size: size || data?.byteLength || 0 }); }),
  remove: key => tx('files', 'readwrite', s => { s.delete(key); }),
  range: prefix => IDBKeyRange.bound(prefix, prefix + '\uffff'),
  keys: prefix => tx('files', 'readonly', s => req(s.getAllKeys(Files.range(prefix)))),
  clear: prefix => tx('files', 'readwrite', s => { s.delete(Files.range(prefix)); }),
  async info(prefix) {
    return tx('files', 'readonly', s => new Promise((ok, fail) => { const out = [], c = s.openCursor(Files.range(prefix)); c.onsuccess = () => { const v = c.result; if (!v) return ok(out); out.push({ key: v.key, at: v.value.at, size: v.value.size }); v.continue(); }; c.onerror = () => fail(c.error); }));
  },
  /** Zostawia najnowsze pliki. */
  async trim(prefix, max) { const old = (await Files.info(prefix)).sort((a, b) => b.at - a.at).slice(max); if (old.length) await tx('files', 'readwrite', s => { old.forEach(f => s.delete(f.key)); }); }
};

const pump = async (bytes, stream) => new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer();
/** Tekst spakowany gzip, a na starszym systemie bez pakowania. */
export async function pack(text) { const raw = new TextEncoder().encode(text); return typeof CompressionStream === 'undefined' ? raw.buffer : pump(raw, new CompressionStream('gzip')); }
export async function unpack(buffer) { const b = new Uint8Array(buffer), gz = b[0] === 0x1f && b[1] === 0x8b; return new TextDecoder().decode(gz ? await pump(b, new DecompressionStream('gzip')) : b); }

/** Ustawienia w grupach o tych samych nazwach co na Androidzie, żeby kopia zapasowa pasowała do obu wersji. */
const groups = {};
export function prefs(name) {
  return groups[name] ??= (() => {
    const key = 'sb.' + name; let data = {};
    try { data = JSON.parse(localStorage.getItem(key)) || {}; } catch { }
    const save = () => localStorage.setItem(key, JSON.stringify(data));
    return {
      get: (k, d = null) => data[k] ?? d, has: k => k in data, all: () => ({ ...data }),
      set(values) { for (const [k, v] of Object.entries(values)) if (v === null || v === undefined) delete data[k]; else data[k] = v; save(); },
      replace(values) { data = { ...values }; save(); }, clear() { data = {}; save(); }
    };
  })();
}
export const uuid = () => crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
