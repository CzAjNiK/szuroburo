// Wspólne elementy interfejsu. Odpowiedniki: GarageUi.kt i komponenty Material, z których korzysta aplikacja.
import { h, html, render, useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from '../vendor/preact.js';
import { ICONS } from './icons.js';
import { onChange, toasts, durationLabel } from './settings.js';
import { PLACE } from './community.js';
export { h, html, render, useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback };

export const COLORS = { graphite: '#17191C', panel: '#23262A', good: '#52D69A', soon: '#FFC857', late: '#FF6B6B', muted: '#C9CDD2' };
const cx = (...a) => a.filter(Boolean).join(' ');

/** Odświeża komponent przy każdej zmianie danych aplikacji; potrzebne w oknach rysowanych poza głównym drzewem. */
export function useApp() { const [, set] = useState(0); useEffect(() => onChange(() => set(n => n + 1)), []); }
/** Wartość wczytywana w tle; stara odpowiedź nie nadpisuje nowszej. */
export function useAsync(load, deps, initial) { const [v, set] = useState(initial); useEffect(() => { let live = true; Promise.resolve(load()).then(x => { if (live) set(x); }).catch(() => { }); return () => { live = false; }; }, deps); return v; }

// Gest cofania w iOS i przycisk przeglądarki zamykają najpierw to, co jest na wierzchu.
const backs = []; let guarded = false;
const guard = () => { if (!guarded) { guarded = true; history.pushState({ app: 1 }, ''); } };
export function goBack() { const top = backs[backs.length - 1]; if (!top) return false; top.current(); return true; }
if (typeof window !== 'undefined') {
  addEventListener('popstate', () => { guarded = false; goBack(); if (backs.length) guard(); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && goBack()) e.preventDefault(); });
}
export function useBack(handler, on = true) {
  const ref = useRef(handler); ref.current = handler;
  useEffect(() => { if (!on) return; backs.push(ref); guard(); return () => { backs.splice(backs.indexOf(ref), 1); }; }, [on]);
}

/** Rysuje zawartość nad całą aplikacją, niezależnie od przewijania i przycinania rodzica. */
export function Portal({ children }) {
  const box = useRef(null);
  useLayoutEffect(() => { const d = document.createElement('div'); d.className = 'portal'; document.getElementById('app').appendChild(d); box.current = d; return () => { render(null, d); d.remove(); }; }, []);
  useLayoutEffect(() => { render(children, box.current); });
  return null;
}

