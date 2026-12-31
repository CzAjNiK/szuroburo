// Geometria śladu, nawigacja, punkty pośrednie, drogi ekipy, poprawianie śladu i pomiar prób.
// Odpowiednik: RouteNavigation.kt, Via.kt, gta/Lanes.kt, gta/Redraw.kt, gta/RunTracker.kt

export const EARTH = 6371000;
export const rad = d => d * Math.PI / 180;
export const deg = r => r * 180 / Math.PI;
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const pos = (lat, lon) => ({ lat, lon });
export const pairs = list => list.slice(1).map((b, i) => [list[i], b]);
export const samePos = (a, b) => a === b || !!a && !!b && a.lat === b.lat && a.lon === b.lon;
export function minBy(list, f) { let best = null, cost = Infinity; for (const x of list) { const c = f(x); if (c < cost) { cost = c; best = x; } } return best; }

export function distanceMeters(a, b) {
  const y = rad(b.lat - a.lat), x = rad(b.lon - a.lon) * Math.cos(rad((a.lat + b.lat) / 2));
  return Math.hypot(x, y) * EARTH;
}
export const lineLength = points => { let sum = 0; for (let i = 1; i < points.length; i++) sum += distanceMeters(points[i - 1], points[i]); return sum; };
/** Kierunek z a do b w stopniach od północy. */
export const bearingTo = (a, b) => (deg(Math.atan2((b.lon - a.lon) * Math.cos(rad(a.lat)), b.lat - a.lat)) + 360) % 360;
/** Najmniejsza różnica kierunków, -180..180. */
export const angleDifference = (from, to) => ((to - from) % 360 + 540) % 360 - 180;

/** Geometria śladu w lokalnym układzie metrycznym. */
export class RouteGeometry {
  constructor(source) {
    this.origin = source[0] || pos(0, 0);
    this.lonScale = Math.cos(rad(this.origin.lat));
    const x = [], y = [], c = [];
    for (const p of source) {
      const px = this.px(p), py = this.py(p), n = x.length;
      // Drgania GPS na postoju dawałyby fałszywe kierunki i zakręty.
      const step = n ? Math.hypot(px - x[n - 1], py - y[n - 1]) : 0;
      if (!n || step >= 1) { x.push(px); y.push(py); c.push(n ? c[n - 1] + step : 0); }
    }
    this.xs = x; this.ys = y; this.cumulative = c;
    this.total = c.length ? c[c.length - 1] : 0;
    this.navigable = x.length >= 2 && this.total >= 20;
  }
  px(p) { return rad(p.lon - this.origin.lon) * this.lonScale * EARTH; }
  py(p) { return rad(p.lat - this.origin.lat) * EARTH; }
  get turns() { return this._turns ??= this.findTurns(); }

