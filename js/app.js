// Główny szkielet aplikacji: strony, menu, garaż i start. Odpowiednik: MainActivity.kt
import { html, render, useState, useEffect, useMemo, useRef, useApp, useBack, Icon, Btn, IconBtn, Field, Dialog, Confirm, Sheet, HubTile, SectionHeader, Toasts, COLORS, Fot } from './ui.js';
import { photo, workPhoto } from './photos.js';
import { CrewTile } from './crewtile.js';
import { settings, changed, toast, kmLabel, ASK, AUTO, OFF } from './settings.js';
import { Tracks } from './tracks.js';
import { loadData, saveData, withMeterReadings, servicePlan, ridingLevel, levelFrom, withLevel, brandAccent, newBike, nextId, hours, parseServiceDate, addRide, addMth, finishedRides, ridesMth, withInterval, afterService, afterRemoval, rememberPlan, dueReminders, withPct, ENGINE, reminders, UNKNOWN } from './garage.js';
import { ride } from './ride.js';
import { crew } from './crew.js';
import { rideBase } from './rides.js';
import { configured, shareBike } from './community.js';
import { openLink } from './ui.js';
import { RouteScreen } from './route.js';
import { GtaScreen, routeLabel } from './gta.js';
import { ServicePlanScreen, ServiceHistory, ServiceDetail, ServiceEditor, ServiceHint, LevelDialog, PctDialog, workLine, NotesScreen, notesCount, dueLabel, stateColor } from './service.js';
import { chat, ChatScreen } from './chat.js';
import { push } from './push.js';
import { SharePill } from './share.js';
import { TutorialScreen } from './tutorial.js';
import { SessionCard, MthSheet } from './mth.js';
import { BikeHero, BikeEditor, Medallion, Onboarding } from './bikes.js';
import { SettingsScreen, AboutScreen, AccountScreen, InstallHint, Welcome, needsInstall, IosTipsScreen, IosTipsHint, AndroidInfo, needsAndroidInfo, WhatsNew, applyScale, APP_NAME } from './screens.js';

const HOME = 'Moje MOTO', PLAN = 'Najbliższy serwis', HISTORY = 'Historia serwisów', RIDE = 'Rejestruj trasę', GTA = 'GTA MODE', NOTES = 'Notatki', MANUAL = 'Wyszukaj service-manual', ACCOUNT = 'Konto ekipy', CHAT = 'Czat ekipy', SETTINGS = 'Ustawienia', TIPS = 'Wskazówki iOS', TUTORIAL = 'Samouczek', ABOUT = 'O aplikacji';
/** Menu w grupach; trzeci element to krótsza nazwa na kafelku. */
const MENU = [['Garaż', [[HOME, 'moto'], [PLAN, 'schedule'], [HISTORY, 'history'], [NOTES, 'notes'], [MANUAL, 'search', 'Instrukcje']]], ['Jazda i ekipa', [[RIDE, 'route'], [GTA, 'climb'], [CHAT, 'chat'], [ACCOUNT, 'person']]], ['Aplikacja', [[SETTINGS, 'tune'], [TUTORIAL, 'flag'], [TIPS, 'phone'], [ABOUT, 'info']]]];
/** Szybkie kafelki dolnego paska, przewijane w bok; „Menu” stoi obok nich na stałe i świeci na ekranach spoza paska. */
const TABS = [['Moto', 'moto', HOME, [HOME]], ['Serwis', 'service', PLAN, [PLAN, HISTORY]], ['Trasa', 'route', RIDE, [RIDE]], ['GTA', 'climb', GTA, [GTA]], ['Czat', 'chat', CHAT, [CHAT]], ['Ekipa', 'person', ACCOUNT, [ACCOUNT]], ['Notatki', 'notes', NOTES, [NOTES]], ['Ustawienia', 'tune', SETTINGS, [SETTINGS]]].filter(t => configured || t[2] !== CHAT && t[2] !== ACCOUNT);
function TabBar({ page, unread, onGo, onMenu }) {
  const tabs = TABS.filter(t => t[2] !== CHAT || chat.open), box = useRef(null), at = tabs.findIndex(t => t[3].includes(page));
  useEffect(() => { const b = box.current, c = b.children[at]; if (c && (c.offsetLeft < b.scrollLeft || c.offsetLeft + c.offsetWidth > b.scrollLeft + b.clientWidth)) b.scrollTo({ left: c.offsetLeft - c.offsetWidth }); }, [at]);
  const tab = (label, icon, on, dot, click) => html`<button type="button" key=${label} class=${on ? 'on' : ''} aria-current=${on ? 'page' : undefined} onClick=${click}><i><${Icon} name=${icon}/>${dot && html`<em class="dot" role="img" aria-label="Nowe wiadomości na czacie"/>`}</i>${label}</button>`;
  return html`<nav class="tabbar"><div class="quick" ref=${box}>${tabs.map(([label, icon, to], i) => tab(label, icon, i === at, to === CHAT && unread > 0, () => onGo(to)))}</div>${tab('Menu', 'menu', at < 0, false, onMenu)}</nav>`;
}

