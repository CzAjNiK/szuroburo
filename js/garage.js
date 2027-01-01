// Garaż: motocykle, motogodziny, style jazdy, plan serwisowy i przypomnienia.
// Odpowiednik: dane z MainActivity.kt, EngineHours.kt, RidingLevel.kt, ServicePlan.kt, ServiceIntervals.kt, ServiceReminders.kt
import { prefs } from './db.js';
import { distanceMeters } from './geo.js';

export const hours = v => Number(v).toFixed(1);
export const mthText = v => Number.isInteger(v) ? String(v) : v.toFixed(1).replace('.', ',');
export function parseMth(text) { const t = String(text ?? '').trim().replace(',', '.'); if (!t) return null; const v = Number(t); return Number.isFinite(v) ? v : null; }
export const nextId = ids => Math.max(0, ...ids) + 1;
const two = v => String(v).padStart(2, '0');
export const dateText = d => `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()}`;
export const today = () => dateText(new Date());
export function parseServiceDate(text) { const m = /^(\d\d)\.(\d\d)\.(\d{4})$/.exec(String(text).trim()); if (!m) return null; const d = new Date(+m[3], m[2] - 1, +m[1]); return d.getDate() === +m[1] && d.getMonth() === m[2] - 1 ? d : null; }

// --- marki ---
export const CUSTOM_BRAND = 'Inna / Własna';
export const brandGroups = [
  ['Europejskie', ['KTM', 'Husqvarna', 'GasGas', 'Beta', 'Sherco', 'TM Racing', 'Fantic', 'Rieju']],
  ['Japońskie', ['Yamaha', 'Honda', 'Kawasaki', 'Suzuki']],
  ['Chińskie i pitbike', ['Asix', 'Diabolini', 'Alfarad', 'MRF', 'Kayo', 'YCF', 'Apollo', 'Barton', 'Romet', 'Junak', 'Zontes', 'Loncin', 'Brixton', 'Voge']],
  ['Pozostałe', [CUSTOM_BRAND]]
];
export const brandKey = b => String(b || '').trim().toLowerCase().replace(/[- ]/g, '');
export const selectableBrand = v => brandGroups.flatMap(g => g[1]).find(b => b !== CUSTOM_BRAND && brandKey(b) === brandKey(v)) || CUSTOM_BRAND;
const ACCENTS = {
  ktm: 'FF6600 FFAB40 713000', husqvarna: '9AB6E3 D9E021 1B365D', gasgas: 'E10600 FF6B60 70120D', kawasaki: '00A651 9BE15D 075C32', yamaha: '8DAAFF B2CCFF 0033A0', honda: 'CC0000 FF7777 740D0D', suzuki: 'F2B705 4A9DDB 735800',
  sherco: '76B7F4 FFD100 0055A4', beta: 'D50032 4779E6 7A1731', tmracing: '64B7F2 9DD8FF 0077C8', fantic: 'C8102E E77A8D 711B2C', rieju: 'D92B2B FF905B 762222', asix: 'E85D04 FFA45C 753708', diabolini: 'C62828 E57373 702323',
  alfarad: '2E7D32 9CCC65 245A2A', mrf: 'B71C1C E57373 6F1B1B', kayo: 'D32F2F 4D83D8 7C2525', ycf: 'C62828 F2F2F2 702323', apollo: 'EF6C00 FFB74D 75400A', barton: '008C95 6AD0CC 15565B', romet: '6EB1F0 B2D9FF 0057A8',
  junak: 'C8102E E99AAA 711B2C', zontes: '008C9E 71D6DC 155B65', loncin: '81A9F2 B1C9FF 174EA6', brixton: 'D4A017 E8CB79 715B1D', voge: '007C91 74C7D0 15545D'
};
/** Kolor marki rozjaśniony tak, by dał się czytać na ciemnej karcie. */
export function brandAccent(brand, panel = '22262B') {
  const rgb = h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255), lum = c => c.map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
  const [p, secondary, container] = (ACCENTS[brandKey(brand)] || 'E85D04 FFAB40 713000').split(' '), base = rgb(p), back = lum(rgb(panel)); let c = base;
  for (let a = 0; a < 1; a += .05) { c = base.map(v => v + (1 - v) * a); const l = lum(c); if ((Math.max(l, back) + .05) / (Math.min(l, back) + .05) >= 4.5) break; }
  return { primary: '#' + c.map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join(''), secondary: '#' + secondary, container: '#' + container, onPrimary: lum(c) > .42 ? '#17191C' : '#FFFFFF' };
}