  /** Kara za odległość od hint i za przeciwny kierunek rozstrzyga miejsca, gdzie trasa się krzyżuje albo zawraca. */
  match(p, { from = 0, to = this.total, hint = null, heading = null } = {}) {
    const { xs, ys, cumulative: c } = this, px = this.px(p), py = this.py(p);
    let best = null, bestCost = Infinity;
    for (let i = 0; i < xs.length - 1; i++) {
      if (c[i + 1] < from) continue;
      if (c[i] > to) break;
      const dx = xs[i + 1] - xs[i], dy = ys[i + 1] - ys[i], length = c[i + 1] - c[i];
      const low = clamp((from - c[i]) / length, 0, 1), high = clamp((to - c[i]) / length, low, 1);
      const t = clamp(((px - xs[i]) * dx + (py - ys[i]) * dy) / (length * length), low, high);
      const distance = Math.hypot(px - xs[i] - t * dx, py - ys[i] - t * dy), along = c[i] + t * length;
      let cost = distance;
      if (hint != null) cost += Math.abs(along - hint) * 0.05;
      if (heading != null && Math.abs(angleDifference(heading, deg(Math.atan2(dx, dy)))) > 100) cost += 30;
      if (cost < bestCost) { bestCost = cost; best = { along, distance }; }
    }
    return best;
  }
  at(along) {
    if (!this.xs.length) return this.origin;
    const [x, y] = this.pointAt(along);
    return pos(this.origin.lat + deg(y / EARTH), this.origin.lon + deg(x / (EARTH * this.lonScale)));
  }
  /** Kierunek trasy w danym miejscu, uśredniony na 20 metrach. */
  bearingAt(along) {
    const from = clamp(along - 5, 0, Math.max(0, this.total - 20));
    return this.heading(from, Math.min(from + 20, this.total));
  }
  pointAt(along) {
    const { xs, ys, cumulative: c } = this, d = clamp(along, 0, this.total);
    if (xs.length < 2) return [xs[0], ys[0]];
    let lo = 0, hi = c.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (c[mid] <= d) lo = mid; else hi = mid - 1; }
    const i = Math.min(lo, xs.length - 2), t = (d - c[i]) / (c[i + 1] - c[i]);
    return [xs[i] + t * (xs[i + 1] - xs[i]), ys[i] + t * (ys[i + 1] - ys[i])];
  }
  heading(from, to) {
    const a = this.pointAt(from), b = this.pointAt(to);
    return (deg(Math.atan2(b[0] - a[0], b[1] - a[1])) + 360) % 360;
  }
  /** Zakręt to lokalne maksimum zmiany kierunku między 25 m przed a 25 m za punktem. */
  findTurns() {
    if (this.total < 60) return [];
    const step = 5, reach = 25, samples = Math.trunc((this.total - 2 * reach) / step) + 1, angles = [], turns = [];
    for (let i = 0; i < samples; i++) { const at = reach + i * step; angles.push(angleDifference(this.heading(at - reach, at), this.heading(at, at + reach))); }
    for (let i = 0; i < samples; i++) {
      const size = Math.abs(angles[i]); if (size < 45) continue;
      let beaten = false;
      for (let k = Math.max(0, i - 5); k <= Math.min(samples - 1, i + 5); k++) if (Math.abs(angles[k]) > size || k < i && Math.abs(angles[k]) === size) { beaten = true; break; }
      if (!beaten) turns.push({ along: reach + i * step, angle: angles[i] });
    }
    return turns;
  }
}

export const NavPhase = { APPROACH: 'APPROACH', ON_ROUTE: 'ON_ROUTE', OFF_ROUTE: 'OFF_ROUTE', FINISHED: 'FINISHED' };