/** Dane garażu; każda zmiana od razu trafia do pamięci telefonu. */
const garage = { data: null, reminders: [] };
const threshold = () => reminders.get('threshold', 3);
const planOf = b => servicePlan(b, garage.data.services, threshold(), ridingLevel(garage.data));
/** Praca wykonana albo przesunięta przestaje być przypomnieniem. */
function remind() { const d = garage.data, fresh = dueReminders(d, settings.notifySoon, settings.notifyOverdue), old = garage.reminders.filter(r => d.bikes.some(b => b.id === r.bikeId)); for (const { bike, items } of fresh) for (const i of items) if (!old.some(r => r.bikeId === bike.id && r.category === i.task.category)) old.push({ bikeId: bike.id, category: i.task.category }); garage.reminders = old; }
function update(next) {
  const old = garage.data, d = withMeterReadings(next, old); garage.data = d;
  try { saveData(d); } catch { toast('Brak miejsca w pamięci telefonu. Zmiana może się nie zapisać.', true); }
  // Nowy motocykl i ręczna zmiana interwałów nie wywołują serii przypomnień.
  for (const b of d.bikes) { const before = old.bikes.find(x => x.id === b.id); if (!before || d.level !== old.level || JSON.stringify({ ...before, hours: b.hours }) !== JSON.stringify(b)) rememberPlan(b.id, planOf(b)); }
  remind(); if (d.activeId !== old.activeId) ride.setBike(d.activeId); changed();
}
const activeBike = d => d.bikes.find(b => b.id === d.activeId) || d.bikes[0];
const nextBikeId = d => nextId([...d.bikes.map(b => b.id), ...d.services.map(s => s.bikeId), ...d.notes.map(n => n.bikeId), ...Tracks.records().map(r => r.bikeId)]);

