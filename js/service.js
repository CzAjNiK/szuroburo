// Plan serwisowy, historia i notatki. Odpowiedniki: ServiceScreens.kt i NotesScreen.kt
import { html, useState, useMemo, useBack, Icon, Btn, IconBtn, Field, Select, Progress, Dialog, Confirm, SectionHeader, EmptyState, Card, openLink, COLORS, Fot } from './ui.js';
import { hours, mthText, parseMth, dateText, today, parseServiceDate, serviceProfile, baselineOf, LEVELS, levelName, levelChanges, levelFrom, OVERDUE, SOON, OK, UNKNOWN } from './garage.js';
import { stampText } from './gta.js';

export const stateColor = s => ({ [OVERDUE]: COLORS.late, [SOON]: COLORS.soon, [OK]: COLORS.good, [UNKNOWN]: COLORS.muted })[s];
/** Najkrótsza odpowiedź na pytanie „kiedy”: decyduje bliższy z terminów mth i kalendarzowego. */
export function dueLabel({ leftMth: mth, leftDays: days }) {
  if (mth == null && days == null) return 'Brak wpisu';
  if (days != null && (mth == null || days / 10 < mth)) return days < 0 ? `Po terminie ${-days} dni` : days > 60 ? `Za ${Math.floor(days / 30)} mies.` : `Za ${days} dni`;
  return mth < 0 ? `Po terminie ${hours(-mth)} mth` : mth === 0 ? 'Teraz' : `Za ${hours(mth)} mth`;
}
export const everyLabel = (task, interval = task.everyMth) => [interval != null && `co ${mthText(interval)} mth`, task.everyMonths && (task.everyMonths === 12 ? 'co rok' : `co ${task.everyMonths} mies.`)].filter(Boolean).join(' lub ');
const capital = t => t.charAt(0).toUpperCase() + t.slice(1);
export const MthField = ({ value, onInput, label, error, hint }) => html`<${Field} label=${label} value=${value} onInput=${onInput} inputmode="decimal" error=${error} hint=${error ? hint : null}/>`;
const Tabs = ({ history, onSelect }) => html`<div class="tabs" role="tablist"><button type="button" role="tab" aria-selected=${!history} onClick=${() => onSelect(false)}>Plan</button><button type="button" role="tab" aria-selected=${history} onClick=${() => onSelect(true)}>Historia</button></div>`;

const PlanRow = ({ item, marked, onClick }) => { const color = stateColor(item.state); return html`<${Card} class=${marked ? 'selected' : ''} onClick=${onClick}><div class="row"><div class="grow"><b>${item.task.title}</b><small class="muted">${item.task.action}</small></div><div class="end"><b class="small" style=${{ color }}>${dueLabel(item)}</b><small class="muted">${everyLabel(item.task, item.interval)}</small></div></div>
  ${item.leftMth != null && item.interval > 0 && html`<div style=${{ '--accent': color }}><${Progress} value=${1 - item.leftMth / item.interval}/></div>`}<//>`; };