/** Prowadzi po śladzie: dojazd, jazda po trasie, zjazd z trasy, powrót i meta. */
export class RouteNavigator {
  constructor(geometry, fromStart) { this.geometry = geometry; this.fromStart = fromStart; this.phase = NavPhase.APPROACH; this.along = 0; }
  /** slack to dozwolone odchylenie w metrach tam, gdzie trasa biegnie po odręcznie narysowanej drodze. */
  update(p, accuracy = 0, heading = null, slack = 0) {
    const g = this.geometry, on = clamp(accuracy, 25, 40), off = Math.max(on, slack) + 25;
    if (this.phase === NavPhase.APPROACH) {
      if (this.fromStart) { if (distanceMeters(p, g.at(0)) <= on) this.join(0); }
      else { const m = this.joinMatch(p, heading); if (m && m.distance <= on) this.join(m.along); }
    } else if (this.phase !== NavPhase.FINISHED) {
      const near = g.match(p, { from: Math.max(0, this.along - 80), to: Math.min(g.total, this.along + 300), hint: this.along });
      if (near && near.distance <= Math.max(on, slack)) this.join(near.along);
      else if (!near || near.distance > off) {
        // Skrót lub ominięcie odcinka: wznów w miejscu, w którym kierowca wrócił na ślad.
        const any = this.joinMatch(p, heading);
        if (any && any.distance <= on) this.join(any.along); else this.phase = NavPhase.OFF_ROUTE;
      }
    }
    if (this.phase === NavPhase.ON_ROUTE && g.total - this.along <= 20) this.phase = NavPhase.FINISHED;
    const target = this.phase === NavPhase.APPROACH && this.fromStart ? g.at(0)
      : this.phase === NavPhase.APPROACH || this.phase === NavPhase.OFF_ROUTE ? g.at(this.joinMatch(p, heading)?.along ?? 0) : g.at(this.along);
    const turn = this.phase === NavPhase.ON_ROUTE ? g.turns.find(t => t.along > this.along + 5) || null : null;
    return { phase: this.phase, along: this.along, remaining: Math.max(0, g.total - this.along), toGoal: this.toGoal(p, heading), target, targetDistance: distanceMeters(p, target), targetBearing: bearingTo(p, target), turn, turnDistance: turn ? turn.along - this.along : 0 };
  }
  /** Droga do celu także przed wjazdem na trasę: dojazd w linii prostej i reszta śladu. */
  toGoal(p, heading) {
    if (this.phase === NavPhase.ON_ROUTE || this.phase === NavPhase.FINISHED) return Math.max(0, this.geometry.total - this.along);
    const at = this.phase === NavPhase.APPROACH && this.fromStart ? 0 : this.joinMatch(p, heading)?.along ?? 0; return distanceMeters(p, this.geometry.at(at)) + this.geometry.total - at;
  }
  join(at) { this.along = at; this.phase = NavPhase.ON_ROUTE; }
  /** Na pętli start i meta leżą obok siebie; końcówkę wybiera tylko wtedy, gdy jest wyraźnie bliżej. */
  joinMatch(p, heading) {
    const whole = this.geometry.match(p, { heading }); if (!whole) return null;
    const before = this.geometry.match(p, { to: Math.max(0, this.geometry.total - 60), heading }); if (!before) return whole;
    return whole.distance + 20 < before.distance ? whole : before;
  }
}
/** Odchylenie w metrach z procentu długości trasy; zawsze co najmniej 30 i najwyżej 200 m. */
export const slackMeters = (percent, length) => percent > 0 ? clamp(percent / 100 * length, 30, 200) : 0;
/**
 * Poprawia narysowaną linię według prawdziwego przejazdu: tam, gdzie jazda biegła wzdłuż niej nie dalej niż slack metrów,
 * wstawia przebieg z GPS. Zwraca null, gdy nie ma czego poprawiać.
 */
