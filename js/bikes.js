// Motocykle: medalion marki, panel aktywnego motocykla, edycja i kreator. Odpowiedniki: MainActivity.kt, BrandLogo.kt, MotorcycleArt.kt
import { html, useState, Btn, Field, Select, Dialog, Fot } from './ui.js';
import { photo } from './photos.js';
import { brandGroups, brandKey, selectableBrand, CUSTOM_BRAND, hours, parseMth, today, nextId, withIntervals, levelFrom } from './garage.js';
import { LevelPicker, COATINGS, SELECTIONS } from './service.js';

const LOGOS = { ktm: '#F27620', husqvarna: '#fff', gasgas: '#CB0D25', beta: '#fff', sherco: '#0606A8', tmracing: '#fff', fantic: '#fff', rieju: '#fff', yamaha: '#fff', honda: '#fff', kawasaki: '#fff', suzuki: '#fff' };
const ART = [['#FF6600', '#2B2F35'], ['#E53935', '#20262E'], ['#43A047', '#1F2A24'], ['#1E88E5', '#1C2733'], ['#FDD835', '#2C2A1E'], ['#00ACC1', '#1B2B2E'], ['#D81B60', '#2D1F27'], ['#B0BEC5', '#262A2E']];
/** Ta sama marka zawsze dostaje ten sam zestaw kolorów. */
const artOf = brand => { let h = 7; for (const c of brand.trim().toLowerCase()) h = Math.imul(h, 31) + c.charCodeAt(0) | 0; return ART[(h % 8 + 8) % 8]; };
const wheel = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#111316"/><circle cx="${x}" cy="${y}" r="${r - 3}" fill="none" stroke="#C9D0D8" stroke-width="1.1"/><circle cx="${x}" cy="${y}" r="1.9" fill="#C9D0D8"/>` + [0, 1, 2, 3, 4, 5].map(i => { const dx = Math.cos(i * Math.PI / 6) * (r - 3.2), dy = Math.sin(i * Math.PI / 6) * (r - 3.2); return `<path d="M${x - dx} ${y - dy}L${x + dx} ${y + dy}" stroke="#C9D0D8" stroke-opacity=".55" stroke-width=".5"/>`; }).join('');
const line = (d, c, w) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`, shape = (d, c) => `<path d="${d}Z" fill="${c}"/>`;
/** Ilustracja dla marki bez oficjalnego logo: crossówka z tablicą startową albo enduro z lampą i błotnikiem. */
function art(brand, enduro) {
  const [body, back] = artOf(brand), dark = '#111316', metal = '#C9D0D8', id = 'g' + body.slice(1);
  return `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#5B636E"/><stop offset="1" stop-color="${back}"/></linearGradient></defs><rect width="100" height="100" fill="url(#${id})"/>` + shape('M0 72C25 67 45 75 62 71C78 68 90 71 100 69V100H0', '#17191C')
    + wheel(25, 61, 12.5) + wheel(76, 60, 13.5) + line('M25 61L46 57', metal, 2.6) + line('M76 60L65.5 33', metal, 2.8) + shape('M42 48L58 46L60 58L54 63L43 62', '#8A939E') + `<circle cx="49" cy="57" r="3.6" fill="none" stroke="${dark}" stroke-width="1.4"/>`
    + line('M57 50C65 57 57 63 48 60C41 57 38 52 24 46', metal, 2.4) + line('M17 44.5L28 47.5', metal, 4.2) + line('M63 36L58 58M44 42L45 60', dark, 2) + shape('M9 33L30 37.5L45 40L43 47L30 43', body) + shape('M21 35L46 36.5L56 33L57 36L46 41L28 38.5', dark)
    + shape('M47 38L57 31L65 32L68 42L60 50L53 45', body) + line('M58 37L63 45', '#fff', 1.6) + shape('M63 42C72 37 84 38 94 46C84 43 74 43 65 46', body) + line('M65.5 33L62 25', dark, 2.4) + line('M62 25L56 25.5', dark, 3)
    + (enduro ? shape('M65 27L72 28L74 38L67 39', body) + '<circle cx="71" cy="33.5" r="2.7" fill="#FFF3C4"/>' + line('M9 34L6 39', dark, 1.8) + '<circle cx="8.5" cy="34" r="1.3" fill="#FF3B30"/>' : shape('M65 27L70.5 28L72.5 39L67 39', '#fff') + line('M69 31L69.8 36', dark, 1.4));
}
/** Okrągły medalion: logo dowolnych proporcji jest wpisane w koło, więc nigdy nie jest przycięte. */
export function Medallion({ brand, size, ring = 2, enduro }) {
  const key = brandKey(brand), back = LOGOS[key], [box, setBox] = useState(null), inner = (size - ring * 2) * .88;
  return html`<span class="medallion" style=${{ width: size + 'px', height: size + 'px', background: back || '#fff', border: `${ring}px solid ${back && back !== '#fff' ? '#fff' : 'var(--accent)'}` }}>${back
    ? html`<img key=${key} src=${`img/logo_${key}.webp`} alt=${`Logo ${brand}`} style=${box ? { width: box * inner + 'px' } : { opacity: 0, width: '60%' }} onLoad=${e => { const r = e.target.naturalWidth / e.target.naturalHeight; setBox(r / Math.sqrt(1 + r * r)); }}/>`
    : html`<svg viewBox="0 0 100 100" role="img" aria-label=${`Ilustracja motocykla ${brand}`} dangerouslySetInnerHTML=${{ __html: art(brand || '', enduro) }}/>`}</span>`;
}
/** Panel aktywnego motocykla z medalionem marki wystającym nad kartę; dotknięcie otwiera edycję. */
export const BikeHero = ({ bike, driver, onMth, onClick }) => html`<div class="hero"><${Fot} photo=${photo('skok')}/><${Medallion} brand=${bike.brand} size=${116} ring=${3} enduro=${bike.category === 'Enduro'}/><button type="button" class="plain" aria-label=${`Edytuj ${bike.brand} ${bike.name}`} onClick=${onClick}><b class="big">${bike.brand} ${bike.name}</b><small class="muted">${[bike.year, bike.cc && `${bike.cc} cc`, bike.category, bike.engineCycle, driver].filter(Boolean).join(' • ')}</small><b class="huge accent">${hours(bike.hours)} mth</b></button><${Btn} kind="tonal" icon="schedule" onClick=${onMth}>Aktualizuj mth<//></div>`;

