// Pozycja, nagranie, wczytana trasa i nawigacja. Odpowiedniki: RideState.kt i TripTrackingService.kt
import { prefs } from './db.js';
import { Tracks, RideClock } from './tracks.js';
import { ask } from './tiles.js';
import { rideBase, riddenLines, isRidden, closeMemory, correctConfirmed, MEMORY, LIVE, CONFIRMED } from './rides.js';
import { simplify } from './router.js';
import { changed, toast, settings, OFF, VIBRATION_LEVELS, distanceLabel, durationLabel, lapLabel } from './settings.js';
import { distanceMeters, lineLength, RouteGeometry, RouteNavigator, NavPhase, shouldReverse, MAX_VIA, insertStop, addStroke, remainingVia, viaText, parseVia, everyMeters, LaneWatch, slackMeters, mergeStroke, farthest, cleanStroke, unhook, straighten, alignLine, pos, riddenPieces } from './geo.js';
import { lanePaths, PLACE } from './community.js';
import { Attempt, LIMITS, crew, READY } from './crew.js';
import { engineRuns } from './garage.js';
import { signal, onPosition, useGps, useCompass, askGps, askMotion, gps, motion, keepAwake, VibrationMeter } from './sensors.js';
import { shareFile } from './ui.js';

export const PIN_RADIUS = 20;
/** Od tej prędkości (ok. 5 km/h) kierunek z GPS jest wiarygodny. */
const MOVING = 1.4, NEARBY = 2000;
const store = prefs('trip_service'), shakes = prefs('engine_vibration'), cache = new Map(), shapes = new WeakMap();
const flat = p => ({ lat: p.lat, lon: p.lon });
const geometry = points => { let g = shapes.get(points); if (!g) shapes.set(points, g = new RouteGeometry(points)); return g; };
const savedPin = () => { const name = store.get('pinName'), pos = { lat: parseFloat(store.get('pinLat')), lon: parseFloat(store.get('pinLon')) }; return name != null && Number.isFinite(pos.lat) && Number.isFinite(pos.lon) ? { pos, name } : null; };
let moving = false, lastAlong = 0, offSince = 0, rerouted = 0, plan = null, viaPast = [], forced = null, nearKey = '', lastPoint = null, hiddenAt = 0, starting = false;
/** Nazwa trasy narysowanej bez wskazania celu; jej celem jest koniec ostatniej kreski. */
const DRAWN = 'Narysowana trasa', own = new Map(); let guideRun = null, /** Końce ostatnich prostych; od nich zaczyna się następna. */ corners = []; let strokes = Promise.resolve(), pace = 0, paceTime = 0;
/** Ostatnio potwierdzona trasa. */
let confirmed = null, /** Przebiegi sprzed poprawek potwierdzonych tras. */ edits = [], /** Potwierdzone trasy z dozwolonym odchyleniem: [{shape, slack}]. */ loose = []; const shapeKey = l => [l.length, l[0].lat, l[0].lon, l[l.length - 1].lat, l[l.length - 1].lon].join();
const watch = new LaneWatch();
const LONG = [0, 180], ALARM = [0, 350, 150, 350];

/**
 * Stan ekranu trasy: pozycja, nagranie, wczytana trasa i nawigacja to osobne dane,
 * dzięki czemu można nagrywać przejazd i jednocześnie jechać po zapisanej trasie.
 */