export function followRide(line, ride, slack) {
  const g = new RouteGeometry(line), swaps = []; if (!g.navigable || slack <= 0) return null;
  for (const piece of riddenPieces(ride)) {
    let run = [], last = null; const runs = [run];
    for (const p of piece) {
      let m = last && g.match(p, { from: Math.max(0, last.along - 150), to: Math.min(g.total, last.along + 150), hint: last.along }); if (!m || m.distance > slack) m = g.match(p);
      if (!m || m.distance > slack) { last = null; if (run.length) runs.push(run = []); continue; }
      if (last && Math.abs(m.along - last.along) > 200) runs.push(run = []);
      run.push(last = { p, along: m.along, d: m.distance });
    }
    for (const r of runs.flatMap(oneWay)) {
      // Zjazd w boczną drogę nie jest poprawką, więc końce wracają do miejsca, gdzie jazda była najbliżej linii.
      let i = 0, j = r.length - 1; while (j > i + 1 && r[j].d > 15 && r[j - 1].d < r[j].d) j--; while (i < j - 1 && r[i].d > 15 && r[i + 1].d < r[i].d) i++;
      const part = r.slice(i, j + 1), a = r[i].along, b = r[j].along, span = Math.abs(b - a), points = part.map(x => x.p), length = lineLength(points);
      if (span >= 50 && length <= span * 1.6 && length >= span * .6 && part.some(x => x.d > 15)) swaps.push(a < b ? { a, b, points } : { a: b, b: a, points: points.reverse() });
    }
  }
  if (!swaps.length) return null;
  const out = []; let at = 0, i = 0; const along = [0]; for (let k = 1; k < line.length; k++) along.push(along[k - 1] + distanceMeters(line[k - 1], line[k]));
  for (const s of swaps.sort((x, y) => x.a - y.a)) if (s.a >= at) {
    for (; i < line.length && along[i] < s.a - 1; i++) out.push(line[i]);
    if (s.a > 1) out.push(g.at(s.a)); out.push(...s.points); if (s.b < g.total - 1) out.push(g.at(s.b));
    while (i < line.length && along[i] <= s.b + 1) i++; at = s.b;
  }
  return [...out, ...line.slice(i)];
}
/** Dzieli przejazd tam, gdzie kierowca zawrócił, i pomija końcówki, w których nie posuwał się wzdłuż linii. */
function oneWay(run) {
  const out = []; let start = 0, far = 0, dir = 0;
  run.forEach((x, i) => {
    if (!dir) { const d = x.along - run[start].along; if (Math.abs(d) > 60) { dir = Math.sign(d); far = i; } return; }
    const d = (x.along - run[far].along) * dir; if (d >= 0) far = i; else if (d < -60) { out.push(run.slice(start, far + 1)); start = far; far = i; dir = -dir; }
  });
  if (dir) out.push(run.slice(start, far + 1)); return out;
}
export function shouldReverse(geometry, p, heading) {
  if (heading == null) return false;
  const m = geometry.match(p); return !!m && Math.abs(angleDifference(heading, geometry.bearingAt(m.along))) > 100;
}
export function turnLabel(angle) {
  const side = angle > 0 ? 'w prawo' : 'w lewo', size = Math.abs(angle);
  return size >= 150 ? `Nawrót ${side}` : size >= 100 ? `Ostro ${side}` : side[0].toUpperCase() + side.slice(1);
}

