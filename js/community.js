// Serwer ekipy, konto, miejsca i kolejka zmian. Odpowiedniki: CommunityApi.kt, Account.kt, SyncQueue.kt, Places.kt, Lanes.kt
import { COMMUNITY } from '../config.js';
import { prefs, Files, uuid } from './db.js';

export const configured = COMMUNITY.url.startsWith('https://') && !!COMMUNITY.key;
const BASE = COMMUNITY.url.replace(/\/+$/, '');
export const SIGNED_OUT = 'signed_out';

/** Błąd z komunikatem gotowym do pokazania użytkownikowi. */
export class CommunityError extends Error { constructor(message, code = '', status = 0) { super(message); this.code = code; this.status = status; } }
const permanent = e => e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status);
/** Poprzednia próba dotarła do serwera, choć telefon nie dostał odpowiedzi. */
const duplicate = e => e.status === 409 || ['23505', 'Duplicate', 'KeyAlreadyExists'].includes(e.code);

const MESSAGES = {
  invalid_credentials: 'Nieprawidłowy e-mail lub hasło.', invalid_grant: 'Nieprawidłowy e-mail lub hasło.', email_not_confirmed: 'Najpierw potwierdź adres kodem z e-maila.',
  user_already_exists: 'Konto z tym adresem już istnieje. Zaloguj się.', email_exists: 'Konto z tym adresem już istnieje. Zaloguj się.', weak_password: 'Hasło jest za słabe. Użyj dłuższego, z literami i cyframi.',
  otp_expired: 'Kod jest błędny albo wygasł. Poproś o nowy.', same_password: 'Nowe hasło musi różnić się od poprzedniego.', email_address_invalid: 'Sprawdź wpisany adres e-mail.', validation_failed: 'Sprawdź wpisany adres e-mail.',
  refresh_token_not_found: 'Sesja wygasła. Zaloguj się ponownie.', refresh_token_already_used: 'Sesja wygasła. Zaloguj się ponownie.', session_not_found: 'Sesja wygasła. Zaloguj się ponownie.',
  group_exists: 'Ekipa już istnieje. Poproś admina o kod zaproszenia.', not_admin: 'Tę zmianę może zrobić tylko admin ekipy.', not_member: 'Nie należysz już do tej ekipy.',
  PGRST202: 'Serwer ekipy nie jest jeszcze przygotowany: uruchom najnowszy plik z supabase/migrations.', PGRST205: 'Serwer ekipy nie jest jeszcze przygotowany: uruchom najnowszy plik z supabase/migrations.',
  guest: 'Rodzic i Widz tylko oglądają mapę ekipy.', last_admin: 'To jedyny admin. Najpierw daj tę rangę komuś innemu.', no_person: 'Tej osoby nie ma już w ekipie albo ma inną rangę. Odśwież listę.', no_watch: 'Nie da się tego ustawić. Odśwież listę osób.',
  blocked: 'To konto zostało zablokowane przez admina aplikacji.', own_account: 'Konta admina aplikacji nie da się zablokować.',
  not_app_admin: 'To może zrobić tylko admin aplikacji.', no_crew: 'Tej ekipy już nie ma. Odśwież listę.', own_crew: 'Własnej ekipy nie usuniesz stąd. Użyj „Opuść ekipę”.',
  no_result: 'Tego wyniku już nie ma w rankingu.', no_place: 'Tego miejsca już nie ma na mapie.', photo_taken: 'To miejsce ma już zdjęcie.',
  'Bucket not found': 'Serwer nie przyjmuje jeszcze zdjęć: uruchom najnowszy plik z supabase/migrations.', NoSuchBucket: 'Serwer nie przyjmuje jeszcze zdjęć: uruchom najnowszy plik z supabase/migrations.',
  not_completed: 'Ocenić można dopiero po zaliczeniu miejsca.', not_allowed: 'Miejsce może zmienić tylko osoba, która je dodała, albo admin ekipy.', 42501: 'Miejsce może zmienić tylko osoba, która je dodała, albo admin ekipy.',
  23514: 'Serwer nie przyjął miejsca. Baza ekipy może wymagać aktualizacji: uruchom najnowszy plik z supabase/migrations.'
};
function failure(status, o) {
  const code = String(o.error_code || (o.code === 'P0001' ? o.message : o.code) || o.error || '');
  const text = MESSAGES[code] || (code === 'Unauthorized' && status === 400 ? 'Serwer nie przyjął pliku. Uruchom najnowszy plik z supabase/migrations.'
    : status === 429 ? 'Za dużo prób. Odczekaj chwilę i spróbuj ponownie.' : status === 401 ? 'Sesja wygasła. Zaloguj się ponownie.'
      : status >= 500 ? 'Serwer ekipy jest chwilowo niedostępny.' : `Nie udało się wykonać operacji (kod ${status}).`);
  return new CommunityError(text, code, status);
}
const parse = text => { try { return text.trim() ? JSON.parse(text) : null; } catch { return null; } };

