// Stan mapy ekipy, publikowanie śladów i próby. Odpowiedniki: CrewMap.kt, Attempt.kt oraz logika TraceEditor.kt i TrackEditor.kt
import { configured, account, api, queue, CommunityError, SIGNED_OUT, CACHE, showFaces, isGuest, mayChat, PLACE, placeOf, parseCrewMap, parseLanes, parsePeaks, laneWith, trackKey, readTrack, writeTrack, photoKeyOf, instant } from './community.js';
import { prefs, Files, uuid } from './db.js';
import { Tracks } from './tracks.js';
import { distanceMeters, lineLength, RunTracker, RunPhase, angleDifference, bearingTo } from './geo.js';
import { changed, settings, distanceLabel, lapLabel } from './settings.js';
import { shrinkPhoto, spotLayers } from './spots.js';
import { AutoVisits } from './visits.js';

export const LOADING = 'LOADING', SIGNED = 'SIGNED_OUT', NO_CREW = 'NO_CREW', READY = 'READY';
const tracks = prefs('community_tracks'), lanePrefs = prefs('community_lanes');
let remote = [], remoteLanes = [], remotePeaks = new Map(), crewId = null, again = false;
const lines = new Map(), auto = new AutoVisits(), asked = new Map();
/** Ślad z telefonu; za pierwszym razem dopiero go wczytuje i zwraca null. */
function lineOf(p) { const key = trackKey(p), line = lines.get(key); if (!line && Date.now() - (asked.get(key) ?? 0) > 30000) { asked.set(key, Date.now()); crew.trails([p]); } return line ?? null; }
const local = text => new CommunityError(text, 'local');