function BrandPicker({ value, onPick }) {
  const [open, setOpen] = useState(false), close = () => setOpen(false);
  return html`<button type="button" class="btn outline wide" onClick=${() => setOpen(true)}><${Medallion} key=${value} brand=${value} size=${28} ring=${1}/><span>Marka: ${value || CUSTOM_BRAND}</span></button>
    ${open && html`<${Dialog} title="Wybierz markę" onDismiss=${close} actions=${html`<${Btn} kind="text" onClick=${close}>Zamknij<//>`}>${brandGroups.map(([group, brands]) => html`<b class="small accent">${group}</b>${brands.map(b => html`<button type="button" class="choice" key=${b} onClick=${() => { onPick(b); close(); }}><${Medallion} brand=${b} size=${36} ring=${1}/><span>${b}</span></button>`)}`)}<//>`}`;
}
const pair = (a, b) => [a, b].map(x => ({ id: x, label: x }));
const INTERVALS = { 'Olej': 'oil', 'Filtr powietrza': 'air', 'Napęd': 'driveInterval', 'Tłok': 'pistonInterval', 'Korba': 'crankInterval', 'Stan cylindra': 'cylinderInterval', 'Zawieszenie': 'suspensionInterval' };
const typedIntervals = f => Object.fromEntries(Object.entries(INTERVALS).map(([c, k]) => [c, f[k]]));
/** Pola formularza trzymane razem; set('pole') zwraca funkcję zmieniającą jedno z nich. */
function useForm(initial) { const [f, setF] = useState(initial); return [f, k => v => setF(o => ({ ...o, [k]: v }))]; }
const brandOf = f => f.brand === CUSTOM_BRAND ? f.own.trim() || 'Inna' : f.brand;
const Identity = ({ f, set, own = true }) => html`<${BrandPicker} value=${f.brand} onPick=${set('brand')}/>${own && f.brand === CUSTOM_BRAND && html`<${Field} label="Wpisz własną markę" value=${f.own} onInput=${set('own')}/>`}`;
const Num = ({ f, set, k, label }) => html`<${Field} label=${label} value=${f[k]} onInput=${set(k)} inputmode="decimal" error=${f[k].trim() !== '' && parseMth(f[k]) == null}/>`;

