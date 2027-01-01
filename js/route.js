// Ekran „Rejestruj trasę”: mapa, nagrywanie i nawigacja. Odpowiedniki: RouteScreen.kt i RouteScreen2.kt
import { html, useState, useEffect, useMemo, useBack, useAsync, Icon, Btn, IconBtn, MapButton, Field, Chip, Progress, Radio, Select, Switch, Dialog, Confirm, Sheet, PlaceBadge, EmptyState, Clock, pickFile, openLink, COLORS } from './ui.js';
import { RouteMap, DrawLayer, PointLayer, Compass, roadsUrl } from './map.js';
import { ride, PIN_RADIUS, warnShared } from './ride.js';
import { rideBase } from './rides.js';
import { Tracks } from './tracks.js';
import { gps, wake } from './sensors.js';
import { crew, LOADING, READY } from './crew.js';
import { PLACE, configured } from './community.js';
import { hiddenKinds, rideSpots, spotLayers, updateSpots } from './spots.js';
import { settings, OFF, changed, toast, kmLabel, distanceLabel, distanceUnit, distanceValue, speedUnit, speedValue } from './settings.js';
import { NavPhase, RouteGeometry, RunPhase, angleDifference, bearingTo, distanceMeters, lineLength, slackMeters, stopDistance, turnLabel } from './geo.js';
import { SpotSheet, LaneSheet, MapTools } from './places.js';
import { ShareButton, SharePill, ShareSheet, PeopleSheet, crewMarks, useCrewPeople, OnlineFaces } from './share.js';
import { AttemptPanel, AttemptSummary } from './trace.js';
import { routeLabel, stampText, FullscreenButton, LegendSheet, useFullscreen, useHeight } from './gta.js';

const NONE = [];
export const rideTime = ms => { const s = Math.floor(ms / 1000), two = v => String(v).padStart(2, '0'); return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`; };
const Elapsed = () => html`<${Clock} value=${() => ride.elapsed} format=${rideTime}/>`;
const speed = () => ride.fix ? speedValue(ride.fix.speed || 0) : '–';

/** Droga i szacowany czas do celu. */
const goalText = () => { const left = ride.toGoal, min = ride.minutesLeft; return left == null ? '' : `Do celu ${distanceLabel(left)}${min ? ` • ok. ${min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`}` : ''}`; };
/** Główny komunikat nawigacji. */
function navMessage() {
  const { nav, navStatus: s, heading } = ride; if (!s) return { icon: 'center', arrow: 0, title: 'Czekam na GPS', detail: routeLabel(nav.record) };
  const arrow = angleDifference(heading ?? 0, s.targetBearing);
  if (s.phase === NavPhase.APPROACH) return { icon: 'navigation', arrow, title: `Do trasy ${distanceLabel(s.targetDistance)}`, detail: `W linii prostej • ${goalText()}` };
  if (s.phase === NavPhase.OFF_ROUTE) return { icon: 'navigation', arrow, title: `Poza trasą • ${distanceLabel(s.targetDistance)}`, detail: `Strzałka wskazuje powrót • ${goalText()}`, warning: true };
  if (s.phase === NavPhase.FINISHED) return { icon: 'flag', arrow: 0, title: 'Koniec trasy', detail: routeLabel(nav.record) };
  const turn = s.turnDistance <= 500 ? s.turn : null;
  return { icon: 'navigation', arrow: turn?.angle ?? 0, title: turn ? `${turnLabel(turn.angle)} za ${distanceLabel(s.turnDistance)}` : 'Jedź śladem', detail: goalText() };
}
function pinMessage() {
  const { pin, fix, heading } = ride; if (!fix) return { icon: 'center', arrow: 0, title: 'Czekam na GPS', detail: pin.name };
  const d = distanceMeters(fix.pos, pin.pos); if (ride.pinReached && d <= PIN_RADIUS * 3) return { icon: 'flag', arrow: 0, title: 'Jesteś na miejscu', detail: pin.name };
  return { icon: 'navigation', arrow: angleDifference(heading ?? 0, bearingTo(fix.pos, pin.pos)), title: `Do celu ${distanceLabel(d)}`, detail: `${pin.name} • w linii prostej` };
}
/** Zapisana kopia śladu ekipy; druga linia w tym samym miejscu zamazałaby kreski. */
function sameTrail(a, b) {
  if (a.length < 2 || b.length < 2 || distanceMeters(a[0], b[0]) > 30 || distanceMeters(a[a.length - 1], b[b.length - 1]) > 30) return false;
  const line = new RouteGeometry(b); return Math.abs(new RouteGeometry(a).total - line.total) < line.total * .1 + 30 && a.every(p => { const m = line.match(p); return m && m.distance < 30; });
}

