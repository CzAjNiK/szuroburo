// Planer dla motocykla terenowego na danych OpenStreetMap i warstwa dróg na mapie.
// Odpowiednik: terrain/TerrainRouter.kt oraz RoadStore.parse. Działa w wątku worker.js.
import { pos, clamp, rad, everyMeters, samePos, pairs, RouteGeometry, lineLength } from './geo.js';

const M = 111194.93, CELL = 60, STEP = 20, GAP = 130, MAX_OFF_MAP = 1500, MAX_SHORTCUT = 350, FOREST_RATE = 2.5, CROSS_RATE = 2.5, ON_ROAD = 20, CONNECTED = 4000, LANE_RATE = .6, LANE_END = 80;
/** W trybie „Legalnie” las i zakaz to ostateczność: planer nadłoży 40 lub 80 m, żeby ominąć jeden metr. */
const CLOSED_RATE = 40, REFUSED_RATE = 80, CLOSED_CROSS = 60, /** Cudze pole poza życzeniem kierowcy też nie jest drogą. */ FIELD_RATE = 45;
/** Przejechane odcinki: koszt, dokładność GPS i zasięg łączenia końców z siecią. */
const OWN_RATE = .8, OWN_NEAR = 15, OWN_END = 40;
/** Najdłuższa przerwa między drogami, które na mapie się nie stykają, i jej koszt. */
const MAX_GAP = 80, /** Dwa ślepe końce naprzeciw siebie to zwykle jedna droga z przerwą. */ MAX_LINK = 150, GAP_RATE = 5, NET = 100;
const UNPAVED = new Set(['unpaved', 'compacted', 'gravel', 'fine_gravel', 'pebblestone', 'ground', 'dirt', 'earth', 'grass', 'sand', 'mud']);
const OPEN = new Set(['yes', 'permissive', 'designated', 'destination', 'official']);
const tag = (t, k) => t[k] || '';
// Najdokładniejszy znak ma pierwszeństwo: „motorcycle” przed ogólnym „access”.
export const sign = t => t.motorcycle || t.motor_vehicle || t.vehicle || t.access || null;
const isLake = t => t.natural === 'water' && !['river', 'stream', 'canal', 'ditch'].includes(t.water);
const isArea = t => t.landuse === 'forest' || t.natural === 'wood' || t.natural === 'wetland';
const isProtected = t => t.leisure === 'nature_reserve' || t.boundary === 'national_park';
const dirt = t => t.highway === 'track' || t.highway === 'path';
/** Pole, łąka i zarośla: nie przeszkadzają w jeździe, a ich skraj to częsty przejazd. */
const isField = t => !t.highway && !t.waterway && (/^(farmland|meadow|orchard|vineyard|grass)$/.test(t.landuse) || /^(scrub|grassland|heath)$/.test(t.natural));
/** Obiekt, wzdłuż którego można ułożyć linię prostą. */
const guideKind = t => isField(t) ? 'field' : t.highway ? 'road' : t.railway ? 'rail' : t.waterway || t.natural === 'water' || t.natural === 'wetland' ? 'water' : t.landuse === 'forest' || t.natural === 'wood' ? 'wood' : t.natural === 'cliff' ? 'cliff' : t.barrier ? 'fence' : null;
/** Droga leśna lub polna z zakazem: jedziemy nią, ale z ostrzeżeniem. */
export const banned = t => { const s = sign(t); return dirt(t) && s != null && !OPEN.has(s); };
/** Mnożnik długości albo null, gdy drogi nie wolno użyć. */
export function rate(t) {
  const s = sign(t);
  if (s != null && !OPEN.has(s) && (!dirt(t) || s === 'private' || s === 'customers' || s === 'no' && t.access === 'private')) return null;
  switch (t.highway) {
    case 'track': return 1;
    case 'path': return s == null && ['bicycle', 'foot', 'horse'].some(k => t[k] === 'designated') ? null : 1.25;
    case 'unclassified': case 'road': return 1.5;
    case 'service': return tag(t, 'service') ? 6 : 1.8;
    case 'tertiary': case 'tertiary_link': return 2;
    case 'residential': case 'secondary': case 'secondary_link': return 3;
    case 'living_street': case 'primary': case 'primary_link': return 5;
    case 'trunk': case 'trunk_link': return 8;
    default: return null;
  }
}

/** Obszary jako przedziały w wierszach co STEP metrów, żeby sprawdzenie punktu było szybkie. */
export class Mask {
  rows = new Map();
  /** Zamalowuje wnętrze pierścieni; reguła parzystości sama wycina polany. */
  fill(lines) {
    const crossings = new Map();
    for (const l of lines) for (let i = 1; i < l.length; i++) {
      let a = l[i - 1], b = l[i]; if (a[1] > b[1]) [a, b] = [b, a];
      for (let r = Math.ceil(a[1] / STEP - .5), end = Math.ceil(b[1] / STEP - .5); r < end; r++) { const y = (r + .5) * STEP; let row = crossings.get(r); if (!row) crossings.set(r, row = []); row.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1])); }
    }
    for (const [r, xs] of crossings) {
      xs.sort((p, q) => p - q);
      for (let i = 0; i + 1 < xs.length; i += 2) { const from = Math.floor(xs[i] / STEP), to = Math.floor(xs[i + 1] / STEP); if (to > from) { let row = this.rows.get(r); if (!row) this.rows.set(r, row = { list: [], sorted: false }); row.list.push([from, to]); row.sorted = false; } }
    }
  }
  has(x, y) {
    const row = this.rows.get(Math.floor(y / STEP)); if (!row) return false;
    if (!row.sorted) { row.list.sort((a, b) => a[0] - b[0]); const out = []; for (const s of row.list) { const last = out[out.length - 1]; if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]); else out.push([...s]); } row.list = out; row.sorted = true; }
    const c = Math.floor(x / STEP), l = row.list; let lo = 0, hi = l.length - 1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (c < l[m][0]) hi = m - 1; else if (c >= l[m][1]) lo = m + 1; else return true; }
    return false;
  }
}