// --- punkty pośrednie; Stop to lista punktów: jeden albo narysowany odcinek ---
export const MAX_VIA = 12;
export function insertStop(from, via, to, stop) {
  const gaps = pairs([[from], ...via, [to]]), last = a => a[a.length - 1];
  let best = null, cost = Infinity;
  gaps.forEach(([a, b], i) => { for (const s of [stop, [...stop].reverse()]) { const c = distanceMeters(last(a), s[0]) + distanceMeters(last(s), b[0]) - distanceMeters(last(a), b[0]); if (c < cost) { cost = c; best = [i, s]; } } });
  return [...via.slice(0, best[0]), best[1], ...via.slice(best[0])];
}
const thin = (line, gap) => line.reduce((out, p) => { if (!out.length || distanceMeters(out[out.length - 1], p) >= gap) out.push(p); return out; }, []);
/** Dodaje kreskę do planu; null, gdy jest za krótka. exact zostawia dokładny przebieg kreski przyklejonej do dróg; to = null dokłada kreskę na końcu. */
export function addStroke(from, via, to, stroke, reach, exact = false) {
  const s = exact ? stroke : thin(stroke, Math.max(3, reach / 6)); if (s.length < 2) return null;
  const rest = via.filter(v => v.length > 1 || stopDistance(s, v[0]) > reach);
  for (let i = 0; i < rest.length; i++) if (rest[i].length > 1) { const longer = extendLane(rest[i], s, reach); if (longer) return [...rest.slice(0, i), longer, ...rest.slice(i + 1)]; }
  if (to) return insertStop(from, rest, to, s);
  const last = rest.length ? rest[rest.length - 1] : [from], end = last[last.length - 1];
  return [...rest, distanceMeters(end, s[0]) <= distanceMeters(end, s[s.length - 1]) ? s : [...s].reverse()];
}
/** Przejechany ślad pocięty w miejscach bez GPS, bez drgań z postoju; tylko taki nadaje się na drogę dla planera. */
export function riddenPieces(points) {
  const out = []; let part = [];
  for (const p of points) {
    const last = part[part.length - 1], d = last ? distanceMeters(last, p) : 0;
    if (last && (d > 150 || d > 60 && p.time - last.time > 60000)) { out.push(part); part = []; }
    if (!part.length || d >= 8) part.push(p);
  }
  out.push(part); return out.map(l => l.map(p => pos(p.lat, p.lon))).filter(l => l.length > 1 && lineLength(l) >= 50);
}
/** Fragmenty śladu, których jeszcze nie ma wśród [known]; krótkie różnice to tylko niedokładność GPS. */
export function freshRuns(points, known, near = 15) {
  if (points.length < 2) return [];
  const grid = new Map(), cell = v => Math.floor(v * 4000), at = (a, b) => `${a}:${b}`;
  const range = l => { let a = 90, b = -90, c = 180, d = -180; for (const p of l) { a = Math.min(a, p.lat); b = Math.max(b, p.lat); c = Math.min(c, p.lon); d = Math.max(d, p.lon); } return [a, b, c, d]; }, [s, n, w, e] = range(points), pad = .0005;
  const close = l => { const [a, b, c, d] = range(l); return b > s - pad && a < n + pad && d > w - pad && c < e + pad; };
  for (const l of known) if (close(l)) for (const p of everyMeters(l, 10)) { const k = at(cell(p.lat), cell(p.lon)); grid.has(k) ? grid.get(k).push(p) : grid.set(k, [p]); }
  const seen = points.map(p => { const y = cell(p.lat), x = cell(p.lon); for (let a = y - 1; a <= y + 1; a++) for (let b = x - 1; b <= x + 1; b++) if (grid.get(at(a, b))?.some(q => distanceMeters(p, q) <= near)) return true; return false; });
  const runs = value => { const out = []; for (let i = 0, j; i < seen.length; i = j) { for (j = i; j < seen.length && seen[j] === seen[i];) j++; if (seen[i] === value) out.push([Math.max(0, i - 1), Math.min(seen.length - 1, j), i, j]); } return out; };
  const flip = (value, limit, inner) => { for (const [a, b, i, j] of runs(value)) if (lineLength(points.slice(a, b + 1)) < limit && !(inner && (i === 0 || j === seen.length))) seen.fill(!value, i, j); };
  flip(false, 60, false); flip(true, 150, true);
  return runs(false).map(([a, b]) => points.slice(a, b + 1)).filter(l => lineLength(l) >= 50);
}
/** Odcinki do wspólnej bazy: bez 200 m wokół początku i końca jazdy, żeby nie zdradzać domu, i bez dróg, które już w niej są. */
export function shareable(points, ends, known) {
  const parts = [[]]; for (const p of points) if (ends.some(e => distanceMeters(e, p) < 200)) { if (parts[parts.length - 1].length) parts.push([]); } else parts[parts.length - 1].push(p);
  return parts.flatMap(riddenPieces).flatMap(l => freshRuns(l, known));
}
export const stopDistance = (stop, p) => stop.length < 2 ? distanceMeters(stop[0], p) : new RouteGeometry(stop).match(p)?.distance ?? distanceMeters(stop[0], p);
export function remainingVia(via, route, along, here) {
  return via.map(stop => {
    const all = stop.map(p => [p, route.match(p)?.along ?? 0]); let i = 0;
    while (i < all.length && (all[i][1] <= along + 20 || distanceMeters(all[i][0], here) <= 150)) i++;
    const ahead = all.slice(i); return ahead.length ? [ahead[0][1], ahead.map(a => a[0])] : null;
  }).filter(Boolean).sort((a, b) => a[0] - b[0]).map(a => a[1]);
}
export const viaText = via => via.map(s => s.map(p => `${p.lat},${p.lon}`).join(' ')).join(';');
export const parseVia = s => (s || '').split(';').map(stop => stop.split(' ').map(p => p.split(',').map(parseFloat)).filter(a => a.length === 2 && a.every(isFinite)).map(a => pos(a[0], a[1]))).filter(s => s.length);

