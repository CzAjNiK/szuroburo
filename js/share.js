// Pozycja na mapie ekipy: wysyłana po włączeniu albo po wejściu w GTA MODE, gdy osoba przyjęła ostrzeżenie, i tylko do wybranej godziny. Odpowiednik: Share.kt
import { html, useState, useEffect, useApp, Btn, Chip, Sheet, Radio, Switch, Dialog, MapButton } from './ui.js';
import { changed, toast, distanceLabel } from './settings.js';
import { configured, account, api, sharing, autoSharing, bikes, bikeLabel, roleLabel, isGuest, MAP_ICONS, usualIcon, SIGNED_OUT } from './community.js';
import { distanceMeters } from './geo.js';
import { brandAccent } from './garage.js';
import { ride } from './ride.js';
import { crew, READY, LOADING } from './crew.js';
import { gps, askGps, isIos } from './sensors.js';
import { Face, GuideButtons } from './places.js';
import { VERSION } from '../config.js';

const AUTO_HOURS = 3, PAUSE = 12 * 3600000;
const HOUR = 3600000, MAX = 8 * HOUR, EVERY = 4500, RETRY = 20000, IDLE = 120000, MOVED = 25, STEP = 8, LIVE = 5000, CALM = 20000;
const two = n => String(n).padStart(2, '0'), clock = at => { const d = new Date(at); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
/** Czy wysłać pozycję: w ruchu co 5 s, na postoju co 2 minuty. last to {time, pos, at} ostatniej wysłanej. */
export function due(last, fix, now) {
  if (!fix) return false; if (!last) return fix.accuracy <= 100; if (fix.time <= last.time || now - last.at < EVERY) return false;
  return now - last.at >= IDLE || fix.accuracy <= 100 && distanceMeters(last.pos, fix.pos) >= STEP;
}
export function ageText(ms) { const m = Math.floor(ms / 60000); return m < 1 ? 'teraz' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; }
const seen = p => { const a = ageText(Date.now() - p.at); return a === 'teraz' ? 'przed chwilą' : a + ' temu'; };

const ONLINE = 300000, RIDES = 180000, NEARBY = 30000;
/** Ruch osoby: co najmniej 25 m z prędkością od 1,5 m/s, bo na postoju GPS też trochę wędruje. Odczyty są gęste, więc drogę liczymy od punktu base sprzed najwyżej 30 s. */
export function moves(prev, pos, at) {
  const base = prev?.base ?? prev; if (!base) return { moved: 0, base: { pos, at } };
  const time = (at - base.at) / 1000, went = time > 0 && distanceMeters(base.pos, pos) >= MOVED && distanceMeters(base.pos, pos) / time >= 1.5;
  return { moved: went ? at : prev.moved ?? 0, base: went || time >= 30 ? { pos, at } : { pos: base.pos, at: base.at } };
}
/** Stan osoby: online, gdy pozycja jest świeża, a rides, gdy niedawno się przemieściła. near dotyczy odległości od here. */
export function presence(p, here, now = Date.now()) {
  const online = now - p.at < ONLINE, rides = online && p.moved > 0 && now - p.moved < RIDES, far = here ? distanceMeters(here, p.pos) : null, near = far != null && far <= NEARBY;
  return { online, rides, near, far, text: [!online ? `Ostatnio ${ageText(now - p.at)} temu` : rides ? near ? 'Jeździ w okolicy' : 'Jeździ' : 'Online', far != null && `${distanceLabel(far)} stąd`].filter(Boolean).join(' • ') };
}
/** Osoby online: najpierw jeżdżące, potem najbliższe. */
export const onlineNow = () => share.people.map(p => [p, presence(p, ride.fix?.pos)]).filter(a => a[1].online).sort((a, b) => b[1].rides - a[1].rides || (a[1].far ?? 0) - (b[1].far ?? 0));

/** Co zrobić po wejściu w GTA MODE: 'ask' pokazuje ostrzeżenie, 'start' włącza, '' nic nie robi. */
export const autoStep = (saved, user, now) => !user ? '' : saved?.user !== user ? 'ask' : saved.on && now >= (saved.pause ?? 0) ? 'start' : '';
const auto = {
  get on() { const s = autoSharing.get(); return !!s && s.user === account.stored()?.userId && s.on; },
  set(on, pause = 0) { const user = account.stored()?.userId; if (user) { autoSharing.set({ user, on, pause }); changed(); } }
};

let heading = null, last = null, tried = 0, flying = null, erasing = 0, endedAt = 0, others = [], live = false, owner = '', watchers = 0, asked = 0, asking = false;
/** {user, until, ride, stop}: ride kończy razem z jazdą, stop czeka na usunięcie z serwera. */
const state = () => { const s = sharing.get(), user = account.stored()?.userId; return s && s.user === user && s.until > Date.now() ? s : null; };
const riding = () => ride.guided || !!ride.recordingId;
export const share = {
  error: '',
  get on() { const s = state(); return !!s && !s.stop; },
  get until() { return state()?.until ?? 0; },
  get text() { const s = state(); return !s ? '' : !last ? share.error || (gps.denied ? 'Włącz lokalizację, aby ekipa Cię widziała' : 'Czekam na sygnał GPS…') : `Ekipa widzi Cię ${s.ride ? 'do końca jazdy' : `do ${clock(s.until)}`}${share.error ? ' • brak zasięgu' : ''}`; },
  /** Inne osoby, które się teraz udostępniają: {id, nick, pos, accuracy, at, until}. */
  get people() { const me = account.stored()?.userId; return me && me === owner ? others.filter(p => p.until > Date.now()) : []; },
  /** hours = 0 oznacza do końca trwającej jazdy. */
  start(hours) {
    const user = account.stored()?.userId; if (!user || !hours && !riding()) return;
    askGps(); sharing.set({ user, until: Date.now() + (hours ? hours * HOUR : MAX), ride: !hours }); last = null; tried = endedAt = 0; share.error = ''; ride.sync(); pulse();
  },
  /** Zakończone ręcznie nie wraca samo przez 12 godzin. */
  end() { if (auto.on) auto.set(true, Date.now() + PAUSE); return share.stop(); },
  async stop(text = 'Ekipa już Cię nie widzi') {
    const s = state(); if (!s) return; sharing.set({ ...s, stop: true }); last = null; share.error = ''; ride.sync(); changed();
    toast(await erase() ? text : `Brak zasięgu. Pozycja zniknie po jego odzyskaniu, najpóźniej o ${clock(s.until)}.`, true);
  },
  /** Przed wylogowaniem, póki jest jeszcze ważna sesja. */
  async leave() { const s = state(); if (!s) return; sharing.set({ ...s, stop: true }); if (!await erase()) toast(`Nie udało się usunąć Twojej pozycji z mapy ekipy. Zniknie sama najpóźniej o ${clock(s.until)}.`, true); sharing.set(null); ride.sync(); },
  /** Pobiera pozycje ekipy, dopóki widać mapę. */
  watch() { watchers++; asked = 0; pulse(); return () => { watchers--; }; }
};
/** Kasuje pozycję z serwera; false, gdy trzeba spróbować ponownie. */
async function erase() {
  await flying; const s = sharing.get(); if (!s?.stop) return true; tried = Date.now(); erasing++;
  try { await account.with(api.stopSharing); } catch (e) { if (e.status !== 404 && e.code !== SIGNED_OUT) return false; } finally { erasing--; }
  if (sharing.get()?.stop) sharing.set(null); return true;
}
async function send(s, fix, now) {
  tried = now;
  try {
    await account.with(x => api.sharePosition(x, fix, heading, Math.max(0, Math.round((Date.now() - fix.time) / 1000)), Math.round((s.until - Date.now()) / 1000)));
    if (share.on) { last = { time: fix.time, pos: fix.pos, at: now }; share.error = ''; }
  } catch (e) {
    if (e.code === 'no_crew' || e.code === 'guest' || e.code === SIGNED_OUT || e.status === 404) { sharing.set(null); last = null; ride.sync(); toast(e.code === 'no_crew' ? 'Nie należysz do ekipy, więc pozycja nie jest udostępniana.' : e.message, true); }
    else share.error = e.message;
  }
  changed();
}
const HERE = 60000, HERE_TTL = 150000; let hereAt = 0, hereFor = '', heard = null, heardAt = 0;
/** Co minutę, gdy aplikacja jest na ekranie, bez pozycji. Baza bez tej funkcji: pytamy ponownie dopiero po godzinie. */
async function sayHere(now) {
  const user = account.stored()?.userId; if (!user) { heard = null; hereFor = ''; return; } if (user === hereFor && now - hereAt < HERE) return;
  if (user !== hereFor) heard = null; hereFor = user; hereAt = now;
  try { const list = await account.with(s => api.here(s, VERSION)); if (account.stored()?.userId !== user) return; heard = new Set(list); heardAt = Date.now(); changed(); } catch (e) { if (e.status === 404) hereAt = now + 59 * HERE; }
}
/** Kropka przy osobie: 'on' udostępnia pozycję, 'app' ma otwartą aplikację, 'off' jest offline, 'none' oznacza, że tego nie wiemy. Gość widzi tylko osoby, które się na to zgodziły. */
export function statusOf(m, me, watch, guest) {
  if (m.userId === me) return share.on ? 'on' : 'app';
  const p = share.people.find(p => p.id === m.userId); if (p && presence(p).online) return 'on';
  if (!heard || Date.now() - heardAt > HERE_TTL || guest && !watch?.some(w => w.rider === m.userId && w.guest === me && w.allowed)) return 'none';
  return heard.has(m.userId) ? 'app' : 'off';
}
export const STATUS = { on: 'Udostępnia pozycję', app: 'Ma otwartą aplikację', off: 'Offline', none: 'Stan nieznany' };
async function fetchPeople() {
  const user = account.stored()?.userId; if (!user) { others = []; owner = ''; return; } asking = true; asked = Date.now();
  try {
    const list = await account.with(api.positions), now = Date.now(); if (account.stored()?.userId !== user) return;
    const before = owner === user ? new Map(others.map(p => [p.id, p])) : new Map(); owner = user;
    others = list.filter(p => p.user_id !== user).map(p => { const pos = { lat: p.lat, lon: p.lon }, at = now - p.age_s * 1000; return { id: p.user_id, nick: p.nick, pos, accuracy: p.accuracy, heading: p.heading ?? null, at, until: now + p.left_s * 1000, icon: p.icon || 'moto', ...moves(before.get(p.user_id), pos, at) }; });
    // Dopóki ktoś jedzie, pytamy często; gdy wszyscy stoją, wystarczy rzadziej.
    live = others.some(p => now - p.at < 30000 || presence(p, null, now).rides);
  } catch (e) { if (e.status === 404) others = []; } finally { asking = false; changed(); }
}
function pulse() {
  if (!configured || document.hidden) return; const now = Date.now(), raw = sharing.get(); sayHere(now);
  if (raw && !state()) { sharing.set(null); last = null; ride.sync(); if (raw.user === account.stored()?.userId && !raw.stop) { toast('Koniec udostępniania pozycji', true); account.with(api.stopSharing).catch(() => { }); } }
  // Na postoju GPS nie podaje kierunku, więc zostaje ostatni znany.
  if (ride.fix?.bearing != null) heading = ride.fix.bearing;
  const s = state();
  if (s?.stop) { if (!erasing && now - tried >= EVERY) erase().then(changed); }
  else if (s) {
    // Przeliczenie trasy też na moment kończy prowadzenie, więc czekamy chwilę.
    if (s.ride && !riding()) { endedAt ||= now; if (now - endedAt >= RETRY) { share.stop('Koniec jazdy. Ekipa już Cię nie widzi.'); return; } } else endedAt = 0;
    if (!flying && !erasing && now - tried >= (share.error ? RETRY : 0) && due(last, ride.fix, now)) flying = send(s, ride.fix, now).finally(() => { flying = null; });
  }
  if (watchers > 0 && !asking && (crew.state === READY || crew.state === LOADING) && now - asked >= (live ? LIVE : CALM) - 300) fetchPeople();
}
ride.needsGps = () => share.on;
setInterval(pulse, 1000); addEventListener('online', () => { tried = 0; pulse(); });
addEventListener('visibilitychange', () => { if (!document.hidden) { asked = 0; if (hereAt <= Date.now()) hereAt = 0; pulse(); } });

/** Znaczniki dla mapy: motocykl w kolorze marki, podpis z nickiem i wiekiem pozycji. */
export const crewMarks = list => list.map(p => { const age = Date.now() - p.at, b = bikes.get(p.id), s = presence(p); return { icon: p.icon, color: p.icon !== 'moto' ? '#4C8DFF' : b ? brandAccent(b.brand).primary : '#868E96', heading: p.heading, id: p.id, nick: p.nick, pos: p.pos, old: age > 600000, online: s.online, label: `${p.nick} • ${s.rides ? 'jeździ' : s.online ? 'online' : ageText(age)}` }; });
export function useCrewPeople() { useEffect(() => share.watch(), []); return share.people; }
/** Stale widoczny znak, że ekipa widzi pozycję. */
export function SharePill() { useApp(); return share.on && html`<div class="pill sharing" role="status"><i class=${`dot ${last && !share.error ? 'good' : 'soon'}`}/><span>${share.text}</span><button type="button" onClick=${() => share.end()}>Zakończ</button></div>`; }
export const ShareButton = ({ onClick }) => configured && html`<${MapButton} icon="person" label=${crew.guest ? 'Kogo widzę na mapie' : share.on ? 'Udostępniasz pozycję ekipie' : 'Pokaż mnie ekipie'} active=${share.on} onClick=${onClick}/>`;

/** Po wejściu w GTA MODE: za pierwszym razem ostrzeżenie, a po jego przyjęciu samo włączenie. Przed odpowiedzią nic nie jest wysyłane. */
export function AutoShare() {
  const [ask, setAsk] = useState(false), ready = crew.state === READY && !crew.guest;
  const begin = () => { share.start(AUTO_HOURS); toast(`Udostępniasz pozycję ekipie do ${clock(share.until)}`, true); };
  useEffect(() => { if (!configured || !ready || sharing.get()) return; const step = autoStep(autoSharing.get(), account.stored()?.userId, Date.now()); if (step === 'ask') setAsk(true); else if (step === 'start') begin(); }, [ready]);
  return ask && html`<${Dialog} title="Ekipa zobaczy, gdzie jesteś" onDismiss=${() => setAsk(false)} actions=${html`<${Btn} kind="text" onClick=${() => { setAsk(false); auto.set(false); }}>Nie udostępniaj<//><${Btn} onClick=${() => { setAsk(false); auto.set(true); if (!share.on) begin(); }}>Udostępniaj<//>`}><p>Po każdym wejściu w GTA MODE Twoja pozycja będzie widoczna na mapie dla całej ekipy przez 3 godziny, także pod domem. Rodzic i Widz zobaczą ją tylko za Twoją osobną zgodą. Serwer trzyma tylko ostatnie miejsce, bez przebytej drogi.</p><p>W każdej chwili przerwiesz to przyciskiem „Zakończ” na mapie, a na stałe wyłączysz pod ikoną osoby.</p>${isIos && html`<p class="small muted">iPhone wysyła pozycję tylko przy włączonym ekranie i otwartej aplikacji.</p>`}<//>`;
}

/** Stan osoby jednym wierszem; zielona kropka oznacza online. */
export const Presence = ({ p }) => { const s = presence(p, ride.fix?.pos); return html`<span class=${s.online ? 'good' : 'muted'}>${s.online && html`<i class="dot inline"/>`}${s.text}</span>`; };
const FACES = 4;
/** Osoby online na dole mapy; dotknięcie otwiera kartę osoby, a licznik pełną listę. Pierwsza jest zawsze własna ikona, z szarą kropką, gdy ekipa Cię nie widzi. */
export function OnlineFaces({ onPerson, onAll }) {
  useApp(); const list = onlineNow(); if (crew.state !== READY) return null;
  return html`<div class="online"><div><button type="button" class=${share.on ? '' : 'off'} aria-label=${crew.guest && !share.on ? 'Ty: tylko oglądasz mapę' : share.on ? 'Ty: online, ekipa widzi Twoją pozycję' : 'Ty: ekipa Cię nie widzi'} onClick=${onAll}><${Face} id=${crew.userId} nick=${crew.nick} size=${42}/><i/></button>${list.slice(0, FACES).map(([p, s]) => html`<button type="button" class=${s.rides ? 'rides' : ''} key=${p.id} aria-label=${`${p.nick}: ${s.text}`} onClick=${() => onPerson(p)}><${Face} id=${p.id} nick=${p.nick} size=${42}/><i/></button>`)}${list.length > FACES && html`<button type="button" class="more" aria-label="Wszystkie osoby online" onClick=${onAll}>+${list.length - FACES}</button>`}</div></div>`;
}

const PersonRow = ({ p, onClick }) => html`<button type="button" class="choice" onClick=${onClick}><${Face} id=${p.id} nick=${p.nick}/><span class="clip">${p.nick}<small><${Presence} p=${p}/></small></span></button>`;
/** Zgody na podgląd pozycji: gość widzi, kogo może poprosić, a jeżdżący decyduje osobno o każdym rodzicu i widzu. */
export function WatchList() {
  useApp(); const [busy, setBusy] = useState(false), act = async f => { setBusy(true); await crew.people(f); setBusy(false); };
  useEffect(() => { if (crew.state === READY) crew.people(); else if (crew.state === LOADING) crew.open(); }, [crew.state]);
  if (crew.state !== READY) return null; const list = crew.members.filter(m => m.userId !== crew.userId && isGuest(m.role) !== crew.guest);
  const row = (m, detail, action) => html`<div class="row wrap" key=${m.userId}><${Face} id=${m.userId} nick=${m.nick}/><span class="grow">${m.nick}<small class="muted">${detail}</small></span>${action}</div>`, error = crew.watchError && html`<p class="late">${crew.watchError}</p>`;
  if (crew.guest) return html`<b class="title">Kogo widzisz na mapie</b><p class="small muted">Poproś osobę o zgodę. Zobaczysz ją, gdy się zgodzi i akurat udostępnia pozycję.</p>${error}${list.map(m => { const w = crew.watch.find(w => w.rider === m.userId); return row(m, !w ? 'Nie widzisz tej osoby' : w.allowed ? 'Zgoda: widzisz, gdy udostępnia pozycję' : w.allowed === null ? 'Prośba czeka na odpowiedź' : 'Nie zgadza się na podgląd', !w && html`<${Btn} kind="tonal" disabled=${busy} onClick=${() => act(s => api.askWatch(s, m.userId))}>Poproś<//>`); })}`;
  return list.length > 0 && html`<b class="title">Kto może widzieć Twoją pozycję</b><p class="small muted">Jeżdżący z ekipy widzą ją zawsze, gdy ją udostępniasz. Rodzic i Widz tylko za Twoją zgodą, którą w każdej chwili cofniesz.</p>${error}${list.map(m => { const w = crew.watch.find(w => w.guest === m.userId), answer = ok => act(s => api.answerWatch(s, m.userId, ok));
    return w?.allowed === null ? row(m, `${roleLabel(m.role)} prosi o podgląd Twojej pozycji`, html`<${Btn} disabled=${busy} onClick=${() => answer(true)}>Zezwól<//><${Btn} kind="outline" disabled=${busy} onClick=${() => answer(false)}>Odmów<//>`)
      : html`<${Switch} key=${m.userId} icon=${html`<${Face} id=${m.userId} nick=${m.nick}/>`} label=${m.nick} detail=${`${roleLabel(m.role)} • ${w?.allowed ? 'widzi Cię, gdy udostępniasz pozycję' : 'nie widzi Twojej pozycji'}`} on=${!!w?.allowed} disabled=${busy} onChange=${answer}/>`; })}`;
}
/** Ikona, pod którą inni widzą właściciela telefonu; znika, gdy baza jej jeszcze nie obsługuje. */
function IconPicker() {
  const [icon, setIcon] = useState(), [error, setError] = useState(''), at = icon ?? usualIcon(crew.role);
  useEffect(() => { let on = true; account.with(api.mapIcon).then(i => { if (on) setIcon(i); }, () => { }); return () => { on = false; }; }, []);
  const pick = async id => { const before = icon; setError(''); setIcon(id); try { await account.with(s => api.setMapIcon(s, id)); } catch (e) { setIcon(before); setError(e.message); } };
  return icon !== undefined && html`<b class="title">Twoja ikona na mapie</b><div class="chips">${MAP_ICONS.map(([id, label]) => html`<${Chip} key=${id} on=${at === id} onClick=${() => { if (at !== id) pick(id); }}>${label}<//>`)}</div>${error && html`<p class="late">${error}</p>`}`;
}
/** Włączanie własnej pozycji i lista osób, które teraz widać. */
export function ShareSheet({ onDismiss, onPerson }) {
  useApp(); const now = riding(), [hours, setHours] = useState(now ? 0 : 1), people = share.people, guest = crew.guest && crew.state === READY;
  const seen = html`<b class="title">Teraz na mapie: ${people.length}</b>${people.map(p => html`<${PersonRow} key=${p.id} p=${p} onClick=${() => onPerson(p)}/>`)}<hr/><${WatchList}/>${guest && html`<p class="small muted">Bez zasięgu widać ostatnie znane miejsce, więc brak ruchu nie musi oznaczać kłopotów, a świeża pozycja nie gwarantuje, że wszystko w porządku.</p>`}`;
  return html`<${Sheet} onDismiss=${onDismiss} label="Pozycje ekipy">${guest && html`${seen}<hr/>`}<b class="big">Pokaż mnie ekipie</b>${share.on ? html`<p>${share.text}</p><${Btn} class="wide" onClick=${() => share.end()}>Zakończ udostępnianie<//>` : crew.state !== READY ? html`<p class="muted">Najpierw zaloguj się i dołącz do ekipy.</p>` : html`
      <p class="muted">${guest ? 'Nie musisz tego włączać. Jeżdżący z ekipy zobaczą na mapie na żywo, gdzie jesteś, także pod domem.' : 'Cała ekipa zobaczy na mapie na żywo, gdzie jesteś, także pod domem. Rodzic i Widz tylko za Twoją zgodą.'} Serwer trzyma tylko ostatnią pozycję, bez przebytej drogi.</p>
      <div><${Radio} on=${hours === 1} onClick=${() => setHours(1)} label="Przez 1 godzinę"/><${Radio} on=${hours === 3} onClick=${() => setHours(3)} label="Przez 3 godziny"/>${now && html`<${Radio} on=${hours === 0} onClick=${() => setHours(0)} label="Do końca jazdy" detail="Do zakończenia nagrywania albo nawigacji, najwyżej 8 godzin"/>`}</div>
      <${Btn} class="wide" onClick=${() => { share.start(hours); onDismiss(); }}>Udostępnij pozycję<//>`}
    ${crew.state === READY && html`<${IconPicker}/>`}${crew.state === READY && !guest && html`<${Switch} label="Udostępniaj po wejściu w GTA MODE" detail="Na 3 godziny. Po „Zakończ” włączy się samo najwcześniej za 12 godzin." on=${auto.on} onChange=${v => auto.set(v)}/>`}
    <p class="small muted">${isIos ? 'iPhone wysyła pozycję tylko przy włączonym ekranie i otwartej aplikacji. ' : ''}Bez zasięgu ekipa widzi ostatnie znane miejsce, więc nie traktuj tego jak wezwania pomocy.</p>
    ${crew.state === READY && !guest && html`<hr/>${seen}`}<//>`;
}
/** Karta osoby widocznej na mapie; ids to osoby stojące w jednym miejscu. */
export function PeopleSheet({ ids, onPick, onDismiss, onGuide }) {
  useApp(); const list = share.people.filter(p => ids.includes(p.id)), p = list[0], b = p && bikes.get(p.id);
  useEffect(() => { if (!p) onDismiss(); }, [!p]); if (!p) return null;
  if (list.length > 1) return html`<${Sheet} onDismiss=${onDismiss} label="Osoby obok siebie"><b class="big">Osoby obok siebie</b>${list.map(p => html`<${PersonRow} key=${p.id} p=${p} onClick=${() => onPick([p.id])}/>`)}<//>`;
  return html`<${Sheet} onDismiss=${onDismiss} label=${p.nick}><div class="row"><${Face} id=${p.id} nick=${p.nick} size=${56}/><div class="grow"><b class="big">${p.nick}</b>${b && p.icon === 'moto' && html`<small class="accent">${bikeLabel(b)}</small>`}</div></div>
    <p><${Presence} p=${p}/></p><p class="muted">Pozycja: ${seen(p)}${p.accuracy > 30 ? ` • ±${Math.round(p.accuracy)} m` : ''}</p>${Date.now() - p.at > 600000 && html`<p class="small soon">To ostatnie znane miejsce. Telefon tej osoby od dawna nie przysłał nowej pozycji.</p>`}
    ${!ride.guided && html`<${GuideButtons} onGuide=${() => onGuide(p)} at=${p.pos} name=${p.nick}/>`}<//>`;
}