export const ride = {
  bikeId: 0, active: false, fix: null, heading: null, recordingId: store.get('trackId') || null, paused: RideClock.paused(), trail: [], trailDistance: 0,
  saved: [], loaded: null, loadedPoints: [], loadedPois: [], recordingPois: [], /** [{record, distance, points}] */ nearby: [], nearbyLines: [],
  /** Ślady widocznych miejsc ekipy: [{place, line}]. */ crewTrails: [],
  /** Aktywna nawigacja: {record, reverse, points, navigator}. */ nav: null, navStatus: null, pin: savedPin(), pinReached: false,
  /** Podgląd wyliczonej trasy {target, route, problem, via}, zanim kierowca ruszy. */ terrain: null, /** Punkty pośrednie i narysowane odcinki. */ via: [], /** Cel, do którego trwa liczenie trasy. */ planning: null,
  /** Obiekty, do których układa się linia prosta, i uwaga, gdy ich nie ma. */ guides: [], guideNote: '',
  /** Trwa rysowanie: mapa stoi w miejscu, także podczas prowadzenia. */ drawing: false, /** Kreska jest właśnie dopasowywana do dróg. */ snapping: false, /** Poprzednie wersje trasy, po której trwa jazda. */ navPast: [], /** Przejechane odcinki w okolicy. */ ridden: [], /** Potwierdzone trasy w okolicy. */ approved: [],
  legalRoutes: store.get('legalRoutes', true), attempt: null, draft: PLACE[store.get('draftType')] ? store.get('draftType') : null,
  follow: true, centerRequest: 0, fitRequest: 0, importing: false, layer: store.get('satellite', false) ? 'SATELLITE' : 'MAP', fullscreen: false, zoomOffset: 0,
  lanes: [], allowed: new Set(),
  /** Wynik przejazdu, czas pracy silnika i przejechana droga ekipy; ustawia je aplikacja. */ onResult() { }, onEngine() { }, onLane: () => false,

  /** Trwa prowadzenie: po trasie albo do pinezki. */
  get guided() { return !!(ride.nav || ride.pin || ride.attempt); },
  get elapsed() { return ride.recordingId ? RideClock.elapsed() : 0; },
  get route() { return ride.nav?.points || ride.terrain?.route?.points || ride.loadedPoints; },
  get planTarget() { const r = ride.loaded, p = ride.loadedPoints; return ride.planning || ride.terrain?.target || (r?.status === 'planned' && !ride.guided && p.length ? { pos: p[p.length - 1], name: r.name } : null); },
  /** Wczytana potwierdzona trasa, którą kreska poprawia od razu, bez planera. */
  get editing() { return !ride.guided && !ride.planning && !ride.terrain && ride.loaded?.status === CONFIRMED ? ride.loaded : null; },
  get canUndoVia() { return ride.editing ? edits.some(e => e.id === ride.editing.id) : ride.guided ? ride.navPast.length > 0 : viaPast.length > 0 || ride.via.length > 0; },
  /** Ile metrów zostało do celu; null, gdy nie ma celu albo pozycji. */
  get toGoal() { return ride.nav ? ride.navStatus?.toGoal ?? ride.nav.navigator.geometry.total : ride.pin && ride.fix ? distanceMeters(ride.fix.pos, ride.pin.pos) : null; },
  /** Szacowany czas do celu w minutach, po minucie jazdy z tą prędkością. */
  get minutesLeft() { const left = ride.toGoal; return left != null && paceTime >= 60 && pace > 0 ? Math.max(1, Math.round(left / pace / 60)) : null; },
  /** Trasa z narysowanym odcinkiem, którą można potwierdzić: 'new', 'saved' albo '' (nie ma czego). */
  get confirmable() { const p = ride.route; return ride.pin || ride.attempt || ride.planning || ride.snapping || p.length < 2 || !ride.via.some(s => s.length > 1) ? '' : confirmed?.key === shapeKey(p) && ride.saved.some(r => r.id === confirmed.id) ? 'saved' : 'new'; },
  /** Zapisuje całą trasę jako drogę, z której planer korzysta od tej chwili sam. */
  async confirmRoute(name, slack = 0) {
    const points = ride.route; if (ride.confirmable !== 'new') return;
    const now = Date.now(), id = await Tracks.store(ride.bikeId, points.map((p, i) => ({ lat: p.lat, lon: p.lon, alt: 0, speed: 0, time: now + i })), [], 0, CONFIRMED, name.trim() || 'Potwierdzona trasa');
    await Tracks.saveMeta({ ...Tracks.meta(id), slack }); if (ride.nav) loose = await looseRoads();
    confirmed = { id, key: shapeKey(points) }; ride.saved = Tracks.records().filter(r => r.bikeId === ride.bikeId && r.id !== ride.recordingId);
    ownKey = nearKey = ''; await updateNearby(); changed(); toast('Zapisano. Planer zna już tę drogę.');
  },
  setDrawing(on) { if (ride.drawing === on) return; ride.drawing = on; if (on) { ride.follow = false; ride.fullscreen = false; } else if (ride.guided) { ride.follow = true; ride.centerRequest++; } changed(); },
  turnMap() { settings.northUp = !settings.northUp; toast(settings.northUp ? 'Północ u góry' : 'Kierunek jazdy u góry'); },

  setDraft(type) { ride.draft = type; store.set({ draftType: type }); changed(); },
  toggleLayer() { ride.layer = ride.layer === 'MAP' ? 'SATELLITE' : 'MAP'; store.set({ satellite: ride.layer === 'SATELLITE' }); changed(); },
  center() { if (!ride.fix && !ride.trail.length) { if (gps.denied) askGps(); toast('Czekam na sygnał GPS'); } else { ride.follow = true; ride.centerRequest++; changed(); } },
  setFollow(on) { if (ride.follow !== on) { ride.follow = on; changed(); } },
  /** Mapa powstaje od nowa przy każdym wejściu, więc bez tego po przesunięciu palcem wracałaby do widoku całej Polski. */
  resumeView() { if (ride.follow) return; if (ride.guided || ride.loadedPoints.length < 2 && !ride.terrain?.route) { ride.follow = true; ride.centerRequest++; } else ride.fitRequest++; },
  /** Ręczna zmiana zbliżenia w czasie prowadzenia. */
  zoom(step) { ride.zoomOffset = Math.max(-3, Math.min(1.5, ride.zoomOffset + step)); changed(); },

  /** Prowadzi do drogi, którą ktoś chce sprawdzić; planer użyje jej, choć nikt jej jeszcze nie potwierdził. */
  planLane(lane) {
    const from = ride.fix?.pos; if (!from) return toast('Czekam na sygnał GPS');
    const p = lane.points, line = distanceMeters(from, p[0]) <= distanceMeters(from, p[p.length - 1]) ? p : [...p].reverse(), dense = everyMeters(line, 15), end = line[line.length - 1];
    forced = [end, lane.id]; ride.planTo(end, lane.name, [line[0], dense[Math.trunc(dense.length / 2)]].filter(q => distanceMeters(q, from) > 30).map(q => [q]), true);
  },

  /** Zwraca '' po starcie nagrywania albo powód, dla którego jeszcze się nie da. */
  async startRecording() {
    const f = ride.fix; if (!f || Date.now() - f.time > 15000) return 'nofix';
    if (ride.recordingId) return '';
    const p = { ...f.pos, alt: f.alt, speed: f.speed, time: f.time }, id = await Tracks.create(ride.bikeId, p);
    RideClock.start(id); shakes.clear(); lastPoint = p;
    Object.assign(ride, { recordingId: id, paused: false, trail: [f.pos], trailDistance: 0, recordingPois: [], follow: true, centerRequest: ride.centerRequest + 1 }); sync(); return '';
  },
  /** Zaczyna nagrywanie po dotknięciu: prosi o zgody i do 20 s czeka na GPS. */
  async record() {
    if (starting || ride.recordingId) return; starting = true;
    try {
      if (settings.vibration && settings.mthMode !== OFF) askMotion();
      askGps();
      for (let i = 0; i < 20; i++) {
        if (gps.denied) return toast('Bez zgody na lokalizację nie można nagrywać trasy', true);
        if (!await ride.startRecording()) return; if (!i) toast('Czekam na sygnał GPS…'); await new Promise(ok => setTimeout(ok, 1000));
      }
      toast('Brak sygnału GPS. Spróbuj na otwartej przestrzeni.', true);
    } catch { toast('Nie udało się uruchomić nagrywania', true); } finally { starting = false; sync(); }
  },
  get starting() { return starting; },
  /** Czy ktoś poza trasą potrzebuje pozycji, np. udostępnianie jej ekipie. */
  needsGps: () => false, sync: () => sync(),
  pause() { RideClock.pause(); ride.paused = true; sync(); },
  resume() { RideClock.resume(); ride.paused = false; if (motion.needsAsk && settings.vibration) askMotion(); sync(); },
  /** Kończy nagranie i zwraca jego id, aby ekran mógł zapytać o nazwę. */
  async stopRecording(countMth = true) {
    const id = ride.recordingId; if (!id) return null;
    const time = RideClock.elapsed(), pauses = RideClock.pauses(), shaken = shakes.get(id, []);
    await writing; RideClock.clear(); shakes.clear(); cache.delete(id);
    Object.assign(ride, { recordingId: null, paused: false, trail: [], trailDistance: 0, recordingPois: [] }); sync();
    await Tracks.finish(id, time); if (countMth) await countEngine(id, Date.now(), pauses, shaken); own.delete(id); await learnFrom(id); await ride.refresh(); rideBase.sync(true); return id;
  },
  /** Czy nowe jazdy trafiają do wspólnej bazy ekipy. */
  get sharing() { return rideBase.on && rideBase.told && crew.state === READY; },
  /** Ile metrów śladu biegnie możliwie bez prawa wjazdu; null, gdy nie da się tego sprawdzić. */
  closedMeters(points) { const lines = riddenPieces(points).map(l => simplify(l, 4)); return lines.length ? ask('closed', { lines, lanes: lanePaths(ride.lanes, ride.allowed, null) }).catch(() => null) : Promise.resolve(0); },
  /** Ile km dróg zapamiętała nawigacja. */
  get memoryKm() { return Tracks.records().filter(r => r.status === MEMORY).reduce((n, r) => n + r.distanceKm, 0); },
  async forgetMemory() { for (const r of Tracks.records()) if (r.status === MEMORY) { await Tracks.delete(r.id); own.delete(r.id); } ownKey = ''; await updateNearby(); changed(); rideBase.sync(true); },
  async addPoi(type, title, note, mth) {
    const id = ride.recordingId, p = ride.fix?.pos || ride.trail[ride.trail.length - 1]; if (!id) return; if (!p) return toast('Brak pozycji GPS');
    await Tracks.addPoi(id, { lat: p.lat, lon: p.lon, time: Date.now(), mth, type, title: title.trim() || type, note }); ride.recordingPois = await Tracks.pois(id); toast('Dodano punkt');
  },

  async show(record) { ride.cancelPlan(); if (ride.guided) ride.stopNavigation(); await load(record); ride.follow = false; ride.fitRequest++; changed(); },
  unload() { Object.assign(ride, { loaded: null, loadedPoints: [], loadedPois: [], via: [] }); store.set({ loadedTrackId: null }); changed(); },
  async rename(id, name) { await Tracks.rename(id, name); await ride.refresh(); },
  async delete(id) { if (ride.nav?.record.id === id) ride.stopNavigation(); if (ride.loaded?.id === id) ride.unload(); cache.delete(id); toast(await Tracks.delete(id) ? 'Usunięto trasę' : 'Nie udało się usunąć trasy'); own.delete(id); await ride.refresh(); rideBase.sync(true); },
  async export(id) {
    try { const r = Tracks.meta(id), name = (r?.name || `trasa-${new Date(r?.started || Date.now()).toISOString().slice(0, 10)}`).replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60); await shareFile(new Blob([await Tracks.gpx(id)], { type: 'application/gpx+xml' }), `${name}.gpx`); } catch { toast('Nie udało się wyeksportować trasy'); }
  },
  async import(file) {
    ride.importing = true; changed();
    try { const id = await Tracks.importText(await file.text(), ride.bikeId); await ride.refresh(); const r = ride.saved.find(r => r.id === id); if (r) await ride.show(r); toast('Zaimportowano trasę'); }
    catch (e) { toast(e.message || 'Nie udało się zaimportować trasy', true); } finally { ride.importing = false; changed(); }
  },
  async pointsOf(id) { let p = cache.get(id); if (!p) { p = (await Tracks.points(id)).map(flat); cache.set(id, p); if (cache.size > 40) cache.delete(cache.keys().next().value); } return p; },
  distanceTo(points, start) { const p = ride.fix?.pos; if (!p || !points.length) return null; return start ? distanceMeters(p, points[0]) : geometry(points).match(p)?.distance ?? null; },
  suggestReverse: points => ride.fix ? shouldReverse(geometry(points), ride.fix.pos, ride.heading) : false,

  async startNavigation(record, reverse, fromStart) {
    const all = await ride.pointsOf(record.id), points = reverse ? [...all].reverse() : all, shape = new RouteGeometry(points);
    if (!shape.navigable) return toast('Ta trasa jest za krótka do nawigacji');
    ride.cancelPlan(); ride.stopNavigation(); await load(record); lastAlong = 0;
    loose = await looseRoads(); ride.nav = { record, reverse, points, navigator: new RouteNavigator(shape, fromStart) }; ride.navStatus = null;
    store.set({ navTrackId: record.id, navReverse: reverse, navFromStart: fromStart, navAlong: null }); begin();
  },
  /** Dołączenie jednym dotknięciem: najbliższy punkt i kierunek zgodny z jazdą. */
  join: n => ride.navigateTo(n.record, ride.suggestReverse(n.points), false),
  stopNavigation() { Object.assign(ride, { nav: null, navStatus: null, pin: null, pinReached: false, attempt: null, zoomOffset: 0, navPast: [] }); pace = paceTime = 0; store.set({ navTrackId: null, navAlong: null, pinName: null, pinLat: null, pinLon: null }); sync(); },
  /** Jazda po zapisanym śladzie z dojazdem wyznaczonym po drogach; gdy się nie uda, zostaje dojazd w linii prostej. */
  async navigateTo(record, reverse, fromStart) {
    const all = await ride.pointsOf(record.id), points = reverse ? [...all].reverse() : all, shape = new RouteGeometry(points), from = ride.fix?.pos; if (!from || !shape.navigable) return ride.startNavigation(record, reverse, fromStart);
    const at = fromStart ? 0 : new RouteNavigator(shape, false).joinMatch(from, moving ? ride.heading : null)?.along ?? 0, start = shape.at(at); if (distanceMeters(from, start) <= 60) return ride.startNavigation(record, reverse, fromStart);
    const rest = restOf(points, shape, at), name = record.name || 'Zapisana trasa'; ride.cancelPlan(); ride.stopNavigation(); ride.unload(); ride.planning = { pos: rest[rest.length - 1], name }; changed();
    const mine = plan = {}, [route, problem] = await compute(from, start, []); if (plan !== mine) return; plan = null; ride.planning = null;
    if (!route) { await ride.startNavigation(record, reverse, fromStart); return toast(`Dojazd w linii prostej. ${problem}`, true); }
    await drive([...route.points, ...rest], name, [rest]); if (route.bannedM >= 1) toast(`Uwaga: ${distanceLabel(route.bannedM)} dojazdu bez prawa wjazdu`, true);
  },
  startAttempt: async (userId, place, record, limit, ownBest) => {
    const points = await ride.pointsOf(record.id); if (!new RouteGeometry(points).navigable) return toast('Ślad jest za krótki');
    ride.cancelPlan(); ride.stopNavigation(); await load(record); ride.attempt = new Attempt(userId, place, points, limit, ownBest); begin();
  },
  /** Próba prosto ze szlaku na mapie; ślad jest już w telefonie. */
  startRun(userId, { place, line }) {
    if (!new RouteGeometry(line).navigable) return toast('Ślad jest za krótki');
    ride.cancelPlan(); ride.stopNavigation(); ride.unload(); ride.attempt = new Attempt(userId, place, line, LIMITS[PLACE[place.type].timed ? 0 : 3], place.laps.find(l => l.userId === userId)?.ms ?? null); begin();
  },
  startPin(pos, name) { ride.cancelPlan(); ride.stopNavigation(); ride.unload(); ride.pin = { pos, name }; store.set({ pinName: name, pinLat: String(pos.lat), pinLon: String(pos.lon) }); begin(); },

  planTo(pos, name, through = [], fit = false) {
    const from = ride.fix?.pos; if (!from) return toast('Czekam na sygnał GPS');
    const refit = fit || !through.length && !ride.via.length; ride.cancelPlan(); ride.stopNavigation(); ride.unload(); Object.assign(ride, { planning: { pos, name }, via: through, follow: false }); changed();
    const mine = plan = {};
    compute(from, pos, through).then(([route, problem]) => { if (plan !== mine) return; plan = null; ride.terrain = { target: { pos, name }, route, problem, via: through }; ride.planning = null; if (route && refit) { ride.follow = false; ride.fitRequest++; } changed(); });
  },
  /** Wstawia punkt tam, gdzie najmniej wydłuża drogę, więc kolejność dodawania nie ma znaczenia. */
  guideThrough(p) {
    if (ride.guided) return ride.detour(p); const target = ride.planTarget, from = ride.fix?.pos; if (!target) return; if (!from) return toast('Czekam na sygnał GPS');
    if (ride.via.length >= MAX_VIA) return toast(`Trasa ma już ${MAX_VIA} punktów pośrednich`); changeVia(insertStop(from, ride.via, target.pos, [p]));
  },
  /** Cel jazdy, do którego można pojechać inną drogą; zapisany szlak ma swój przebieg, więc zmienia go tylko kreska. */
  get detourTarget() { const s = ride.nav; return ride.attempt ? null : ride.pin ?? (s?.record.status === 'planned' ? { pos: s.points[s.points.length - 1], name: s.record.name } : null); },
  /** W czasie jazdy kieruje przez wskazane miejsce do tego samego celu; zmianę można cofnąć. */
  detour: p => (strokes = strokes.then(async () => {
    const target = ride.detourTarget, session = ride.nav, from = ride.fix?.pos; if (!target) return; if (!from) return toast('Czekam na sygnał GPS');
    const along = session?.navigator.phase === NavPhase.APPROACH ? session.navigator.joinMatch(from, null)?.along ?? 0 : lastAlong, before = session ? remainingVia(ride.via, session.navigator.geometry, along, from) : [];
    if (before.length >= MAX_VIA) return toast(`Trasa ma już ${MAX_VIA} punktów pośrednich`); await redrive(from, flat(target.pos), insertStop(from, before, target.pos, [p]));
  }).catch(() => toast('Nie udało się zmienić trasy'))),
  /**
   * Prowadzi po kresce narysowanej na mapie; reach to dokładność palca w metrach. Bez celu trasa kończy się tam, gdzie kreska,
   * a podczas jazdy zmienia trwającą trasę. Kreski idą po kolei, bo dopasowanie do dróg trwa chwilę.
   * straight to linia prosta: biegnie dokładnie tak, jak ją ułożono. Gęste punkty zostawiają jej resztę po przejechaniu początku.
   */
  guideAlong: (raw, reach, straight = false) => (strokes = strokes.then(async () => {
    if (straight) corners = [...corners.slice(-10), ...raw];
    const stroke = straight ? everyMeters(raw, 25) : cleanStroke(raw, reach); if (ride.editing) return editConfirmed(ride.editing, stroke, reach, straight);
    const from = ride.fix?.pos; if (!from) return toast('Czekam na sygnał GPS'); if (ride.attempt) return;
    const session = ride.nav, pin = ride.pin, target = ride.planTarget, free = !session && !pin && (!target || target.name === DRAWN);
    const shown = pin ? [] : session ? session.points : ride.terrain?.route?.points ?? (target && ride.loaded?.status === 'planned' ? ride.loadedPoints : []);
    const [line, exact] = straight ? [stroke, true] : await snapStroke(stroke, reach, [from, ...target ? [target.pos] : []], shown); if (ride.nav !== session || ride.pin !== pin || ride.attempt) return;
    const to = session ? session.points[session.points.length - 1] : pin?.pos ?? (free ? null : ride.planTarget?.pos); if (!to && !free) return;
    const along = session?.navigator.phase === NavPhase.APPROACH ? session.navigator.joinMatch(from, null)?.along ?? 0 : lastAlong;
    const before = session ? session.record.status === 'planned' ? remainingVia(ride.via, session.navigator.geometry, along, from) : [restOf(session.points, session.navigator.geometry, along)] : pin ? [] : ride.via;
    const visible = shown.length > 1 ? shown : before.length ? [from, ...before.flat(), ...to ? [to] : []] : [];
    const next = mergeStroke(visible, before, line, reach, { free, exact, keep: straight }) ?? addStroke(from, before, to, line, reach, exact); if (!next) return toast('Kreska jest za krótka');
    if (next.length > MAX_VIA) return toast(`Trasa ma już ${MAX_VIA} punktów i odcinków`);
    if (!session && !pin) return free && !target ? ride.planTo(endOf(next), DRAWN, next) : changeVia(next);
    await redrive(from, to, next);
  }).catch(() => toast('Nie udało się dodać kreski'))),
  /** Układa linię prostą między dwoma miejscami na mapie. */
  straight: (a, b, reach) => { const ends = ride.editing ? [ride.loadedPoints] : ride.via.filter(s => s.length > 1), line = new RouteGeometry(ride.route), used = corners.filter(p => line.match(p)?.distance < 2); return alignLine(a, b, { reach, align: settings.alignLine, guides: ride.guides, route: ride.route, knots: [...used, ...ends.filter(l => l.length).flatMap(l => [l[0], l[l.length - 1]])] }); },
  /** Wczytuje drogi, skraj lasu i wodę z widocznego fragmentu mapy; przy dużym oddaleniu nie ma do czego równać. */
  async loadGuides(box) {
    const mine = guideRun = {}, editing = ride.editing, from = editing ? ride.loadedPoints[0] : ride.fix?.pos, target = editing ? null : ride.planTarget, around = [...from ? [from] : [], ...target ? [target.pos] : []].map(flat);
    if (distanceMeters(pos(box[0], box[1]), pos(box[2], box[3])) > 9000) { ride.guides = []; ride.guideNote = 'Przybliż mapę, a linia ułoży się do dróg i lasu.'; return changed(); }
    ride.guideNote = 'Wczytuję drogi i skraj lasu…'; changed(); let list = [], note = '';
    try { list = await ask('guides', { around, box, ...await roadsFor(around, null, editing?.id) }); } catch { note = 'Brak mapy tej okolicy, więc linia nie ma do czego się ułożyć.'; }
    if (guideRun === mine) { ride.guides = list; ride.guideNote = note; changed(); }
  },
  /** Trasa, którą można poprawiać punktami: {line, from, ends}; from to miejsce, od którego jest jeszcze przed kierowcą. */
  get editable() {
    if (ride.attempt || ride.pin || ride.snapping || ride.planning) return null;
    if (ride.editing) { const l = ride.loadedPoints, open = l.length > 1 && distanceMeters(l[0], l[l.length - 1]) > 5; return l.length > 1 ? { line: l, from: 0, start: open, end: open } : null; }
    if (ride.nav) return { line: ride.nav.points, from: lastAlong, start: false, end: false };
    return ride.planTarget && ride.route.length > 1 ? { line: ride.route, from: 0, start: false, end: ride.planTarget.name === DRAWN } : null;
  },
  /** Przyjmuje trasę poprawioną punktami; dalej biegnie dokładnie tak, jak ją ustawiono. */
  applyLine: line => (strokes = strokes.then(async () => {
    const session = ride.nav; if (ride.editing) { const { id } = ride.editing, points = ride.loadedPoints; await reshape(id, simplify(line, 1)); edits = [...edits.slice(-19), { id, points }]; return changed(); }
    if (!session) return changeVia([line.map(flat)]); const from = ride.fix?.pos; if (!from) return toast('Czekam na sygnał GPS');
    await redrive(from, flat(line[line.length - 1]), [restOf(line, new RouteGeometry(line), lastAlong)]);
  }).catch(() => toast('Nie udało się zmienić trasy'))),
  /** Cofa ostatnią kreskę, także w czasie jazdy. */
  async undoStroke() {
    const editing = ride.editing; if (editing) { const i = edits.findLastIndex(e => e.id === editing.id); if (i >= 0) { const [e] = edits.splice(i, 1); await reshape(e.id, e.points); } return; }
    if (!ride.guided) return ride.undoVia(); const last = ride.navPast[ride.navPast.length - 1], past = ride.navPast.slice(0, -1); if (!last) return;
    if (last.pin) ride.startPin(last.pin.pos, last.pin.name); else if (last.record.status === 'planned') await drive(last.points, last.record.name, last.via); else await ride.startNavigation(last.record, last.reverse, false);
    ride.navPast = past; changed();
  },
  dropVia: stop => changeVia(ride.via.filter(s => s !== stop)),
  undoVia() { const past = viaPast; changeVia(past.length ? past[past.length - 1] : ride.via.slice(0, -1), past.slice(0, -1)); },
  chooseLegal(on) { if (on === ride.legalRoutes) return; ride.legalRoutes = on; store.set({ legalRoutes: on }); if (ride.planning || ride.terrain) changeVia(ride.via, viaPast); changed(); },
  cancelPlan() { plan = null; ride.planning = null; ride.terrain = null; viaPast = []; if (!ride.loaded) ride.via = []; changed(); },
  async startPlan() { const t = ride.terrain; if (!t?.route) return; ride.cancelPlan(); ride.follow = true; await drive(t.route.points, t.target.name, t.via); },

  /** Trasa zapisana poza ekranem, np. pobrana od ekipy. */
  async openSaved(id, action) { await ride.refresh(); const r = ride.saved.find(r => r.id === id); if (r) action(r); },
  async refresh() {
    ownKey = '';
    for (const r of await Tracks.recoverInterrupted(ride.recordingId)) await countEngine(r.id, null, [], []);
    ride.saved = Tracks.records().filter(r => r.bikeId === ride.bikeId && r.id !== ride.recordingId);
    const wanted = ride.loaded?.id ?? store.get('loadedTrackId'), record = ride.saved.find(r => r.id === wanted);
    if (!record) { if (ride.nav) ride.stopNavigation(); if (ride.loaded || wanted) { ride.loaded = null; ride.unload(); } } else await load(record);
    const nav = !ride.nav && store.get('navTrackId') && ride.saved.find(r => r.id === store.get('navTrackId')); if (nav) await ride.startNavigation(nav, store.get('navReverse', false), store.get('navFromStart', false) && !store.has('navAlong'));
    nearKey = ''; await updateNearby(); changed();
  },
  async setBike(id) { if (ride.bikeId === id) return; ride.bikeId = id; await ride.refresh(); },
  /** Czy ekran trasy jest widoczny; od tego zależy użycie GPS i blokada wygaszania ekranu. */
  setActive(on) { if (ride.active === on) return; ride.active = on; if (on) { nearKey = ''; updateNearby(); } sync(); },
  /** Po uruchomieniu aplikacji wraca do nagrania, które nie zostało zakończone. */
  async restore() {
    // Droga z nawigacji przerwanej zamknięciem aplikacji.
    for (const r of Tracks.records()) if (r.status === LIVE) await learnFrom(r.id).then(() => closeMemory(r.id)).catch(console.warn);
    await rideBase.load().catch(console.warn);
    const id = ride.recordingId;
    if (id && !Tracks.meta(id)) { RideClock.clear(); ride.recordingId = null; } else if (id) {
      const all = await Tracks.points(id); lastPoint = all[all.length - 1] || null; ride.trail = all.map(flat); ride.trailDistance = lineLength(all); ride.recordingPois = await Tracks.pois(id);
      const gap = lastPoint ? Date.now() - lastPoint.time : 0; if (!ride.paused && gap > 60000) toast(`Nagrywanie trwa dalej. Przerwa w śladzie: ${durationLabel(gap)}`, true);
    }
    await ride.refresh(); sync();
  }
};
/** Reszta śladu od danego miejsca, z punktami tylko tam, gdzie coś wnoszą. */
function restOf(points, shape, along) { const out = [shape.at(along)]; let done = 0; for (let i = 1; i < points.length; i++) { done += distanceMeters(points[i - 1], points[i]); if (done > along + 1) out.push(flat(points[i])); } return out.length > 2 ? simplify(out, 2) : out; }
const endOf = via => { const s = via[via.length - 1]; return s[s.length - 1]; };
/** Zmienia trasę w czasie jazdy; poprzednią można cofnąć. */
async function redrive(from, to, next) {
  const session = ride.nav, pin = ride.pin;
  const mine = plan = {}; ride.snapping = true; changed(); const [route, problem] = await compute(from, to, next); ride.snapping = false; if (plan === mine) plan = null; else return changed();
  if (ride.nav !== session || ride.pin !== pin) return changed(); if (!route) { changed(); return toast(problem, true); }
  const past = [...ride.navPast, session ? { record: session.record, reverse: session.reverse, points: session.points, via: ride.via } : { pin }];
  await drive(route.points, session?.record.name || pin?.name || 'Zmieniona trasa', next); ride.navPast = past; changed();
  if (route.bannedM >= 1) toast(`Uwaga: ${distanceLabel(route.bannedM)} bez prawa wjazdu`, true);
}
/** Przykleja kreskę do dróg. Gdy przyklejenie cofnęłoby poprawkę na dotychczasową trasę, zostaje kreska kierowcy. Zwraca [linia, czy przyklejona]. */
async function snapStroke(stroke, reach, around, shown, except) {
  if (!settings.snapRoads) return [stroke, false];
  ride.snapping = true; changed(); let line = stroke;
  try { line = await ask('snap', { around, stroke: stroke.map(flat), reach: Math.max(20, Math.min(250, reach * 1.2)), ...await roadsFor(around, null, except) }); } catch { } finally { ride.snapping = false; changed(); }
  const exact = line.length !== stroke.length || line.some((p, i) => p.lat !== stroke[i].lat); if (exact) line = straighten(line, stroke, reach);
  return exact && shown.length > 1 && farthest(line, shown) <= 12 && farthest(stroke, shown) > Math.max(15, reach * .7) ? [stroke, false] : [line, exact];
}
/** Poprawia zapisaną trasę w miejscu, bez dojazdu i bez planera. */
async function editConfirmed(record, stroke, reach, straight) {
  const points = ride.loadedPoints, [line, exact] = straight ? [stroke, true] : await snapStroke(stroke, reach, [points[0]], points, record.id); if (ride.editing?.id !== record.id) return;
  const next = mergeStroke(points, [points], line, reach, { free: true, open: true, exact, keep: straight }); if (!next) return toast('Zacznij albo skończ kreskę na trasie');
  await reshape(record.id, simplify(next.flat(), 1)); edits = [...edits.slice(-19), { id: record.id, points }]; changed();
}
async function reshape(id, points) { await Tracks.replace(id, points); cache.delete(id); own.delete(id); ownKey = nearKey = ''; await ride.refresh(); await updateNearby(); }
function begin() { if (!ride.drawing) { ride.follow = true; ride.centerRequest++; } sync(); if (motion.needsAsk && !motion.granted && navigator.userActivation?.isActive !== false) askMotion(); if (ride.fix) onFix(ride.fix); }
async function load(record) {
  const points = await ride.pointsOf(record.id), pois = await Tracks.pois(record.id);
  ride.via = record.status === 'planned' && store.get('planViaId') === record.id ? parseVia(store.get('planVia', '')) : []; Object.assign(ride, { loaded: record, loadedPoints: points, loadedPois: pois }); store.set({ loadedTrackId: record.id }); changed();
}
function changeVia(next, past = [...viaPast, ride.via]) { const t = ride.planTarget; if (!t) return; if (t.name === DRAWN && !next.length) return ride.cancelPlan(); ride.planTo(t.name === DRAWN ? endOf(next) : t.pos, t.name, next); viaPast = past; }
async function compute(from, to, via) {
  const legal = ride.legalRoutes, wanted = forced && forced[0].lat === to.lat && forced[0].lon === to.lon ? forced[1] : null;
  try { const route = await ask('route', { from: flat(from), to: flat(to), via: via.map(s => s.map(flat)), ...await roadsFor([from, to], wanted) }); if (route && !via.some(s => s.length < 2)) { route.points = unhook(route.points, 3, 60); route.lengthM = lineLength(route.points); } return route ? [route, ''] : [null, legal ? 'Nie znalazłem legalnej drogi do tego punktu. Możesz wybrać „Dowolnie”.' : 'Na mapie nie ma drogi do tego punktu.']; }
  catch (e) { return [null, e.message || 'Nie udało się policzyć trasy.']; }
}
/** Drogi, których nie ma na mapie: potwierdzone przez ekipę, przejechane i wszystkie trasy dodane na mapie ekipy, także z rodzajów ukrytych w legendzie. */
async function roadsFor(points, wanted, except) { return { legal: ride.legalRoutes, lanes: lanePaths(ride.lanes, ride.allowed, wanted), own: [...await knownRides(points, 30000, except), ...(await crew.trails(crew.places)).map(t => ({ id: `ekipa:${t.place.id}`, points: t.line }))] }; }
/** Drogi z przejazdów: własnych oraz ze wspólnej bazy ekipy. */
async function knownRides(around, reach, except) { return [...await ownRides(around, reach, except), ...rideBase.lines().filter(l => around.some(p => l.points.some(q => distanceMeters(p, q) <= reach)))]; }
/** Trasy z okolicy potwierdzone przez użytkownika i, o ile tego nie wyłączył, przejechane. */
async function ownRides(around, reach, except) {
  const out = [];
  for (const r of Tracks.records()) if (r.id !== except && (r.status === CONFIRMED || settings.ownRides && isRidden(r))) {
    const o = Tracks.meta(r.id); if (o?.startLat != null && around.every(p => distanceMeters(p, { lat: o.startLat, lon: o.startLon }) > reach + (r.distanceKm || 0) * 1000)) continue;
    if (!own.has(r.id)) own.set(r.id, await riddenLines(r.id)); own.get(r.id).forEach((l, i) => out.push({ id: `${r.id}:${i}`, points: l, approved: r.status === CONFIRMED }));
  }
  return out;
}
/** Prawdziwy przejazd poprawia potwierdzone trasy, które były tylko narysowane. */
async function learnFrom(id) {
  const ids = await correctConfirmed(await Tracks.points(id)).catch(e => { console.warn(e); return []; }); for (const x of ids) { own.delete(x); cache.delete(x); }
  if (ids.length) toast('Potwierdzona trasa poprawiona według przejazdu'); return ids.length > 0;
}
async function looseRoads() { const out = []; for (const r of Tracks.records()) if (r.status === CONFIRMED && Tracks.meta(r.id).slack > 0) { const shape = geometry(await ride.pointsOf(r.id)); if (shape.navigable) out.push({ shape, slack: slackMeters(Tracks.meta(r.id).slack, shape.total) }); } return out; }
/** Ile metrów wolno teraz odjechać od linii: tyle, na ile pozwala potwierdzona trasa, po której biegnie nawigacja. */
function slackNow({ geometry: g, along }) { if (!loose.length) return 0; const p = g.at(along); return Math.max(0, ...loose.filter(l => (l.shape.match(p)?.distance ?? Infinity) <= 20).map(l => l.slack)); }
async function drive(points, name, via) {
  const id = await Tracks.savePlanned(ride.bikeId, points, name); store.set({ planViaId: id, planVia: viaText(via) }); cache.clear();
  ride.saved = Tracks.records().filter(r => r.bikeId === ride.bikeId && r.id !== ride.recordingId); const r = ride.saved.find(r => r.id === id); if (r) await ride.startNavigation(r, false, false);
}
/** Przekazuje czas pracy silnika z nagrania; pytanie pojawi się dopiero po całej sesji. */
async function countEngine(id, end, pauses, shaken) {
  if (settings.mthMode === OFF) return; const r = Tracks.records().find(r => r.id === id), points = await Tracks.points(id); if (!r || !points.length) return;
  const runs = engineRuns(points, end ?? points[points.length - 1].time, settings.mthIdle * 60000, pauses, shaken); if (runs.length) ride.onEngine({ id, bikeId: r.bikeId, runs });
}
/** Po dłuższym zjeździe z planu liczy nową drogę do tego samego celu, zamiast zawracać na siłę. */
function rerouteIfLost(session, status, f) {
  if (status.phase !== NavPhase.OFF_ROUTE || status.targetDistance < 50) { offSince = 0; return; }
  if (!offSince) offSince = f.time; if (f.time - offSince < 8000 || f.time - rerouted < 20000 || plan || ride.drawing || ride.snapping) return;
  rerouted = f.time; const mine = plan = {}, rest = remainingVia(ride.via, session.navigator.geometry, lastAlong, f.pos);
  compute(f.pos, session.points[session.points.length - 1], rest).then(async ([route]) => {
    if (plan === mine) plan = null; else return; if (!route || ride.nav !== session) return;
    await drive(route.points, session.record.name, rest); toast('Nowa trasa do celu' + (route.bannedM >= 1 ? `. Uwaga: ${distanceLabel(route.bannedM)} bez prawa wjazdu` : ''), true);
  });
}
let ownKey = '';
async function updateOwn(p) {
  const any = settings.ownRides || rideBase.on || Tracks.records().some(r => r.status === CONFIRMED), key = any ? `${settings.ownRides}:${rideBase.lines().length}:${Math.round(p.lat * 20)}:${Math.round(p.lon * 13)}` : 'off'; if (key === ownKey) return; ownKey = key;
  const lines = any ? await knownRides([p], 15000) : []; if (key === ownKey) { ride.ridden = lines.filter(o => !o.approved).map(o => o.points); ride.approved = lines.filter(o => o.approved).map(o => o.points); changed(); }
}
async function updateNearby() {
  const p = ride.fix?.pos; if (!p || !ride.active) return; updateOwn(p);
  const key = `${Math.trunc(p.lat * 2000)}:${Math.trunc(p.lon * 1300)}:${ride.saved.length}:${ride.loaded?.id}`; if (key === nearKey) return; nearKey = key;
  const found = [];
  for (const record of ride.saved) if (record.status !== 'planned' || record.id === ride.loaded?.id) {
    const o = Tracks.meta(record.id); if (o?.startLat != null && distanceMeters(p, { lat: o.startLat, lon: o.startLon }) > NEARBY + (record.distanceKm || 1000) * 1000) continue;
    const points = await ride.pointsOf(record.id), g = geometry(points), d = g.navigable ? g.match(p)?.distance : null; if (d != null && d <= NEARBY) found.push({ record, distance: d, points });
  }
  if (key !== nearKey) return; ride.nearby = found.sort((a, b) => a.distance - b.distance).slice(0, 5);
  const lines = ride.nearby.filter(n => n.record.id !== ride.loaded?.id).map(n => n.points); if (lines.length !== ride.nearbyLines.length || lines.some((l, i) => l !== ride.nearbyLines[i])) ride.nearbyLines = lines; changed();
}