export function ServicePlanScreen({ bike, level, plan, highlight, onOpen, onAdd, onApply, onHistory, onLevel }) {
  const profile = useMemo(() => serviceProfile(bike, level ?? 2), [bike, level]), [unfolded, setUnfolded] = useState(false), by = s => plan.filter(i => i.state === s), overdue = by(OVERDUE), soon = by(SOON), unknown = by(UNKNOWN), long = plan.filter(i => i.tooLong);
  const rows = list => list.map(i => html`<${PlanRow} key=${i.task.category} item=${i} marked=${highlight === i.task.category} onClick=${() => onOpen(i.task.category)}/>`), section = (title, list) => list.length > 0 && html`<b class="title">${title}</b>${rows(list)}`;
  return html`<${Tabs} history=${false} onSelect=${onHistory}/><${Card}><b class="title">${bike.brand} ${bike.name} • ${hours(bike.hours)} mth</b>
      <p style=${{ color: stateColor(overdue.length ? OVERDUE : soon.length ? SOON : OK) }}>${overdue.length ? `Do zrobienia teraz: ${overdue.length}${soon.length ? ` • wkrótce: ${soon.length}` : ''}` : soon.length ? `Wkrótce: ${soon.length}` : 'Nic nie jest po terminie'}</p>
      <b class="small accent">${profile.source}</b><p class="small muted">${profile.note}</p><${Btn} kind="outline" class="wide" icon="tune" onClick=${onLevel}>${level ? `Styl jazdy: ${levelName(level)}` : 'Wybierz styl jazdy'}<//>
      <p class=${`small ${level ? 'muted' : 'soon'}`}>${level ? profile.levelNote : `Do czasu wyboru terminy są jak dla poziomu ${levelName(2)}.`}</p><${Btn} class="wide" icon="add" onClick=${onAdd}>Dodaj serwis<//>
      ${profile.url && html`<${Btn} kind="text" icon="search" onClick=${() => openLink(profile.url)}>Otwórz źródło harmonogramu<//>`}<//>
    ${section('Zrób teraz', overdue)}${section('Wkrótce', soon)}
    ${long.length > 0 && html`<${Card} style=${{ borderColor: COLORS.soon }}><b class="soon">Interwały dłuższe niż ${profile.url ? 'w instrukcji' : 'w planie'}</b>${long.map(i => html`<p>${i.task.title}: masz ${mthText(i.interval)}, zalecane ${mthText(i.task.everyMth)} mth</p>`)}<div><${Btn} kind="outline" onClick=${onApply}>Ustaw zalecane<//></div><//>`}
    ${section('Później', by(OK))}
    ${unknown.length > 0 && html`<${Card} onClick=${() => setUnfolded(!unfolded)}><b>Bez terminu: ${unknown.length}</b><small class="muted">Brakuje daty lub mth ostatniego wykonania. ${unfolded ? 'Dotknij, aby zwinąć.' : 'Dotknij, aby zobaczyć i uzupełnić.'}</small><//>${unfolded && rows(unknown)}`}`;
}
/** Podpowiedzi na stronie głównej: co i kiedy, od najpilniejszych. */
export const ServiceHint = ({ item, onClick, photo }) => html`<${Card} class="hint" onClick=${onClick}><${Fot} photo=${photo}/><b class="small line" style=${{ color: item.state === OK ? 'var(--accent)' : stateColor(item.state) }}>${item.state === UNKNOWN ? `${capital(everyLabel(item.task, item.interval))} • brak wpisu` : dueLabel(item)}</b><b class="line">${item.task.title}</b><small class="muted two-lines">${item.task.action}</small><//>`;

export function ServiceDetail({ bike, item, onDone, onCorrect, onDismiss }) {
  const [correcting, setCorrecting] = useState(false), { task, interval } = item, recommended = everyLabel(task);
  if (correcting) return html`<${Correction} bike=${bike} item=${item} onDismiss=${() => setCorrecting(false)} onSave=${onCorrect}/>`;
  const last = [item.lastHours != null && `${hours(item.lastHours)} mth`, item.lastDate && dateText(item.lastDate)].filter(Boolean).join(' • ') || 'brak wpisu';
  return html`<${Dialog} title=${task.title} onDismiss=${onDismiss} actions=${html`${baselineOf(bike, task.category) != null ? html`<${Btn} kind="text" onClick=${() => setCorrecting(true)}>Popraw termin<//>` : html`<${Btn} kind="text" onClick=${onDismiss}>Zamknij<//>`}<${Btn} onClick=${onDone}>${item.state === UNKNOWN ? 'Wpisz serwis' : 'Wykonane'}<//>`}>
    <b class="title" style=${{ color: stateColor(item.state) }}>${dueLabel(item)}${item.leftMth != null && ` (przy ${hours(item.lastHours + interval)} mth)`}</b><p>Ostatnio: ${last}</p>
    ${interval != null && interval !== task.everyMth ? html`<p>Twój interwał: co ${mthText(interval)} mth</p>${recommended && html`<p class=${item.tooLong ? 'soon' : 'muted'}>Zalecany: ${recommended}</p>`}` : recommended && html`<p>Zalecany interwał: ${recommended}</p>`}<hr/>
    <b>${task.action}</b>${task.steps.map(s => html`<p>• ${s}</p>`)}${task.parts && html`<p class="accent">${task.parts}</p>`}${task.together && html`<p class="muted">Przy okazji: ${task.together.charAt(0).toLowerCase() + task.together.slice(1)}</p>`}<//>`;
}
function Correction({ bike, item, onDismiss, onSave }) {
  const [last, setLast] = useState(hours(item.lastHours ?? bike.hours)), [every, setEvery] = useState(hours(item.interval ?? 0)), l = parseMth(last), e = parseMth(every), lOk = l != null && l >= 0 && l <= bike.hours, eOk = e > 0;
  return html`<${Dialog} title=${`Popraw termin: ${item.task.title}`} onDismiss=${onDismiss} actions=${html`<${Btn} kind="text" onClick=${onDismiss}>Anuluj<//><${Btn} kind="text" disabled=${!lOk || !eOk} onClick=${() => onSave(l, e)}>Zapisz<//>`}>
    <${MthField} label="Ostatnio wykonano przy mth" value=${last} onInput=${setLast} error=${!lOk} hint=${`Od 0 do ${hours(bike.hours)} mth`}/><${MthField} label="Interwał mth" value=${every} onInput=${setEvery} error=${!eOk} hint="Musi być większy od zera"/><p class="small muted">Zmiana nie dodaje wpisu do historii.</p><//>`;
}
const options = a => a.map(x => ({ id: x, label: x }));
export const COATINGS = options(['Nicasil', 'Tuleja', 'Inne', 'Nieokreślone']), SELECTIONS = options(['A', 'B', 'C', 'D', 'Po szlifie / nadwymiar', 'Nieokreślone']);
export function ServiceEditor({ bike, initial, id, onDismiss, onSave }) {
  const tasks = useMemo(() => serviceProfile(bike, 2).tasks, [bike]), [category, setCategory] = useState(initial), [mth, setMth] = useState(hours(bike.hours)), [date, setDate] = useState(today()), [cost, setCost] = useState(''), [note, setNote] = useState('');
  const [coating, setCoating] = useState(bike.cylinderCoating), [selection, setSelection] = useState(bike.pistonSelection), [measure, setMeasure] = useState(bike.cylinderNote), cylinder = category === 'Stan cylindra';
  const m = parseMth(mth), mOk = m != null && m >= 0 && m <= bike.hours, d = parseServiceDate(date), dOk = d && d <= new Date(), c = cost.trim() ? parseMth(cost) : 0, cOk = c != null && c >= 0, titles = tasks.map(t => ({ id: t.category, label: t.title }));
  const save = () => {
    const text = cylinder ? [note, `${coating} • ${selection}`, measure].filter(t => t.trim()).join('\n') : note;
    onSave({ id, bikeId: bike.id, category, date: date.trim(), hours: m, cost: c, note: text }, cylinder ? { ...bike, cylinderCoating: coating, pistonSelection: selection, cylinderNote: measure } : category === 'Korba' && note.trim() ? { ...bike, crankNote: note } : bike);
  };
  return html`<${Dialog} title="Wykonany serwis" onDismiss=${onDismiss} actions=${html`<${Btn} kind="text" onClick=${onDismiss}>Anuluj<//><${Btn} disabled=${!mOk || !dOk || !cOk} onClick=${save}>Zapisz<//>`}>
    <${Select} label="Rodzaj prac" value=${category} options=${[...titles, ...(titles.some(t => t.id === category) || category === 'Inny serwis' ? [] : options([category])), { id: 'Inny serwis', label: 'Inny serwis' }]} onChange=${setCategory}/>
    <${MthField} label="Licznik mth" value=${mth} onInput=${setMth} error=${!mOk} hint=${`Od 0 do ${hours(bike.hours)} mth`}/><${Field} label="Data (dd.MM.rrrr)" value=${date} onInput=${setDate} error=${!dOk} hint=${dOk ? null : 'Podaj datę nie późniejszą niż dziś'}/>
    <${MthField} label="Koszt zł (opcjonalnie)" value=${cost} onInput=${setCost} error=${!cOk} hint="Podaj kwotę, np. 120,50"/><${Field} label="Notatka (opcjonalnie)" value=${note} onInput=${setNote} multi rows=${2}/>
    ${cylinder && html`<${Select} label="Powłoka cylindra" value=${coating} options=${COATINGS} onChange=${setCoating}/><${Select} label="Selekcja cylindra / tłoka" value=${selection} options=${SELECTIONS} onChange=${setSelection}/><${Field} label="Pomiar / notatka" value=${measure} onInput=${setMeasure}/>`}<//>`;
}
export function ServiceHistory({ services, bikes, activeId, onPlan, onAdd, onDelete }) {
  const [bikeId, setBike] = useState(activeId), [category, setCategory] = useState(''), stamp = s => +(parseServiceDate(s.date) || 0);
  const visible = services.filter(s => (!bikeId || s.bikeId === bikeId) && (!category || s.category === category)).sort((a, b) => stamp(b) - stamp(a) || b.id - a.id), nameOf = id => bikes.find(b => b.id === id)?.name ?? 'Usunięty motocykl';
  return html`<${Tabs} history onSelect=${onPlan}/><div class="row two"><${Select} label="Motocykl" value=${bikeId} options=${[{ id: 0, label: 'Wszystkie moto' }, ...bikes.map(b => ({ id: b.id, label: b.name }))]} onChange=${setBike}/><${Select} label="Prace" value=${category} options=${[{ id: '', label: 'Wszystkie prace' }, ...options([...new Set(services.map(s => s.category))].sort((a, b) => a.localeCompare(b, 'pl')))]} onChange=${setCategory}/></div>
    ${visible.length > 0 && html`<p class="muted">Wpisy: ${visible.length} • koszt: ${visible.reduce((n, s) => n + s.cost, 0).toFixed(2).replace('.', ',')} zł</p>`}<${Btn} class="wide" icon="add" onClick=${onAdd}>Dodaj serwis<//>
    ${!visible.length && html`<${EmptyState} icon="history" title="Brak wpisów" detail=${services.length ? 'Żaden wpis nie pasuje do wybranych filtrów.' : 'Dodaj pierwszy serwis, aby śledzić historię.'}/>`}
    ${visible.map(s => html`<${Card} key=${s.id}><div class="row"><div class="grow"><b class="title">${s.category}</b><small class="muted">${[!bikeId && nameOf(s.bikeId), s.date, `${hours(s.hours)} mth`, s.cost > 0 && `${hours(s.cost)} zł`].filter(Boolean).join(' • ')}</small>${s.note && html`<small class="muted pre">${s.note}</small>`}</div><${IconBtn} icon="delete" color=${COLORS.late} label=${`Usuń wpis: ${s.category}`} onClick=${() => onDelete(s)}/></div><//>`)}`;
}

// --- styl jazdy ---
export const LevelPicker = ({ value, onPick }) => html`<div role="radiogroup">${LEVELS.map(l => html`<button type="button" class="radiorow" role="radio" aria-checked=${value === l.id} onClick=${() => onPick(l.id)}><i class=${`radio ${value === l.id ? 'on' : ''}`}/><span>${l.label}<small>${l.hint}</small></span></button>`)}</div>`;
export function LevelDialog({ data, onDismiss, onSave }) {
  const current = levelFrom(data.level), [chosen, setChosen] = useState(current), fresh = chosen && chosen !== current, changes = useMemo(() => fresh ? levelChanges(data.bikes, current, chosen) : [], [chosen]);
  return html`<${Dialog} title="Styl jazdy" onDismiss=${onDismiss} actions=${html`<${Btn} kind="text" onClick=${onDismiss}>Anuluj<//><${Btn} kind="text" disabled=${!fresh} onClick=${() => onSave(chosen)}>Zapisz<//>`}><${LevelPicker} value=${chosen} onPick=${setChosen}/>
    ${fresh && html`<hr/>${!changes.length ? html`<p class="muted">Interwały zapisane w motocyklach się nie zmienią.</p>` : html`<b>Zmienią się interwały</b>${changes.map((c, i) => html`${c.bikeId !== changes[i - 1]?.bikeId && html`<b class="small accent">${c.bike}</b>`}<p>${c.category}: ${mthText(c.from)} → ${mthText(c.to)} mth</p>`)}`}<p class="small muted">Interwały wpisane przez Ciebie i historia serwisów zostają bez zmian.</p>`}<//>`;
}

// --- notatki; bikeId równe 0 oznacza cały garaż, updatedAt = 0 wpis sprzed wprowadzenia daty ---
export const notesCount = n => !n ? 'Brak notatek' : n === 1 ? '1 notatka' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? `${n} notatki` : `${n} notatek`;
const draftOf = n => ({ id: n.id, bikeId: n.bikeId, title: n.title, body: n.body, from: [n.bikeId, n.title, n.body].join('\n') });
/** Szkic trzyma ekran nadrzędny, więc przejście do innej zakładki go nie gubi. */
export function NotesScreen({ notes, bikes, activeId, draft, onDraft, onSave, onDelete }) {
  const [deleting, setDeleting] = useState(null), label = id => !id ? 'Cały garaż' : (b => b ? `${b.brand} ${b.name}` : 'Usunięty motocykl')(bikes.find(b => b.id === id)), note = notes.find(n => n.id === deleting);
  const save = () => { onSave({ id: draft.id, bikeId: draft.bikeId, title: draft.title.trim() || 'Notatka', body: draft.body.trim(), updatedAt: Date.now() }); onDraft(null); };
  return html`${draft ? html`<${NoteEditor} draft=${draft} bikes=${bikes} label=${label} onDraft=${onDraft} onSave=${save} onDelete=${() => setDeleting(draft.id)}/>` : html`<${SectionHeader} title="Notatki" subtitle=${notes.length ? `${notesCount(notes.length)} • zapisane lokalnie` : 'Zapisywane lokalnie na urządzeniu'}/><${Btn} class="wide" icon="add" onClick=${() => onDraft(draftOf({ id: 0, bikeId: activeId, title: '', body: '' }))}>Dodaj notatkę<//>
      ${!notes.length && html`<${EmptyState} icon="notes" title="Nie masz jeszcze notatek" detail="Zapisz ustawienia zawieszenia, numery części albo listę rzeczy do zrobienia."/>`}
      ${[...notes].sort((a, b) => b.id - a.id).map(n => html`<div class="card" key=${n.id}><button type="button" class="plain" onClick=${() => onDraft(draftOf(n))}><b class="title">${n.title}</b><small class="accent">${[label(n.bikeId), n.updatedAt > 0 && stampText(n.updatedAt)].filter(Boolean).join(' • ')}</small>${n.body && html`<span class="muted pre five-lines">${n.body}</span>`}</button><div class="row end"><${Btn} kind="text" icon="edit" onClick=${() => onDraft(draftOf(n))}>Edytuj<//><${Btn} kind="text" danger icon="delete" onClick=${() => setDeleting(n.id)}>Usuń<//></div></div>`)}`}
    ${note && html`<${Confirm} title="Usunąć notatkę?" text=${`Notatka „${note.title}” zostanie trwale usunięta.`} onDismiss=${() => setDeleting(null)} onConfirm=${() => { setDeleting(null); if (draft?.id === note.id) onDraft(null); onDelete(note.id); }}/>`}`;
}
function NoteEditor({ draft, bikes, label, onDraft, onSave, onDelete }) {
  const [asking, setAsking] = useState(false), dirty = [draft.bikeId, draft.title, draft.body].join('\n') !== draft.from, close = () => dirty ? setAsking(true) : onDraft(null), set = v => onDraft({ ...draft, ...v }); useBack(close);
  return html`<div class="noteeditor"><div class="row"><${IconBtn} icon="back" label="Wróć do listy notatek" onClick=${close}/><b class="big grow">${draft.id ? 'Edytuj notatkę' : 'Nowa notatka'}</b>${draft.id > 0 && html`<${IconBtn} icon="delete" color=${COLORS.late} label="Usuń notatkę" onClick=${onDelete}/>`}</div>
    <${Field} label="Tytuł" value=${draft.title} onInput=${title => set({ title })}/><${Field} class="fill" label="Treść" value=${draft.body} onInput=${body => set({ body })} multi rows=${8}/><${Select} label="Dotyczy" value=${draft.bikeId} options=${[...bikes.map(b => ({ id: b.id, label: label(b.id) })), ...(draft.bikeId && !bikes.some(b => b.id === draft.bikeId) ? [{ id: draft.bikeId, label: label(draft.bikeId) }] : []), { id: 0, label: label(0) }]} onChange=${bikeId => set({ bikeId })}/>
    <div class="row two"><${Btn} kind="outline" onClick=${close}>Anuluj<//><${Btn} disabled=${!draft.title.trim() && !draft.body.trim()} onClick=${onSave}>Zapisz<//></div></div>
    ${asking && html`<${Confirm} title="Odrzucić zmiany?" text="Niezapisany tekst zostanie utracony." yes="Odrzuć" no="Wróć do edycji" onDismiss=${() => setAsking(false)} onConfirm=${() => { setAsking(false); onDraft(null); }}/>`}`;
}
export { Icon };
