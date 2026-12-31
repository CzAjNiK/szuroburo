// Tory i leśniczówki z publicznych map oraz zmniejszanie zdjęć. Odpowiedniki: MapSpots.kt, PlacePhotos.kt
import { Files, prefs } from './db.js';
import { distanceMeters, rad } from './geo.js';
import { changed } from './settings.js';

/** Warstwy niezależne od miejsc ekipy; id to klucz ukrycia w legendzie. */
export const SPOT_KINDS = [
  { id: 'mxtrack', label: 'Tory cross/enduro', legend: 'Do 60 km, z OpenStreetMap', icon: 'mx_track', placeType: 'legal' },
  { id: 'lodge', label: 'Leśniczówki', legend: 'Do 60 km, z publicznych rejestrów', icon: 'cone', placeType: 'lodge' },
  { id: 'peak', label: 'Górki i szczyty', legend: 'Wzniesienia do 60 km, z OpenStreetMap', emoji: '😏' }
];
export const spotKind = id => SPOT_KINDS.find(k => k.id === id);

/** Ustawienie legendy, wspólne dla mapy ekipy i ekranu trasy. */
const filter = prefs('gta_mode');
export const hiddenKinds = () => new Set(filter.get('hidden', []));
export function saveHidden(set) { filter.set({ hidden: [...set] }); changed(); }

const RADIUS = 60000, SAME_LODGE = 500, SAME_TRACK = 700, MOVED = 15000, DAY = 86400000, MAX_AGE = 90 * DAY;
const REGISTER = 'https://mapy.geoportal.gov.pl/wss/service/PZGiK/PRNG/WFS/GeographicalNames';
export const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const near = (list, p) => list.filter(s => distanceMeters(s.pos, p) <= RADIUS);
const fileOf = kind => 'spots:' + kind;

/** Punkty wokół kierowcy: najpierw z pamięci telefonu, potem odświeżone. Ukryta warstwa nie używa internetu. */
export const spotLayers = { mxtrack: [], lodge: [], peak: [] };
const seen = {};
export function updateSpots(around, hidden) {
  if (!around) return;
  const cell = `${Math.trunc(around.lat * 12)}:${Math.trunc(around.lon * 8)}`;
  for (const { id } of SPOT_KINDS) {
    const visible = !hidden.has(id), key = `${visible}:${cell}`; if (seen[id] === key) continue; seen[id] = key;
    (async () => {
      const file = (await Files.get(fileOf(id)).catch(() => null))?.data;
      if (file) { spotLayers[id] = near(file.spots, around); changed(); }
      if (!visible || file && distanceMeters(file.center, around) < MOVED && Date.now() - file.at < file.age) return;
      const fresh = await load(id, around); if (fresh) { spotLayers[id] = fresh; changed(); }
    })().catch(() => { });
  }
}
async function load(kind, p) {
  let spots, age = MAX_AGE;
  if (kind === 'mxtrack') { spots = await tracks(p); if (!spots) return null; }
  else if (kind === 'peak') { spots = await peaks(p); if (!spots) return null; }
  else {
    const [official, community] = await Promise.all([register(p).catch(() => null), lodges(p)]);
    if (!official && !community) return null;
    spots = []; for (const l of [...official || [], ...community || []]) if (spots.every(s => distanceMeters(s.pos, l.pos) >= SAME_LODGE)) spots.push(l);
    // Gdy jedno ze źródeł nie odpowiedziało, próbujemy znowu następnego dnia.
    if (!official || !community) age = DAY;
  }
  spots = near(spots, p); await Files.put(fileOf(kind), { center: p, at: Date.now(), age, spots }); return spots;
}

/** Widoczne warstwy bez punktów, które ekipa dodała już sama. */
export const publicSpots = (hidden, places) => SPOT_KINDS.filter(k => !hidden.has(k.id)).flatMap(k => spotLayers[k.id].filter(s => !places.some(p => p.type === k.placeType && distanceMeters(p.start, s.pos) < SAME_TRACK)));
/** To samo dla ekranu trasy: tory i leśniczówki ekipy dochodzą jako zwykłe punkty. */
export function rideSpots(hidden, places) {
  const own = places.filter(p => SPOT_KINDS.some(k => k.placeType === p.type && !hidden.has(k.id)) && !hidden.has(p.type));
  return [...publicSpots(hidden, own), ...own.map(p => {
    const kind = SPOT_KINDS.find(k => k.placeType === p.type).id, known = spotLayers[kind].map(s => [distanceMeters(s.pos, p.start), s]).filter(a => a[0] < SAME_TRACK).sort((a, b) => a[0] - b[0])[0]?.[1];
    return { kind, name: p.name, pos: p.start, details: [p.description || null, p.author ? `Dodane przez: ${p.author}` : null, ...known?.details || []].filter(Boolean), website: known?.website ?? null, phone: known?.phone ?? null, crew: true };
  })];
}