let writing = Promise.resolve();
/** Dopisuje punkt od razu do bazy, więc nagłe zamknięcie aplikacji nie kasuje śladu. */
function record(f) {
  if (!ride.recordingId || ride.paused || f.accuracy > 50) return;
  const p = { ...f.pos, alt: f.alt, speed: f.speed, time: f.time }, id = ride.recordingId, dense = !!ride.draft;
  if (lastPoint && (p.time <= lastPoint.time || !dense && (p.time - lastPoint.time < 2900 || distanceMeters(p, lastPoint) < 3))) return;
  ride.trailDistance += lastPoint ? distanceMeters(lastPoint, p) : 0; ride.trail = [...ride.trail, f.pos]; lastPoint = p;
  writing = writing.then(() => Tracks.append(id, p)).catch(() => toast('Nie udało się zapisać punktu śladu. Sprawdź wolne miejsce w telefonie.', true));
}
/** Droga przejechana w nawigacji bez nagrywania zostaje w telefonie dla planera. */
let memory = null, memoryPoint = null, closing = 0;
const wanted = () => settings.autoRoads && ride.guided && !ride.recordingId;
function remember(f) {
  if (!wanted()) { finishMemory(); return; }
  clearTimeout(closing); closing = 0; const p = { ...f.pos, alt: f.alt, speed: f.speed, time: f.time };
  if (f.accuracy > 30 || memoryPoint && (p.time <= memoryPoint.time || distanceMeters(p, memoryPoint) < 8)) return;
  memoryPoint = p; writing = writing.then(async () => { if (memory) await Tracks.append(memory, p); else { memory = await Tracks.create(0, p); await Tracks.saveMeta({ ...Tracks.meta(memory), status: LIVE }); } }).catch(console.warn);
}
/** Samo ostrzeżenie: przejazd i tak zostaje i trafia do bazy. */
export const warnShared = m => { if (m > 0) toast(`Uwaga: ok. ${distanceLabel(m)} tej jazdy biegnie możliwie bez prawa wjazdu, a jej przebieg trafi do wspólnej bazy ekipy`, true); };
/** Po chwili, bo przeliczenie trasy też na moment kończy prowadzenie. */
function finishMemory() {
  if (!memoryPoint || closing) return;
  closing = setTimeout(() => { closing = 0; if (wanted()) return; memoryPoint = null; writing = writing.then(async () => { const id = memory; memory = null; if (id) { const learned = await learnFrom(id); const fresh = await closeMemory(id); if (ride.sharing && fresh.length) Promise.all(fresh.map(ride.closedMeters)).then(a => warnShared(a.reduce((x, y) => x + (y ?? 0), 0))); ownKey = ''; if (learned) await ride.refresh(); else await updateNearby(); rideBase.sync(true); } }).catch(console.warn); }, 20000);
}
/** Przejazd zaczęty samym wjechaniem na start włącza panel próby, o ile nie trwa nawigacja ani planowanie. */
function takeRun(userId, place, run, best) {
  if (ride.guided || ride.planning || ride.planTarget || ride.drawing || ride.snapping || ride.draft) return;
  ride.attempt = new Attempt(userId, place, null, LIMITS[0], best, run); ride.follow = true; ride.centerRequest++; sync();
}
function onFix(f) {
  const first = !ride.fix; ride.fix = f; record(f); remember(f);
  for (const lane of watch.update(ride.lanes, f)) if (ride.onLane(lane)) { toast(`Droga „${lane.name}” potwierdzona jako przejezdna`, true); signal(LONG); }
  const visited = crew.autoVisit(f, ride.attempt?.place.id, takeRun); if (visited) { toast(visited, true); signal([0, 200, 120, 200]); }
  moving = f.bearing != null && f.speed >= (moving ? MOVING * .6 : MOVING); if (moving) { ride.heading = f.bearing; if (ride.guided) { paceTime++; pace = pace ? pace + (f.speed - pace) / Math.min(300, paceTime) : f.speed; } }
  if (first && ride.follow) ride.centerRequest++;
  if (ride.pin && !ride.pinReached && distanceMeters(f.pos, ride.pin.pos) <= PIN_RADIUS) { ride.pinReached = true; signal([0, 180, 120, 180]); }
  const a = ride.attempt, r = a?.update(f);
  if (r) { signal(r.event.type === 'finished' ? [0, 200, 120, 200, 120, 400] : r.event.type === 'rejected' ? ALARM : LONG, r.event.type !== 'rejected'); if (r.send && r.event.type === 'finished') ride.onResult(a, r.event.at, r.event.ms); }
  if (a?.left(f.pos)) { ride.attempt = null; if (a.laps.length) toast(`${a.place.name}: przejazdy ${a.laps.length}, najlepszy ${lapLabel(a.best)}`, true); sync(); }
  updateNearby(); changed();
  const session = ride.nav; if (!session) return;
  const before = ride.navStatus?.phase, status = session.navigator.update(f.pos, f.accuracy, f.speed >= MOVING ? ride.heading : null, slackNow(session.navigator)); ride.navStatus = status;
  if (status.phase === NavPhase.ON_ROUTE) { if (!moving) ride.heading = session.navigator.geometry.bearingAt(status.along); lastAlong = status.along; store.set({ navAlong: status.along }); }
  if (session.record.status === 'planned') rerouteIfLost(session, status, f);
  if (before && before !== status.phase) signal(status.phase === NavPhase.OFF_ROUTE ? ALARM : LONG, status.phase !== NavPhase.OFF_ROUTE);
}
onPosition(onFix);
/** Kompas działa tylko na postoju poza trasą, gdzie strzałka do celu musi zgadzać się z ustawieniem telefonu. */
const onCompass = h => { if (ride.guided && !moving && ride.navStatus?.phase !== NavPhase.ON_ROUTE) { ride.heading = h; changed(); } };

