// Zapamiętane przejazdy i wspólna baza dróg ekipy. Odpowiednik: RideBase.kt
import { prefs, Files, uuid } from './db.js';
import { Tracks } from './tracks.js';
import { changed } from './settings.js';
import { lineLength, riddenPieces, freshRuns, shareable, slackMeters, followRide } from './geo.js';
import { simplify } from './router.js';
import { isGuest, configured, account, api, RIDES_CACHE } from './community.js';

/** Status śladu zapamiętanego w nawigacji: jest drogą dla planera, ale nie ma go na liście tras. LIVE oznacza jeszcze niedomknięty. */
export const MEMORY = 'memory', LIVE = 'memorizing';
/** Status trasy narysowanej i potwierdzonej przez użytkownika. Jest drogą dla planera, ale nie trafia do wspólnej bazy, bo nikt jej jeszcze nie przejechał. */
export const CONFIRMED = 'confirmed';
/** Przejechane ślady, które są drogami dla planera; import nie musi być własną jazdą, więc się nie liczy. */
export const isRidden = r => r.status === 'finished' || r.status === 'recovered' || r.status === MEMORY;
/** Przebieg drogi dla planera. Narysowana trasa ma na prostych rzadkie punkty, więc nie wolno jej ciąć jak śladu z GPS. */
export const riddenLines = async id => Tracks.meta(id)?.status === CONFIRMED ? [(await Tracks.points(id)).map(p => ({ lat: p.lat, lon: p.lon }))] : riddenPieces(await Tracks.points(id)).map(l => simplify(l, 4));

/** Poprawia potwierdzone trasy według prawdziwego przejazdu; zwraca identyfikatory zmienionych. */
export async function correctConfirmed(ride) {
  const out = [];
  for (const r of Tracks.records()) if (r.status === CONFIRMED && Tracks.meta(r.id).slack > 0) {
    const line = (await riddenLines(r.id))[0], next = followRide(line, ride, slackMeters(Tracks.meta(r.id).slack, lineLength(line))); if (next) { await Tracks.replace(r.id, simplify(next, 4)); out.push(r.id); }
  }
  return out;
}
/** Zostawia z zapamiętanego śladu tylko nowe odcinki, żeby codzienna droga nie zapisywała się w kółko. Zwraca te odcinki. */
export async function closeMemory(id) {
  const points = await Tracks.points(id), ends = points.length ? [points[0], points[points.length - 1]].map(p => [p.lat, p.lon]) : [], known = [];
  for (const r of Tracks.records()) if (isRidden(r)) known.push(...await riddenLines(r.id));
  const out = []; for (const run of freshRuns(points, known)) { const key = await Tracks.store(0, run, [], 0, MEMORY, ''); await Tracks.saveMeta({ ...Tracks.meta(key), ends }); out.push(run); }
  await Tracks.delete(id); return out;
}

// Poza ustawieniami z kopii zapasowej, żeby przywrócenie jej na innym telefonie nie włączyło udostępniania.
const box = prefs('community_rides');
const saved = key => box.get('owner') === key ? box.get('sent', {}) : {};
let lines = [], running = null, checked = 0;
export const rideBase = {
  /** Włączona, dopóki ktoś jej sam nie wyłączy. */
  get on() { return box.get('on', true); },
  /** Czy użytkownik wie o udostępnianiu; do tego czasu nic nie wysyłamy. */
  get told() { return box.has('on') || box.has('since'); },
  /** Zostawia bazę włączoną. Bez osobnej zgody trafiają do niej tylko jazdy zaczęte od tej chwili. */
  accept() { box.set({ since: Date.now() }); changed(); return rideBase.sync(true); }, /** Ile odcinków jest w bazie. */ count: 0, busy: false, error: '',
  async setOn(on) { box.set({ on, since: null }); await rideBase.load(); changed(); if (on) await rideBase.sync(true); },
  /** Drogi z bazy dla planera i mapy; bez tych, które wysłał ten telefon, bo są już w „Moich przejazdach”. */
  lines: () => rideBase.on ? lines : [],
  async load() { const o = (await Files.get(RIDES_CACHE))?.data; show(o?.user === account.stored()?.userId ? o : null); },
  /** Wysyła nowe przejazdy i pobiera cudze. Bez zasięgu dokończy następnym razem. */
  sync(force = false) {
    if (!configured || running || !force && Date.now() - checked < 600000 || !rideBase.on && !Object.keys(box.get('sent', {})).length) return running ?? Promise.resolve();
    rideBase.busy = true; rideBase.error = ''; changed();
    return running = exchange().then(() => { checked = Date.now(); }, e => { rideBase.error = e.status === 404 ? 'Serwer ekipy nie ma jeszcze wspólnej bazy. Admin musi uruchomić aktualizację bazy danych.' : e.message || 'Nie udało się zaktualizować bazy tras.'; })
      .finally(() => { running = null; rideBase.busy = false; changed(); });
  },
  /** Kasuje z serwera wszystko, co wysłało to konto, i wyłącza udostępnianie. */
  async forget() {
    box.set({ on: false }); await running; rideBase.busy = true; rideBase.error = ''; changed();
    try { await account.with(s => api.forgetRides(s, null)); box.set({ sent: {} }); await Files.remove(RIDES_CACHE); show(null); return true; }
    catch (e) { rideBase.error = e.message; return false; } finally { rideBase.busy = false; changed(); }
  }
};
function show(o) { const mine = new Set(Object.values(box.get('sent', {})).flatMap(x => x.ids)); rideBase.count = o?.rows.length ?? 0; lines = (o?.rows ?? []).filter(r => !mine.has(r.id)).map(r => ({ id: 'baza:' + r.id, points: r.points })); }