const NUMBERS = ['oil', 'lastOil', 'air', 'lastAir', 'lastDrive', 'lastPiston', 'driveInterval', 'pistonInterval', 'crankInterval', 'lastCrank', 'cylinderInterval', 'lastCylinder', 'suspensionInterval', 'lastSuspension'];
export function BikeEditor({ bike, level, onDismiss, onSave }) {
  const isNew = !bike.name.trim(), choice = selectableBrand(bike.brand);
  const [f, set] = useForm(() => ({ ...bike, hours: hours(bike.hours), brand: choice, own: choice === CUSTOM_BRAND ? bike.brand : '', ...Object.fromEntries(NUMBERS.map(k => [k, isNew ? '' : hours(bike[k])])) })), num = (k, label) => html`<${Num} f=${f} set=${set} k=${k} label=${label}/>`;
  const save = () => {
    const now = parseMth(f.hours) ?? bike.hours, own = Object.fromEntries(NUMBERS.map(k => [k, parseMth(f[k]) ?? (isNew && k.startsWith('last') ? now : bike[k])]));
    const saved = { ...bike, ...own, name: f.name.trim() || bike.name || 'Motocykl', category: f.category, engineCycle: f.engineCycle, brand: brandOf(f), year: f.year.trim(), cc: f.cc.trim(), hours: now, crankNote: f.crankNote, cylinderCoating: f.cylinderCoating, pistonSelection: f.pistonSelection, cylinderNote: f.cylinderNote };
    onSave(isNew ? withIntervals(saved, typedIntervals(f), level) : saved);
  };
  return html`<${Dialog} title=${isNew ? 'Dodaj motocykl' : 'Edytuj motocykl'} onDismiss=${onDismiss} actions=${html`<${Btn} kind="text" onClick=${onDismiss}>Anuluj<//><${Btn} kind="text" onClick=${save}>Zapisz<//>`}>
    <${Field} label="Model" value=${f.name} onInput=${set('name')}/>${isNew && html`<p class="small muted">Puste interwały = zalecane dla modelu. Puste „ostatnio” = wykonane przy obecnym stanie licznika.</p>`}
    <${Select} label="Kategoria" value=${f.category} options=${pair('Enduro', 'Cross')} onChange=${set('category')}/><${Select} label="Cykl silnika" value=${f.engineCycle} options=${pair('2T', '4T')} onChange=${set('engineCycle')}/><${Identity} f=${f} set=${set}/>
    <${Field} label="Rocznik" value=${f.year} onInput=${set('year')} inputmode="numeric"/><${Field} label="Pojemność cc" value=${f.cc} onInput=${set('cc')} inputmode="numeric"/>${num('hours', 'Obecne mth moto (od nowości)')}
    ${num('oil', 'Interwał oleju mth')}${num('lastOil', 'Ostatni olej mth')}${num('air', 'Interwał filtra mth')}${num('lastAir', 'Ostatni filtr mth')}${num('lastDrive', 'Ostatni napęd mth')}${num('lastPiston', 'Ostatni tłok mth')}${num('driveInterval', 'Interwał napędu mth')}${num('pistonInterval', 'Interwał tłoka mth')}<hr/>
    <b class="title accent">Korba</b>${num('crankInterval', 'Interwał korby mth')}${num('lastCrank', 'Ostatnia korba mth')}<${Field} label="Notatka korby" value=${f.crankNote} onInput=${set('crankNote')}/><hr/>
    <b class="title accent">Stan cylindra</b>${num('cylinderInterval', 'Interwał kontroli mth')}${num('lastCylinder', 'Ostatnia kontrola mth')}<${Select} label="Powłoka" value=${f.cylinderCoating} options=${COATINGS} onChange=${set('cylinderCoating')}/><${Select} label="Selekcja" value=${f.pistonSelection} options=${SELECTIONS} onChange=${set('pistonSelection')}/><${Field} label="Pomiar / notatka" value=${f.cylinderNote} onInput=${set('cylinderNote')}/><hr/>
    <b class="title accent">Zawieszenie</b>${num('suspensionInterval', 'Interwał serwisu mth')}${num('lastSuspension', 'Ostatni serwis mth')}<//>`;
}

