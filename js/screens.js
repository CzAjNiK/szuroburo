// Ustawienia, informacje o aplikacji, konto i ekipa. Odpowiedniki: SettingsScreens.kt, AccountScreen.kt i CrewScreen.kt
import { html, useState, useEffect, useRef, Icon, Btn, IconBtn, Field, Select, Switch, Radio, Chip, Progress, Confirm, Dialog, Sheet, SectionHeader, HubTile, pickFile, shareFile, openLink, COLORS } from './ui.js';
import { settings, toast, changed, sizeLabel, CACHE_LIMITS } from './settings.js';
import { prefs, Files } from './db.js';
import { shrinkAvatar } from './spots.js';
import { Tracks } from './tracks.js';
import { TileCache } from './tiles.js';
import { Backup } from './backup.js';
import { levelName, levelFrom, mthText, parseMth, reminders } from './garage.js';
import { account, api, configured, SIGNED_OUT, CACHE, showFaces, faces, addedCounts, bikes, bikeLabel, capacityLabel, sendBike, PLACE, ROLES, roleLabel, isGuest, mayChat, joinRole } from './community.js';
import { Medallion } from './bikes.js';
import { crew as crewMap } from './crew.js';
import { share, useCrewPeople, presence, Presence, WatchList, statusOf, STATUS } from './share.js';
import { ride } from './ride.js';
import { AppPanel } from './appadmin.js';
import { push, PushSwitch } from './push.js';
import { LevelPicker } from './service.js';
import { MthSettings } from './mth.js';
import { MapLayerSwitches, stampText } from './gta.js';
import { dayText, Face } from './places.js';
import { isIos, isAndroid, standalone } from './sensors.js';
import { VERSION } from '../config.js';
import { CREDITS } from './photos.js';

export const APP_NAME = 'SzuroBuro Garage&Ride';
export const Section = ({ title, icon, children }) => html`<section class="card"><b class="title row"><${Icon} name=${icon} class="accent"/>${title}</b>${children}</section>`;
const Row = ({ title, detail, children }) => html`<div class="row"><div class="grow">${title}${detail && html`<small class="muted">${detail}</small>`}</div>${children}</div>`;

