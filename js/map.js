// Mapa: linie tras, znaczniki, kamera nawigacji i drogi. Odpowiedniki: RouteMap.kt, RoadOverlay.kt, PlacesOverlay.kt, MotoArt.kt
import { html, useEffect, useRef, useState, useMemo, MapButton, Icon } from './ui.js';
import { ICONS } from './icons.js';
import { registerTiles, ask } from './tiles.js';
import { settings, toast, distanceLabel } from './settings.js';
import { PLACE, laneState, OPEN, BLOCKED, poiType, poiLabel, faces, tintOf } from './community.js';
import { spotKind } from './spots.js';
import { RouteGeometry, distanceMeters, angleDifference, clamp, handles, bend, Glides, split } from './geo.js';

/** Android liczy przybliżenie w pikselach ekranu i kaflach 256, MapLibre w punktach i kaflach 512. */
const Z = 2.46, TILT = 48, TILT_ZOOM = .38, MAIN_ZOOM = 9 - Z, DIRT_ZOOM = 12.5 - Z;
const EMPTY = { type: 'FeatureCollection', features: [] };
const lonLat = p => [p.lon, p.lat];
export const laneColor = (l, allowed) => { const s = laneState(l); return s === BLOCKED ? '#E03C3C' : s === OPEN && allowed.has(l.id) ? '#39E65A' : '#22C7E8'; };

const STYLE = {
  version: 8,
  sources: {
    osm: { type: 'raster', tiles: ['sbmt://osm/{z}/{x}/{y}'], tileSize: 128, maxzoom: 19 }, sat: { type: 'raster', tiles: ['sbmt://sat/{z}/{x}/{y}'], tileSize: 128, maxzoom: 19 },
    roads: { type: 'geojson', data: EMPTY }, low: { type: 'geojson', data: EMPTY }, high: { type: 'geojson', data: EMPTY }, names: { type: 'geojson', data: EMPTY }
  },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': '#17191C' } },
    { id: 'osm', type: 'raster', source: 'osm', paint: { 'raster-fade-duration': 100 } }, { id: 'sat', type: 'raster', source: 'sat', layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 100 } },
    ...[['main', ['!', ['in', ['get', 'k'], ['literal', ['ALLOWED', 'OPEN', 'GUESS', 'FOREST', 'LOCAL']]]], MAIN_ZOOM], ['local', ['==', ['get', 'k'], 'LOCAL'], DIRT_ZOOM], ['guess', ['in', ['get', 'k'], ['literal', ['GUESS', 'FOREST']]], DIRT_ZOOM], ['dirt', ['in', ['get', 'k'], ['literal', ['ALLOWED', 'OPEN']]], DIRT_ZOOM]].map(([id, filter, minzoom]) => ({
      id, type: 'line', source: 'roads', filter, minzoom, layout: { 'line-cap': id === 'guess' ? 'butt' : 'round', 'line-join': 'round' }, paint: {
        'line-opacity': .65, 'line-color': ['match', ['get', 'k'], 'ALLOWED', '#39E65A', 'OPEN', '#96F0A0', 'GUESS', '#96F0A0', 'FOREST', '#FFA94D', '#FFE8A0'], ...id === 'guess' ? { 'line-dasharray': [2, 1.4] } : {},
        'line-width': ['interpolate', ['linear'], ['zoom'], 13 - Z, ['match', ['get', 'k'], 'HIGHWAY', 2.6, 'PRIMARY', 2.1, 'SECONDARY', 1.5, 'LOCAL', 1.3, 'ALLOWED', 4, 2], 18 - Z, ['match', ['get', 'k'], 'HIGHWAY', 5.2, 'PRIMARY', 4.2, 'SECONDARY', 3, 'LOCAL', 2.6, 'ALLOWED', 8, 4]]
      }
    })),
    ...['low', 'high'].flatMap(source => [false, true].map(dashed => ({
      id: source + (dashed ? 'Dash' : ''), type: 'line', source, filter: ['==', ['get', 'd'], dashed], layout: { 'line-cap': dashed ? 'butt' : 'round', 'line-join': 'round', 'line-sort-key': ['get', 'o'] },
      paint: { 'line-color': ['get', 'c'], 'line-width': ['get', 'w'], ...dashed ? { 'line-dasharray': [2.4, 2.2] } : {} }
    }))),
    { id: 'names', type: 'symbol', source: 'names', layout: { 'icon-image': ['get', 'i'], 'symbol-sort-key': ['get', 'o'], 'icon-rotation-alignment': 'viewport', 'icon-pitch-alignment': 'viewport', 'icon-padding': 4 }, minzoom: MAIN_ZOOM, filter: ['>=', ['zoom'], ['get', 'z']] }
  ]
};