export const Icon = ({ name, size = 24, color, rotate = 0, label, class: c }) => html`<svg class=${cx('icon', c)} viewBox="0 0 24 24" style=${{ width: size / 16 + 'rem', height: size / 16 + 'rem', color, transform: rotate ? `rotate(${rotate}deg)` : undefined }} role=${label ? 'img' : undefined} aria-label=${label} aria-hidden=${label ? undefined : 'true'} fill="currentColor" dangerouslySetInnerHTML=${{ __html: ICONS[name] || '' }}/>`;
/** kind: fill, tonal, outline, text. */
export const Btn = ({ kind = 'fill', icon, danger, disabled, onClick, children, class: c, style, type = 'button', label }) => html`<button type=${type} class=${cx('btn', kind, danger && 'danger', c)} disabled=${disabled} onClick=${onClick} style=${style} aria-label=${label}>${icon && html`<${Icon} name=${icon} size=${18}/>`}${children != null && html`<span>${children}</span>`}</button>`;
export const IconBtn = ({ icon, label, onClick, disabled, class: c, color, size, style }) => html`<button type="button" class=${cx('iconbtn', c)} aria-label=${label} title=${label} disabled=${disabled} onClick=${onClick} style=${style}><${Icon} name=${icon} color=${color} size=${size}/></button>`;
/** Okrągły przycisk nad mapą. */
export const MapButton = ({ icon, label, active, onClick, rotate, children }) => html`<button type="button" class=${cx('mapbtn', active && 'on')} aria-label=${label} title=${label} aria-pressed=${active === undefined ? undefined : !!active} onClick=${onClick}>${children || html`<${Icon} name=${icon} rotate=${rotate}/>`}</button>`;
export const Field = ({ label, value, onInput, multi, max, error, hint, onEnter, rows = 3, class: c, ...rest }) => {
  const input = e => { const v = max ? e.target.value.slice(0, max) : e.target.value; if (v !== e.target.value) e.target.value = v; onInput(v); };
  return html`<label class=${cx('field', error && 'error', c)}><span>${label}</span>${multi ? html`<textarea rows=${rows} value=${value} onInput=${input} ...${rest}/>` : html`<input value=${value} onInput=${input} onKeyDown=${e => { if (e.key === 'Enter' && onEnter) { e.preventDefault(); onEnter(); } }} autocomplete="off" ...${rest}/>`}${hint && html`<small>${hint}</small>`}</label>`;
};
export const Chip = ({ on, onClick, children, icon }) => html`<button type="button" class=${cx('chip', on && 'on')} aria-pressed=${!!on} onClick=${onClick}>${icon}${children}</button>`;
export const Progress = ({ value }) => html`<div class=${cx('progress', value == null && 'busy')} role="progressbar"><i style=${value == null ? {} : { width: `${Math.max(0, Math.min(1, value)) * 100}%` }}/></div>`;
export const Spinner = ({ size = 22 }) => html`<i class="spinner" style=${{ width: size + 'px', height: size + 'px' }}/>`;
export const Switch = ({ on, onChange: set, label, detail, disabled, icon }) => html`<button type="button" class="switchrow" role="switch" aria-checked=${!!on} disabled=${disabled} onClick=${() => set(!on)}>${icon}<span><b>${label}</b>${detail && html`<small>${detail}</small>`}</span><i class=${cx('switch', on && 'on')}/></button>`;
export const Radio = ({ on, onClick, label, detail }) => html`<button type="button" class="radiorow" role="radio" aria-checked=${!!on} onClick=${onClick}><i class=${cx('radio', on && 'on')}/><span>${label}${detail && html`<small>${detail}</small>`}</span></button>`;
/** Rozwijana lista z opcjami [{id,label}]. */
export const Select = ({ label, value, options, onChange: set, disabled }) => html`<label class="field"><span>${label}</span><select disabled=${disabled} value=${value} onChange=${e => set(options.find(o => String(o.id) === e.target.value).id)}>${options.map(o => html`<option value=${o.id} selected=${o.id === value}>${o.label}</option>`)}</select></label>`;
/** Plus i minus przy wartości. */
export const Stepper = ({ text, what, canLess = true, canMore = true, onLess, onMore }) => html`<div class="stepper"><${IconBtn} icon="remove" label=${`Zmniejsz: ${what}`} disabled=${!canLess} onClick=${onLess}/><b>${text}</b><${IconBtn} icon="add" label=${`Zwiększ: ${what}`} disabled=${!canMore} onClick=${onMore}/></div>`;

