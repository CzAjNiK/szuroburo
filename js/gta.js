// Mapa ekipy „GTA MODE”. Odpowiednik: GtaScreen.kt
import { html, useState, useEffect, useMemo, useRef, useBack, Icon, Btn, IconBtn, MapButton, Switch, Sheet, PlaceBadge, EmptyState, Spinner, Confirm, Chip, COLORS } from './ui.js';
import { RouteMap } from './map.js';
import { prefs } from './db.js';
import { crew, LOADING, READY, SIGNED, NO_CREW } from './crew.js';
import { configured, PLACE, PLACE_TYPES, laneState, NEW, starsOf } from './community.js';
import { SPOT_KINDS, spotLayers, publicSpots, hiddenKinds, saveHidden, updateSpots } from './spots.js';
import { distanceMeters } from './geo.js';
import { settings, distanceLabel, kmLabel, toast, changed } from './settings.js';
import { ride } from './ride.js';
import { rideBase } from './rides.js';
import { PlaceSheet, SpotSheet, SpotDialog, SpotIcon, Face, LaneSheet, LaneEditor, GuideButtons, MapTools, starsLabel } from './places.js';
import { ShareButton, SharePill, ShareSheet, PeopleSheet, crewMarks, useCrewPeople, share } from './share.js';
import { TraceEditor, TrackEditor } from './trace.js';

const two = n => String(n).padStart(2, '0');
export const stampText = at => { const d = new Date(at); return `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()} ${two(d.getHours())}:${two(d.getMinutes())}`; };
export const routeLabel = r => r.name?.trim() || `Trasa ${stampText(r.started)}`;
/** Pełny ekran chowa panele i dolny pasek; pasek stanu iOS zostaje, bo strona nie może go ukryć. */
export const FullscreenButton = () => html`<${MapButton} icon=${ride.fullscreen ? 'fullscreen_exit' : 'fullscreen'} label=${ride.fullscreen ? 'Zakończ pełny ekran' : 'Pełny ekran'} onClick=${() => { ride.fullscreen = !ride.fullscreen; changed(); }}/>`;
export const useFullscreen = () => useBack(() => { ride.fullscreen = false; changed(); }, ride.fullscreen);
/** Wysokość elementu, żeby mapa wiedziała, ile zasłaniają panele. */
export function useHeight() { const ref = useRef(null), [h, set] = useState(0); useEffect(() => { const el = ref.current; if (!el) { set(0); return; } const o = new ResizeObserver(() => set(Math.round(el.getBoundingClientRect().height))); o.observe(el); return () => o.disconnect(); }, [ref.current]); return [ref, h]; }

export const MapLayerSwitches = () => html`<${Switch} label="Nazwy miejscowości" detail="Na zdjęciach satelitarnych" on=${settings.mapNames} onChange=${v => { settings.mapNames = v; }}/>
  <${Switch} label="Główne drogi" detail="Krajowe i wojewódzkie, delikatnie na zdjęciach satelitarnych" on=${settings.mapRoads} onChange=${v => { settings.mapRoads = v; }}/>
  <${Switch} label="Legalne drogi gruntowe" detail="Mocna zieleń: wjazd dozwolony według mapy lub droga publiczna. Blada: polna bez znanego zakazu. Znak w terenie jest ważniejszy." on=${settings.legalRoads} onChange=${v => { settings.legalRoads = v; }}/>
  <${Switch} label="Szacowana sieć przejezdna" detail="Kreskowana zieleń: ścieżki i przerwy między drogami, prawdopodobnie przejezdne. Cienka kremowa: drogi lokalne, które to łączą. Kreskowany pomarańcz: drogi leśne, przejezdne, ale bez prawa wjazdu." on=${settings.guessRoads} onChange=${v => { settings.guessRoads = v; }}/>
  <${Switch} label="Przejezdne trasy" detail="Turkusowa: przejezdna. Kreskowana: jeszcze niesprawdzona. Czerwona: nieprzejezdna. Zielona: z Twoim oznaczeniem, że wolno." on=${settings.crewLanes} onChange=${v => { settings.crewLanes = v; }}/>
  <${Switch} label="Moje przejazdy" detail="Drogi z nagranych i zapamiętanych jazd (limonkowe linie) są dla planera przejezdne, także w trybie „Legalnie”. Prawo wjazdu sprawdź na miejscu. Trasy potwierdzone przez Ciebie (zielone z czerwoną obwódką) działają zawsze." on=${settings.ownRides} onChange=${v => { settings.ownRides = v; }}/><${RideMemory}/>`;