// --- drogi ekipy ---
export function everyMeters(line, step) {
  const out = line.slice(0, 1);
  for (const [a, b] of pairs(line)) { const n = Math.max(1, Math.ceil(distanceMeters(a, b) / step)); for (let i = 1; i <= n; i++) { const t = i / n; out.push(pos(a.lat + (b.lat - a.lat) * t, a.lon + (b.lon - a.lon) * t)); } }
  return out;
}
/** Kolejna kreska przedłuża drogę z jednego końca albo poprawia jej środek; null, gdy nie pasuje do reszty. */
export function extendLane(line, stroke, reach) {
  const s = thin(stroke, 3); if (s.length < 2) return null;
  if (!line.length) return s;
  const fixed = redraw(line.map(p => ({ ...p, alt: 0, speed: 0, time: 0 })), s, reach).track;
  if (fixed) return fixed.map(p => pos(p.lat, p.lon));
  const first = line[0], last = line[line.length - 1], a = s[0], b = s[s.length - 1];
  const near = [distanceMeters(last, a), distanceMeters(last, b), distanceMeters(first, b), distanceMeters(first, a)], best = near.indexOf(Math.min(...near));
  if (near[best] > reach) return null;
  const back = [...s].reverse();
  return best === 0 ? [...line, ...s] : best === 1 ? [...line, ...back] : best === 2 ? [...s, ...line] : [...back, ...line];
}
/** Rozpoznaje przejechanie całej drogi po pozycjach GPS, w dowolną stronę. */
export class LaneWatch {
  marks = new Map(); seen = new Map();
  update(lanes, f) {
    if (f.accuracy > 25) return [];
    return lanes.filter(lane => {
      if (!this.marks.has(lane.id)) this.marks.set(lane.id, everyMeters(lane.points, 15));
      if (!this.seen.has(lane.id)) this.seen.set(lane.id, new Set());
      const points = this.marks.get(lane.id), done = this.seen.get(lane.id);
      points.forEach((p, i) => { if (distanceMeters(p, f.pos) <= 20) done.add(i); });
      // Skrajne punkty są obowiązkowe, żeby krótkiej drogi nie zaliczył ktoś, kto stał przy jednym końcu.
      const whole = done.size >= points.length * .9 && done.has(0) && done.has(points.length - 1);
      if (whole) this.seen.delete(lane.id);
      return whole;
    });
  }
}

