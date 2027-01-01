// Ustawienia aplikacji, jednostki i odświeżanie widoku. Odpowiednik: AppSettings.kt
import { prefs } from './db.js';

/** Widok odświeża się najwyżej raz na klatkę, niezależnie od liczby zmian. */
const views = new Set(); let queued = false;
export const onChange = f => { views.add(f); return () => views.delete(f); };
export function changed() { if (queued) return; queued = true; const run = () => { queued = false; views.forEach(f => f()); }; document.hidden ? setTimeout(run, 50) : requestAnimationFrame(run); }

/** Krótki komunikat na dole ekranu. */
export const toasts = [];
export function toast(text, long = false) { if (!text) return; const t = { text, id: Math.random() }; toasts.splice(0, toasts.length, t); changed(); setTimeout(() => { const i = toasts.indexOf(t); if (i >= 0) { toasts.splice(i, 1); changed(); } }, long ? 4500 : 2600); }

const store = prefs('app_settings');
// Nazwy kluczy jak na Androidzie; ostatni istnieje tylko w wersji web.
const FIELDS = {
  miles: ['miles', false], keepScreenOn: ['keep_screen_on', true], sunMode: ['sun_mode', false], nav3d: ['nav_3d', true], fullHints: ['full_hints', false],
  mapNames: ['map_names', true], mapRoads: ['map_roads', true], legalRoads: ['map_legal', true], crewLanes: ['map_lanes', true], guessRoads: ['map_guess', true], ownRides: ['own_rides', true], autoRoads: ['auto_roads', true], autoVisits: ['auto_visits', true], northUp: ['north_up', false], snapRoads: ['snap_roads', true], straightLine: ['draw_straight', false], alignLine: ['draw_align', true], speedZoom: ['speed_zoom', true],
  mthMode: ['mth_mode', 0], mthIdle: ['mth_idle', 3], mthGap: ['mth_gap', 3], mthCorrection: ['mth_correction', 100], vibration: ['mth_vibration', false], vibrationLevel: ['mth_vibration_level', 1],
  notifySoon: ['notify_soon', true], notifyOverdue: ['notify_overdue', true], cacheMb: ['map_cache_mb', 600], sound: ['web_sound', true]
};
export const settings = {};
for (const [name, [key, initial]] of Object.entries(FIELDS)) Object.defineProperty(settings, name, { enumerable: true, get: () => store.get(key, initial), set: v => { store.set({ [key]: v }); changed(); } });

export const MTH_MODES = [
  { label: 'Pytaj po sesji', detail: 'Jedno pytanie na stronie głównej, gdy skończysz jeździć' },
  { label: 'Doliczaj samo', detail: 'Po sesji mth rosną bez pytania; zmianę cofniesz w historii' },
  { label: 'Nie licz', detail: 'mth zmieniasz tylko ręcznie' }
];
export const ASK = 0, AUTO = 1, OFF = 2;
export const MTH_IDLES = [1, 3, 5, 10], MTH_GAPS = [1, 2, 3, 6, 12], MTH_CORRECTIONS = [80, 85, 90, 95, 100, 105, 110, 115, 120], CACHE_LIMITS = [200, 600, 1000];
/** Próg drgań w m/s². Im wyższa czułość, tym słabsze drgania uznajemy za silnik. */
export const VIBRATION_LEVELS = [{ label: 'Niska', threshold: .8 }, { label: 'Średnia', threshold: .4 }, { label: 'Wysoka', threshold: .25 }];

const MILE = 1609.344;
export const speedUnit = () => settings.miles ? 'mph' : 'km/h';
export const speedValue = ms => String(Math.round(ms * 3600 / (settings.miles ? MILE : 1000)));
export const distanceUnit = () => settings.miles ? 'mi' : 'km';
export const distanceValue = km => (settings.miles ? km * 1000 / MILE : km).toFixed(1);
export const kmLabel = km => `${distanceValue(km)} ${distanceUnit()}`;
export const sizeLabel = bytes => bytes < 1048576 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
/** Krótka odległość w nawigacji. */
export function distanceLabel(m) {
  if (settings.miles) { const feet = m * 3.28084; return feet < 1000 ? `${Math.round(feet / 20) * 20} ft` : `${(m / MILE).toFixed(1)} mi`; }
  return m < 100 ? `${Math.round(m / 5) * 5} m` : m < 995 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
}
export const lapLabel = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')},${Math.floor(ms % 1000 / 100)}`;
export function durationLabel(ms) { const s = Math.floor(ms / 1000), two = v => String(v).padStart(2, '0'); return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`; }
