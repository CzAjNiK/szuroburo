// Cięższe obliczenia poza głównym wątkiem: planer terenowy i warstwa dróg. Odpowiednik: TerrainStore.kt i RoadStore.kt
import { Files, pack, unpack } from './db.js';
import { distanceMeters, pos, rad } from './geo.js';
import { TerrainRouter, parseRoads } from './router.js';

const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const MAX_BYTES = 40 * 1024 * 1024, MAX_AREAS = 6, MAX_DISTANCE = 35000, /** Powyżej tej odległości pomijamy budynki, bo to większość danych. */ NEAR = 20000, MAX_ROADS = 150, ROADS = 3, BUSY = 'Serwer map terenowych jest zajęty. Spróbuj za chwilę.';
class Problem extends Error { }

async function overpass(server, query, timeout) {
  const r = await fetch(server, { method: 'POST', body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(timeout) });
  if (!r.ok) throw new Problem(BUSY);
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { }
  // Przekroczony limit serwera wraca jako 200 z uwagą i niepełnymi danymi.
  if (!json?.elements || String(json.remark || '').includes('error')) throw new Problem(BUSY);
  return { text, json };
}

// --- planer ---
const contains = (a, p, margin) => { const la = margin / 111195, lo = la / Math.cos(rad(p.lat)); return p.lat - la >= a[0] && p.lat + la <= a[2] && p.lon - lo >= a[1] && p.lon + lo <= a[3]; };
function areaAround(a, b) {
  // Co najmniej ok. 10 × 10 km, żeby kolejne cele i objazdy działały bez zasięgu.
  const d = distanceMeters(a, b), margin = d > NEAR ? 2000 : Math.max(d * .25, 5000 - d / 2, 1500), la = margin / 111195, lo = la / Math.cos(rad(a.lat));
  return [Math.min(a.lat, b.lat) - la, Math.min(a.lon, b.lon) - lo, Math.max(a.lat, b.lat) + la, Math.max(a.lon, b.lon) + lo];
}
const terrainQuery = (box, houses) => `[out:json][timeout:40][maxsize:${houses ? 134217728 : 268435456}][bbox:${box}];
way["highway"]["highway"!~"^(motorway|motorway_link|footway|cycleway|steps|pedestrian|corridor|construction|proposed|platform|bridleway|raceway)$"]${houses ? '' : '["service"!~"^(driveway|parking_aisle)$"]'};
out body geom qt;
(way["waterway"~"^(river|canal)$"];way["natural"="water"];way["railway"="rail"];way["highway"="motorway"];way["natural"~"^(cliff|wood|wetland)$"];way["landuse"="forest"];${houses ? 'way["barrier"~"^(fence|wall)$"];way["landuse"~"^(farmland|meadow|orchard|vineyard|grass)$"];way["natural"~"^(scrub|grassland|heath)$"];relation["landuse"~"^(farmland|meadow)$"];' : ''}relation["natural"~"^(wood|wetland|water)$"];relation["landuse"="forest"];way["leisure"="nature_reserve"];relation["leisure"="nature_reserve"];way["boundary"="national_park"];relation["boundary"="national_park"];);
out body geom qt;
${houses ? 'way["building"];\nout ids center qt;' : '(way["landuse"="residential"];relation["landuse"="residential"];);\nout body geom qt;'}`;

/** Końcówka nazwy map z granicami pól. */
const FIELDS = '.v3';
let recent = null;
async function router(points, legal, lanes, own) {
  const lat = points.map(p => p.lat), lon = points.map(p => p.lon), a = pos(Math.min(...lat), Math.min(...lon)), b = pos(Math.max(...lat), Math.max(...lon));
  if (distanceMeters(a, b) > MAX_DISTANCE) throw new Problem('Trasa sięga dalej niż 35 km. Wybierz bliższy cel albo dojedź najpierw drogami.');
  const saved = (await Files.info('terrain/')).map(f => ({ ...f, area: f.key.slice(8).replace(FIELDS, '').split(',').map(Number) })).filter(f => contains(f.area, a, 300) && contains(f.area, b, 300)).sort((x, y) => y.at - x.at);
  // Mapy sprzed wersji 2.9.5 nie mają granic pól; służą dalej, gdy nowej nie da się pobrać.
  const known = saved.find(f => f.key.endsWith(FIELDS)); let area = known?.area, key = known?.key, text = null;
  if (!known) {
    const box = areaAround(a, b).map(v => v.toFixed(4)).join(','); area = box.split(',').map(Number); key = 'terrain/' + box + FIELDS;
    let problem = 'Brak internetu, a tej okolicy nie ma jeszcze w telefonie.';
    // Gęsto zabudowana okolica może nie zmieścić się z budynkami; wtedy wystarczą obrysy osiedli.
    for (const houses of distanceMeters(a, b) > NEAR ? [false] : [true, false]) {
      for (const s of SERVERS) { try { text = (await overpass(s, terrainQuery(box, houses), 60000)).text; break; } catch (e) { if (e instanceof Problem) problem = e.message; } }
      if (text == null || text.length <= MAX_BYTES / 2) break;
    }
    if (text == null && !saved.length) throw new Problem(problem);
    if (text == null) ({ area, key } = saved[0]);
    else if (text.length > MAX_BYTES) throw new Problem('Okolica jest zbyt gęsto zabudowana. Wybierz bliższy cel.');
    // Brak miejsca w telefonie nie może zatrzymać samej trasy.
    if (text != null) try { await Files.put(key, await pack(text)); await Files.trim('terrain/', MAX_AREAS); } catch { }
  }
  const near = lanes.filter(l => l.points.some(p => contains(area, p, 0))), tracks = own.filter(o => o.points.some(p => contains(area, p, 0))), same = JSON.stringify([key, legal, near, tracks.map(o => [o.id, o.points.length, o.points.reduce((s, p) => s + p.lat + p.lon, 0)])]);
  if (recent?.same === same) return recent.router;
  let json; try { json = JSON.parse(text ?? await unpack((await Files.get(key)).data)); } catch { await Files.remove(key); throw new Problem('Zapisane dane terenu są uszkodzone. Spróbuj jeszcze raz.'); }
  recent = { same, router: new TerrainRouter(json, legal, near, tracks.map(o => o.points)) }; return recent.router;
}
async function route({ from, to, via, legal, lanes, own }) {
  const r = (await router([from, ...via.flat(), to], legal, lanes, own)).routeVia(from, to, via);
  if (!r) throw new Problem(legal ? 'Nie znalazłem legalnej drogi do tego punktu. Możesz wybrać „Dowolnie”.' : 'Na mapie nie ma drogi do tego punktu.');
  return r;
}