// --- zapis garażu; pola jak w JSON-ie Androida ---
export const newBike = (id, extra = {}) => ({ id, name: '', hours: 0, year: '', cc: '', oil: 15, air: 20, lastOil: 0, lastAir: 0, lastDrive: 0, lastPiston: 0, brand: 'KTM', crankInterval: 100, lastCrank: 0, crankNote: '', cylinderInterval: 80, lastCylinder: 0, cylinderCoating: 'Nieokreślone', pistonSelection: 'Nieokreślone', cylinderNote: '', suspensionInterval: 30, lastSuspension: 0, driveInterval: 30, pistonInterval: 80, category: 'Enduro', engineCycle: '2T', pct: 0, ...extra });
const defaults = () => ({ bikes: [newBike(1, { name: 'EXC 300', hours: 12.5, year: '2023', cc: '300', lastOil: 12.5, lastAir: 12.5, lastDrive: 12.5, lastPiston: 12.5, lastCrank: 12.5, lastCylinder: 12.5, lastSuspension: 12.5 })], activeId: 1, services: [], rides: [], notes: [], driver: '', phone: '', level: '', onboarded: false, mthRides: [], mthLog: [] });
const list = v => Array.isArray(v) ? v : [];
const ridesIn = a => list(a).map(r => ({ id: r.id, bikeId: r.bikeId, runs: list(r.runs).reduce((o, v, i, all) => { if (i % 2) o.push([all[i - 1], v]); return o; }, []) })).filter(r => r.runs.length);
const ridesOut = a => a.map(r => ({ id: r.id, bikeId: r.bikeId, runs: r.runs.flat() }));
/** Rzuca wyjątek, gdy zapis jest uszkodzony. */
export function parseGarage(raw) {
  const o = JSON.parse(raw), need = (v, type) => { if (typeof v !== type) throw new Error('Uszkodzony zapis garażu'); return v; };
  const bikes = list(o.bikes).map(b => { need(b.id, 'number'); need(b.name, 'string'); need(b.hours, 'number'); return newBike(b.id, b); });
  const services = list(o.services).map(s => { need(s.id, 'number'); need(s.category, 'string'); return { id: s.id, bikeId: s.bikeId, category: s.category, date: s.date || '', hours: +s.hours || 0, cost: +s.cost || 0, note: s.note || '', ...(Array.isArray(s.parts) && { parts: s.parts }) }; });
  const used = new Set(); let next = nextId(list(o.notes).map(n => n.id || 0));
  const notes = list(o.notes).map(n => { let id = n.id || 0; if (id <= 0 || used.has(id)) { while (used.has(next)) next++; id = next++; } used.add(id); return { id, bikeId: n.bikeId, title: n.title || '', body: n.body || '', updatedAt: n.updatedAt || 0 }; });
  return { bikes, activeId: o.activeId ?? 1, services, rides: list(o.rides), notes, driver: o.driver || '', phone: o.phone || '', level: String(o.level ?? ''), onboarded: !!o.onboarded, mthRides: ridesIn(o.mthRides), mthLog: list(o.mthLog).filter(e => SOURCES[e.source]).map(e => ({ ...e, rides: ridesIn(e.rides) })) };
}
export const garageJson = d => JSON.stringify({ ...d, mthRides: ridesOut(d.mthRides), mthLog: d.mthLog.map(e => ({ ...e, rides: ridesOut(e.rides) })) });
const box = prefs('garage');
export function loadData() {
  const raw = box.get('data'); if (!raw) return defaults();
  try { const d = parseGarage(raw); return d.bikes.length ? d : { ...d, bikes: defaults().bikes }; }
  // Uszkodzony zapis zostaje w kopii, zanim nadpiszą go dane domyślne.
  catch { box.set({ data_corrupt_backup: raw }); return defaults(); }
}
export const saveData = d => box.set({ data: garageJson(d) });
export const rawGarage = () => box.get('data');
export const restoreGarage = raw => box.set({ data_before_restore: box.get('data'), data: raw });

// --- motogodziny ---
export const SOURCES = { SESSION: 'Jazda', METER: 'Stan licznika', MANUAL: 'Dodane ręcznie', SKIPPED: 'Pominięta jazda' };
const RIDING_SPEED = 1.4, HOP = 30, SAMPLE_REACH = 40000, LOG_LIMIT = 100;
/** Kiedy silnik pracował. Jazdę rozpoznaje GPS, o postoju decydują drgania [[czas, czy drga]], a bez nich jego długość. */
export function engineRuns(points, end, idleMs, pauses = [], vibration = []) {
  let runs = [], anchor = points[0], moved = false; if (!anchor) return [];
  const stop = (from, to, known) => {
    const s = vibration.filter(v => v[0] >= from && v[0] <= to);
    // Pierwszy pomiar obejmuje też chwilę od zatrzymania.
    if (s.length >= 2) s.forEach(([at, on], i) => { if (on) runs.push([i ? at : Math.max(from, at - SAMPLE_REACH), Math.min(s[i + 1]?.[0] ?? to, at + SAMPLE_REACH)]); });
    else if (known && to - from <= idleMs) runs.push([from, to]);
  };
  for (const p of points.slice(1)) {
    const d = distanceMeters(anchor, p); if (d < HOP || p.time <= anchor.time) continue;
    if (d / ((p.time - anchor.time) / 1000) >= RIDING_SPEED) runs.push([anchor.time, p.time]); else stop(anchor.time, p.time, true);
    anchor = p; moved = true;
  }
  // Nagranie bez ruszenia z miejsca liczy się tylko wtedy, gdy potwierdzą je drgania.
  if (end > anchor.time) stop(anchor.time, end, moved);
  for (const [a, b] of pauses) runs = runs.flatMap(r => b <= r[0] || a >= r[1] ? [r] : [[r[0], a], [b, r[1]]].filter(x => x[1] > x[0]));
  return runs.filter(r => r[1] > r[0]).sort((a, b) => a[0] - b[0]).reduce((out, r) => { const last = out[out.length - 1]; if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else out.push([...r]); return out; }, []);
}
export const rideFrom = r => r.runs[0][0], rideTo = r => r.runs[r.runs.length - 1][1], rideMs = r => r.runs.reduce((s, x) => s + x[1] - x[0], 0);
export const tenth = v => Math.round(v * 10) / 10;
const cents = v => Math.round(v * 100) / 100;
export const ridesMth = (rides, correction) => tenth(rides.reduce((s, r) => s + rideMs(r), 0) / 3600000 * correction / 100);
/** Przejazdy z zakończonych sesji; sesja trwa, dopóki przerwa jest krótsza niż gapMs albo coś się nagrywa. */
export function finishedRides(d, bikeId, now, gapMs, recording) {
  if (recording) return [];
  const rides = d.mthRides.filter(r => r.bikeId === bikeId).sort((a, b) => rideFrom(a) - rideFrom(b)); if (!rides.length) return [];
  let start = 0; for (let i = 1; i < rides.length; i++) if (rideFrom(rides[i]) - rideTo(rides[i - 1]) >= gapMs) start = i;
  return now - rideTo(rides[rides.length - 1]) >= gapMs ? rides : rides.slice(0, start);
}
/** Czas sprzed ostatniego odczytu licznika jest już w tym odczycie, więc się nie liczy. */
export function addRide(d, ride) {
  const read = Math.max(0, ...d.mthLog.filter(e => e.bikeId === ride.bikeId && e.source === 'METER').map(e => e.at)), runs = ride.runs.filter(r => r[1] > read).map(r => [Math.max(r[0], read), r[1]]);
  return !runs.length || d.mthRides.some(r => r.id === ride.id) || !d.bikes.some(b => b.id === ride.bikeId) ? d : { ...d, mthRides: [...d.mthRides, { ...ride, runs }] };
}
const logged = (d, bikeId, delta, source, rides, at) => { const ids = new Set(rides.map(r => r.id)); return { ...d, mthRides: d.mthRides.filter(r => !ids.has(r.id)), mthLog: [...d.mthLog, { id: nextId(d.mthLog.map(e => e.id)), bikeId, at, delta, source, rides }].slice(-LOG_LIMIT) }; };
export function addMth(d, bikeId, delta, source, rides = [], now = Date.now()) {
  const old = d.bikes.find(b => b.id === bikeId); if (!old) return d;
  const h = Math.max(0, cents(old.hours + delta));
  return logged({ ...d, bikes: d.bikes.map(b => b.id === bikeId ? { ...b, hours: h } : b) }, bikeId, cents(h - old.hours), source, rides, now);
}
/** Stan licznika wpisany ręcznie; czekające przejazdy tego motocykla są już w odczycie. */
export function withMeterReadings(d, old, now = Date.now()) {
  // Historia usuniętego motocykla nie może przejść na nowy z tym samym numerem.
  const ids = new Set(d.bikes.map(b => b.id)), clean = { ...d, mthRides: d.mthRides.filter(r => ids.has(r.bikeId)), mthLog: d.mthLog.filter(e => ids.has(e.bikeId)) };
  if (d.mthLog !== old.mthLog) return clean;
  return clean.bikes.reduce((x, b) => { const before = old.bikes.find(o => o.id === b.id)?.hours; return before === undefined || Math.abs(before - b.hours) < .001 ? x : logged(x, b.id, cents(b.hours - before), 'METER', x.mthRides.filter(r => r.bikeId === b.id), now); }, clean);
}
/** Zmiany sprzed odczytu licznika nie da się cofnąć, bo odczyt już ją uwzględnia. */
export const canUndo = (d, e) => !d.mthLog.some(x => x.bikeId === e.bikeId && x.id > e.id && x.source === 'METER');
export const undoMth = (d, e, returnRides) => !d.mthLog.some(x => x.id === e.id) || !canUndo(d, e) ? d : { ...d, bikes: d.bikes.map(b => b.id === e.bikeId ? { ...b, hours: Math.max(0, cents(b.hours - e.delta)) } : b), mthRides: returnRides ? [...d.mthRides, ...e.rides] : d.mthRides, mthLog: d.mthLog.filter(x => x.id !== e.id) };