/** Miejsca ekipy: ostatni pobrany stan jest dostępny bez zasięgu, zmiany czekają w kolejce. */
export const crew = {
  state: LOADING, places: [], lanes: [], /** Kto był na górkach: id → [{userId, nick, at, pending}]. */ peaks: new Map(), userId: null, /** Własny nick, podpowiadany w nazwie garażu. */ nick: '', admin: false, /** Własna ranga i zgoda na czat. */ role: 'member', chat: false, /** Osoby w ekipie oraz prośby i zgody na podgląd pozycji: {guest, rider, allowed}. */ members: [], watch: [], watchError: '', updatedAt: 0, busy: false, error: '',
  /** Wyniki zapisane w telefonie, których serwer jeszcze nie ma. */
  waiting: 0,
  /** Ślad zamieniany w miejsce: {record, type}. */ editing: null, /** Miejsce, którego ślad jest poprawiany. */ fixing: null, /** Karta do otwarcia po powrocie z jazdy. */ openPlace: null,
  bikeName: '', /** Ostatni błąd to tylko brak sieci. */ offline: false, fetching: false, saving: false, addingPhoto: false, /** Początek rysowania nowej drogi. */ drawingAt: null,
  /** Drogi, o których użytkownik sam wie, że wolno nimi jechać; nie trafia to na serwer. */
  allowed: new Set(lanePrefs.get('allowed', [])), /** Rośnie, gdy w telefonie mogły pojawić się nowe ślady. */ tracksReady: 0,

  /** Rodzic i Widz tylko oglądają; tego samego pilnuje serwer. */
  get guest() { return isGuest(crew.role); },
  get mayChat() { return mayChat(crew); },
  /** Prośby gości, na które właściciel telefonu jeszcze nie odpowiedział. */
  get asks() { return crew.watch.filter(w => w.rider === crew.userId && w.allowed === null).map(w => crew.members.find(m => m.userId === w.guest)).filter(Boolean); },
  /** Pobiera sam skład ekipy i zgody, bez całej mapy; action wykonuje najpierw. */
  async people(action) {
    const user = account.stored()?.userId; if (!configured || !user) return; crew.watchError = '';
    try { if (action) await account.with(action); crew.learn(await account.with(api.crew), user); } catch (e) { crew.watchError = e.message; } changed();
  },
  /** Skład pobrany gdzie indziej, żeby zmiana rangi była widoczna bez odświeżania mapy. */
  learn(c, user) { if (c && account.stored()?.userId === user && crew.userId === user && c.id === crewId) apply(c, user); },
  /** Pokazuje zapamiętaną mapę, a potem ją odświeża. */
  open: () => work(async () => { }),
  /** Po starcie aplikacji i powrocie zasięgu wysyła to, co czeka. */
  resume() { if (configured && !queue.isEmpty()) crew.open(); },
  /** Miejsce zmienia tylko autor albo admin; tego samego pilnuje serwer. */
  canChange: x => !crew.guest && (x.pending || crew.admin || !!x.authorId && x.authorId === crew.userId),
  waitingFor: p => !!crew.userId && queue.waitingFor(crew.userId, p.id),
  canRemovePhoto: p => !crew.guest && !!p.photo && (!p.photo.path || p.photo.userId === crew.userId || crew.canChange(p)),

  addLane(name, points, lengthM, ridden) {
    if (!member()) return;
    const lane = { id: uuid(), name: name.trim(), points, lengthM, authorId: crew.userId, author: crew.nick, checks: [], pending: true };
    queue.addLane({ user: crew.userId, crew: crewId, lane }); if (ridden) queue.addCheck({ lane: lane.id, user: crew.userId, nick: crew.nick, passable: true, at: Date.now() }); queued();
  },
  checkLane(lane, passable) { if (!crew.userId || crew.guest) return; queue.addCheck({ lane: lane.id, user: crew.userId, nick: crew.nick, passable, at: Date.now() }); queued(); },
  /** Droga przejechana według GPS; false, gdy użytkownik potwierdził ją już niedawno. */
  riddenLane(lane) { if (!crew.userId || crew.guest || lane.checks.some(c => c.userId === crew.userId && c.passable && Date.now() - c.at < 12 * 3600000)) return false; crew.checkLane(lane, true); return true; },
  allowLane(lane, on) { const s = new Set(crew.allowed); on ? s.add(lane.id) : s.delete(lane.id); crew.allowed = s; lanePrefs.set({ allowed: [...s] }); changed(); },
  deleteLane(lane, done) { if (lane.pending) { queue.cancelLane(lane.id); queued(); return done?.(); } work(s => api.deleteLane(s, lane.id), done); },
  async addSpot(type, name, description, at, done) {
    if (!member()) return;
    await queue.addPlace({ user: crew.userId, crew: crewId, nick: crew.nick, place: { id: uuid(), type, name: name.trim(), description: description.trim(), start: at, end: at, lengthM: 0, trackPath: null } }); queued(); done?.();
  },
  visit(p, at = Date.now()) { if (!crew.userId || crew.guest) return; queue.addResult({ user: crew.userId, place: p.id, type: p.type, at }); queued(); },
  visitPeak(id, at = Date.now()) { if (!member()) return; queue.addPeak({ user: crew.userId, nick: crew.nick, crew: crewId, peak: id, at }); queued(); },
  /** Zalicza to, do czego kierowca właśnie dojechał; zwraca komunikat albo ''. busy to miejsce trwającej próby, a take dostaje zaczęty przejazd. */
  autoVisit(f, busy, take) {
    if (!settings.autoVisits || crew.guest || crew.state !== READY || !crew.userId || !crewId) return '';
    const found = auto.update(f, { user: crew.userId, places: crew.places, peaks: spotLayers.peak, busy, line: lineOf, done: crew.waitingFor, donePeak: id => (crew.peaks.get(id) || []).some(v => v.userId === crew.userId) });
    return found.map(({ place, peak, at, ms, send, run, best }) => {
      if (run) { take(crew.userId, place, run, best); return `Start: ${place.name}`; }
      if (peak) { crew.visitPeak(peak.id, at); return `Zaliczone: ${peak.name}`; }
      if (!ms) { crew.visit(place, at); return `Zaliczone: ${place.name}`; }
      if (send) crew.submit({ userId: crew.userId, place }, at, ms); return `${place.name}: ${lapLabel(ms)}${send ? ', Twój rekord' : ''}`;
    }).join(' • ');
  },
  rate(p, stars, note, done) { if (!crew.userId || crew.guest) return; queue.addResult({ user: crew.userId, place: p.id, type: p.type, at: Date.now(), stars, note: note.trim() }); queued(); done?.(); },
  /** Zmniejsza zdjęcie i odkłada je do kolejki, więc działa też bez zasięgu. */
  async addPhoto(p, file) {
    if (!member() || crew.addingPhoto) return;
    crew.addingPhoto = true; crew.error = ''; changed();
    try { await queue.addPhoto({ user: crew.userId, crew: crewId, place: p.id, photo: uuid() }, await shrinkPhoto(file)); crew.addingPhoto = false; queued(); }
    catch { crew.addingPhoto = false; crew.error = 'Nie udało się odczytać zdjęcia.'; changed(); }
  },
  async removePhoto(p) { if (!p.photo) return; if (!p.photo.path) { await queue.cancelPhoto(p.photo.id); queued(); } else work(s => api.removePhoto(s, p.id, p.photo.path)); },
  /** Zdjęcie z telefonu, a za pierwszym razem z serwera; null, gdy nie ma zasięgu. */
  async photo(photo) {
    const key = photoKeyOf(photo.id); let data = (await Files.get(key))?.data;
    if (!data && photo.path) try { data = await account.with(s => api.downloadPhoto(s, photo.path)); await Files.put(key, data, data.byteLength); } catch { return null; }
    return data ? URL.createObjectURL(new Blob([data], { type: 'image/jpeg' })) : null;
  },
  edit: (p, name, description, done) => work(s => api.updatePlace(s, p.id, name.trim(), description.trim()), done),
  setLap: (p, who, ms, done) => work(s => api.setLap(s, p.id, who, ms), done),
  removeResult: (p, who, done) => work(s => api.removeResult(s, p.id, who), done),
  /** Obecny ślad miejsca, a gdy w telefonie jest nagranie, z którego powstał, to całe nagranie: {points, range:[a,b], record}. */
  async trackSource(p) {
    try {
      const shared = gpxTrack(await download(p)); if (shared.length < 2) throw local('Pobrany ślad jest uszkodzony.');
      for (const r of Tracks.records().filter(r => r.status === 'finished' || r.status === 'recovered')) { const all = await Tracks.points(r.id), range = findPart(all, shared); if (range) return { points: all, range, record: r }; }
      return { points: shared, range: [0, shared.length - 1], record: null };
    } catch (e) { crew.error = e.message; changed(); return null; }
  },
  /** Wysyła poprawiony ślad jako nowy plik i dopiero wtedy przełącza na niego miejsce. */
  fixTrack: (p, source, points, done) => work(async s => {
    const key = `${p.id}-${uuid().slice(0, 8)}`, path = `${crewId}/${key}.gpx`, gpx = Tracks.sharedGpx(points, p.name);
    await api.uploadTrack(s, path, gpx);
    try { await api.updateTrack(s, p.id, path, points[0], points[points.length - 1], lineLength(points), recountedLap(p, s.userId, source, points)); }
    catch (e) { if (e.status >= 400 && e.status < 500) await api.deleteTrack(s, path).catch(() => { }); throw e; }
    await writeTrack(key, gpx).catch(() => { });
    if (source.record && points.length === source.points.length && points.every((q, i) => q === source.points[i])) tracks.set({ [key]: source.record.id });
    if (p.trackPath) await api.deleteTrack(s, p.trackPath).catch(() => { });
  }, done),
  async delete(p, done) {
    if (p.pending) { await queue.cancel(p.id); queued(); return done?.(); }
    work(async s => { await api.deletePlace(s, p); if (p.trackPath) await api.deleteTrack(s, p.trackPath).catch(() => { }); if (p.photo?.path) await api.discardPhoto(s, p.photo.path).catch(() => { }); }, done);
  },
  /** Zapisuje fragment trasy jako miejsce i wysyła je, gdy jest zasięg. Własny przejazd od razu liczy się autorowi. */
  async publish(record, type, name, description, range, done) {
    if (!member() || crew.saving) return;
    crew.saving = true; crew.error = ''; changed(); const user = crew.userId, id = uuid(); let problem;
    try {
      const all = await Tracks.points(record.id), points = range ? all.slice(range[0], range[1] + 1) : all, length = lineLength(points);
      problem = publishProblem(type, points, length);
      if (!problem) {
        const gpx = Tracks.sharedGpx(points, name.trim());
        if (new Blob([gpx]).size > 10 * 1024 * 1024) problem = 'Ślad jest za duży, limit to 10 MB.';
        else {
          const flat = p => ({ lat: p.lat, lon: p.lon }), at = points[points.length - 1].time;
          await queue.addPlace({ user, crew: crewId, nick: crew.nick, place: { id, type, name: name.trim(), description: description.trim(), start: flat(points[0]), end: flat(points[points.length - 1]), lengthM: length, trackPath: `${crewId}/${id}.gpx` } }, gpx);
          if (points.length === all.length) tracks.set({ [id]: record.id });
          if (type === 'climb' && record.status === 'finished') queue.addResult({ user, place: id, type, at });
          const own = PLACE[type].timed ? ownTime(points, record.status) : null; if (own) queue.addResult({ user, place: id, type, at, ms: own, bike: crew.bikeName });
        }
      }
    } catch { problem = 'Nie udało się zapisać miejsca w telefonie.'; }
    crew.saving = false; if (problem) { crew.error = problem; changed(); } else { queued(); done?.(); }
  },
  /** Wynik najpierw trafia do telefonu, dopiero potem na serwer, więc brak zasięgu go nie kasuje. */
  submit(attempt, at, ms) { if (crew.guest) return; if (ms) auto.best.set(`${attempt.userId}:${attempt.place.id}`, ms); queue.addResult({ user: attempt.userId, place: attempt.place.id, type: attempt.place.type, at, ms, bike: crew.bikeName }); queued(); },
  /** Linie śladów, które są już w telefonie; uszkodzony plik nie psuje pozostałych. */
  async trails(shown) {
    const out = [];
    for (const place of shown) if (place.trackPath) {
      const key = trackKey(place); let line = lines.get(key);
      if (!line) { try { const gpx = await readTrack(key); if (gpx) line = gpxLine(gpx); } catch { } if (line?.length > 1) lines.set(key, line); }
      if (line?.length > 1) out.push({ place, line });
    }
    return out;
  },
  /** Zwraca id trasy w telefonie; ślad jest pobierany tylko raz dla danego motocykla. */
  fetchTrack: (p, bikeId, done) => p.trackPath && fetching(async () => {
    const key = trackKey(p), known = tracks.get(key); if (known && Tracks.records().some(r => r.id === known && r.bikeId === bikeId)) return known;
    const gpx = await download(p); let id; try { id = await Tracks.importText(gpx, bikeId, p.name); } catch { throw local('Pobrany ślad jest uszkodzony.'); }
    tracks.set({ [key]: id }); return id;
  }, done),
  /** Linia śladu do podejrzenia na mapie; nie dodaje trasy do zapisanych. */
  showTrack: (p, done) => fetching(async () => gpxLine(await download(p)), done)
};