const AGO = { lastOil: 'Olej: ile mth temu wykonano', lastAir: 'Filtr: ile mth temu wykonano', lastPiston: 'Tłok: ile mth temu wykonano', lastCylinder: 'Kontrola cylindra: ile mth temu', lastCrank: 'Korba: ile mth temu wykonano', lastDrive: 'Napęd: ile mth temu wykonano', lastSuspension: 'Zawieszenie: ile mth temu wykonano' };
const EVERY = { oil: 'Interwał oleju (mth)', air: 'Interwał filtra powietrza (mth)', crankInterval: 'Interwał korby (mth)', driveInterval: 'Interwał napędu (mth)', pistonInterval: 'Interwał tłoka (mth)', cylinderInterval: 'Interwał kontroli cylindra (mth)', suspensionInterval: 'Interwał serwisu zawieszenia (mth)' };
const blank = o => Object.fromEntries(Object.keys(o).map(k => [k, '']));
/** Kreator początkowy. onSave dostaje zmianę danych garażu. */
export function Onboarding({ data, id, base, onSkip, onSave }) {
  const [f, set] = useForm(() => ({ driver: data.driver, level: levelFrom(data.level), name: 'EXC 300', year: '', cc: '', hours: '12.5', brand: 'KTM', own: '', category: 'Enduro', engineCycle: '2T', coating: 'Nieokreślone', selection: 'Nieokreślone', service: '', ...blank(AGO), ...blank(EVERY) })), num = (k, label) => html`<${Num} key=${k} f=${f} set=${set} k=${k} label=${label}/>`;
  const save = () => {
    const h = parseMth(f.hours) ?? 0, last = Object.fromEntries(Object.keys(AGO).map(k => { const v = parseMth(f[k]); return [k, v == null ? h : Math.max(0, h - v)]; })), service = parseMth(f.service);
    const bike = withIntervals({ ...base, id, ...last, name: f.name.trim() || 'EXC 300', hours: h, year: f.year.trim(), cc: f.cc.trim(), brand: brandOf(f), category: f.category, engineCycle: f.engineCycle, cylinderCoating: f.coating, pistonSelection: f.selection }, typedIntervals(f), f.level);
    const services = [...data.services], add = (category, at, note) => services.push({ id: nextId(services.map(s => s.id)), bikeId: id, category, date: today(), hours: at, cost: 0, note });
    if (f.service.trim()) add('Serwis bazowy', service == null ? h : Math.max(0, Math.min(h, service)), 'Wpis początkowy z kreatora'); if (f.lastCrank.trim()) add('Korba', bike.lastCrank, ''); if (parseMth(f.lastCylinder) != null) add('Stan cylindra', bike.lastCylinder, `${f.coating} • ${f.selection}`);
    onSave({ ...data, bikes: [bike, ...data.bikes.filter(b => b.id !== id)], activeId: id, services, driver: f.driver.trim(), level: String(f.level), onboarded: true });
  };
  return html`<div class="page wizard"><img class="wizardlogo" src="img/icon-192.png" alt="Logo SzuroBuro"/><h1 class="accent">SzuroBuro Garage&Ride</h1><p class="muted">Kreator początkowy • wersja Web iOS</p>
    <b class="big">Kierowca / szofer</b><${Field} label="Imię lub pseudonim (opcjonalnie)" value=${f.driver} onInput=${set('driver')} max=${40}/><b class="title">Styl jazdy</b><${LevelPicker} value=${f.level} onPick=${set('level')}/><hr/>
    <b class="big">Motocykl</b><${Identity} f=${f} set=${set}/><${Field} label="Model" value=${f.name} onInput=${set('name')}/><${Select} label="Kategoria" value=${f.category} options=${pair('Enduro', 'Cross')} onChange=${set('category')}/><${Select} label="Cykl silnika" value=${f.engineCycle} options=${pair('2T', '4T')} onChange=${set('engineCycle')}/>
    <${Field} label="Rocznik" value=${f.year} onInput=${set('year')} inputmode="numeric"/><${Field} label="Pojemność (cc)" value=${f.cc} onInput=${set('cc')} inputmode="numeric"/>${num('hours', 'Obecne mth moto (od nowości)')}<hr/>
    <b class="title accent">Ostatnie prace — wpisz, ile mth temu je wykonano (puste = dopiero co)</b>${Object.entries(AGO).map(([k, l]) => num(k, l))}${num('service', 'Inny ostatni serwis • mth')}<hr/>
    <b class="title accent">Interwały serwisowe (puste = zalecane dla modelu)</b>${Object.entries(EVERY).map(([k, l]) => num(k, l))}<${Select} label="Powłoka cylindra" value=${f.coating} options=${COATINGS} onChange=${set('coating')}/><${Select} label="Selekcja cylindra / tłoka" value=${f.selection} options=${SELECTIONS} onChange=${set('selection')}/>
    <footer class="wizardbar">${!f.level && html`<p class="small soon">Wybierz styl jazdy, aby zapisać.</p>`}<div class="row"><${Btn} kind="text" onClick=${onSkip}>Pomiń<//><${Btn} class="grow" disabled=${!f.level} onClick=${save}>Zapisz konfigurację<//></div></footer></div>`;
}