// --- styl jazdy ---
/** Od najspokojniejszego. Numery trafiają do zapisu i na serwer, więc nowe poziomy mają kolejne wolne; sport to część drogi od terminu zwykłego do sportowego. */
export const LEVELS = [
  { id: 1, sport: 0, label: 'Amator', hint: 'Rekreacja i turystyka: terminy dla zwykłej jazdy' },
  { id: 4, sport: .25, label: 'Regularny', hint: 'Częste wyjazdy w teren, umiarkowane tempo: ćwierć drogi od terminów zwykłych do sportowych' },
  { id: 2, sport: .5, label: 'Średniozaawansowany', hint: 'Regularne treningi: połowa drogi między terminami, wyliczona przez aplikację' },
  { id: 5, sport: .75, label: 'Zaawansowany', hint: 'Szybka jazda i ciężki teren, czasem zawody: trzy czwarte drogi do terminów sportowych' },
  { id: 3, sport: 1, label: 'Pro', hint: 'Zawody i pełny gaz: najkrótsze terminy, sportowe' }
];
export const levelName = id => LEVELS.find(l => l.id === id)?.label;
export const levelFrom = s => LEVELS.find(l => String(s) === String(l.id) || String(s).toLowerCase() === l.label.toLowerCase())?.id ?? null;
export const ridingLevel = d => levelFrom(d.level) ?? 2;
const oldest = bike => bike.category === 'Cross' ? 3 : 1;
/** Zalecany interwał każdej pracy, także tych złożonych w „Remont silnika”. */
const advised = (bike, level) => Object.fromEntries(partsOf(serviceProfile(bike, level).tasks).map(t => [t.category, t.everyMth]));
/** Skutek przesunięcia terminów o pct procent: [{category, title, from, to, own}]. Wpisane ręcznie (own) zmienia dopiero all. */
export const pctChanges = (bike, level, pct, all) => {
  const before = advised(bike, level ?? oldest(bike)), now = advised(bike, level ?? 2);
  return partsOf(serviceProfile({ ...bike, pct }, level ?? 2).tasks).filter(t => t.everyMth != null).map(t => {
    const stored = intervalOf(bike, t.category), from = stored ?? now[t.category], own = stored != null && stored !== before[t.category];
    return { category: t.category, title: t.title, from, to: own && !all ? from : t.everyMth, own };
  });
};
export const withPct = (bike, level, pct, all) => pctChanges(bike, level, pct, all).reduce((b, c) => withInterval(b, c.category, c.to), { ...bike, pct });
/** Przelicza tylko te interwały, które równały się dawnemu zaleceniu; wpisane ręcznie zostają. */
export const levelChanges = (bikes, old, now) => bikes.flatMap(bike => {
  const before = advised(bike, old ?? oldest(bike));
  return partsOf(serviceProfile(bike, now).tasks).map(t => { const own = intervalOf(bike, t.category); return own != null && t.everyMth != null && own === before[t.category] && own !== t.everyMth ? { bikeId: bike.id, bike: `${bike.brand} ${bike.name}`, category: t.category, title: t.title, from: own, to: t.everyMth } : null; }).filter(Boolean);
});
export function withLevel(d, level) { const ch = levelChanges(d.bikes, levelFrom(d.level), level); return { ...d, level: String(level), bikes: d.bikes.map(b => ch.filter(c => c.bikeId === b.id).reduce((x, c) => withInterval(x, c.category, c.to), b)) }; }