const NavBanner = ({ message: m }) => html`<section class=${`banner ${m.warning ? 'warning' : ''}`} aria-live="polite"><${Icon} name=${m.icon} rotate=${m.arrow} size=${48}/><div><b>${m.title}</b><span>${m.detail}</span></div></section>`;
function GpsStatus() {
  const f = ride.fix, [color, text] = gps.denied && !f ? ['late', 'Włącz lokalizację'] : !f ? ['soon', 'Szukam sygnału GPS…'] : f.accuracy > 30 ? ['soon', `Słaby sygnał GPS • ±${Math.round(f.accuracy)} m`] : ['good', `GPS • ±${Math.round(f.accuracy)} m`];
  return html`<button type="button" class="pill" onClick=${() => { if (gps.denied && !f) toast('Zgodę włączysz w Ustawieniach iPhone’a: Prywatność → Usługi lokalizacji', true); ride.center(); }}><i class=${`dot ${color}`}/>${text}</button>`;
}
const Stat = ({ value, label }) => html`<div class="stat"><b>${value}</b><small>${label}</small></div>`;
const PanelHead = ({ icon, badge, title, detail, good, close, onClose, onDelete }) => html`<div class="row">${badge ? html`<${PlaceBadge} type=${badge}/>` : icon && html`<${Icon} name=${icon} class="accent"/>`}<div class="grow clip"><b>${title}</b>${detail && html`<small class=${good ? 'good' : 'muted'}>${detail}</small>`}</div>${onDelete && html`<${IconBtn} icon="delete" size=${22} color=${COLORS.late} label="Usuń trasę" onClick=${onDelete}/>`}${onClose && html`<${IconBtn} icon="close" size=${20} color="#C9CDD2" label=${close} onClick=${onClose}/>`}</div>`;
const RecordingStats = ({ onRoutes }) => html`<div class="row"><i class=${`dot ${ride.paused ? 'soon' : 'late'}`}/><b class=${`grow ${ride.paused ? 'soon' : 'late'}`}>${ride.paused ? 'Wstrzymane' : 'Nagrywanie'}${ride.guided && html` • ${kmLabel(ride.trailDistance / 1000)} • <${Elapsed}/>`}</b>${!ride.guided && html`<${Btn} kind="text" icon="route" onClick=${onRoutes}>Trasy<//>`}</div>
  ${!ride.paused && wake.failed && html`<p class="small late">Ten telefon nie pozwolił zablokować wygaszania. Dotykaj ekranu albo wyłącz autoblokadę w Ustawieniach, bo po wygaszeniu ślad się urwie.</p>`}
  ${!ride.guided && html`<div class="stats"><${Stat} value=${distanceValue(ride.trailDistance / 1000)} label=${distanceUnit()}/><${Stat} value=${html`<${Elapsed}/>`} label="czas"/><${Stat} value=${speed()} label=${speedUnit()}/></div>`}`;
/** Jedyny pasek na pełnym ekranie: prędkość, droga do końca i nagrywanie. */
function FullscreenBar() {
  const left = ride.toGoal;
  return html`<div class="fullbar row"><b class="huge">${speed()}</b><span class="grow muted">${speedUnit()}</span>${ride.recordingId && html`<i class=${`dot ${ride.paused ? 'soon' : 'late'}`}/><b class="title"><${Elapsed}/></b>`}${left != null && html`<b class="big" aria-label="Do celu">${distanceLabel(left)}</b>`}</div>`;
}
const EndNav = () => html`<${Btn} kind="tonal" icon="close" onClick=${ride.stopNavigation}>Zakończ<//>`;
const DrawButton = ({ onDraw, children }) => html`<${Btn} kind="outline" class="wide" icon="edit" onClick=${onDraw}>${children}<//>`;
/** Dozwolone odchylenie od narysowanej linii, w procentach długości trasy. */
const SLACKS = [0, 1, 3, 5];
/** Rysowanie, a przy trasie z narysowanym odcinkiem także jej potwierdzenie dla planera. */
function DrawRow({ onDraw, label, short }) {
  const [asking, setAsking] = useState(false), [name, setName] = useState(''), [slack, setSlack] = useState(3), state = ride.confirmable, close = () => setAsking(false), save = () => { close(); ride.confirmRoute(name, slack).catch(() => toast('Nie udało się zapisać trasy', true)); };
  if (!state) return html`<${DrawButton} onDraw=${onDraw}>${label}<//>`;
  return html`<div class="row two"><${Btn} kind="outline" icon="edit" onClick=${onDraw}>${short}<//><${Btn} kind="outline" icon="check" disabled=${state === 'saved'} onClick=${() => { setName(''); setSlack(3); setAsking(true); }}>${state === 'saved' ? 'Potwierdzona' : 'Potwierdź'}<//></div>
    ${asking && html`<${Dialog} title="Zapisać jako potwierdzoną?" onDismiss=${close} actions=${html`<${Btn} kind="text" onClick=${close}>Anuluj<//><${Btn} onClick=${save}>Zapisz<//>`}><b class="accent">Potwierdzona do nawigowania • ${distanceLabel(lineLength(ride.route))}</b><p>Planer uzna cały jej przebieg za przejezdny, także w trybie „Legalnie”, i będzie nią sam prowadził. Potwierdź tylko drogę, którą da się przejechać i którą wolno Ci jeździć. Zostaje w tym telefonie, a usuniesz ją w „Trasy”.</p><b>Może odbiegać od kreski</b><div class="chips">${SLACKS.map(p => html`<${Chip} on=${p === slack} onClick=${() => setSlack(p)}>${p ? `${p}%` : 'Dokładnie'}<//>`)}</div><p class="small muted">${slack ? `Do ${distanceLabel(slackMeters(slack, lineLength(ride.route)))} od linii nawigacja uzna, że nadal jedziesz trasą, a po przejeździe poprawi linię według GPS.` : 'Zwykła dokładność, jak na drogach z mapy.'}</p><${Field} label="Nazwa (opcjonalnie)" value=${name} onInput=${setName} onEnter=${save}/><//>`}`;
}
function NavigationPanel({ onDraw }) {
  const { nav, navStatus: s, minutesLeft: min } = ride, total = nav.navigator.geometry.total;
  return html`<div class="row"><div class="grow clip"><b>${routeLabel(nav.record)}</b>${nav.reverse && html`<small class="muted">Kierunek odwrócony</small>`}</div><${EndNav}/></div><${Progress} value=${total > 0 ? (s?.along || 0) / total : 0}/>
    <div class="stats"><${Stat} value=${speed()} label=${speedUnit()}/><${Stat} value=${distanceLabel(ride.toGoal)} label="do celu"/>${min ? html`<${Stat} value=${min < 60 ? min : `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`} label=${min < 60 ? 'min do celu' : 'godz. do celu'}/>` : html`<${Stat} value=${distanceLabel(total)} label="cała trasa"/>`}</div><${DrawRow} onDraw=${onDraw} label="Zmień trasę kreską" short="Zmień"/>`;
}
const PinPanel = ({ pin, onDraw }) => html`<div class="row"><b class="grow clip">${pin.name}</b><${EndNav}/></div><div class="stats"><${Stat} value=${speed()} label=${speedUnit()}/><${Stat} value=${ride.fix ? distanceLabel(distanceMeters(ride.fix.pos, pin.pos)) : '–'} label="do celu"/><${Btn} kind="outline" onClick=${() => openLink(roadsUrl(pin.pos, pin.name))}>Drogami<//></div><${DrawButton} onDraw=${onDraw}>Narysuj drogę do celu<//>`;