// --- dorysowanie śladu ---
export function redraw(track, stroke, reach) {
  const line = thin(stroke, 2), fail = problem => ({ track: null, problem });
  if (track.length < 2 || line.length < 2) return fail('Kreska jest za krótka. Przybliż mapę i spróbuj ponownie.');
  const along = [0]; for (let i = 1; i < track.length; i++) along.push(along[i - 1] + distanceMeters(track[i - 1], track[i]));
  const starts = spotsOn(track, along, line[0], reach), ends = spotsOn(track, along, line[line.length - 1], reach);
  if (!starts.length || !ends.length) return fail('Zacznij i skończ kreskę na śladzie.');
  const length = lineLength(line);
  const [a, b] = minBy(starts.flatMap(s => ends.map(e => [s, e])), ([s, e]) => Math.abs(Math.abs(e.along - s.along) - length) + s.away + e.away + (e.along < s.along ? .5 : 0));
  const forward = a.along <= b.along, from = forward ? a : b, to = forward ? b : a, drawn = forward ? line : [...line].reverse(), replaced = to.along - from.along;
  const total = along[along.length - 1];
  // Na pętli krótsza droga między końcami kreski może prowadzić przez start.
  if (distanceMeters(track[0], track[track.length - 1]) <= 50 && Math.abs(total - replaced - length) < Math.abs(replaced - length)) return fail('Nie rysuj przez start i metę. Popraw osobno odcinek przed nimi i za nimi.');
  const p = trackAt(track, from), q = trackAt(track, to); let done = distanceMeters(p, drawn[0]);
  const whole = Math.max(.1, done + length + distanceMeters(drawn[drawn.length - 1], q));
  const middle = drawn.map((g, i) => { if (i) done += distanceMeters(drawn[i - 1], g); const k = clamp(done / whole, 0, 1); return { lat: g.lat, lon: g.lon, alt: p.alt + (q.alt - p.alt) * k, speed: 0, time: p.time + Math.trunc((q.time - p.time) * k) }; });
  const all = [...track.slice(0, from.segment + 1), p, ...middle, q, ...track.slice(to.segment + 1)];
  return { track: all.filter((x, i) => !i || !samePos(all[i - 1], x)), problem: '' };
}
function trackAt(track, s) {
  const a = track[s.segment], b = track[s.segment + 1]; if (s.t <= 0) return a; if (s.t >= 1) return b;
  return { lat: a.lat + (b.lat - a.lat) * s.t, lon: a.lon + (b.lon - a.lon) * s.t, alt: a.alt + (b.alt - a.alt) * s.t, speed: 0, time: a.time + Math.trunc((b.time - a.time) * s.t) };
}
/** Najbliższe miejsce z każdego przejścia śladu w zasięgu. */
function spotsOn(track, along, p, reach) {
  const out = [], my = 111195, mx = my * Math.cos(rad(p.lat)); let best = null;
  for (let i = 0; i < track.length - 1; i++) {
    const ax = (track[i].lon - p.lon) * mx, ay = (track[i].lat - p.lat) * my, dx = (track[i + 1].lon - track[i].lon) * mx, dy = (track[i + 1].lat - track[i].lat) * my;
    const square = dx * dx + dy * dy, t = square ? clamp(-(ax * dx + ay * dy) / square, 0, 1) : 0, away = Math.hypot(ax + dx * t, ay + dy * t);
    if (away <= reach) { if (!best || away < best.away) best = { segment: i, t, along: along[i] + (along[i + 1] - along[i]) * t, away }; }
    else { if (best) out.push(best); best = null; }
  }
  if (best) out.push(best);
  return out;
}