const gpxTrack = gpx => { try { return Tracks.gpxTrack(gpx); } catch { throw local('Pobrany ślad jest uszkodzony.'); } };
const gpxLine = gpx => gpxTrack(gpx).map(p => ({ lat: p.lat, lon: p.lon }));
const member = () => { if (crew.userId && crewId && !crew.guest) return true; crew.error = crew.guest ? 'Rodzic i Widz tylko oglądają mapę ekipy.' : 'Najpierw dołącz do ekipy.'; changed(); return false; };
async function fetching(action, done) {
  if (crew.fetching) return; crew.fetching = true; crew.error = ''; changed(); let result;
  try { result = await action(); } catch (e) { crew.error = e instanceof CommunityError ? e.message : 'Nie udało się zapisać śladu.'; } finally { crew.fetching = false; changed(); }
  if (result !== undefined) done(result);
}
async function download(p) {
  const key = trackKey(p), saved = await readTrack(key); if (saved) return saved;
  const gpx = await account.with(s => api.downloadTrack(s, p.trackPath)); if (!gpx.includes('<trkpt')) throw new CommunityError('Ślad na serwerze jest uszkodzony.', 'bad_track');
  await writeTrack(key, gpx); return gpx;
}
function queued() { if (crew.userId) { crew.waiting = queue.count(crew.userId); merge(); } changed(); crew.open(); }
function merge() {
  const user = crew.userId, known = new Set(remoteLanes.map(l => l.id)), checks = new Map(queue.checks(user).map(c => [c.lane, c]));
  crew.lanes = [...queue.lanes(user).map(p => p.lane).filter(l => !known.has(l.id)), ...remoteLanes].map(l => { const c = checks.get(l.id); return c ? laneWith(l, { userId: c.user, nick: c.nick, passable: c.passable, at: c.at }) : l; });
  crew.peaks = new Map(remotePeaks); for (const p of queue.peaks(user)) { const l = crew.peaks.get(p.peak) || []; if (p.crew === crewId && !l.some(v => v.userId === user)) crew.peaks.set(p.peak, [...l, { userId: user, nick: p.nick, at: p.at, pending: true }]); }
  const sent = new Set(remote.map(p => p.id)), photos = new Map(queue.photos(user).map(p => [p.place, p]));
  crew.places = [...queue.places(user).filter(p => !sent.has(p.place.id)).map(p => placeOf({ ...p.place, authorId: p.user, author: p.nick, pending: true })), ...remote].map(p => { const f = photos.get(p.id); return f && !p.photo ? { ...p, photo: { id: f.photo, path: null, userId: user } } : p; });
}
function reset(state) { showFaces([]); remote = []; remoteLanes = []; remotePeaks = new Map(); crewId = null; Object.assign(crew, { state, places: [], lanes: [], peaks: new Map(), userId: null, admin: false, role: 'member', chat: false, members: [], watch: [], updatedAt: 0 }); }
function apply(c, user) { const me = c.members.find(m => m.userId === user); Object.assign(crew, { userId: user, admin: !!me?.admin, role: me?.role || 'member', chat: !!me?.chat, nick: me?.nick || '', members: c.members, watch: c.watch, state: READY }); }
function show(o) { showFaces(o.avatars); crewId = o.crew; remote = parseCrewMap(o); remoteLanes = parseLanes(o); remotePeaks = parsePeaks(o); Object.assign(crew, { userId: o.user, admin: !!o.admin, role: o.role || (o.admin ? 'admin' : 'member'), chat: !!o.chat, updatedAt: o.at || 0, nick: o.nick || '', state: READY }); merge(); changed(); }
async function loadCrew() {
  const s = account.stored(); if (!s) return false;
  const c = await account.with(api.crew);
  if (!c) { await Files.remove(CACHE); reset(NO_CREW); return false; }
  if (crewId && crewId !== c.id) { remote = []; remoteLanes = []; remotePeaks = new Map(); crew.places = []; crew.lanes = []; crew.peaks = new Map(); }
  crewId = c.id; apply(c, s.userId);
  return true;
}
async function work(action, done) {
  if (!configured) { reset(SIGNED); changed(); return; }
  if (crew.busy) { again = true; return; }
  crew.busy = true; crew.error = ''; crew.offline = false; again = false; changed(); let completed = false, flushed = false;
  try {
    const stored = account.stored(); if (!stored) { reset(SIGNED); return; }
    if (crew.userId !== stored.userId) { reset(LOADING); const o = (await Files.get(CACHE))?.data; if (o && o.user === stored.userId && o.crew) show(o); }
    if (!crewId && !await loadCrew()) return;
    await account.with(action); completed = true;
    const rejected = await queue.flush(); flushed = !rejected;
    if (await loadCrew()) { const o = { ...await account.with(s => api.crewMap(s, crewId)), user: crew.userId, crew: crewId, admin: crew.admin, role: crew.role, chat: crew.chat, nick: crew.nick, at: Date.now() }; await Files.put(CACHE, o).catch(() => { }); show(o); }
    if (rejected) crew.error = `Nie wysłano. ${rejected}`;
  } catch (e) {
    if (e.code === SIGNED_OUT) reset(SIGNED);
    crew.error = e instanceof CommunityError ? e.message : 'Nie udało się zapisać danych w telefonie.'; crew.offline = e.code === 'offline';
  } finally {
    crew.waiting = crew.userId ? queue.count(crew.userId) : 0; crew.busy = false; if (completed) done?.(); changed();
    if (flushed && (crew.waiting > 0 || again)) crew.open(); else if (flushed) prefetch();
  }
}
/** Ślady pobierane z wyprzedzeniem, żeby w lesie bez zasięgu dało się wystartować. */
async function prefetch() {
  await queue.trimPhotos(new Set(remote.flatMap(p => p.photo ? [p.photo.id] : []))).catch(() => { });
  try { let n = 0; for (const p of remote) if (p.trackPath && n < 60 && !await readTrack(trackKey(p))) { n++; await download(p); } } catch { }
  crew.tracksReady++; changed();
}