export function Dialog({ title, onDismiss, actions, children, dismissable = true }) {
  useBack(() => dismissable && onDismiss());
  return html`<${Portal}><div class="scrim center" onClick=${e => { if (e.target === e.currentTarget && dismissable) onDismiss(); }}><div class="dialog" role="dialog" aria-modal="true" aria-label=${title}><h2>${title}</h2><div class="dialogbody">${children}</div><div class="actions">${actions}</div></div></div><//>`;
}
export const Confirm = ({ title, text, yes = 'Usuń', no = 'Anuluj', onDismiss, onConfirm, safe }) => html`<${Dialog} title=${title} onDismiss=${onDismiss} actions=${html`<${Btn} kind="text" onClick=${onDismiss}>${no}<//><${Btn} kind="text" danger=${!safe} onClick=${onConfirm}>${yes}<//>`}><p>${text}</p><//>`;
/** Panel wysuwany z dołu; zamyka go dotknięcie tła, gest w dół i cofnięcie. */
export function Sheet({ onDismiss, children, full, label }) {
  useBack(onDismiss); const box = useRef(null), drag = useRef(null);
  const move = e => { if (drag.current == null) return; const d = Math.max(0, e.clientY - drag.current); box.current.style.transform = `translateY(${d}px)`; };
  const up = e => { if (drag.current == null) return; const d = e.clientY - drag.current; drag.current = null; box.current.style.transform = ''; if (d > 90) onDismiss(); };
  return html`<${Portal}><div class="scrim bottom" onClick=${e => { if (e.target === e.currentTarget) onDismiss(); }}><div class=${cx('sheet', full && 'full')} ref=${box} role="dialog" aria-modal="true" aria-label=${label}>
    <div class="handle" onPointerDown=${e => { drag.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${up}><i/></div><div class="sheetbody">${children}</div></div></div><//>`;
}
/** Kolorowe koło z ikoną rodzaju miejsca. */
export const PlaceBadge = ({ type, size = 40 }) => { const t = PLACE[type]; return html`<span class="badge" style=${{ width: size + 'px', height: size + 'px', background: t.id === 'lodge' ? 'none' : t.color, borderWidth: t.id === 'lodge' ? 0 : undefined }}><${Icon} name=${t.icon} size=${size * (t.id === 'lodge' ? .9 : .55)}/></span>`; };
export const Stars = ({ value, onPick, size = 20 }) => html`<span class="stars" role=${onPick ? 'group' : 'img'} aria-label=${`Ocena ${value} na 5`}>${[1, 2, 3, 4, 5].map(n => onPick ? html`<button type="button" aria-label=${`${n} na 5`} aria-pressed=${n <= value} onClick=${() => onPick(n)}><${Icon} name="star" size=${size} color=${n <= Math.round(value) ? COLORS.soon : '#5b6066'}/></button>` : html`<${Icon} name="star" size=${size} color=${n <= Math.round(value) ? COLORS.soon : '#5b6066'}/>`)}</span>`;

export const SectionHeader = ({ title, subtitle }) => html`<header class="section"><h1>${title}</h1><p>${subtitle}</p></header>`;
/** Kafelek: ikona i tytuł, wyróżniona wartość, krótki opis. */
/** Zdjęcie w tle karty; jest ozdobą, więc czytnik ekranu je pomija. */
export const Fot = ({ photo }) => photo && html`<i class="fot" aria-hidden="true" style=${{ backgroundImage: `url(img/foto/${photo.file}.webp)`, backgroundPosition: photo.at }}/>`;
export const HubTile = ({ title, icon, headline, detail, color, onClick, photo, class: c, children }) => html`<button type="button" class=${cx('tile', c)} onClick=${onClick}><${Fot} photo=${photo}/>${children}<span class="tiletitle"><${Icon} name=${icon} size=${16}/>${title}</span><b style=${{ color }}>${headline}</b>${detail && html`<small>${detail}</small>`}</button>`;
export const EmptyState = ({ icon, title, detail }) => html`<div class="empty"><${Icon} name=${icon} size=${40}/><b>${title}</b><p>${detail}</p></div>`;
export const Card = ({ children, onClick, class: c, style }) => onClick ? html`<button type="button" class=${cx('card', c)} onClick=${onClick} style=${style}>${children}</button>` : html`<div class=${cx('card', c)} style=${style}>${children}</div>`;
export function Toasts() { useApp(); return html`<div class="toasts" aria-live="polite">${toasts.map(t => html`<div key=${t.id}>${t.text}</div>`)}</div>`; }
/** Czas odświeżany co sekundę. */
export function Clock({ value, format = durationLabel, every = 1000 }) { const [, set] = useState(0); useEffect(() => { const t = setInterval(() => set(n => n + 1), every); return () => clearInterval(t); }, [every]); return format(value()); }

/** Wybór pliku; iOS wymaga pola input w odpowiedzi na dotknięcie. */
export function pickFile(accept, onFile, { capture } = {}) {
  const i = document.createElement('input'); i.type = 'file'; if (accept) i.accept = accept; if (capture) i.capture = capture; i.style.display = 'none'; document.body.appendChild(i);
  i.onchange = () => { const f = i.files[0]; i.remove(); if (f) onFile(f); }; i.oncancel = () => i.remove(); i.click();
}
/** Udostępnia plik systemowym arkuszem iOS, a w zwykłej przeglądarce pobiera go. Zwraca false, gdy użytkownik zrezygnował. */
export async function shareFile(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); return true;
}
export const openLink = url => { const a = document.createElement('a'); a.href = url; if (/^https?:/.test(url)) { a.target = '_blank'; a.rel = 'noopener noreferrer'; } a.click(); };