async function exchange(method, path, body, type, token) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 30000);
  try {
    const headers = { apikey: COMMUNITY.key, Accept: 'application/json, */*;q=0.5' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body != null) headers['Content-Type'] = type;
    const r = await fetch(`${BASE}/${path}`, { method, headers, body: body ?? undefined, signal: stop.signal, cache: 'no-store', credentials: 'omit' });
    const data = await r.arrayBuffer();
    if (!r.ok) { const o = parse(new TextDecoder().decode(data)); throw failure(r.status, o && typeof o === 'object' ? o : {}); }
    return data;
  } catch (e) { throw e instanceof CommunityError ? e : new CommunityError('Brak połączenia z serwerem. Sprawdź internet i spróbuj ponownie.', 'offline'); } finally { clearTimeout(timer); }
}
/** Zwraca obiekt, tablicę, wartość albo null dla pustej odpowiedzi. */
const request = async (method, path, body, token) => parse(new TextDecoder().decode(await exchange(method, path, body ? JSON.stringify(body) : null, 'application/json; charset=utf-8', token)));
const call = async (method, path, body, token) => (await request(method, 'auth/v1/' + path, body, token)) || {};
const rpc = (s, name, body) => request('POST', 'rest/v1/rpc/' + name, body, s.accessToken);
const rows = async (s, path) => { const a = await request('GET', 'rest/v1/' + path, null, s.accessToken); return Array.isArray(a) ? a : []; };
const optional = async list => { try { return await list; } catch (e) { if (e.status === 404) return []; throw e; } };
const session = o => o.access_token ? { userId: o.user.id, email: o.user.email || '', accessToken: o.access_token, refreshToken: o.refresh_token, expiresAt: Date.now() + (o.expires_in ?? 3600) * 1000 } : null;
const required = o => { const s = session(o); if (!s) throw new CommunityError('Serwer nie zwrócił sesji. Spróbuj zalogować się ponownie.'); return s; };
const verify = async (type, email, token) => required(await call('POST', 'verify', { type, email, token: token.trim() }));
const iso = at => new Date(at).toISOString();

/** Avatary znanych osób: id użytkownika → JPEG w base64. */
export const faces = new Map();
const TINTS = ['#C2410C', '#0E8FA8', '#7C3AED', '#15803D', '#BE185D', '#1D4ED8', '#A16207', '#475569'];
/** Stały kolor osoby bez avatara. */
export const tintOf = (id, nick) => TINTS[[...id || nick].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % TINTS.length];
/** Motocykle znanych osób: id użytkownika → {brand, name, cc, year, cycle}. */
export const bikes = new Map();
const BIKE = { brand: 30, name: 50, cc: 10, year: 10, cycle: 4 };
const cleanBike = o => { const b = {}; for (const k in BIKE) b[k] = typeof o?.[k] === 'string' ? o[k].trim().slice(0, BIKE[k]) : ''; return b.brand || b.name ? b : null; };
export const capacityLabel = cc => /^\d+$/.test(cc) ? `${cc} cm³` : cc;
export const bikeLabel = b => b ? [`${b.brand} ${b.name}`.trim(), capacityLabel(b.cc), b.year, b.cycle].filter(Boolean).join(' • ') : '';
export function showFaces(list) { faces.clear(); bikes.clear(); for (const o of list || []) { const b = cleanBike(o.bike); if (b) bikes.set(o.id, b); } for (const o of list || []) if (/^\/9j\/[\w+/]+=*$/.test(o.avatar || '')) faces.set(o.id, o.avatar); }
/** Ile elementów mapy dodała każda osoba, według ostatnio pobranych danych. */
export function addedCounts(o) { const n = {}; for (const x of [...o?.places || [], ...o?.routes || [], ...o?.roads || []]) if (x.author_id) n[x.author_id] = (n[x.author_id] || 0) + 1; return n; }

/** Rangi w ekipie: [id, nazwa, opis]. Odpowiednik: Role.kt */
export const ROLES = [['admin', 'Admin', 'Zmienia rangi, usuwa osoby i cudze miejsca oraz zaprasza do ekipy'], ['member', 'Jeżdżący', 'Widzi ekipę na mapie, dodaje miejsca i pisze na czacie'], ['child', 'Dziecko', 'Jeździ jak reszta ekipy, ale bez czatu, chyba że admin zezwoli'],
  ['parent', 'Rodzic', 'Obserwuje dziecko lub inną osobę, która się na to zgodzi. Tylko ogląda, bez czatu'], ['viewer', 'Widz', 'Ogląda GTA MODE: miejsca, wyniki i osoby, które się na to zgodzą. Bez czatu']];
/** Ikony osób na mapie; bez własnego wyboru decyduje ranga. Odpowiednik: MapIcon w Glide.kt */
export const MAP_ICONS = [['moto', 'Motocykl'], ['car', 'Samochód'], ['person', 'Pieszo']];
export const usualIcon = role => role === 'parent' ? 'car' : role === 'viewer' ? 'person' : 'moto';
export const roleLabel = id => ROLES.find(r => r[0] === id)?.[1] ?? 'Jeżdżący';
export const isGuest = role => role === 'parent' || role === 'viewer';
export const mayChat = m => !isGuest(m.role) && (m.role !== 'child' || m.chat);
const joining = prefs('join');
/** Ranga wybrana przy rejestracji; podpowiadana przy wpisywaniu kodu. */
export const joinRole = { get: () => joining.get('role', 'member'), set: role => joining.set({ role }) };

