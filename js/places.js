// Karty miejsc, dróg i punktów publicznych. Odpowiedniki: PlaceSheet.kt, SpotSheet.kt, LaneScreens.kt, PhotoSection z PlacePhotos.kt
import { html, useState, useEffect, useMemo, useApp, useBack, useAsync, Icon, Btn, IconBtn, MapButton, Field, Progress, Switch, Dialog, Confirm, Sheet, PlaceBadge, Stars, Portal, pickFile, openLink, COLORS } from './ui.js';
import { RouteMap, DrawLayer, Compass, roadsUrl } from './map.js';
import { crew, READY, SIGNED, NO_CREW, LIMITS } from './crew.js';
import { tintOf, faces, PLACE, PLACE_TYPES, laneState, NEW, OPEN, BLOCKED, starsOf, completedBy, genitive } from './community.js';
import { distanceMeters, lineLength, extendLane } from './geo.js';
import { distanceLabel, lapLabel, changed, settings } from './settings.js';
import { spotKind } from './spots.js';
import { ride } from './ride.js';
import { PEAK_RADIUS, VISIT_ACCURACY } from './visits.js';
import { LimitDialog, ResultDialog } from './trace.js';

export const dayText = at => { const d = new Date(at); return Number.isNaN(+d) ? '' : `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`; };
export const starsLabel = v => v.toFixed(1).replace('.', ',');
export const GuideButtons = ({ onGuide, at, name }) => html`<div class="row two"><${Btn} icon="navigation" onClick=${onGuide}>Prowadź<//><${Btn} kind="outline" onClick=${() => openLink(roadsUrl(at, name))}>Drogami w Mapach<//></div><p class="small muted">„Prowadź” wyznacza trasę drogami polnymi i leśnymi, z dala od zabudowy.</p>`;