// --- plan serwisowy ---
/** Jedna pozycja planu na tłok, cylinder i korbę. Każda część ma własny licznik, bo instrukcje podają dla nich różne terminy. */
export const ENGINE = 'Remont silnika', ENGINE_PARTS = ['Tłok', 'Stan cylindra', 'Korba'];
const partsOf = tasks => tasks.flatMap(t => t.subs ?? [t]);
/** Czy wpis historii zeruje licznik tej pracy; dawne wpisy mają w kategorii samą część. */
const covers = (s, category) => s.category === category || s.category === ENGINE && !!s.parts?.includes(category);
const countersOf = s => s.category === ENGINE ? s.parts ?? [] : [s.category];
export const FIELDS = { 'Olej': ['oil', 'lastOil'], 'Filtr powietrza': ['air', 'lastAir'], 'Napęd': ['driveInterval', 'lastDrive'], 'Tłok': ['pistonInterval', 'lastPiston'], 'Korba': ['crankInterval', 'lastCrank'], 'Stan cylindra': ['cylinderInterval', 'lastCylinder'], 'Zawieszenie': ['suspensionInterval', 'lastSuspension'] };
export const baselineOf = (b, c) => FIELDS[c] ? b[FIELDS[c][1]] : null;
export const intervalOf = (b, c) => FIELDS[c] ? b[FIELDS[c][0]] : null;
export const withBaseline = (b, c, v) => FIELDS[c] ? { ...b, [FIELDS[c][1]]: v } : b;
export const withInterval = (b, c, v) => FIELDS[c] ? { ...b, [FIELDS[c][0]]: v } : b;
/** Interwały wpisane przez użytkownika, a w pustych polach zalecenia dla modelu. */
export function withIntervals(bike, typed, level) {
  const rec = advised(bike, level);
  return Object.entries(typed).reduce((b, [c, text]) => { const v = parseMth(text), use = v > 0 ? v : rec[c]; return use ? withInterval(b, c, use) : b; }, bike);
}
/** Decyduje najpóźniejszy serwis danej kategorii, więc uzupełnianie starej historii nie cofa terminu. */
export const afterService = (bike, s, history) => countersOf(s).reduce((b, c) => baselineOf(b, c) == null ? b : withBaseline(b, c, Math.max(s.hours, ...history.filter(x => x.bikeId === b.id && covers(x, c)).map(x => x.hours))), bike);
export const afterRemoval = (bike, s, remaining) => countersOf(s).reduce((b, c) => { if (baselineOf(b, c) !== s.hours) return b; const left = remaining.filter(x => x.bikeId === b.id && covers(x, c)).map(x => x.hours); return left.length ? withBaseline(b, c, Math.max(...left)) : b; }, bike);

export const OVERDUE = 'OVERDUE', SOON = 'SOON', OK = 'OK', UNKNOWN = 'UNKNOWN';
export function servicePlan(bike, services, threshold, level, now = new Date()) {
  const day = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000, max = a => a.length ? a.reduce((x, y) => y > x ? y : x) : null;
  const one = task => {
    if (task.subs) {
      // Termin wyznacza to, co wypada wcześniej: tłok albo korba. Cylinder mierzy się przy tłoku.
      const parts = task.subs.map(one), [piston, , crank] = parts, lead = crank.leftMth < piston.leftMth ? crank : piston;
      return { ...lead, task, parts, tooLong: false };
    }
    const entries = services.filter(s => s.bikeId === bike.id && covers(s, task.category)), base = baselineOf(bike, task.category), lastHours = base ?? max(entries.map(e => e.hours));
    const lastDate = max((base == null ? entries : entries.filter(e => e.hours === base)).map(e => parseServiceDate(e.date)).filter(Boolean));
    const interval = task.category === 'Stan cylindra' ? null : intervalOf(bike, task.category) ?? task.everyMth, leftMth = interval != null && lastHours != null ? lastHours + interval - bike.hours : null;
    let leftDays = null; if (task.everyMonths && lastDate) { const due = new Date(lastDate.getFullYear(), lastDate.getMonth() + task.everyMonths, 1); due.setDate(Math.min(lastDate.getDate(), new Date(due.getFullYear(), due.getMonth() + 1, 0).getDate())); leftDays = day(due) - day(now); }
    const state = leftMth == null && leftDays == null ? UNKNOWN : (leftMth ?? 0) < 0 || (leftDays ?? 0) < 0 ? OVERDUE : leftMth != null && leftMth <= threshold || leftDays != null && leftDays <= 30 ? SOON : OK;
    return { task, state, interval, lastHours, lastDate, leftMth, leftDays, tooLong: interval != null && task.everyMth != null && interval > task.everyMth, urgency: Math.min(leftMth ?? Infinity, leftDays == null ? Infinity : leftDays / 10) };
  };
  return serviceProfile(bike, level).tasks.map(one).sort((a, b) => (a.state === UNKNOWN) - (b.state === UNKNOWN) || (a.urgency === b.urgency ? 0 : a.urgency - b.urgency));
}

/** Co zrobić z korbą przy wymianie tłoka na liczniku next (domyślnie w jego terminie): 'NOW' termin już minie, 'EARLY' nie dotrwa do następnej, 'CHECK' wystarczy sprawdzić; at to jej własny termin. */
export function crankAdvice(bike, [piston, , crank], next = Math.max(bike.hours, piston.lastHours + piston.interval)) {
  const at = crank.lastHours + crank.interval;
  return { at, what: at <= next ? 'NOW' : at < next + piston.interval ? 'EARLY' : 'CHECK' };
}