/** Punkty pośrednie i rysowanie: podpowiedź, a po zmianach ich liczba i cofanie. */
function ViaRow({ onDraw }) {
  const drawn = ride.via.filter(s => s.length > 1).length, dots = ride.via.length - drawn, tap = ride.planning || ride.terrain;
  return html`${(tap || !ride.via.length) && html`<p class="small muted">${!tap ? 'Przytrzymaj mapę, aby dodać punkt, albo narysuj przebieg palcem.' : !ride.via.length ? 'Dotknij mapy, aby pojechać przez to miejsce, albo narysuj przebieg palcem.' : 'Dotknij mapy, aby dodać kolejne miejsce, albo punktu, aby go usunąć.'}</p>`}${ride.via.length > 0 && html`<div class="row"><span class="grow">${[dots && `Punkty pośrednie: ${dots}`, drawn && `Narysowane odcinki: ${drawn}`].filter(Boolean).join(' • ')}</span><${Btn} kind="text" onClick=${ride.undoVia}>Cofnij<//></div>`}<${DrawRow} onDraw=${onDraw} label="Rysuj na mapie" short="Rysuj"/>`;
}
/** Podgląd trasy terenowej przed ruszeniem; prosta linia zostaje jako wyjście awaryjne. */
function TerrainPanel({ onDraw }) {
  const target = ride.planning || ride.terrain.target, r = ride.terrain?.route, notes = r && [r.builtUpM >= 100 && `Przy zabudowie: ${distanceLabel(r.builtUpM)}`, r.offMapM >= 60 && `${ride.via.length ? 'Na przełaj' : 'Na przełaj, także między drzewami'}: ${distanceLabel(r.offMapM)}`].filter(Boolean).join(' • '), banned = r && distanceLabel(r.bannedM);
  return html`<${PanelHead} title=${target.name} close="Anuluj planowanie" onClose=${() => { ride.cancelPlan(); ride.center(); }}/><div class="row two"><${Chip} on=${ride.legalRoutes} onClick=${() => ride.chooseLegal(true)}>Legalnie<//><${Chip} on=${!ride.legalRoutes} onClick=${() => ride.chooseLegal(false)}>Dowolnie<//></div>
    ${ride.planning ? html`<p class="muted">Wyznaczam trasę w terenie…</p><${Progress}/>` : html`${r ? html`<b class="good">${distanceLabel(r.lengthM)} • drogi polne i leśne ${r.terrainShare}%</b>${notes && html`<p class="small muted">${notes}</p>`}
      ${r.crossesBarrier && html`<p class="late">Uwaga: odcinek na przełaj trafia na wodę, bagno, tory, płot lub skarpę. Szukaj przejazdu na miejscu.</p>`}
      ${r.bannedM >= 1 && html`<p class="late">${ride.legalRoutes ? `Uwaga: ${banned} bez prawa wjazdu (czerwone odcinki). ${ride.via.length ? 'Przejdź je pieszo albo narysuj inną drogę.' : 'Na mapie nie ma rozsądnego legalnego objazdu. Przejdź je pieszo albo narysuj własny.'}` : `Uwaga: ${banned} bez prawa wjazdu (zakaz albo las). Grozi mandat.`}</p>`}
      ${r.ownM >= 60 && html`<p class="small soon">Po śladach Twoich i ekipy, bez legalnej drogi na mapie: ${distanceLabel(r.ownM)}. Jedź tylko, jeśli masz tam prawo wjazdu.</p>`}
      ${ride.via.length > 0 && r.offMapM >= 60 && html`<p class="small soon">Przejazd przez czyjeś pole wymaga zgody właściciela.</p>`}<p class="small muted">Mapa nie zna wszystkich zakazów ani stromizn. Znaki i to, co widzisz w terenie, są ważniejsze.</p>` : html`<p class="soon">${ride.terrain.problem}</p>`}
      <${ViaRow} onDraw=${onDraw}/><div class="row two">${r ? html`<${Btn} icon="navigation" onClick=${ride.startPlan}>Jedź<//>` : html`<${Btn} onClick=${() => ride.planTo(target.pos, target.name, ride.via)}>Spróbuj ponownie<//>`}<${Btn} kind="outline" onClick=${() => ride.startPin(target.pos, target.name)}>Prosta linia<//></div>`}`;
}
/** Panel w trakcie rysowania; ma stałą wysokość, żeby mapa nie uciekała spod palca. */
function DrawPanel({ onDone, points, onPoints }) {
  const t = ride.terrain, lost = t && !t.route, set = on => { settings.snapRoads = on; }, line = settings.straightLine;
  return html`<div class="row two"><${Chip} on=${!points && !line} onClick=${() => { settings.straightLine = false; onPoints(false); }}>Kręta<//><${Chip} on=${!points && line} onClick=${() => { settings.straightLine = true; onPoints(false); }}>Prosta<//><${Chip} on=${points} onClick=${() => onPoints(true)}>Punkty<//></div><p class=${`line ${lost ? 'soon' : 'good'}`}>${ride.snapping ? 'Dopasowuję kreskę do dróg…' : ride.planning ? 'Wyznaczam trasę…' : ride.guided ? goalText() || 'Czekam na sygnał GPS' : t?.route ? `Cała trasa: ${distanceLabel(t.route.lengthM)}` : t?.problem || (ride.editing ? `Poprawiasz: ${routeLabel(ride.editing)} • ${distanceLabel(lineLength(ride.loadedPoints))}` : ride.planTarget ? 'Trasa pobiegnie po kresce.' : 'Cel będzie na końcu kreski.')}</p>${points ? html`<p class="small muted three">${ride.editable || ride.planning || ride.snapping ? 'Przeciągnij punkt, aby przesunąć trasę. Dotknij go, aby usunąć i wyprostować ten kawałek. Przybliż mapę, aby zobaczyć więcej punktów.' : 'Najpierw narysuj trasę.'}</p>` : line ? html`<div class="row two"><${Chip} on=${settings.alignLine} onClick=${() => { settings.alignLine = true; }}>Układaj do obiektów<//><${Chip} on=${!settings.alignLine} onClick=${() => { settings.alignLine = false; }}>Dowolny kąt<//></div><p class="small muted three">${settings.alignLine && ride.guideNote || (settings.alignLine ? 'Przeciągnij od miejsca do miejsca. Linia ułoży się wzdłuż drogi, pola, lasu lub wody albo prostopadle. Mapę przesuwasz dwoma palcami.' : 'Przeciągnij od miejsca do miejsca, a linia pobiegnie prosto. Następną zacznij na jej końcu. Mapę przesuwasz dwoma palcami.')}</p>` : html`<div class="row two"><${Chip} on=${settings.snapRoads} onClick=${() => set(true)}>Przyklejaj<//><${Chip} on=${!settings.snapRoads} onClick=${() => set(false)}>Dokładnie po kresce<//></div><p class="small muted three">${ride.editing ? 'Kreska zastąpi fragment trasy między swoim początkiem a końcem' : 'Kreska na trasie zastępuje jej fragment, a resztę dołączy planer'}${settings.snapRoads ? '. Przyklei się do dróg oraz skraju pól i lasów.' : '.'} Mapę przesuwasz dwoma palcami.</p>`}
    <div class="row two"><${Btn} kind="outline" disabled=${!ride.canUndoVia || ride.snapping} onClick=${ride.undoStroke}>Cofnij<//><${Btn} onClick=${onDone}>Gotowe<//></div>`;
}
const DRAFT_HINTS = { climb: 'Ustaw się na dole, włącz nagrywanie i zatrzymaj je na szczycie.', track: 'Włącz przed linią startu i przejedź pełne okrążenie, aż miniesz start.', trial: 'Włącz na starcie i zatrzymaj za metą.' };
/** Podpowiedź przed nagraniem nowego miejsca i w jego trakcie. */
const DraftPanel = () => html`<${PanelHead} badge=${ride.draft} title=${`Nowe miejsce: ${PLACE[ride.draft].label}`} detail=${DRAFT_HINTS[ride.draft] || 'Nagraj przejazd. Początek i koniec przytniesz później.'} close="Zrezygnuj z nowego miejsca" onClose=${ride.recordingId ? null : () => ride.setDraft(null)}/>`;
const awayText = d => d < 25 ? 'jesteś na trasie' : `${distanceLabel(d)} od Ciebie`;
/** Szlak ekipy dotknięty na mapie. */
function TrailPanel({ trail, onClose, onDetails }) {
  const type = PLACE[trail.place.type], challenge = crew.userId && !crew.guest && (type.timed || type.id === 'climb');
  const line = useMemo(() => new RouteGeometry(trail.line), [trail]), own = useMemo(() => ride.nearby.find(n => sameTrail(n.points, trail.line)), [trail, ride.nearby]), m = ride.fix && line.match(ride.fix.pos), p = trail.place;
  return html`<${PanelHead} badge=${p.type} title=${p.name} detail=${[PLACE[p.type].label, distanceLabel(line.total), m && awayText(m.distance)].filter(Boolean).join(' • ')} close="Odznacz szlak" onClose=${onClose}/>
    ${challenge && html`<${Btn} class="wide" icon=${type.timed ? 'timer' : 'flag'} onClick=${() => ride.startRun(crew.userId, trail)}>${type.timed ? 'Jedź i startuj' : 'Jedź spróbować'}<//>`}
    <div class="row two">${own ? html`<${Btn} icon="navigation" onClick=${() => ride.join(own)}>Dołącz do trasy<//>` : html`<${Btn} icon="navigation" onClick=${() => ride.planTo(p.start, p.name)}>Prowadź na start<//>`}<${Btn} kind="outline" onClick=${onDetails}>Szczegóły<//></div>`;
}
/** Wczytana trasa albo podpowiedź, jak ją wybrać; aplikacja sama niczego nie podstawia. */
function RoutePanel({ onDraw, onPlan }) {
  const [deleting, setDeleting] = useState(null), r = ride.loaded, near = r && ride.nearby.find(n => n.record.id === r.id);
  if (!r) return html`<${PanelHead} icon="route" title="Wyznacz trasę" detail="Przytrzymaj mapę, aby wskazać cel, dotknij szlaku albo narysuj trasę."/><${DrawButton} onDraw=${onDraw}>Narysuj trasę palcem<//>`;
  return html`<${PanelHead} icon="route" title=${routeLabel(r)} detail=${[kmLabel(r.distanceKm), near && awayText(near.distance)].filter(Boolean).join(' • ')} good=${!!near} close="Schowaj trasę" onClose=${ride.unload} onDelete=${() => setDeleting(r)}/>
    <div class="row two">${near && html`<${Btn} icon="navigation" onClick=${() => ride.join(near)}>Dołącz do trasy<//>`}<${Btn} kind="outline" icon=${near ? null : 'navigation'} onClick=${() => onPlan(r)}>${near ? 'Opcje nawigacji' : 'Nawiguj'}<//></div>${r.status === 'planned' && html`<${ViaRow} onDraw=${onDraw}/>`}${r.status === 'confirmed' && html`<${DrawButton} onDraw=${onDraw}>Popraw kreską<//>`}${deleting && html`<${DeleteRoute} record=${deleting} onDismiss=${() => setDeleting(null)}/>`}`;
}
const DeleteRoute = ({ record: r, onDismiss }) => html`<${Confirm} title="Usunąć trasę?" text=${`„${routeLabel(r)}” i jej punkty zostaną trwale usunięte.`} onDismiss=${onDismiss} onConfirm=${() => { onDismiss(); ride.delete(r.id); }}/>`;
const ActionRow = ({ onStop, onPoi, onRoutes }) => !ride.recordingId
  ? html`<div class="row two tall"><${Btn} kind=${!ride.guided && !ride.loaded ? 'fill' : 'tonal'} icon="record" disabled=${ride.starting} onClick=${ride.record}>${ride.starting ? 'Czekam na GPS…' : 'Nagrywaj'}<//><${Btn} kind="outline" icon="route" onClick=${onRoutes}>Trasy (${ride.saved.length})<//></div>`
  : html`<div class="row tall"><${Btn} class="grow" icon=${ride.paused ? 'play' : 'pause'} onClick=${() => ride.paused ? ride.resume() : ride.pause()}>${ride.paused ? 'Wznów' : 'Pauza'}<//><${Btn} class="grow" danger icon="stop" onClick=${onStop}>Stop<//><${IconBtn} class="tonal" icon="add_location" label="Dodaj punkt na trasie" onClick=${onPoi}/></div>`;