const meter = new VibrationMeter(15000, level => { const id = ride.recordingId; if (id) shakes.set({ [id]: [...shakes.get(id, []), [Date.now(), level >= VIBRATION_LEVELS[settings.vibrationLevel].threshold]] }); });
let measuring = false;
/** Włącza tylko te czujniki, które są teraz potrzebne. Nagrywanie zawsze blokuje wygaszanie ekranu, bo bez tego iOS wstrzyma GPS. */
export function sync() {
  if (!wanted()) finishMemory();
  const recording = !!ride.recordingId && !ride.paused; useGps(ride.active || ride.guided || recording || starting || ride.needsGps()); useCompass(ride.guided, onCompass);
  keepAwake(recording || settings.keepScreenOn && (ride.active || ride.guided));
  const shake = recording && settings.vibration && settings.mthMode !== OFF; if (shake !== measuring) { measuring = shake; shake ? meter.start() : meter.stop(); }
  changed();
}
addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); if (measuring) meter.stop(); return; }
  if (measuring) meter.start(); const gap = hiddenAt ? Date.now() - hiddenAt : 0; hiddenAt = 0;
  if (ride.recordingId && !ride.paused && gap > 10000) toast(`Przerwa w śladzie: ${durationLabel(gap)}. iPhone wstrzymuje GPS, gdy aplikacja jest schowana.`, true);
});