// --- skala interfejsu i tekstu w procentach ---
const ui = prefs('ui_settings'), range = (v, min, max) => Math.max(min, Math.min(max, v)), scaleOf = () => [range(ui.get('interface', 100), 70, 130), range(ui.get('text', 100), 80, 140)];
export function applyScale() { const [i, t] = scaleOf(), s = document.documentElement.style; s.fontSize = 16 * i / 100 + 'px'; s.setProperty('--text', t / 100); }
const PRESETS = [['Kompaktowy', 85, 100], ['Standardowy', 100, 100], ['Duży', 115, 110]];
function ScaleSettings() {
  const [now, setNow] = useState(scaleOf), [[i, t], set] = useState(now), same = (a, b) => a[0] === b[0] && a[1] === b[1], slider = (label, v, min, max, f) => html`<label class="slider"><span>${label}<b class="accent">${v}%</b></span><input type="range" min=${min} max=${max} step="5" value=${v} onInput=${e => f(+e.target.value)}/></label>`;
  return html`<div class="chips">${PRESETS.map(([label, a, b]) => html`<${Chip} on=${same([i, t], [a, b])} onClick=${() => set([a, b])}>${label}<//>`)}</div>${slider('Rozmiar interfejsu', i, 70, 130, v => set([v, t]))}${slider('Rozmiar tekstu', t, 80, 140, v => set([i, v]))}
    ${!same([i, t], now) && html`<b>Podgląd</b><div style=${{ zoom: i / now[0], '--text': t / 100 }}><${HubTile} title="Korba" icon="crank" headline="Za 28.5 mth" detail="co 100.0 mth" color=${COLORS.good}/></div>`}
    <div class="row two"><${Btn} kind="outline" disabled=${same([i, t], [100, 100])} onClick=${() => set([100, 100])}>Resetuj<//><${Btn} disabled=${same([i, t], now)} onClick=${() => { ui.set({ interface: i, text: t }); applyScale(); setNow([i, t]); }}>Zastosuj<//></div>`;
}
function DataSettings({ onRestored }) {
  const [busy, setBusy] = useState(false), [pending, setPending] = useState(null), [clearing, setClearing] = useState(false), [size, setSize] = useState(null), working = useRef(false);
  useEffect(() => { let live = true; Tracks.totalSize().then(s => { if (live) setSize(s); }).catch(() => { }); return () => { live = false; }; }, []);
  const work = async f => { if (working.current) return; working.current = true; setBusy(true); try { await f(); } catch (e) { toast(e.message || 'Operacja się nie udała', true); } finally { working.current = false; setBusy(false); } };
  const [ready, setReady] = useState(null), name = `SzuroBuro-kopia-${new Date().toISOString().slice(0, 10)}.zip`;
  return html`<${Section} title="Dane i pamięć" icon="layers"><p class="small muted">Kopia obejmuje motocykle, serwis, notatki, trasy i ustawienia. Nie zawiera danych logowania. Ten sam plik działa w aplikacji na Androida.</p>
    <div class="row two"><${Btn} disabled=${busy} onClick=${() => work(async () => { const zip = await Backup.write(); if (isIos) setReady(zip); else if (await shareFile(zip, name)) toast('Kopia zapisana'); })}>Zapisz kopię<//><${Btn} kind="outline" disabled=${busy} onClick=${() => pickFile('.zip,application/zip', f => work(async () => setPending(await Backup.prepare(f))))}>Przywróć<//></div>${busy && html`<${Progress}/>`}<hr/>
    <${Row} title="Pamięć mapy" detail=${sizeLabel(TileCache.size())}><${Btn} kind="text" disabled=${busy} onClick=${() => setClearing(true)}>Wyczyść<//><//>
    <${Select} label="Limit pamięci mapy" value=${settings.cacheMb} options=${CACHE_LIMITS.map(v => ({ id: v, label: `${v} MB` }))} onChange=${v => { settings.cacheMb = v; TileCache.trim(); }}/><${Row} title="Zapisane trasy" detail=${size == null ? 'Liczę…' : sizeLabel(size)}/><//>
    ${ready && html`<${Dialog} title="Kopia gotowa" onDismiss=${() => setReady(null)} actions=${html`<${Btn} kind="text" onClick=${() => setReady(null)}>Anuluj<//><${Btn} onClick=${async () => { if (await shareFile(ready, name)) { toast('Kopia zapisana'); setReady(null); } }}>Zapisz lub wyślij<//>`}><p>Plik ma ${sizeLabel(ready.size)}. Wybierz „Zachowaj w Plikach”, aby mieć go w telefonie albo na iCloud.</p><//>`}
    ${clearing && html`<${Confirm} title="Wyczyścić pamięć mapy?" text="Obejrzane fragmenty map trzeba będzie pobrać ponownie. Trasy i garaż zostają." yes="Wyczyść" onDismiss=${() => setClearing(false)} onConfirm=${() => { setClearing(false); work(async () => { await TileCache.clear(); toast('Pamięć mapy wyczyszczona'); }); }}/>`}
    ${pending && html`<${Confirm} title="Przywrócić kopię?" yes="Zastąp dane" onDismiss=${() => setPending(null)} onConfirm=${() => { const b = pending; setPending(null); work(async () => { await Backup.restore(b); onRestored(); }); }} text=${html`Kopia z ${pending.created ? stampText(pending.created) : 'bez daty'}: motocykle ${pending.bikes}, serwisy ${pending.services}, notatki ${pending.notes}, trasy ${pending.tracks}.<br/><br/>Zastąpi wszystkie obecne dane, także trasy spoza kopii.`}/>`}`;
}
/** Skróty do kart ekranu: przyklejone u góry, podświetlają kartę, którą widać. Nazwy idą w kolejności kart. */
function Jump({ labels }) {
  const box = useRef(null), picked = useRef(false), [at, setAt] = useState(0), cards = () => [...box.current.parentElement.querySelectorAll(':scope > section.card')];
  const smooth = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  useEffect(() => {
    const view = box.current.closest('.scroll'), free = () => { picked.current = false; };
    const follow = () => { if (picked.current || !box.current) return; const edge = box.current.getBoundingClientRect().bottom + 24, all = cards(), end = view.scrollTop > 0 && view.scrollTop + view.clientHeight >= view.scrollHeight - 2; setAt(end ? all.length - 1 : Math.max(0, all.findLastIndex(c => c.getBoundingClientRect().top <= edge))); };
    // Po wybraniu skrótu podświetlenie zostaje, aż użytkownik sam przewinie; ostatnie karty nie dojeżdżają do góry.
    view.addEventListener('scroll', follow, { passive: true }); view.addEventListener('touchmove', free, { passive: true }); view.addEventListener('wheel', free, { passive: true });
    return () => { view.removeEventListener('scroll', follow); view.removeEventListener('touchmove', free); view.removeEventListener('wheel', free); };
  }, []);
  useEffect(() => { const b = box.current, c = b.children[at]; b.scrollTo({ left: c.offsetLeft - (b.clientWidth - c.offsetWidth) / 2, behavior: smooth() }); }, [at]);
  const go = i => { picked.current = true; setAt(i); const view = box.current.closest('.scroll'); view.scrollTo({ top: view.scrollTop + cards()[i].getBoundingClientRect().top - box.current.getBoundingClientRect().height - view.getBoundingClientRect().top - 8, behavior: smooth() }); };
  return html`<nav class="jump" ref=${box} aria-label="Sekcje ustawień">${labels.map((t, i) => html`<${Chip} key=${t} on=${i === at} onClick=${() => go(i)}>${t}<//>`)}</nav>`;
}
/** Nowa wersja strony pobiera się w tle; wczytuje ją dopiero użytkownik, żeby nie przerwać nagrywania. */
export async function checkUpdate() { const r = await navigator.serviceWorker?.getRegistration(); if (!r) return null; try { await r.update(); } catch { return null; } return !!(r.installing || r.waiting); }
export function SettingsScreen({ data, recording, onDriver, onLevel, onAccount, onRestored, onAbout }) {
  const level = levelFrom(data.level), [driver, setDriver] = useState(data.driver), [limit, setLimit] = useState(mthText(reminders.get('threshold', 3))), [status, setStatus] = useState(''), v = parseMth(limit), ok = v != null && v >= 0 && v <= 100, on = reminders.get('enabled', true);
  const flag = (key, label, detail, more) => html`<${Switch} label=${label} detail=${detail} on=${settings[key]} onChange=${x => { settings[key] = x; }} ...${more}/>`;
  return html`<${SectionHeader} title="Ustawienia" subtitle="Zapisują się od razu w tym telefonie"/><${Jump} labels=${['Konto', 'Wygląd', 'Serwis', 'Motogodziny', 'Mapa i jazda', 'Dane', 'Uaktualnienia']}/>
    <${Section} title="Konto i styl" icon="moto"><${Field} label="Imię lub pseudonim" value=${driver} max=${40} onInput=${t => { setDriver(t); onDriver(t); }}/><${Row} title="Styl jazdy" detail=${levelName(level) || 'Nie wybrano • decyduje o terminach serwisu'}><${Btn} kind="text" onClick=${onLevel}>${level ? 'Zmień' : 'Wybierz'}<//><//>
      ${configured && html`<${Row} title="Konto ekipy" detail="Logowanie, profil i kod zaproszenia"><${Btn} kind="text" onClick=${onAccount}>Otwórz<//><//>`}<//>
    <${Section} title="Wygląd" icon="tune"><${ScaleSettings}/><//>
    <${Section} title="Serwis i przypomnienia" icon="service"><${Switch} label="Przypomnienia serwisowe" detail="Pokazują się na stronie głównej po otwarciu aplikacji, bo na iPhonie strona nie działa w tle" on=${on} onChange=${x => { reminders.set({ enabled: x }); changed(); }}/>
      <${Field} label="mth alert: próg ostrzegawczy" value=${limit} inputmode="decimal" error=${!ok} hint=${ok ? `„Wkrótce” zaczyna się ${mthText(v)} mth przed terminem` : 'Podaj liczbę od 0 do 100'} onInput=${t => { setLimit(t); const n = parseMth(t); if (n != null && n >= 0 && n <= 100) { reminders.set({ threshold: n }); changed(); } }}/>
      ${flag('notifySoon', 'Zbliżające się prace', '', { disabled: !on })}${flag('notifyOverdue', 'Prace po terminie', '', { disabled: !on })}<//>
    <${Section} title="Motogodziny z jazdy" icon="schedule"><${MthSettings}/><//>
    <${Section} title="Mapa i jazda" icon="route">${flag('miles', 'Mile zamiast kilometrów', 'Prędkość i odległości; zapis tras bez zmian')}${flag('keepScreenOn', 'Nie wygaszaj ekranu na mapie', 'Podczas nagrywania blokada działa zawsze, bo po wygaszeniu iPhone wstrzymuje GPS')}${flag('sound', 'Sygnały dźwiękowe', 'Skręty z trasy, start i meta; iPhone nie pozwala stronom wibrować')}
      ${flag('nav3d', 'Widok 3D w nawigacji', 'Pochylona mapa z drogą przed motocyklem; wyłącz na wolniejszym telefonie')}${flag('speedZoom', 'Zbliżenie zależne od prędkości', 'Im szybciej jedziesz, tym dalej widać')}<${MapLayerSwitches}/>
      ${flag('fullHints', 'Wskazówki na pełnym ekranie', 'Zakręty, prędkość i odległość podczas nawigacji; bez tego widać samą mapę')}${flag('sunMode', 'Tryb słoneczny', 'Grubsze linie i czarne panele na ekranie jazdy; jasność ustaw w telefonie')}<//>
    <${DataSettings} onRestored=${onRestored}/>
    <${Section} title="Uaktualnienia" icon="download"><${Row} title=${`Wersja ${VERSION}`} detail="Nowa wersja pobiera się sama przy otwarciu z internetem"><${Btn} kind="text" onClick=${onAbout}>Co nowego<//><//>${status && html`<p class="muted">${status}</p>`}
      <${Btn} kind="outline" class="wide" onClick=${async () => { setStatus('Sprawdzam…'); const found = await checkUpdate(); setStatus(found == null ? 'Nie udało się sprawdzić. Połącz się z internetem.' : found ? recording ? 'Jest nowa wersja. Wczyta się po zakończeniu nagrywania i ponownym otwarciu aplikacji.' : 'Wczytuję nową wersję…' : 'Masz najnowszą wersję.'); }}>Sprawdź uaktualnienia<//><//>`;
}