// --- próby: start we właściwym kierunku, punkty kontrolne co 25 m po kolei i meta ---
export const RunPhase = { TO_START: 'TO_START', RUNNING: 'RUNNING', DONE: 'DONE' };
const STEP = 25, CORRIDOR = 15, CLIMB_FINISH = 10, MAX_ACCURACY = 25, MAX_GAP = 5000;
export class RunTracker {
  /** @param type 'climb' | 'track' | 'trial' */
  constructor(route, type) {
    this.geometry = new RouteGeometry(route); this.climb = type === 'climb'; this.loop = type === 'track'; this.timed = !this.climb;
    this.checkpoints = []; for (let s = STEP; s < this.geometry.total - STEP / 2; s += STEP) this.checkpoints.push(s);
    this.start = route[0]; this.end = this.loop ? route[0] : route[route.length - 1];
    this.startBearing = this.geometry.bearingAt(0); this.endBearing = this.loop ? this.startBearing : this.geometry.bearingAt(this.geometry.total);
    this.phase = RunPhase.TO_START; this.startedAt = 0; this.next = 0; this.last = null; this.lastTime = 0; this.missed = null;
  }
  get progress() { return this.phase === RunPhase.DONE ? 1 : this.phase === RunPhase.TO_START ? 0 : (this.next + 1) / (this.checkpoints.length + 1); }
  get target() { return this.phase !== RunPhase.RUNNING ? this.start : this.next < this.checkpoints.length ? this.geometry.at(this.checkpoints[this.next]) : this.end; }
  /** Zwraca null albo {type: 'started'|'finished'|'rejected', ms, at, reason}. */
  update(p, time, accuracy) {
    if (this.phase === RunPhase.DONE || accuracy > MAX_ACCURACY || time <= this.lastTime) return null;
    const from = this.last, fromTime = this.lastTime; this.last = p; this.lastTime = time;
    // Po przerwie w GPS nie wiadomo, którędy jechał kierowca.
    if (!from || time - fromTime > MAX_GAP) {
      if (from && this.phase === RunPhase.RUNNING && this.timed) { this.phase = RunPhase.TO_START; this.missed = null; return { type: 'rejected', reason: 'Przerwa w sygnale GPS. Zacznij od nowa.' }; }
      return this.climb ? this.climbStart(p, time) : null;
    }
    if (this.climb) { const e = this.climbStart(p, time); if (e) return e; }
    const when = t => t == null ? null : fromTime + Math.trunc((time - fromTime) * t);
    const startCross = this.timed ? when(this.crossing(from, p, this.start, this.startBearing)) : null;
    if (this.phase === RunPhase.TO_START) { if (startCross == null) return null; this.begin(startCross); return { type: 'started' }; }
    const cp = this.checkpoints;
    while (this.next < cp.length && this.segmentDistance(this.geometry.at(cp[this.next]), from, p) <= CORRIDOR) this.next++;
    const complete = this.next === cp.length;
    this.missed = null;
    if (!complete && !(this.loop && this.next === 0)) { const wanted = cp[this.next], m = this.geometry.match(p, { hint: wanted }); if (m && m.distance <= CORRIDOR && m.along > wanted + 2 * STEP) this.missed = wanted; }
    if (this.climb) { if (!complete || this.segmentDistance(this.end, from, p) > CLIMB_FINISH) return null; this.phase = RunPhase.DONE; this.missed = null; return { type: 'finished', ms: 0, at: time }; }
    const finish = this.loop ? startCross : when(this.crossing(from, p, this.end, this.endBearing));
    if (complete && finish != null && finish > this.startedAt) {
      const ms = finish - this.startedAt;
      // Meta okrążenia jest zarazem startem następnego.
      if (this.loop) this.begin(finish); else this.phase = RunPhase.TO_START;
      return { type: 'finished', ms, at: finish };
    }
    if (startCross != null) {
      const shortcut = this.next > 0; this.begin(startCross);
      return shortcut ? { type: 'rejected', reason: this.loop ? 'Okrążenie niezaliczone: ominięto fragment pętli.' : 'Przejazd zaczęty od nowa.' } : { type: 'started' };
    }
    return null;
  }
  begin(at) { this.phase = RunPhase.RUNNING; this.startedAt = at; this.next = 0; this.missed = null; }
  climbStart(p, time) {
    if (distanceMeters(p, this.start) > CORRIDOR || this.phase === RunPhase.RUNNING && (this.next === 0 || distanceMeters(p, this.target) < 45)) return null;
    this.begin(time); return { type: 'started' };
  }
  /** Ułamek odcinka a–b, w którym przecina linię bramki w kierunku jazdy, albo null. */
  crossing(a, b, gate, bearing) {
    const [af, al] = local(a, gate, bearing), [bf, bl] = local(b, gate, bearing);
    if (af >= 0 || bf < 0) return null;
    const t = -af / (bf - af); return Math.abs(al + (bl - al) * t) <= CORRIDOR ? t : null;
  }
  segmentDistance(p, a, b) {
    const [ax, ay] = local(a, p, 0), [bx, by] = local(b, p, 0), dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
    const t = length ? clamp(-(ax * dx + ay * dy) / length, 0, 1) : 0; return Math.hypot(ax + t * dx, ay + t * dy);
  }
}
function local(p, gate, bearing) { const d = distanceMeters(gate, p), angle = rad(bearingTo(gate, p) - bearing); return [d * Math.cos(angle), d * Math.sin(angle)]; }