class Heap {
  a = [];
  get size() { return this.a.length; }
  push(c, n) { const a = this.a; let i = a.length; a.push([c, n]); while (i) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() { const a = this.a, top = a[0], last = a.pop(); if (a.length) { a[0] = last; let i = 0; for (;;) { let k = 2 * i + 1; if (k >= a.length) break; if (k + 1 < a.length && a[k + 1][0] < a[k][0]) k++; if (a[i][0] <= a[k][0]) break; [a[i], a[k]] = [a[k], a[i]]; i = k; } } return top; }
}
const cellKey = (gx, gy) => gx * 4194304 + gy;
const cell = (x, y) => cellKey(Math.floor(x / CELL), Math.floor(y / CELL));
const put = (map, key, v) => { const l = map.get(key); if (l) l.push(v); else map.set(key, [v]); };
const dedupe = list => list.filter((p, i) => !i || !samePos(list[i - 1], p));

/**
 * Szuka najtańszej drogi, a nie najkrótszej. W trybie legal odpadają zakazy i drogi bez wyraźnej zgody w lesie
 * (ustawa o lasach, art. 29), parku narodowym i rezerwacie. Bez niego trafiają do ostrzeżenia. Teren prywatny odpada zawsze.
 */
export class TerrainRouter {
  /** own to linie przejechane przez użytkownika. */
  constructor(osm, legal = false, lanes = [], own = []) {
    this.net = new Map(); this.town = new Mask(); this.legal = legal; this.xs = []; this.ys = []; this.edges = []; this.adjacent = []; this.houses = new Map(); this.barriers = new Map();
    this.forest = new Mask(); this.swamp = new Mask(); this.park = new Mask(); this.lake = new Mask();
    const all = osm.elements || [];
    let first = null; for (const e of all) { first = e.geometry?.[0] || e.center; if (first) break; }
    this.lat0 = first?.lat || 0; this.lon0 = first?.lon || 0; this.kx = Math.cos(rad(this.lat0)) * M;
    const pt = g => g ? [this.x(g.lon), this.y(g.lat)] : null;
    for (const e of all) if (e.center) { const p = pt(e.center); put(this.houses, cell(p[0], p[1]), p); }
    // W dużym obszarze nie pobieramy budynków; zabudowę znamy wtedy z obrysów osiedli.
    if (!this.houses.size) for (const e of all) if (e.tags?.landuse === 'residential') this.town.fill((e.members ? e.members.map(m => m.geometry).filter(Boolean) : e.geometry ? [e.geometry] : []).map(g => g.filter(Boolean).map(pt)));
    // Lasy najpierw, bo od nich zależy, czy droga jest otwarta dla motocykla.
    for (const e of all) {
      const t = e.tags; if (!t || !isArea(t) && !isProtected(t) && !isLake(t)) continue;
      const rings = e.members ? e.members.map(m => m.geometry).filter(Boolean) : e.geometry ? [e.geometry] : [], lines = rings.map(g => g.filter(Boolean).map(pt));
      if (isArea(t)) (t.natural === 'wetland' ? this.swamp : this.forest).fill(lines);
      if (isProtected(t)) this.park.fill(lines);
      if (isLake(t)) this.lake.fill(lines);
    }
    // Same odwołania do obrysów; linie powstają dopiero przy rysowaniu prostej.
    this.shapes = []; for (const e of all) { const kind = e.tags && guideKind(e.tags); if (kind) for (const g of e.members ? e.members.map(m => m.geometry) : [e.geometry]) if (g) this.shapes.push([kind, g]); }
    const index = new Map(), wall = line => { for (const [p, q] of pairs(line)) if (p && q) this.addBarrier([p[0], p[1], q[0], q[1], wet]); }; let wet = false;
    for (const e of all) {
      const t = e.tags; if (!t) continue; wet = !!t.waterway || t.natural === 'water';
      // Jezioro będące rezerwatem nadal jest przeszkodą, sama granica rezerwatu nie.
      if (isArea(t) || isField(t) || t.landuse === 'residential' || isProtected(t) && !t.natural && !t.waterway) continue;
      // Duże jeziora i rzeki są relacją złożoną z wielu brzegów.
      if (e.members) { for (const m of e.members) if (m.geometry) wall(m.geometry.map(pt)); continue; }
      if (!e.geometry) continue;
      // Punkty spoza pobranego obszaru są w odpowiedzi puste.
      const pts = e.geometry.map(pt), highway = tag(t, 'highway');
      // Przepust i most pozwalają przejechać nad wodą lub torami.
      if (!highway || highway === 'motorway') { if (!t.tunnel) wall(pts); continue; }
      const r = rate(t); if (r == null || !e.nodes) continue;
      const refused = banned(t), unsigned = dirt(t) && sign(t) == null, terrain = dirt(t);
      const against = t.oneway === '-1', oneway = t.oneway === 'yes' || t.oneway === '1' || t.junction === 'roundabout' || against;
      let previous = -1;
      pts.forEach((p, i) => {
        let id = -1;
        if (p && i < e.nodes.length) { id = index.get(e.nodes[i]) ?? -1; if (id < 0) index.set(e.nodes[i], id = this.node(p[0], p[1])); }
        if (id >= 0 && previous >= 0 && id !== previous) {
          const x1 = this.xs[previous], y1 = this.ys[previous], x2 = this.xs[id], y2 = this.ys[id], length = Math.hypot(x2 - x1, y2 - y1);
          let ban = refused; if (!ban && unsigned) { const c = this.closedLength(x1, y1, x2, y2); ban = c > 40 || c > length / 2; }
          const near = this.housesAlong(x1, y1, x2, y2, 35) || (this.town.has((x1 + x2) / 2, (y1 + y2) / 2) ? length / 60 : 0);
          this.join({ a: against ? id : previous, b: against ? previous : id, length, cost: ban && legal ? length * (refused ? REFUSED_RATE : CLOSED_RATE) : r * (length + 2 * Math.min(length, near * 60)), kind: terrain ? 'T' : 'R', oneway, built: near > 0, banned: ban, green: (!ban || !legal) && (terrain || UNPAVED.has(t.surface)) });
        }
        previous = id;
      });
    }
    if (this.edges.length) for (const l of lanes) if (l.allowed || !legal) this.addLane(l);
    if (this.edges.length) for (const line of own) this.addOwn(line);
    this.addGaps(); this.edges = this.edges.filter(e => !e.gone);
    if (!legal) this.addForestShortcuts();
    this.findParts();
  }
  x(lon) { return (lon - this.lon0) * this.kx; }
  y(lat) { return (lat - this.lat0) * M; }
  pos(x, y) { return pos(this.lat0 + y / M, this.lon0 + x / this.kx); }
  get isEmpty() { return !this.edges.length; }
  node(x, y) { this.xs.push(x); this.ys.push(y); this.adjacent.push([]); return this.xs.length - 1; }
  /** Komórki siatki co NET metrów, przez które przechodzi prostokąt. */
  cells(x1, y1, x2, y2, visit) { const a = Math.floor(Math.min(x1, x2) / NET), b = Math.floor(Math.max(x1, x2) / NET), c = Math.floor(Math.min(y1, y2) / NET), d = Math.floor(Math.max(y1, y2) / NET); for (let x = a; x <= b; x++) for (let y = c; y <= d; y++) visit(cellKey(x, y)); }
  /** Drogi nie dalej niż reach, od najbliższej: [{e, t, x, y, d}]. */
  roadsNear(px, py, reach, net = this.net) {
    const seen = new Set(), out = [];
    this.cells(px - reach, py - reach, px + reach, py + reach, k => { for (const e of net.get(k) || []) if (!e.gone && !seen.has(e)) { seen.add(e); const n = this.nearest(e, px, py); if (n.d <= reach) out.push({ e, ...n }); } });
    return out.sort((a, b) => a.d - b.d);
  }
  join(e) { if (e.kind !== 'X') this.cells(this.xs[e.a], this.ys[e.a], this.xs[e.b], this.ys[e.b], k => put(this.net, k, e)); this.edges.push(e); this.adjacent[e.a].push(e); this.adjacent[e.b].push(e); }
  nearest(e, px, py) {
    const ax = this.xs[e.a], ay = this.ys[e.a], dx = this.xs[e.b] - ax, dy = this.ys[e.b] - ay, t = e.length === 0 ? 0 : clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0, 1), x = ax + t * dx, y = ay + t * dy;
    return { t, x, y, d: Math.hypot(x - px, y - py) };
  }
  /** Droga ekipy jest najtańsza, więc planer wybiera ją domyślnie. */
  addLane(lane) { this.addLine(everyMeters(lane.points, 15).map(p => [this.x(p.lon), this.y(p.lat)]), LANE_RATE, LANE_END, { allowed: lane.allowed }); }
  addLine(line, rate, reach, { allowed = false, own = false }) {
    const old = new Set(), ids = line.map(p => this.node(p[0], p[1])), ends = ids.map((id, i) => this.roadsNear(this.xs[id], this.ys[id], i === 0 || i === ids.length - 1 ? reach : 12).filter(n => !old.has(n.e)));
    for (const [a, b] of pairs(ids)) {
      const x1 = this.xs[a], y1 = this.ys[a], x2 = this.xs[b], y2 = this.ys[b], length = Math.hypot(x2 - x1, y2 - y1), banned = !allowed && this.closedLength(x1, y1, x2, y2) > length / 2;
      if (length) this.join({ a, b, length, cost: length * rate, kind: 'T', oneway: false, built: this.housesAlong(x1, y1, x2, y2, 35) > 0, banned, own, green: true });
    }
    ids.forEach((id, i) => this.link(id, ends[i], CROSS_RATE));
  }
  /**
   * Przejechany odcinek. Tam, gdzie biegnie znaną drogą, tylko ją wyróżnia, bo dwie równoległe linie
   * z drgań GPS psułyby trasę; resztę dodaje jako nową drogę i łączy z siecią.
   */
  addOwn(points) {
    const line = everyMeters(points, 15).map(p => [this.x(p.lon), this.y(p.lat)]), hits = new Map(); if (line.length < 2) return;
    const on = line.map((p, i) => {
      const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
      const n = this.roadsNear(p[0], p[1], OWN_NEAR).find(({ e }) => Math.abs((this.xs[e.b] - this.xs[e.a]) * dx + (this.ys[e.b] - this.ys[e.a]) * dy) >= .7 * e.length * l);
      if (n) hits.set(n.e, (hits.get(n.e) || 0) + 1); return !!n;
    });
    for (const [e, count] of hits) if (!e.own && count * 15 >= e.length * .6) { e.own = true; if (e.kind === 'T') { e.green = true; e.cost = Math.min(e.cost, e.length * OWN_RATE); } }
    for (let i = 0; i < line.length; i++) if (!on[i]) {
      let j = i; while (j + 1 < line.length && !on[j + 1]) j++;
      const run = line.slice(Math.max(0, i - 1), j + 2); if (pairs(run).reduce((s, [a, b]) => s + Math.hypot(b[0] - a[0], b[1] - a[1]), 0) >= 30) this.addLine(run, OWN_RATE, OWN_END, { own: true });
      i = j;
    }
  }
  /** Łączy węzeł z najbliższą drogą z listy, o ile po drodze nie ma wody, torów ani płotu. */
  link(id, roads, rate) {
    const px = this.xs[id], py = this.ys[id], n = roads.find(n => !this.crosses(px, py, n.x, n.y)); if (!n) return;
    const { e, t } = n, at = t <= 0 ? e.a : t >= 1 ? e.b : this.node(n.x, n.y), part = (a, b, k) => this.join({ ...e, a, b, length: e.length * k, cost: e.cost * k, gone: false });
    if (at !== e.a && at !== e.b && !e.gone) { this.drop(e); part(e.a, at, t); part(at, e.b, 1 - t); }
    else if (at !== e.a && at !== e.b) return this.link(id, this.roadsNear(px, py, n.d + 1), rate);
    this.join({ a: at, b: id, length: n.d, cost: n.d * rate, kind: 'X', oneway: false, built: false, banned: this.closedLength(px, py, n.x, n.y) > n.d / 2 });
  }
  /** Podzielona droga znika, a zostają jej dwie części. */
  drop(e) { e.gone = true; for (const n of [e.a, e.b]) this.adjacent[n] = this.adjacent[n].filter(x => x !== e); }
  /** Ślepe końce dróg, które w terenie łączą się przez skraj pola, a na mapie dzieli je kilkadziesiąt metrów. */
  addGaps() {
    const ends = []; this.adjacent.forEach((a, i) => { if (a.length === 1 && a[0].kind !== 'X') ends.push(i); });
    for (const id of ends) {
      const px = this.xs[id], py = this.ys[id]; if (this.forest.has(px, py) || this.park.has(px, py)) continue;
      const close = this.reached(id, 300), n = this.roadsNear(px, py, MAX_LINK).find(({ e, t, x, y, d }) => (d <= MAX_GAP || (t <= 0 || t >= 1) && this.adjacent[t <= 0 ? e.a : e.b].length === 1) && !close.has(e.a) && !close.has(e.b) && !this.crosses(px, py, x, y) && !this.closedLength(px, py, x, y) && !this.housesAlong(px, py, x, y, 15));
      if (n) this.link(id, [n], GAP_RATE);
    }
  }
  /** Węzły, do których da się dojechać drogami w promieniu limit metrów. */
  reached(id, limit) {
    const dist = new Map([[id, 0]]), queue = new Heap(); queue.push(0, id);
    while (queue.size) { const [d, n] = queue.pop(); if (d > dist.get(n)) continue; for (const e of this.adjacent[n]) { const m = e.a === n ? e.b : e.a, k = d + e.length; if (k <= limit && k < (dist.get(m) ?? Infinity)) { dist.set(m, k); queue.push(k, m); } } }
    return dist;
  }
  /** Numeruje oddzielne kawałki sieci, żeby start obok urwanej drogi nie zablokował całej trasy. */
  findParts() {
    this.part = new Int32Array(this.xs.length).fill(-1); let count = 0;
    for (let i = 0; i < this.part.length; i++) if (this.part[i] < 0) { const todo = [i]; this.part[i] = count; while (todo.length) for (const e of this.adjacent[todo.pop()]) for (const m of [e.a, e.b]) if (this.part[m] < 0) { this.part[m] = count; todo.push(m); } count++; }
  }
  /**
   * Przykleja kreskę do dróg: najpierw zielonych i przejechanych, potem pozostałych. Tam, gdzie w zasięgu palca nie ma
   * żadnej, trzyma się skraju pola, lasu albo płotu, a bez nich zostaje bez zmian. Wybiera ciąg dróg najlepiej pasujący do całej kreski, a nie najbliższą drogę w każdym punkcie.
   */
  snap(stroke, reach) {
    const shape = new RouteGeometry(stroke), step = clamp(reach / 2, 12, 60), n = Math.max(1, Math.ceil(shape.total / step)); if (shape.total < 5) return stroke;
    const gap = shape.total / n, limit = gap * 2 + reach * 2 + 50, layers = []; this.addRims(stroke, reach);
    for (let i = 0; i <= n; i++) {
      const p = shape.at(gap * i), x = this.x(p.lon), y = this.y(p.lat), q = shape.at(Math.max(0, gap * (i - 1))), r = shape.at(Math.min(shape.total, gap * (i + 1))), vx = this.x(r.lon) - this.x(q.lon), vy = this.y(r.lat) - this.y(q.lat);
      // Droga biegnąca w poprzek kreski nie może jej ściągnąć w bok.
      const across = e => { const ex = this.xs[e.b] - this.xs[e.a], ey = this.ys[e.b] - this.ys[e.a]; return (vx * ey - vy * ex) ** 2 / ((vx * vx + vy * vy) * (ex * ex + ey * ey) || 1); };
      const roads = [...this.roadsNear(x, y, reach), ...this.roadsNear(x, y, reach, this.rims)].map(c => ({ ...c, fit: c.d + across(c.e) * reach * .5 + (c.e.kind === 'E' ? reach * .3 : c.e.green ? 0 : reach * .35) + (this.legal && c.e.banned && !c.e.own ? reach * .2 : 0) })).sort((a, b) => a.fit - b.fit).slice(0, 8);
      const layer = [...roads, { e: null, x, y, fit: reach * 1.1 }].map(c => ({ ...c, cost: Infinity, from: null, path: null })), before = layers[i - 1];
      if (!before) for (const c of layer) c.cost = c.fit;
      else for (const b of before) {
        const paths = b.e && this.pathsFrom(b, limit);
        for (const c of layer) {
          let extra, path = null;
          if (!b.e || !c.e) extra = !b.e && !c.e ? 0 : reach * .6;
          else {
            let length = Infinity;
            if (b.e === c.e) length = Math.abs(b.t - c.t) * b.e.length;
            for (const [node, rest] of [[c.e.a, c.e.length * c.t], [c.e.b, c.e.length * (1 - c.t)]]) { const d = paths.dist.get(node); if (d != null && d + rest < length) { length = d + rest; path = [paths, node]; } }
            extra = Math.abs(length - gap);
            // Skraj nie łączy się z drogami na mapie, więc wjeżdża się na niego i zjeżdża wprost.
            if (b.e.kind === 'E' || c.e.kind === 'E') { const jump = Math.hypot(c.x - b.x, c.y - b.y), k = Math.abs(jump - gap) + reach * .6; if (b.e !== c.e && jump <= limit && !(length <= limit && extra <= k)) { length = jump; extra = k; path = null; } }
            if (length > limit) continue;
          }
          const cost = b.cost + extra + c.fit; if (cost < c.cost) { c.cost = cost; c.from = b; c.path = path; }
        }
      }
      layers.push(layer);
    }
    let best = layers[n].reduce((a, b) => b.cost < a.cost ? b : a), on = 0; const out = [];
    for (let c = best; c; c = c.from) { if (c.e) on++; out.push([c.x, c.y]); if (c.path) for (let [{ prev }, node] = c.path; node != null; node = prev.get(node)) out.push([this.xs[node], this.ys[node]]); }
    if (!on) return stroke;
    return simplify(tidy(out.reverse()).map(p => this.pos(p[0], p[1])), 1);
  }
  /** Skraj pól, lasów i płoty w okolicy kreski: osobna sieć tylko do przyklejania, bo planer nie może nią sam prowadzić. */
  addRims(stroke, reach) {
    const pad = reach / M, lats = stroke.map(p => p.lat), lons = stroke.map(p => p.lon), s = Math.min(...lats) - pad, n = Math.max(...lats) + pad, w = Math.min(...lons) - pad * 2, e = Math.max(...lons) + pad * 2; this.rims ??= new Map();
    for (const shape of this.shapes) {
      const [kind, g, done] = shape; if (done || kind !== 'field' && kind !== 'wood' && kind !== 'fence') continue;
      if (!pairs(g).some(([p, q]) => p && q && Math.max(p.lat, q.lat) >= s && Math.min(p.lat, q.lat) <= n && Math.max(p.lon, q.lon) >= w && Math.min(p.lon, q.lon) <= e)) continue;
      shape[2] = true; let previous = -1, first = -1;
      g.forEach((p, i) => {
        if (!p) { previous = -1; return; } const closed = i === g.length - 1 && first >= 0 && samePos(p, g[0]), id = closed ? first : this.node(this.x(p.lon), this.y(p.lat)); if (!i) first = id;
        if (previous >= 0 && previous !== id) { const edge = { a: previous, b: id, length: Math.hypot(this.xs[id] - this.xs[previous], this.ys[id] - this.ys[previous]), cost: Infinity, kind: 'E' }; this.adjacent[previous].push(edge); this.adjacent[id].push(edge); this.cells(this.xs[previous], this.ys[previous], this.xs[id], this.ys[id], k => put(this.rims, k, edge)); }
        previous = id;
      });
    }
  }
  /** Proste odcinki dróg, skraju lasu, wody, torów i płotów w prostokącie [południe, zachód, północ, wschód], do układania linii prostej. */
  guides([south, west, north, east]) {
    const out = [], meets = (p, q) => Math.max(p.lat, q.lat) >= south && Math.min(p.lat, q.lat) <= north && Math.max(p.lon, q.lon) >= west && Math.min(p.lon, q.lon) <= east;
    for (const [kind, g] of this.shapes) {
      let near = false, part = []; for (let i = 1; i < g.length && !near; i++) near = !!g[i - 1] && !!g[i] && meets(g[i - 1], g[i]); if (!near) continue;
      for (const p of [...g, null]) if (p) part.push(p); else { if (part.length > 1) for (const [p, q] of pairs(simplify(part, 6))) if (lineLength([p, q]) >= 20 && meets(p, q)) out.push({ p: pos(p.lat, p.lon), q: pos(q.lat, q.lon), kind }); part = []; }
    }
    return out;
  }
  pathsFrom({ e, t }, limit) {
    const dist = new Map(), prev = new Map(), queue = new Heap(), seed = (n, d) => { if (d <= limit && d < (dist.get(n) ?? Infinity)) { dist.set(n, d); prev.set(n, null); queue.push(d, n); } }; seed(e.a, e.length * t); seed(e.b, e.length * (1 - t));
    while (queue.size) { const [d, n] = queue.pop(); if (d > dist.get(n)) continue; for (const f of this.adjacent[n]) { if (f.kind === 'X' && f.length > 15) continue; const m = f.a === n ? f.b : f.a, k = d + f.length; if (k <= limit && k < (dist.get(m) ?? Infinity)) { dist.set(m, k); prev.set(m, n); queue.push(k, m); } } }
    return { dist, prev };
  }
  /** Przejazdy między drzewami, łączące drogi leśne, które na mapie się nie spotykają. */
  addForestShortcuts() {
    const { xs, ys, adjacent } = this, grid = new Map(), g = v => Math.floor(v / GAP), ends = adjacent.map(a => a.length === 1), order = [];
    ends.forEach((e, i) => e && order.push(i)); ends.forEach((e, i) => !e && order.push(i));
    // Wystarczy jeden punkt na oczko siatki; ślepe końce dróg są najważniejsze.
    for (const n of order) if (this.forest.has(xs[n], ys[n])) { const k = cellKey(g(xs[n]), g(ys[n])); let l = grid.get(k); if (!l) grid.set(k, l = []); if (!l.length || ends[n] && l.length < 4) l.push(n); }
    for (const n of [...grid.values()].flat()) {
      const gx = g(xs[n]), gy = g(ys[n]), near = [];
      for (let ox = -3; ox <= 3; ox++) for (let oy = -3; oy <= 3; oy++) for (const m of grid.get(cellKey(gx + ox, gy + oy)) || []) if (m > n) { const d = Math.hypot(xs[m] - xs[n], ys[m] - ys[n]); if (d >= 1 && d <= MAX_SHORTCUT) near.push([m, d]); }
      for (const [m, length] of near.sort((a, b) => a[1] - b[1]).slice(0, 6))
        if (this.wooded(xs[n], ys[n], xs[m], ys[m]) && !this.crosses(xs[n], ys[n], xs[m], ys[m]) && !this.housesAlong(xs[n], ys[n], xs[m], ys[m], 35)) { const e = { a: n, b: m, length, cost: length * FOREST_RATE, kind: 'X', oneway: false, built: false, banned: true }; adjacent[n].push(e); adjacent[m].push(e); }
    }
  }
  samples(x1, y1, x2, y2) { const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / STEP)), out = []; for (let i = 0; i < n; i++) { const t = (i + .5) / n; out.push([x1 + (x2 - x1) * t, y1 + (y2 - y1) * t]); } return out; }
  /** Las, park narodowy i rezerwat: bez wyraźnej zgody wjazd jest zabroniony. */
  closedLength(x1, y1, x2, y2) { const p = this.samples(x1, y1, x2, y2); return Math.hypot(x2 - x1, y2 - y1) * p.filter(([x, y]) => this.forest.has(x, y) || this.park.has(x, y)).length / p.length; }
  wooded(x1, y1, x2, y2) { return this.samples(x1, y1, x2, y2).every(([x, y]) => this.forest.has(x, y) && !this.swamp.has(x, y)); }

  /** Trasa przez punkty wskazane przez kierowcę. */
  routeVia(from, to, via) {
    const legs = [], cross = p => !this.onNetwork(this.x(p.lon), this.y(p.lat)); let last = from, lastCross = false;
    for (const stop of via) {
      const first = cross(stop[0]), leg = this.shortcut(last, stop[0], this.route(last, stop[0], lastCross, first), last !== from); if (!leg) return null;
      legs.push(leg); if (stop.length > 1) legs.push(this.drawn(stop));
      last = stop[stop.length - 1]; lastCross = stop.length > 1 ? cross(last) : first;
    }
    const end = this.shortcut(last, to, this.route(last, to, lastCross, false), last !== from); if (!end) return null; legs.push(end);
    const sum = k => legs.reduce((s, l) => s + l[k], 0);
    return summary({ points: dedupe(legs.flatMap(l => l.points)), lengthM: sum('lengthM'), terrainM: sum('terrainM'), offMapM: sum('offMapM'), builtUpM: sum('builtUpM'), crossesBarrier: legs.some(l => l.crossesBarrier), bannedM: sum('bannedM'), ownM: sum('ownM'), closed: legs.flatMap(l => l.closed) });
  }
  /** Dwa punkty wskazane przez kierowcę łączy wprost, gdy planer chce nadłożyć dużo drogi: przez rzeczkę, bagno, pole albo las. Torów, płotów, skarp, jezior i podwórek nie przecina. */
  shortcut(a, b, leg, chosen) {
    const ax = this.x(a.lon), ay = this.y(a.lat), bx = this.x(b.lon), by = this.y(b.lat), d = Math.hypot(bx - ax, by - ay);
    if (this.legal || !chosen || d < 1 || d > MAX_OFF_MAP) return leg;
    const wet = this.crosses(ax, ay, bx, by) || this.samples(ax, ay, bx, by).some(([x, y]) => this.swamp.has(x, y));
    if (leg && leg.lengthM <= (wet || d <= 500 ? d * 1.5 + 150 : d * 2) || this.crosses(ax, ay, bx, by, true)) return leg;
    if (this.samples(ax, ay, bx, by).filter(([x, y]) => this.lake.has(x, y)).length > 2 || this.housesAlong(ax, ay, bx, by, 15, h => Math.hypot(h[0] - ax, h[1] - ay) > 60 && Math.hypot(h[0] - bx, h[1] - by) > 60)) return leg;
    return this.drawn([a, b]);
  }
  /** Ile metrów śladu biegnie możliwie bez prawa wjazdu; krótkie kawałki to zwykle niedokładność GPS. */
  closedAlong(line) { return this.drawn(line).closed.map(lineLength).filter(m => m >= 50).reduce((a, b) => a + b, 0); }
  /** Odcinek narysowany przez kierowcę: przebieg zostaje bez zmian, mapa służy tylko do opisu i ostrzeżeń. */
  drawn(stroke) {
    const path = everyMeters(stroke, 10).map(p => [this.x(p.lon), this.y(p.lat)]);
    const r = { points: stroke, lengthM: 0, terrainM: 0, offMapM: 0, builtUpM: 0, crossesBarrier: false, bannedM: 0, ownM: 0, closed: [] };
    const ban = (a, b, l) => { r.bannedM += l; this.mark(r.closed, a, b); };
    for (const [a, b] of pairs(path)) {
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2; r.lengthM += l;
      const road = this.roadsNear(mx, my, ON_ROAD)[0]?.e;
      if (road) { if (road.kind === 'T') r.terrainM += l; if (road.built) r.builtUpM += l; if (road.banned) road.own ? r.ownM += l : ban(a, b, l); }
      else { r.offMapM += l; const shut = this.closedLength(a[0], a[1], b[0], b[1]); if (shut) ban(a, b, shut); if (this.crosses(a[0], a[1], b[0], b[1]) || this.swamp.has(mx, my)) r.crossesBarrier = true; }
    }
    return r;
  }
  /** Czy punkt leży na drodze połączonej z resztą sieci. */
  onNetwork(px, py) {
    return this.roadsNear(px, py, ON_ROAD).some(({ e: start }) => {
      const seen = new Set([start.a]), todo = [start.a]; let length = 0;
      for (let i = 0; i < todo.length && length < CONNECTED; i++) for (const e of this.adjacent[todo[i]]) if (e.kind !== 'X') { length += e.length / 2; for (const n of [e.a, e.b]) if (!seen.has(n)) { seen.add(n); todo.push(n); } }
      return length >= CONNECTED;
    });
  }
  /** crossFrom i crossTo oznaczają punkty poza drogami, przy których jazda na przełaj jest życzeniem kierowcy. */
  route(from, to, crossFrom = false, crossTo = false) {
    const sx = this.x(from.lon), sy = this.y(from.lat), tx = this.x(to.lon), ty = this.y(to.lat), starts = this.access(sx, sy, crossFrom), ends = this.access(tx, ty, crossTo);
    // Bez dróg w okolicy krótki odcinek można pokonać wprost, byle nie przez wodę i podwórka.
    const straight = Math.hypot(tx - sx, ty - sy), direct = this.offMap(sx, sy, tx, ty, crossFrom || crossTo), n = this.xs.length;
    let best = straight <= MAX_OFF_MAP ? direct[0] : Infinity, bestStart = null, bestEnd = null, bestNode = -1;
    const cost = new Float64Array(n).fill(Infinity), via = new Array(n).fill(null), origin = new Array(n).fill(null), queue = new Heap();
    const seed = (node, c, s) => { if (c < cost[node]) { cost[node] = c; origin[node] = s; via[node] = null; queue.push(c, node); } };
    for (const s of starts) {
      seed(s.edge.b, s.cost + s.edge.cost * (1 - s.t), s); if (!s.edge.oneway) seed(s.edge.a, s.cost + s.edge.cost * s.t, s);
      for (const e of ends) if (e.edge === s.edge && (!s.edge.oneway || e.t >= s.t)) { const c = s.cost + e.cost + Math.abs(e.t - s.t) * s.edge.cost; if (c < best) { best = c; bestStart = s; bestEnd = e; bestNode = -1; } }
    }
    const goals = new Map();
    for (const e of ends) { put(goals, e.edge.a, [e, e.cost + e.edge.cost * e.t]); if (!e.edge.oneway) put(goals, e.edge.b, [e, e.cost + e.edge.cost * (1 - e.t)]); }
    while (queue.size) {
      const [c, node] = queue.pop();
      if (c >= best) break;
      if (c > cost[node]) continue;
      for (const [e, rest] of goals.get(node) || []) if (c + rest < best) { best = c + rest; bestNode = node; bestEnd = e; bestStart = null; }
      for (const edge of this.adjacent[node]) {
        if (edge.oneway && edge.a !== node) continue;
        const next = edge.a === node ? edge.b : edge.a, k = c + edge.cost;
        if (k < cost[next]) { cost[next] = k; via[next] = edge; origin[next] = origin[node]; queue.push(k, next); }
      }
    }
    if (best === Infinity) return null;
    if (!bestEnd) return summary({ points: [from, to], lengthM: straight, terrainM: 0, offMapM: straight, builtUpM: 0, crossesBarrier: direct[1], bannedM: this.closedLength(sx, sy, tx, ty), ownM: 0, closed: [] });
    const end = bestEnd, points = [], r = { lengthM: 0, terrainM: 0, offMapM: 0, builtUpM: 0, bannedM: 0, ownM: 0, closed: [] }; let start;
    const count = (e, share) => { const l = e.length * share; r.lengthM += l; if (e.kind === 'T') r.terrainM += l; if (e.kind === 'X') r.offMapM += l; if (e.built) r.builtUpM += l; if (e.banned) e.own ? r.ownM += l : r.bannedM += l; }, shut = (e, a, b) => { if (e.banned && !e.own) this.mark(r.closed, a, b); }, at = n => [this.xs[n], this.ys[n]];
    if (bestNode < 0) { start = bestStart; count(start.edge, Math.abs(end.t - start.t)); shut(start.edge, [start.x, start.y], [end.x, end.y]); points.push(this.pos(start.x, start.y)); }
    else {
      const chain = []; let node = bestNode;
      for (;;) { chain.push(node); const e = via[node]; if (!e) break; count(e, 1); shut(e, at(e.a), at(e.b)); node = e.a === node ? e.b : e.a; }
      start = origin[bestNode]; count(start.edge, node === start.edge.b ? 1 - start.t : start.t); count(end.edge, bestNode === end.edge.a ? end.t : 1 - end.t);
      shut(start.edge, [start.x, start.y], at(node)); shut(end.edge, at(bestNode), [end.x, end.y]);
      points.push(this.pos(start.x, start.y)); for (const i of chain.reverse()) points.push(this.pos(this.xs[i], this.ys[i]));
    }
    points.push(this.pos(end.x, end.y));
    const off = start.distance + end.distance;
    r.lengthM += off; r.offMapM += off; r.bannedM += this.closedLength(sx, sy, start.x, start.y) + this.closedLength(end.x, end.y, tx, ty);
    return summary({ ...r, points: dedupe([from, ...points, to]), crossesBarrier: start.barrier || end.barrier });
  }
  /** Odcinki do zaznaczenia na czerwono; sąsiednie skleja w jedną linię. */
  mark(list, a, b) { const p = this.pos(a[0], a[1]), q = this.pos(b[0], b[1]), last = list[list.length - 1]; if (last && samePos(last[last.length - 1], p)) last.push(q); else if (last && samePos(last[last.length - 1], q)) last.push(p); else list.push([p, q]); }
  /** Miejsca, w których można wjechać na sieć dróg z punktu poza nią. */
  access(px, py, cross) {
    const out = [];
    for (const edge of this.edges) { const n = this.nearest(edge, px, py); if (n.d <= MAX_OFF_MAP) out.push({ edge, x: n.x, y: n.y, t: n.t, distance: n.d }); }
    // Najbliższe drogi oraz kilka z każdego oddzielnego kawałka sieci; same najbliższe mogą należeć do jednej urwanej drogi.
    const each = new Map(), near = cross ? 400 : 60;
    return out.sort((a, b) => a.distance - b.distance).filter((a, i) => { const part = this.part[a.edge.a], k = each.get(part) || 0; each.set(part, k + 1); return i < near || k < 3 && each.size <= 60; }).map(a => { const [cost, barrier] = this.offMap(px, py, a.x, a.y, cross); return { ...a, cost, barrier }; });
  }
  /** Koszt jazdy na przełaj i to, czy trafia na wodę, bagno, tory, płot lub skarpę. */
  offMap(x1, y1, x2, y2, cross) {
    const path = this.samples(x1, y1, x2, y2), blocked = this.crosses(x1, y1, x2, y2) || path.some(([x, y]) => this.swamp.has(x, y));
    // Poza lasem to zwykle pole uprawne. Domy tuż przy samym punkcie pomijamy, bo cel może stać na posesji.
    const ground = path.reduce((s, [x, y]) => s + (!this.forest.has(x, y) ? cross ? CROSS_RATE : this.legal ? FIELD_RATE : 8 : !this.legal ? FOREST_RATE : cross ? 6 : CLOSED_CROSS), 0) / path.length;
    return [Math.hypot(x2 - x1, y2 - y1) * ground + this.housesAlong(x1, y1, x2, y2, 30, h => Math.hypot(h[0] - x1, h[1] - y1) > 60) * 4000 + (blocked ? 20000 : 0), blocked];
  }
  housesAlong(x1, y1, x2, y2, radius, counts) {
    if (!this.houses.size) return 0;
    let found = 0; const dx = x2 - x1, dy = y2 - y1, square = dx * dx + dy * dy;
    this.around(x1, y1, x2, y2, key => { for (const h of this.houses.get(key) || []) { const t = square ? clamp(((h[0] - x1) * dx + (h[1] - y1) * dy) / square, 0, 1) : 0; if (Math.hypot(x1 + t * dx - h[0], y1 + t * dy - h[1]) <= radius && (!counts || counts(h))) found++; } });
    return found;
  }
  addBarrier(b) { this.around(b[0], b[1], b[2], b[3], key => put(this.barriers, key, b)); }
  /** [dry]: tylko przeszkody inne niż woda. */
  crosses(x1, y1, x2, y2, dry = false) {
    const side = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); let hit = false;
    this.around(x1, y1, x2, y2, key => { if (!hit) for (const b of this.barriers.get(key) || []) if (!(dry && b[4]) && side(x1, y1, x2, y2, b[0], b[1]) * side(x1, y1, x2, y2, b[2], b[3]) < 0 && side(b[0], b[1], b[2], b[3], x1, y1) * side(b[0], b[1], b[2], b[3], x2, y2) < 0) { hit = true; break; } });
    return hit;
  }
  /** Odwiedza komórki siatki wzdłuż odcinka razem z sąsiednimi. */
  around(x1, y1, x2, y2, visit) {
    const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / (CELL / 2))), seen = new Set();
    for (let i = 0; i <= steps; i++) { const gx = Math.floor((x1 + (x2 - x1) * i / steps) / CELL), gy = Math.floor((y1 + (y2 - y1) * i / steps) / CELL); for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) { const k = cellKey(gx + ox, gy + oy); if (!seen.has(k)) { seen.add(k); visit(k); } } }
  }
}
const summary = r => ({ ...r, terrainShare: r.lengthM > 0 ? clamp(Math.trunc(r.terrainM * 100 / r.lengthM), 0, 100) : 0 });

