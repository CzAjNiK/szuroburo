# SzuroBuro Garage&Ride na iPhone'a

Wersja Web iOS: aplikacja webowa (PWA) przeniesiona z wersji na Androida 2.2.5B. Nie wymaga kompilacji ani Node.js: katalog `web/` to gotowa strona.

## Uruchomienie na komputerze

W katalogu projektu: `py -m http.server 8000 -d web`, potem otwórz http://localhost:8000.
Na telefonie ten adres nie wystarczy, bo iOS udostępnia GPS i blokadę wygaszania tylko stronom z HTTPS.

## Umieszczenie w internecie

Wystarczy dowolny hosting plików statycznych z HTTPS. Wgraj całą zawartość `web/`. Strona działa też w podkatalogu.
Po każdej zmianie podnieś `VERSION` w `sw.js`, inaczej telefony zostaną przy starej wersji.

`config.js` zawiera tylko publiczny klucz Supabase. Nigdy nie wpisuj tam klucza `service_role`.
Adres e-mail do zgłaszania pomysłów (`js/app.js`, funkcja `FeatureRequest`) będzie widoczny dla każdego, kto otworzy stronę.

## Instalacja na iPhonie

1. Otwórz adres w Safari.
2. „Udostępnij” → „Do ekranu początkowego”.
3. Uruchamiaj aplikację z ikony i zezwól na lokalizację.

Znajomym wystarczy wysłać adres strony: w Safari zobaczą ekran powitalny z tą instrukcją, a kreator dopiero po otwarciu z ikony.

Ikona dostaje nazwę „SzuroBuro Garage&Ride” (`apple-mobile-web-app-title` w `index.html` i `manifest.webmanifest`). iOS nie zmienia nazwy już dodanych ikon. Usunięcie ikony kasuje dane, więc przed ponownym dodaniem trzeba zapisać kopię.

Na Androidzie strona najpierw informuje o natywnej aplikacji i po zalogowaniu daje ekipie link do ostatniego wydania APK, ważny 2 minuty (`ApkDownload`). Różnice w działaniu na iOS są opisane w aplikacji: Menu → Wskazówki iOS.

Bez instalacji iOS może usunąć dane strony po 7 dniach bez wizyty. Aplikacja z ikony ma osobne dane niż karta w Safari.
Garaż i trasy z Androida przeniesiesz kopią: Ustawienia → Dane i pamięć → Zapisz kopię, a na iPhonie Przywróć.

## Czego iOS nie pozwala zrobić tak jak na Androidzie

- Nagrywanie działa tylko przy włączonym ekranie i otwartej aplikacji. Ekran nie gaśnie sam, ale po naciśnięciu przycisku blokady, przejściu do innej aplikacji albo w czasie rozmowy powstanie przerwa w śladzie. Po powrocie nagranie trwa dalej.
- Blokada wygaszania wymaga iOS 16.4, a w aplikacji z ikony 18.4. Na starszych ekran podtrzymuje niewidoczny film. Tryb niskiego zużycia energii może ją wyłączyć.
- Zamiast okienka nad innymi aplikacjami jest przycisk „Przyciemnij ekran”: czarny ekran z czasem i dystansem.
- Zamiast wibracji są dźwięki.
- Powiadomienia z czatu wymagają iOS 16.4 i aplikacji otwieranej z ikony. Włącza je każdy sam, na czacie albo w „Konto ekipy”.
- Przypomnienia serwisowe pojawiają się po otwarciu aplikacji, nie jako powiadomienia w tle.
- Zmiany dla ekipy zrobione bez zasięgu wysyłają się przy otwartej aplikacji.
- Aplikacja nie zmieni jasności ekranu; tryb słoneczny pogrubia linie i zaciemnia panele.

## Pliki

- `js/app.js` start, menu i strona główna; `js/ride.js` GPS, nagrywanie i nawigacja; `js/sensors.js` blokada ekranu, kompas i drgania.
- `js/worker.js` i `js/router.js` planer dróg terenowych; `js/crew.js` i `js/community.js` ekipa i serwer.
- Planer przykleja narysowaną kreskę do dróg (`snap`), łączy przerwy do 80 m (150 m między ślepymi końcami) i traktuje nagrane przejazdy jako drogi. Zasięg to 35 km; powyżej 20 km pobiera dane bez budynków.
- Warstwa dróg pokazuje też szacowaną sieć (`parseRoads`): ścieżki, przerwy, drogi lokalne i leśne. Po zmianie jej danych podnieś `ROADS` w `js/worker.js` i `VERSION` w `RoadStore.kt` na Androidzie.
- `js/garage.js` motocykle, interwały i motogodziny; `js/backup.js` kopia zgodna z Androidem.
- `js/photos.js` i `img/foto/` zdjęcia w kafelkach strony głównej (Wikimedia Commons). Autorzy i licencje są w `CREDITS` i w „O aplikacji”; nowe zdjęcie dopisz też w `sw.js`. `js/crewtile.js` to obrazek okolicy w kafelku „Mapa ekipy”.
- `vendor/` MapLibre GL JS 4.7.1 (BSD-3) oraz Preact (MIT) z htm (Apache-2.0).