/** Powód, dla którego śladu nie można opublikować, albo null. */
export const publishProblem = (type, route, length) => route.length < 2 || length < 20 ? 'Ślad jest za krótki.' : type !== 'route' && length > 200000 ? 'Miejsce może mieć najwyżej 200 km. Udostępnij je jako trasę.'
  : type === 'track' && distanceMeters(route[0], route[route.length - 1]) > 50 ? 'Pętla musi kończyć się tam, gdzie się zaczyna (do 50 m). Wybierz próbę czasową albo trasę.' : null;
/** Bez postoju przed startem i po zatrzymaniu; dla pętli koniec wypada tam, gdzie ślad wraca do początku. */
export function suggestedRange(points, type) {
  const last = points.length - 1; if (points.length < 3) return [0, Math.max(0, last)];
  const moved = points.findIndex(p => distanceMeters(p, points[0]) > 5), from = moved < 1 ? 0 : moved - 1;
  if (type === 'track') {
    const total = lineLength(points); let along = 0, best = last, distance = Infinity;
    for (let i = from + 1; i <= last; i++) { along += distanceMeters(points[i - 1], points[i]); const d = distanceMeters(points[i], points[from]); if (along > total / 2 && d < distance) { best = i; distance = d; } }
    if (distance <= 50) return [from, best];
  }
  let to = last; while (to >= 0 && distanceMeters(points[to], points[last]) <= 5) to--; to = to < 0 ? last : to + 1;
  return to > from ? [from, to] : [0, last];
}
/** Czas nadaje się do rankingu tylko przy gęstym zapisie, takim jak w trybie nagrywania miejsca. */
export function ownTime(points, status) {
  if (status !== 'finished' || points.length < 3) return null;
  for (let i = 1; i < points.length; i++) { const d = points[i].time - points[i - 1].time; if (d < 1 || d > 2500) return null; }
  const ms = points[points.length - 1].time - points[0].time; return ms >= 1000 && ms <= 86400000 ? Math.round(ms) : null;
}
/** Położenie śladu ekipy w dłuższym nagraniu albo null. */
export function findPart(all, part) {
  if (!part.length) return null;
  for (let i = 0; i <= all.length - part.length; i++) { let k = 0; while (k < part.length && all[i + k].lat === part[k].lat && all[i + k].lon === part[k].lon) k++; if (k === part.length) return [i, i + part.length - 1]; }
  return null;
}
/** Własny czas na nowo z nagrania, o ile wynik w rankingu pochodzi właśnie z niego. */
export function recountedLap(place, user, source, track) {
  const lap = place.laps.find(l => l.userId === user), all = source.points; if (!source.record || !lap || !PLACE[place.type].timed || !track.length) return null;
  const at = instant(lap.at); if (at < all[0].time || at > all[all.length - 1].time) return null;
  return ownTime(all.filter(p => p.time >= track[0].time && p.time <= track[track.length - 1].time), source.record.status);
}
/** Czas wpisany jako „1:23,4” albo „83,4”; null, gdy to nie jest poprawny czas. */
export function parseLap(text) {
  const m = /^(?:(\d{1,4}):)?(\d{1,5})(?:[.,](\d{1,3}))?$/.exec(text.trim()); if (!m || m[1] && +m[2] > 59) return null;
  const ms = (+(m[1] || 0) * 60 + +m[2]) * 1000 + +(m[3] || '').padEnd(3, '0'); return ms >= 1000 && ms <= 86400000 ? ms : null;
}