/** Zapamiętywanie dróg w nawigacji i wspólna baza ekipy. */
function RideMemory() {
  const [ask, setAsk] = useState(''), km = ride.memoryKm, close = () => setAsk(''), done = () => { close(); changed(); };
  return html`<${Switch} label="Zapamiętuj drogi z nawigacji" detail="Także bez „Nagrywaj”. Zapisuje tylko nowe odcinki; nie trafiają na listę tras i nie liczą motogodzin." on=${settings.autoRoads} onChange=${v => { settings.autoRoads = v; }}/>
    ${km > 0 && html`<div class="row"><small class="muted grow">Zapamiętane: ${kmLabel(km)}</small><${Btn} kind="text" onClick=${() => setAsk('memory')}>Usuń<//></div>`}
    ${configured && html`<${Switch} label="Wspólna baza tras" detail="Planer korzysta z dróg przejechanych przez ekipę, a Twoje dokłada do bazy bez nicku, dat i godzin." on=${rideBase.on} onChange=${v => v ? setAsk('share') : rideBase.setOn(false)}/>
      <div class="row"><small class="muted grow" style=${rideBase.error && { color: COLORS.late }}>${rideBase.busy ? 'Aktualizuję bazę…' : rideBase.error || (rideBase.on ? `Odcinków w bazie: ${rideBase.count}` : '')}</small><${Btn} kind="text" disabled=${rideBase.busy} onClick=${() => setAsk('forget')}>Usuń moje z bazy<//></div>`}
    ${ask === 'memory' && html`<${Confirm} title="Usunąć zapamiętane drogi?" text="Planer przestanie znać drogi zapisane podczas nawigacji. Nagrane trasy zostaną." onDismiss=${close} onConfirm=${() => { ride.forgetMemory(); done(); }}/>`}
    ${ask === 'share' && html`<${Confirm} safe title="Włączyć wspólną bazę?" yes="Włącz" text="Cała ekipa zobaczy przebieg dróg z Twoich nagranych i zapamiętanych jazd, także wcześniejszych. Nie zobaczy nicku, dat ani 200 m wokół początku i końca każdej jazdy. Jeśli w połowie jazdy mijasz dom, ten odcinek będzie widoczny." onDismiss=${close} onConfirm=${() => { rideBase.setOn(true); done(); }}/>`}
    ${ask === 'forget' && html`<${Confirm} title="Usunąć Twoje trasy z bazy?" text="Znikną wszystkie odcinki wysłane z tego konta, a udostępnianie się wyłączy. Trasy w telefonie zostaną." onDismiss=${close} onConfirm=${async () => { close(); if (await rideBase.forget()) toast('Usunięto Twoje trasy z bazy'); }}/>`}`;
}
const Choice = ({ icon, title, detail, onClick }) => html`<button type="button" class="choice" onClick=${onClick}><${Icon} name=${icon} class="accent"/><span>${title}<small>${detail}</small></span></button>`;
const TypeRow = ({ type, onClick }) => html`<button type="button" class="choice" onClick=${onClick}><${PlaceBadge} type=${type.id} size=${38}/><span>${type.label}<small>${type.legend}</small></span></button>`;
const LegendSheet = ({ hidden, onToggle, onDismiss }) => html`<${Sheet} onDismiss=${onDismiss} label="Legenda"><b class="big">Legenda</b><p class="small muted">Wyłącz rodzaj, aby ukryć go na mapie.</p>
  ${PLACE_TYPES.filter(t => t.id !== 'lodge').map(t => html`<${Switch} icon=${html`<${PlaceBadge} type=${t.id}/>`} label=${`${t.label} (${crew.places.filter(p => p.type === t.id).length})`} detail=${t.legend} on=${!hidden.has(t.id)} onChange=${v => onToggle(t.id, v)}/>`)}
  <p class="muted">Te warstwy widać też na ekranie „Trasa”.</p>
  ${SPOT_KINDS.map(k => html`<${Switch} icon=${html`<span class="signbox"><${SpotIcon} kind=${k.id} size=${30}/></span>`} label=${`${k.label} (${spotLayers[k.id].length + (k.id === 'lodge' ? crew.places.filter(p => p.type === 'lodge').length : 0)})`} detail=${k.legend} on=${!hidden.has(k.id)} onChange=${v => onToggle(k.id, v)}/>`)}
  <${MapLayerSwitches}/><p class="small muted">Kółko z liczbą to kilka miejsc obok siebie. Dotknij go, aby przybliżyć.</p><//>`;

const listPrefs = prefs('gta_list'), GONE = 'Były członek ekipy';
const LANES = 'drogi', LaneBadge = () => html`<span class="badge" style="width:40px;height:40px;background:#0E8FA8"><${Icon} name="route" size=${22}/></span>`;
const PlaceRow = ({ p, here, onOpen }) => { const s = starsOf(p); return html`<button type="button" class="choice" onClick=${() => onOpen(p)}><${PlaceBadge} type=${p.type}/><span class="clip">${p.name}<small>${[PLACE[p.type].label, here && distanceLabel(distanceMeters(here, p.start)), s !== null && `★ ${starsLabel(s)}`].filter(Boolean).join(' • ')}</small></span></button>`; };
function PlaceList({ title, places, here, unfolded, onFold, lanes = NO_LANES, onLane, onDismiss, onOpen }) {
  const sorted = useMemo(() => [...places].sort((a, b) => here ? distanceMeters(here, a.start) - distanceMeters(here, b.start) : a.name.localeCompare(b.name, 'pl')), [places]);
  const [byPerson, setBy] = useState(() => listPrefs.get('person', false)), group = v => { setBy(v); listPrefs.set({ person: v }); };
  const people = useMemo(() => {
    const m = new Map(), of = x => { const id = x.authorId || ''; if (!m.has(id)) m.set(id, { id, nick: id && x.author || GONE, places: [], lanes: [] }); return m.get(id); };
    for (const p of sorted) of(p).places.push(p); for (const l of lanes) of(l).lanes.push(l);
    const rank = p => p.id === crew.userId ? 0 : p.id ? 1 : 2; return [...m.values()].sort((a, b) => rank(a) - rank(b) || a.nick.localeCompare(b.nick, 'pl'));
  }, [sorted, lanes]);
  const LaneRow = l => html`<button type="button" key=${l.id} class="choice" onClick=${() => onLane(l)}><${LaneBadge}/><span class="clip">${l.name}<small>${laneState(l)} • ${distanceLabel(l.lengthM)}</small></span></button>`;
  const Fold = ({ id, badge, label, detail }) => html`<button type="button" class="choice" aria-expanded=${unfolded.includes(id)} onClick=${() => onFold(id)}>${badge}<span class="grow"><b>${label}</b>${detail && html`<small>${detail}</small>`}</span><${Icon} name="expand" rotate=${unfolded.includes(id) ? 180 : 0} color="#C9CDD2"/></button>`;
  return html`<${Sheet} onDismiss=${onDismiss} label=${title}><b class="big">${title}</b>${!places.length && !lanes.length && html`<${EmptyState} icon="pin" title="Brak miejsc" detail="Dodaj pierwsze albo włącz ukryte rodzaje w legendzie."/>`}
    ${unfolded && places.length + lanes.length > 0 && html`<div class="row"><small class="muted">Grupuj według</small><div class="chips"><${Chip} on=${!byPerson} onClick=${() => group(false)}>Rodzaju<//><${Chip} on=${byPerson} onClick=${() => group(true)}>Osoby<//></div></div>`}
    ${unfolded && byPerson ? people.map(o => html`<div key=${o.id}>${Fold({ id: 'osoba:' + o.id, badge: html`<${Face} id=${o.id} nick=${o.nick}/>`, label: `${o.nick}${o.id && o.id === crew.userId ? ' (Ty)' : ''} (${o.places.length + o.lanes.length})`, detail: [o.places.length > 0 && `Miejsca: ${o.places.length}`, o.lanes.length > 0 && `Przejezdne trasy: ${o.lanes.length}`].filter(Boolean).join(' • ') })}${unfolded.includes('osoba:' + o.id) && html`<div class="nested">${o.places.map(p => html`<${PlaceRow} key=${p.id} p=${p} here=${here} onOpen=${onOpen}/>`)}${o.lanes.map(LaneRow)}</div>`}</div>`) : !unfolded ? sorted.map(p => html`<${PlaceRow} key=${p.id} p=${p} here=${here} onOpen=${onOpen}/>`) : PLACE_TYPES.map(t => { const own = sorted.filter(p => p.type === t.id); return own.length > 0 && html`<div key=${t.id}>${Fold({ id: t.id, badge: html`<${PlaceBadge} type=${t.id}/>`, label: `${t.label} (${own.length})`, detail: here && `Najbliżej: ${distanceLabel(distanceMeters(here, own[0].start))}` })}${unfolded.includes(t.id) && html`<div class="nested">${own.map(p => html`<${PlaceRow} key=${p.id} p=${p} here=${here} onOpen=${onOpen}/>`)}</div>`}</div>`; })}
    ${lanes.length > 0 && !(unfolded && byPerson) && html`<div>${Fold({ id: LANES, badge: html`<${LaneBadge}/>`, label: `Przejezdne trasy (${lanes.length})`, detail: `Do sprawdzenia: ${lanes.filter(l => laneState(l) === NEW).length}` })}${unfolded.includes(LANES) && html`<div class="nested">${lanes.map(LaneRow)}</div>`}</div>`}<//>`;
}
const NO_LANES = [];

/** Mapa miejsc ekipy: działa bez GPS, więc można ją przeglądać z domu. */
export function GtaScreen({ accent, onBack, onRide, onAccount }) {
  const [sheet, setSheet] = useState(null), [openId, setOpen] = useState(null), [group, setGroup] = useState([]), [laneId, setLane] = useState(null), [unfolded, setUnfolded] = useState([]), [pressed, setPressed] = useState(null), [addAt, setAddAt] = useState(null), [addPos, setAddPos] = useState(null), [addType, setAddType] = useState('mud');
  const [map, setMap] = useState(null), [view, setView] = useState({ follow: false, center: 0, focus: [], fit: 0 }), [spot, setSpot] = useState(null), [adding, setAdding] = useState(null), [preview, setPreview] = useState(null), [panel, bottom] = useHeight(), placed = useRef(false);
  const people = crewMarks(useCrewPeople()), [together, setNear] = useState(null);
  const hidden = hiddenKinds(), hiddenKey = [...hidden].sort().join(), here = ride.fix?.pos ?? null;
  const shown = useMemo(() => crew.places.filter(p => !hidden.has(p.type)), [crew.places, hiddenKey]), spots = useMemo(() => publicSpots(hidden, shown), [spotLayers.mxtrack, spotLayers.lodge, shown, hiddenKey]);
  useEffect(() => { crew.open(); if (crew.openPlace) { setOpen(crew.openPlace); crew.openPlace = null; } }, []);
  useEffect(() => { updateSpots(here, hidden); });
  const show = points => setView(v => ({ ...v, follow: false, focus: points, fit: v.fit + 1 })), dismiss = () => setSheet(null);
  const guide = (pos, name) => { if (!ride.fix) toast('Czekam na sygnał GPS'); else { ride.planTo(pos, name); onRide(); } };
  const editing = !!(crew.editing || crew.drawingAt || crew.fixing);
  useEffect(() => { if (editing) { placed.current = false; return; } if (placed.current) return; if (crew.places.length) { placed.current = true; show(crew.places.map(p => p.start)); } else if (here && crew.state !== LOADING) { placed.current = true; show([here]); } }, [crew.places, crew.state, !!here, editing]);
  useFullscreen();
  const end = (key, text) => { crew[key] = null; if (text) toast(text, true); changed(); }, saved = text => crew.offline ? 'Zapisano, wyśle się po odzyskaniu zasięgu' : text;
  if (crew.editing) return html`<${TraceEditor} draft=${crew.editing} accent=${accent} onClose=${() => end('editing')} onPublished=${() => end('editing', saved('Dodano na mapę ekipy'))}/>`;
  if (crew.drawingAt) return html`<${LaneEditor} center=${crew.drawingAt} accent=${accent} onClose=${() => end('drawingAt')} onSaved=${() => end('drawingAt', saved('Dodano do przejezdnych tras'))}/>`;
  if (crew.fixing) return html`<${TrackEditor} place=${crew.fixing} accent=${accent} onClose=${() => end('fixing')} onSaved=${() => end('fixing', 'Ślad poprawiony')}/>`;

  const ready = crew.state === READY, outside = crew.state === SIGNED || crew.state === NO_CREW, middle = () => map && map.geo(map.width / 2, (map.height - bottom) / 2), place = crew.places.find(p => p.id === openId), lane = crew.lanes.find(l => l.id === laneId);
  const status = !ready ? 'Mapa ekipy' : (shown.length < crew.places.length ? `Widoczne ${shown.length} z ${crew.places.length}` : `Miejsca: ${crew.places.length}`) + (crew.waiting ? ` • do wysłania: ${crew.waiting}` : '') + (crew.error && crew.updatedAt ? ` • stan z ${stampText(crew.updatedAt).replace(/\.\d{4}/, '')}` : '');
  const hint = crew.state === SIGNED ? 'Zaloguj się, aby zobaczyć miejsca ekipy.' : crew.state === NO_CREW ? 'Dołącz do ekipy albo ją załóż, aby zobaczyć wspólne miejsca.' : crew.offline ? 'Brak zasięgu. Możesz dodawać miejsca i jeździć, wszystko wyśle się później.' : crew.error || (ready && !crew.places.length ? 'Nie ma jeszcze miejsc. Dodaj pierwsze.' : 'Dotknij ikony, aby zobaczyć ranking. Przytrzymaj mapę, aby postawić pinezkę.');
  const track = place?.type === 'legal' ? spotLayers.mxtrack.map(s => [distanceMeters(s.pos, place.start), s]).filter(a => a[0] < 700).sort((a, b) => a[0] - b[0])[0]?.[1] : null;
  const openTrack = action => crew.fetchTrack(place, ride.bikeId, id => ride.openSaved(id, r => { setOpen(null); action(r); onRide(); }));
  return html`<div class="screen stack"><${RouteMap} content=${{ people, position: here, places: shown, spots, lanes: settings.crewLanes ? crew.lanes : NO_LANES, allowed: crew.allowed, route: preview?.line, pin: pressed, focus: view.focus }} follow=${view.follow} layer=${ride.layer} centerRequest=${view.center} fitRequest=${view.fit} top=${ride.fullscreen ? 0 : share.on ? 118 : 70} onPeople=${setNear} bottom=${ride.fullscreen ? 0 : bottom} extras accent=${accent} onMap=${setMap}
      onPlaces=${hit => { if (hit.length === 1) setOpen(hit[0].id); else if (map.map.getZoom() >= 14.6 || hit.every(p => distanceMeters(p.start, hit[0].start) < 30)) setGroup(hit); else show(hit.map(p => p.start)); }} onLongPress=${setPressed} onSpot=${setSpot} onLane=${l => setLane(l.id)} onManualMove=${() => setView(v => v.follow ? { ...v, follow: false } : v)}/>
    ${ride.fullscreen ? html`<div class="mapcorner"><${FullscreenButton}/></div><div class="sharecorner"><${SharePill}/></div>` : html`<div class="overlay">
      <section class="panel header row"><${IconBtn} icon="back" label="Wróć do trasy" onClick=${onBack}/><div class="grow clip"><b class="accent title">GTA MODE</b><small class="muted line">${status}</small></div>${crew.busy ? html`<span class="pad"><${Spinner}/></span>` : html`<${Btn} kind="text" onClick=${crew.open}>${crew.waiting ? 'Wyślij' : 'Odśwież'}<//>`}</section><div class="shareline"><${SharePill}/></div>
      <div class="maptools"><${FullscreenButton}/><${MapTools} map=${map}/><${MapButton} icon="center" label="Pokaż moją pozycję" active=${view.follow} onClick=${() => { if (!here) ride.center(); else setView(v => ({ ...v, follow: true, center: v.center + 1 })); }}/><${ShareButton} onClick=${() => setSheet('SHARE')}/></div>
      <section class="panel" ref=${panel}>${preview && html`<div class="row"><b class="grow">${preview.title}</b><${Btn} kind="text" onClick=${() => setOpen(preview.placeId)}>Szczegóły<//><${IconBtn} icon="close" size=${20} label="Ukryj na mapie" onClick=${() => setPreview(null)}/></div>`}
        ${(!preview || crew.error) && html`<p class=${`small ${crew.error ? 'soon' : 'muted'}`}>${hint}</p>`}
        <div class="row three">${outside ? html`<${Btn} icon="person" onClick=${onAccount}>Konto ekipy<//>` : html`<${Btn} icon="add_location" disabled=${!ready} onClick=${() => { setAddPos(null); setSheet('ADD'); }}>Dodaj<//><${Btn} kind="outline" onClick=${() => setSheet('LIST')}>Lista<//>`}<${Btn} kind="outline" onClick=${() => setSheet('LEGEND')}>Legenda<//></div></section></div>`}
    ${sheet === 'SHARE' && html`<${ShareSheet} onDismiss=${dismiss} onPerson=${p => { dismiss(); show([p.pos]); setNear([p.id]); }}/>`}${together && html`<${PeopleSheet} ids=${together} onPick=${setNear} onDismiss=${() => setNear(null)} onGuide=${p => { setNear(null); guide(p.pos, p.nick); }}/>`}
    ${sheet === 'LEGEND' && html`<${LegendSheet} hidden=${hidden} onDismiss=${dismiss} onToggle=${(id, on) => { const s = new Set(hidden); on ? s.delete(id) : s.add(id); saveHidden(s); }}/>`}
    ${sheet === 'LIST' && html`<${PlaceList} title="Miejsca ekipy" places=${shown} here=${here} unfolded=${unfolded} onFold=${id => setUnfolded(unfolded.includes(id) ? unfolded.filter(x => x !== id) : [...unfolded, id])} lanes=${crew.lanes} onLane=${l => { dismiss(); show(l.points); setLane(l.id); }} onDismiss=${dismiss} onOpen=${p => { dismiss(); show([p.start]); setOpen(p.id); }}/>`}
    ${sheet === 'ADD' && html`<${Sheet} onDismiss=${dismiss} label="Co dodajesz?"><b class="big">Co dodajesz?</b><p class="muted">Nagraj przejazd albo użyj zapisanej trasy</p>${PLACE_TYPES.filter(t => !t.spot).map(t => html`<${TypeRow} type=${t} onClick=${() => { setAddType(t.id); setSheet('HOW'); }}/>`)}
      <p class="muted">Droga, której brakuje na mapie</p><${Choice} icon="edit" title="Dorysuj drogę" detail="Narysujesz ją palcem, a ekipa potwierdzi, czy da się przejechać" onClick=${() => { dismiss(); crew.drawingAt = addPos || middle(); changed(); }}/>
      <p class="muted">Punkt na mapie</p>${PLACE_TYPES.filter(t => t.spot).map(t => html`<${TypeRow} type=${t} onClick=${() => { setAddType(t.id); if (addPos) { dismiss(); setAddAt(addPos); } else setSheet('WHERE'); }}/>`)}<//>`}
    ${sheet === 'WHERE' && html`<${Sheet} onDismiss=${dismiss} label="Gdzie?"><b class="big">${PLACE[addType].label}: gdzie?</b><${Choice} icon="center" title="Tu, gdzie jestem" detail="Według GPS" onClick=${() => { if (!here) toast('Czekam na sygnał GPS'); else { dismiss(); setAddAt(here); } }}/><${Choice} icon="pin" title="Na środku mapy" detail="Dokładniej wskażesz punkt, przytrzymując mapę" onClick=${() => { const p = middle(); if (p) { dismiss(); setAddAt(p); } }}/><//>`}
    ${sheet === 'HOW' && html`<${Sheet} onDismiss=${dismiss} label=${PLACE[addType].label}><b class="big">${PLACE[addType].label}</b><${Choice} icon="record" title="Nagraj na miejscu" detail=${PLACE[addType].timed ? 'Dokładny ślad, a Twój czas trafi do rankingu' : 'Dokładny ślad, zapis co sekundę'} onClick=${() => { if (ride.recordingId) return toast('Najpierw zakończ trwające nagranie'); dismiss(); ride.stopNavigation(); ride.unload(); ride.setDraft(addType); onRide(); }}/><${Choice} icon="trail" title="Z zapisanej trasy" detail="Wytniesz z niej potrzebny fragment" onClick=${() => setSheet('TRACKS')}/><//>`}
    ${sheet === 'TRACKS' && html`<${Sheet} onDismiss=${dismiss} label="Wybierz trasę"><b class="big">Wybierz trasę</b>${ride.saved.every(r => r.status === 'planned') && html`<${EmptyState} icon="trail" title="Brak zapisanych tras" detail="Wróć i wybierz „Nagraj na miejscu”."/>`}${ride.saved.filter(r => r.status !== 'planned').map(r => html`<${Choice} icon="trail" title=${routeLabel(r)} detail=${kmLabel(r.distanceKm)} onClick=${() => { dismiss(); crew.editing = { record: r, type: addType }; changed(); }}/>`)}<//>`}
    ${group.length > 0 && html`<${PlaceList} title="Miejsca obok siebie" places=${group} here=${here} onDismiss=${() => setGroup([])} onOpen=${p => { setGroup([]); setOpen(p.id); }}/>`}
    ${spot && html`<${SpotSheet} spot=${spot} onDismiss=${() => setSpot(null)} onGuide=${() => { setSpot(null); guide(spot.pos, spot.name); }} onAdd=${ready ? () => { setSpot(null); setAdding(spot); } : null}/>`}
    ${pressed && html`<${Sheet} onDismiss=${() => setPressed(null)} label="Wybrany punkt"><b class="big">Wybrany punkt</b><p class="muted">${pressed.lat.toFixed(5)}, ${pressed.lon.toFixed(5)}${here && ` • ${distanceLabel(distanceMeters(here, pressed))} stąd`}</p><${GuideButtons} at=${pressed} name="Wybrany punkt" onGuide=${() => { setPressed(null); guide(pressed, 'Wybrany punkt'); }}/>${ready && html`<div><${Btn} kind="text" icon="add_location" onClick=${() => { setAddPos(pressed); setPressed(null); setSheet('ADD'); }}>Dodaj tu miejsce<//></div>`}<//>`}
    ${lane && html`<${LaneSheet} lane=${lane} legal=${ride.legalRoutes} onDismiss=${() => setLane(null)} onGuide=${() => { setLane(null); if (!ride.fix) toast('Czekam na sygnał GPS'); else { ride.planLane(lane); onRide(); } }}/>`}
    ${addAt && html`<${SpotDialog} at=${addAt} initial=${addType} onDismiss=${() => setAddAt(null)}/>`}${adding && html`<${SpotDialog} at=${adding.pos} initial="legal" name=${adding.name} note=${[...adding.details, adding.website, adding.phone].filter(Boolean).join(' • ').slice(0, 500)} onDismiss=${() => setAdding(null)}/>`}
    ${place && html`<${PlaceSheet} place=${place} fix=${ride.fix} track=${track} onDismiss=${() => setOpen(null)} onGuide=${() => { setOpen(null); guide(place.start, place.name); }} onTrack=${() => openTrack(r => ride.startNavigation(r, false, place.type !== 'track'))} onShow=${() => crew.showTrack(place, line => { setOpen(null); setPreview({ title: `${PLACE[place.type].label}: ${place.name}`, line, placeId: place.id }); show(line); })}
      onAttempt=${limit => openTrack(r => ride.startAttempt(crew.userId, place, r, limit, place.laps.find(l => l.userId === crew.userId)?.ms ?? null))}/>`}</div>`;
}