export const api = {
  /** Zwraca sesję albo null, gdy trzeba najpierw potwierdzić adres kodem z e-maila. */
  signUp: async (email, password, nick, level) => session(await call('POST', 'signup', { email, password, data: { nick, riding_level: level } })),
  confirmSignUp: (email, code) => verify('signup', email, code),
  signIn: async (email, password) => required(await call('POST', 'token?grant_type=password', { email, password })),
  requestPasswordReset: email => call('POST', 'recover', { email }),
  async confirmPasswordReset(email, code, password) { const s = await verify('recovery', email, code); await call('PUT', 'user', { password }, s.accessToken); return s; },
  refresh: async s => required(await call('POST', 'token?grant_type=refresh_token', { refresh_token: s.refreshToken })),
  signOut: s => call('POST', 'logout?scope=local', null, s.accessToken),
  async profile(s) { const p = (await rows(s, `profiles?select=nick,riding_level&id=eq.${s.userId}`))[0]; return p ? { nick: p.nick, level: p.riding_level } : null; },
  /** Baza bez migracji poziomów zna tylko 1–3; do tego czasu ekipa widzi poziom środkowy, a konto działa. */
  async updateProfile(s, p) {
    const send = level => request('PATCH', `rest/v1/profiles?id=eq.${s.userId}`, { nick: p.nick, riding_level: level }, s.accessToken);
    try { await send(p.level); } catch (e) { if (e.status !== 400 || p.level <= 3) throw e; await send(2); }
  },
  /** Ekipa użytkownika albo null, gdy jeszcze do żadnej nie należy. */
  async crew(s) {
    const own = (await rows(s, `group_members?select=group_id,groups(name)&user_id=eq.${s.userId}&order=joined_at&limit=1`))[0]; if (!own) return null;
    const members = await rows(s, `group_members?select=*,profiles(nick,riding_level)&group_id=eq.${own.group_id}&order=joined_at`);
    // Prośby i zgody na podgląd pozycji widzą tylko obie strony; starsza baza ich nie ma.
    const watch = (await optional(rows(s, 'crew_watch?select=guest_id,rider_id,allowed'))).map(w => ({ guest: w.guest_id, rider: w.rider_id, allowed: w.allowed }));
    return { id: own.group_id, watch, name: own.groups?.name || '', members: members.map(m => ({ userId: m.user_id, nick: m.profiles?.nick?.trim() || 'Rider', level: m.profiles?.riding_level ?? 2, admin: m.role === 'admin', role: m.role, chat: !!m.chat })) };
  },
  /** Avatary własny i ekipy; baza bez tej migracji ma dalej pokazywać mapę. */
  async avatars(s) {
    try { return await rows(s, 'profiles?select=id,avatar,bike'); } catch (e) { if (e.status !== 400 && e.status !== 404) throw e; }
    try { return await rows(s, 'profiles?select=id,avatar&avatar=not.is.null'); } catch (e) { if (e.status === 400 || e.status === 404) return []; throw e; }
  },
  /** Własna ikona na mapie; null to ikona według rangi, a undefined oznacza bazę bez tej możliwości. */
  async mapIcon(s) { try { return (await rows(s, `profiles?select=map_icon&id=eq.${s.userId}`))[0]?.map_icon ?? null; } catch (e) { if (e.status === 400) return undefined; throw e; } },
  setMapIcon: (s, icon) => request('PATCH', `rest/v1/profiles?id=eq.${s.userId}`, { map_icon: icon }, s.accessToken),
  setBike: (s, bike) => request('PATCH', `rest/v1/profiles?id=eq.${s.userId}`, { bike }, s.accessToken),
  async setAvatar(s, avatar) {
    try { await request('PATCH', `rest/v1/profiles?id=eq.${s.userId}`, { avatar }, s.accessToken); }
    catch (e) { throw ['PGRST204', '42703', '42501'].includes(e.code) ? new CommunityError('Serwer ekipy nie obsługuje jeszcze avatarów. Admin musi uruchomić aktualizację bazy danych.', 'old_server', e.status) : e; }
  },
  /** Ostatnie wydanie na Androida albo null; widzą je tylko osoby z ekipy. */
  latestRelease: async s => (await rows(s, 'app_releases?select=version_name,apk_path,size_bytes&order=version_code.desc&limit=1'))[0] ?? null,
  /** Link do pobrania APK, ważny 2 minuty; każde pobranie dostaje nowy. */
  async releaseUrl(s, r) { const o = await request('POST', `storage/v1/object/sign/releases/${r.apk_path}`, { expiresIn: 120 }, s.accessToken); return `${BASE}/storage/v1${o.signedURL}&download=${encodeURIComponent(`SzuroBuro-${r.version_name}.apk`)}`; },
  createCrew: (s, name) => rpc(s, 'create_group', { group_name: name }),
  /** Zwraca nadaną rangę: kod dla gości nie daje innej niż Rodzic albo Widz. */
  async joinCrew(s, code, role = 'member') {
    const { status, role: got } = await rpc(s, 'join_group', { invite_code: code, ...role !== 'member' && { as_role: role } }) || {};
    if (status === 'too_many') throw new CommunityError('Za dużo błędnych kodów. Spróbuj ponownie za godzinę.', 'too_many');
    if (status !== 'ok') throw new CommunityError('Kod jest błędny, wykorzystany albo wygasł. Poproś admina o nowy.', 'bad_code');
    return got ?? 'member';
  },
  setRole: (s, id, member, role) => rpc(s, 'set_role', { target_group: id, member, new_role: role }),
  setChat: (s, id, member, allowed) => rpc(s, 'set_chat', { target_group: id, member, allowed }),
  /** Gość prosi o podgląd pozycji, a osoba, o którą chodzi, odpowiada. */
  askWatch: (s, person) => rpc(s, 'ask_watch', { person }),
  answerWatch: (s, person, ok) => rpc(s, 'answer_watch', { person, ok }),
  createInvite: async (s, id, guests = false) => { const o = await rpc(s, 'create_invite', { target_group: id, ...guests && { guests_only: true } }); return { code: o.code, expiresAt: o.expires_at, guests }; },
  revokeInvites: (s, id) => rpc(s, 'revoke_invites', { target_group: id }),
  /** Wiadomości czatu od najstarszej; [after] ogranicza je do nowszych niż podana. */
  messages: async (s, crewId, after) => (await rows(s, `crew_messages?select=id,body,created_at,author_id,author:profiles!author_id(nick)&group_id=eq.${crewId}${after ? `&created_at=gt.${encodeURIComponent(after)}` : ''}&order=created_at.desc&limit=300`)).map(m => ({ id: m.id, body: m.body, at: m.created_at, author: m.author_id, nick: m.author?.nick?.trim() || 'Były członek ekipy' })).reverse(),
  addMessage: (s, crewId, id, body) => request('POST', 'rest/v1/crew_messages', { id, group_id: crewId, body }, s.accessToken),
  /** Prosi serwer o powiadomienie reszty ekipy o własnej wiadomości. */
  notifyCrew: (s, message) => request('POST', 'functions/v1/czat', { message }, s.accessToken),
  pushKey: async s => (await request('POST', 'functions/v1/czat', {}, s.accessToken)).key,
  savePush: (s, endpoint, p256dh, auth) => rpc(s, 'save_push', { p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth }),
  dropPush: (s, endpoint) => rpc(s, 'drop_push', { p_endpoint: endpoint }),
  deleteMessage: (s, id) => request('DELETE', `rest/v1/crew_messages?id=eq.${id}`, null, s.accessToken),
  removeMember: (s, id, member) => rpc(s, 'remove_member', { target_group: id, member }),
  /** Ostatnia pozycja na mapie ekipy; age i left to sekundy: ile minęło od pomiaru i ile jeszcze ma być widoczna. */
  sharePosition: (s, fix, heading, age, left) => rpc(s, 'share_position', { p_lat: fix.pos.lat, p_lon: fix.pos.lon, p_accuracy: Math.min(100000, Math.max(0, fix.accuracy || 0)), p_heading: heading, p_age: age, p_left: left }),
  stopSharing: s => rpc(s, 'stop_sharing', {}),
  /** Mówi serwerowi, że aplikacja jest na ekranie; zwraca osoby z ekipy, które też ją mają otwartą. */
  here: async (s, app) => { const a = await rpc(s, 'i_am_here', { p_app: app }); return Array.isArray(a) ? a : []; },
  positions: async s => { const a = await rpc(s, 'crew_positions_now', {}); return Array.isArray(a) ? a : []; },
  /** Panel admina aplikacji: inne ekipy albo null, gdy to nie admin aplikacji. */
  appCrews: s => rpc(s, 'app_crews', {}),
  appPlaces: (s, crew) => rpc(s, 'app_places', { crew }),
  appRenameCrew: (s, crew, name) => rpc(s, 'app_rename_crew', { crew, new_name: name }),
  appSetRole: (s, crew, member, role) => rpc(s, 'app_set_role', { crew, member, new_role: role }),
  appRemoveMember: (s, crew, member) => rpc(s, 'app_remove_member', { crew, member }),
  appDeleteCrew: (s, crew) => rpc(s, 'app_delete_crew', { crew }),
  appUpdatePlace: (s, place, name, note) => rpc(s, 'app_update_place', { place, new_name: name, note }),
  appDeletePlace: (s, place) => rpc(s, 'app_delete_place', { place }),
  /** Liczby, osoby, usunięte miejsca i dziennik; starsza baza tego nie ma. */
  appOverview: s => rpc(s, 'app_overview', {}).catch(e => { if (e.status === 404) return null; throw e; }),
  appCreateCrew: (s, name) => rpc(s, 'app_create_crew', { crew_name: name }),
  appCreateInvite: (s, crew) => rpc(s, 'app_create_invite', { crew }),
  appBlock: (s, person, lock) => rpc(s, 'app_block', { person, lock }),
  appRestorePlace: (s, place) => rpc(s, 'app_restore_place', { place }),
  /** Zablokowane konto wygląda jak konto bez ekipy, więc ekran konta pyta o to osobno. */
  amBlocked: s => rpc(s, 'am_blocked', {}).then(v => v === true, () => false),
  leaveCrew: (s, id) => rpc(s, 'leave_group', { target_group: id }),
  deleteAccount: s => rpc(s, 'delete_account', {}),
  /** Surowe dane mapy; w tej samej postaci trafiają do pamięci offline. */
  async crewMap(s, id) {
    const who = 'user_id,profiles(nick)', base = 'id,name,start_lat,start_lon,track_path,author_id,author:profiles!author_id(nick)';
    const [places, routes, photos, roads, avatars, peaks] = await Promise.all([
      rows(s, `places?select=${base},type,description,end_lat,end_lon,length_m,climb_completions(${who},first_at),best_laps(${who},best_ms,achieved_at,bike),ratings(${who},stars,comment)&group_id=eq.${id}&order=created_at.desc`),
      rows(s, `shared_routes?select=${base},distance_m&group_id=eq.${id}&order=created_at.desc`),
      optional(rows(s, 'place_photos?select=place_id,user_id,path')),
      optional(rows(s, `crew_roads?select=id,name,points,length_m,author_id,author:profiles!author_id(nick),road_checks(${who},passable,checked_at)&group_id=eq.${id}&order=created_at.desc`)),
      api.avatars(s),
      optional(rows(s, `peak_visits?select=peak,${who},first_at&group_id=eq.${id}&order=first_at`))
    ]);
    const by = new Map(photos.map(p => [p.place_id, p])); places.forEach(p => { if (by.has(p.id)) p.photo = by.get(p.id); });
    return { places, routes, roads, avatars, peaks };
  },
  addPlace(s, crewId, p) {
    const o = { id: p.id, group_id: crewId, name: p.name, start_lat: p.start.lat, start_lon: p.start.lon, track_path: p.trackPath ?? null }, route = p.type === 'route';
    Object.assign(o, route ? { distance_m: p.lengthM } : { type: p.type, description: p.description, end_lat: p.end.lat, end_lon: p.end.lon, length_m: p.lengthM });
    return request('POST', route ? 'rest/v1/shared_routes' : 'rest/v1/places', o, s.accessToken);
  },
  visitPeak: (s, crewId, peak, at) => rpc(s, 'visit_peak', { crew: crewId, peak_id: peak, done_at: iso(at) }),
  visit: (s, place, type, at) => rpc(s, type === 'climb' ? 'complete_climb' : 'visit_place', { place, done_at: iso(at) }),
  submitLap: (s, place, ms, at, bike) => rpc(s, 'submit_lap', { place, lap_ms: ms, done_at: iso(at), bike_name: bike }),
  rate: (s, place, stars, note) => rpc(s, 'rate_place', { place, star_count: stars, note }),
  updatePlace: (s, place, name, note) => rpc(s, 'update_place', { place, new_name: name, note }),
  updateTrack: (s, place, file, start, end, length, own) => rpc(s, 'update_place_track', { place, file, from_lat: start.lat, from_lon: start.lon, to_lat: end.lat, to_lon: end.lon, new_length: length, own_ms: own ?? null }),
  setLap: (s, place, member, ms) => rpc(s, 'set_lap', { place, member, lap_ms: ms }),
  removeResult: (s, place, member) => rpc(s, 'remove_result', { place, member }),
  deletePlace: (s, p) => p.type === 'route' ? request('DELETE', `rest/v1/shared_routes?id=eq.${p.id}`, null, s.accessToken) : rpc(s, 'delete_place', { place: p.id }),
  addLane: (s, crewId, l) => request('POST', 'rest/v1/crew_roads', { id: l.id, group_id: crewId, name: l.name, points: lanePoints(l.points), length_m: l.lengthM }, s.accessToken),
  checkLane: (s, road, ok, at) => rpc(s, 'check_road', { road, ok, seen_at: iso(at) }),
  deleteLane: (s, id) => request('DELETE', `rest/v1/crew_roads?id=eq.${id}`, null, s.accessToken),
  /** Serwer oddaje najwyżej 1000 wierszy naraz. */
  async rideIds(s, crewId) { const out = []; for (;;) { const a = await rows(s, `crew_rides?select=id&group_id=eq.${crewId}&order=id&limit=1000&offset=${out.length}`); out.push(...a.map(r => r.id)); if (a.length < 1000) return out; } },
  rides: async (s, ids) => each(await rows(s, `crew_rides?select=id,points&id=in.(${ids.join(',')})`), r => ({ id: r.id, points: r.points.map(([lat, lon]) => ({ lat: +lat, lon: +lon })) })).filter(r => r.points.length > 1),
  addRide: (s, crewId, r) => request('POST', 'rest/v1/crew_rides', { id: r.id, group_id: crewId, points: lanePoints(r.points), length_m: r.lengthM }, s.accessToken),
  forgetRides: (s, ids) => rpc(s, 'forget_rides', { ids }),
  uploadTrack: (s, path, gpx) => exchange('POST', `storage/v1/object/tracks/${path}`, gpx, 'application/gpx+xml', s.accessToken),
  downloadTrack: async (s, path) => new TextDecoder().decode(await exchange('GET', `storage/v1/object/authenticated/tracks/${path}`, null, '', s.accessToken)),
  deleteTrack: (s, path) => exchange('DELETE', `storage/v1/object/tracks/${path}`, null, '', s.accessToken),
  uploadPhoto: (s, path, jpeg) => exchange('POST', `storage/v1/object/photos/${path}`, jpeg, 'image/jpeg', s.accessToken),
  downloadPhoto: (s, path) => exchange('GET', `storage/v1/object/authenticated/photos/${path}`, null, '', s.accessToken),
  addPhoto: (s, place, file) => rpc(s, 'add_place_photo', { place, file }),
  async removePhoto(s, place, path) { await rpc(s, 'remove_place_photo', { place }); await api.discardPhoto(s, path).catch(() => { }); },
  discardPhoto: (s, path) => exchange('DELETE', `storage/v1/object/photos/${path}`, null, '', s.accessToken)
};

