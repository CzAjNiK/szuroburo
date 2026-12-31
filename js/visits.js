// Samoczynne zaliczanie miejsc i górek po dojechaniu oraz przejazdów prób i pętli; podjazd włącza się ręcznie. Odpowiednik: AutoVisits.kt
import { distanceMeters, RunTracker } from './geo.js';
import { PLACE, completedBy } from './community.js';

/** Szczyt na mapie jest przybliżony, więc zalicza się z większej odległości niż miejsce ekipy. */
export const PEAK_RADIUS = 30;
/** Największy błąd GPS, przy którym zaliczamy miejsca. */
export const VISIT_ACCURACY = 20;
/** Od tej odległości od startu pilnujemy przejazdu; dalej od celu uznajemy go za porzucony. */
const WATCH = 1000, MAX_GAP = 5000;
export class AutoVisits {
  runs = new Map(); best = new Map(); seen = new Set(); last = null;
  /**
   * o: {user, places, peaks, busy, line(place), donePeak(id), done(place)}; busy to miejsce ręcznie włączonej próby, a line daje ślad albo null, gdy jeszcze się wczytuje.
   * Zwraca listę {place|peak, at, ms, send}; send mówi, czy wynik trzeba wysłać. Wpis z polem run to dopiero start przejazdu.
   */
  update(f, o) {
    const out = [], first = id => { const k = `${o.user}:${id}`; if (this.seen.has(k)) return false; this.seen.add(k); return true; };
    const good = f.accuracy <= VISIT_ACCURACY, from = good && this.last && f.time - this.last.time <= MAX_GAP ? this.last.pos : f.pos; if (good) this.last = f;
    // Przy szybkiej jeździe między odczytami GPS jest kilkanaście metrów, więc liczy się cały przejechany odcinek.
    const passed = (p, r) => {
      if (Math.abs(p.lat - f.pos.lat) * 111000 > r + 500) return false; const my = 111195, mx = my * Math.cos(p.lat * Math.PI / 180);
      const ax = (from.lon - p.lon) * mx, ay = (from.lat - p.lat) * my, dx = (f.pos.lon - from.lon) * mx, dy = (f.pos.lat - from.lat) * my, l = dx * dx + dy * dy, t = l ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / l)) : 0;
      return Math.hypot(ax + dx * t, ay + dy * t) <= r;
    };
    const within = (p, r) => Math.abs(p.lat - f.pos.lat) * 111000 <= r && distanceMeters(p, f.pos) <= r;
    if (good) for (const s of o.peaks) if (s.id && passed(s.pos, PEAK_RADIUS) && !o.donePeak(s.id) && first(s.id)) out.push({ peak: s, at: f.time, ms: 0, send: true });
    const alive = new Set();
    for (const place of o.places) {
      const type = PLACE[place.type];
      if (type.spot) { if (type.ranking && good && passed(place.start, type.visitRadius) && !completedBy(place, o.user) && !o.done(place) && first(place.id)) out.push({ place, at: f.time, ms: 0, send: true }); continue; }
      if (!type.timed || place.id === o.busy) continue;
      const key = `${o.user}:${place.id}:${place.trackPath}`; let run = this.runs.get(key);
      if (!run) { if (!within(place.start, WATCH)) continue; const line = o.line(place); if (!line) continue; run = new RunTracker(line, place.type); this.runs.set(key, run); }
      const e = run.update(f.pos, f.time, f.accuracy);
      const known = [place.laps.find(l => l.userId === o.user)?.ms, this.best.get(`${o.user}:${place.id}`)].filter(v => v != null), best = known.length ? Math.min(...known) : null;
      if (e?.type === 'started') out.push({ place, run, best });
      if (e?.type === 'finished') {
        const send = best === null || e.ms < best;
        if (send) this.best.set(`${o.user}:${place.id}`, e.ms); out.push({ place, at: e.at, ms: e.ms, send });
      }
      if (within(run.target, WATCH)) alive.add(key);
    }
    for (const k of this.runs.keys()) if (!alive.has(k)) this.runs.delete(k);
    return out;
  }
}