const spot = (kind, name, pos, details = [], website = null, phone = null) => ({ kind, name, pos, details, website, phone, crew: false });
export async function fetchText(url, body = null, timeout = 35000) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), timeout);
  try { const r = await fetch(url, body == null ? { signal: stop.signal } : { method: 'POST', body: new URLSearchParams({ data: body }), signal: stop.signal }); if (r.status !== 200) throw new Error(`Kod ${r.status}`); return await r.text(); } finally { clearTimeout(timer); }
}
/** Leśniczówki z Państwowego Rejestru Nazw Geograficznych. */
async function register(p) {
  const la = 60 / 111.195, lo = la / Math.cos(rad(p.lat)), n = v => v.toFixed(2);
  const query = '<fes:Filter xmlns:fes="http://www.opengis.net/fes/2.0" xmlns:gml="http://www.opengis.net/gml/3.2"><fes:And><fes:PropertyIsEqualTo><fes:ValueReference>RODZAJOBIEKTU</fes:ValueReference><fes:Literal>leśniczówka</fes:Literal></fes:PropertyIsEqualTo>'
    + `<fes:BBOX><gml:Envelope srsName="urn:ogc:def:crs:EPSG::4326"><gml:lowerCorner>${n(p.lat - la)} ${n(p.lon - lo)}</gml:lowerCorner><gml:upperCorner>${n(p.lat + la)} ${n(p.lon + lo)}</gml:upperCorner></gml:Envelope></fes:BBOX></fes:And></fes:Filter>`;
  const parts = await Promise.all(['M1_UrzedoweNazwyMiejscowosci', 'M2_PozostaleNazwyMiejscowosci'].map(async type => {
    const text = await fetchText(`${REGISTER}?${new URLSearchParams({ service: 'WFS', version: '2.0.0', request: 'GetFeature', typenames: 'ms:' + type, srsName: 'urn:ogc:def:crs:EPSG::4326', filter: query })}`);
    if (!text.includes('FeatureCollection')) throw new Error('Nieoczekiwana odpowiedź rejestru');
    const doc = new DOMParser().parseFromString(text, 'application/xml'), one = (el, tag) => el.getElementsByTagNameNS('*', tag)[0]?.textContent.trim() || '';
    return [...doc.getElementsByTagNameNS('*', 'member')].flatMap(m => { const at = one(m, 'pos').split(' ').map(Number); return at.length === 2 && at.every(Number.isFinite) ? [spot('lodge', lodgeName(one(m, 'NAZWAGLOWNA')), { lat: at[0], lon: at[1] })] : []; });
  }));
  return parts.flat();
}
const around = p => `(around:${RADIUS},${p.lat.toFixed(2)},${p.lon.toFixed(2)})`;
/** Siedziby nadleśnictw to biura, a nie leśniczówki. */
async function lodges(p) {
  const at = around(p), found = await overpass(`(nwr["office"="forestry"]${at};nwr["building"]["name"~"le[sś]nicz",i]${at};);`);
  return found?.filter(([t]) => /le[sś]nicz|(^|\s)le[sś]nictwo/i.test((t.name || '').trim())).map(([t, pos]) => spot('lodge', lodgeName(t.name.trim()), pos)) ?? null;
}
const lodgeName = name => !name.trim() ? 'Leśniczówka' : /le[sś]ni/i.test(name) ? name : `Leśniczówka ${name}`;
/** Serwer odrzuca kilka zapytań naraz z jednego telefonu, więc warstwy czekają na siebie. */
let turn = Promise.resolve();
const overpass = what => turn = turn.then(() => query(what));
async function query(what) {
  for (const server of OVERPASS) try {
    const o = JSON.parse(await fetchText(server, `[out:json][timeout:30];${what}out center tags;`));
    if (!o.elements || (o.remark || '').includes('error')) throw new Error('Serwer zajęty');
    return o.elements.flatMap(e => { const at = e.center || e; return at.lat == null ? [] : [[e.tags || {}, { lat: at.lat, lon: at.lon }, e.type[0] + e.id]]; });
  } catch { }
  return null;
}
async function tracks(p) {
  const found = await overpass(`nwr["sport"~"motocross|enduro"]${around(p)};`); if (!found) return null;
  // Odpadają obiekty nieczynne, zamknięte i zwykłe drogi, po których ktoś tylko jeździ.
  const pieces = found.filter(([t]) => (!t.highway || t.highway === 'raceway') && t.access !== 'no' && t.disused !== 'yes' && t.abandoned !== 'yes')
    .sort((a, b) => !a[0].name?.trim() - !b[0].name?.trim() || (a[0].leisure !== 'sports_centre') - (b[0].leisure !== 'sports_centre'));
  // Kawałki jednego toru są w mapie osobnymi liniami.
  const groups = []; for (const t of pieces) { const g = groups.find(g => distanceMeters(g[0][1], t[1]) <= SAME_TRACK); g ? g.push(t) : groups.push([t]); }
  return groups.map(g => trackSpot(g.map(x => x[0]), g[0][1]));
}
/** Od najwyższej. rank: 2 to najwyższe 10% okolicy, 1 reszta wyższej połowy, 0 małe i bez podanej wysokości. */
async function peaks(p) {
  const found = await overpass(`nwr["natural"~"^(peak|hill)$"]${around(p)};`); if (!found) return null;
  const list = found.map(([t, pos, id]) => { const m = parseFloat((t.ele || '').replace(',', '.')); return { t, pos, id, ele: Number.isFinite(m) ? m : null }; }).filter(x => distanceMeters(x.pos, p) <= RADIUS).sort((a, b) => (b.ele ?? -Infinity) - (a.ele ?? -Infinity) || 0), known = list.filter(x => x.ele != null).length;
  return list.map(({ t, pos, id, ele }, i) => ({ ...spot('peak', (t.name?.trim() || 'Górka').slice(0, 60), pos, ele == null ? [] : [`Wysokość: ${Math.round(ele)} m n.p.m.`]), id, rank: ele == null || i >= known / 2 ? 0 : i < known / 10 ? 2 : 1 }));
}
const GROUND = { sand: 'piasek', dirt: 'ziemia', ground: 'ziemia', earth: 'ziemia', grass: 'trawa', gravel: 'żwir', fine_gravel: 'żwir', mud: 'błoto' };
function trackSpot(tags, pos) {
  const first = (...keys) => { for (const k of keys) for (const t of tags) { const v = (t[k] || '').trim(); if (v) return v; } return null; };
  const ground = [...new Set((first('surface') || '').split(/[/;]/).map(s => GROUND[s.trim()]).filter(Boolean))].join(', ');
  const street = first('addr:street', 'addr:place'), address = [street && street + (first('addr:housenumber') ? ` ${first('addr:housenumber')}` : ''), first('addr:city')].filter(Boolean).join(', '), fee = first('fee');
  const details = [
    address && `Adres: ${address}`, first('operator') && `Zarządca: ${first('operator')}`, first('opening_hours') && `Godziny: ${first('opening_hours')}`, ground && `Nawierzchnia: ${ground}`,
    fee === 'yes' ? 'Wstęp płatny' : fee === 'no' ? 'Wstęp bezpłatny' : null, first('access') === 'private' && 'Teren prywatny', first('description')?.slice(0, 200)
  ].filter(Boolean);
  return spot('mxtrack', (first('name') || 'Tor motocrossowy').slice(0, 60), pos, details, link(first('website', 'contact:website', 'url'), first('contact:facebook', 'facebook')), first('phone', 'contact:phone', 'contact:mobile')?.split(';')[0].trim() || null);
}
/** Mapę może edytować każdy, więc przepuszczamy tylko zwykłe adresy stron. */
function link(site, facebook) {
  const raw = (site || facebook && (facebook.includes('.') ? facebook : `https://www.facebook.com/${facebook}`))?.split(';')[0].trim(); if (!raw) return null;
  try { const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); return u.hostname.includes('.') && !u.username ? u.href : null; } catch { return null; }
}