async function exchange() {
  const user = account.stored()?.userId; if (!user && !box.has('on')) return; if (!user) throw new Error('Zaloguj się w „Konto ekipy”, aby korzystać ze wspólnej bazy.');
  const crew = await account.with(api.crew); if (!crew && !box.has('on')) return; if (!crew) throw new Error('Dołącz do ekipy, aby korzystać ze wspólnej bazy.');
  // Rodzic i Widz nie korzystają z bazy, bo pokazuje, którędy ekipa jeździ.
  if (isGuest(crew.members.find(m => m.userId === user)?.role)) { await Files.remove(RIDES_CACHE); show(null); return; }
  const owner = `${user}:${crew.id}`, sent = saved(owner), save = () => box.set({ owner, sent }), here = new Set(Tracks.records().map(r => r.id));
  // Przejazd usunięty z telefonu znika też z bazy.
  for (const [id, x] of Object.entries(sent)) if (!here.has(id)) { if (x.ids.length) await account.with(s => api.forgetRides(s, x.ids)); delete sent[id]; save(); }
  if (!rideBase.on) return;
  const old = (await Files.get(RIDES_CACHE))?.data, ids = new Set(await account.with(s => api.rideIds(s, crew.id))), rows = old?.owner === owner ? old.rows.filter(r => ids.delete(r.id)) : [], missing = [...ids];
  for (let i = 0; i < missing.length; i += 100) rows.push(...await account.with(s => api.rides(s, missing.slice(i, i + 100))));
  const keep = async () => { const o = { owner, user, rows }; await Files.put(RIDES_CACHE, o).catch(() => { }); show(o); }; await keep();
  if (rideBase.told) for (const r of Tracks.records()) if (isRidden(r) && r.started >= box.get('since', 0) && !sent[r.id]?.done) {
    const all = await Tracks.points(r.id), ends = Tracks.meta(r.id)?.ends?.map(([lat, lon]) => ({ lat, lon })) ?? (all.length ? [all[0], all[all.length - 1]] : []), x = sent[r.id] ??= { ids: [] };
    for (const points of shareable(all, ends, rows.map(o => o.points)).map(l => simplify(l, 4)).flatMap(cut)) {
      if (!rideBase.on) return;
      const ride = { id: uuid(), points, lengthM: lineLength(points) }; if (ride.lengthM < 20) continue;
      // Identyfikator zapisujemy przed wysłaniem, żeby po zerwanym połączeniu dało się go jeszcze usunąć.
      x.ids.push(ride.id); save();
      try { await account.with(s => api.addRide(s, crew.id, ride)); rows.push(ride); } catch (e) { if (![400, 409, 413, 422].includes(e.status)) throw e; }
    }
    x.done = true; save();
  }
  await keep();
}
const cut = l => { const out = []; for (let i = 0; i < l.length - 1; i += 1499) out.push(l.slice(i, i + 1500)); return out; };