/** Pilnuje ważności sesji: odświeża token przed końcem i wylogowuje tylko wtedy, gdy serwer naprawdę go odrzuci. */
const store = prefs('community_session');
const expired = () => new CommunityError('Sesja wygasła. Zaloguj się ponownie.', SIGNED_OUT, 401);
let refreshing = null;
async function valid(rejected) {
  const s = account.stored(); if (!s) throw expired();
  if (s.accessToken !== rejected && s.expiresAt - Date.now() > 60000) return s;
  // Dwa równoległe odświeżenia unieważniłyby sobie nawzajem token.
  return refreshing ??= (async () => {
    try { const fresh = await api.refresh(s); account.open(fresh); return fresh; }
    catch (e) { if ([400, 401, 403].includes(e.status)) { await account.close(); throw expired(); } throw e; } finally { refreshing = null; }
  })();
}
/** Stan udostępniania pozycji; znika przy wylogowaniu i nie trafia do kopii zapasowej. */
/** Samoczynne udostępnianie po wejściu w GTA MODE: {user, on, pause}; brak wpisu oznacza, że osoba nie widziała jeszcze ostrzeżenia. */
export const autoSharing = { get: () => store.get('autoSharing') ?? null, set: v => store.set({ autoSharing: v }) };
export const sharing = { get: () => store.get('sharing') ?? null, set: v => store.set({ sharing: v }) };
/** Zgłoszenie do powiadomień z czatu: {user, endpoint}. */
export const pushState = { get: () => store.get('push') ?? null, set: v => store.set({ push: v }), hidden: () => !!store.get('pushHint'), hide: () => store.set({ pushHint: true }) };
export const account = {
  stored: () => store.get('session'),
  open: s => store.set({ session: s }),
  /** Po wylogowaniu znika też zapamiętana mapa ekipy; niewysłane ślady i zdjęcia zostają. */
  async close() {
    store.clear(); navigator.serviceWorker?.getRegistration().then(r => r?.pushManager?.getSubscription()).then(s => s?.unsubscribe()).catch(() => { }); await Files.remove(CACHE); await Files.remove(RIDES_CACHE); await Files.remove(CHAT_CACHE);
    const keep = new Set(queue.pendingIds()); for (const k of await Files.keys(TRACK)) if (!keep.has(k.slice(TRACK.length))) await Files.remove(k);
    await queue.trimPhotos(new Set());
  },
  async with(action) { const s = await valid(null); try { return await action(s); } catch (e) { if (e.status !== 401) throw e; return action(await valid(s.accessToken)); } }
};

