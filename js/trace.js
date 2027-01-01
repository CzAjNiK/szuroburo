// Próby na czas oraz przycinanie i poprawianie śladów. Odpowiedniki: Attempt.kt (widoki), TraceEditor.kt, TrackEditor.kt
import { html, useState, useEffect, useMemo, useAsync, useApp, useBack, Icon, Btn, IconBtn, MapButton, Field, Chip, Progress, Radio, Dialog, Confirm, PlaceBadge } from './ui.js';
import { RouteMap, DrawLayer } from './map.js';
import { crew, READY, SIGNED, NO_CREW, LIMITS, publishProblem, suggestedRange, ownTime, recountedLap, parseLap } from './crew.js';
import { PLACE, PLACE_TYPES } from './community.js';
import { Tracks } from './tracks.js';
import { ride } from './ride.js';
import { lineLength, redraw, RunPhase } from './geo.js';
import { distanceLabel, lapLabel, changed } from './settings.js';

/** Zegar próby odświeżany co 0,1 s. */
function Running({ attempt }) { const [, tick] = useState(0); useEffect(() => { const t = setInterval(() => tick(n => n + 1), 100); return () => clearInterval(t); }, []); return lapLabel(attempt.runningMs()); }
export function AttemptPanel({ attempt: a, onEnd, onPlace }) {
  const timed = PLACE[a.place.type].timed;
  return html`<div class="row"><${PlaceBadge} type=${a.place.type} size=${34}/><b class="grow line title">${a.place.name}</b><${Btn} kind="tonal" icon="close" onClick=${onEnd}>Zakończ<//></div>
    ${timed && !a.over && html`<div class="row"><b class="huge accent grow">${a.phase === RunPhase.RUNNING ? html`<${Running} attempt=${a}/>` : lapLabel(0)}</b><div class="end"><div>Przejazdy: ${a.laps.length}</div>${a.best !== null && html`<div class="good">Najlepszy: ${lapLabel(a.best)}</div>`}</div></div>`}
    ${!a.over && html`<${Progress} value=${a.progress}/>`}${a.notice && html`<b class="soon">${a.notice}</b>`}
    ${a.over && html`${timed && html`<${LapList} attempt=${a}/>`}<${Btn} icon="star" class="wide" onClick=${onPlace}>Ranking i ocena<//>`}`;
}
const LapList = ({ attempt: a }) => html`<div>${a.laps.map((ms, i) => html`<div class="row lap"><span class="muted">${i + 1}.</span><b class=${`grow ${ms === a.best ? 'good' : ''}`}>${lapLabel(ms)}</b>${ms === a.best && html`<span class="good">${a.record ? 'Twój rekord' : 'najlepszy'}</span>`}</div>`)}<p class="small muted">GPS telefonu myli się zwykle o ułamki sekundy, czasem więcej.</p></div>`;
export const AttemptSummary = ({ attempt: a, onDismiss, onEnd, onPlace }) => html`<${Dialog} title="Zakończyć?" onDismiss=${onDismiss} actions=${html`<${Btn} kind="text" onClick=${onDismiss}>Jadę dalej<//><${Btn} onClick=${a.laps.length ? onPlace : onEnd}>${a.laps.length ? 'Zakończ i pokaż ranking' : 'Zakończ'}<//>`}>${a.laps.length ? html`<${LapList} attempt=${a}/>` : html`<p>Nie ma jeszcze zaliczonego przejazdu.</p>`}<//>`;
export function LimitDialog({ onDismiss, onStart }) {
  const [limit, set] = useState(LIMITS[0]);
  return html`<${Dialog} title="Jazda na czas" onDismiss=${onDismiss} actions=${html`<${Btn} kind="text" onClick=${onDismiss}>Anuluj<//><${Btn} onClick=${() => onStart(limit)}>Start<//>`}>
    ${LIMITS.map(l => html`<${Radio} on=${l === limit} onClick=${() => set(l)} label=${l.label}/>`)}<p class="small muted">Do rankingu trafia tylko Twój najlepszy czas. Ekran musi zostać włączony, a skróty nie zaliczają przejazdu.</p><//>`;
}

/** Suwak z dwoma uchwytami i przyciski do przycinania śladu. */
export function TrimControls({ count, range: [from, to], length, onRange }) {
  const last = count - 1, set = (a, b) => { if (b > a && a >= 0 && b <= last) onRange([a, b]); }, step = (label, icon, on, a, b) => html`<${IconBtn} label=${label} icon=${icon} disabled=${!on} onClick=${() => set(a, b)}/>`;
  return html`<p class="muted">Przytnij początek i koniec • ${distanceLabel(length)}</p>
    <div class="range" style=${{ '--a': from / last, '--b': to / last }}><i/><input type="range" aria-label="Początek śladu" min="0" max=${last} value=${from} onInput=${e => { const v = Math.min(+e.target.value, to - 1); e.target.value = v; set(v, to); }}/><input type="range" aria-label="Koniec śladu" min="0" max=${last} value=${to} onInput=${e => { const v = Math.max(+e.target.value, from + 1); e.target.value = v; set(from, v); }}/></div>
    <div class="row">Start${step('Start wcześniej', 'remove', from > 0, from - 1, to)}${step('Start później', 'add', from + 1 < to, from + 1, to)}<span class="grow"/>Koniec${step('Koniec wcześniej', 'remove', to - 1 > from, from, to - 1)}${step('Koniec później', 'add', to < last, from, to + 1)}</div>`;
}