/** Mała kopia JPEG. Zapis od nowa usuwa dane aparatu, w tym położenie GPS. */
/** Kwadrat ze środka zdjęcia w base64; zapis od nowa usuwa dane aparatu, w tym położenie. */
export async function shrinkAvatar(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode(); const w = img.naturalWidth, h = img.naturalHeight, side = Math.min(w, h); if (!side) throw new Error('To nie jest zdjęcie');
    const c = document.createElement('canvas'); c.width = c.height = 192; c.getContext('2d').drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, 192, 192);
    for (let q = 85; ; q -= 15) { const text = c.toDataURL('image/jpeg', q / 100).split(',')[1]; if (text.length <= 40000 || q < 30) return text; }
  } finally { URL.revokeObjectURL(url); }
}
export async function shrinkPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    // iOS sam obraca obraz według danych aparatu.
    const w = img.naturalWidth, h = img.naturalHeight; if (!w || !h) throw new Error('To nie jest zdjęcie');
    const k = Math.min(1, 1280 / Math.max(w, h)), c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    for (let q = 82; ; q -= 10) {
      const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', q / 100)); if (!blob) throw new Error('Nie udało się zapisać zdjęcia');
      if (blob.size <= 300 * 1024 || q <= 42) return blob.arrayBuffer();
    }
  } finally { URL.revokeObjectURL(url); }
}