const KTM_CDN = 'https://azwecdnepstoragewebsiteuploads.azureedge.net/', CAPACITIES = [50, 65, 85, 110, 125, 150, 200, 250, 300, 350, 400, 450, 500];
/** Klasa pojemności: także z rzeczywistej pojemności (293 → 300) albo z nazwy modelu. */
export function capacityClass(bike) {
  const number = t => (String(t).match(/\d{2,3}/g) || []).map(Number).find(n => CAPACITIES.some(c => Math.abs(c - n) <= 10)), n = number(bike.cc) ?? number(bike.name);
  return n === undefined ? null : CAPACITIES.reduce((a, b) => Math.abs(b - n) < Math.abs(a - n) ? b : a);
}
const e = (mth, sport = mth, months = null, text = null) => ({ mth, sport, months, text });
/** Instrukcje mają najwyżej dwie kolumny; poziomy pośrednie leżą między nimi, w dół do 0,5 mth. */
const forLevel = (d, level) => d.mth == null || d.mth === d.sport ? d.mth : Math.floor((d.mth + (d.sport - d.mth) * LEVELS.find(l => l.id === level).sport) * 2) / 2;
export const PCT_MAX = 50;
export const pctOf = bike => Math.max(-PCT_MAX, Math.min(PCT_MAX, Math.round(+bike.pct || 0)));
/** Termin przesunięty o procent wybrany przez użytkownika, w dół do 0,5 mth. */
const shifted = (mth, pct) => mth == null || !pct ? mth : Math.max(.5, Math.floor(mth * 2 * (100 + pct) / 100) / 2);
// Wartości przepisane z tabel serwisowych instrukcji obsługi; druga liczba to „when used for motorsports”.
const carb2T = { 'Olej': e(20), 'Filtr powietrza': e(20), 'Świeca': e(20), 'Napęd': e(20), 'Przegląd okresowy': e(20), 'Tłumik': e(20), 'Zawór wydechowy': e(40), 'Sprzęgło': e(40), 'Zawieszenie': e(40), 'Łożysko wahacza': e(40), 'Rozrusznik': e(40), 'Tłok': e(80, 40), 'Stan cylindra': e(80, 40), 'Korba': e(80, 40), 'Łożyska silnika': e(80, 40), 'Gaźnik': e(80, 40, 12) };
const injected2T = { 'Olej': e(40), 'Filtr powietrza': e(20, 10), 'Świeca': e(40), 'Napęd': e(20, 10), 'Przegląd okresowy': e(20, 10), 'Tłumik': e(20), 'Zawór wydechowy': e(40, 10), 'Sprzęgło': e(40, 10), 'Zawieszenie': e(40), 'Łożysko wahacza': e(20), 'Rozrusznik': e(80, 40), 'Filtr paliwa': e(80, 40, null, 'Wymień filtr paliwa'), 'Pompa oleju': e(80), 'Tłok': e(80, 40), 'Stan cylindra': e(80, 40), 'Korba': e(80, 40), 'Łożyska silnika': e(80, 40) };
const enduro4T = { 'Olej': e(15), 'Filtr powietrza': e(15), 'Napęd': e(15), 'Przegląd okresowy': e(15), 'Filtr paliwa': e(15), 'Luzy zaworowe': e(30), 'Sprzęgło': e(30), 'Pompa wody': e(30), 'Tłumik': e(30), 'Łożysko wahacza': e(30), 'Zawieszenie': e(45), 'Tłok': e(135, 70), 'Stan cylindra': e(135, 70), 'Rozrząd': e(135, 70), 'Świeca': e(135, 70), 'Korba': e(135, 70), 'Łożyska silnika': e(135, 70) };
const cross4T = cc => ({ 'Olej': e(10), 'Filtr powietrza': e(10), 'Napęd': e(10), 'Przegląd okresowy': e(10), 'Filtr paliwa': e(10), 'Sprzęgło': e(cc === 450 ? 10 : 20), 'Tłumik': e(20), 'Łożysko wahacza': e(20), 'Luzy zaworowe': e(30), 'Zawieszenie': e(40), 'Tłok': e(50), 'Stan cylindra': e(50), 'Świeca': e(50), 'Rozrząd': e(100), 'Korba': e(100), 'Łożyska silnika': e(100), ...(cc === 450 ? {} : { 'Pompa wody': e(30) }) });
const betaRR2T = { 'Olej': e(30), 'Filtr powietrza': e(30), 'Napęd': e(30), 'Przegląd okresowy': e(30), 'Sprzęgło': e(30, 30, null, 'Sprawdź tarcze i sprężyny, co 90 mth wymień'), 'Świeca': e(60), 'Tłok': e(60), 'Stan cylindra': e(60), 'Zawór wydechowy': e(60), 'Korba': e(90), 'Łożyska silnika': e(90), 'Pompa wody': e(90), 'Zawieszenie': e(null) };
const yamahaYZ250 = { 'Filtr powietrza': e(2.5), 'Napęd': e(2.5), 'Przegląd okresowy': e(2.5), 'Stan cylindra': e(2.5), 'Zawór wydechowy': e(2.5), 'Sprzęgło': e(2.5), 'Gaźnik': e(2.5), 'Świeca': e(7.5, 7.5, null, 'Oczyść i sprawdź, w razie potrzeby wymień'), 'Tłok': e(12.5, 12.5, null, 'Wymień tłok; same pierścienie co 7,5 mth, cylinder obejrzyj co 2,5 mth'), 'Olej': e(12.5), 'Zawieszenie': e(12.5, 12.5, null, 'Wymień olej w widelcu, sprawdź amortyzator'), 'Korba': e(12.5, 12.5, null, 'Oczyść i sprawdź wał, wymień po stwierdzeniu zużycia') };

