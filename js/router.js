// Planer dla motocykla terenowego na danych OpenStreetMap i warstwa dróg na mapie.
// Odpowiednik: terrain/TerrainRouter.kt oraz RoadStore.parse. Działa w wątku worker.js.
import { pos, clamp, rad, everyMeters, samePos, pairs } from './geo.js';

const M = 111194.93, CELL = 60, STEP = 20, GAP = 130, MAX_OFF_MAP = 1500, MAX_SHORTCUT = 350, FOREST_RATE = 2.5, CROSS_RATE = 2.5, ON_ROAD = 20, CONNECTED = 4000, LANE_RATE = .6, LANE_END = 80;
const OPEN = new Set(['yes', 'permissive', 'designated', 'destination', 'official']);
const tag = (t, k) => t[k] || '';
// Najdokładniejszy znak ma pierwszeństwo: „motorcycle” przed ogólnym „access”.
export const sign = t => t.motorcycle || t.motor_vehicle || t.vehicle || t.access || null;
const isArea = t => t.landuse === 'forest' || t.natural === 'wood' || t.natural === 'wetland';
const isProtected = t => t.leisure === 'nature_reserve' || t.boundary === 'national_park';
const dirt = t => t.highway === 'track' || t.highway === 'path';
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
  constructor(osm, legal = false, lanes = []) {
    this.legal = legal; this.xs = []; this.ys = []; this.edges = []; this.adjacent = []; this.houses = new Map(); this.barriers = new Map();
    this.forest = new Mask(); this.swamp = new Mask(); this.park = new Mask();
    const all = osm.elements || [];
    let first = null; for (const e of all) { first = e.geometry?.[0] || e.center; if (first) break; }
    this.lat0 = first?.lat || 0; this.lon0 = first?.lon || 0; this.kx = Math.cos(rad(this.lat0)) * M;
    const pt = g => g ? [this.x(g.lon), this.y(g.lat)] : null;
    for (const e of all) if (e.center) { const p = pt(e.center); put(this.houses, cell(p[0], p[1]), p); }
    // Lasy najpierw, bo od nich zależy, czy droga jest otwarta dla motocykla.
    for (const e of all) {
      const t = e.tags; if (!t || !isArea(t) && !isProtected(t)) continue;
      const rings = e.members ? e.members.map(m => m.geometry).filter(Boolean) : e.geometry ? [e.geometry] : [], lines = rings.map(g => g.filter(Boolean).map(pt));
      if (isArea(t)) (t.natural === 'wetland' ? this.swamp : this.forest).fill(lines);
      if (isProtected(t)) this.park.fill(lines);
    }
    const index = new Map(), wall = line => { for (const [p, q] of pairs(line)) if (p && q) this.addBarrier([p[0], p[1], q[0], q[1]]); };
    for (const e of all) {
      const t = e.tags; if (!t) continue;
      // Jezioro będące rezerwatem nadal jest przeszkodą, sama granica rezerwatu nie.
      if (isArea(t) || isProtected(t) && !t.natural && !t.waterway) continue;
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
          if (!(ban && legal)) {
            const near = this.housesAlong(x1, y1, x2, y2, 35);
            this.join({ a: against ? id : previous, b: against ? previous : id, length, cost: r * (length + 2 * Math.min(length, near * 60)), kind: terrain ? 'T' : 'R', oneway, built: near > 0, banned: ban });
          }
        }
        previous = id;
      });
    }
    if (this.edges.length) for (const l of lanes) if (l.allowed || !legal) this.addLane(l);
    this.known = this.edges.length;
    if (!legal) this.addForestShortcuts();
  }
  x(lon) { return (lon - this.lon0) * this.kx; }
  y(lat) { return (lat - this.lat0) * M; }
  pos(x, y) { return pos(this.lat0 + y / M, this.lon0 + x / this.kx); }
  get isEmpty() { return !this.edges.length; }
  node(x, y) { this.xs.push(x); this.ys.push(y); this.adjacent.push([]); return this.xs.length - 1; }
  join(e) { this.edges.push(e); this.adjacent[e.a].push(e); this.adjacent[e.b].push(e); }
  nearest(e, px, py) {
    const ax = this.xs[e.a], ay = this.ys[e.a], dx = this.xs[e.b] - ax, dy = this.ys[e.b] - ay, t = e.length === 0 ? 0 : clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0, 1), x = ax + t * dx, y = ay + t * dy;
    return { t, x, y, d: Math.hypot(x - px, y - py) };
  }
  /** Droga ekipy jest najtańsza, więc planer wybiera ją domyślnie. */
  addLane(lane) {
    const known = this.edges.length, ids = everyMeters(lane.points, 15).map(p => this.node(this.x(p.lon), this.y(p.lat)));
    for (const [a, b] of pairs(ids)) {
      const x1 = this.xs[a], y1 = this.ys[a], x2 = this.xs[b], y2 = this.ys[b], length = Math.hypot(x2 - x1, y2 - y1);
      this.join({ a, b, length, cost: length * LANE_RATE, kind: 'T', oneway: false, built: this.housesAlong(x1, y1, x2, y2, 35) > 0, banned: !lane.allowed && this.closedLength(x1, y1, x2, y2) > length / 2 });
    }
    ids.forEach((id, i) => this.link(id, known, i === 0 || i === ids.length - 1 ? LANE_END : 12));
  }
  link(id, known, reach) {
    const px = this.xs[id], py = this.ys[id], { xs, ys } = this; let best = null, on = null;
    for (let i = 0; i < known; i++) {
      const e = this.edges[i]; if (Math.min(xs[e.a], xs[e.b]) - reach > px || Math.max(xs[e.a], xs[e.b]) + reach < px || Math.min(ys[e.a], ys[e.b]) - reach > py || Math.max(ys[e.a], ys[e.b]) + reach < py) continue;
      const n = this.nearest(e, px, py); if (n.d <= reach && (!best || n.d < best.d) && !this.crosses(px, py, n.x, n.y)) { best = n; on = e; }
    }
    if (!best) return;
    const n = this.node(best.x, best.y), e = on, t = best.t, part = (a, b, k) => this.join({ ...e, a, b, length: e.length * k, cost: e.cost * k });
    part(e.a, n, t); part(n, e.b, 1 - t); this.join({ a: n, b: id, length: best.d, cost: best.d * CROSS_RATE, kind: 'X', oneway: false, built: false, banned: false });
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
      const first = cross(stop[0]), leg = this.route(last, stop[0], lastCross, first); if (!leg) return null;
      legs.push(leg); if (stop.length > 1) legs.push(this.drawn(stop));
      last = stop[stop.length - 1]; lastCross = stop.length > 1 ? cross(last) : first;
    }
    const end = this.route(last, to, lastCross, false); if (!end) return null; legs.push(end);
    const sum = k => legs.reduce((s, l) => s + l[k], 0);
    return summary({ points: dedupe(legs.flatMap(l => l.points)), lengthM: sum('lengthM'), terrainM: sum('terrainM'), offMapM: sum('offMapM'), builtUpM: sum('builtUpM'), crossesBarrier: legs.some(l => l.crossesBarrier), bannedM: sum('bannedM') });
  }
  /** Odcinek narysowany przez kierowcę: przebieg zostaje bez zmian, mapa służy tylko do opisu i ostrzeżeń. */
  drawn(stroke) {
    const path = everyMeters(stroke, 10).map(p => [this.x(p.lon), this.y(p.lat)]), X = path.map(p => p[0]), Y = path.map(p => p[1]), { xs, ys } = this;
    const x0 = Math.min(...X) - ON_ROAD, x1 = Math.max(...X) + ON_ROAD, y0 = Math.min(...Y) - ON_ROAD, y1 = Math.max(...Y) + ON_ROAD;
    const near = this.edges.filter(e => e.kind !== 'X' && Math.max(xs[e.a], xs[e.b]) >= x0 && Math.min(xs[e.a], xs[e.b]) <= x1 && Math.max(ys[e.a], ys[e.b]) >= y0 && Math.min(ys[e.a], ys[e.b]) <= y1);
    const r = { points: stroke, lengthM: 0, terrainM: 0, offMapM: 0, builtUpM: 0, crossesBarrier: false, bannedM: 0 };
    for (const [a, b] of pairs(path)) {
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2; r.lengthM += l;
      let road = null, d = ON_ROAD; for (const e of near) { const n = this.nearest(e, mx, my).d; if (n <= d) { d = n; road = e; } }
      if (road) { if (road.kind === 'T') r.terrainM += l; if (road.built) r.builtUpM += l; if (road.banned) r.bannedM += l; }
      else { r.offMapM += l; r.bannedM += this.closedLength(a[0], a[1], b[0], b[1]); if (this.crosses(a[0], a[1], b[0], b[1]) || this.swamp.has(mx, my)) r.crossesBarrier = true; }
    }
    return r;
  }
  /** Czy punkt leży na drodze połączonej z resztą sieci. */
  onNetwork(px, py) {
    return this.edges.filter(e => this.nearest(e, px, py).d <= ON_ROAD).some(start => {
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
    if (!bestEnd) return summary({ points: [from, to], lengthM: straight, terrainM: 0, offMapM: straight, builtUpM: 0, crossesBarrier: direct[1], bannedM: this.closedLength(sx, sy, tx, ty) });
    const end = bestEnd, points = [], r = { lengthM: 0, terrainM: 0, offMapM: 0, builtUpM: 0, bannedM: 0 }; let start;
    const count = (e, share) => { const l = e.length * share; r.lengthM += l; if (e.kind === 'T') r.terrainM += l; if (e.kind === 'X') r.offMapM += l; if (e.built) r.builtUpM += l; if (e.banned) r.bannedM += l; };
    if (bestNode < 0) { start = bestStart; count(start.edge, Math.abs(end.t - start.t)); points.push(this.pos(start.x, start.y)); }
    else {
      const chain = []; let node = bestNode;
      for (;;) { chain.push(node); const e = via[node]; if (!e) break; count(e, 1); node = e.a === node ? e.b : e.a; }
      start = origin[bestNode]; count(start.edge, node === start.edge.b ? 1 - start.t : start.t); count(end.edge, bestNode === end.edge.a ? end.t : 1 - end.t);
      points.push(this.pos(start.x, start.y)); for (const i of chain.reverse()) points.push(this.pos(this.xs[i], this.ys[i]));
    }
    points.push(this.pos(end.x, end.y));
    const off = start.distance + end.distance;
    r.lengthM += off; r.offMapM += off; r.bannedM += this.closedLength(sx, sy, start.x, start.y) + this.closedLength(end.x, end.y, tx, ty);
    return summary({ ...r, points: dedupe([from, ...points, to]), crossesBarrier: start.barrier || end.barrier });
  }
  /** Miejsca, w których można wjechać na sieć dróg z punktu poza nią. */
  access(px, py, cross) {
    const out = [];
    for (const edge of this.edges) { const n = this.nearest(edge, px, py); if (n.d <= MAX_OFF_MAP) out.push({ edge, x: n.x, y: n.y, t: n.t, distance: n.d }); }
    return out.sort((a, b) => a.distance - b.distance).slice(0, cross ? 400 : 60).map(a => { const [cost, barrier] = this.offMap(px, py, a.x, a.y, cross); return { ...a, cost, barrier }; });
  }
  /** Koszt jazdy na przełaj i to, czy trafia na wodę, bagno, tory, płot lub skarpę. */
  offMap(x1, y1, x2, y2, cross) {
    const path = this.samples(x1, y1, x2, y2), blocked = this.crosses(x1, y1, x2, y2) || path.some(([x, y]) => this.swamp.has(x, y));
    // Poza lasem to zwykle pole uprawne. Domy tuż przy samym punkcie pomijamy, bo cel może stać na posesji.
    const ground = path.reduce((s, [x, y]) => s + (!this.forest.has(x, y) ? cross ? CROSS_RATE : 8 : !this.legal ? FOREST_RATE : cross ? 6 : 20), 0) / path.length;
    return [Math.hypot(x2 - x1, y2 - y1) * ground + this.housesAlong(x1, y1, x2, y2, 30, h => Math.hypot(h[0] - x1, h[1] - y1) > 60) * 4000 + (blocked ? 20000 : 0), blocked];
  }
  housesAlong(x1, y1, x2, y2, radius, counts) {
    if (!this.houses.size) return 0;
    let found = 0; const dx = x2 - x1, dy = y2 - y1, square = dx * dx + dy * dy;
    this.around(x1, y1, x2, y2, key => { for (const h of this.houses.get(key) || []) { const t = square ? clamp(((h[0] - x1) * dx + (h[1] - y1) * dy) / square, 0, 1) : 0; if (Math.hypot(x1 + t * dx - h[0], y1 + t * dy - h[1]) <= radius && (!counts || counts(h))) found++; } });
    return found;
  }
  addBarrier(b) { this.around(b[0], b[1], b[2], b[3], key => put(this.barriers, key, b)); }
  crosses(x1, y1, x2, y2) {
    const side = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); let hit = false;
    this.around(x1, y1, x2, y2, key => { if (!hit) for (const b of this.barriers.get(key) || []) if (side(x1, y1, x2, y2, b[0], b[1]) * side(x1, y1, x2, y2, b[2], b[3]) < 0 && side(b[0], b[1], b[2], b[3], x1, y1) * side(b[0], b[1], b[2], b[3], x2, y2) < 0) { hit = true; break; } });
    return hit;
  }
  /** Odwiedza komórki siatki wzdłuż odcinka razem z sąsiednimi. */
  around(x1, y1, x2, y2, visit) {
    const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / (CELL / 2))), seen = new Set();
    for (let i = 0; i <= steps; i++) { const gx = Math.floor((x1 + (x2 - x1) * i / steps) / CELL), gy = Math.floor((y1 + (y2 - y1) * i / steps) / CELL); for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) { const k = cellKey(gx + ox, gy + oy); if (!seen.has(k)) { seen.add(k); visit(k); } } }
  }
}
const summary = r => ({ ...r, terrainShare: r.lengthM > 0 ? clamp(Math.trunc(r.terrainM * 100 / r.lengthM), 0, 100) : 0 });