export const LIMITS = [{ id: 'NONE', label: 'Bez limitu', ms: 0 }, { id: 'MIN15', label: '15 minut', ms: 900000 }, { id: 'MIN20', label: '20 minut', ms: 1200000 }, { id: 'ONE', label: 'Jeden przejazd', ms: 0 }];
/** Trwająca próba na miejscu ekipy. */
export class Attempt {
  /** started to przejazd, który zaczął się sam po wjechaniu na start; taka próba kończy się po odjechaniu od śladu. */
  constructor(userId, place, route, limit, ownBest, started) { Object.assign(this, { userId, place, limit, ownBest, laps: [], phase: RunPhase.TO_START, notice: '', progress: 0, missed: null, over: false }); this.auto = !!started; this.tracker = started ?? new RunTracker(route, place.type); this.first = 0; this.gps = 0; this.received = 0; }
  get best() { return this.laps.length ? Math.min(...this.laps) : null; }
  get record() { return this.best !== null && (this.ownBest == null || this.best < this.ownBest); }
  runningMs() { return this.phase === RunPhase.RUNNING && this.gps > 0 ? Math.max(0, this.gps - this.tracker.startedAt + performance.now() - this.received) : 0; }
  left(p) { return this.auto && (this.tracker.geometry.match(p)?.distance ?? Infinity) > 100; }
  /** Zwraca {event, send}, gdzie send mówi, czy wynik trzeba wysłać, albo null. */
  update(fix) {
    if (this.over) return null;
    this.gps = fix.time; this.received = performance.now();
    const t = this.tracker, event = t.update(fix.pos, fix.time, fix.accuracy); this.phase = t.phase; this.progress = t.progress; this.missed = t.missed;
    if (!this.first && this.phase === RunPhase.RUNNING) this.first = t.startedAt;
    let send = false;
    if (event?.type === 'finished') {
      if (PLACE[this.place.type].timed) {
        const known = [this.ownBest, this.best].filter(v => v != null); send = !known.length || event.ms < Math.min(...known);
        this.laps.push(event.ms); this.notice = `Ostatni: ${lapLabel(event.ms)}`; this.over = this.limit.id === 'ONE' || this.limit.ms > 0 && event.at - this.first >= this.limit.ms;
      } else { send = true; this.over = true; }
    } else if (event?.type === 'rejected') this.notice = event.reason; else if (event) this.notice = '';
    return event ? { event, send } : null;
  }
  /** Komunikat paska nawigacji: {icon, arrow, title, detail, warning}. */
  message(fix, heading) {
    const climb = this.place.type === 'climb', say = (icon, arrow, title, detail, warning = false) => ({ icon, arrow, title, detail, warning });
    if (this.over) return say('flag', 0, climb ? 'Podjazd zaliczony!' : 'Koniec treningu', this.place.name);
    if (!fix) return say('center', 0, 'Czekam na GPS', this.place.name);
    if (fix.accuracy > 25) return say('center', 0, 'Za słaby GPS', 'Potrzebna dokładność do 25 m', true);
    const target = this.tracker.target, arrow = angleDifference(heading ?? 0, bearingTo(fix.pos, target)), away = distanceMeters(fix.pos, target);
    if (this.phase === RunPhase.TO_START && this.tracker.pastStart(fix.pos)) return say('navigation', arrow, 'Cofnij się przed start', 'Stoisz za linią, a czas rusza dopiero po jej przejechaniu', true);
    if (this.phase === RunPhase.TO_START) return say('navigation', arrow, `Do startu ${distanceLabel(away)}`, climb ? 'Podjedź na dół, zaliczanie włączy się samo' : 'Czas ruszy po przejechaniu linii startu');
    if (this.missed != null) return say('navigation', arrow, 'Ominięty fragment', `Wróć ${distanceLabel(away)} do śladu`, true);
    return say('navigation', arrow, climb ? 'Jedź na szczyt' : 'Jedziesz na czas', 'Do końca trzymaj się śladu');
  }
}