function findManual(bike) {
  const brand = brandKey(bike.brand), name = String(bike.name).toUpperCase().replace(/[- ]/g, ''), year = +(/(19|20)\d{2}/.exec(bike.year)?.[0] || 0) || null, cc = capacityClass(bike);
  const has = s => name.includes(s), years = (a, b) => year == null || year >= a && year <= b, manual = (name, url, exact, h, parts = {}) => ({ name, url, exact, hours: h, parts });
  const enduroKtm = brand === 'ktm' && (has('EXC') || has('XCW') || has('XCFW'));
  if (bike.engineCycle === '2T') {
    const enduro = enduroKtm || brand === 'husqvarna' && has('TE') || brand === 'gasgas' && has('EC') && (year || 0) >= 2021;
    const injection = has('TPI') || has('TBI') || /(150|250|300)I/.test(name) || (year || 0) >= 2018, plug = 'Świeca NGK BR7ES, przerwa 0,60 mm, moment 25 Nm';
    if (enduro && injection && [150, 250, 300].includes(cc)) {
      const exact = cc !== 150 && (brand === 'ktm' && year === 2023 || brand === 'husqvarna' && year === 2021), parts = exact ? { 'Olej': 'Olej silnikowy 15W/50, 0,80 l', 'Świeca': 'Świeca NGK BR7ES, przerwa 0,60 mm' } : {};
      return brand === 'husqvarna' ? manual('Husqvarna TE 250i/300i 2021', 'https://enduro.team/images/5/53/Husqvarna_21_te_en_OM.pdf', exact, injected2T, parts) : manual('KTM 250/300 EXC 2023', KTM_CDN + '23_3214644_en_OM.pdf', exact, injected2T, parts);
    }
    if (brand === 'husqvarna' && enduro && [125, 250, 300].includes(cc) && years(2014, 2017)) return manual('Husqvarna TE 2T 2016', 'https://en.enduro.team/images/4/47/Husqvarna_16_te_en_OM.pdf', year === 2016, carb2T,
      year !== 2016 ? {} : cc === 125 ? { 'Olej': 'Olej silnikowy 10W/40, 0,70 l', 'Świeca': 'Świeca NGK BR9ECMVX, przerwa 0,60 mm' } : { 'Olej': 'Olej silnikowy 10W/40, 0,80 l', 'Świeca': 'Świeca NGK BR7ES, przerwa 0,60 mm' });
    if (enduroKtm && [125, 200, 250, 300].includes(cc) && years(2012, 2017)) return manual('KTM EXC 2T 2014', KTM_CDN + '14_3213034_en_OM.pdf', year === 2014, carb2T,
      year !== 2014 ? {} : { 'Olej': `Olej silnikowy 15W/50, ${cc <= 200 ? '0,70' : '0,80'} l; korek z magnesem 20 Nm`, 'Świeca': cc === 125 ? plug.replace('BR7ES', 'BR9ECMVX') : cc === 200 ? plug.replace('BR7ES', 'BR8EG') : plug });
    if (brand === 'beta' && has('RR') && [250, 300].includes(cc) && years(2013, 2026)) return manual('Beta RR 250/300 2T 2018', "https://betausa.com/content/SUPPORT_PDF's/2018%20250-300%20RR%202-Stroke-standard%20&%20race.pdf", year === 2018, betaRR2T);
    if (brand === 'yamaha' && has('YZ') && cc === 250 && years(2006, 2026)) return manual('Yamaha YZ250 2019', 'https://maintenanceschedule.com/yamaha-yz250-maintenance-schedule/', year === 2019, yamahaYZ250, year === 2019 ? { 'Świeca': 'Świeca NGK BR8EIX', 'Olej': 'Yamalube 10W-40, JASO MA' } : {});
    return null;
  }
  const cross = brand === 'ktm' && (has('SXF') || has('XCF') && !has('XCFW')) || brand === 'husqvarna' && (has('FC') || has('FX')) || brand === 'gasgas' && has('MC') && (year || 0) >= 2021;
  const enduro = enduroKtm || brand === 'husqvarna' && has('FE') && years(2014, 2026) || brand === 'gasgas' && has('EC') && (year || 0) >= 2021;
  if (cross && [250, 350, 450].includes(cc) && years(2016, 2026)) {
    const [file, model] = cc === 350 ? ['20_3214004', 'KTM 350 SX-F 2020'] : cc === 450 ? ['19_3214029', 'KTM 450 SX-F 2019'] : year != null && year <= 2017 ? ['16_3213331', 'KTM 250 SX-F 2016'] : ['19_3213849', 'KTM 250 SX-F 2019'], exact = brand === 'ktm' && year != null && model.endsWith(String(year));
    return manual(model, `${KTM_CDN}${file}_en_OM.pdf`, exact, cross4T(cc), !exact || year === 2016 ? {} : { 'Olej': `Olej SAE 10W/50, ${cc === 450 ? '1,20' : '1,00'} l`, 'Świeca': 'Świeca NGK LMAR9AI-8, przerwa 0,8 mm', 'Luzy zaworowe': cc === 350 ? 'Na zimno (20 °C): ssące 0,08–0,15 mm, wydechowe 0,12–0,19 mm' : cc === 450 ? 'Na zimno (20 °C): ssące 0,10–0,15 mm, wydechowe 0,12–0,17 mm' : 'Na zimno (20 °C): ssące 0,10–0,15 mm, wydechowe 0,13–0,18 mm' });
  }
  if (enduro && [250, 350, 450, 500].includes(cc) && years(2012, 2026)) {
    const small = cc === 250 || cc === 350, exact = brand === 'ktm' && year === 2014 && cc !== 350;
    return manual(small ? 'KTM 250 EXC-F 2014' : 'KTM 450/500 EXC 2014', `${KTM_CDN}${small ? '14_3213035' : '14_3213037'}_en_OM.pdf`, exact, enduro4T, !exact ? {} : { 'Olej': 'Olej SAE 10W/50, 1,20 l', 'Świeca': small ? 'Świeca NGK LMAR9AI-10, przerwa 1,0 mm' : 'Świeca NGK LKAR8AI-9, przerwa 0,9 mm', 'Luzy zaworowe': small ? 'Na zimno (20 °C): ssące 0,10–0,15 mm, wydechowe 0,13–0,18 mm' : 'Na zimno (20 °C): ssące 0,10–0,15 mm, wydechowe 0,12–0,17 mm' });
  }
  return null;
}
/** Dobiera harmonogram do marki, modelu, pojemności i rocznika; bez instrukcji zostaje jawnie orientacyjny plan. */
export function serviceProfile(bike, level) {
  const two = bike.engineCycle === '2T', sport = bike.category === 'Cross', cc = capacityClass(bike), manual = findManual(bike), h = { ...(manual?.hours || (two ? carb2T : sport ? cross4T(cc) : enduro4T)) };
  if (!manual) for (const k of ['Pompa wody', 'Filtr paliwa', 'Rozrusznik']) delete h[k];
  if (two) {
    // Tłok 125 ma w instrukcjach KTM i Husqvarny stały, krótszy termin.
    if (cc != null && cc <= 125 && (!manual || manual.hours === carb2T)) h['Tłok'] = h['Stan cylindra'] = e(40);
    if (manual?.hours === carb2T && cc != null && cc < 200) delete h['Rozrusznik'];
  }
  const tasks = [...(two ? twoStroke : fourStroke), ...common].filter(t => h[t.category]).map(t => {
    const due = h[t.category], note = due.sport !== due.mth && t.category !== 'Stan cylindra' ? ['Serwisówka według stylu jazdy: ' + LEVELS.map(l => `${l.label} ${mthText(forLevel(due, l.id))}`).join(', ') + ' mth.'] : [];
    return { ...t, action: due.text || t.action, everyMth: t.category === 'Stan cylindra' ? null : shifted(forLevel(due, level), pctOf(bike)), bookMth: forLevel(due, level), everyMonths: due.months, steps: [...t.steps, ...note], parts: manual?.parts[t.category] || '' };
  }).concat(yearly);
  // Przy wymianie tłoka i tak zagląda się do cylindra i korby, więc plan pokazuje je razem.
  const subs = ENGINE_PARTS.map(c => tasks.find(t => t.category === c)), at = tasks.indexOf(subs[0]);
  tasks.splice(at, 0, { ...task(ENGINE, 'remont', ENGINE, 'Wymień tłok, zmierz cylinder, sprawdź korbę', [], two ? 'Zawór wydechowy, uszczelki, łożyska silnika' : 'Głowica, rozrząd, łożyska silnika'), everyMth: subs[0].everyMth, bookMth: subs[0].bookMth, subs });
  for (const t of subs) tasks.splice(tasks.indexOf(t), 1);
  const levelNote = Object.values(h).every(d => d.mth === d.sport) ? 'To źródło podaje jeden termin dla każdego stylu jazdy.' : level === 1 ? 'Terminy dla zwykłej jazdy.' : level === 3 ? 'Terminy sportowe tam, gdzie źródło je podaje.' : 'Terminy pośrednie wyliczyła aplikacja ze zwykłych i sportowych.';
  if (!manual) return { source: `Plan orientacyjny ${bike.engineCycle} • ${bike.category}`, note: `Nie mam harmonogramu tego modelu. Terminy są wzorowane na KTM ${two ? 'EXC 2T' : sport ? 'SX-F' : 'EXC-F'} — porównaj je ze swoją instrukcją i w razie potrzeby zmień interwały.`, url: null, exact: false, tasks, levelNote };
  return manual.exact ? { source: `Instrukcja: ${manual.name}`, note: 'Harmonogram Twojego modelu i rocznika.', url: manual.url, exact: true, tasks, levelNote }
    : { source: `Najbliższa instrukcja: ${manual.name}`, note: 'Inny rocznik lub pokrewny model. Sprawdź, czy Twoja instrukcja podaje to samo.', url: manual.url, exact: false, tasks, levelNote };
}
const task = (category, key, title, action, steps = [], together = '') => ({ category, key, title, action, everyMth: null, everyMonths: null, steps, parts: '', together });
const common = [
  task('Filtr powietrza', 'filtr', 'Filtr powietrza', 'Wyczyść filtr i airbox', ['Umyj, wysusz i nasącz filtr olejem do filtrów.', 'Wyczyść airbox i sprawdź, czy filtr przylega na całym obwodzie.', 'Po kurzu, piachu lub błocie zrób to od razu, bez czekania na termin.']),
  task('Napęd', 'naped', 'Łańcuch i zębatki', 'Sprawdź zużycie i naciąg, nasmaruj', ['Oceń łańcuch, obie zębatki i prowadnicę.', 'Ustaw naciąg i nasmaruj łańcuch.', 'Zużyty łańcuch wymieniaj razem z zębatkami.']),
  task('Przegląd okresowy', 'przeglad', 'Przegląd okresowy', 'Hamulce, koła, luzy, przewody, śruby', ['Hamulce: klocki, tarcze, przewody, poziom płynu, skok dźwigni.', 'Koła: szprychy, bicie obręczy, łożyska, opony i ciśnienie.', 'Luzy: główka ramy, mocowania amortyzatora i kiwak, jeśli jest.', 'Silnik: wolne obroty, szczelność, dolot; w 2T także membrana.', 'Chłodzenie: poziom płynu i węże.', 'Linki, instalacja, akumulator i dokręcenie śrub.']),
  task('Zawieszenie', 'zawieszenie', 'Serwis zawieszenia', 'Serwis widelca i amortyzatora', ['Wymień olej, sprawdź uszczelniacze i tuleje widelca.', 'Oddaj amortyzator do serwisu.', 'W nowym motocyklu pierwszy serwis wypada wcześniej, po 10–20 mth.'], 'Łożysko wahacza i główka ramy'),
  task('Łożysko wahacza', 'wahacz', 'Łożysko wahacza', 'Sprawdź luz i nasmaruj', ['Sprawdź luz wahacza na boki i w pionie, a także łożyska kiwaka, jeśli jest.', 'Po jeździe w wodzie i błocie rozbierz i nasmaruj wcześniej.']),
  task('Tłumik', 'tlumik', 'Wypełnienie tłumika', 'Wymień watę szklaną', ['Wymień wypełnienie tłumika końcowego.', 'Wyraźnie głośniejszy wydech to znak, że pora na wymianę.']),
  task('Sprzęgło', 'sprzeglo', 'Sprzęgło', 'Sprawdź tarcze i sprężyny', ['Zmierz tarcze i sprężyny.', 'Obejrzyj kosz pod kątem wyżłobień.'], 'Wymiana oleju'),
  task('Pompa wody', 'pompa', 'Uszczelniacze pompy wody', 'Wymień uszczelniacze wałka', ['Wymień uszczelniacze wałka pompy.', 'Mleczny olej oznacza przeciek — nie jedź dalej.'], 'Płyn chłodzący'),
  task('Filtr paliwa', 'paliwo', 'Filtr paliwa', 'Wymień sitko paliwa', ['Dotyczy wtrysku: wymień element filtrujący i sprawdź szczelność złącza.'])
];
const twoStroke = [
  task('Olej', 'olej', 'Olej skrzyni biegów', 'Wymień olej', ['Spuść olej z ciepłego silnika.', 'Wyczyść korek spustowy i obejrzyj opiłki.', 'Zalej świeży olej i sprawdź szczelność.'], 'Sprzęgło'),
  task('Świeca', 'swieca', 'Świeca i fajka', 'Wymień świecę i fajkę', ['Obejrzyj starą świecę: kolor elektrody podpowie, czy mieszanka jest dobra.']),
  task('Zawór wydechowy', 'zawor', 'Zawór wydechowy', 'Sprawdź działanie i płynność ruchu', ['Usuń nagar z klapy i kanałów.', 'Sprawdź, czy mechanizm chodzi lekko w całym zakresie.'], 'Remont silnika'),
  task('Rozrusznik', 'rozrusznik', 'Napęd rozrusznika', 'Sprawdź napęd rozrusznika', ['Sprawdź zazębienie, sprzęgiełko i zębatki rozrusznika elektrycznego.']),
  task('Gaźnik', 'gaznik', 'Gaźnik', 'Sprawdź i ustaw elementy gaźnika', ['Wyczyść dysze i komorę pływakową.', 'Sprawdź iglicę, dyszę iglicy i zaworek pływaka.']),
  task('Pompa oleju', 'pompaoleju', 'Pompa oleju 2T', 'Wymień pompę oleju, wyczyść sitko', ['Dotyczy modeli z osobnym zbiornikiem oleju do mieszanki.', 'Sitko w zbiorniku oleju czyść co 40 mth.']),
  task('Tłok', 'tlok', 'Tłok i pierścienie', 'Wymień tłok', ['Wymień tłok z pierścieniami, sworzniem i łożyskiem.', 'Dobierz selekcję tłoka do zmierzonego cylindra.', 'Spadek kompresji lub metaliczny stuk — nie czekaj na termin.']),
  task('Stan cylindra', 'cylinder', 'Cylinder', 'Zmierz cylinder i obejrzyj powłokę', ['Zmierz średnicę, owalność i stożkowość.', 'Szukaj rys i ubytków powłoki; zapisz selekcję.']),
  task('Korba', 'korba', 'Korbowód', 'Wymień korbowód, łożysko i czop', ['Przy każdej wymianie tłoka sprawdź luz promieniowy i boczny korbowodu.', 'Wyczuwalny luz góra–dół oznacza wymianę bez czekania na termin.', 'Przy wymianie obejrzyj łożyska silnika, skrzynię i uszczelniacze wału.']),
  task('Łożyska silnika', 'lozyska', 'Łożyska silnika i skrzynia', 'Wymień łożyska, sprawdź skrzynię', ['Wymień łożyska silnika.', 'Sprawdź skrzynię i mechanizm zmiany biegów.'], 'Remont silnika')
];
const fourStroke = [
  task('Olej', 'olej', 'Olej silnikowy i filtr', 'Wymień olej i filtr, wyczyść sitka', ['Spuść olej z ciepłego silnika.', 'Wymień filtr oleju i wyczyść sitka.', 'Obejrzyj opiłki; duże lub błyszczące oznaczają kontrolę silnika.']),
  task('Luzy zaworowe', 'luzy', 'Luzy zaworowe', 'Zmierz i wyreguluj luzy', ['Mierz na zimnym silniku i zapisz wyniki.', 'Luz malejący z pomiaru na pomiar oznacza zużycie zaworu lub gniazda.', 'W nowym motocyklu sprawdź luzy także przy pierwszym przeglądzie.']),
  task('Tłok', 'tlok', 'Tłok i pierścienie', 'Wymień tłok', ['Wymień tłok z pierścieniami i sworzniem.', 'Większe zużycie oleju lub słaba kompresja — nie czekaj na termin.']),
  task('Stan cylindra', 'cylinder', 'Cylinder', 'Zmierz cylinder i sprawdź głowicę', ['Zmierz cylinder i obejrzyj powłokę.', 'Sprawdź głowicę i jej płaskość.']),
  task('Świeca', 'swieca', 'Świeca i fajka', 'Wymień świecę i fajkę'),
  task('Rozrząd', 'rozrzad', 'Zawory i rozrząd', 'Wymień zawory, sprężyny i łańcuch rozrządu', ['Wymień zawory, sprężyny i ich gniazda.', 'Wymień łańcuch rozrządu, sprawdź wałek, dźwigienki i napinacz.'], 'Remont silnika'),
  task('Korba', 'korba', 'Korbowód', 'Wymień korbowód, łożysko i czop', ['Przy każdej wymianie tłoka sprawdź luz promieniowy i boczny korbowodu.', 'Wyczuwalny luz góra–dół oznacza wymianę bez czekania na termin.', 'Przy wymianie obejrzyj łożyska silnika i pompę oleju.']),
  task('Łożyska silnika', 'lozyska', 'Łożyska silnika i smarowanie', 'Wymień łożyska i pompę ssącą oleju', ['Wymień łożyska silnika i pompę ssącą oleju.', 'Sprawdź pompę ciśnieniową, zawór regulacyjny i skrzynię.'], 'Remont silnika')
];
const yearly = [
  task('Płyny hydrauliczne', 'plyny', 'Płyn hamulcowy i sprzęgła', 'Wymień płyn w obu hamulcach i sprzęgle', ['Wymień płyn hamulca przedniego i tylnego.', 'Jeśli sprzęgło jest hydrauliczne, wymień także jego płyn.', 'Użyj płynu podanego na pokrywie zbiorniczka i odpowietrz układ.'], 'Klocki i przewody hamulcowe'),
  task('Główka ramy', 'glowka', 'Łożysko główki ramy', 'Nasmaruj łożysko i skasuj luz', ['Rozbierz, umyj i nasmaruj łożysko główki.', 'Po złożeniu ustaw luz; kierownica ma chodzić lekko i bez zacięć.'])
].map(t => ({ ...t, everyMonths: 12 }));

