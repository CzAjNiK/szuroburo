// Motogodziny: pytanie po sesji, licznik i ustawienia liczenia. Odpowiednik: EngineHoursUi.kt
import { html, useState, useEffect, Btn, Field, Select, Switch, Stepper, Confirm, Sheet } from './ui.js';
import { hours, parseMth, tenth, ridesMth, rideFrom, rideTo, addMth, canUndo, undoMth, SOURCES } from './garage.js';
import { settings, OFF, AUTO, MTH_MODES, MTH_GAPS, MTH_IDLES, MTH_CORRECTIONS, VIBRATION_LEVELS, toast } from './settings.js';
import { VibrationMeter, askMotion } from './sensors.js';
import { stampText } from './gta.js';

const ridesCount = n => n === 1 ? '1 przejazd' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? `${n} przejazdy` : `${n} przejazdów`;
const ridesLabel = rides => { const day = t => stampText(t).slice(0, 5), from = day(Math.min(...rides.map(rideFrom))), to = day(Math.max(...rides.map(rideTo))); return `${from === to ? from : `${from}–${to}`} • ${ridesCount(rides.length)}`; };
const signed = d => (d > 0 ? '+' : '') + hours(d);

/** Jedno pytanie po całej sesji jazdy. */
export function SessionCard({ bike, rides, onAdd, onSkip }) {
  const measured = ridesMth(rides, settings.mthCorrection), [value, setValue] = useState(measured); useEffect(() => setValue(measured), [measured]);
  return html`<div class="card selected"><b class="title">Doliczyć jazdę do ${bike.brand} ${bike.name}?</b><small class="muted">${ridesLabel(rides)}</small><${Stepper} text=${`${hours(value)} mth`} what="mth" canLess=${value > .15} onLess=${() => setValue(tenth(value - .1))} onMore=${() => setValue(tenth(value + .1))}/>
    <div class="row two"><${Btn} onClick=${() => onAdd(value)}>Dolicz<//><${Btn} kind="outline" onClick=${onSkip}>Pomiń<//></div></div>`;
}
/** Aktualizacja licznika: odczyt, jazda bez nagrania i historia z cofaniem. */
export function MthSheet({ bike, data, recording, onChange, onDismiss }) {
  const [reading, setReading] = useState(''), [quarters, setQuarters] = useState(4), rides = data.mthRides.filter(r => r.bikeId === bike.id), waiting = ridesMth(rides, settings.mthCorrection), v = parseMth(reading), ok = v != null && v >= 0 && v <= 99999, log = data.mthLog.filter(e => e.bikeId === bike.id).slice(-10).reverse();
  useEffect(() => setReading(''), [bike.hours]);
  return html`<${Sheet} onDismiss=${onDismiss} label="Motogodziny"><b class="big">Motogodziny</b><p class="muted">${bike.brand} ${bike.name} • ${hours(bike.hours)} mth</p>
    ${waiting > 0 && settings.mthMode !== OFF && html`<b>Jeszcze niedoliczone: ${hours(waiting)} mth</b><p class="small muted">${ridesLabel(rides)}${recording && ', bez trwającego nagrania'}</p><${Btn} kind="tonal" class="wide" onClick=${() => onChange(addMth(data, bike.id, waiting, 'SESSION', rides))}>Dolicz teraz<//>`}<hr/>
    <${Field} label="Stan licznika na motocyklu (mth)" value=${reading} onInput=${setReading} inputmode="decimal" error=${reading.trim() !== '' && !ok} hint=${!ok ? 'Odczyt zastępuje obecną wartość i niedoliczone jazdy' : v < bike.hours ? `To mniej niż teraz: ${signed(v - bike.hours)} mth. Sprawdź odczyt.` : `Zmiana: ${signed(v - bike.hours)} mth`}/>
    <${Btn} class="wide" disabled=${!ok || hours(v) === hours(bike.hours)} onClick=${() => onChange({ ...data, bikes: data.bikes.map(b => b.id === bike.id ? { ...b, hours: v } : b) })}>Zapisz stan licznika<//><hr/>
    <b>Jazda bez nagrania</b><${Stepper} text=${`${Math.floor(quarters / 4)}:${String(quarters % 4 * 15).padStart(2, '0')} h`} what="czas" canLess=${quarters > 1} canMore=${quarters < 48} onLess=${() => setQuarters(quarters - 1)} onMore=${() => setQuarters(quarters + 1)}/><${Btn} kind="outline" class="wide" onClick=${() => onChange(addMth(data, bike.id, quarters / 4, 'MANUAL'))}>Dolicz ten czas<//>
    ${log.length > 0 && html`<hr/><b>Ostatnie zmiany</b>${log.map(e => html`<div class="row" key=${e.id}><div class="grow">${e.source === 'SKIPPED' ? SOURCES[e.source] : `${signed(e.delta)} mth • ${SOURCES[e.source]}`}<small class="muted">${stampText(e.at)}</small></div>${canUndo(data, e) && html`<${Btn} kind="text" onClick=${() => onChange(undoMth(data, e, e.source !== 'SESSION' || settings.mthMode !== AUTO))}>Cofnij<//>`}</div>`)}`}<//>`;
}
const units = (list, unit) => list.map(v => ({ id: v, label: v + unit })), note = text => html`<p class="small muted">${text}</p>`;
/** Ustawienia liczenia; drgania włącza się dopiero po przeczytaniu ograniczeń. */
export function MthSettings() {
  const [warning, setWarning] = useState(false), pick = (label, key, options) => html`<${Select} label=${label} value=${settings[key]} options=${options} onChange=${v => { settings[key] = v; }}/>`;
  return html`${pick('Po jeździe', 'mthMode', MTH_MODES.map((m, id) => ({ id, label: m.label })))}${note(MTH_MODES[settings.mthMode].detail)}
    ${settings.mthMode !== OFF && html`${pick('Koniec sesji po przerwie', 'mthGap', units(MTH_GAPS, ' h'))}${note('Nagrania z krótszymi przerwami to jedna sesja, więc i jedno pytanie.')}${pick('Licz postoje do', 'mthIdle', units(MTH_IDLES, ' min'))}${note('Dłuższy postój to zgaszony silnik. Pauza nagrania nigdy się nie liczy.')}${pick('Korekta do licznika', 'mthCorrection', units(MTH_CORRECTIONS, '%'))}${note('Zwiększ, jeśli licznik na motocyklu pokazuje więcej niż aplikacja.')}<hr/>
      <${Switch} label="Wykrywaj silnik po drganiach" detail="Eksperymentalne. Rozstrzyga tylko, czy silnik pracował na postoju" on=${settings.vibration} onChange=${on => { if (on) setWarning(true); else settings.vibration = false; }}/>
      ${settings.vibration && html`${pick('Czułość', 'vibrationLevel', VIBRATION_LEVELS.map((l, id) => ({ id, label: l.label })))}<${VibrationTest}/>`}`}
    ${warning && html`<${Confirm} title="Zanim włączysz" yes="Włącz" safe onDismiss=${() => setWarning(false)} onConfirm=${async () => { setWarning(false); if (await askMotion() === false) toast('Bez zgody na czujnik ruchu pomiar nie zadziała', true); else settings.vibration = true; }} text=${html`• Wynik zależy od miejsca telefonu: plecak i gruba kieszeń tłumią drgania.<br/>• Jazda autem, przyczepa albo chodzenie z telefonem mogą udawać silnik.<br/>• iPhone podaje drgania stronom najwyżej 60 razy na sekundę, więc wynik jest mniej dokładny niż na Androidzie.<br/>• Pomiar działa całe nagranie, więc zużywa więcej baterii.<br/>• Mocne drgania na kierownicy mogą uszkodzić stabilizację aparatu. Użyj uchwytu z tłumikiem.<br/><br/>Po włączeniu sprawdź czułość przy pracującym i zgaszonym silniku. Zmiana działa od następnego nagrania.`}/>`}`;
}
function VibrationTest() {
  const [testing, setTesting] = useState(false), [level, setLevel] = useState(null), limit = VIBRATION_LEVELS[settings.vibrationLevel].threshold, on = level != null && level >= limit;
  useEffect(() => { if (!testing) return; setLevel(null); const m = new VibrationMeter(3000, setLevel); m.start(); return () => m.stop(); }, [testing]);
  return html`<${Btn} kind="outline" class="wide" onClick=${async () => { if (!testing) await askMotion(); setTesting(!testing); }}>${testing ? 'Zakończ test' : 'Sprawdź na motocyklu'}<//>${testing && html`<b class=${`title ${on ? 'good' : 'muted'}`}>${level == null ? 'Mierzę…' : on ? 'Silnik pracuje' : 'Silnik zgaszony'}</b>${note(`Drgania ${level == null ? '–' : level.toFixed(2)}, próg ${limit}. Umieść telefon tak, jak wozisz go w czasie jazdy.`)}`}`;
}