function FeatureRequest({ bike, onDismiss }) {
  const [title, setTitle] = useState(''), [text, setText] = useState(''), [model, setModel] = useState(bike.name), [mth, setMth] = useState(hours(bike.hours));
  const send = () => { openLink(`mailto:cajos22@gmail.com?subject=${encodeURIComponent(`Sugestia ${APP_NAME} (Web iOS): ${title}`)}&body=${encodeURIComponent(`Tytuł / obszar: ${title}\n\nOpis: ${text}\n\nModel moto: ${model}\nObecne mth: ${mth}`)}`); onDismiss(); };
  return html`<${Dialog} title="Poproś o nową funkcję" onDismiss=${onDismiss} actions=${html`<${Btn} kind="text" onClick=${onDismiss}>Anuluj<//><${Btn} kind="text" onClick=${send}>Otwórz pocztę<//>`}><${Field} label="Tytuł / obszar" value=${title} onInput=${setTitle}/><${Field} label="Opis pomysłu" value=${text} onInput=${setText} multi/><${Field} label="Model moto (opcjonalnie)" value=${model} onInput=${setModel}/><${Field} label="Obecne mth (opcjonalnie)" value=${mth} onInput=${setMth}/><//>`;
}
function ManualScreen({ bike }) {
  const [query, setQuery] = useState(() => [bike.brand, bike.name, bike.year, bike.engineCycle, bike.category, 'service', 'manual', 'pdf'].filter(Boolean).join(' ')), search = q => openLink('https://www.google.com/search?q=' + encodeURIComponent(q));
  return html`<${SectionHeader} title="Technikalia serwisowe" subtitle=${`Dopasowane do ${bike.brand} ${bike.name}`}/><${Field} label="Zapytanie (możesz dopisać rok)" value=${query} onInput=${setQuery} multi rows=${2}/><${Btn} class="wide" onClick=${() => search(query)}>Szukaj instrukcji serwisowej (PDF)<//>
    <${Btn} kind="outline" class="wide" onClick=${() => search(`${query.replace(/\s+service\s+manual\s+pdf$/i, '')} owner's manual parts catalog`)}>Szukaj instrukcji obsługi i katalogu części<//><${Btn} kind="text" class="wide" onClick=${() => navigator.clipboard.writeText(query).then(() => toast('Skopiowano zapytanie'), () => toast('Nie udało się skopiować'))}>Kopiuj zapytanie<//>`;
}
function Home({ data, bike, plan, finished, go, onService, onMth, onEdit, onAdd, onDelete }) {
  const next = plan.find(i => i.state !== UNKNOWN), engine = plan.find(i => i.task.category === ENGINE), cylinder = [bike.cylinderCoating !== 'Nieokreślone' && bike.cylinderCoating, bike.pistonSelection !== 'Nieokreślone' && `selekcja ${bike.pistonSelection}`, bike.cylinderNote].filter(Boolean).join(' • '), track = ride.saved[0], note = [...data.notes].sort((a, b) => b.id - a.id)[0], date = s => +(parseServiceDate(s.date) || 0);
  const latest = data.services.filter(s => s.bikeId === bike.id).sort((a, b) => date(b) - date(a) || b.id - a.id)[0], due = garage.reminders.map(r => { const b = data.bikes.find(x => x.id === r.bikeId); return b && { b, i: planOf(b).find(i => i.task.category === r.category) }; }).filter(x => x?.i && ['SOON', 'OVERDUE'].includes(x.i.state));
  return html`<${InstallHint}/><${IosTipsHint} onOpen=${() => go(TIPS)}/>${due.length > 0 && html`<div class="card" style=${{ borderColor: COLORS.soon }}><b class="title">${due.length === 1 ? `Serwis: ${due[0].i.task.title}` : `Serwis: prace do zaplanowania (${due.length})`}</b>${due.slice(0, 6).map(({ b, i }) => html`<p style=${{ color: stateColor(i.state) }}>${data.bikes.length > 1 ? `${b.name} • ` : ''}${i.task.title}: ${dueLabel(i).toLowerCase()}</p>`)}
      <div class="row end"><${Btn} kind="text" onClick=${() => { garage.reminders = []; changed(); }}>Rozumiem<//><${Btn} kind="tonal" onClick=${() => { const first = due[0]; garage.reminders = []; if (first.b.id !== data.activeId) update({ ...data, activeId: first.b.id }); go(PLAN, first.i.task.category); }}>Pokaż plan<//></div></div>`}
    <${BikeHero} bike=${bike} driver=${data.driver} onMth=${onMth} onClick=${() => onEdit(bike)}/>
    ${settings.mthMode === ASK && finished.map(([b, rides]) => html`<${SessionCard} key=${`mth${b.id}`} bike=${b} rides=${rides} onAdd=${v => update(addMth(garage.data, b.id, v, 'SESSION', rides))} onSkip=${() => update(addMth(garage.data, b.id, 0, 'SKIPPED', rides))}/>`)}
    <div class="tiles"><${HubTile} title="Najbliższy serwis" photo=${photo(workPhoto(next?.task.category))} icon="schedule" headline=${next?.task.title ?? '—'} detail=${next ? dueLabel(next) : 'Uzupełnij historię'} color=${stateColor(next?.state ?? UNKNOWN)} onClick=${() => go(PLAN)}/><${HubTile} title="Ostatni serwis" photo=${photo(workPhoto(latest?.category), 2)} icon="history" headline=${latest?.category ?? 'Brak wpisów'} detail=${latest ? `${latest.date} • ${hours(latest.hours)} mth` : 'Dodaj pierwszy'} onClick=${() => go(HISTORY)}/>
      <${HubTile} class="across" title=${ENGINE} photo=${photo('korba', 1)} icon="piston" headline=${dueLabel(engine)} detail=${html`${workLine(engine)}${cylinder && html`<br/>Cylinder: ${cylinder}`}`} color=${stateColor(engine.state)} onClick=${() => onService(ENGINE)}/>
      <${HubTile} title="Trasy" photo=${photo('trasy')} icon="route" headline=${track ? kmLabel(track.distanceKm) : 'Brak tras'} detail=${track ? routeLabel(track) : 'Nagraj lub zaimportuj'} onClick=${() => go(RIDE)}/><${HubTile} title="Notatki" photo=${photo('notatki')} icon="notes" headline=${notesCount(data.notes.length)} detail=${note?.title ?? 'Zapisz pierwszą'} onClick=${() => go(NOTES)}/></div>
    <${CrewTile} onClick=${() => go(GTA)}/>
    <b>Co i kiedy</b><div class="hints">${plan.slice(0, 8).map((i, n) => html`<${ServiceHint} photo=${photo('jazda', n)} key=${i.task.category} item=${i} onClick=${() => onService(i.task.category)}/>`)}</div>
    <div class="row"><b class="grow">Motocykle</b><${Btn} kind="text" icon="add" onClick=${onAdd}>Dodaj motocykl<//></div>
    ${data.bikes.map((b, n) => { const on = b.id === bike.id; return html`<div key=${b.id} class=${`card row bike ${on ? 'selected' : ''}`}><${Fot} photo=${photo('jazda', n + 8)}/><${Medallion} key=${b.brand} brand=${b.brand} size=${40} ring=${1} enduro=${b.category === 'Enduro'}/><button type="button" class="plain grow" onClick=${() => { if (!on) update({ ...data, activeId: b.id }); }}><b>${b.brand} ${b.name}</b><small class="muted">${hours(b.hours)} mth • ${b.category} • ${b.engineCycle}${on ? '' : ' • dotknij, aby wybrać'}</small></button><${IconBtn} icon="edit" size=${20} class="accent" label=${`Edytuj ${b.name}`} onClick=${() => onEdit(b)}/>${data.bikes.length > 1 && html`<${IconBtn} icon="delete" size=${20} color=${COLORS.late} label=${`Usuń ${b.name}`} onClick=${() => onDelete(b)}/>`}</div>`; })}`;
}

const fromPush = location.search === '?czat'; if (fromPush) history.replaceState(null, '', './');
function App() {
  const [known] = useState(garage.data.onboarded);
  useApp(); const { data } = garage, bike = activeBike(data), level = levelFrom(data.level), accent = useMemo(() => brandAccent(bike.brand), [bike.brand]);
  const [page, setPage] = useState(fromPush && configured ? CHAT : ride.recordingId ? RIDE : HOME), [highlight, setHighlight] = useState(null), [menu, setMenu] = useState(false), [wizard, setWizard] = useState(!data.onboarded), [welcome, setWelcome] = useState(() => needsInstall(data.onboarded)), [android, setAndroid] = useState(needsAndroidInfo), [draft, setDraft] = useState(null), [open, setOpen] = useState(null), [selected, setSelected] = useState(null), [editor, setEditor] = useState(null), [editing, setEditing] = useState(null), [removingBike, setRemovingBike] = useState(null), [removingEntry, setRemovingEntry] = useState(null), [now, setNow] = useState(Date.now()), scroll = useRef(null);
  const plan = useMemo(() => planOf(bike), [bike, data.services, data.level, threshold(), Math.floor(now / 3600000)]), go = (p, mark = null) => { setPage(p); setHighlight(mark); setMenu(false); }, close = () => setOpen(null), riding = page === RIDE || page === GTA;
  useEffect(() => { const s = document.documentElement.style; for (const [k, v] of [['--accent', accent.primary], ['--accent2', accent.secondary], ['--container', accent.container], ['--onaccent', accent.onPrimary]]) s.setProperty(k, v); }, [accent]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60000), f = () => { if (!document.hidden) { setNow(Date.now()); remind(); } }; document.addEventListener('visibilitychange', f); return () => { clearInterval(t); document.removeEventListener('visibilitychange', f); }; }, []);
  useEffect(() => { ride.setActive(riding && !wizard); if (scroll.current && page !== CHAT) scroll.current.scrollTop = 0; }, [page, wizard]);
  useEffect(() => { crew.bikeName = `${bike.brand} ${bike.name}`; ride.lanes = crew.lanes; ride.allowed = crew.allowed; });
  useEffect(() => { if (data.onboarded) shareBike(bike); }, [data.onboarded, bike.brand, bike.name, bike.cc, bike.year, bike.engineCycle]);
  // Poza jazdą sprawdzamy co minutę, czy są nowe wiadomości; sam czat robi to częściej.
  useEffect(() => { if (riding || page === CHAT) return; const f = () => { if (!document.hidden) chat.sync(); }, t = setInterval(f, 60000); f(); document.addEventListener('visibilitychange', f); return () => { clearInterval(t); document.removeEventListener('visibilitychange', f); }; }, [riding, page === CHAT]);
  // Dotknięcie powiadomienia otwiera czat, ale nie przerywa kreatora.
  useEffect(() => { const on = e => { if (e.data?.type === 'open-czat') go(CHAT); }; navigator.serviceWorker?.addEventListener('message', on); return () => navigator.serviceWorker?.removeEventListener('message', on); }, []);
  useBack(() => go(page === GTA ? RIDE : HOME), page !== HOME && !wizard);
  const finished = settings.mthMode === OFF ? [] : data.bikes.map(b => [b, finishedRides(data, b.id, now, settings.mthGap * 3600000, !!ride.recordingId)]).filter(([, r]) => ridesMth(r, settings.mthCorrection) > 0);
  useEffect(() => { if (settings.mthMode === AUTO) for (const [b, rides] of finished) { const add = ridesMth(rides, settings.mthCorrection); update(addMth(garage.data, b.id, add, 'SESSION', rides)); toast(`${b.name}: doliczono ${hours(add)} mth`, true); } });
  const saveBike = f => update({ ...garage.data, bikes: garage.data.bikes.map(b => b.id === bike.id ? f(b) : b) }), item = plan.find(i => i.task.category === selected);
  if (android) return html`<div class="backdrop"/><main class="scroll"><${AndroidInfo} driver=${data.driver} level=${level} onProfile=${(nick, lv) => update({ ...withLevel(garage.data, lv), driver: nick })} onStay=${() => setAndroid(false)}/></main><${Toasts}/>`;
  if (welcome) return html`<div class="backdrop"/><main class="scroll"><${Welcome} onStay=${() => setWelcome(false)}/></main><${Toasts}/>`;
  if (wizard) return html`<div class="backdrop"/><main class="scroll"><${Onboarding} data=${data} id=${data.onboarded ? nextBikeId(data) : data.activeId} base=${newBike(0)} onSkip=${() => { update({ ...data, onboarded: true }); setWizard(false); }} onSave=${d => { update(d); setWizard(false); go(HOME); }}/></main><${Toasts}/>`;
  const bar = !riding || !ride.fullscreen && (page !== RIDE || !ride.guided);
  return html`<div class="backdrop"/>${!riding && html`<header class="topbar"><b>${bike.brand} ${bike.name}</b><${IconBtn} icon="info" label="O aplikacji" onClick=${() => go(ABOUT)}/></header><div class="shareline top"><${SharePill}/></div>`}
    ${riding ? html`<main class="ridepage">${page === RIDE ? html`<${RouteScreen} accent=${accent.primary} mth=${bike.hours} onGta=${() => go(GTA)} onPublish=${(record, type) => { crew.editing = { record, type }; go(GTA); }}/>` : html`<${GtaScreen} accent=${accent.primary} onBack=${() => go(RIDE)} onRide=${() => go(RIDE)} onAccount=${() => go(ACCOUNT)}/>`}</main>`
    : html`<main class="scroll" ref=${scroll}><div class="page" key=${page}>${
      page === HOME ? html`<${Home} data=${data} bike=${bike} plan=${plan} finished=${finished} go=${go} onService=${setSelected} onMth=${() => setOpen('mth')} onEdit=${setEditing} onAdd=${() => setEditing(newBike(nextBikeId(data)))} onDelete=${setRemovingBike}/>`
      : page === PLAN ? html`<${ServicePlanScreen} bike=${bike} level=${level} plan=${plan} highlight=${highlight} onOpen=${setSelected} onAdd=${() => setEditor('Olej')} onHistory=${() => go(HISTORY)} onLevel=${() => setOpen('level')} onPct=${() => setOpen('pct')} onApply=${() => saveBike(b => plan.flatMap(i => i.parts ?? [i]).filter(i => i.tooLong).reduce((x, i) => withInterval(x, i.task.category, i.task.everyMth), b))}/>`
      : page === HISTORY ? html`<${ServiceHistory} key=${bike.id} services=${data.services} bikes=${data.bikes} activeId=${bike.id} onPlan=${() => go(PLAN)} onAdd=${() => setEditor('Olej')} onDelete=${setRemovingEntry}/>`
      : page === NOTES ? html`<${NotesScreen} notes=${data.notes} bikes=${data.bikes} activeId=${bike.id} draft=${draft} onDraft=${setDraft} onSave=${n => update({ ...data, notes: data.notes.some(x => x.id === n.id) ? data.notes.map(x => x.id === n.id ? n : x) : [...data.notes, { ...n, id: nextId(data.notes.map(x => x.id)) }] })} onDelete=${id => update({ ...garage.data, notes: garage.data.notes.filter(n => n.id !== id) })}/>`
      : page === MANUAL ? html`<${ManualScreen} key=${bike.id} bike=${bike}/>`
      : page === ACCOUNT ? html`<${AccountScreen} driver=${data.driver} level=${level} onProfile=${(nick, lv) => update({ ...withLevel(garage.data, lv), driver: nick })}/>`
      : page === CHAT ? html`<${ChatScreen} onAccount=${() => go(ACCOUNT)}/>`
      : page === SETTINGS ? html`<${SettingsScreen} data=${data} recording=${!!ride.recordingId} onDriver=${driver => update({ ...garage.data, driver })} onLevel=${() => setOpen('level')} onAccount=${() => go(ACCOUNT)} onAbout=${() => go(ABOUT)} onRestored=${() => { sessionStorage.setItem('sb.toast', 'Kopia przywrócona'); location.reload(); }}/>`
      : page === TUTORIAL ? html`<${TutorialScreen} onGo=${go}/>`
      : page === TIPS ? html`<${IosTipsScreen}/>`
      : html`<${AboutScreen} driver=${data.driver} level=${level} onProfile=${(nick, lv) => update({ ...withLevel(garage.data, lv), driver: nick })} onRequest=${() => setOpen('request')} onWizard=${() => setWizard(true)}/>`}</div></main>`}
    ${bar && html`<${TabBar} page=${page} unread=${chat.unread} onGo=${go} onMenu=${() => setMenu(true)}/>`}
    ${menu && html`<${Sheet} onDismiss=${() => setMenu(false)} label="Menu">${MENU.map(([title, items]) => html`<section class="menugroup"><h2>${title}</h2><div>${items.filter(([p]) => p === CHAT ? configured && chat.open : p !== ACCOUNT || configured).map(([p, icon, short]) => html`<button type="button" class=${`menuitem ${p === page ? 'on' : ''}`} aria-current=${p === page ? 'page' : undefined} onClick=${() => go(p)}><${Icon} name=${icon}/><span>${short || p}</span>${p === CHAT && chat.unread > 0 && html`<b class="count" aria-label=${`Nieprzeczytane: ${chat.unread}`}>${chat.unread > 99 ? '99+' : chat.unread}</b>`}</button>`)}</div></section>`)}<//>`}
    ${!ride.guided && !ride.recordingId && html`<${WhatsNew} known=${known}/>`}
    ${open === 'level' && html`<${LevelDialog} data=${data} onDismiss=${close} onSave=${v => { update(withLevel(data, v)); close(); }}/>`}${open === 'pct' && html`<${PctDialog} bike=${bike} level=${level} onDismiss=${close} onSave=${(pct, all) => { saveBike(b => withPct(b, level, pct, all)); close(); }}/>`}${open === 'request' && html`<${FeatureRequest} bike=${bike} onDismiss=${close}/>`}${open === 'mth' && html`<${MthSheet} bike=${bike} data=${data} recording=${!!ride.recordingId} onChange=${update} onDismiss=${close}/>`}
    ${item && html`<${ServiceDetail} key=${selected} bike=${bike} level=${level} item=${item} onDismiss=${() => setSelected(null)} onDone=${() => { setSelected(null); setEditor(item.task.category); }} onCorrect=${f => { saveBike(f); setSelected(null); }}/>`}
    ${editor && html`<${ServiceEditor} bike=${bike} initial=${editor} id=${nextId(data.services.map(s => s.id))} onDismiss=${() => setEditor(null)} onSave=${(s, updated) => { update({ ...data, services: [...data.services, s], bikes: data.bikes.map(b => b.id === bike.id ? afterService(updated, s, data.services) : b) }); setEditor(null); }}/>`}
    ${removingEntry && html`<${Confirm} title="Usunąć wpis serwisowy?" text=${`${removingEntry.category} • ${removingEntry.date} • ${hours(removingEntry.hours)} mth. Tej operacji nie można cofnąć.`} onDismiss=${() => setRemovingEntry(null)} onConfirm=${() => { const s = removingEntry, left = data.services.filter(x => x.id !== s.id); update({ ...data, services: left, bikes: data.bikes.map(b => b.id === s.bikeId ? afterRemoval(b, s, left) : b) }); setRemovingEntry(null); }}/>`}
    ${removingBike && html`<${Confirm} title="Usunąć motocykl?" text=${`${removingBike.brand} ${removingBike.name} (${hours(removingBike.hours)} mth) zniknie z garażu. Historia serwisów i notatki pozostaną oznaczone jako „Usunięty motocykl”.`} onDismiss=${() => setRemovingBike(null)} onConfirm=${() => { const left = data.bikes.filter(b => b.id !== removingBike.id); if (left.length) update({ ...data, bikes: left, activeId: data.activeId === removingBike.id ? left[0].id : data.activeId }); setRemovingBike(null); }}/>`}
    ${editing && html`<${BikeEditor} key=${editing.id} bike=${editing} level=${ridingLevel(data)} onDismiss=${() => setEditing(null)} onSave=${b => { const known = data.bikes.some(x => x.id === b.id); update({ ...data, bikes: known ? data.bikes.map(x => x.id === b.id ? b : x) : [...data.bikes, b], activeId: known ? data.activeId : b.id }); setEditing(null); }}/>`}<${Toasts}/>`;
}

/** Nowa wersja pobiera się w tle i zaczyna działać po ponownym otwarciu aplikacji. */
async function serviceWorker() {
  if (!('serviceWorker' in navigator)) return;
  try { const r = await navigator.serviceWorker.register('sw.js'); r.addEventListener('updatefound', () => { const w = r.installing; w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) toast('Pobrano nową wersję. Zamknij i otwórz aplikację, aby ją wczytać.', true); }); }); }
  catch (e) { console.warn('Praca offline niedostępna', e); }
}
async function start() {
  applyScale(); const splash = document.getElementById('splash'), shown = Date.now(), wait = new Promise(ok => setTimeout(ok, 1100));
  try { await Tracks.init(); } catch (e) { splash.innerHTML = '<p>Nie mogę otworzyć pamięci przeglądarki. Wyłącz tryb prywatny i otwórz aplikację ponownie.</p>'; console.error(e, Date.now() - shown); return; }
  garage.data = loadData(); garage.data.activeId = activeBike(garage.data).id; ride.bikeId = garage.data.activeId; remind();
  ride.onEngine = r => update(addRide(garage.data, r)); ride.onResult = crew.submit; ride.onLane = crew.riddenLane;
  await ride.restore().catch(console.error); crew.resume?.(); rideBase.sync(); addEventListener('online', () => rideBase.sync()); navigator.storage?.persist?.(); serviceWorker().then(push.refresh); await wait;
  render(html`<${App}/>`, document.getElementById('app')); splash.remove();
  const message = sessionStorage.getItem('sb.toast'); if (message) { sessionStorage.removeItem('sb.toast'); toast(message); }
}
start();
