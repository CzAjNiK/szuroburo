// Ekran, GPS, kompas, drgania silnika i dźwięki. Odpowiedniki: Compass.kt, EngineVibration.kt i LocationUpdates z RideState.kt
import { settings, changed, toast } from './settings.js';
import { angleDifference, deg, rad, distanceMeters, bearingTo } from './geo.js';

const agent = navigator.userAgent, apple = /iPhone|iPad|iPod/.test(agent) || /Macintosh/.test(agent) && navigator.maxTouchPoints > 1;
export const isIos = apple, isAndroid = /Android/i.test(agent);
export const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches;
const iosVersion = (() => { const v = /Version\/(\d+)\.(\d+)/.exec(agent) || /OS (\d+)_(\d+)/.exec(agent); return apple && v ? +v[1] + v[2] / 100 : 99; })();

/**
 * Blokada wygaszania ekranu. iOS zwalnia ją przy każdym schowaniu aplikacji, więc po powrocie prosimy o nią od nowa.
 * W aplikacjach z ekranu początkowego działa od iOS 18.4; na starszych ekran podtrzymuje niewidoczny film.
 */
export const wake = { wanted: false, held: false, failed: false };
let lock = null, asking = false, film = null;
const needsFilm = () => apple && (!('wakeLock' in navigator) || iosVersion < 18.04 && standalone());
export function keepAwake(on) { if (wake.wanted === on) return; wake.wanted = on; on ? holdScreen() : releaseScreen(); }
function note(held, failed = false) { if (wake.held === held && wake.failed === failed) return; wake.held = held; wake.failed = failed; changed(); }
async function holdScreen() {
  if (!wake.wanted || document.visibilityState !== 'visible') return;
  if (needsFilm()) return playFilm();
  if (!('wakeLock' in navigator)) return note(false, true);
  if (asking || lock && !lock.released) return;
  asking = true;
  try {
    const mine = lock = await navigator.wakeLock.request('screen'); note(true);
    mine.addEventListener('release', () => { if (lock === mine) lock = null; note(false); if (wake.wanted) setTimeout(holdScreen, 1000); });
    if (!wake.wanted) releaseScreen();
  } catch { note(false, true); } finally { asking = false; }
}
function releaseScreen() { const l = lock; lock = null; l?.release().catch(() => { }); film?.pause(); note(false); }
function playFilm() {
  if (!film) { film = document.createElement('video'); film.setAttribute('playsinline', ''); film.title = 'SzuroBuro'; film.loop = true; film.src = 'img/awake.mp4'; film.style.cssText = 'position:fixed;width:1px;height:1px;left:-9px;opacity:.01;pointer-events:none'; document.body.appendChild(film); }
  if (!film.paused) return note(true);
  // Film wolno uruchomić tylko po dotknięciu; następne dotknięcie spróbuje ponownie.
  film.play().then(() => { wake.wanted ? note(true) : film.pause(); }, () => note(false, true));
}
addEventListener('visibilitychange', () => { if (!document.hidden) holdScreen(); });
addEventListener('pageshow', holdScreen); addEventListener('focus', holdScreen);
addEventListener('pointerup', () => { if (wake.wanted && !wake.held) holdScreen(); });

