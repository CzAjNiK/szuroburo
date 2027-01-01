// Samouczek: wszystkie funkcje aplikacji w rozwijanych rozdziałach. Po dodaniu funkcji dopisz ją tutaj i w Tutorial.kt.
import { html, useState, Icon, Btn, SectionHeader } from './ui.js';
import { configured } from './community.js';

/** [tytuł, ikona, ekran, napis na przycisku, [[nazwa, opis], …]] */
const CHAPTERS = [
  ['Pierwsze kroki', 'moto', 'Moje MOTO', 'Otwórz garaż', [
    ['Kreator', 'Przy pierwszym uruchomieniu wpisujesz motocykl, mth i styl jazdy. Możesz go powtórzyć: „O aplikacji” → „Uruchom kreator ponownie”.'],
    ['Pasek na dole', 'Przewija się w bok i prowadzi do najczęstszych ekranów. „Menu” po prawej pokazuje wszystkie.'],
    ['Zgoda na lokalizację', 'Bez niej nie działa mapa z Twoją pozycją, nagrywanie ani nawigacja. Kropka „GPS” na mapie pokazuje dokładność sygnału.'],
    ['Instalacja na iPhonie', 'W Safari wybierz „Udostępnij”, potem „Do ekranu początkowego” i otwieraj aplikację z ikony. Inaczej iOS może usunąć dane.']
  ]],
  ['Garaż i motocykle', 'garage', 'Moje MOTO', 'Otwórz garaż', [
    ['Motocykle', '„Dodaj motocykl” dopisuje kolejny. Dotknij motocykla na liście, aby go wybrać; plan serwisu, historia i kolor aplikacji dopasują się do niego. Ołówek otwiera edycję.'],
    ['Kafelki', 'Najbliższy serwis, ostatni serwis, remont silnika (tłok, cylinder i korba), trasy i notatki. Dotknięcie otwiera szczegóły.'],
    ['Co i kiedy', 'Przewijany pasek najpilniejszych prac przy wybranym motocyklu.']
  ]],
  ['Motogodziny (mth)', 'schedule', 'Moje MOTO', 'Otwórz garaż', [
    ['Stan licznika', 'Dotknij mth przy motocyklu, aby wpisać stan licznika, doliczyć jazdę bez nagrania albo cofnąć ostatnią zmianę.'],
    ['Liczenie z jazdy', 'Czas nagranych jazd może sam trafiać do mth. W Ustawieniach wybierz „Pytaj po sesji”, „Doliczaj samo” albo „Nie licz”.'],
    ['Postoje i korekta', 'Dłuższy postój nie jest liczony, a „Korekta do licznika” wyrównuje różnicę między telefonem a motocyklem.'],
    ['Drgania silnika', '„Wykrywaj silnik po drganiach” to funkcja eksperymentalna: rozpoznaje, czy silnik pracował na postoju.']
  ]],
  ['Serwis', 'service', 'Najbliższy serwis', 'Otwórz plan', [
    ['Plan', 'Pokazuje, co i za ile mth zrobić. Kolor i napis mówią, czy praca jest w terminie, wkrótce czy po terminie.'],
    ['Styl jazdy', 'Od Amatora do Pro. Im ostrzej jeździsz, tym krótsze zalecane przerwy między serwisami.'],
    ['Remont silnika', 'Tłok, cylinder i korba w jednej pozycji. Termin wyznacza to, co wypada wcześniej, a aplikacja podpowiada, czy przy wymianie tłoka wystarczy sprawdzić korbę, czy lepiej od razu ją wymienić.'],
    ['Częściej lub rzadziej', 'Przycisk „Interwały” w planie skraca albo wydłuża wszystkie terminy motocykla o wybrany procent względem serwisówki.'],
    ['Wykonany serwis', '„Dodaj serwis” zapisuje pracę, datę, mth, koszt i notatkę, a termin liczy się od nowa. Wpisy są w zakładce „Historia”.'],
    ['Własne terminy', 'Dotknij pracy w planie i wybierz „Popraw termin”, aby ustawić własny interwał lub ostatnie wykonanie. Suwak na dole okna przesuwa od razu wszystkie interwały.'],
    ['Przypomnienia', 'Pokazują się na stronie głównej po otwarciu aplikacji. „mth alert” w Ustawieniach decyduje, jak wcześnie.']
  ]],
  ['Notatki i instrukcje', 'notes', 'Notatki', 'Otwórz notatki', [
    ['Notatki', 'Ustawienia zawieszenia, numery części, lista rzeczy do zrobienia. Notatkę przypiszesz do motocykla.'],
    ['Instrukcje serwisowe', '„Instrukcje” w menu szukają w internecie instrukcji i katalogu części do Twojego modelu.']
  ]],
  ['Nagrywanie trasy', 'record', 'Rejestruj trasę', 'Otwórz trasę', [
    ['Start i koniec', '„Nagrywaj” zaczyna ślad, „Pauza” go wstrzymuje, a „Stop” pyta o nazwę i zapis. Przypadkowe „Stop” niczego nie kasuje.'],
    ['Ekran w czasie jazdy', 'Musi być włączony, a aplikacja otwarta. Zamiast blokować telefon użyj na mapie księżyca: ekran robi się czarny, a nagranie trwa. Wracasz, dotykając dwa razy.'],
    ['Punkt na trasie', 'Pinezka z plusem obok „Stop” zapisuje w tym miejscu np. błoto, tankowanie albo awarię.'],
    ['Zapisane trasy', '„Trasy” pokazuje listę. Możesz nawigować po śladzie, zmienić nazwę, wysłać plik GPX, udostępnić trasę ekipie lub ją usunąć. „Importuj” wczytuje pliki GPX.']
  ]],
  ['Planowanie i nawigacja', 'navigation', 'Rejestruj trasę', 'Otwórz trasę', [
    ['Cel', 'Przytrzymaj palec na mapie i potwierdź. Aplikacja wyznaczy trasę do 35 km drogami polnymi i leśnymi, z dala od zabudowy.'],
    ['Legalnie czy dowolnie', '„Legalnie” omija drogi bez prawa wjazdu, a „Dowolnie” ostrzega o nich, ale pozwala jechać. Mapa nie zna wszystkich zakazów, więc znak w terenie jest ważniejszy.'],
    ['Przez wybrane miejsce', 'Po wybraniu celu dotknij mapy, a trasa pobiegnie przez to miejsce. Dotknięcie punktu pozwala go usunąć. W trybie „Dowolnie” sąsiednie punkty łączą się wprost, gdy planer musiałby nadłożyć dużo drogi. Przy brodzie postaw po jednym punkcie na obu brzegach.'],
    ['Rysowanie palcem', 'Kreska wyznacza przebieg trasy, a na gotowej trasie zastępuje jej fragment. „Przyklejaj” trzyma się dróg oraz skraju pól i lasów z mapy, „Punkty” pozwala przesuwać pojedyncze miejsca. Dwoma palcami przesuwasz i przybliżasz mapę w trakcie rysowania.'],
    ['Linia prosta', 'Przy rysowaniu wybierz „Prosta” i przeciągnij od miejsca do miejsca. Linia układa się wzdłuż drogi, skraju pola, lasu lub wody albo prostopadle do nich, a planer jej nie zmienia. Przydaje się na przejazd brzegiem pola, strumyk i wąwóz.'],
    ['Potwierdzona trasa', '„Potwierdź” zapisuje narysowaną drogę jako przejezdną. Planer będzie z niej korzystał sam, także w trybie „Legalnie”. Na mapie chowa się pod zieloną drogą, a na śladzie ekipy widać ją jako szare kreski.'],
    ['W czasie jazdy', 'Na górze widać następny zakręt, na dole prędkość, drogę i czas do celu. Po zjechaniu z trasy strzałka wskazuje powrót. Aby pojechać inaczej, przytrzymaj mapę lub zmień trasę kreską.'],
    ['Jazda po śladzie', 'Dotknij szlaku na mapie albo wybierz „Nawiguj” przy zapisanej trasie. Możesz dołączyć w najbliższym punkcie, zacząć od początku lub odwrócić kierunek.']
  ]],
  ['Mapa', 'layers', 'Rejestruj trasę', 'Otwórz mapę', [
    ['Gesty', 'Dwoma palcami przybliżasz i obracasz mapę. W czasie śledzenia robisz to wokół motocykla, a śledzenie wyłącza dopiero przesunięcie jednym palcem.'],
    ['Przyciski', 'Pełny ekran, zdjęcia satelitarne, przybliżanie, kompas (północ lub kierunek jazdy u góry) i powrót do Twojej pozycji.'],
    ['Legenda', 'Włącza i ukrywa tory, leśniczówki, górki, drogi i inne warstwy.'],
    ['Kolory dróg', 'Mocna zieleń: wjazd dozwolony według mapy. Blada zieleń: droga polna bez znanego zakazu. Kreskowany pomarańcz: droga leśna bez prawa wjazdu. Limonkowe linie to Twoje przejazdy.'],
    ['Górki 😏', 'Im większa ikona, tym wyższe wzniesienie. Dotknij jej, aby zobaczyć nazwę, wysokość i kto z ekipy tam był.'],
    ['Bez zasięgu', 'Obejrzane fragmenty mapy zostają w telefonie, więc przed wyjazdem przejrzyj okolicę przez internet.']
  ]],
  ['GTA MODE: mapa ekipy', 'climb', 'GTA MODE', 'Otwórz GTA MODE', [
    ['Miejsca', 'Podjazdy, próby, pętle, legalne tory, błoto, wąwozy, punkty widokowe, ostrzeżenia „Przypał!”, garaże i trasy. Dotknij ikony, aby otworzyć kartę z opisem, zdjęciem, oceną i rankingiem.'],
    ['Dodawanie', '„Dodaj” albo przytrzymanie mapy. Podjazd, próbę i pętlę nagrywasz na miejscu lub wycinasz z zapisanej trasy. Miejsce zmienia tylko autor i admin.'],
    ['Lista', 'Wszystkie miejsca według rodzaju albo osoby, która je dodała.'],
    ['Przejezdne trasy', 'Narysuj połączenie, którego brakuje na mapie, a ekipa potwierdzi, czy da się przejechać.'],
    ['Bez zasięgu', 'Miejsca, wyniki i oceny czekają w telefonie i wysyłają się same. W tym czasie są oznaczone jako czekające.']
  ]],
  ['Zaliczanie i jazda na czas', 'timer', 'GTA MODE', 'Otwórz GTA MODE', [
    ['Samo zaliczanie', 'Podjedź do miejsca na 10 metrów, a do górki na 30, i zaliczy się samo. Wyłączysz to przełącznikiem „Zaliczaj miejsca same”.'],
    ['Próba i pętla', 'Czas rusza sam na linii startu i zatrzymuje się na mecie. Do rankingu trafia tylko Twój najlepszy wynik, a skróty nie zaliczają przejazdu.'],
    ['Jedź i startuj', 'Stań kilkanaście metrów przed startem, wybierz „Jedź i startuj” i ruszaj. Licznik włączy się po przejechaniu startu.'],
    ['Podjazd', 'Wybierz „Jedź spróbować” i wjedź na szczyt oznaczony czerwoną kropką. Podjazdy nie zaliczają się same.'],
    ['Aplikacja na wierzchu', 'Zaliczanie i czasy działają tylko przy otwartej aplikacji.']
  ]],
  ['Ekipa na żywo', 'person', 'GTA MODE', 'Otwórz GTA MODE', [
    ['Pokaż mnie ekipie', 'Ikona osoby na mapie włącza Twoją pozycję na 1 godzinę, 3 godziny albo do końca jazdy. „Zakończ” wyłącza ją od razu.'],
    ['Włączanie z GTA MODE', 'Przy pierwszym wejściu aplikacja pyta o zgodę. Jeśli się zgodzisz, każde kolejne wejście pokazuje Cię ekipie na 3 godziny. Zmienisz to pod ikoną osoby.'],
    ['Kto jeździ', 'Kółka na dole mapy to osoby online: zielona kropka oznacza świeżą pozycję. Dotknij osoby, aby zobaczyć odległość i do niej dojechać.'],
    ['Kropki w „Konto ekipy”', 'Zielona: osoba udostępnia pozycję. Żółta: ma otwartą aplikację, ale nie pokazuje, gdzie jest. Czerwona: offline. Szara: stan nieznany, np. gdy Rodzic lub Widz nie ma zgody na podgląd.'],
    ['Ruch i ikony', 'Jadące osoby przesuwają się po mapie na żywo z kilkusekundowym opóźnieniem. Motocykl, samochód lub pieszego wybierzesz w „Twoja ikona na mapie”.'],
    ['To nie jest wzywanie pomocy', 'Bez zasięgu widać ostatnie znane miejsce. Na iPhonie pozycja idzie tylko przy włączonym ekranie i otwartej aplikacji.']
  ]],
  ['Konto ekipy i rangi', 'person', 'Konto ekipy', 'Otwórz konto', [
    ['Dołączanie', 'Załóż konto, wpisz kod od admina i wybierz rangę. Możesz też założyć własną ekipę.'],
    ['Jeżdżący i Dziecko', 'Mają pełny dostęp do mapy ekipy. Dziecko nie ma czatu, chyba że admin go włączy.'],
    ['Rodzic i Widz', 'Oglądają mapę bez dodawania i bez czatu. Pozycję danej osoby widzą dopiero po jej zgodzie: proszą o nią w „Podgląd pozycji”, a zgodę można cofnąć w każdej chwili.'],
    ['Admin', 'Tworzy kody, także osobne dla gości, zmienia rangi po dotknięciu osoby i może ją usunąć z ekipy. Poprawia i usuwa też wszystkie miejsca ekipy na mapie. Jest nim osoba, która założyła ekipę, i każdy, komu nada tę rangę.'],
    ['Admin aplikacji', '„Admin aplikacji” na dole ekranu „Konto ekipy” ma tylko osoba prowadząca aplikację. Zmienia nazwy innych ekip, ich rangi, osoby i miejsca na mapie. Zakłada też ekipę z kodem dla kogoś, blokuje konta, przywraca usunięte miejsca i widzi, kiedy i w jakiej wersji ktoś ostatnio miał otwartą aplikację. Nie widzi czatu ani pozycji innych ekip. Tylko ona wydaje też nowe wersje na Androida.'],
    ['Karta osoby', 'Avatar, motocykl, styl jazdy i liczba dodanych miejsc. Swój avatar zmienisz, dotykając go.']
  ]],
  ['Czat ekipy', 'chat', 'Konto ekipy', 'Otwórz konto', [
    ['Wiadomości', 'Widzi je tylko Twoja ekipa, a po 30 dniach znikają. Czat jest w menu, gdy masz do niego dostęp. Dotknij swojej wiadomości, aby ją usunąć.'],
    ['Powiadomienia', 'Włączysz je na czacie albo w „Konto ekipy”. Wymagają iOS 16.4 i aplikacji otwieranej z ikony.']
  ]],
  ['Prywatność i wspólna baza', 'info', 'Ustawienia', 'Otwórz ustawienia', [
    ['Pozycja', 'Serwer trzyma tylko ostatnie miejsce, bez przebytej drogi. Znika po wyłączeniu udostępniania.'],
    ['Wspólna baza tras', 'Planer korzysta z dróg przejechanych przez ekipę, a Twoje dokłada bez nicku, dat i 200 m wokół początku i końca jazdy. Wyłączysz ją przełącznikiem „Wspólna baza tras”.'],
    ['Trasy', 'Nagranie z nazwą i godzinami zostaje w telefonie. Na mapę ekipy trafia dopiero wtedy, gdy je udostępnisz, a do wspólnej bazy idzie sam przebieg dróg.']
  ]],
  ['Ustawienia, kopia i aktualizacje', 'tune', 'Ustawienia', 'Otwórz ustawienia', [
    ['Wygląd i jazda', 'Wielkość ekranu, mile, widok 3D, zbliżenie zależne od prędkości, wskazówki na pełnym ekranie i „Tryb słoneczny” na ostre światło.'],
    ['Kopia zapasowa', '„Zapisz kopię” tworzy plik z garażem, serwisem, notatkami i trasami. „Przywróć” zastępuje nim obecne dane. Ten sam plik działa na Androidzie i iPhonie.'],
    ['Aktualizacje', 'Nowa wersja pobiera się sama. Zamknij aplikację i otwórz ją ponownie, aby ją wczytać.'],
    ['Masz pomysł?', 'Napisz przez „Poproś o nową funkcję” na ekranie „O aplikacji”.']
  ]]
];
export function TutorialScreen({ onGo }) {
  const [open, setOpen] = useState([0]), toggle = i => setOpen(open.includes(i) ? open.filter(x => x !== i) : [...open, i]);
  return html`<${SectionHeader} title="Samouczek" subtitle="Dotknij rozdziału, aby go rozwinąć"/>${CHAPTERS.map(([title, icon, page, label, items], i) => { const on = open.includes(i); return html`<section key=${title} class="card"><button type="button" class="choice" aria-expanded=${on} onClick=${() => toggle(i)}><${Icon} name=${icon} class="accent"/><b class="title grow">${title}</b><${Icon} name="expand" rotate=${on ? 180 : 0} color="#C9CDD2"/></button>
    ${on && html`${items.map(([name, text]) => html`<div key=${name}><b>${name}</b><p class="muted">${text}</p></div>`)}${(configured || page !== 'Konto ekipy') && html`<${Btn} kind="tonal" class="wide" onClick=${() => onGo(page)}>${label}<//>`}`}</section>`; })}`;
}