let ownBike = null;
/** Aktywny motocykl z garażu trafia do profilu, gdy się zmieni. Bez zasięgu albo bez aktualizacji bazy spróbuje następnym razem. */
export function shareBike(bike) { ownBike = cleanBike({ brand: bike.brand, name: bike.name, cc: String(bike.cc ?? ''), year: String(bike.year ?? ''), cycle: bike.engineCycle }); if (configured && account.stored()) account.with(sendBike).catch(() => { }); }
export async function sendBike(s) {
  const key = s.userId + JSON.stringify(ownBike); if (!ownBike || store.get('bike') === key) return;
  try { await api.setBike(s, ownBike); store.set({ bike: key }); } catch (e) { if (e.status === 401) throw e; }
}

/** Poza kopią zapasową, bo to dane całej ekipy. */
export const CACHE = 'crew:map', RIDES_CACHE = 'crew:rides', CHAT_CACHE = 'crew:chat';
const TRACK = 'crew:track:', PHOTO = 'crew:photo:';
export const trackKeyOf = key => TRACK + key;
export const photoKeyOf = id => PHOTO + id;
export const readTrack = async key => (await Files.get(TRACK + key))?.data ?? null;
export const writeTrack = (key, gpx) => Files.put(TRACK + key, gpx, gpx.length);