/** Usuwa powtórzenia i wypady tam i z powrotem o długości jednego odcinka. */
function tidy(line) {
  const out = [], same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < .5;
  for (const p of line) { if (out.length && same(out[out.length - 1], p)) continue; if (out.length > 1 && same(out[out.length - 2], p)) { out.pop(); continue; } out.push(p); }
  return out;
}

// --- warstwa dróg na mapie ---
/**
 * ALLOWED: zgoda w mapie albo publiczna droga gruntowa, OPEN: polna droga bez znanego zakazu, GUESS: szacunek, czyli ścieżka, dojazd
 * gruntowy albo przerwa między drogami, LOCAL: zwykła droga lokalna, która łączy pozostałe. Null oznacza drogę, której nie zaznaczamy: zakaz albo teren prywatny.
 */
export function roadKind(t) {
  switch (t.highway) { case 'motorway': case 'trunk': return 'HIGHWAY'; case 'primary': return 'PRIMARY'; case 'secondary': return 'SECONDARY'; }
  const s = sign(t);
  // „destination” to tylko dojazd do posesji, więc nie jest zgodą na przejazd.
  if (rate(t) == null || banned(t) || s === 'destination') return null;
  if (dirt(t)) return s != null ? 'ALLOWED' : t.highway === 'track' ? 'OPEN' : 'GUESS';
  return !UNPAVED.has(t.surface) ? 'LOCAL' : t.highway === 'service' && s == null ? 'GUESS' : 'ALLOWED';
}
const TOWNS = { city: 'CITY', town: 'TOWN', village: 'VILLAGE', hamlet: 'HAMLET' };
export function parseRoads(elements, center, now = Date.now()) {
  const kx = 111195 * Math.cos(rad(center.lat)), X = p => (p.lon - center.lon) * kx, Y = p => (p.lat - center.lat) * 111195, len = (a, b) => Math.hypot(X(b) - X(a), Y(b) - Y(a));
  // W lesie bez zgody nie wolno (FOREST), a w parku i rezerwacie zakazany jest wjazd poza wyznaczone drogi, więc ich nie zaznaczamy.
  const forest = new Mask(), park = new Mask(), lines = [], names = [], walls = [], shared = new Set(), ways = [], key = p => `${p.lat},${p.lon}`;
  for (const e of elements) {
    const t = e.tags; if (!t) { if (e.lat != null) shared.add(key(e)); continue; } if (t.highway || e.lat != null) continue;
    const rings = (e.members ? e.members.map(m => m.geometry) : [e.geometry]).filter(Boolean);
    if (t.waterway || t.railway || t.natural === 'water') { for (const g of rings) for (const [a, b] of pairs(g)) if (a && b) walls.push([a, b]); }
    else (isProtected(t) ? park : forest).fill(rings.map(g => g.filter(Boolean).map(p => [X(p), Y(p)])));
  }
  for (const e of elements) {
    const t = e.tags; if (!t) continue;
    if (e.lat != null) { const kind = TOWNS[tag(t, 'place').toLowerCase()]; if (kind) names.push({ kind, name: tag(t, 'name').slice(0, 60), pos: pos(e.lat, e.lon) }); continue; }
    if (!t.highway || !e.geometry) continue;
    const kind = roadKind(t), soft = kind && kind !== 'ALLOWED' && dirt(t), parts = []; let part = null; ways.push({ g: e.geometry, kind, dirt: dirt(t) });
    if (!kind) continue;
    for (const [a, b] of pairs(e.geometry)) {
      if (!a || !b) { part = null; continue; }
      // Długi odcinek dzielimy, żeby zieleń kończyła się na skraju lasu.
      const n = soft ? Math.max(1, Math.trunc(len(a, b) / 20)) : 1, at = t => pos(a.lat + (b.lat - a.lat) * t, a.lon + (b.lon - a.lon) * t);
      for (let i = 0; i < n; i++) {
        const mid = at((i + .5) / n), x = X(mid), y = Y(mid), now = !soft ? kind : park.has(x, y) ? null : forest.has(x, y) ? 'FOREST' : kind;
        if (!now) { part = null; continue; }
        if (part?.kind !== now) parts.push(part = { kind: now, points: [at(i / n)] });
        part.points.push(at((i + 1) / n));
      }
    }
    // Okruchy zieleni między drzewami tylko zaśmiecałyby mapę.
    const wooded = parts.some(p => p.kind === 'FOREST');
    for (const p of parts) lines.push({ kind: wooded && pairs(p.points).reduce((s, [a, b]) => s + len(a, b), 0) < 40 ? 'FOREST' : p.kind, points: simplify(p.points) });
  }
  for (const points of roadGaps(ways, shared, walls, (x, y) => forest.has(x, y) || park.has(x, y), X, Y)) lines.push({ kind: 'GUESS', points });
  return { at: now, lines, names };
}
/** Prawdopodobne połączenia: ślepy koniec drogi i najbliższa inna droga, bez lasu, wody i torów po drodze. Te same odległości co w planerze. */
function roadGaps(ways, shared, walls, closed, X, Y) {
  const P = p => [X(p), Y(p)], key = p => `${p.lat},${p.lon}`, count = new Map(), next = new Map(), grid = new Map(), out = [], made = new Set(), cell = v => Math.floor(v / MAX_LINK);
  const touch = (a, b, d) => { if (!next.has(a)) next.set(a, []); next.get(a).push([b, d]); };
  for (const { g, kind } of ways) {
    g.forEach((p, i) => { if (p) count.set(key(p), (count.get(key(p)) || 0) + (i > 0) + (i < g.length - 1)); });
    if (kind) for (const [a, b] of pairs(g)) {
      if (!a || !b) continue; const p = P(a), q = P(b), s = { a, b, p, q, ka: key(a), kb: key(b) }, d = Math.hypot(q[0] - p[0], q[1] - p[1]); touch(s.ka, s.kb, d); touch(s.kb, s.ka, d);
      for (let x = cell(Math.min(p[0], q[0])); x <= cell(Math.max(p[0], q[0])); x++) for (let y = cell(Math.min(p[1], q[1])); y <= cell(Math.max(p[1], q[1])); y++) { const k = x + ':' + y; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(s); }
    }
  }
  const dead = k => count.get(k) === 1 && !shared.has(k), side = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  const wall = walls.map(([a, b]) => [P(a), P(b)]), cut = (a, b) => wall.some(([c, d]) => side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b));
  for (const { g, kind, dirt } of ways) if (kind && dirt) for (const end of [g[0], g[g.length - 1]]) {
    if (!end || !dead(key(end))) continue; const e = P(end), k = key(end); if (closed(...e)) continue;
    const near = new Map([[k, 0]]), todo = [k]; while (todo.length) { const n = todo.pop(), d = near.get(n); for (const [m, l] of next.get(n) || []) if (d + l <= 300 && d + l < (near.get(m) ?? Infinity)) { near.set(m, d + l); todo.push(m); } }
    const found = [];
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (const s of grid.get((cell(e[0]) + x) + ':' + (cell(e[1]) + y)) || []) {
      if (near.has(s.ka) || near.has(s.kb)) continue;
      const dx = s.q[0] - s.p[0], dy = s.q[1] - s.p[1], t = clamp(((e[0] - s.p[0]) * dx + (e[1] - s.p[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1), to = [s.p[0] + t * dx, s.p[1] + t * dy], d = Math.hypot(to[0] - e[0], to[1] - e[1]), at = t === 0 ? s.ka : t === 1 ? s.kb : null;
      if (d <= MAX_GAP || d <= MAX_LINK && at && dead(at)) found.push({ d, to, at, p: at === s.ka ? s.a : at === s.kb ? s.b : pos(s.a.lat + (s.b.lat - s.a.lat) * t, s.a.lon + (s.b.lon - s.a.lon) * t) });
    }
    const best = found.sort((a, b) => a.d - b.d).find(f => !cut(e, f.to) && ![0, .25, .5, .75, 1].some(t => closed(e[0] + (f.to[0] - e[0]) * t, e[1] + (f.to[1] - e[1]) * t)));
    if (!best || best.at && made.has(best.at + k)) continue;
    if (best.at) made.add(k + best.at); if (best.d > 1) out.push([pos(end.lat, end.lon), pos(best.p.lat, best.p.lon)]);
  }
  return out;
}
/** Usuwa punkty, które odsuwają linię o mniej niż tolerance metrów. */
export function simplify(p, tolerance = 3) {
  const keep = new Array(p.length).fill(false), last = p.length - 1, kx = 111195 * Math.cos(rad(p[0].lat)), todo = [[0, last]]; keep[0] = keep[last] = true;
  while (todo.length) {
    const [a, b] = todo.pop(), dx = (p[b].lon - p[a].lon) * kx, dy = (p[b].lat - p[a].lat) * 111195, length = dx * dx + dy * dy; let worst = tolerance, at = -1;
    for (let i = a + 1; i < b; i++) { const x = (p[i].lon - p[a].lon) * kx, y = (p[i].lat - p[a].lat) * 111195, t = length ? clamp((x * dx + y * dy) / length, 0, 1) : 0, d = Math.hypot(x - t * dx, y - t * dy); if (d > worst) { worst = d; at = i; } }
    if (at > 0) { keep[at] = true; todo.push([a, at], [at, b]); }
  }
  return p.filter((_, i) => keep[i]);
}
