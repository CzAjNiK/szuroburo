// Panel admina aplikacji: inne ekipy, ich osoby i miejsca. Odpowiednik: AppPanel.kt
import { html, useState, useEffect, useRef, Icon, Btn, Field, Radio, Progress, Confirm, Sheet, PlaceBadge, openLink } from './ui.js';
import { account, api, PLACE, ROLES, roleLabel, SIGNED_OUT } from './community.js';
import { roadsUrl } from './map.js';
import { toast } from './settings.js';
import { dayText } from './places.js';

const people = n => `Osoby: ${n}`;
/** Pokazuje się tylko adminowi aplikacji; serwer i tak odrzuca każdą inną osobę. */
export function AppPanel({ onClosed }) {
  const [crews, setCrews] = useState(null), [openId, setOpen] = useState(null), [message, setMessage] = useState(''), [busy, setBusy] = useState(false), working = useRef(false);
  // Brak odpowiedzi, starsza baza albo brak uprawnień: panelu po prostu nie ma.
  useEffect(() => { let live = true; account.with(api.appCrews).then(c => live && setCrews(c), () => { }); return () => { live = false; }; }, []);
  const run = async (action, done) => {
    if (working.current) return; working.current = true; setBusy(true); setMessage('');
    try { await account.with(action); setCrews(await account.with(api.appCrews)); await done?.(); }
    catch (e) { if (e.code === SIGNED_OUT) onClosed(e.message); else setMessage(e.message || 'Nie udało się połączyć'); } finally { working.current = false; setBusy(false); }
  };
  if (!crews) return null;
  const crew = crews.find(c => c.id === openId);
  return html`<section class="card"><div class="row"><${Icon} name="tune" color="var(--accent)"/><b class="title grow">Admin aplikacji</b><${Btn} kind="text" disabled=${busy} onClick=${() => run(async () => { })}>${busy ? 'Pobieram…' : 'Odśwież'}<//></div>
      <p class="muted">${crews.length ? 'Inne ekipy na serwerze. Zmienisz ich nazwy, rangi, osoby i miejsca na mapie. Czatu i pozycji na żywo nie widać.' : 'Nie ma jeszcze innych ekip. Gdy jakaś powstanie, pojawi się tutaj.'}</p>${!crew && message && html`<p class="late">${message}</p>`}
      <div class="members">${crews.map(c => html`<div class="member" key=${c.id}><button type="button" class="plain" aria-label=${`Zarządzaj ekipą: ${c.name}`} onClick=${() => { setMessage(''); setOpen(c.id); }}><${Icon} name="moto"/><div class="grow"><b>${c.name}</b><small class="muted">${people(c.members.length)} • miejsca: ${c.places} • od ${dayText(c.created_at)}</small></div></button></div>`)}</div></section>
    ${crew && html`<${CrewSheet} key=${crew.id} crew=${crew} busy=${busy} error=${message} run=${run} onDismiss=${() => setOpen(null)}/>`}`;
}
function CrewSheet({ crew, busy, error, run, onDismiss }) {
  const [name, setName] = useState(crew.name), [places, setPlaces] = useState(null), [failed, setFailed] = useState(''), [picked, setPicked] = useState(null), [query, setQuery] = useState(''), [asking, setAsking] = useState(null);
  const load = async () => { setFailed(''); try { setPlaces(await account.with(s => api.appPlaces(s, crew.id))); } catch (e) { setFailed(e.message); } };
  useEffect(() => { load(); }, []);
  const toggle = id => setPicked(picked === id ? null : id), q = query.trim().toLocaleLowerCase('pl');
  const shown = (places ?? []).filter(p => !q || [p.name, p.author, PLACE[p.type]?.label].some(t => t?.toLocaleLowerCase('pl').includes(q)));
  const ask = (title, text, yes, action, done, safe) => setAsking({ title, text, yes, action, done, safe });
  return html`<${Sheet} onDismiss=${onDismiss} label=${`Ekipa: ${crew.name}`}><b class="big">${crew.name}</b>${busy && html`<${Progress}/>`}${error && html`<p class="late">${error}</p>`}
    <section class="card"><b class="title">Nazwa ekipy</b><${Field} label="Nazwa" value=${name} onInput=${setName} max=${40}/><${Btn} kind="outline" class="wide" disabled=${busy || !name.trim() || name.trim() === crew.name} onClick=${() => run(s => api.appRenameCrew(s, crew.id, name.trim()), () => toast('Zmieniono nazwę'))}>Zapisz nazwę<//></section>
    <section class="card"><b class="title">${people(crew.members.length)}</b><div class="members">${crew.members.map(m => html`<div class="member" key=${m.user_id}><button type="button" class="plain" aria-expanded=${picked === m.user_id} onClick=${() => toggle(m.user_id)}><div class="grow"><b>${m.nick}</b><small class="muted">${roleLabel(m.role)}</small></div></button>
      ${picked === m.user_id && html`<div role="radiogroup" aria-label="Ranga">${ROLES.map(([id, label]) => html`<${Radio} key=${id} on=${m.role === id} label=${label} onClick=${() => { if (!busy && m.role !== id) ask(`Zmienić rangę: ${m.nick}?`, `W ekipie ${crew.name} będzie to teraz: ${label}.${['admin', 'member'].includes(id) ? '' : ' Zwykłe kody zaproszeń tej ekipy przestaną działać.'}`, `Ustaw: ${label}`, s => api.appSetRole(s, crew.id, m.user_id, id), null, id === 'member'); }}/>`)}</div>
        <${Btn} kind="text" danger disabled=${busy} onClick=${() => crew.members.length === 1 ? ask(`Usunąć ${m.nick} z ekipy?`, 'To ostatnia osoba, więc zniknie cała ekipa z miejscami i rankingami. Tego nie da się cofnąć.', 'Usuń', s => api.appRemoveMember(s, crew.id, m.user_id), onDismiss) : ask(`Usunąć ${m.nick} z ekipy?`, 'Ta osoba straci dostęp do mapy tej ekipy, a dotychczasowe kody zaproszeń przestaną działać.', 'Usuń', s => api.appRemoveMember(s, crew.id, m.user_id))}>Usuń z ekipy<//>`}</div>`)}</div></section>
    <section class="card"><b class="title">Miejsca na mapie: ${places?.length ?? crew.places}</b>${failed ? html`<p class="late">${failed}</p><${Btn} kind="outline" onClick=${load}>Spróbuj ponownie<//>` : !places && html`<${Progress}/>`}
      ${places?.length > 8 && html`<${Field} label="Szukaj po nazwie, rodzaju lub osobie" value=${query} onInput=${setQuery}/>`}
      <div class="members">${shown.map(p => html`<div class="member" key=${p.id}><button type="button" class="plain" aria-expanded=${picked === p.id} onClick=${() => toggle(p.id)}>${PLACE[p.type] && html`<${PlaceBadge} type=${p.type} size=${36}/>`}<div class="grow"><b>${p.name}</b><small class="muted">${[PLACE[p.type]?.label ?? 'Miejsce', p.author ?? 'konto usunięte'].join(' • ')}</small></div></button>
        ${picked === p.id && html`<${PlaceEdit} place=${p} busy=${busy} onSave=${(n, d) => run(s => api.appUpdatePlace(s, p.id, n, d), async () => { await load(); toast('Zapisano zmiany'); })} onDelete=${() => ask(`Usunąć „${p.name}”?`, 'Zniknie z mapy całej tej ekipy razem z wynikami. W aplikacji nie da się tego cofnąć.', 'Usuń', s => api.appDeletePlace(s, p.id), load)}/>`}</div>`)}</div></section>
    <div><${Btn} kind="text" danger disabled=${busy} onClick=${() => ask(`Usunąć ekipę ${crew.name}?`, `Znikną wszystkie jej miejsca, rankingi, trasy i czat, a ${crew.members.length === 1 ? 'jedna osoba straci' : `osoby (${crew.members.length}) stracą`} do niej dostęp. Konta zostają. Tego nie da się cofnąć.`, 'Usuń ekipę', s => api.appDeleteCrew(s, crew.id), onDismiss)}>Usuń całą ekipę<//></div><//>
    ${asking && html`<${Confirm} title=${asking.title} text=${asking.text} yes=${asking.yes} safe=${asking.safe} onDismiss=${() => setAsking(null)} onConfirm=${() => { const a = asking; setAsking(null); run(a.action, a.done); }}/>`}`;
}
function PlaceEdit({ place: p, busy, onSave, onDelete }) {
  const [name, setName] = useState(p.name), [note, setNote] = useState(p.description);
  return html`<div class="stackform"><${Field} label="Nazwa" value=${name} onInput=${setName} max=${60}/>${p.type !== 'route' && html`<${Field} label="Opis" value=${note} onInput=${setNote} max=${500} multi/>`}
    <${Btn} class="wide" disabled=${busy || !name.trim() || name.trim() === p.name && note.trim() === p.description} onClick=${() => onSave(name.trim(), note.trim())}>Zapisz zmiany<//><${Btn} kind="outline" class="wide" onClick=${() => openLink(roadsUrl({ lat: p.start_lat, lon: p.start_lon }, p.name))}>Drogami w Mapach<//><${Btn} kind="text" danger disabled=${busy} onClick=${onDelete}>Usuń miejsce<//></div>`;
}