/**
 * Trwała kolejka zmian: najpierw telefon, potem serwer. Kolejność ma znaczenie, bo wynik nie może
 * wyprzedzić swojego miejsca. Stałe identyfikatory sprawiają, że ponowna wysyłka nie tworzy duplikatów.
 */
const box = prefs('crew_outbox');
const list = k => box.get(k, []);
const save = (k, v) => box.set({ [k]: v });
const drop = (k, test) => save(k, list(k).filter(x => !test(x)));
const own = (k, user) => list(k).filter(x => x.user === user);
const KINDS = ['places', 'results', 'lanes', 'checks', 'photos', 'peaks'];
const photoPath = p => `${p.crew}/${p.place}/${p.photo}.jpg`;
let sending = Promise.resolve();
export const queue = {
  async addPlace(p, gpx) { if (gpx) await writeTrack(p.place.id, gpx); save('places', [...list('places'), p]); },
  addResult(r) { save('results', [...list('results').filter(x => !(r.stars > 0 && x.stars > 0 && x.place === r.place && x.user === r.user)), { ms: 0, bike: '', stars: 0, note: '', id: uuid(), ...r }]); },
  /** Zaliczenie górki: {user, nick, crew, peak, at}. */
  addPeak: p => save('peaks', [...list('peaks').filter(x => !(x.peak === p.peak && x.user === p.user && x.crew === p.crew)), p]),
  addLane: p => save('lanes', [...list('lanes'), p]),
  addCheck: p => save('checks', [...list('checks').filter(x => !(x.lane === p.lane && x.user === p.user)), { id: uuid(), ...p }]),
  async addPhoto(p, jpeg) { await Files.put(PHOTO + p.photo, jpeg, jpeg.byteLength); save('photos', [...list('photos'), p]); },
  cancelLane(id) { drop('lanes', p => p.lane.id === id); drop('checks', p => p.lane === id); },
  async cancelPhoto(id) { drop('photos', p => p.photo === id); await Files.remove(PHOTO + id); },
  /** Wycofuje niewysłane miejsce razem z jego wynikami. */
  async cancel(id) { drop('places', p => p.place.id === id); drop('results', r => r.place === id); await Files.remove(TRACK + id); for (const p of list('photos').filter(p => p.place === id)) await queue.cancelPhoto(p.photo); },
  /** Kasuje pobrane zdjęcia spoza [keep]; niewysłane zostają, bo nigdzie indziej ich nie ma. */
  async trimPhotos(keep) { const safe = new Set([...keep, ...list('photos').map(p => p.photo)]); for (const k of await Files.keys(PHOTO)) if (!safe.has(k.slice(PHOTO.length))) await Files.remove(k); },
  places: user => own('places', user), lanes: user => own('lanes', user), checks: user => own('checks', user), photos: user => own('photos', user), peaks: user => own('peaks', user),
  count: user => KINDS.reduce((n, k) => n + own(k, user).length, 0),
  waitingFor: (user, place) => own('results', user).some(r => r.place === place),
  pendingIds: () => list('places').map(p => p.place.id),
  isEmpty: () => KINDS.every(k => !list(k).length),
  /** Wysyła wszystko, co się da. Brak sieci przerywa wyjątkiem; odrzucony wpis zostaje i nie blokuje pozostałych. Zwraca powód pierwszego odrzucenia albo null. */
  flush() { const run = sending.then(send, send); sending = run.catch(() => { }); return run; }
};
const once = async action => { try { await action(); } catch (e) { if (!duplicate(e)) throw e; } };
async function send() {
  const user = account.stored()?.userId; if (!user) return null;
  let rejected = null;
  for (const p of queue.places(user)) {
    try {
      await account.with(async s => {
        if (p.place.trackPath) { const gpx = await readTrack(p.place.id); if (!gpx) throw new CommunityError('Brakuje pliku ze śladem.', 'no_file', 400); await once(() => api.uploadTrack(s, p.place.trackPath, gpx)); }
        await once(() => api.addPlace(s, p.crew, p.place));
      });
      drop('places', x => x.place.id === p.place.id);
    } catch (e) { if (!permanent(e)) throw e; rejected ??= `„${p.place.name}”: ${e.message}`; }
  }
  const blocked = new Set(queue.places(user).map(p => p.place.id));
  for (const r of own('results', user).filter(r => !blocked.has(r.place))) {
    try { await account.with(s => r.stars > 0 ? api.rate(s, r.place, r.stars, r.note) : PLACE[r.type]?.timed ? api.submitLap(s, r.place, r.ms, r.at, r.bike) : api.visit(s, r.place, r.type, r.at)); }
    catch (e) { if (!['no_place', 'wrong_type', 'not_completed', '23514'].includes(e.code)) { if (!permanent(e)) throw e; rejected ??= e.message; continue; } }
    drop('results', x => x.id === r.id);
  }
  for (const p of queue.peaks(user)) {
    try { await account.with(s => api.visitPeak(s, p.crew, p.peak, p.at)); }
    catch (e) { if (!['not_member', '23514'].includes(e.code)) { if (!permanent(e)) throw e; rejected ??= `Górka: ${e.message}`; continue; } }
    drop('peaks', x => x.peak === p.peak && x.user === p.user && x.crew === p.crew);
  }
  for (const p of queue.lanes(user)) {
    try { await account.with(s => once(() => api.addLane(s, p.crew, p.lane))); drop('lanes', x => x.lane.id === p.lane.id); }
    catch (e) { if (!permanent(e)) throw e; rejected ??= `„${p.lane.name}”: ${e.message}`; }
  }
  const waiting = new Set(queue.lanes(user).map(p => p.lane.id));
  for (const p of queue.checks(user).filter(p => !waiting.has(p.lane))) {
    try { await account.with(s => api.checkLane(s, p.lane, p.passable, p.at)); }
    catch (e) { if (e.code !== 'no_place') { if (!permanent(e)) throw e; rejected ??= e.message; continue; } }
    drop('checks', x => x.id === p.id);
  }
  for (const p of queue.photos(user).filter(p => !blocked.has(p.place))) {
    try {
      const file = await Files.get(PHOTO + p.photo);
      if (file) await account.with(async s => { await once(() => api.uploadPhoto(s, photoPath(p), file.data)); await api.addPhoto(s, p.place, photoPath(p)); });
      drop('photos', x => x.photo === p.photo);
    } catch (e) {
      if (!permanent(e)) throw e;
      rejected ??= `Zdjęcie: ${e.message}`;
      if (['no_place', 'photo_taken', 'not_allowed'].includes(e.code)) { await queue.cancelPhoto(p.photo); await account.with(s => api.discardPhoto(s, photoPath(p))).catch(() => { }); }
    }
  }
  return rejected;
}