// --- warstwa dróg na mapie ---
/** Null oznacza drogę, której nie zaznaczamy: zakaz, teren prywatny albo zwykła ścieżka. */
export function roadKind(t) {
  switch (t.highway) { case 'motorway': case 'trunk': return 'HIGHWAY'; case 'primary': return 'PRIMARY'; case 'secondary': return 'SECONDARY'; }
  const s = sign(t);
  // „destination” to tylko dojazd do posesji, więc nie jest zgodą na przejazd.
  if (rate(t) == null || banned(t) || s === 'destination') return null;
  return s != null || !dirt(t) ? 'ALLOWED' : t.highway === 'track' ? 'OPEN' : null;
}
const TOWNS = { city: 'CITY', town: 'TOWN', village: 'VILLAGE', hamlet: 'HAMLET' };
export function parseRoads(elements, center, now = Date.now()) {
  const kx = 111195 * Math.cos(rad(center.lat)), X = p => (p.lon - center.lon) * kx, Y = p => (p.lat - center.lat) * 111195, len = (a, b) => Math.hypot(X(b) - X(a), Y(b) - Y(a));
  // W lesie bez zgody nie wolno, a w parku i rezerwacie zakazany jest wjazd poza wyznaczone drogi.
  const closed = new Mask(), lines = [], names = [];
  for (const e of elements) if (e.tags && !e.tags.highway) { const rings = e.members ? e.members.map(m => m.geometry).filter(Boolean) : e.geometry ? [e.geometry] : []; closed.fill(rings.map(g => g.filter(Boolean).map(p => [X(p), Y(p)]))); }
  for (const e of elements) {
    const t = e.tags; if (!t) continue;
    if (e.lat != null) { const kind = TOWNS[tag(t, 'place').toLowerCase()]; if (kind) names.push({ kind, name: tag(t, 'name').slice(0, 60), pos: pos(e.lat, e.lon) }); continue; }
    const kind = roadKind(t); if (!kind || !e.geometry) continue;
    let part = [];
    // Okruchy na skraju lasu tylko zaśmiecałyby mapę.
    const flush = () => { if (part.length > 1 && (kind !== 'OPEN' || pairs(part).reduce((s, [a, b]) => s + len(a, b), 0) >= 40)) lines.push({ kind, points: simplify(part) }); part = []; };
    for (const [a, b] of pairs(e.geometry)) {
      if (!a || !b) { flush(); continue; }
      // Długi odcinek dzielimy, żeby zieleń kończyła się na skraju lasu.
      const n = kind === 'OPEN' ? Math.max(1, Math.trunc(len(a, b) / 20)) : 1, at = t => pos(a.lat + (b.lat - a.lat) * t, a.lon + (b.lon - a.lon) * t);
      for (let i = 0; i < n; i++) { const mid = at((i + .5) / n); if (kind === 'OPEN' && closed.has(X(mid), Y(mid))) flush(); else { if (!part.length) part.push(at(i / n)); part.push(at((i + 1) / n)); } }
    }
    flush();
  }
  return { at: now, lines, names };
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