/** [wersja, ...zmiany] od najnowszej; nowe dopisuj na początku, a wydanych nie zmieniaj, bo okno po aktualizacji pokazuje wpisy nad ostatnio widzianym. */
const OLDER = 'Wcześniejsze wersje', NEWS = [
  ['2.9.3', 'Kropki w „Konto ekipy”: zielona oznacza, że osoba udostępnia pozycję, żółta, że ma tylko otwartą aplikację, a czerwona, że jest offline. Rodzic i Widz widzą je tylko u osób, które pozwoliły im na podgląd', 'Zdjęcia na stronie głównej: skok z hopy za aktywnym motocyklem, części i narzędzia w kafelkach, a enduro i cross przy pracach serwisowych i liście motocykli. Przy każdym otwarciu inne', 'Kafelek „Mapa ekipy” pokazuje z satelity losowe okolice z Waszymi miejscami', 'Admin aplikacji: zakłada ekipę z kodem, nadaje admina ekipy, blokuje konta, przywraca usunięte miejsca i widzi dziennik zmian'],
  ['2.9.2', 'Admin aplikacji może w „Konto ekipy” zarządzać innymi ekipami i miejscami na ich mapach. Nie widzi ich czatu ani pozycji'],
  ['2.9.1', 'Instrukcje w menu: ekran „Technikalia serwisowe” ma teraz oba przyciski po polsku'],
  ['2.9', 'Samouczek w menu: opis wszystkich funkcji w rozwijanych rozdziałach, z przyciskiem do właściwego ekranu', 'Osoby z ekipy jadą po mapie na żywo: motocykl przesuwa się płynnie, a pozycja odświeża się co około 5 sekund zamiast co 20', 'Rodzic ma na mapie samochód, a Widz ikonę pieszego. Własną ikonę zmienisz pod ikoną osoby na mapie. Rodzic i Widz też mogą pokazać jeżdżącym, gdzie są, ale tylko gdy sami to włączą'],
  ['2.8', 'Rangi w ekipie: przy rejestracji i dołączaniu wybierasz Jeżdżący, Dziecko, Rodzic albo Widz. Rodzic i Widz oglądają mapę ekipy, ale niczego na niej nie zmieniają', 'Rodzic i Widz zobaczą Twoją pozycję tylko wtedy, gdy im na to zezwolisz. Prośby i zgody są w „Konto ekipy” i pod ikoną osoby na mapie', 'Admin zmienia rangi po dotknięciu osoby w „Konto ekipy”. Tam też włącza czat dziecku, a kod dla gości wpuszcza tylko Rodzica i Widza'],
  ['2.7', 'Strona otwarta na Androidzie daje osobom z ekipy link do pobrania aplikacji APK'],
  ['2.6', 'Kto jest online: kółka z avatarami i zieloną kropką na dole mapy. Dotknij osoby, aby zobaczyć, jak daleko jest i czy jeździ w okolicy', 'W „Konto ekipy” przy osobach widać, kto jest online, kto właśnie jeździ i jak daleko od Ciebie'],
  ['2.5', 'Pozycja dla ekipy włącza się sama po wejściu w GTA MODE, na 3 godziny. Najpierw zobaczysz ostrzeżenie i możesz odmówić, a później wyłączysz to pod ikoną osoby na mapie'],
  ['2.4', 'Przycisk legendy na ekranie „Trasa”: także w nawigacji i podczas nagrywania włączysz lub ukryjesz tory, leśniczówki, górki i warstwy mapy', 'Okno „Co nowego” dzieli zmiany na wersje i pokazuje także te, które Cię ominęły'],
  ['2.3', 'Po wybraniu celu wystarczy dotknąć mapy, a trasa pobiegnie przez to miejsce; ikony i szlaki nie przechwytują wtedy dotknięć. W czasie jazdy przytrzymaj mapę, aby pojechać inną drogą. Planer korzysta ze wszystkich tras dodanych na mapie ekipy: pętli, prób, podjazdów i szlaków', 'Mapa nie gubi już motocykla: dwoma palcami i przyciskami + i − przybliżasz i obracasz ją wokół niego, a śledzenie działa dalej; wyłącza je dopiero przesunięcie mapy jednym palcem. Przycisk śledzenia przywraca zwykły kąt i przybliżenie'],
  ['2.2', '„Jedź i startuj” na karcie próby i pętli oraz po dotknięciu jej śladu na mapie: stań kilkanaście metrów przed startem, kliknij i ruszaj, a czas zacznie się liczyć od linii startu'],
  ['2.1', 'Miejsca zaliczają się same: podjedź do punktu lub górki a trafi do ekipy bez żadnego przycisku. Na próbie i pętli czas rusza sam po przejechaniu linii startu, a kolejne przejazdy się liczą. Wyłączysz to w Ustawieniach', 'Górki na mapie: 😏 oznacza wzniesienia do 60 km od Ciebie; z daleka widać najwyższe, po przybliżeniu także małe, a warstwę ukryjesz w legendzie. Dotknij górki, aby zobaczyć nazwę, wysokość i kto z ekipy tam był', 'Miejsca na mapie: „Uwaga” to teraz „Przypał!”, a „Brodzenie” to „Wąwozy” z nową ikoną'],
  ['2.0', 'Dwa nowe style jazdy: Regularny i Zaawansowany, więc terminy serwisu w mth lepiej pasują do Twojego tempa', 'Pasek na dole przewija się w bok: Moto, Serwis, Trasa, GTA, Czat, Ekipa, Notatki i Ustawienia są pod ręką, a „Menu” zostaje na miejscu', 'Nowe menu: kafelki w grupach zamiast długiej listy, a w Ustawieniach pasek skrótów, który od razu przewija do wybranej sekcji'],
  ['1.9', 'Powiadomienia z czatu: nowa wiadomość od ekipy przychodzi też przy zamkniętej aplikacji; włączysz je na czacie albo w „Konto ekipy”'],
  ['1.8', 'Pokaż mnie ekipie: przyciskiem na mapie włączasz swoją pozycję na 1 h, 3 h albo do końca jazdy; domyślnie jest wyłączona', 'Na mapie widać avatary osób, które się udostępniają, z wiekiem pozycji; dotknij osoby, aby do niej dojechać'],
  ['1.7', 'Czat ekipy w menu: wiadomości widzi tylko ekipa, a po 30 dniach znikają', 'Dotknij osoby w „Konto ekipy”, aby zobaczyć jej kartę; pod nickiem jest marka, model, pojemność, rocznik i 2T/4T aktywnego motocykla', 'Przycisk „Odśwież” na liście osób w „Konto ekipy”', 'Wspólna baza tras ekipy jest włączona domyślnie: dokłada tylko nowe jazdy, ostrzega przed drogami bez prawa wjazdu i można ją wyłączyć w Ustawieniach'],
  ['1.6', 'Rysowana trasa jest wygładzana bez dziwnych zagięć, a w trybie „Punkty” przesuniesz lub usuniesz pojedynczy punkt', 'Potwierdzone trasy są zielone z czerwoną obwódką i można je poprawić kreską', 'Kreska narysowana na trasie zastępuje jej fragment, zamiast dokładać drogę obok'],
  ['1.5', 'Narysowaną trasę można zapisać jako „Potwierdzona do nawigowania”; planer używa jej potem sam, a przejazd poprawia jej przebieg'],
  ['1.4', 'Nawigacja sama zapamiętuje przejechane drogi, także bez nagrywania', 'Wspólna baza tras ekipy dla planera, do włączenia w Warstwach mapy', 'Avatary i nowa lista osób w „Konto ekipy”', 'Lista miejsc ekipy grupowana według rodzaju albo osoby, która je dodała'],
  ['1.3', 'Okno „Co nowego” po każdej aktualizacji'],
  ['1.2', 'Szacowana sieć przejezdna na mapie: ścieżki, brakujące połączenia i drogi leśne (te bez prawa wjazdu, na pomarańczowo)', 'Rysowanie trasy bez celu i w trakcie nawigacji; kreska przykleja się do zielonych dróg', 'Planer łączy drogi, które na mapie się nie stykają, omija urwane odcinki i liczy trasy do 35 km', 'Twoje nagrane przejazdy są dla planera drogami przejezdnymi (Warstwy mapy → Moje przejazdy)', 'Droga i czas do celu zawsze na ekranie, także na pełnym', 'Obracanie mapy dwoma palcami i kompas: północ albo kierunek jazdy u góry'],
  [OLDER, 'Wskazówki iOS w menu: co działa inaczej niż na Androidzie', 'Wersja Web iOS na iPhone’a: działa z ekranu początkowego, także bez zasięgu', 'Blokada wygaszania ekranu podczas nagrywania i czarny ekran oszczędzający baterię', 'Kopia zapasowa przenosi garaż i trasy z Androida na iPhone’a i z powrotem', 'Planowanie: narysuj palcem odcinek, którym ma biec trasa', 'Trasa: dotknij szlaku na mapie, aby zobaczyć jego nazwę i ruszyć; aplikacja nie podstawia już najbliższej trasy', 'Przejezdne trasy: dorysuj brakujące połączenie, a ekipa potwierdzi, czy da się przejechać', 'GTA MODE: autor miejsca i admin mogą poprawić ślad, także rysując palcem, oraz wyniki prób, czasówek i podjazdów', 'Nawigacja: widok 3D, sama mapa na pełnym ekranie i kierunek na postoju', 'Szlaki ekipy z GTA MODE widoczne także na ekranie „Trasa”', 'Planowanie trasy przez wybrane miejsca, także na przełaj przez pole', 'Warstwy mapy: nazwy miejscowości, główne drogi i legalne drogi gruntowe na zielono', 'Motogodziny liczone z jazdy: jedno pytanie po całej sesji, stan licznika i historia z cofaniem', 'Tory cross/enduro i leśniczówki do 60 km na obu mapach, z kartą i linkiem do strony toru', 'Zdjęcie przy miejscu na mapie ekipy, z aparatu albo galerii', 'Trasy terenowe: drogami polnymi i leśnymi, z dala od zabudowy, także offline', 'Praca bez zasięgu: miejsca, wyniki i oceny wysyłają się same', 'Zaliczanie podjazdów przejazdem i jazda na czas z rankingiem', 'Styl jazdy Amator, Średniozaawansowany lub Pro dopasowuje terminy serwisu']];