/** Pozycja co sekundę, tylko gdy aplikacja jest widoczna. */
export const gps = { on: false, denied: false, fix: null };
let watch = null, listener = () => { }, last = null;
export const onPosition = f => { listener = f; };
export function useGps(on) { if (gps.on === on) return; gps.on = on; on ? startGps() : stopGps(); }
function startGps() {
  if (watch !== null || document.hidden || !navigator.geolocation) return;
  watch = navigator.geolocation.watchPosition(p => {
    const c = p.coords, pos = { lat: c.latitude, lon: c.longitude }, time = Math.round(p.timestamp) || Date.now(); let speed = c.speed, bearing = c.heading;
    if (last && time <= last.time) return;
    // Nie każda przeglądarka podaje prędkość i kierunek, wtedy liczymy je z kolejnych pozycji.
    if ((speed == null || speed < 0) && last) { const s = (time - last.time) / 1000, d = distanceMeters(last.pos, pos); speed = s < 10 && d > Math.min(c.accuracy, 15) * .3 ? d / s : 0; if (speed > .8 && (bearing == null || Number.isNaN(bearing))) bearing = bearingTo(last.pos, pos); }
    if (gps.denied) { gps.denied = false; }
    last = { pos, time }; gps.fix = { pos, alt: c.altitude ?? 0, speed: Math.max(0, speed ?? 0), bearing: bearing == null || Number.isNaN(bearing) || bearing < 0 ? null : bearing, accuracy: c.accuracy ?? 0, time }; listener(gps.fix);
  }, e => { if (e.code === 1) { gps.denied = true; stopWatch(); changed(); } }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
}
function stopWatch() { if (watch !== null) navigator.geolocation.clearWatch(watch); watch = null; }
const stopGps = stopWatch;
// iOS usypia nasłuch pozycji razem z aplikacją i nie zawsze go wznawia, dlatego po powrocie zaczynamy od nowa.
addEventListener('visibilitychange', () => { stopWatch(); if (!document.hidden && gps.on) startGps(); });
/** Ponowna prośba o zgodę po dotknięciu przez użytkownika. */
export function askGps() { gps.denied = false; stopWatch(); gps.on = true; startGps(); }
/** Gdy przez kilkanaście sekund nie ma nowej pozycji, uruchamia nasłuch od nowa. */
setInterval(() => { if (gps.on && !document.hidden && !gps.denied && Date.now() - (last?.time ?? 0) > 15000) { stopWatch(); startGps(); } }, 15000);

/** Zgoda iOS na czujniki ruchu; działa tylko jako odpowiedź na dotknięcie. */
export const motion = { needsAsk: typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function', granted: false };
export async function askMotion() {
  if (!motion.needsAsk || motion.granted) return true;
  try { const a = [DeviceMotionEvent.requestPermission(), typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission ? DeviceOrientationEvent.requestPermission() : 'granted']; motion.granted = (await Promise.all(a)).every(x => x === 'granted'); } catch { motion.granted = false; }
  changed(); return motion.granted;
}

/** Deklinacja magnetyczna dla środkowej Europy; dokładność do ok. 1°, czyli lepsza niż samego kompasu. */
const declination = p => p && p.lat > 42 && p.lat < 62 && p.lon > 2 && p.lon < 36 ? 1.7 + .24 * p.lon : 0;
let compassOn = false, cx = 0, cy = 0, sent = null, sentAt = 0, onHeading = () => { };
function orientation(e) {
  let h = e.webkitCompassHeading;
  if (h == null) { if (!e.absolute || e.alpha == null) return; h = 360 - e.alpha; } else if (e.webkitCompassAccuracy < 0) return;
  h += screen.orientation?.angle ?? window.orientation ?? 0;
  cx = cx * .85 + Math.sin(rad(h)) * .15; cy = cy * .85 + Math.cos(rad(h)) * .15;
  const heading = (deg(Math.atan2(cx, cy)) + declination(gps.fix?.pos) + 360) % 360, now = Date.now();
  if (now - sentAt < 250 || sent !== null && Math.abs(angleDifference(sent, heading)) < 4) return;
  sent = heading; sentAt = now; onHeading(heading);
}
export function useCompass(on, f) {
  onHeading = f; if (compassOn === on) return; compassOn = on; cx = cy = 0; sent = null;
  for (const type of ['deviceorientation', 'deviceorientationabsolute']) (on ? addEventListener : removeEventListener)(type, orientation);
}

/**
 * Siła szybkich drgań. Druga różnica tłumi kołysanie i kroki, a przepuszcza drgania silnika. Silnik drga bez przerwy,
 * więc liczy się poziom przekroczony przez 80% czasu, a nie pojedyncze szarpnięcia.
 */
export function vibrationLevel(samples, size = 15) {
  const fast = []; for (let i = 2; i < samples.length; i++) { let n = 0; for (let k = 0; k < 3; k++) n += ((samples[i][k] - 2 * samples[i - 1][k] + samples[i - 2][k]) / 2) ** 2; fast.push(n); }
  const parts = []; for (let i = 0; i + size <= fast.length; i += size) parts.push(Math.sqrt(fast.slice(i, i + size).reduce((a, b) => a + b) / size));
  parts.sort((a, b) => a - b); return parts.length < 4 ? 0 : parts[Math.trunc(parts.length / 5)];
}
/** Mierzy drgania przez 3 s co [every] ms. iOS podaje ok. 60 pomiarów na sekundę. */
export class VibrationMeter {
  constructor(every, onLevel) { this.every = every; this.onLevel = onLevel; this.samples = []; this.read = e => { const a = e.accelerationIncludingGravity; if (a?.x != null) this.samples.push([a.x, a.y, a.z]); }; }
  start() { this.stop(); this.run(); }
  run() { this.samples = []; addEventListener('devicemotion', this.read); this.timer = setTimeout(() => { removeEventListener('devicemotion', this.read); if (this.samples.length >= 60) this.onLevel(vibrationLevel(this.samples)); this.timer = setTimeout(() => this.run(), Math.max(0, this.every - 3000)); }, 3000); }
  stop() { clearTimeout(this.timer); removeEventListener('devicemotion', this.read); }
}

let audio = null;
const unlock = () => { try { audio ??= new (window.AudioContext || window.webkitAudioContext)(); if (audio.state !== 'running') audio.resume(); } catch { } };
for (const e of ['pointerup', 'touchend', 'click']) addEventListener(e, unlock, { passive: true });
/** iPhone nie pozwala stronie wibrować, więc wzór [przerwa, sygnał, …] w ms odtwarzamy dźwiękiem. */
export function signal(pattern, high = true) {
  navigator.vibrate?.(pattern); if (!settings.sound || !audio) return;
  try {
    if (audio.state !== 'running') audio.resume(); let t = audio.currentTime + .02;
    pattern.forEach((ms, i) => { if (i % 2) { const o = audio.createOscillator(), g = audio.createGain(); o.type = 'square'; o.frequency.value = high ? 1050 : 520; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.35, t + .01); g.gain.setValueAtTime(.35, t + ms / 1000 - .02); g.gain.linearRampToValueAtTime(0, t + ms / 1000); o.connect(g).connect(audio.destination); o.start(t); o.stop(t + ms / 1000); } t += ms / 1000; });
  } catch { }
}
export { toast };