// Rysunki znaczników; każdy powstaje raz i jest potem tylko kopiowany.
const ratio = () => Math.min(3, window.devicePixelRatio || 1), art = new Map();
function drawing(key, w, h, paint) {
  const k = `${key}:${ratio()}`; let c = art.get(k); if (c) return c;
  c = document.createElement('canvas'); c.width = Math.ceil(w * ratio()); c.height = Math.ceil(h * ratio()); const g = c.getContext('2d'); g.scale(ratio(), ratio()); paint(g); c.w = w; c.h = h; art.set(k, c); return c;
}
function icon(g, name, x, y, size, color) {
  g.save(); g.translate(x, y); g.scale(size / 24, size / 24);
  for (const [, body] of ICONS[name].matchAll(/<path ([^>]*)\/>/g)) {
    const a = k => new RegExp(`${k}="([^"]*)"`).exec(body)?.[1], paint = v => !v || v === 'currentColor' ? color : v, p = new Path2D(a('\\bd'));
    if (a('stroke')) { g.strokeStyle = paint(a('stroke')); g.lineWidth = +a('stroke-width'); g.lineCap = 'round'; g.stroke(p); } else { g.fillStyle = paint(a('fill')); g.fill(p, a('fill-rule') || 'nonzero'); }
  }
  g.restore();
}
const disc = (g, x, y, r, color) => { g.fillStyle = color; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
const signArt = (name, size) => drawing(`sign:${name}:${size}`, size, size, g => icon(g, name, 0, 0, size, '#fff'));
/** Górki są mniejsze od reszty ikon i rosną z wysokością. */
const PEAK_SIZES = [16, 19, 23], PEAK_GAP = 44;
const emojiArt = (text, size) => drawing(`emoji:${text}:${size}`, size + 4, size + 4, g => { g.font = `${size}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#000'; g.fillText(text, size / 2 + 2, size / 2 + 3); });
export const placeArt = (type, size) => type.id === 'lodge' ? signArt(type.icon, size) : drawing(`place:${type.id}:${size}`, size, size, g => { disc(g, size / 2, size / 2, size / 2, '#fff'); disc(g, size / 2, size / 2, size / 2 * .89, type.color); icon(g, type.icon, size * .24, size * .24, size * .52, '#fff'); });
const dotArt = (color, size) => drawing(`dot:${color}:${size}`, size + 2, size + 2, g => { disc(g, size / 2 + 1, size / 2 + 1, size / 2, '#fff'); disc(g, size / 2 + 1, size / 2 + 1, size / 2 - 2.5, color); });
/** Trasa potwierdzona do nawigowania. */
const APPROVED = '#22C55E', APPROVED_EDGE = '#E03131', SHARED = '#B4BAC2';
const pinArt = () => drawing('pin', 46, 46, g => { icon(g, 'pin', 0, 0, 46, '#fff'); icon(g, 'pin', 3.3, 3.3, 39.4, '#E03131'); });
/** Osoba z ekipy: avatar albo inicjał w białej obwódce; dawno niewidziana jest wyszarzona. */
const portraits = new Map();
function faceArt(p, size, ready) {
  const data = faces.get(p.id); let image = data && portraits.get(data);
  if (data && !image) { image = new Image(); image.onload = ready; image.src = 'data:image/jpeg;base64,' + data; portraits.set(data, image); }
  const loaded = !!image?.naturalWidth;
  return drawing(`face:${p.id}:${p.nick}:${p.old}:${p.online}:${loaded ? data.length + data.slice(-24) : ''}:${size}`, size, size, g => {
    const r = size / 2; disc(g, r, r, r, p.old ? '#868E96' : p.online ? '#52D69A' : '#fff'); g.beginPath(); g.arc(r, r, r - 3, 0, 7); g.clip(); g.fillStyle = tintOf(p.id, p.nick); g.fillRect(0, 0, size, size); if (p.old) g.globalAlpha = .55;
    if (loaded) g.drawImage(image, 3, 3, size - 6, size - 6); else { g.fillStyle = '#fff'; g.font = `700 ${size * .44}px -apple-system,system-ui,sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText([...p.nick.trim() || '?'][0].toUpperCase(), r, r + 1); }
  });
}
const arrowArt = (accent, directional) => drawing(`arrow:${accent}:${directional}`, 38, 38, g => {
  g.fillStyle = accent; g.strokeStyle = '#fff'; g.lineWidth = 3; g.lineJoin = 'round'; g.beginPath();
  if (directional) { [[.5, .08], [.86, .88], [.5, .7], [.14, .88]].forEach(([x, y]) => g.lineTo(x * 38, y * 38)); g.closePath(); } else g.arc(19, 19, 38 * .28, 0, 7);
  g.fill(); g.stroke();
});
const shade = (hex, k) => '#' + [1, 3, 5].map(i => Math.trunc(parseInt(hex.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('');
/** Motocykl widziany z góry; rysunek ma 48 × 100 jednostek, a biała obwódka odcina go od mapy. */
const motoArt = (accent, height) => drawing(`moto:${accent}:${height}`, 48 * height / 100, height, g => {
  g.scale(height / 100, height / 100); g.translate(24, 50); g.lineCap = g.lineJoin = 'round';
  const dark = '#17191C', grey = '#78808A', deep = shade(accent, .72), round = (x, y, x2, y2, r) => { const p = new Path2D(); p.roundRect ? p.roundRect(x, y, x2 - x, y2 - y, r) : p.rect(x, y, x2 - x, y2 - y); return p; };
  const fill = (p, c) => { g.fillStyle = c; g.fill(p); }, line = (p, c, w) => { g.strokeStyle = c; g.lineWidth = w; g.stroke(typeof p === 'string' ? new Path2D(p) : p); };
  const rear = round(-5.5, 18, 5.5, 46, 5), front = round(-4.5, -46, 4.5, -19, 4.5), bars = 'M-20,-9L-8,-16L8,-16L20,-9', pegs = 'M-12,10L12,10';
  const body = new Path2D('M0,-21C6,-20 7,-16 13,-10C13,-3 10,3 7,7L6,24C6,32 4,38 0,40C-4,38 -6,32 -6,24L-7,7C-10,3 -13,-3 -13,-10C-7,-16 -6,-20 0,-21Z'), fender = new Path2D('M0,-43C5,-40 6.5,-32 5.5,-20L-5.5,-20C-6.5,-32 -5,-40 0,-43Z');
  [rear, front, body, fender].forEach(p => line(p, '#fff', 6)); line(bars, '#fff', 9); line(pegs, '#fff', 7);
  fill(rear, dark); fill(front, dark); for (const y of [41, 45, -45]) line(`M-3.5,${y - .5}L3.5,${y - .5}`, grey, 1.2);
  line(pegs, grey, 2.6); line('M8,6L9,27', grey, 3.4); fill(body, accent); fill(fender, accent); line('M0,-38L0,-24', deep, 1.6);
  line(bars, dark, 3); line('M-20,-9L-15,-12', dark, 5); line('M20,-9L15,-12', dark, 5); fill(round(-5.5, -21.5, 5.5, -17, 2), '#fff');
  line('M-9,-9L-6.5,3', deep, 2); line('M9,-9L6.5,3', deep, 2); fill(round(-4.8, -1, 4.8, 28, 4.5), dark); disc(g, 0, -7, 2.6, dark);
});
/** Samochód widziany z góry; te same jednostki co motocykl. */
const carArt = (accent, height) => drawing(`car:${accent}:${height}`, 48 * height / 100, height, g => {
  g.scale(height / 100, height / 100); g.translate(24, 50); g.lineJoin = 'round';
  const box = (x, y, x2, y2, r, c, w) => { const p = new Path2D(); p.roundRect ? p.roundRect(x, y, x2 - x, y2 - y, r) : p.rect(x, y, x2 - x, y2 - y); if (w) { g.strokeStyle = c; g.lineWidth = w; g.stroke(p); } else { g.fillStyle = c; g.fill(p); } }, glass = d => { g.fillStyle = '#17191C'; g.fill(new Path2D(d)); };
  box(-18, -40, 18, 40, 11, '#fff', 6); box(-18, -40, 18, 40, 11, accent); box(-13, -14, 13, 24, 5, shade(accent, .72)); glass('M-14,-20L14,-20L11,-10L-11,-10Z'); glass('M-13,30L13,30L10.5,22L-10.5,22Z');
  box(-15, -38, -8, -34, 2, '#fff'); box(8, -38, 15, -34, 2, '#fff');
});
/** Osoba bez pojazdu; zawsze pionowo. */
const walkArt = (accent, size) => drawing(`walk:${accent}:${size}`, size, size, g => { disc(g, size / 2, size / 2, size / 2, '#fff'); disc(g, size / 2, size / 2, size / 2 - 2.5, accent); icon(g, 'person', size * .2, size * .2, size * .6, '#fff'); });
const TOWN = { CITY: [19, 9], TOWN: [17, 9.5], VILLAGE: [14, 11.5], HAMLET: [12, 13.5] };

class Controller {
  glides = new Glides();
  constructor(box, canvas) {
    registerTiles(); this.canvas = canvas; this.props = {}; this.shown = null; this.goal = null; this.autoZoom = null; this.band = 0; this.fitted = null; this.fit = 0; this.center = -1; this.following = false; this.turned = 0; this.hits = [];
    this.roads = new Map(); this.asked = ''; this.town = new Map();
    const m = this.map = new window.maplibregl.Map({ container: box, style: structuredClone(STYLE), center: [19.3, 52], zoom: 4.8, minZoom: 1, maxZoom: 19 - Z + 1.5, maxPitch: 60, attributionControl: false, dragPan: true, fadeDuration: 0, pitchWithRotate: false });
    m.on('load', () => { this.ready = true; this.drawn = null; this.update(this.props); this.cells(); });
    m.on('render', () => this.paint()); m.on('moveend', () => this.cells()); m.on('error', () => { });
    m.on('styleimagemissing', e => this.townImage(e.id));
    for (const e of ['dragstart', 'zoomstart', 'rotatestart', 'pitchstart']) m.on(e, x => { if (x.originalEvent) { this.fitted = null; this.props.onManualMove?.(); } });
    // Pochylenie należy do widoku 3D w nawigacji; ustawione palcami i tak znikało przy następnej pozycji.
    m.touchPitch.disable();
    m.on('click', e => this.tap(e.point, e.lngLat)); this.longPress(box); this.pinch(box);
  }
  /** iOS nie zgłasza długiego naciśnięcia, więc mierzymy je sami. */
  longPress(box) {
    let timer = 0, at = null; const stop = this.stopPress = () => { clearTimeout(timer); timer = 0; }, fire = (x, y) => { this.pressed = true; const p = this.map.unproject([x, y]); this.props.onLongPress?.({ lat: p.lat, lon: p.lng }); };
    box.addEventListener('touchstart', e => { stop(); this.pressed = false; if (e.touches.length !== 1) return; const t = e.touches[0], r = box.getBoundingClientRect(); at = [t.clientX, t.clientY]; timer = setTimeout(() => { timer = 0; fire(at[0] - r.left, at[1] - r.top); }, 550); }, { passive: true });
    box.addEventListener('touchmove', e => { const t = e.touches[0]; if (timer && Math.hypot(t.clientX - at[0], t.clientY - at[1]) > 10) stop(); }, { passive: true });
    for (const e of ['touchend', 'touchcancel']) box.addEventListener(e, stop, { passive: true });
    box.addEventListener('mousedown', () => { if (!('ontouchstart' in window)) this.pressed = false; });
    this.map.on('contextmenu', e => { if (e.originalEvent.pointerType !== 'touch' && !('ontouchstart' in window)) fire(e.point.x, e.point.y); });
  }
  /** Dwa palce w czasie śledzenia: przybliżenie i obrót wokół motocykla, bez wyłączania śledzenia. */
  pinch(box) {
    let own = false, last = null, twist = 0, turning = false, start = 0, sum = 0;
    const read = e => { const [a, b] = e.touches; return { span: Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY), angle: Math.atan2(b.clientY - a.clientY, b.clientX - a.clientX) * 180 / Math.PI }; }, take = e => { e.stopPropagation(); if (e.cancelable) e.preventDefault(); };
    const on = (name, f) => box.addEventListener(name, f, { capture: true, passive: false });
    on('touchstart', e => {
      this.touching = true; if (e.touches.length === 1) own = false;
      if (!own && e.touches.length === 2 && this.following && this.shown) { own = true; start = this.map.getZoom(); twist = sum = 0; turning = false; this.stopPress(); this.map.stop(); }
      if (own) { take(e); last = null; }
    });
    on('touchmove', e => {
      if (!own) return; take(e); if (e.touches.length !== 2) return; const now = read(e);
      if (last && this.shown) {
        const step = angleDifference(last.angle, now.angle); let turn = 0; if (Math.abs(step) < 20) { twist += step; if (turning || Math.abs(twist) > 12) { turning = true; turn = step; } }
        if (now.span && last.span) sum += Math.log2(now.span / last.span);
        // Sam obrót nie wyłącza samoczynnego przybliżenia.
        if (Math.abs(sum) > .05) this.around(start + sum, turn); else { start = this.map.getZoom(); this.around(null, turn); }
      }
      last = now;
    });
    const end = e => { last = null; if (e.touches.length) return; this.touching = false; if (own && this.turned && Math.abs(angleDifference(0, this.turned)) < 8) { this.turned = 0; if (this.shown) this.place(this.shown); } };
    on('touchend', end); on('touchcancel', end);
  }
  /** Przybliżenie (null zostawia obecne) i obrót w stopniach z motocyklem w tym samym miejscu ekranu. */
  around(zoom, turn) {
    const m = this.map, cam = this.shown, free = cam.heading == null && !this.props.north; if (zoom != null) this.autoZoom = null; if (turn && !free) this.turned -= turn;
    this.place(cam, zoom == null ? null : clamp(zoom, m.getMinZoom(), m.getMaxZoom()), free ? m.getBearing() - turn : null);
  }
  get height() { return this.map.getContainer().clientHeight; }
  get width() { return this.map.getContainer().clientWidth; }

  update(p) {
    this.props = p; const c = p.content || {}; if (!this.ready) return;
    const m = this.map, sat = p.layer === 'SATELLITE';
    if (this.sat !== sat) { this.sat = sat; m.setLayoutProperty('osm', 'visibility', sat ? 'none' : 'visible'); m.setLayoutProperty('sat', 'visibility', sat ? 'visible' : 'none'); }
    const layers = { names: !!p.extras && sat && settings.mapNames, main: !!p.extras && sat && settings.mapRoads, dirt: !!p.extras && settings.legalRoads, guess: !!p.extras && settings.guessRoads, local: !!p.extras && settings.guessRoads }, look = JSON.stringify(layers);
    if (this.look !== look) { this.look = look; this.layers = layers; this.drawn = null; for (const k in layers) m.setLayoutProperty(k, 'visibility', layers[k] ? 'visible' : 'none'); this.cells(); }
    const key = [c.route, c.trail, c.nearby, c.via, c.lanes, c.allowed, c.bold, c.nearbyAccent, p.accent, c.pois, c.ridden, c.closed, c.approved, c.quiet, c.routeApproved];
    if (!this.drawn || key.some((v, i) => v !== this.drawn[i])) { this.drawn = key; this.lines(c, p.accent); }
    const position = c.position || c.trail?.[c.trail.length - 1] || null, approach = position && c.approach;
    if (approach || this.approached) { this.approached = !!approach; this.lines(c, p.accent, approach && [position, c.approach]); }
    this.position = position; this.tilted = !!(p.tilt && !p.north && p.follow && c.navigating && c.heading != null);
    this.camera(c, position); m.triggerRepaint();
  }
  /** Potwierdzone trasy: own to nowe odcinki, trail i lane to przebieg po śladach i drogach ekipy; na zielonych drogach nie ma nic. */
  fresh(c) {
    if (!c.approved?.length) return { own: [], trail: [], lane: [] }; const L = this.layers || {}, near = this.near = this.map.getZoom() >= DIRT_ZOOM, key = [c.approved, c.nearby, c.quiet, c.lanes, c.ridden, this.roadsAt, near && L.dirt, near && L.guess];
    if (this.freshKey && key.every((v, i) => v === this.freshKey[i])) return this.freshLines;
    const green = near ? [...this.roads.values()].flatMap(r => r.lines.filter(l => l.kind === 'GUESS' ? L.guess : L.dirt && (l.kind === 'ALLOWED' || l.kind === 'OPEN')).map(l => l.points)) : [];
    const trails = (c.nearby || []).filter(n => !c.quiet?.includes(n)), lanes = (c.lanes || []).map(l => l.points), known = [...trails, ...lanes, ...(c.ridden || []), ...green], out = { own: [], trail: [], lane: [] };
    for (const l of c.approved) { out.own.push(...split(l, [...known, ...out.own]).own); out.trail.push(...split(l, trails).shared); out.lane.push(...split(l, lanes).shared); }
    this.freshKey = key; return this.freshLines = out;
  }
  lines(c, accent, approach) {
    const low = [], high = [], wide = c.bold ? 1.5 : 1, sure = this.fresh(c); let order = 0;
    const add = (to, points, color, width, { casing, dashed = false } = {}) => { if (!points || points.length < 2) return; const g = { type: 'LineString', coordinates: points.map(lonLat) }, f = (c, w, d) => to.push({ type: 'Feature', geometry: g, properties: { c, w, d, o: order++ } }); if (casing) f(casing, width + 3, false); f(color, width, dashed); };
    for (const l of c.ridden || []) { add(low, l, '#17191C', 4.5 * wide); add(low, l, '#C6E619', 2.5 * wide); }
    for (const l of c.lanes || []) { add(low, l.points, '#17191C', 6 * wide); add(low, l.points, laneColor(l, c.allowed || new Set()), 3.5 * wide, { dashed: laneState(l) !== OPEN }); }
    for (const l of sure.lane) add(low, l, SHARED, 1.8 * wide, { dashed: true });
    if (c.nearbyAccent) for (const n of c.nearby || []) if (!c.quiet?.includes(n)) add(low, n, '#17191C', 7.5 * wide);
    // Szare kreski wypełniają przerwy między kolorowymi: ślad ekipy, którym biegnie potwierdzona trasa.
    for (const l of sure.trail) add(low, l, SHARED, 4.5 * wide);
    for (const n of c.nearby || []) if (c.quiet?.includes(n)) continue; else if (c.nearbyAccent) add(low, n, accent, 4.5 * wide, { dashed: true }); else add(low, n, '#465464', 3, { casing: 'rgba(255,255,255,.78)', dashed: true });
    for (const l of sure.own) add(low, l, APPROVED, 4 * wide, { casing: APPROVED_EDGE });
    if (c.routeApproved) add(high, c.route, APPROVED, 6 * wide, { casing: APPROVED_EDGE }); else add(high, c.route, accent, 6 * wide, { casing: '#fff' }); add(high, c.trail, '#FFD60A', 4 * wide, { casing: '#17191C' });
    for (const s of c.via || []) if (s.length > 1) add(high, s, '#1E78E6', 3 * wide);
    for (const s of c.closed || []) add(high, s, '#E03131', 4 * wide);
    if (approach) add(high, approach, '#fff', 4, { casing: '#17191C', dashed: true });
    if (low.length || this.hadLow) this.map.getSource('low').setData({ type: 'FeatureCollection', features: low }); this.hadLow = low.length > 0;
    this.map.getSource('high').setData({ type: 'FeatureCollection', features: high });
  }

  // Kamera
  camera(c, position) {
    const p = this.props, m = this.map, top = p.top || 0, bottom = p.bottom || 0, follow = !!p.follow, inset = `${top}:${bottom}`;
    if (follow) this.fitted = null;
    if ((p.fitRequest || 0) !== this.fit || this.fitted && this.fitted !== inset) {
      this.fit = p.fitRequest || 0; const all = c.focus?.length ? c.focus : c.route?.length ? c.route : c.trail || []; this.fitted = follow ? null : inset;
      if (all.length && !follow) this.fitTo(all, top, bottom);
    }
    if (follow && position) {
      const recenter = this.center !== p.centerRequest; this.center = p.centerRequest;
      if (recenter && m.getZoom() < 16.5 - Z) m.easeTo({ zoom: 17.5 - Z, duration: 0 });
      if (this.north !== !!p.north) { this.north = !!p.north; this.turned = 0; }
      if (recenter || !this.following) { this.autoZoom = m.getZoom(); this.turned = 0; }
      const zoom = c.navigating && p.speed != null ? this.speedZoom(p.speed) + (p.zoomOffset || 0) + (this.tilted ? TILT_ZOOM : 0) : null;
      this.aim({ lat: position.lat, lon: position.lon, heading: c.heading ?? null, zoom }, recenter || !this.following || !c.navigating, recenter);
    } else { cancelAnimationFrame(this.frame); this.goal = this.shown = null; if (m.getPitch() > 0 && !m.isMoving() && !this.touching) this.flatten(position); }
    this.following = follow;
  }
  /** Po wyjściu z widoku 3D motocykl zostaje tam, gdzie było go widać, a gdy jest poza ekranem, zostaje środek widoku. */
  flatten(position) {
    const m = this.map, q = position && m.project(lonLat(position)), seen = q && q.x > 0 && q.y > (this.props.top || 0) && q.x < this.width && q.y < this.height - (this.props.bottom || 0);
    m.easeTo({ pitch: 0, duration: 0 }); if (seen) m.easeTo({ center: lonLat(position), offset: [q.x - this.width / 2, q.y - this.height / 2], duration: 0 });
  }
  fitTo(all, top, bottom) {
    const m = this.map, lats = all.map(p => p.lat), lons = all.map(p => p.lon), low = a => a.reduce((x, y) => Math.min(x, y)), high = a => a.reduce((x, y) => Math.max(x, y)), W = this.width, H = this.height;
    const side = Math.min(64, W / 4), over = Math.max(0, top + bottom + 128 - H), padding = { top: Math.max(8, top + 32 - over / 2), bottom: Math.max(8, bottom + 32 - over / 2), left: side, right: side };
    try { m.fitBounds([[low(lons), low(lats)], [high(lons), high(lats)]], { padding, maxZoom: all.length === 1 ? 16 - Z : 18 - Z, bearing: 0, pitch: 0, duration: 0 }); } catch { m.easeTo({ center: lonLat(all[0]), zoom: 12, bearing: 0, pitch: 0, duration: 0 }); }
  }
  /** Im szybciej, tym dalej widać; próg w dół jest niższy, żeby mapa nie skakała przy stałej prędkości. */
  speedZoom(speed) {
    const kmh = speed * 3.6, limits = [20, 45, 75];
    while (this.band < 3 && kmh > limits[this.band] + 3) this.band++; while (this.band > 0 && kmh < limits[this.band - 1] - 3) this.band--;
    return [18.5, 17.8, 17.1, 16.4][this.band] - Z;
  }
  /** Płynnie przesuwa kamerę do nowej pozycji zamiast skakać co sekundę. */
  aim(wanted, jump, force) {
    // Każde ustawienie kamery przerywa gest, więc póki palec leży na mapie, kamera czeka.
    if (this.touching && this.shown && !force) { cancelAnimationFrame(this.frame); this.moving = false; this.goal = null; return; }
    const from = this.shown, same = this.goal && ['lat', 'lon', 'heading', 'zoom'].every(k => this.goal[k] === wanted[k]);
    if (same && from && !jump) { if (!this.moving) this.place(from); return; }
    this.goal = wanted; cancelAnimationFrame(this.frame); this.moving = false;
    if (jump || !from || !this.width || document.hidden || distanceMeters(from, wanted) > 150) return this.place(wanted);
    const turn = from.heading != null && wanted.heading != null ? angleDifference(from.heading, wanted.heading) : 0, zoomFrom = this.autoZoom ?? wanted.zoom, start = performance.now(); this.moving = true;
    const step = now => {
      if (this.touching) { this.moving = false; this.goal = null; return; }
      const k = clamp((now - start) / 500, 0, 1), t = 1 - (1 - k) ** 2;
      this.place({ lat: from.lat + (wanted.lat - from.lat) * t, lon: from.lon + (wanted.lon - from.lon) * t, heading: wanted.heading == null ? null : (wanted.heading - turn * (1 - t) + 360) % 360, zoom: wanted.zoom == null ? null : zoomFrom + (wanted.zoom - zoomFrom) * t });
      if (k < 1) this.frame = requestAnimationFrame(step); else this.moving = false;
    };
    this.frame = requestAnimationFrame(step);
  }
  place(cam, wantedZoom = null, wantedBearing = null) {
    const m = this.map, p = this.props, top = p.top || 0, bottom = p.bottom || 0; this.shown = cam;
    if (this.autoZoom != null && Math.abs(this.autoZoom - m.getZoom()) > .05) this.autoZoom = null;
    const zoom = wantedZoom ?? (cam.zoom != null && this.autoZoom != null ? cam.zoom : m.getZoom()), base = p.north ? 0 : cam.heading, y = top + (this.height - top - bottom) * (cam.heading == null || p.north ? .5 : .84);
    m.easeTo({ center: [cam.lon, cam.lat], zoom, bearing: wantedBearing ?? (base == null ? m.getBearing() : base + this.turned), pitch: this.tilted ? TILT : 0, offset: [0, y - this.height / 2], duration: 0 });
    if (this.autoZoom != null) this.autoZoom = m.getZoom();
  }

  // Znaczniki
  paint() {
    const m = this.map, c = this.props.content || {}, k = ratio(), W = this.width, H = this.height, cv = this.canvas; if (!W || !H) return;
    if (cv.width !== Math.round(W * k) || cv.height !== Math.round(H * k)) { cv.width = Math.round(W * k); cv.height = Math.round(H * k); }
    const g = cv.getContext('2d'); g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, W, H);
    const at = p => m.project([p.lon, p.lat]), put = (a, x, y, ax = .5, ay = .5) => g.drawImage(a, x - a.w * ax, y - a.h * ay, a.w, a.h), inside = (q, r) => q.x > -r && q.y > -r && q.x < W + r && q.y < H + r, dots = [];
    const dot = (p, a, text) => { const q = at(p); if (inside(q, 20)) { put(a, q.x, q.y); dots.push({ x: q.x, y: q.y, text }); } };
    if (c.route?.length > 1) { dot(c.route[c.route.length - 1], dotArt('#E03C3C', 18), 'Meta'); dot(c.route[0], dotArt('#2EB072', 18), 'Start'); }
    (c.via || []).forEach((s, i) => { if (s.length === 1) dot(s[0], dotArt('#1E78E6', 18), `Punkt pośredni ${i + 1}`); });
    for (const p of c.pois || []) { const t = poiType(p.type); dot(p, t ? placeArt(t, 28) : dotArt(this.props.accent, 14), `${poiLabel(p.type)}: ${p.title}${p.note ? ` • ${p.note}` : ''}`); }
    // Lista górek idzie od najwyższej, więc niższa ustępuje wyższej i pokazuje się dopiero po przybliżeniu.
    const signs = [], peaks = []; for (const s of c.spots || []) { if (s.kind !== 'peak') continue; const q = at(s.pos); if (!inside(q, 26) || peaks.some(o => Math.hypot(o.x - q.x, o.y - q.y) < PEAK_GAP)) continue; put(emojiArt(spotKind('peak').emoji, PEAK_SIZES[s.rank] || 16), q.x, q.y); peaks.push({ x: q.x, y: q.y, spot: s }); }
    for (const s of c.spots || []) { if (s.kind === 'peak') continue; const q = at(s.pos); if (inside(q, 26)) { put(signArt(spotKind(s.kind).icon, 26), q.x, q.y); signs.push({ x: q.x, y: q.y, spot: s }); } }
    const size = 40, found = [], summits = [];
    for (const p of c.places || []) { const q = at(p.start); if (!inside(q, size)) continue; const near = found.find(f => Math.hypot(f.x - q.x, f.y - q.y) < size * .8); near ? near.members.push(p) : found.push({ x: q.x, y: q.y, members: [p] }); }
    for (const p of c.places || []) if (p.type === 'climb') { const a = at(p.start), b = at(p.end); if (Math.hypot(a.x - b.x, a.y - b.y) >= size * .7 && inside(b, 0)) { summits.push({ x: b.x, y: b.y, members: [p] }); disc(g, b.x, b.y, 9, '#fff'); disc(g, b.x, b.y, 6.5, '#E03131'); } }
    for (const f of found) {
      const type = PLACE[f.members[0].type]; if (f.members.length === 1) { put(placeArt(type, size), f.x, f.y); continue; }
      disc(g, f.x, f.y, size * .55, '#fff'); disc(g, f.x, f.y, size * .48, f.members.every(p => p.type === type.id) ? type.color : '#212529');
      g.fillStyle = '#fff'; g.font = '700 16px -apple-system,system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(f.members.length, f.x, f.y + 1);
    }
    const people = [], now = Date.now(); let moving = false; this.glides.keep((c.people || []).map(p => p.id));
    for (const p of c.people || []) {
      const s = this.glides.at(p.id, p.pos, p.heading, now), q = at(s.pos), walk = p.icon === 'person'; if (!inside(q, 80)) continue; if (s.moving) moving = true;
      // Motocykl stoi w miejscu osoby i pokazuje kierunek jazdy, a nad nim jest avatar albo litera.
      g.save(); g.translate(q.x, q.y); if (s.heading != null && !walk) g.rotate((s.heading - m.getBearing()) * Math.PI / 180); if (p.old) g.globalAlpha = .55; put(walk ? walkArt(p.color, 34) : p.icon === 'car' ? carArt(p.color, 56) : motoArt(p.color, 56), 0, 0); g.restore();
      put(faceArt(p, 34, () => m.triggerRepaint()), q.x, q.y - 47); people.push({ x: q.x, y: q.y, id: p.id }, { x: q.x, y: q.y - 47, id: p.id });
      g.font = '700 13px -apple-system,system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'top'; g.lineJoin = 'round'; g.lineWidth = 4; g.strokeStyle = '#17191C'; g.fillStyle = '#fff'; g.strokeText(p.label, q.x, q.y + 30); g.fillText(p.label, q.x, q.y + 30);
    }
    // Do ruchu osób wystarczy odrysować same znaczniki, bez całej mapy.
    clearTimeout(this.gliding); if (moving) this.gliding = setTimeout(() => { if (!this.dead && !document.hidden) this.paint(); }, 50);
    this.hits = { places: [...found, ...summits], signs, peaks, dots, people };
    if (c.pin) { const q = at(c.pin); put(pinArt(), q.x, q.y, .5, .96); }
    if (this.position) {
      const p = this.following && this.shown ? this.shown : this.position, q = at(p), heading = this.following && this.shown ? this.shown.heading : c.heading;
      const a = c.navigating ? motoArt(this.props.accent, W < 260 ? 48 : 82) : arrowArt(this.props.accent, c.heading != null);
      g.save(); g.translate(q.x, q.y); g.scale(1, Math.cos(m.getPitch() * Math.PI / 180) * .3 + .7); g.rotate(((heading ?? 0) - m.getBearing()) * Math.PI / 180); put(a, 0, 0); g.restore();
    }
  }
  tap(q) {
    if (this.pressed) return;
    // W planowaniu i w czasie jazdy ikony i szlaki są tłem; liczy się samo miejsce. Dwa szybkie dotknięcia to przybliżenie, a nie punkt.
    if (this.props.onPoint) {
      const again = this.tapped; clearTimeout(this.tapped); this.tapped = 0; if (again) return; const l = this.map.unproject(q);
      this.tapped = setTimeout(() => { this.tapped = 0; if (!this.dead) this.props.onPoint?.({ lat: l.lat, lon: l.lng }); }, 280); return;
    }
    const p = this.props, reach = 28, best = list => (list || []).map(h => [Math.hypot(h.x - q.x, h.y - q.y), h]).filter(a => a[0] <= reach).sort((a, b) => a[0] - b[0])[0]?.[1], c = p.content || {};
    if (p.onPeople && best(this.hits.people)) return p.onPeople(this.hits.people.filter(h => Math.hypot(h.x - q.x, h.y - q.y) <= reach).map(h => h.id).filter((id, i, all) => all.indexOf(id) === i));
    const place = best(this.hits.places); if (place && p.onPlaces) return p.onPlaces([...place.members]);
    const sign = best(this.hits.signs); if (sign && p.onSpot) return p.onSpot(sign.spot);
    const peak = best(this.hits.peaks); if (peak && p.onSpot && Math.hypot(peak.x - q.x, peak.y - q.y) <= 18) return p.onSpot(peak.spot);
    const dot = best(this.hits.dots); if (dot) return toast(dot.text, true);
    const geo = x => { const l = this.map.unproject(x); return { lat: l.lat, lon: l.lng }; }, here = geo([q.x, q.y]), limit = distanceMeters(here, geo([q.x + reach * .6, q.y]));
    const nearest = (list, line) => (list || []).map(l => [new RouteGeometry(line(l)).match(here)?.distance ?? Infinity, l]).filter(a => a[0] <= limit).sort((a, b) => a[0] - b[0])[0];
    const lane = p.onLane && nearest(c.lanes, l => l.points), trail = p.onTrail && nearest(c.nearby, l => l);
    if (trail && (!lane || trail[0] < lane[0])) p.onTrail(trail[1]); else if (lane) p.onLane(lane[1]);
  }

  // Drogi i nazwy: najpierw dane z telefonu, potem brakujące z internetu; bez zasięgu ponawia co minutę.
  cells() {
    if (!this.ready || !this.layers) return;
    const m = this.map, zoom = m.getZoom(), b = m.getBounds(), mid = m.getCenter(), L = this.layers, cover = (dirt, limit) => {
      const h = dirt ? .1 : .5, w = h * 1.5, out = [];
      for (let row = Math.floor(b.getSouth() / h); row <= Math.floor(b.getNorth() / h); row++) for (let column = Math.floor(b.getWest() / w); column <= Math.floor(b.getEast() / w); column++) out.push({ dirt, row, column, d: Math.hypot((row + .5) * h - mid.lat, ((column + .5) * w - mid.lng) * .63) });
      return out.sort((x, y) => x.d - y.d).slice(0, limit);
    };
    const wanted = [...(L.names || L.main) && zoom >= MAIN_ZOOM ? cover(false, 6) : [], ...(L.dirt || L.guess) && zoom >= DIRT_ZOOM ? cover(true, 9) : []], id = c => `${c.dirt}:${c.row}:${c.column}`, asked = wanted.map(id).sort().join(' ');
    if (this.near !== (zoom >= DIRT_ZOOM) && this.props.content?.approved?.length) this.redraw();
    if (asked === this.asked) return; this.asked = asked; const mine = this.job = {};
    (async () => {
      const old = [], live = () => this.job === mine && !this.dead;
      for (const c of wanted) if (!this.roads.has(id(c))) { const d = await ask('roads', { ...c, cachedOnly: true }).catch(() => null); if (!live()) return; if (!d || d.stale) old.push(c); if (d) this.addRoads(id(c), d, wanted.map(id)); }
      await new Promise(ok => setTimeout(ok, 800));
      while (old.length && live()) {
        for (const c of [...old]) { const d = await ask('roads', { ...c, cachedOnly: false }).catch(() => null); if (!live()) return; if (!d || d.stale) break; this.addRoads(id(c), d, wanted.map(id)); old.splice(old.indexOf(c), 1); }
        if (old.length) await new Promise(ok => setTimeout(ok, 60000));
      }
    })();
  }
  redraw() { this.drawn = null; this.update(this.props); }
  addRoads(id, d, keep) {
    this.roadsAt = (this.roadsAt || 0) + 1;
    this.roads.set(id, d); if (this.roads.size > 30) for (const k of [...this.roads.keys()]) if (this.roads.size > 30 && !keep.includes(k)) this.roads.delete(k);
    const all = [...this.roads.values()], rank = { CITY: 0, TOWN: 1, VILLAGE: 2, HAMLET: 3 };
    this.map.getSource('roads').setData({ type: 'FeatureCollection', features: all.flatMap(r => r.lines.map(l => ({ type: 'Feature', properties: { k: l.kind }, geometry: { type: 'LineString', coordinates: l.points.map(lonLat) } }))) });
    this.map.getSource('names').setData({ type: 'FeatureCollection', features: all.flatMap(r => r.names.map(n => ({ type: 'Feature', properties: { i: `town:${n.kind}:${n.name}`, o: rank[n.kind], z: Math.max(MAIN_ZOOM, TOWN[n.kind][1] - Z) }, geometry: { type: 'Point', coordinates: lonLat(n.pos) } }))) });
    if (d.lines.length && this.props.content?.approved?.length) this.redraw();
  }
  townImage(id) {
    const [, kind, ...rest] = id.split(':'); if (!TOWN[kind]) return; const name = rest.join(':'), size = TOWN[kind][0], k = 2, c = document.createElement('canvas'), font = `700 ${size}px -apple-system,system-ui,sans-serif`, g = c.getContext('2d'); g.font = font;
    c.width = Math.ceil((g.measureText(name).width + 8) * k); c.height = Math.ceil(size * 1.5 * k); g.scale(k, k); g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    g.strokeStyle = 'rgba(20,22,25,.75)'; g.lineWidth = 3; g.strokeText(name, c.width / 2 / k, size * .75); g.fillStyle = '#fff'; g.fillText(name, c.width / 2 / k, size * .75);
    if (!this.map.hasImage(id)) this.map.addImage(id, g.getImageData(0, 0, c.width, c.height), { pixelRatio: k });
  }
  /** Ruch palca zamienia się w pozycję w terenie. */
  geo(x, y) { const p = this.map.unproject([x, y]); return { lat: p.lat, lon: p.lng }; }
  /** Ustawia północ u góry po obróceniu mapy palcami. */
  north() { this.map.easeTo({ bearing: 0, pitch: 0, duration: 300 }); }
  zoomBy(d) { if (this.following && this.shown) this.around(this.map.getZoom() + d, 0); else this.map.easeTo({ zoom: this.map.getZoom() + d, duration: 200 }); }
  destroy() { this.dead = true; clearTimeout(this.gliding); cancelAnimationFrame(this.frame); this.map.remove(); }
}

/**
 * content: {people, route, trail, nearby, pois, position, heading, approach, navigating, nearbyAccent, approved, quiet, routeApproved, bold, pin, via, places, spots, lanes, allowed, ridden, closed, focus}
 * speed (m/s) włącza samoczynne przybliżenie, tilt pochyla mapę w nawigacji, extras dodaje nazwy i drogi według ustawień,
 * north trzyma północ u góry także w czasie jazdy.
 */
export function RouteMap(props) {
  const box = useRef(null), canvas = useRef(null), ctl = useRef(null), [broken, setBroken] = useState(false);
  useEffect(() => { try { ctl.current = new Controller(box.current, canvas.current); ctl.current.update(props); props.onMap?.(ctl.current); } catch (e) { console.error(e); setBroken(true); } return () => { ctl.current?.destroy(); ctl.current = null; }; }, []);
  useEffect(() => { ctl.current?.update(props); });
  const c = props.content || {}, tilted = props.tilt && !props.north && props.follow && c.navigating && c.heading != null, sat = props.layer === 'SATELLITE';
  return html`<div class=${`map ${props.class || ''}`}><div class="mapbox" ref=${box}/><canvas ref=${canvas}/>${tilted && html`<div class="horizon"/>`}
    <small class="credit" style=${{ bottom: (props.bottom || 0) + 2 + 'px' }}>${sat ? '© Esri, Maxar • © OpenStreetMap' : '© OpenStreetMap'}</small>${broken && html`<p class="nomap">Ta przeglądarka nie potrafi wyświetlić mapy (brak WebGL).</p>`}</div>`;
}

/** Pokazuje północ. Prostuje mapę obróconą palcami, a w czasie śledzenia (onTurn) przełącza kierunek jazdy i północ. */
export function Compass({ map, onTurn }) {
  const [turn, setTurn] = useState(0);
  useEffect(() => { if (!map) return; const m = map.map, read = () => setTurn(Math.round(m.getBearing())); m.on('rotate', read); read(); return () => { m.off('rotate', read); }; }, [map]);
  return (onTurn || turn !== 0) && html`<${MapButton} label=${onTurn ? settings.northUp ? 'Obracaj mapę w kierunku jazdy' : 'Ustaw północ u góry na stałe' : 'Ustaw północ u góry'} onClick=${() => onTurn ? onTurn() : map.north()}><${Icon} name="compass" rotate=${-turn}/><//>`;
}
/** Warstwa nad mapą, która zamienia ruch palca na kreskę w terenie, a dwoma palcami przesuwa i przybliża mapę; drugi argument onStroke to dokładność palca w metrach. rule(a, b, reach) układa zamiast kreski linię prostą. */
export function DrawLayer({ map, onStroke, accent, rule }) {
  const ref = useRef(null), line = useRef(null), fingers = useRef(new Map()), grip = useRef(null), size = l => distanceMeters(map.geo(...l[0]), map.geo(l[0][0] + 28, l[0][1])), ruled = l => rule(map.geo(...l[0]), map.geo(...l[l.length - 1]), size(l));
  const straight = (g, l, width) => {
    const r = ruled(l), at = p => { const q = map.map.project([p.lon, p.lat]); return [q.x, q.y]; }, a = at(r.from), b = at(r.to), path = (p, q, color, w) => { g.strokeStyle = color; g.lineWidth = w; g.beginPath(); g.moveTo(...p); g.lineTo(...q); g.stroke(); };
    g.lineCap = 'round'; if (r.guide) { const [p, q] = r.guide.map(at); path(p, q, '#000a', 9); path(p, q, '#4DD0E1', 5); }
    path(a, b, '#fff', 9); path(a, b, accent, 5); for (const p of [a, b]) { g.beginPath(); g.arc(p[0], p[1], 7, 0, 7); g.fillStyle = '#fff'; g.fill(); g.beginPath(); g.arc(p[0], p[1], 4.5, 0, 7); g.fillStyle = accent; g.fill(); }
    const text = [distanceLabel(distanceMeters(r.from, r.to)), r.label].filter(Boolean).join(' • '); g.font = '600 15px -apple-system,system-ui,sans-serif'; const w = g.measureText(text).width + 20, x = Math.max(8, Math.min(width - w - 70, b[0] - w / 2)), y = b[1] > 110 ? b[1] - 78 : b[1] + 48;
    g.fillStyle = '#1b1d20ee'; g.beginPath(); g.roundRect ? g.roundRect(x, y, w, 30, 15) : g.rect(x, y, w, 30); g.fill(); g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(text, x + 10, y + 16);
  };
  const draw = () => { const c = ref.current, k = ratio(), g = c.getContext('2d'); c.width = c.clientWidth * k; c.height = c.clientHeight * k; g.scale(k, k); const l = line.current; if (!l || l.length < 2) return; if (rule) return map && straight(g, l, c.clientWidth); g.lineCap = g.lineJoin = 'round'; for (const [color, w] of [['#fff', 9], [accent, 5]]) { g.strokeStyle = color; g.lineWidth = w; g.beginPath(); l.forEach(p => g.lineTo(p[0], p[1])); g.stroke(); } };
  const point = e => { const r = ref.current.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const end = send => { const l = line.current; line.current = null; draw(); if (!send || !map || !(l?.length > 1)) return; if (!rule) return onStroke(l.map(p => map.geo(p[0], p[1])), size(l));
    const r = ruled(l), reach = size(l); if (distanceMeters(r.from, r.to) >= reach * .5) onStroke([r.from, r.to], reach, true); };
  const spread = () => { const [a, b] = [...fingers.current.values()]; return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, span: Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1])) }; };
  // Oba palce zgłaszają ruch osobno, więc mapę przestawiamy raz na klatkę.
  const shift = () => { const g = grip.current; if (!g) return; g.frame = 0; if (fingers.current.size !== 2) return; const now = spread(), m = map.map, zoom = clamp(m.getZoom() + Math.log2(now.span / g.span), m.getMinZoom(), m.getMaxZoom());
    m.easeTo({ zoom, around: m.unproject([g.x, g.y]), duration: 0 }); m.panBy([g.x - now.x, g.y - now.y], { duration: 0 }); Object.assign(g, now); };
  useEffect(() => () => cancelAnimationFrame(grip.current?.frame), []);
  const down = e => { const f = fingers.current; if (e.isPrimary) { f.clear(); grip.current = null; } f.set(e.pointerId, point(e)); ref.current.setPointerCapture(e.pointerId); if (f.size === 1) { line.current = [point(e)]; return; }
    // Drugi palec odwołuje kreskę; do oderwania obu palców nic się już nie rysuje.
    end(false); if (f.size === 2 && map) { map.map.stop(); map.fitted = null; map.props.onManualMove?.(); grip.current = { frame: 0, ...spread() }; } };
  const move = e => { const f = fingers.current; if (!f.has(e.pointerId)) return; f.set(e.pointerId, point(e)); if (line.current) { line.current.push(point(e)); draw(); } else if (grip.current && f.size === 2) grip.current.frame ||= requestAnimationFrame(shift); };
  const up = send => e => { if (!fingers.current.has(e.pointerId)) return; if (grip.current?.frame) { cancelAnimationFrame(grip.current.frame); shift(); } grip.current = null; fingers.current.delete(e.pointerId); end(send); };
  return html`<canvas class="drawlayer" ref=${ref} onPointerDown=${down} onPointerMove=${move} onPointerUp=${up(true)} onPointerCancel=${up(false)}/>`;
}
/** Uchwyty na trasie: przeciągnięcie przesuwa punkt, dotknięcie pokazuje kosz. Poza uchwytami mapa działa normalnie. */
export function PointLayer({ map, edit, onChange, accent }) {
  const [, tick] = useState(0), [drag, setDrag] = useState(null), [picked, setPicked] = useState(null), hold = useRef(null), { line } = edit;
  useEffect(() => { const f = () => tick(n => n + 1); map?.map.on('move', f); return () => map?.map.off('move', f); }, [map]); useEffect(() => { setPicked(null); setDrag(null); hold.current = null; }, [line]);
  const x = (map?.width || 0) / 2, y = (map?.height || 0) / 2, reach = map ? 2 ** (Math.round(Math.log2(distanceMeters(map.geo(x, y), map.geo(x + 28, y))) * 2) / 2) : 1, marks = useMemo(() => handles(line, reach), [line, reach]); useEffect(() => setPicked(null), [reach]);
  if (!map) return null; const at = p => map.map.project([p.lon, p.lat]), usable = i => marks[i].along >= edit.from && (i > 0 || edit.start) && (i < marks.length - 1 || edit.end), commit = (i, p) => { setPicked(null); onChange(bend(line, marks, i, p, reach)); };
  const down = i => e => { e.currentTarget.setPointerCapture(e.pointerId); const q = at(marks[i].pos); hold.current = { i, dx: q.x - e.clientX, dy: q.y - e.clientY, x: e.clientX, y: e.clientY, moved: false }; };
  const move = e => { const h = hold.current; if (!h) return; if (Math.hypot(e.clientX - h.x, e.clientY - h.y) > 6) h.moved = true; if (h.moved) setDrag({ i: h.i, x: e.clientX + h.dx, y: e.clientY + h.dy }); };
  const up = e => { const h = hold.current; hold.current = null; if (!h) return; if (h.moved) commit(h.i, map.geo(e.clientX + h.dx, e.clientY + h.dy)); else setPicked(picked === h.i ? null : h.i); setDrag(null); };
  const near = drag && [marks[drag.i - 1], null, marks[drag.i + 1]].flatMap(m => m === null ? [drag] : m ? [at(m.pos)] : []), trash = picked != null && marks.length > 2 && marks[picked] && at(marks[picked].pos);
  return html`<div class="points">${near && html`<svg>${[['#fff', 9], [accent, 5]].map(([c, w]) => html`<polyline points=${near.map(q => `${q.x},${q.y}`).join(' ')} fill="none" stroke=${c} stroke-width=${w} stroke-linejoin="round" stroke-linecap="round"/>`)}</svg>`}
    ${marks.map((m, i) => { if (!usable(i)) return null; const q = drag?.i === i ? drag : at(m.pos); if (drag?.i !== i && (q.x < -20 || q.y < -20 || q.x > x * 2 + 20 || q.y > y * 2 + 20)) return null; return html`<button key=${i} class=${picked === i ? 'on' : ''} aria-label=${`Punkt trasy ${i + 1}`} style=${{ left: `${q.x}px`, top: `${q.y}px`, '--c': accent }} onPointerDown=${down(i)} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${() => { hold.current = null; setDrag(null); }}/>`; })}
    ${trash && !drag && html`<button class="trash" aria-label="Usuń punkt" style=${{ left: `${trash.x}px`, top: `${trash.y - 46}px` }} onClick=${() => commit(picked, null)}><${Icon} name="delete"/></button>`}</div>`;
}
/** Dojazd drogami liczy aplikacja map; dostaje tylko współrzędne i nazwę celu. */
export const roadsUrl = (p, name) => `https://maps.apple.com/?daddr=${p.lat},${p.lon}&q=${encodeURIComponent(name)}`;