const newsList = all => all.map(([version, ...items]) => html`<b class="accent">${version === OLDER ? OLDER : `Wersja ${version}`}</b>${items.map(n => html`<p>• ${n}</p>`)}`);
export const AboutScreen = ({ driver, level, onProfile, onRequest, onWizard }) => html`<img class="logo1" src="img/logo1.jpg" alt="SzuroBuro Enduro"/><div class="center"><b class="big">${APP_NAME}</b><p class="muted">Garaż, serwis i trasy enduro • wersja Web iOS na iPhone’a</p><span class="version">Wersja ${VERSION}</span></div>
  ${isAndroid && configured && html`<${Section} title="Aplikacja na Androida" icon="download"><p class="muted">Nagrywa trasę także przy zgaszonym ekranie, wibruje i przypomina o serwisie w tle.</p><${ApkDownload} driver=${driver} level=${level} onProfile=${onProfile}/><//>`}
  <${Section} title="Co nowego" icon="download">${newsList(NEWS)}<//>
  <${Section} title="Masz pomysł?" icon="edit"><p class="muted">Napisz, czego brakuje w garażu albo na trasie.</p><${Btn} class="wide" onClick=${onRequest}>Poproś o nową funkcję<//><//>
  <${Section} title="Profil" icon="moto"><p>${driver || 'Nieustawiony szofer'}</p><div><${Btn} kind="text" onClick=${onWizard}>Uruchom kreator ponownie<//></div><//>
  <${Section} title="Źródła i znaki towarowe" icon="info"><p class="small muted">Mapa: © autorzy OpenStreetMap. Zdjęcia satelitarne: Esri World Imagery. Tory: OpenStreetMap. Leśniczówki: Państwowy Rejestr Nazw Geograficznych (GUGiK) i OpenStreetMap. Silnik mapy: MapLibre GL JS (BSD-3). Interfejs: Preact (MIT) i htm (Apache-2.0).</p><p class="small muted">Logo producentów są znakami towarowymi ich właścicieli i służą tylko do oznaczenia marki motocykla. Źródło: Wikimedia Commons; logo TM Racing: TM Racing, CC BY-SA 4.0 (przycięte marginesy).</p><p class="small muted">Napis „Grand Theft aMoto”: krój UnifrakturCook, j. 'mach' wust i Peter Wiegel (SIL OFL 1.1).</p>
    <details><summary class="small muted">Zdjęcia na stronie głównej: autorzy i licencje</summary><p class="small muted">Źródło: Wikimedia Commons. Przycięte i zmniejszone, a sceny z jazdy zamienione na czarno-białe; zmienione wersje są na tych samych licencjach.</p>${CREDITS.map(([title, author, licence, url]) => html`<p class="small" key=${url}><button type="button" class="link" onClick=${() => openLink(url)}>${title}</button><span class="muted"> • ${author} • ${licence}</span></p>`)}</details><//>
  <p class="muted">W enduro nie ma błota — jest tylko darmowa przyczepność. A „jeszcze jeden podjazd” przed zmrokiem to przecież plan serwisowy.</p>
  <${Section} title="Credits" icon="flag"><div class="row"><b class="title accent grow">cznk-dev 2027</b><b class="title accent">${VERSION}</b></div><hr/><p>Dawid Łyżwa za pomysły i "GTA Mode" 😅</p><p>Całej ekipie SzuroBuroEnduro i wszystkim zaangażowanym w projekt dziękuję i liczę na feedback 😅.</p><//>`;