/** Rodzaj miejsca na mapie. ranking to nagłówek listy na karcie, a null oznacza miejsce bez rankingu. */
const type = (id, label, icon, color, ranking, legend) => ({ id, label, icon, color, ranking, legend, timed: id === 'track' || id === 'trial', spot: ['legal', 'mud', 'ford', 'view', 'hazard', 'garage', 'lodge'].includes(id), visitRadius: id === 'legal' ? 100 : 10 });
export const PLACE_TYPES = [
  type('climb', 'Podjazd', 'climb', '#D9480F', 'Kto wjechał', 'Kto i kiedy wjechał, bez czasów'),
  type('track', 'Próba na pętli', 'loop', '#1C6DD0', 'Najszybsi', 'Najlepsze okrążenie każdej osoby'),
  type('trial', 'Próba czasowa', 'timer', '#7B3FC4', 'Najszybsi', 'Najlepszy czas od startu do mety'),
  type('legal', 'Legalny tor', 'track', '#0A7D5A', 'Kto był', 'Tor cross/enduro, na którym wolno jeździć'),
  type('mud', 'Błoto', 'mud', '#7A4A21', 'Kto przejechał', 'Kto i kiedy tam był'),
  type('ford', 'Wąwozy', 'ravine', '#66651C', 'Kto przejechał', 'Kto i kiedy tam był'),
  type('view', 'Punkt widokowy', 'view', '#2B8A3E', 'Kto był', 'Kto i kiedy tam był'),
  type('hazard', 'Przypał!', 'warning', '#C92A2A', null, 'Ostrzeżenie: szlaban, dziura, zakaz'),
  type('garage', 'Garaż', 'garage', '#946200', null, 'Garaż osoby z ekipy'),
  // Ten sam klucz co warstwa publicznych leśniczówek, więc legenda ukrywa je razem.
  type('lodge', 'Leśniczówka', 'cone', '#C92A2A', null, 'Leśniczówka, której brakuje na mapie'),
  type('route', 'Trasa ekipy', 'trail', '#495057', null, 'Ślad do przejechania, początek trasy')
];
export const PLACE = Object.fromEntries(PLACE_TYPES.map(t => [t.id, t]));
/** Dawne „Brodzenie” zostaje w zapisanych trasach, a pokazuje się pod nową nazwą. */
export const poiLabel = t => t === 'Brodzenie' ? 'Wąwozy' : t;
/** Ikona dla punktu zapisanego przy własnej trasie. */
export const poiType = t => PLACE[{ 'Podjazd': 'climb', 'Błoto': 'mud', 'Wąwozy': 'ford', 'Punkt widokowy': 'view', 'Awaria / naprawa': 'hazard' }[poiLabel(t)]] || null;