function RouteCard({ record: r, onNavigate, onShow, onRename, onDelete, onShare }) {
  const [menu, setMenu] = useState(false), near = ride.nearby.find(n => n.record.id === r.id), source = { imported: 'import', planned: 'wyznaczona', recovered: 'odzyskana', confirmed: 'potwierdzona do nawigowania' }[r.status] || stampText(r.started).slice(0, 10), item = (icon, text, f, danger) => html`<${Btn} kind="text" danger=${danger} icon=${icon} onClick=${() => { setMenu(false); f(); }}>${text}<//>`;
  return html`<div class=${`card ${ride.loaded?.id === r.id ? 'selected' : ''}`}><div class="row"><div class="grow"><b>${routeLabel(r)}</b><small class="muted">${[kmLabel(r.distanceKm), r.durationMs > 0 && rideTime(r.durationMs), source].filter(Boolean).join(' • ')}</small>${near && html`<small class="good">W pobliżu • ${distanceLabel(near.distance)}</small>`}</div><${IconBtn} icon="more" label=${`Więcej: ${routeLabel(r)}`} onClick=${() => setMenu(!menu)}/></div>
    ${menu && html`<div class="menu">${item('edit', 'Zmień nazwę', onRename)}${item('upload', 'Eksportuj GPX', () => ride.export(r.id))}${onShare && item('pin', 'Udostępnij ekipie', onShare)}${item('delete', 'Usuń', onDelete, true)}</div>`}
    <div class="row two"><${Btn} icon="navigation" onClick=${onNavigate}>Nawiguj<//><${Btn} kind="outline" onClick=${onShow}>Pokaż na mapie<//></div></div>`;
}
function RoutesSheet({ onShare, onNavigate, onShow, onDismiss }) {
  const [renaming, setRenaming] = useState(null), [deleting, setDeleting] = useState(null), place = r => { const i = ride.nearby.findIndex(n => n.record.id === r.id); return i < 0 ? 99 : i; }, sorted = ride.saved.map((r, i) => [place(r), i, r]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(a => a[2]);
  return html`<${Sheet} onDismiss=${onDismiss} label="Zapisane trasy"><div class="row"><b class="big grow">Zapisane trasy</b><${Btn} kind="text" icon="download" disabled=${ride.importing} onClick=${() => pickFile('', ride.import)}>${ride.importing ? 'Importuję…' : 'Importuj'}<//></div>
    ${!sorted.length && html`<${EmptyState} icon="route" title="Brak zapisanych tras" detail="Nagraj przejazd albo zaimportuj plik GPX / JSONL."/>`}${sorted.map(r => html`<${RouteCard} key=${r.id} record=${r} onNavigate=${() => onNavigate(r)} onShow=${() => onShow(r)} onRename=${() => setRenaming(r)} onDelete=${() => setDeleting(r)} onShare=${configured ? () => onShare(r) : null}/>`)}<//>
    ${renaming && html`<${NameDialog} initial=${renaming.name} onDismiss=${() => setRenaming(null)} onSave=${n => { ride.rename(renaming.id, n); setRenaming(null); }}/>`}${deleting && html`<${DeleteRoute} record=${deleting} onDismiss=${() => setDeleting(null)}/>`}`;
}
function NameDialog({ initial, onDismiss, onSave }) { const [name, setName] = useState(initial || ''); return html`<${Dialog} title="Nazwa trasy" onDismiss=${onDismiss} actions=${html`<${Btn} kind="text" onClick=${onDismiss}>Anuluj<//><${Btn} kind="text" onClick=${() => onSave(name)}>Zapisz<//>`}><${Field} label="Nazwa" value=${name} onInput=${setName} onEnter=${() => onSave(name)}/><//>`; }
function NavigationDialog({ record, onDismiss, onStart }) {
  const points = useAsync(() => ride.pointsOf(record.id), [record.id], null), [turned, setTurned] = useState(null), [fromStart, setStart] = useState(false), [byRoads, setRoads] = useState(true);
  const reverse = turned ?? (points ? ride.suggestReverse(points) : false), ordered = useMemo(() => !points ? NONE : reverse ? [...points].reverse() : points, [points, reverse]), detail = start => { const d = ride.distanceTo(ordered, start); return d == null ? 'Czekam na GPS' : `${distanceLabel(d)} w linii prostej`; };
  return html`<${Dialog} title="Nawigacja" onDismiss=${onDismiss} actions=${html`<${Btn} kind="text" onClick=${onDismiss}>Anuluj<//><${Btn} disabled=${!points} onClick=${() => onStart(reverse, fromStart, byRoads)}>Start<//>`}><b class="accent">${routeLabel(record)}</b>
    <${Radio} on=${!fromStart} onClick=${() => setStart(false)} label="Dołącz w najbliższym punkcie" detail=${detail(false)}/><${Radio} on=${fromStart} onClick=${() => setStart(true)} label="Zacznij od początku trasy" detail=${detail(true)}/><${Switch} label="Odwróć kierunek" on=${reverse} onChange=${setTurned}/>
    <${Switch} label="Dojazd do śladu drogami" detail="Planer wyznaczy drogę do śladu; bez tego strzałka prowadzi w linii prostej" on=${byRoads} onChange=${setRoads}/><//>`;
}
/** Nagranie trwa, dopóki użytkownik nie zapisze go lub nie odrzuci, więc przypadkowe „Stop” niczego nie psuje. */
function FinishDialog({ onSaved, onDismiss }) {
  const [name, setName] = useState(''), [discard, setDiscard] = useState(false), [keep, setKeep] = useState(true), [busy, setBusy] = useState(false), sharing = ride.sharing && !crew.guest, [closed, setClosed] = useState(undefined);
  useEffect(() => { let live = true; if (sharing) Tracks.points(ride.recordingId).then(ride.closedMeters).catch(() => null).then(m => { if (live) setClosed(m); }); return () => { live = false; }; }, []);
  const save = async () => { setBusy(true); const id = await ride.stopRecording(); onDismiss(); if (!id) return; if (sharing && closed === undefined) Tracks.points(id).then(ride.closedMeters).then(warnShared, () => { }); if (name.trim()) await ride.rename(id, name); toast('Trasa zapisana'); onSaved(id); };
  if (discard) return html`<${Dialog} key="d" title="Odrzucić nagranie?" onDismiss=${() => setDiscard(false)} actions=${html`<${Btn} kind="text" onClick=${() => setDiscard(false)}>Wróć<//><${Btn} kind="text" danger disabled=${busy} onClick=${async () => { setBusy(true); const id = await ride.stopRecording(keep); onDismiss(); if (id) ride.delete(id); }}>Odrzuć<//>`}><p>Ślad tego przejazdu zostanie trwale usunięty.</p>${settings.mthMode !== OFF && html`<${Switch} label="Zachowaj czas do mth" detail="Wyłącz, jeśli to nie była jazda motocyklem" on=${keep} onChange=${setKeep}/>`}<//>`;
  return html`<${Dialog} key="s" title="Zakończyć przejazd?" onDismiss=${onDismiss} actions=${html`<${Btn} kind="text" onClick=${onDismiss}>Jadę dalej<//><${Btn} disabled=${busy} onClick=${save}>Zapisz<//>`}><b class="title accent">${kmLabel(ride.trailDistance / 1000)} • <${Elapsed}/></b><${Field} label="Nazwa trasy (opcjonalnie)" value=${name} onInput=${setName}/>${sharing && html`<p class=${`small ${closed > 0 ? 'late' : 'muted'}`}>${closed > 0 ? `Uwaga: ok. ${distanceLabel(closed)} tego przejazdu biegnie możliwie bez prawa wjazdu (zakaz, las albo rezerwat). Po zapisaniu jego przebieg trafi do wspólnej bazy ekipy.` : `Po zapisaniu przebieg trafi do wspólnej bazy ekipy.${closed === undefined ? ' Sprawdzam, czy wolno tam wjeżdżać…' : closed === null ? ' Nie udało się sprawdzić, czy wolno tam wjeżdżać.' : ''}`}</p>`}<div><${Btn} kind="text" danger icon="delete" onClick=${() => setDiscard(true)}>Odrzuć nagranie<//></div><//>`;
}
/** Jednorazowa informacja, zanim cokolwiek trafi do wspólnej bazy. */
function ShareNotice() {
  const [later, setLater] = useState(false); if (later || !rideBase.on || rideBase.told || crew.state !== READY || crew.guest || ride.guided || ride.recordingId) return null;
  return html`<${Dialog} title="Wspólna baza tras" onDismiss=${() => setLater(true)} actions=${html`<${Btn} kind="text" onClick=${() => rideBase.setOn(false)}>Wyłącz<//><${Btn} onClick=${() => rideBase.accept()}>Zostaw włączoną<//>`}>
    <p>Planer korzysta z dróg przejechanych przez ekipę, a przebieg Twoich nowych jazd dokłada do bazy.</p><p class="small muted">Ekipa nie zobaczy nicku, dat ani 200 m wokół początku i końca jazdy. Jeśli w połowie jazdy mijasz dom, ten odcinek będzie widoczny. Wcześniejsze jazdy nie są wysyłane. Zmienisz to w Ustawieniach, w części „Mapa i jazda”.</p><//>`;
}
const POI_TYPES = ['Podjazd', 'Błoto', 'Wąwozy', 'Awaria / naprawa', 'Punkt widokowy', 'Tankowanie', 'Odpoczynek', 'Postój'].map(t => ({ id: t, label: t }));
function PoiDialog({ onDismiss, onSave }) {
  const [type, setType] = useState('Postój'), [title, setTitle] = useState(''), [note, setNote] = useState('');
  return html`<${Dialog} title="Dodaj punkt na trasie" onDismiss=${onDismiss} actions=${html`<${Btn} kind="text" onClick=${onDismiss}>Anuluj<//><${Btn} kind="text" onClick=${() => onSave(type, title, note)}>Zapisz punkt<//>`}><${Select} label="Typ" value=${type} options=${POI_TYPES} onChange=${setType}/><${Field} label="Tytuł" value=${title} onInput=${setTitle}/><${Field} label="Krótka notatka" value=${note} onInput=${setNote}/><//>`;
}
/** Czarny ekran w kieszeni: blokada wygaszania trwa, a wyświetlacz OLED prawie nie zużywa baterii. */
const DarkScreen = ({ onDismiss }) => { useBack(onDismiss); return html`<div class="dark" role="button" aria-label="Dotknij dwa razy, aby wrócić" onDblClick=${onDismiss}><b><${Elapsed}/></b><span>${kmLabel(ride.trailDistance / 1000)}${ride.paused && ' • wstrzymane'}</span><small>Dotknij dwa razy, aby wrócić</small></div>`; };

export function RouteScreen({ accent, mth, onGta, onPublish }) {
  const [map, setMap] = useState(null), [open, setOpen] = useState(null), [plan, setPlan] = useState(null), [laneId, setLane] = useState(null), [target, setTarget] = useState(null), [spot, setSpot] = useState(null), [pickedId, setPicked] = useState(null), [dark, setDark] = useState(false);
  const [topRef, top] = useHeight(), [bottomRef, bottom] = useHeight(), { nav, pin, attempt, drawing } = ride, setDrawing = ride.setDrawing, full = ride.fullscreen, bare = full && !(ride.guided && settings.fullHints), hidden = hiddenKinds(), hiddenKey = [...hidden].sort().join(), close = () => setOpen(null);
  useEffect(() => { ride.resumeView(); if (crew.state === LOADING) crew.open(); }, []);
  useEffect(() => { updateSpots(ride.fix?.pos ?? null, hidden); });
  useEffect(() => { let live = true; crew.trails(crew.places.filter(p => !hidden.has(p.type))).then(t => { if (live) { ride.crewTrails = t; changed(); } }); return () => { live = false; }; }, [crew.places, crew.tracksReady, hiddenKey]);
  const spots = useMemo(() => rideSpots(hidden, crew.places), [spotLayers.mxtrack, spotLayers.lodge, spotLayers.peak, crew.places, hiddenKey]);
  const idle = !ride.guided && !ride.planning && !ride.terrain && !ride.draft, picked = idle && !ride.loaded ? ride.crewTrails.find(t => t.place.id === pickedId) : null;
  useEffect(() => { if (!idle || ride.loaded) setPicked(null); }, [idle, ride.loaded?.id]);
  const pick = line => { if (!idle || drawing) return; const t = ride.crewTrails.find(t => t.line === line); if (t) { ride.unload(); setPicked(t.place.id); } else { const n = ride.nearby.find(n => n.points === line); if (n) ride.show(n.record); } };
  const planned = ride.planTarget, canDraw = !attempt && !ride.draft; useEffect(() => { if (!canDraw) setDrawing(false); }, [canDraw]); useEffect(() => () => setDrawing(false), []);
  const [points, setPoints] = useState(false), editable = drawing && points ? ride.editable : null; useEffect(() => { if (!drawing) setPoints(false); }, [drawing]);
  const aligning = drawing && !points && !full && settings.straightLine && settings.alignLine;
  useEffect(() => { if (!aligning || !map) return; const m = map.map, load = () => { const b = m.getBounds(); ride.loadGuides([b.getSouth(), b.getWest(), b.getNorth(), b.getEast()]); }; load(); m.on('moveend', load); return () => m.off('moveend', load); }, [aligning, map, ride.editing?.id]);
  const draw = () => setDrawing(true), turn = ride.follow && ride.heading != null ? ride.turnMap : null; useFullscreen(); useBack(() => setDrawing(false), drawing);
  const pois = useMemo(() => [...ride.loadedPois, ...ride.recordingPois], [ride.loadedPois, ride.recordingPois]);
  const trails = useMemo(() => [...ride.crewTrails.filter(t => t !== picked).map(t => t.line), ...(ride.guided ? [] : ride.nearbyLines.filter(own => !ride.crewTrails.some(t => sameTrail(own, t.line))))], [ride.nearbyLines, ride.crewTrails, ride.guided, picked]);
  // Potwierdzone trasy mają własny kolor, więc nie rysujemy ich drugi raz jako tras obok.
  const quiet = useMemo(() => ride.nearby.filter(n => n.record.status === 'confirmed').map(n => n.points), [ride.nearby]);
  const people = crewMarks(useCrewPeople()), [together, setNear] = useState(null);
  const s = ride.navStatus, approach = s && (s.phase === NavPhase.APPROACH || s.phase === NavPhase.OFF_ROUTE) ? s.target : pin?.pos ?? (attempt && !attempt.over && (attempt.phase === RunPhase.TO_START || attempt.missed != null) ? attempt.tracker?.target : null);
  const openPlace = id => { crew.openPlace = id; onGta(); }, planning = ride.planning || ride.terrain, viaAt = p => ride.guided ? null : ride.via.map(v => [stopDistance(v, p), v]).sort((a, b) => a[0] - b[0]).filter(a => a[0] <= 28 * metersPerPixel(map, p))[0]?.[1], goal = planned ?? ride.detourTarget, near = target && goal ? viaAt(target) : null, lane = crew.lanes.find(l => l.id === laneId), untarget = () => setTarget(null);
  // Po wybraniu celu dotknięcie wskazuje drogę; w czasie jazdy nie robi nic, żeby przypadkowe nie zmieniło trasy.
  const onPoint = drawing ? null : planning ? p => viaAt(p) ? setTarget(p) : ride.guideThrough(p) : ride.guided ? () => { } : null;
  return html`<div class=${`screen stack ${settings.sunMode ? 'sun' : ''}`}><${RouteMap} content=${{ route: picked?.line || ride.route, trail: ride.trail, nearby: trails, nearbyAccent: true, lanes: settings.crewLanes ? ride.lanes : NONE, allowed: ride.allowed, ridden: ride.ridden, approved: ride.approved, quiet, routeApproved: !picked && !!ride.editing, closed: ride.guided ? NONE : ride.terrain?.route?.closed, pois, via: ride.via, position: ride.fix?.pos, heading: ride.heading, approach, navigating: ride.guided, people, bold: settings.sunMode, pin: pin?.pos ?? planned?.pos, spots }}
      follow=${ride.follow} layer=${ride.layer} centerRequest=${ride.centerRequest} fitRequest=${ride.fitRequest} top=${bare ? 0 : top} bottom=${bare ? 0 : bottom} speed=${settings.speedZoom ? ride.fix?.speed || 0 : null} zoomOffset=${ride.zoomOffset} tilt=${settings.nav3d} north=${settings.northUp} extras accent=${accent} onMap=${setMap}
      onPoint=${onPoint} onLongPress=${p => { if ((!ride.guided || ride.detourTarget) && !drawing) setTarget(p); }} onSpot=${s => { if (!drawing) setSpot(s); }} onLane=${l => { if (!ride.guided && !drawing) setLane(l.id); }} onTrail=${pick} onPeople=${ids => { if (!drawing) setNear(ids); }} onManualMove=${() => ride.setFollow(false)}/>
    ${drawing && !full && (!points ? html`<${DrawLayer} map=${map} accent=${accent} rule=${settings.straightLine ? ride.straight : null} onStroke=${ride.guideAlong}/>` : editable && html`<${PointLayer} map=${map} accent=${accent} edit=${editable} onChange=${ride.applyLine}/>`)}
    ${bare ? html`${ride.toGoal != null && html`<div class="goalpill pill">${goalText()}</div>`}<div class="mapcorner"><${Compass} map=${map} onTurn=${turn}/>${!ride.follow && html`<${MapButton} icon="center" label="Śledź moją pozycję" onClick=${ride.center}/>`}<${FullscreenButton}/></div><div class="sharecorner"><${SharePill}/></div>` : html`<div class="overlay"><div ref=${topRef}>${nav ? html`<${NavBanner} message=${navMessage()}/>` : pin ? html`<${NavBanner} message=${pinMessage()}/>` : attempt ? html`<${NavBanner} message=${attempt.message(ride.fix, ride.heading)}/>` : html`<${GpsStatus}/>`}<${SharePill}/></div>
      <div class="maptools"><${FullscreenButton}/><${MapButton} icon="tune" label="Legenda mapy" onClick=${() => setOpen('legend')}/>${full ? html`<${Compass} map=${map} onTurn=${turn}/><${MapButton} icon="add" label="Przybliż" onClick=${() => map?.zoomBy(1)}/><${MapButton} icon="remove" label="Oddal" onClick=${() => map?.zoomBy(-1)}/>` : html`<${MapTools} map=${map} onTurn=${turn}/>`}${(!full || !ride.follow) && html`<${MapButton} icon="center" label="Śledź moją pozycję" active=${ride.follow} onClick=${ride.center}/>`}${!full && html`<${ShareButton} onClick=${() => setOpen('share')}/>`}${!full && ride.recordingId && html`<${MapButton} label="Przyciemnij ekran podczas nagrywania" onClick=${() => setDark(true)}><i class="moon"/><//>`}</div>
      ${!drawing && html`<${OnlineFaces} onPerson=${p => setNear([p.id])} onAll=${() => setOpen('share')}/>`}
      <div ref=${bottomRef}>${full ? html`<${FullscreenBar}/>` : html`<section class="panel half">${drawing ? html`<${DrawPanel} points=${points} onPoints=${setPoints} onDone=${() => setDrawing(false)}/>` : html`
        ${nav ? html`<${NavigationPanel} onDraw=${draw}/>` : pin ? html`<${PinPanel} pin=${pin} onDraw=${draw}/>` : attempt ? html`<${AttemptPanel} attempt=${attempt} onEnd=${() => attempt.over ? ride.stopNavigation() : setOpen('end')} onPlace=${() => { ride.stopNavigation(); openPlace(attempt.place.id); }}/>` : planning ? html`<${TerrainPanel} onDraw=${draw}/>` : ride.draft ? html`<${DraftPanel}/>` : picked ? html`<${TrailPanel} trail=${picked} onClose=${() => setPicked(null)} onDetails=${() => openPlace(picked.place.id)}/>` : html`<${RoutePanel} onDraw=${draw} onPlan=${setPlan}/>`}
        ${ride.recordingId && html`<${RecordingStats} onRoutes=${() => setOpen('routes')}/>`}${(!attempt || attempt.auto) && !planning && html`<${ActionRow} onStop=${() => setOpen('finish')} onPoi=${() => setOpen('poi')} onRoutes=${() => setOpen('routes')}/>`}
        ${!ride.recordingId && idle && html`<${Btn} kind="tonal" class="wide" icon="climb" onClick=${onGta}>GTA MODE • mapa ekipy<//>`}`}</section>`}</div></div>`}
    ${dark && ride.recordingId && html`<${DarkScreen} onDismiss=${() => setDark(false)}/>`}
    ${!drawing && html`<${ShareNotice}/>`}
    ${open === 'legend' && html`<${LegendSheet} hidden=${hidden} riding onDismiss=${close}/>`}
    ${open === 'share' && html`<${ShareSheet} onDismiss=${close} onPerson=${p => { close(); setNear([p.id]); }}/>`}${together && html`<${PeopleSheet} ids=${together} onPick=${setNear} onDismiss=${() => setNear(null)} onGuide=${p => { setNear(null); if (ride.fix) ride.planTo(p.pos, p.nick); else toast('Czekam na sygnał GPS'); }}/>`}
    ${open === 'routes' && html`<${RoutesSheet} onDismiss=${close} onShare=${r => { close(); onPublish(r, 'route'); }} onNavigate=${r => { close(); setPlan(r); }} onShow=${r => { close(); ride.show(r); }}/>`}
    ${plan && html`<${NavigationDialog} record=${plan} onDismiss=${() => setPlan(null)} onStart=${(rev, first, roads) => { setPlan(null); roads ? ride.navigateTo(plan, rev, first) : ride.startNavigation(plan, rev, first); }}/>`}
    ${spot && html`<${SpotSheet} spot=${spot} onDismiss=${() => setSpot(null)} onGuide=${() => { setSpot(null); ride.planTo(spot.pos, spot.name); }}/>`}${lane && html`<${LaneSheet} lane=${lane} legal=${ride.legalRoutes} onDismiss=${() => setLane(null)} onGuide=${() => { setLane(null); ride.planLane(lane); }}/>`}
    ${target && goal && html`<${Sheet} onDismiss=${untarget} label="Wybrane miejsce"><b class="big">${near ? near.length > 1 ? 'Narysowany odcinek' : 'Punkt pośredni' : 'Wybrane miejsce'}</b>${near ? html`<${Btn} class="wide" icon="delete" onClick=${() => { untarget(); ride.dropVia(near); }}>${near.length > 1 ? 'Usuń odcinek z trasy' : 'Usuń punkt z trasy'}<//>` : html`<${Btn} class="wide" icon="route" onClick=${() => { untarget(); ride.guideThrough(target); }}>Prowadź przez to miejsce<//><p class="small muted">Cel zostaje: ${goal.name}. Na drodze trasa pojedzie tą drogą, a poza nią na przełaj do punktu i dalej do następnej drogi.</p>`}<${Btn} kind="outline" class="wide" icon="pin" onClick=${() => { untarget(); ride.planTo(target, 'Wybrany punkt'); }}>Ustaw tu nowy cel<//><//>`}
    ${target && !goal && !ride.guided && html`<${Confirm} title="Prowadzić do tego punktu?" text=${(ride.fix ? `${distanceLabel(distanceMeters(ride.fix.pos, target))} w linii prostej. ` : '') + 'Aplikacja wyznaczy trasę drogami polnymi i leśnymi, z dala od zabudowy.'} yes="Prowadź" safe onDismiss=${untarget} onConfirm=${() => { untarget(); ride.planTo(target, 'Wybrany punkt'); }}/>`}
    ${open === 'finish' && html`<${FinishDialog} onDismiss=${close} onSaved=${id => { const type = ride.draft; if (type) { ride.setDraft(null); ride.openSaved(id, r => onPublish(r, type)); } }}/>`}${open === 'end' && attempt && html`<${AttemptSummary} attempt=${attempt} onDismiss=${close} onEnd=${() => { close(); ride.stopNavigation(); }} onPlace=${() => { close(); ride.stopNavigation(); openPlace(attempt.place.id); }}/>`}
    ${open === 'poi' && html`<${PoiDialog} onDismiss=${close} onSave=${(type, title, note) => { close(); ride.addPoi(type, title, note, mth); }}/>`}</div>`;
}
/** Skala mapy w miejscu dotknięcia; kafelki MapLibre mają 512 px. */
const metersPerPixel = (map, p) => 78271.5 * Math.cos(p.lat * Math.PI / 180) / 2 ** (map?.map.getZoom() ?? 14);
