// Szeroki kafelek „Mapa ekipy”: gotowy obrazek satelitarny losowych okolic z miejscami ekipy, bez osób. Odpowiednik: CrewTile.kt
import { html, useState, useEffect, HubTile } from './ui.js';
import { Files } from './db.js';
import { account, CACHE, PLACE } from './community.js';
import { placeArt } from './map.js';
import { tile } from './tiles.js';

const W = 260, H = 136, ICON = 24, EVERY = 7000;
const world = z => 256 * 2 ** z, px = (p, z) => { const s = Math.sin(p.lat * Math.PI / 180); return { x: (p.lon + 180) / 360 * world(z), y: (.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * world(z) }; };
/** Okolice od najgęstszych: środek i przybliżenie, przy których widać najwięcej osobnych miejsc. Lewą część obrazka zakrywa przejście w tło, więc miejsca trzymamy po prawej. */
export function areas(places) {
  const all = [];
  for (let z = 11; z <= 15; z++) { const at = places.map(p => px(p, z)); at.forEach((c, i) => {
    const near = at.filter(q => Math.abs(q.x - c.x) < W * .3 && Math.abs(q.y - c.y) < H * .35), xs = near.map(q => q.x), ys = near.map(q => q.y), apart = [];
    for (const q of near) if (!apart.some(o => Math.hypot(o.x - q.x, o.y - q.y) < ICON * .8)) apart.push(q);
    const x = (Math.min(...xs) + Math.max(...xs)) / 2 - W * .14, y = (Math.min(...ys) + Math.max(...ys)) / 2;
    all.push({ z, x, y, lat: places[i].lat, lon: places[i].lon, score: Math.min(apart.length, 9) + (z - 11) * .4 });
  }); }
  all.sort((a, b) => b.score - a.score); const out = [];
  for (const a of all) { if (out.length === 6 || a.score < (all[0]?.score ?? 0) * .45) break; const c = px(a, 11); if (!out.some(o => { const q = px(o, 11); return Math.hypot(q.x - c.x, q.y - c.y) < 40; })) out.push(a); }
  return out;
}
/** Obrazek okolicy albo null, gdy brakuje choć jednego zdjęcia satelitarnego. */
async function draw(a, places) {
  const canvas = document.createElement('canvas'), g = canvas.getContext('2d'), z = a.z + 1, left = a.x * 2 - W, top = a.y * 2 - H, jobs = []; canvas.width = W * 2; canvas.height = H * 2;
  for (let x = Math.floor(left / 256); x * 256 < left + W * 2; x++) for (let y = Math.floor(top / 256); y * 256 < top + H * 2; y++) jobs.push(tile(`sbmt:sat/${z}/${x}/${y}`).then(async data => { const url = URL.createObjectURL(new Blob([data])); try { const im = new Image(); im.src = url; await im.decode(); g.drawImage(im, Math.round(x * 256 - left), Math.round(y * 256 - top)); } finally { URL.revokeObjectURL(url); } }));
  try { await Promise.all(jobs); } catch { return null; }
  g.scale(2, 2); const shown = [];
  for (const p of places) {
    const q = px(p, a.z), x = q.x - a.x + W / 2, y = q.y - a.y + H / 2;
    // Ikona przecięta krawędzią albo przykryta inną tylko by zaśmiecała.
    if (x < ICON / 2 || y < ICON / 2 + 2 || x > W - ICON / 2 - 2 || y > H - ICON / 2 - 2 || shown.some(o => Math.hypot(o.x - x, o.y - y) < ICON * .7)) continue;
    shown.push({ x, y }); g.drawImage(placeArt(PLACE[p.type], ICON), x - ICON / 2, y - ICON / 2, ICON, ICON);
  }
  return new Promise(ok => canvas.toBlob(b => ok(b && URL.createObjectURL(b)), 'image/jpeg', .85));
}
/** Obrazki powstają raz na otwarcie aplikacji; zmiana miejsc albo konta losuje je od nowa. */
let made = { key: '', list: null };
async function scenes() {
  const user = account.stored()?.userId, o = user && (await Files.get(CACHE).catch(() => null))?.data; if (!o || o.user !== user) return [];
  const places = [...o.places ?? [], ...(o.routes ?? []).map(r => ({ ...r, type: 'route' }))].filter(p => PLACE[p.type] && Number.isFinite(p.start_lat) && Number.isFinite(p.start_lon)).map(p => ({ type: p.type, lat: p.start_lat, lon: p.start_lon })), key = user + JSON.stringify(places);
  if (made.key !== key) { const old = made.list; made = { key, list: (async () => { const out = []; for (const a of areas(places).sort(() => Math.random() - .5)) { const url = await draw(a, places); if (url) out.push(url); if (out.length === 3) break; } return out; })() }; old?.then(l => setTimeout(() => l.forEach(URL.revokeObjectURL), 3000)); }
  const mine = made, list = await mine.list; if (!list.length && made === mine) made = { key: '', list: null }; return list;
}
export function CrewTile({ onClick }) {
  const [list, setList] = useState([]), [at, setAt] = useState(0);
  useEffect(() => { let live = true; scenes().then(l => live && setList(l), () => { }); return () => { live = false; }; }, []);
  useEffect(() => { if (list.length < 2) return; const t = setInterval(() => { if (!document.hidden) setAt(n => n + 1); }, EVERY); return () => clearInterval(t); }, [list]);
  return html`<${HubTile} class=${list.length ? 'crewmap' : ''} title="GTA MODE" icon="climb" headline="Mapa ekipy" detail="Miejsca, rankingi i prowadzenie do eventu" onClick=${onClick}>${list.map((url, i) => html`<i key=${url} class=${`fot ${i === at % list.length ? 'on' : ''}`} aria-hidden="true" style=${{ backgroundImage: `url(${url})` }}/>`)}${list.length > 0 && html`<span class="esri">© Esri, Maxar</span>`}<//>`;
}