/** Kreska przyklejona do dróg. Bez danych o okolicy zostaje taka, jak narysowana. */
async function snap({ around, stroke, reach, legal, lanes, own }) { return (await router([...around, ...stroke], legal, lanes, own)).snap(stroke, reach); }
/** Obiekty do układania linii prostej w widocznym fragmencie mapy. */
async function guides({ around, box, legal, lanes, own }) { return (await router([...around, pos((box[0] + box[2]) / 2, (box[1] + box[3]) / 2)], legal, lanes, own)).guides(box); }
/** Metry przejazdu możliwie bez prawa wjazdu; własne ślady celowo pomijamy, bo same nie dają prawa wjazdu. */
async function closed({ lines, lanes }) { const r = await router(lines.flat(), false, lanes, []); return lines.reduce((n, l) => n + r.closedAlong(l), 0); }

// --- drogi i nazwy na mapie; główne drogi w dużych kwadratach, gęste drogi gruntowe w małych ---
const UNPAVED = 'unpaved|compacted|gravel|fine_gravel|pebblestone|ground|dirt|earth|grass|sand|mud', MAX_AGE = 90 * 24 * 3600 * 1000;
function roadQuery(dirt, b) {
  return !dirt ? `[out:json][timeout:40];node["place"~"^(city|town|village|hamlet)$"]["name"](${b});out qt;way["highway"~"^(motorway|trunk|primary|secondary)$"](${b});out tags geom(${b}) qt;`
    // Lasy przez „body”, bo „tags” gubi obrysy relacji, i w całości: przycięty obrys dałby zły wynik przy krawędzi.
    : `[out:json][timeout:40];way["highway"~"^(track|path)$"](${b})->.d;.d out tags geom(${b}) qt;way["highway"]["highway"!~"^(track|path)$"](${b})->.o;node(w.d)(w.o);out skel qt;(way["waterway"~"^(river|canal)$"](${b});way["natural"="water"](${b});way["railway"="rail"](${b}););out tags geom(${b}) qt;way["highway"~"^(tertiary|unclassified|residential|living_street|road)$"](${b});out tags geom(${b}) qt;way["highway"="service"]["surface"~"^(${UNPAVED})$"](${b});out tags geom(${b}) qt;(way["landuse"="forest"](${b});way["natural"="wood"](${b});relation["landuse"="forest"](${b});relation["natural"="wood"](${b});way["leisure"="nature_reserve"](${b});relation["leisure"="nature_reserve"](${b});way["boundary"="national_park"](${b});relation["boundary"="national_park"](${b}););out body geom qt;`;
}
async function roads({ dirt, row, column, cachedOnly }) {
  const key = `roads/${dirt ? 'g' : 'p'}_${row}_${column}`, saved = await Files.get(key).catch(() => null); let old = null;
  if (saved) try { old = JSON.parse(await unpack(saved.data)); /* Starsze dane nie mają szacowanej sieci. */ if (old.v !== ROADS) old.at = 0; } catch { }
  if (cachedOnly || old && Date.now() - old.at < MAX_AGE) return old && { ...old, stale: Date.now() - old.at >= MAX_AGE };
  const h = dirt ? .1 : .5, w = h * 1.5, s = row * h, l = column * w, box = [s, l, s + h, l + w].map(v => v.toFixed(3)).join(',');
  for (const server of SERVERS) try {
    const { json } = await overpass(server, roadQuery(dirt, box), 50000), data = parseRoads(json.elements, pos(s + h / 2, l + w / 2)), round = p => pos(Math.round(p.lat * 1e6) / 1e6, Math.round(p.lon * 1e6) / 1e6);
    data.lines.forEach(x => { x.points = x.points.map(round); }); data.v = ROADS;
    try { await Files.put(key, await pack(JSON.stringify(data))); await Files.trim('roads/', MAX_ROADS); } catch { }
    return data;
  } catch { }
  return old && { ...old, stale: true };
}

// Zadania planera idą po kolei, żeby dwa pobrania tej samej okolicy nie szły naraz.
let line = Promise.resolve();
onmessage = async ({ data: { id, type, args } }) => {
  try {
    const run = type !== 'roads' ? (line = line.catch(() => { }).then(() => ({ snap, guides, closed }[type] ?? route)(args))) : roads(args);
    postMessage({ id, result: await run });
  } catch (e) { postMessage({ id, error: e instanceof Problem ? e.message : 'Nie udało się policzyć trasy.' }); }
};