// --- przypomnienia; na iPhonie sprawdzane przy otwarciu aplikacji, bo strona nie działa w tle ---
export const reminders = prefs('reminder_settings');
const flag = s => s === OVERDUE ? 'overdue' : s === SOON ? 'warning' : null;
export function rememberPlan(bikeId, plan) {
  const set = {}; for (const i of plan) { const k = `${bikeId}_${i.task.key}`, f = flag(i.state); if (!f) { set[`${k}_warning`] = null; set[`${k}_overdue`] = null; } else if (f === 'warning') { set[`${k}_warning`] = true; set[`${k}_overdue`] = null; } else set[`${k}_overdue`] = true; }
  reminders.set(set);
}
/** Prace, które od ostatniego sprawdzenia weszły w próg albo przekroczyły termin: [{bike, items}]. */
export function dueReminders(d, soon, overdue) {
  if (!reminders.get('enabled', true) || !d.onboarded) return [];
  const threshold = reminders.get('threshold', 3), known = reminders.get('levels_known', false), out = [];
  for (const bike of d.bikes) {
    const plan = servicePlan(bike, d.services, threshold, ridingLevel(d)), fresh = plan.filter(i => { const f = flag(i.state); return f && !reminders.get(`${bike.id}_${i.task.key}_${f}`, false); });
    rememberPlan(bike.id, plan);
    const items = known ? fresh.filter(i => i.state === OVERDUE ? overdue : soon) : []; if (items.length) out.push({ bike, items });
  }
  if (!known) reminders.set({ levels_known: true });
  return out;
}