const HELP = { climb: 'Zielony punkt to dół, czerwony to szczyt.', track: 'Koniec okrążenia ma wypaść przy starcie.', trial: 'Zielony punkt to start, czerwony to meta.', route: 'Ślad do przejechania dla ekipy.' };
/** Ślad, który użytkownik właśnie zamienia w miejsce ekipy. */
export function TraceEditor({ draft, accent, onClose, onPublished }) {
  useApp(); const [type, setType] = useState(draft.type), [name, setName] = useState(draft.record.name.slice(0, 60)), [note, setNote] = useState('');
  const full = useAsync(() => Tracks.points(draft.record.id), [draft.record.id], []), [picked, setPicked] = useState(null);
  const range = useMemo(() => picked || suggestedRange(full, type), [full, type, picked]), cut = useMemo(() => full.slice(range[0], range[1] + 1), [full, range]), length = useMemo(() => lineLength(cut), [cut]), whole = useMemo(() => [full], [full]);
  useEffect(() => { if (crew.state === READY) { crew.error = ''; changed(); } else crew.open(); }, []); useBack(() => { if (!crew.saving) onClose(); });
  const content = useMemo(() => ({ route: cut, nearby: whole, focus: full }), [cut, whole]), time = PLACE[type].timed && cut.length ? ownTime(cut, draft.record.status) : null, wrong = full.length ? publishProblem(type, cut, length) : null;
  const problem = crew.state === SIGNED ? 'Najpierw zaloguj się w Menu → Konto ekipy.' : crew.state === NO_CREW ? 'Najpierw dołącz do ekipy w Menu → Konto ekipy.' : crew.error && !crew.offline ? crew.error : wrong;
  return html`<div class="screen split"><${RouteMap} content=${content} fitRequest=${full.length ? 1 : 0} accent=${accent} class="grow"/><section class="panel editor"><div class="scroll">
    <b class="title">Nowe miejsce ze śladu</b><div class="chips">${PLACE_TYPES.filter(t => !t.spot).map(t => html`<${Chip} on=${t.id === type} onClick=${() => { setType(t.id); setPicked(null); }} icon=${html`<${PlaceBadge} type=${t.id} size=${22}/>`}>${t.label}<//>`)}</div>
    ${full.length > 2 && html`<${TrimControls} count=${full.length} range=${range} length=${length} onRange=${setPicked}/>`}<p class="small muted">${HELP[type]}</p>
    ${time !== null && html`<p class="good">Twój czas ${lapLabel(time)} trafi do rankingu.</p>`}<${Field} label="Nazwa" value=${name} onInput=${setName} max=${60}/>${type !== 'route' && html`<${Field} label="Opis (opcjonalnie)" value=${note} onInput=${setNote} max=${500} multi rows=${2}/>`}
    <p class="small muted">Ślad zostaje w zapisanych trasach. Do ekipy nie trafiają godziny ani prędkości.</p></div>
    ${problem && html`<p class="late">${problem}</p>`}${crew.saving && html`<${Progress}/>`}
    <div class="row two"><${Btn} kind="outline" disabled=${crew.saving} onClick=${onClose}>Anuluj<//><${Btn} disabled=${crew.saving || crew.state !== READY || !name.trim() || !full.length || !!wrong} onClick=${() => crew.publish(draft.record, type, name, note, range, onPublished)}>Udostępnij<//></div></section></div>`;
}