// --- konto ---
const MODES = { LOGIN: ['Logowanie', 'Zaloguj'], REGISTER: ['Nowe konto', 'Załóż konto'], CONFIRM: ['Potwierdź adres', 'Potwierdź'], FORGOT: ['Reset hasła', 'Wyślij kod'], RESET: ['Reset hasła', 'Ustaw hasło'] }, MIN_PASSWORD = 8;
/** Wybór rangi przy rejestracji i dołączaniu; admina nadaje tylko inny admin. */
const RolePicker = ({ value, onPick }) => html`<div role="radiogroup" aria-label="Dołączam jako">${ROLES.filter(r => r[0] !== 'admin').map(([id, label, detail]) => html`<${Radio} key=${id} on=${value === id} onClick=${() => onPick(id)} label=${label} detail=${detail}/>`)}</div>`;
const joinedText = (wanted, got) => wanted === got ? '' : got === 'admin' ? 'To Ty zaczynasz tę ekipę, więc jesteś jej adminem' : `Ten kod jest dla gości, więc Twoja ranga to ${roleLabel(got)}`;
/** Z onSession sam formularz logowania: po zalogowaniu wywołuje je zamiast pokazać ekipę. */
export function AccountScreen({ driver, level, onProfile, onSession }) {
  const [session, setSession] = useState(account.stored), [mode, setMode] = useState('LOGIN'), [email, setEmail] = useState(''), [nick, setNick] = useState(driver.slice(0, 30)), [code, setCode] = useState(''), [password, setPassword] = useState(''), [visible, setVisible] = useState(false), [chosen, setChosen] = useState(level ?? 2), [role, setRole] = useState(joinRole.get), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  if (session) return html`<${CrewScreen} session=${session} driver=${driver} level=${level} onProfile=${onProfile} onClosed=${reason => { setSession(null); setMessage(reason); }}/>`;
  const opened = s => { account.open(s); if (onSession) return onSession(); setSession(s); setPassword(''); setCode(''); setMode('LOGIN'); }, go = next => { setMode(next); setMessage(''); setCode(''); setPassword(''); };
  const mail = email.trim(), coded = mode === 'CONFIRM' || mode === 'RESET', fresh = mode === 'REGISTER' || mode === 'RESET', passwordOk = fresh ? password.length >= MIN_PASSWORD : password.length > 0;
  const ready = !busy && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail) && { LOGIN: passwordOk, REGISTER: passwordOk && nick.trim(), CONFIRM: code.length >= 6, FORGOT: true, RESET: passwordOk && code.length >= 6 }[mode];
  const actions = {
    LOGIN: async () => opened(await api.signIn(mail, password)), CONFIRM: async () => opened(await api.confirmSignUp(mail, code)), RESET: async () => opened(await api.confirmPasswordReset(mail, code, password)),
    REGISTER: async () => { const s = await api.signUp(mail, password, nick.trim(), chosen); onProfile(nick.trim(), chosen); if (s) opened(s); else { setPassword(''); setMode('CONFIRM'); } }, FORGOT: async () => { await api.requestPasswordReset(mail); setMode('RESET'); }
  };
  const submit = async () => { if (!ready) return; setBusy(true); setMessage(''); try { await actions[mode](); } catch (e) { setMessage(e.message || 'Nie udało się połączyć'); if (e.code === 'email_not_confirmed') setMode('CONFIRM'); } finally { setBusy(false); } };
  return html`<${SectionHeader} title=${MODES[mode][0]} subtitle="Garaż i trasy działają też bez konta"/><form class="stackform" onSubmit=${e => { e.preventDefault(); submit(); }}>
    ${coded ? html`<p class="muted">Wpisz kod wysłany na ${mail}.</p><${Field} label="Kod z e-maila" value=${code} onInput=${t => setCode(t.replace(/\D/g, ''))} inputmode="numeric" autocomplete="one-time-code"/>` : html`<${Field} label="E-mail" type="email" value=${email} onInput=${setEmail} autocomplete="username" autocapitalize="none"/>`}
    ${mode !== 'CONFIRM' && mode !== 'FORGOT' && html`<div class="row"><${Field} class="grow" label=${mode === 'RESET' ? 'Nowe hasło' : 'Hasło'} type=${visible ? 'text' : 'password'} value=${password} onInput=${setPassword} autocapitalize="none" autocomplete=${fresh ? 'new-password' : 'current-password'} hint=${fresh ? `Co najmniej ${MIN_PASSWORD} znaków` : null}/><${Btn} kind="text" onClick=${() => setVisible(!visible)}>${visible ? 'Ukryj' : 'Pokaż'}<//></div>`}
    ${mode === 'REGISTER' && html`<${Field} label="Nick widoczny dla ekipy" value=${nick} onInput=${setNick} max=${30}/><b>Dołączam do ekipy jako</b><${RolePicker} value=${role} onPick=${r => { setRole(r); joinRole.set(r); }}/>${!isGuest(role) && html`<b>Styl jazdy</b><${LevelPicker} value=${chosen} onPick=${setChosen}/>`}`}${message && html`<p class="late">${message}</p>`}<${Btn} type="submit" class="wide" disabled=${!ready}>${busy ? 'Łączę…' : MODES[mode][1]}<//></form>
    ${mode === 'LOGIN' ? html`<div><${Btn} kind="text" onClick=${() => go('REGISTER')}>Załóż konto<//></div><div><${Btn} kind="text" onClick=${() => go('FORGOT')}>Nie pamiętam hasła<//></div>` : html`<div><${Btn} kind="text" onClick=${() => go('LOGIN')}>Wróć do logowania<//></div>`}`;
}
/** Karta osoby z ekipy: motocykl, styl jazdy i to, co dodała na mapę. */
function PersonSheet({ person: m, me, map, admin, busy, error, onRole, onChat, onDismiss }) {
  const [asking, setAsking] = useState(null);
  const b = bikes.get(m.userId), mine = [[map?.places, p => PLACE[p.type]?.label], [map?.routes, () => 'Trasa'], [map?.roads, () => 'Przejezdna trasa']].flatMap(([list, label]) => (list || []).filter(x => x.author_id === m.userId).map(x => [x.name, label(x) || 'Miejsce']));
  const line = (label, value) => value && html`<div class="row"><span class="muted grow">${label}</span><b>${value}</b></div>`;
  return html`<${Sheet} onDismiss=${onDismiss} label=${`Osoba: ${m.nick}`}><div class="row"><${Face} id=${m.userId} nick=${m.nick} size=${72}/><div class="grow"><b class="big">${m.nick}</b><small class="muted">${[me && 'Ty', roleLabel(m.role), !isGuest(m.role) && levelName(m.level)].filter(Boolean).join(' • ')}</small></div>${b && html`<${Medallion} key=${b.brand} brand=${b.brand} size=${56}/>`}</div>
    ${error && html`<p class="late">${error}</p>`}${admin && html`<section class="card"><b class="title">Ranga</b><div role="radiogroup" aria-label="Ranga">${ROLES.map(([id, label, detail]) => html`<${Radio} key=${id} on=${m.role === id} onClick=${() => { if (!busy && m.role !== id) setAsking(id); }} label=${label} detail=${detail}/>`)}</div>${m.role === 'child' && html`<hr/><${Switch} label="Czat dla dziecka" detail="Zobaczy też historię z ostatnich 30 dni i dostanie powiadomienia, jeśli je włączy" on=${m.chat} disabled=${busy} onChange=${onChat}/>`}</section>`}
    ${!isGuest(m.role) && html`<section class="card"><b class="title">Motocykl</b>${b ? html`${line('Marka', b.brand)}${line('Model', b.name)}${line('Pojemność', capacityLabel(b.cc))}${line('Rocznik', b.year)}${line('Silnik', b.cycle)}` : html`<p class="muted">${me ? 'Pojawi się tu aktywny motocykl z Twojego garażu.' : 'Pojawi się, gdy ta osoba zaktualizuje aplikację.'}</p>`}</section>`}
    <section class="card"><b class="title">Dodane na mapę: ${mine.length}</b>${mine.map(([name, label]) => html`<div><b>${name}</b><small class="muted">${label}</small></div>`)}</section><//>
    ${asking && html`<${Confirm} title=${`Zmienić rangę: ${m.nick}?`} yes=${`Ustaw: ${roleLabel(asking)}`} safe=${asking === 'member'} text=${`${ROLES.find(r => r[0] === asking)[2]}.${isGuest(m.role) && !isGuest(asking) ? ' Od razu zobaczy pozycje wszystkich, którzy je udostępniają.' : ''}${isGuest(asking) && !isGuest(m.role) ? ' Przestanie widzieć pozycje ekipy, dopóki ktoś się nie zgodzi, a swojej nie udostępni.' : ''}${['admin', 'member'].includes(asking) ? '' : ' Zwykłe kody zaproszeń przestaną działać.'}`} onDismiss=${() => setAsking(null)} onConfirm=${() => { const r = asking; setAsking(null); onRole(r); }}/>`}`;
}
/** Konto zalogowanej osoby i jej ekipa. onClosed dostaje powód wylogowania albo pusty tekst. */
function CrewScreen({ session, driver, level, onProfile, onClosed }) {
  const [crew, setCrew] = useState(null), [loaded, setLoaded] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [invite, setInvite] = useState(null), [question, setQuestion] = useState(null), [removing, setRemoving] = useState(null), [code, setCode] = useState(''), [role, setRole] = useState(joinRole.get), [name, setName] = useState(''), [founding, setFounding] = useState(false), working = useRef(false);
  const guarded = async f => { if (working.current) return; working.current = true; setBusy(true); setMessage(''); try { await f(); } catch (e) { if (e.code === SIGNED_OUT) onClosed(e.message); else setMessage(e.message || 'Nie udało się połączyć'); } finally { working.current = false; setBusy(false); } };
  const [personId, setPerson] = useState(null), person = crew?.members.find(m => m.userId === personId), [map, setMap] = useState(null);
  const [added, setAdded] = useState({}), me = crew?.members.find(m => m.userId === session.userId), nick = me?.nick || driver.trim() || 'Rider';
  const run = (action, done) => guarded(async () => { await account.with(action); const now = await account.with(api.crew); setCrew(now); if (!now && await account.with(api.amBlocked)) throw new Error('To konto zostało zablokowane przez admina aplikacji. Garaż i trasy w telefonie działają dalej.'); showFaces(await account.with(api.avatars)); const o = (await Files.get(CACHE).catch(() => null))?.data; setMap(o); setAdded(addedCounts(o)); setLoaded(true); done?.(); });
  /** Profil w telefonie jest ważniejszy; serwer uzupełnia tylko to, czego na nowym telefonie brakuje. */
  const load = () => run(async s => { await sendBike(s); const remote = await api.profile(s), nick = driver.trim().slice(0, 30) || remote?.nick || 'Rider', lv = level ?? remote?.level ?? 2; if (remote && (remote.nick !== nick || remote.level !== lv)) await api.updateProfile(s, { nick, level: lv }); if (!driver.trim() || !level) onProfile(nick, levelFrom(lv) ?? 2); });
  useEffect(() => { load(); }, [session.userId]);
  // Mapa ekipy pobiera się osobno, a z niej są liczby i lista dodanych miejsc.
  const refresh = () => { load(); crewMap.open(); };
  useEffect(() => { if (crewMap.updatedAt) Files.get(CACHE).then(o => { if (o) { setMap(o.data); setAdded(addedCounts(o.data)); } }, () => { }); }, [crewMap.updatedAt]);
  const setAvatar = file => run(async s => { let image = null; if (file) try { image = await shrinkAvatar(file); } catch { throw new Error('Nie udało się odczytać zdjęcia.'); } await api.setAvatar(s, image); }, changed), pick = () => pickFile('image/*', setAvatar);
  const status = m => statusOf(m, session.userId, crew?.watch, isGuest(me?.role));
  const seen = new Map(useCrewPeople().map(p => [p.id, p])), rank = m => { const p = seen.get(m.userId), s = p && presence(p, ride.fix?.pos); return !s?.online ? status(m) === 'app' ? 1 : 0 : s.rides ? 3 : 2; }, online = (crew?.members ?? []).filter(m => m.userId === session.userId || rank(m) > 0).length;
  /** Najpierw Ty, potem osoby online (jeżdżące wyżej), admini i reszta alfabetycznie. */
  const people = [...crew?.members ?? []].sort((a, b) => (b.userId === session.userId) - (a.userId === session.userId) || rank(b) - rank(a) || b.admin - a.admin || a.nick.localeCompare(b.nick, 'pl'));
  const close = action => guarded(async () => { if (action) await account.with(action); else { await share.leave(); await push.leave(); } if (!action) try { await api.signOut(account.stored()); } catch { } await account.close(); onClosed(''); });
  const admin = crew?.members.some(m => m.userId === session.userId && m.admin), alone = crew?.members.length === 1, pretty = invite?.code.match(/.{1,4}/g).join('-'), ask = () => setQuestion(null);
  const send = async () => { const text = `Dołącz do ekipy ${crew.name} w ${APP_NAME}${invite.guests ? ' jako Rodzic lub Widz' : ''}. Kod: ${pretty}`; try { if (navigator.share) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); toast('Skopiowano zaproszenie'); } } catch { } };
  return html`<${SectionHeader} title="Konto" subtitle=${session.email}/>
    <section class="card row"><button type="button" class="plain" aria-label="Zmień avatar" disabled=${busy} onClick=${pick}><${Face} id=${session.userId} nick=${nick} size=${76}/></button><div class="grow"><b class="title">${nick}</b><small class="muted">${[me && roleLabel(me.role), !isGuest(me?.role) && levelName(level), 'avatar widzi tylko Twoja ekipa'].filter(Boolean).join(' • ')}</small><div class="row wrap"><${Btn} kind="text" disabled=${busy} onClick=${pick}>${faces.has(session.userId) ? 'Zmień zdjęcie' : 'Dodaj zdjęcie'}<//>${faces.has(session.userId) && html`<${Btn} kind="text" danger disabled=${busy} onClick=${() => setAvatar(null)}>Usuń<//>`}</div></div></section>
    ${busy && html`<${Progress}/>`}${message && html`<${Section} title="Nie udało się" icon="info"><p class="late">${message}</p><div><${Btn} kind="outline" disabled=${busy} onClick=${load}>Spróbuj ponownie<//></div><//>`}
    ${loaded && !crew && html`<${Section} title="Dołącz do ekipy" icon="moto">${!founding ? html`<p class="muted">Wpisz kod od admina ekipy.</p><${Field} label="Kod zaproszenia" value=${code} onInput=${t => setCode(t.toUpperCase().slice(0, 12))} autocapitalize="characters" autocorrect="off" spellcheck=${false}/><b>Dołączam jako</b><${RolePicker} value=${role} onPick=${r => { setRole(r); joinRole.set(r); }}/><${Btn} class="wide" disabled=${busy || code.replace(/[^\p{L}\d]/gu, '').length !== 8} onClick=${() => { let text = ''; run(async s => { text = joinedText(role, await api.joinCrew(s, code, role)); }, () => { setCode(''); if (text) toast(text, true); crewMap.open(); }); }}>Dołącz<//><div><${Btn} kind="text" onClick=${() => setFounding(true)}>Zakładam nową ekipę<//></div>`
      : html`<${Field} label="Nazwa ekipy" value=${name} onInput=${setName} max=${40}/><${Btn} class="wide" disabled=${busy || !name.trim()} onClick=${() => run(s => api.createCrew(s, name.trim()), () => setFounding(false))}>Załóż ekipę<//><div><${Btn} kind="text" onClick=${() => setFounding(false)}>Mam kod zaproszenia<//></div>`}<//>`}
    ${crew && html`<${Section} title=${crew.name} icon="moto"><div class="row"><p class="muted grow">Osoby w ekipie: ${crew.members.length}${online > 0 ? ` • online: ${online}` : ''}${Object.keys(added).length ? ` • dodane miejsca: ${Object.values(added).reduce((a, b) => a + b, 0)}` : ''}</p><${Btn} kind="text" disabled=${busy || crewMap.busy} onClick=${refresh}>${busy || crewMap.busy ? 'Pobieram…' : 'Odśwież'}<//></div><div class="members">${people.map(m => html`<div class="member row" key=${m.userId}><button type="button" class="plain row grow" aria-label=${`Pokaż osobę: ${m.nick}`} onClick=${() => { setMessage(''); setPerson(m.userId); }}><span class=${`status ${status(m)}`}><${Face} id=${m.userId} nick=${m.nick} size=${48}/><i role="img" aria-label=${STATUS[status(m)]}/></span><div class="grow"><div class="row wrap tight"><b class="clip">${m.nick}</b>${m.userId === session.userId && html`<i class="tag">Ty</i>`}${m.role !== 'member' && html`<i class=${`tag ${m.admin ? 'on' : ''}`}>${roleLabel(m.role)}</i>`}</div>${bikes.has(m.userId) && html`<small class="bikeline">${bikeLabel(bikes.get(m.userId))}</small>`}<small class="muted">${[!isGuest(m.role) && levelName(m.level), isGuest(m.role) ? 'tylko ogląda mapę' : `dodane na mapę: ${added[m.userId] || 0}`, m.role === 'child' && m.chat && 'czat włączony'].filter(Boolean).join(' • ')}</small>${m.userId === session.userId ? share.on && html`<small class="good"><i class="dot inline"/>Online • ekipa widzi Twoją pozycję</small>` : seen.has(m.userId) ? html`<small><${Presence} p=${seen.get(m.userId)}/></small>` : status(m) === 'app' && html`<small class="soon">${STATUS.app}</small>`}</div></button>${admin && m.userId !== session.userId && html`<${IconBtn} icon="delete" color=${COLORS.late} label=${`Usuń z ekipy: ${m.nick}`} onClick=${() => setRemoving(m)}/>`}</div>`)}</div><//>
      ${crew.members.some(m => m.userId !== session.userId && isGuest(m.role) !== isGuest(me?.role)) && html`<${Section} title="Podgląd pozycji" icon="person"><${WatchList}/><//>`}
      ${me && mayChat(me) && html`<${Section} title="Powiadomienia" icon="chat"><${PushSwitch}/><//>`}
      ${admin && html`<${Section} title="Zaproszenia" icon="add">${!invite ? html`<p class="muted">Kod działa 14 dni i pozwala dołączyć 20 osobom. Ze zwykłym każdy sam wybiera rangę poza adminem, a kod dla gości wpuszcza tylko Rodzica i Widza.</p>` : html`<b class="invite accent">${pretty}</b><p class="small muted">${invite.guests ? 'Tylko dla Rodzica i Widza. ' : ''}Ważny do ${dayText(invite.expiresAt)}. Zapisz go lub wyślij teraz, później nie da się go podejrzeć.</p><${Btn} class="wide" onClick=${send}>Wyślij kod<//>`}<${Btn} kind="outline" class="wide" disabled=${busy} onClick=${() => run(async s => setInvite(await api.createInvite(s, crew.id)))}>Nowy kod<//><${Btn} kind="outline" class="wide" disabled=${busy} onClick=${() => run(async s => setInvite(await api.createInvite(s, crew.id, true)))}>Nowy kod dla gości<//><div><${Btn} kind="text" disabled=${busy} onClick=${() => setQuestion('revoke')}>Unieważnij wszystkie kody<//></div><//>`}`}
    <${AppPanel} onClosed=${onClosed}/>
    <${Btn} kind="outline" class="wide" disabled=${busy} onClick=${() => close(null)}>Wyloguj<//>${crew && html`<div><${Btn} kind="text" danger disabled=${busy} onClick=${() => setQuestion('leave')}>Opuść ekipę<//></div>`}<div><${Btn} kind="text" danger disabled=${busy} onClick=${() => setQuestion('delete')}>Usuń konto<//></div>
    ${person && html`<${PersonSheet} person=${person} me=${person.userId === session.userId} map=${map} admin=${admin} busy=${busy} error=${message} onRole=${r => run(s => api.setRole(s, crew.id, person.userId, r), () => { setInvite(null); crewMap.people(); })} onChat=${on => run(s => api.setChat(s, crew.id, person.userId, on))} onDismiss=${() => setPerson(null)}/>`}
    ${removing && html`<${Confirm} title=${`Usunąć ${removing.nick} z ekipy?`} text="Ta osoba straci dostęp do miejscówek i rankingów. Dotychczasowe kody zaproszeń przestaną działać." onDismiss=${() => setRemoving(null)} onConfirm=${() => { const m = removing; setRemoving(null); setInvite(null); run(s => api.removeMember(s, crew.id, m.userId)); }}/>`}
    ${question === 'leave' && html`<${Confirm} title="Opuścić ekipę?" yes="Opuść" text=${alone ? 'Jesteś ostatnią osobą. Ekipa zostanie usunięta razem z miejscówkami i rankingami.' : 'Stracisz dostęp do miejscówek i rankingów. Powrót wymaga nowego kodu.'} onDismiss=${ask} onConfirm=${() => { ask(); setInvite(null); run(s => api.leaveCrew(s, crew.id)); }}/>`}
    ${question === 'delete' && html`<${Confirm} title="Usunąć konto?" yes="Usuń konto" text=${`Konto, zaliczenia, czasy i oceny znikną z serwera na stałe.${alone ? ' Zniknie też cała ekipa, bo nie ma w niej nikogo innego.' : ''} Garaż i trasy w telefonie zostają.`} onDismiss=${ask} onConfirm=${() => { ask(); close(api.deleteAccount); }}/>`}
    ${question === 'revoke' && html`<${Confirm} title="Unieważnić kody?" yes="Unieważnij" text="Nikt nie dołączy już dotychczasowymi kodami. Członkowie ekipy zostają." onDismiss=${ask} onConfirm=${() => { ask(); setInvite(null); run(s => api.revokeInvites(s, crew.id)); }}/>`}`;
}
const Glyph = ({ children }) => html`<svg class="glyph" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${children}</svg>`;
const SHARE = html`<${Glyph}><path d="M8 9H6v12h12V9h-2M12 15V3M8.5 6.5 12 3l3.5 3.5"/><//>`, PLUS = html`<${Glyph}><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8.5v7M8.5 12h7"/><//>`;
/** Messenger, Instagram i podobne otwierają linki u siebie, a tam nie ma dodawania do ekranu początkowego. */
const insideApp = /FBAN|FBAV|FB_IAB|Instagram|Messenger|Snapchat|TikTok|musical_ly|WhatsApp|GSA\//i.test(navigator.userAgent) || isIos && !/Safari\//.test(navigator.userAgent);
const choice = prefs('web');
/** Aplikacja z ikony ma osobne dane niż Safari, więc instalacja musi być przed kreatorem. */
export const needsInstall = onboarded => isIos && !standalone() && !onboarded && !choice.get('stay');
export function Welcome({ onStay }) {
  const link = location.origin + location.pathname, step = (n, art, title, detail) => html`<li class="card row"><b class="stepno">${n}</b><div class="grow"><b class="title">${title}</b><small class="muted">${detail}</small></div>${art}</li>`;
  return html`<div class="page wizard"><img class="wizardlogo" src="img/icon-192.png" alt="Logo SzuroBuro"/><h1 class="accent center">${APP_NAME}</h1><p class="muted center">Garaż, serwis i trasy enduro • wersja Web iOS</p>
    ${insideApp ? html`<div class="card selected"><b class="title">Najpierw otwórz w Safari</b><p class="muted">Ten link otworzył się wewnątrz innej aplikacji, a z niej nie da się zainstalować SzuroBuro. Skopiuj adres i wklej go w Safari.</p><${Btn} class="wide" onClick=${() => navigator.clipboard.writeText(link).then(() => toast('Skopiowano adres'), () => toast(link, true))}>Kopiuj adres<//></div>` : html`<b class="big">Zainstaluj w trzech krokach</b>`}
    <ol class="steps">${step(1, SHARE, 'Dotknij „Udostępnij”', 'Kwadrat ze strzałką w górę. Jeśli go nie widać, dotknij najpierw ••• przy pasku adresu.')}${step(2, PLUS, 'Wybierz „Do ekranu początkowego”', 'Przewiń listę w dół, a potem dotknij „Dodaj”. „Otwórz jako aplikację” zostaw włączone.')}${step(3, html`<img class="stepicon" src="img/icon-180.png" alt=""/>`, 'Otwórz SzuroBuro Garage&Ride z ikony', 'Tam ustawisz swój motocykl. Możesz potem zamknąć tę kartę.')}</ol>
    <p class="small muted">Aplikacja z ikony ma osobne dane, działa bez zasięgu i nie gasi ekranu podczas nagrywania trasy. Potrzebny jest iOS 16.4 lub nowszy.</p>
    <div class="center"><${Btn} kind="text" onClick=${() => { choice.set({ stay: true }); onStay(); }}>Zostaję w przeglądarce<//></div></div>`;
}
/** Strona otwarta w Safari traci dane po 7 dniach bez wizyty, dlatego podpowiada instalację. */
export function InstallHint() {
  const seen = prefs('web'), [open, setOpen] = useState(isIos && !standalone() && !seen.get('installHint')); if (!open) return null;
  return html`<div class="card selected"><b class="title">Zainstaluj na iPhonie</b><p class="muted">W Safari dotknij „Udostępnij”, a potem „Do ekranu początkowego”. Bez tego iOS może usunąć garaż i trasy po 7 dniach bez otwierania strony.</p><div class="row end"><${Btn} kind="text" onClick=${() => { seen.set({ installHint: true }); setOpen(false); }}>Rozumiem<//></div></div>`;
}

// --- wskazówki o działaniu na iOS ---
const IOS_TIPS = [
  ['Nagrywanie trasy', 'route', ['Ekran musi być włączony, a aplikacja otwarta. Przycisk blokady, przejście do innej aplikacji lub rozmowa robią przerwę w śladzie. Po powrocie nagranie trwa dalej.', 'Ekran nie gaśnie sam. Aby oszczędzać baterię, użyj w czasie nagrywania przycisku „Przyciemnij ekran” na mapie zamiast przycisku blokady. Wrócisz, dotykając ekranu dwa razy.', 'Wyłącz tryb niskiego zużycia energii, bo może wygaszać ekran mimo blokady.']],
  ['Pozycja dla ekipy', 'person', ['Ekipa widzi Twoje nowe położenie tylko przy włączonym ekranie i otwartej aplikacji. Potem zostaje ostatnie znane miejsce z podpisem, ile minęło czasu.', 'Udostępnianie włączasz osobiście przyciskiem na mapie, a kończy się samo o wybranej porze.']],
  ['Zgody', 'center', ['Zezwól na lokalizację podczas używania i zostaw włączone „Dokładne położenie”. Gdy GPS nie działa, sprawdź w Ustawieniach iPhone’a: Prywatność → Usługi lokalizacji.', 'O czujniki ruchu iPhone pyta dopiero po dotknięciu przycisku. Bez tej zgody nie zadziała pomiar drgań silnika.']],
  ['Dane', 'layers', ['Aplikacja z ikony i karta w Safari mają osobne dane. Używaj ikony.', 'Usunięcie ikony kasuje garaż i trasy. Najpierw zapisz kopię: Ustawienia → Dane i pamięć → Zapisz kopię, potem „Zachowaj w Plikach”.', 'Ta sama kopia przenosi dane między iPhone’em a aplikacją na Androida.']],
  ['Powiadomienia i dźwięk', 'schedule', ['Powiadomienia z czatu włączysz na czacie albo w „Konto ekipy”. Wymagają iOS 16.4 i aplikacji otwieranej z ikony.', 'Przypomnienia serwisowe zobaczysz po otwarciu aplikacji, nie jako powiadomienia w tle.', 'Zamiast wibracji są dźwięki, więc podgłośnij telefon przed jazdą.', 'Zmiany dla ekipy zrobione bez zasięgu wyślą się, gdy otworzysz aplikację z internetem.']],
  ['Uaktualnienia', 'download', ['Nowa wersja pobiera się sama. Aby ją wczytać, zamknij aplikację w przełączniku aplikacji i otwórz ponownie.']]
];
export const IosTipsScreen = () => html`<${SectionHeader} title="Wskazówki iOS" subtitle="Co w wersji Web iOS działa inaczej niż na Androidzie"/>${IOS_TIPS.map(([title, icon, tips]) => html`<${Section} title=${title} icon=${icon}>${tips.map(t => html`<p>• ${t}</p>`)}<//>`)}`;
/** Najważniejsza różnica pokazana raz na stronie głównej; reszta jest w menu. */
export function IosTipsHint({ onOpen }) {
  const [open, setOpen] = useState(isIos && !choice.get('iosTips')); if (!open) return null;
  const close = () => { choice.set({ iosTips: true }); setOpen(false); };
  return html`<div class="card selected"><b class="title">Zanim ruszysz z iPhone’em</b><p class="muted">Trasa nagrywa się tylko przy włączonym ekranie i otwartej aplikacji. Nie blokuj telefonu, użyj „Przyciemnij ekran”.</p><div class="row end"><${Btn} kind="text" onClick=${close}>Rozumiem<//><${Btn} kind="tonal" onClick=${() => { close(); onOpen(); }}>Wszystkie wskazówki<//></div></div>`;
}
/** Pobranie aplikacji na Androida prosto z serwera ekipy; link powstaje po dotknięciu przycisku i działa 2 minuty. */
function ApkDownload({ driver, level, onProfile }) {
  const [signing, setSigning] = useState(false), [joining, setJoining] = useState(false), [code, setCode] = useState(''), [role, setRole] = useState(joinRole.get), [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [got, setGot] = useState('');
  const download = async before => {
    setSigning(false); if (!account.stored()) return setSigning(true);
    setBusy(true); setMessage(''); setGot('');
    try {
      if (before) { await account.with(before); setJoining(false); }
      const r = await account.with(api.latestRelease);
      if (r) { const url = await account.with(s => api.releaseUrl(s, r)); setGot(r.version_name); location.assign(url); }
      else if (await account.with(api.crew)) setMessage('Admin ekipy nie wydał jeszcze żadnej wersji. Poproś go o plik APK.');
      else { setRole(joinRole.get()); setJoining(true); }
    } catch (e) { if (e.code === SIGNED_OUT) setSigning(true); setMessage(e.message || 'Nie udało się pobrać. Spróbuj ponownie.'); } finally { setBusy(false); }
  };
  return html`${insideApp && html`<p class="soon">Ta strona otworzyła się wewnątrz innej aplikacji, która może nie pobrać pliku. Otwórz ją w Chrome.</p>`}
    ${signing ? html`<p>Plik dostaje tylko ekipa, więc najpierw zaloguj się albo załóż konto.</p><${AccountScreen} driver=${driver} level=${level} onProfile=${onProfile} onSession=${() => download()}/>`
      : joining ? html`<p>Wpisz kod od admina ekipy, a pobieranie ruszy od razu.</p><${Field} label="Kod zaproszenia" value=${code} onInput=${t => setCode(t.toUpperCase().slice(0, 12))} autocapitalize="characters" autocorrect="off" spellcheck=${false}/><b>Dołączam jako</b><${RolePicker} value=${role} onPick=${r => { setRole(r); joinRole.set(r); }}/><${Btn} class="wide" disabled=${busy || code.replace(/[^\p{L}\d]/gu, '').length !== 8} onClick=${() => download(s => api.joinCrew(s, code, role))}>Dołącz i pobierz<//>`
        : html`<${Btn} class="wide" icon="download" disabled=${busy} onClick=${() => download()}>${busy ? 'Przygotowuję link…' : got ? 'Pobierz jeszcze raz' : 'Pobierz aplikację'}<//>`}
    ${message && html`<p class="late">${message}</p>`}${got && html`<p>Pobieram wersję ${got}. Otwórz plik z powiadomienia i zezwól przeglądarce na instalowanie aplikacji. Kolejne wersje aplikacja pobierze już sama.</p>`}
    <p class="small muted">Link jest tylko dla Ciebie i działa 2 minuty, więc nie przesyłaj go dalej.</p>`;
}
/** Android ma pełną aplikację, a ta wersja powstała dla iOS. Wybór zostaje zapamiętany. */
export const needsAndroidInfo = () => isAndroid && !choice.get('androidStay');
export const AndroidInfo = ({ onStay, ...profile }) => html`<div class="page wizard"><img class="wizardlogo" src="img/icon-192.png" alt="Logo SzuroBuro"/><h1 class="accent center">${APP_NAME}</h1><p class="muted center">To jest wersja Web iOS, przeznaczona dla iPhone’a</p>
    <div class="card selected"><b class="title">Na Androida jest natywna aplikacja APK</b><p>Zainstaluj ją zamiast tej strony. Nagrywa trasę także przy zgaszonym ekranie, wibruje i przypomina o serwisie w tle.</p>${configured ? html`<${ApkDownload} ...${profile}/>` : html`<p class="muted">O plik APK poproś kogoś z ekipy.</p>`}</div>
    <p class="small muted">Masz już dane w tej wersji? Zapisz kopię w Ustawieniach i przywróć ją w aplikacji na Androida.</p>
    <div class="center"><${Btn} kind="text" onClick=${() => { choice.set({ androidStay: true }); onStay(); }}>Zostaję w wersji Web<//></div></div>`;
/** Wpisy nowsze niż ostatnio widziane; wersja 1.1 jeszcze ich nie zapamiętywała. */
const seenNews = prefs('news'), NEWS_BEFORE = 'Wskazówki iOS w menu: co działa inaczej niż na Androidzie';
/** Zmiany ze wszystkich pominiętych wersji; gdy zapamiętanego wpisu już nie ma, trzy ostatnie wersje. */
export const freshNews = (all, seen) => { const at = all.findIndex(v => v.indexOf(seen) > 0); return at < 0 ? all.slice(0, 3) : [...all.slice(0, at), all[at].slice(0, all[at].indexOf(seen))].filter(v => v.length > 1); };
/** Okno po aktualizacji. Nowy użytkownik (known = false) go nie widzi. */
export function WhatsNew({ known }) {
  const [fresh, setFresh] = useState(() => known ? freshNews(NEWS, seenNews.get('seen', NEWS_BEFORE)) : []), close = () => { seenNews.set({ seen: NEWS[0][1] }); setFresh([]); };
  useEffect(() => { if (!known) close(); }, []);
  return fresh.length > 0 && html`<${Dialog} title="Co nowego" onDismiss=${close} actions=${html`<${Btn} onClick=${close}>Rozumiem<//>`}>${newsList(fresh)}<//>`;
}