const GONE = 'Były członek ekipy';
const nick = o => o.profiles?.nick?.trim() || GONE;
export const instant = text => { const t = Date.parse(text); return Number.isNaN(t) ? Number.MAX_SAFE_INTEGER : t; };
const num = v => { if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('Zły wpis'); return v; };
const each = (list, f) => (Array.isArray(list) ? list : []).flatMap(x => { try { const v = f(x); return v ? [v] : []; } catch { return []; } });
/** Nazwa pliku śladu bez rozszerzenia; po poprawce śladu jest nowa, więc stara kopia w telefonie przestaje pasować. */
export const trackKey = p => p.trackPath ? p.trackPath.split('/').pop().replace(/\.gpx$/, '') : p.id;
export const starsOf = p => p.ratings.length ? p.ratings.reduce((n, r) => n + r.stars, 0) / p.ratings.length : null;
export const completedBy = (p, user) => !!user && (p.visits.some(v => v.userId === user) || p.laps.some(l => l.userId === user));
export const placeOf = p => ({ visits: [], laps: [], ratings: [], photo: null, pending: false, description: '', author: null, authorId: null, trackPath: null, ...p });
/** Nieznany typ z nowszej wersji aplikacji jest pomijany zamiast psuć całą mapę. */
export const parseCrewMap = o => each([...(o.places || []), ...(o.routes || []).map(r => ({ ...r, type: 'route' }))], p => {
  if (!PLACE[p.type]) return null;
  const start = { lat: num(p.start_lat), lon: num(p.start_lon) };
  return placeOf({
    id: p.id, type: p.type, name: p.name, description: p.description?.trim() || '', start, end: { lat: p.end_lat ?? start.lat, lon: p.end_lon ?? start.lon }, lengthM: p.length_m ?? p.distance_m ?? 0, trackPath: p.track_path || null,
    authorId: p.author_id || null, author: p.author?.nick?.trim() || null,
    visits: (p.climb_completions || []).map(v => ({ userId: v.user_id, nick: nick(v), at: v.first_at })).sort((a, b) => instant(a.at) - instant(b.at)),
    laps: (p.best_laps || []).map(l => ({ userId: l.user_id, nick: nick(l), ms: num(l.best_ms), at: l.achieved_at, bike: l.bike || '' })).sort((a, b) => a.ms - b.ms || instant(a.at) - instant(b.at)),
    ratings: (p.ratings || []).map(r => ({ userId: r.user_id, nick: nick(r), stars: r.stars, comment: r.comment || '' })),
    photo: p.photo?.path ? { id: p.photo.path.split('/').pop().replace(/\.jpg$/, ''), path: p.photo.path, userId: p.photo.user_id || null } : null
  });
});

/** Kto z ekipy był na górce: id z OpenStreetMap → osoby od pierwszej. */
export function parsePeaks(o) { const m = new Map(); for (const v of o.peaks || []) if (v.peak && v.user_id) m.set(v.peak, [...m.get(v.peak) || [], { userId: v.user_id, nick: nick(v), at: v.first_at }]); return m; }

/** Drogi dorysowane przez ekipę. Mówią tylko o przejezdności; prawo wjazdu każdy oznacza sam u siebie. */
export const NEW = 'Niesprawdzona', OPEN = 'Przejezdna', BLOCKED = 'Nieprzejezdna';
/** Liczy się ostatnie zdanie, bo droga mogła zarosnąć albo zostać oczyszczona. */
export const laneState = l => l.checks.length ? l.checks.reduce((a, b) => b.at > a.at ? b : a).passable ? OPEN : BLOCKED : NEW;
/** Drogi dla planera: potwierdzone oraz ta, do której kierowca właśnie każe prowadzić. */
export const lanePaths = (lanes, allowed, forced) => lanes.filter(l => laneState(l) === OPEN || l.id === forced).map(l => ({ points: l.points, allowed: allowed.has(l.id) }));
const lanePoints = points => points.map(p => [Math.round(p.lat * 1e6) / 1e6, Math.round(p.lon * 1e6) / 1e6]);
export const parseLanes = o => each(o.roads, r => {
  const points = r.points.map(p => ({ lat: num(p[0]), lon: num(p[1]) })).filter(p => Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180);
  const checks = (r.road_checks || []).map(c => ({ userId: c.user_id, nick: nick(c), passable: !!c.passable, at: instant(c.checked_at) })).sort((a, b) => b.at - a.at);
  return points.length > 1 ? { id: r.id, name: r.name, points, lengthM: num(r.length_m), authorId: r.author_id || null, author: r.author?.nick?.trim() || null, checks, pending: false } : null;
});
/** Dokłada zdanie osoby, zastępując jej poprzednie. */
export const laneWith = (l, c) => l.checks.some(x => x.userId === c.userId && x.at > c.at) ? l : { ...l, checks: [...l.checks.filter(x => x.userId !== c.userId), c].sort((a, b) => b.at - a.at) };

const VOWELS = 'aeiouyąęó';
/** „Garaż kogo?”: dopełniacz imienia lub ksywki. To podpowiedź do poprawienia, więc wątpliwe formy zostają bez zmian. */
export const genitive = name => name.trim().split(' ').filter(Boolean).map(genitiveWord).join(' ');
function genitiveWord(word) {
  const w = word.toLowerCase(), n = w.length, last = w[n - 1], ends = s => w.endsWith(s), letters = [...word].filter(c => /\p{L}/u.test(c)).length;
  if (n < 2 || !/\p{L}/u.test(last)) return word;
  const upper = letters > 1 && word === word.toUpperCase(), swap = (cut, end) => word.slice(0, n - cut) + (upper ? end.toUpperCase() : end);
  const multi = [...w].filter(c => VOWELS.includes(c)).length > 1 && !ends('iek'), before = n > 2 ? w[n - 3] : '';
  if (ends('ja')) return before && VOWELS.includes(before) ? swap(2, 'i') : swap(1, 'i');
  if (ends('ia')) return before && 'szcn'.includes(before) ? swap(1, '') : swap(1, 'i');
  if (ends('ka') || ends('ga') || ends('la')) return swap(1, 'i');
  if (ends('a')) return swap(1, 'y');
  if (ends('o')) return swap(1, 'a');
  if (ends('y')) return swap(1, 'ego');
  if (ends('i')) return swap(0, 'ego');
  if (VOWELS.includes(last) || last === 'é') return word;
  if (n > 4) {
    for (const [end, out] of [['ciek', 'ćka'], ['siek', 'śka'], ['ziek', 'źka'], ['niek', 'ńka']]) if (ends(end)) return swap(4, out);
    if (ends('niec') && w !== 'niemiec') return swap(4, 'ńca');
    if (ends('iec')) return swap(3, 'ca');
  }
  if (multi) for (const [end, out] of [['ek', 'ka'], ['ec', 'ca'], ['eł', 'ła']]) if (ends(end)) return swap(2, out);
  if (ends('ół')) return swap(2, 'oła');
  for (const [end, out] of [['dź', 'zia'], ['ć', 'cia'], ['ń', 'nia'], ['ś', 'sia'], ['ź', 'zia']]) if (ends(end)) return swap(1, out);
  return swap(0, 'a');
}