/** Poprawianie śladu miejsca: przycinanie i dorysowywanie palcem. */
export function TrackEditor({ place, accent, onClose, onSaved }) {
  useApp(); const [source, setSource] = useState(null), [shape, setShape] = useState({ points: [], range: [0, -1] }), [drawing, setDrawing] = useState(false), [undo, setUndo] = useState([]), [hint, setHint] = useState(''), [map, setMap] = useState(null);
  useEffect(() => { crew.error = ''; crew.trackSource(place).then(s => { if (s) { setSource(s); setShape({ points: s.points, range: s.range }); } }); }, [place.id]);
  useBack(() => { if (drawing) setDrawing(false); else if (!crew.busy) onClose(); });
  const cut = useMemo(() => shape.points.slice(shape.range[0], shape.range[1] + 1), [shape]), length = useMemo(() => lineLength(cut), [cut]), content = useMemo(() => ({ route: cut, nearby: source ? [source.points] : [], focus: source?.points }), [cut, source]);
  const draw = (stroke, reach) => {
    const r = redraw(cut, stroke, reach); setHint(r.problem || ''); if (!r.track) return;
    setUndo([...undo, shape]); setShape({ points: [...shape.points.slice(0, shape.range[0]), ...r.track, ...shape.points.slice(shape.range[1] + 1)], range: [shape.range[0], shape.range[0] + r.track.length - 1] });
  };
  const s = source, time = useMemo(() => s ? recountedLap(place, crew.userId, s, cut) : null, [s, cut]), wrong = s ? publishProblem(place.type, cut, length) : null, same = s && shape.range[0] === s.range[0] && shape.range[1] === s.range[1], problem = crew.error || wrong;
  return html`<div class="screen split"><div class="grow stack"><${RouteMap} content=${content} layer=${ride.layer} fitRequest=${s ? 1 : 0} accent=${accent} onMap=${setMap}/>${drawing && html`<${DrawLayer} map=${map} onStroke=${draw} accent=${accent}/>`}
    <div class="mapside"><${MapButton} icon="layers" label=${ride.layer === 'MAP' ? 'Pokaż zdjęcia satelitarne' : 'Pokaż mapę'} active=${ride.layer === 'SATELLITE'} onClick=${ride.toggleLayer}/><${MapButton} icon="add" label="Przybliż" onClick=${() => map?.zoomBy(1)}/><${MapButton} icon="remove" label="Oddal" onClick=${() => map?.zoomBy(-1)}/></div></div>
    <section class="panel editor"><b class="title">Popraw ślad: ${place.name}</b>
    ${s && html`${drawing ? html`<p class="muted">Narysuj palcem poprawny odcinek. Zacznij i skończ na śladzie, a kreska zastąpi fragment między tymi miejscami. Mapę przesuwasz dwoma palcami.</p>` : html`${shape.points.length > 2 && html`<${TrimControls} count=${shape.points.length} range=${shape.range} length=${length} onRange=${range => setShape({ ...shape, range })}/>`}
      <p class="small muted">${s.record ? 'Szara linia to całe Twoje nagranie, więc ślad można też wydłużyć.' : 'Nie ma tu pełnego nagrania tego śladu, więc początek i koniec można tylko skrócić.'}</p>`}
      <div class="row"><${Btn} kind="tonal" class="grow" icon=${drawing ? null : 'edit'} disabled=${crew.busy} onClick=${() => { setDrawing(!drawing); setHint(''); }}>${drawing ? 'Zakończ rysowanie' : 'Dorysuj ręcznie'}<//>${undo.length > 0 && html`<${Btn} kind="outline" disabled=${crew.busy} onClick=${() => { setShape(undo[undo.length - 1]); setUndo(undo.slice(0, -1)); setHint(''); }}>Cofnij kreskę<//>`}</div>
      ${hint && html`<p class="late">${hint}</p>`}${!drawing && time !== null && html`<p class="good">Twój czas po poprawce: ${lapLabel(time)}</p>`}${!drawing && place.laps.some(l => l.userId !== crew.userId || time === null) && html`<p class="small muted">Pozostałe czasy się nie zmienią. Poprawisz je ołówkiem w rankingu.</p>`}`}
    ${problem && html`<p class="late">${problem}</p>`}${(crew.busy || crew.fetching || !s && !crew.error) && html`<${Progress}/>`}
    ${!drawing && html`<div class="row two"><${Btn} kind="outline" disabled=${crew.busy} onClick=${onClose}>Anuluj<//><${Btn} disabled=${crew.busy || !s || !undo.length && same || !!wrong} onClick=${() => crew.fixTrack(place, s, cut, onSaved)}>Zapisz<//></div>`}</section></div>`;
}

/** Poprawienie albo usunięcie jednego wyniku z rankingu; ms to null, gdy miejsce nie mierzy czasu. */
export function ResultDialog({ place, userId, nick, ms, onDismiss }) {
  useApp(); const [text, setText] = useState(ms == null ? '' : `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`), [removing, setRemoving] = useState(false), time = parseLap(text);
  useEffect(() => { crew.error = ''; changed(); }, []);
  if (removing) return html`<${Confirm} title=${`Usunąć wynik: ${nick}?`} text=${`Wynik zniknie z rankingu „${place.name}” u całej ekipy. Nie da się tego cofnąć.`} onDismiss=${() => setRemoving(false)} onConfirm=${() => { setRemoving(false); crew.removeResult(place, userId, onDismiss); }}/>`;
  return html`<${Dialog} title=${`Wynik: ${nick}`} onDismiss=${onDismiss} actions=${html`<${Btn} kind="text" onClick=${onDismiss}>Anuluj<//>${ms != null && html`<${Btn} disabled=${crew.busy || time === null || time === ms} onClick=${() => crew.setLap(place, userId, time, onDismiss)}>Zapisz<//>`}`}>
    ${ms != null && html`<${Field} label="Czas (minuty:sekundy)" value=${text} onInput=${setText} max=${12} error=${time === null} hint="Np. 1:23,4"/>`}<${Btn} kind="text" danger disabled=${crew.busy} onClick=${() => setRemoving(true)}>Usuń wynik z rankingu<//>${crew.error && html`<p class="late">${crew.error}</p>`}<//>`;
}
export { Icon };