function PhotoSection({ place }) {
  const photo = place.photo, [full, setFull] = useState(false), [removing, setRemoving] = useState(false), [url, setUrl] = useState(null), [failed, setFailed] = useState(false);
  useEffect(() => { setUrl(null); setFailed(false); }, [photo?.id]);
  useEffect(() => { let live = true; if (photo && !url) crew.photo(photo).then(u => { if (live) { setUrl(u); setFailed(!u); } }); return () => { live = false; }; }, [photo?.id, crew.updatedAt]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  useBack(() => setFull(false), full);
  if (!photo) return crew.canChange(place) ? html`<div class="row two"><${Btn} kind="outline" icon="photo" disabled=${crew.addingPhoto} onClick=${() => pickFile('image/*', f => crew.addPhoto(place, f), { capture: 'environment' })}>Zrób zdjęcie<//><${Btn} kind="outline" disabled=${crew.addingPhoto} onClick=${() => pickFile('image/*', f => crew.addPhoto(place, f))}>Z galerii<//></div>${crew.addingPhoto && html`<${Progress}/>`}` : null;
  return html`${url ? html`<img class="photo" src=${url} alt="Zdjęcie miejsca, dotknij, aby powiększyć" onClick=${() => setFull(true)}/>` : failed ? html`<p class="small muted">Nie udało się wczytać zdjęcia. Pojawi się po odzyskaniu zasięgu.</p>` : html`<${Progress}/>`}
    ${!photo.path && html`<p class="soon">Zdjęcie czeka na wysłanie.</p>`}${crew.canRemovePhoto(place) && html`<div><${Btn} kind="text" danger disabled=${crew.busy} onClick=${() => setRemoving(true)}>Usuń zdjęcie<//></div>`}
    ${full && url && html`<${Portal}><div class="photofull" onClick=${() => setFull(false)}><img src=${url} alt="Zdjęcie miejsca, dotknij, aby zamknąć"/></div><//>`}
    ${removing && html`<${Confirm} title="Usunąć zdjęcie?" text="Zniknie z karty miejsca u całej ekipy." onDismiss=${() => setRemoving(false)} onConfirm=${() => { setRemoving(false); crew.removePhoto(place); }}/>`}`;
}
const RankRow = ({ n, nick, detail, value, own, onFix }) => html`<div class="row rank"><span class="muted pos">${n}.</span><span class=${`grow ${own ? 'accent' : ''}`}>${nick}${own && ' (Ty)'}${detail && html`<small class="muted">${detail}</small>`}</span><b class=${own ? 'accent' : ''}>${value}</b>${onFix && html`<${IconBtn} icon="edit" size=${20} label=${`Popraw wynik: ${nick}`} onClick=${onFix}/>`}</div>`;
function RatingForm({ place }) {
  const own = place.ratings.find(r => r.userId === crew.userId), [stars, setStars] = useState(own?.stars || 0), [note, setNote] = useState(own?.comment || '');
  return html`<hr/><b class="title">${own ? 'Twoja ocena' : 'Oceń miejsce'}</b><${Stars} value=${stars} size=${30} onPick=${setStars}/><${Field} label="Krótki komentarz (opcjonalnie)" value=${note} onInput=${setNote} max=${200} multi rows=${2}/>
    <div><${Btn} disabled=${!stars || stars === own?.stars && note.trim() === own.comment} onClick=${() => crew.rate(place, stars, note)}>Zapisz ocenę<//></div>`;
}
function EditDialog({ place, onDismiss }) {
  const [name, setName] = useState(place.name), [note, setNote] = useState(place.description);
  return html`<${Dialog} title="Edytuj miejsce" onDismiss=${onDismiss} actions=${html`<${Btn} kind="text" onClick=${onDismiss}>Anuluj<//><${Btn} disabled=${crew.busy || !name.trim() || name.trim() === place.name && note.trim() === place.description} onClick=${() => crew.edit(place, name, note, onDismiss)}>Zapisz<//>`}>
    <${Field} label="Nazwa" value=${name} onInput=${setName} max=${60}/><${Field} label="Opis (opcjonalnie)" value=${note} onInput=${setNote} max=${500} multi/>${crew.error && html`<p class="late">${crew.error}</p>`}<//>`;
}
export function PlaceSheet({ place, fix, track, onDismiss, onGuide, onTrack, onShow, onAttempt }) {
  const [open, setOpen] = useState(null), [fixing, setFixing] = useState(null), type = PLACE[place.type], done = completedBy(place, crew.userId), stars = starsOf(place), away = fix ? distanceMeters(fix.pos, place.start) : null;
  const rank = crew.canChange(place) && !place.pending ? setFixing : null, near = fix && fix.accuracy <= VISIT_ACCURACY && away <= type.visitRadius, comments = place.ratings.filter(r => r.comment.trim()), lap = fixing && place.laps.find(l => l.userId === fixing), nick = lap?.nick ?? place.visits.find(v => v.userId === fixing)?.nick, route = place.type === 'route', close = () => setOpen(null);
  return html`<${Sheet} onDismiss=${onDismiss} label=${place.name}>
    <div class="row"><${PlaceBadge} type=${place.type} size=${48}/><div class="grow"><b class="big">${place.name}</b><div class="muted">${[type.label, place.lengthM > 0 && distanceLabel(place.lengthM), away !== null && `${distanceLabel(away)} stąd`].filter(Boolean).join(' • ')}</div></div></div>
    ${stars !== null && html`<div class="row"><${Icon} name="star" size=${20} color=${COLORS.soon}/><b>${starsLabel(stars)} (oceny: ${place.ratings.length})</b></div>`}
    ${place.pending ? html`<p class="soon">Miejsce czeka na wysłanie. Ekipa zobaczy je, gdy telefon złapie zasięg.</p>` : crew.waitingFor(place) && html`<p class="soon">Twój wynik lub ocena czeka na wysłanie.</p>`}
    ${place.description && html`<p class="pre">${place.description}</p>`}${track && html`<${TrackInfo} spot=${track}/>`}${!route && html`<${PhotoSection} place=${place}/>`}
    ${!crew.guest && (place.type === 'climb' || type.timed) && html`<${Btn} class="wide" icon=${type.timed ? 'timer' : 'flag'} disabled=${crew.fetching} onClick=${() => onAttempt(type.timed ? LIMITS[0] : LIMITS[3])}>${type.timed ? 'Jedź i startuj' : done ? 'Podjedź jeszcze raz' : 'Jedź spróbować'}<//>${type.timed && html`<p class="small muted">Stań kilkanaście metrów przed startem, kliknij i ruszaj. Czas zacznie się liczyć na linii startu.</p><${Btn} kind="outline" class="wide" icon="timer" disabled=${crew.fetching} onClick=${() => setOpen('limits')}>Trening z limitem czasu<//>`}`}
    <${GuideButtons} onGuide=${onGuide} at=${place.start} name=${place.name}/>
    ${place.trackPath && html`<${Btn} kind="outline" class="wide" icon="route" disabled=${crew.fetching} onClick=${onShow}>Pokaż na mapie<//><${Btn} kind="tonal" class="wide" icon="trail" disabled=${crew.fetching} onClick=${onTrack}>Jedź śladem<//>`}
    ${crew.fetching && html`<${Progress}/>`}${crew.error && html`<p class="late">${crew.error}</p>`}
    ${type.ranking && html`<hr/><b class="title">${type.ranking}</b>
      ${type.timed ? place.laps.map((l, i) => html`<${RankRow} n=${i + 1} nick=${l.nick} detail=${[dayText(l.at), l.bike].filter(Boolean).join(' • ')} value=${lapLabel(l.ms)} own=${l.userId === crew.userId} onFix=${rank && (() => rank(l.userId))}/>`) : place.visits.map((v, i) => html`<${RankRow} n=${i + 1} nick=${v.nick} value=${dayText(v.at)} own=${v.userId === crew.userId} onFix=${rank && (() => rank(v.userId))}/>`)}
      ${!place.laps.length && !place.visits.length && html`<p class="muted">${type.timed ? 'Nikt nie ma jeszcze czasu.' : place.type === 'climb' ? 'Nikt jeszcze nie wjechał.' : 'Nikogo jeszcze tu nie było.'}</p>`}
      ${type.spot && !done && !crew.guest && html`<${Btn} class="wide" icon="flag" disabled=${!near || crew.waitingFor(place)} onClick=${() => crew.visit(place)}>Zalicz miejsce<//>${!near && html`<p class="small muted">${settings.autoVisits ? 'Zaliczy się samo, gdy dojedziesz do' : 'Zaliczysz, gdy GPS pokaże Cię do'} ${type.visitRadius} m od punktu.</p>`}`}`}
    ${done && !place.pending && !crew.guest && html`<${RatingForm} key=${place.id} place=${place}/>`}
    ${comments.length > 0 && html`<hr/><b class="title">Komentarze</b>${comments.map(r => html`<div><b>${r.nick} • ★ ${r.stars}</b><p class="muted">${r.comment}</p></div>`)}`}
    <${Author} of=${place}/>
    ${crew.canChange(place) ? html`<div class="row wrap">${!route && !place.pending && html`<${Btn} kind="text" disabled=${crew.busy} onClick=${() => setOpen('edit')}>Nazwa i opis<//>`}${!route && place.trackPath && !place.pending && html`<${Btn} kind="text" disabled=${crew.busy} onClick=${() => { crew.fixing = place; changed(); }}>Popraw ślad<//>`}<${Btn} kind="text" danger disabled=${crew.busy} onClick=${() => setOpen('delete')}>Usuń z mapy<//></div>` : html`<p class="small muted">Zmienić lub usunąć może tylko osoba, która dodała, albo admin.</p>`}
    <//>
    ${open === 'limits' && html`<${LimitDialog} onDismiss=${close} onStart=${l => { close(); onAttempt(l); }}/>`}${open === 'edit' && html`<${EditDialog} place=${place} onDismiss=${close}/>`}
    ${fixing && nick != null && html`<${ResultDialog} place=${place} userId=${fixing} nick=${nick} ms=${lap?.ms ?? null} onDismiss=${() => setFixing(null)}/>`}
    ${open === 'delete' && html`<${Confirm} title=${`Usunąć „${place.name}”?`} text=${route ? 'Trasa zniknie z mapy całej ekipy. Pobrane kopie zostają w telefonach.' : 'Miejsce, jego ranking i oceny znikną z mapy całej ekipy.'} onDismiss=${close} onConfirm=${() => { close(); crew.delete(place, onDismiss); }}/>`}`;
}

/** Nowe miejsce trafia do kolejki w telefonie, więc brak zasięgu nie przeszkadza w dodawaniu. */
export function SpotDialog({ at, initial, name: firstName = '', note: firstNote = '', onDismiss }) {
  const [type, setType] = useState(initial), [name, setName] = useState(firstName.slice(0, 60)), [note, setNote] = useState(firstNote), garage = `Garaż ${genitive(crew.nick)}`.trim().slice(0, 60);
  useEffect(() => { if (crew.state === READY) { crew.error = ''; changed(); } else crew.open(); }, []);
  useEffect(() => { if (type === 'garage' && !name.trim()) setName(garage); else if (type !== 'garage' && name === garage) setName(''); }, [type, garage]);
  const problem = crew.state === SIGNED ? 'Najpierw zaloguj się w Menu → Konto ekipy.' : crew.state === NO_CREW ? 'Najpierw dołącz do ekipy w Menu → Konto ekipy.' : crew.offline ? '' : crew.error;
  return html`<${Dialog} title="Nowe miejsce" onDismiss=${onDismiss} actions=${html`<${Btn} kind="text" onClick=${onDismiss}>Anuluj<//><${Btn} disabled=${!name.trim() || crew.state !== READY} onClick=${() => crew.addSpot(type, name, note, at, onDismiss)}>Udostępnij ekipie<//>`}>
    ${PLACE_TYPES.filter(t => t.spot).map(t => html`<button type="button" class="radiorow" role="radio" aria-checked=${t.id === type} onClick=${() => setType(t.id)}><${PlaceBadge} type=${t.id} size=${34}/><span class="grow">${t.label}</span><i class=${`radio ${t.id === type ? 'on' : ''}`}/></button>`)}
    <p class="small muted">${type === 'garage' ? 'Położenie garażu zobaczy cała ekipa. Możesz wskazać punkt w pobliżu zamiast dokładnego adresu.' : PLACE[type].legend}</p>
    <${Field} label="Nazwa" value=${name} onInput=${setName} max=${60}/><${Field} label="Opis (opcjonalnie)" value=${note} onInput=${setNote} max=${500} multi/>${problem && html`<p class="late">${problem}</p>`}<//>`;
}
export const SpotIcon = ({ kind, size }) => spotKind(kind).emoji ? html`<span aria-hidden="true" style=${{ fontSize: `${size * .8}px`, lineHeight: 1 }}>${spotKind(kind).emoji}</span>` : html`<${Icon} name=${spotKind(kind).icon} size=${size}/>`;
function PeakVisits({ spot }) {
  useApp(); const list = crew.peaks.get(spot.id) || [], fix = ride.fix, mine = list.find(v => v.userId === crew.userId), near = fix && fix.accuracy <= VISIT_ACCURACY && distanceMeters(fix.pos, spot.pos) <= PEAK_RADIUS;
  if (crew.state !== READY) return html`<p class="small muted">Dołącz do ekipy w „Konto ekipy”, aby zobaczyć, kto tu był.</p>`;
  return html`<hr/><b class="title">Kto był</b>${list.map((v, i) => html`<${RankRow} key=${v.userId} n=${i + 1} nick=${v.nick} detail=${v.pending ? 'Czeka na wysłanie' : ''} value=${dayText(v.at)} own=${v.userId === crew.userId}/>`)}${!list.length && html`<p class="muted">Nikogo z ekipy jeszcze tu nie było.</p>`}
    ${!mine && !crew.guest && html`<${Btn} class="wide" icon="flag" disabled=${!near} onClick=${() => crew.visitPeak(spot.id)}>Zalicz górkę<//><p class="small muted">${near ? 'Ekipa zobaczy Twój nick i datę.' : settings.autoVisits ? `Zaliczy się sama, gdy dojedziesz do ${PEAK_RADIUS} m od szczytu.` : `Zaliczysz, gdy GPS pokaże Cię do ${PEAK_RADIUS} m od szczytu.`}</p>`}`;
}
/** Karta leśniczówki, toru albo górki; onAdd przenosi tor na mapę ekipy. */
export const SpotSheet = ({ spot, onDismiss, onGuide, onAdd }) => html`<${Sheet} onDismiss=${onDismiss} label=${spot.name}><div class="row"><${SpotIcon} kind=${spot.kind} size=${36}/><div><b class="big">${spot.name}</b>${ride.fix && html`<div class="muted">${distanceLabel(distanceMeters(ride.fix.pos, spot.pos))} stąd</div>`}</div></div>
  ${spot.kind === 'mxtrack' ? html`<${TrackInfo} spot=${spot}/>${!ride.guided && html`<${GuideButtons} onGuide=${onGuide} at=${spot.pos} name=${spot.name}/>`}${onAdd && html`<${Btn} kind="outline" class="wide" icon="add_location" onClick=${onAdd}>Dodaj na mapę ekipy<//>`}`
    : spot.kind === 'peak' ? html`${spot.details.map(d => html`<p>${d}</p>`)}<p class="small muted">Punkt z OpenStreetMap, położenie może być przybliżone. Mapa nie mówi, czy wolno tam wjechać, więc sprawdź zakazy na miejscu.</p>${!ride.guided && html`<${GuideButtons} onGuide=${onGuide} at=${spot.pos} name=${spot.name}/>`}<${PeakVisits} spot=${spot}/>`
    : spot.crew ? spot.details.map(d => html`<p>${d}</p>`) : html`<p class="small muted">Punkt z publicznego rejestru lub OpenStreetMap. Położenie może być przybliżone, a leśniczówka już nieczynna.</p>`}<//>`;
/** Dane toru z OpenStreetMap: opis, położenie, strona i telefon. */
export const TrackInfo = ({ spot }) => html`${spot.details.map(d => html`<p>${d}</p>`)}<p class="muted">Położenie: ${spot.pos.lat.toFixed(5)}, ${spot.pos.lon.toFixed(5)}</p>
  ${spot.website ? html`<${Btn} kind="tonal" class="wide" icon="info" onClick=${() => openLink(spot.website)}>Strona: ${new URL(spot.website).hostname.replace(/^www\./, '')}<//>` : spot.name !== 'Tor motocrossowy' && html`<${Btn} kind="outline" class="wide" icon="search" onClick=${() => openLink('https://www.google.com/search?q=' + encodeURIComponent(/tor|moto|mx/i.test(spot.name) ? spot.name : `${spot.name} tor motocrossowy`))}>Szukaj w internecie<//>`}
  ${spot.phone && html`<${Btn} kind="outline" class="wide" onClick=${() => openLink('tel:' + spot.phone.replace(/[^+\d]/g, ''))}>Zadzwoń: ${spot.phone}<//>`}
  <p class="small muted">${spot.crew ? 'Tor dodany przez ekipę.' : `Dane z OpenStreetMap${spot.website ? '' : ', bez strony toru'}. Mapa nie potwierdza, że tor jest legalny i czynny, więc sprawdź to u zarządcy.`}</p>`;

export const MapTools = ({ map, onTurn }) => html`<${Compass} map=${map} onTurn=${onTurn}/><${MapButton} icon="layers" label=${ride.layer === 'MAP' ? 'Pokaż zdjęcia satelitarne' : 'Pokaż mapę'} active=${ride.layer === 'SATELLITE'} onClick=${ride.toggleLayer}/><${MapButton} icon="add" label="Przybliż" onClick=${() => map?.zoomBy(1)}/><${MapButton} icon="remove" label="Oddal" onClick=${() => map?.zoomBy(-1)}/>`;
/** Rysowanie nowej drogi palcem; center to miejsce, które mapa pokazuje na początku. */
export function LaneEditor({ center, accent, onClose, onSaved }) {
  useApp(); const [line, setLine] = useState([]), [undo, setUndo] = useState([]), [drawing, setDrawing] = useState(false), [hint, setHint] = useState(''), [map, setMap] = useState(null), [name, setName] = useState(''), [ridden, setRidden] = useState(false);
  const length = useMemo(() => lineLength(line), [line]), focus = useMemo(() => [center], []); useBack(() => drawing ? setDrawing(false) : onClose());
  const draw = (stroke, reach) => { const next = extendLane(line, stroke, reach); if (!next) return setHint('Zacznij kreskę na końcu narysowanej drogi.'); setUndo([...undo, line]); setLine(next); setHint(''); };
  const problem = hint || (line.length && length < 20 ? 'Droga jest za krótka.' : length > 20000 ? 'Droga może mieć najwyżej 20 km.' : '');
  return html`<div class="screen split"><div class="grow stack"><${RouteMap} content=${{ route: line, position: ride.fix?.pos, lanes: crew.lanes, allowed: crew.allowed, focus }} layer=${ride.layer} fitRequest=${1} extras accent=${accent} onMap=${setMap}/>${drawing && html`<${DrawLayer} map=${map} accent=${accent} onStroke=${draw}/>`}<div class="mapside"><${MapTools} map=${map}/></div></div>
    <section class="panel editor"><b class="title">Nowa droga${line.length > 1 && ` • ${distanceLabel(length)}`}</b><p class="small muted">${drawing ? 'Rysuj palcem. Żeby przesunąć mapę, zakończ rysowanie; kolejna kreska przedłuży drogę.' : 'Ustaw mapę i narysuj drogę od jednej znanej drogi do drugiej. Końce połączą się z drogami do 80 m.'}</p>
      <div class="row"><${Btn} kind="tonal" class="grow" icon=${drawing ? null : 'edit'} onClick=${() => { setDrawing(!drawing); setHint(''); }}>${drawing ? 'Zakończ rysowanie' : 'Rysuj'}<//>${undo.length > 0 && html`<${Btn} kind="outline" onClick=${() => { setLine(undo[undo.length - 1]); setUndo(undo.slice(0, -1)); setHint(''); }}>Cofnij kreskę<//>`}</div>
      ${problem && html`<p class="late">${problem}</p>`}${!drawing && html`<${Field} label="Nazwa" value=${name} onInput=${setName} max=${60}/><${Switch} label="Droga już przejechana" detail="Od razu będzie oznaczona jako przejezdna" on=${ridden} onChange=${setRidden}/>
      <div class="row two"><${Btn} kind="outline" onClick=${onClose}>Anuluj<//><${Btn} disabled=${crew.state !== READY || !name.trim() || length < 20 || length > 20000} onClick=${() => { crew.addLane(name, line, length, ridden); onSaved(); }}>Udostępnij<//></div>`}</section></div>`;
}
/** Avatar osoby, a gdy go nie ma, jej inicjał na stałym kolorze. */
export function Face({ id, nick, size = 40 }) {
  const image = faces.get(id), text = nick?.trim() || '?', tint = tintOf(id, text);
  return html`<span class="face" aria-hidden="true" style=${{ width: size + 'px', height: size + 'px', fontSize: size * .44 + 'px', background: tint }}>${image ? html`<img src=${'data:image/jpeg;base64,' + image} alt=""/>` : [...text][0].toUpperCase()}</span>`;
}
const Author = ({ of }) => of.author && html`<div class="row"><${Face} id=${of.authorId} nick=${of.author} size=${32}/><small class="muted">Dodane przez: ${of.author}${of.authorId === crew.userId && ' (Ty)'}</small></div>`;
export function LaneSheet({ lane, legal, onDismiss, onGuide }) {
  const [deleting, setDeleting] = useState(false), allowed = crew.allowed.has(lane.id), state = laneState(lane);
  return html`<${Sheet} onDismiss=${onDismiss} label=${lane.name}><b class="big">${lane.name}</b><p class="muted">Przejezdne trasy • ${distanceLabel(lane.lengthM)}</p><b class=${`title ${{ [OPEN]: 'good', [BLOCKED]: 'late', [NEW]: 'soon' }[state]}`}>${state}</b>
    <p class="small muted">${state === NEW ? 'Nikt jeszcze nie potwierdził, że da się tędy przejechać. Planer jej nie wybiera.' : state === BLOCKED ? 'Ostatnia osoba nie przejechała. Planer ją omija.' : allowed ? 'Planer wybiera ją w obu trybach.' : 'Planer wybiera ją w trybie „Dowolnie”.'}</p>
    ${lane.pending && html`<p class="soon">Droga czeka na wysłanie. Ekipa zobaczy ją, gdy telefon złapie zasięg.</p>`}<${Btn} class="wide" icon="navigation" onClick=${onGuide}>Prowadź tą drogą<//>
    ${legal && !allowed && html`<p class="small soon">Masz włączone „Legalnie”, a ta droga nie jest oznaczona jako dozwolona, więc trasa ją ominie. W planie trasy możesz wybrać „Dowolnie”.</p>`}<hr/>
    <b class="title">Da się przejechać?</b>${!crew.guest && html`<div class="row two"><${Btn} kind="tonal" onClick=${() => crew.checkLane(lane, true)}>Przejezdna<//><${Btn} kind="outline" onClick=${() => crew.checkLane(lane, false)}>Nieprzejezdna<//></div><p class="small muted">Gdy przejedziesz całą drogę z włączoną aplikacją, potwierdzi się sama.</p>`}
    ${lane.checks.map(c => html`<div class="row"><span class="grow">${c.nick}${c.userId === crew.userId && ' (Ty)'}<small class="muted">${dayText(c.at)}</small></span><span class=${c.passable ? 'good' : 'late'}>${c.passable ? 'Przejechane' : 'Nie da się'}</span></div>`)}<hr/>
    <${Switch} label="Wiem, że wolno tędy jechać" detail="Tylko u Ciebie: droga robi się zielona i działa w trybie „Legalnie”. Ekipa potwierdza samą przejezdność." on=${allowed} onChange=${on => crew.allowLane(lane, on)}/>
    <${Author} of=${lane}/>${crew.error && html`<p class="late">${crew.error}</p>`}${crew.canChange(lane) && html`<div><${Btn} kind="text" danger disabled=${crew.busy} onClick=${() => setDeleting(true)}>Usuń z mapy<//></div>`}<//>
    ${deleting && html`<${Confirm} title=${`Usunąć „${lane.name}”?`} text="Droga i jej potwierdzenia znikną z mapy całej ekipy." onDismiss=${() => setDeleting(false)} onConfirm=${() => { setDeleting(false); crew.deleteLane(lane, onDismiss); }}/>`}`;
}
export { useAsync };
