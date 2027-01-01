// Zdjęcia w kafelkach strony głównej. Leżą w aplikacji, więc działają bez zasięgu, a przy każdym otwarciu losują się inne. Odpowiednik: Photos.kt
/** Temat i punkt kadru każdego zdjęcia; plik to img/foto/<temat><numer>.webp. */
const AT = {
  zawieszenie: ["60% 50%", "50% 50%"],
  korba: ["50% 50%", "50% 50%"],
  cylinder: ["65% 50%", "50% 40%"],
  filtr: ["60% 40%"],
  naped: ["60% 50%", "60% 50%"],
  olej: ["60% 50%"],
  swieca: ["50% 60%", "50% 40%"],
  warsztat: ["35% 50%", "50% 50%", "50% 50%"],
  trasy: ["50% 60%", "50% 70%", "50% 60%"],
  notatki: ["50% 60%", "50% 50%"],
  jazda: ["50% 40%", "50% 40%", "50% 40%", "50% 40%", "50% 40%", "50% 40%", "50% 40%", "50% 40%", "50% 40%", "50% 40%", "50% 40%", "50% 40%"],
  skok: ["78% 50%", "75% 50%", "90% 50%", "85% 50%", "85% 50%"]
};
const start = Object.fromEntries(Object.keys(AT).map(k => [k, Math.floor(Math.random() * AT[k].length)]));
/** n-te z kolei zdjęcie tematu, stałe do zamknięcia aplikacji; kolejne numery dają różne zdjęcia. */
export function photo(topic, n = 0) { const i = (start[topic] + n) % AT[topic].length; return { file: topic + (i + 1), at: AT[topic][i] }; }
const WORK = { 'Olej': 'olej', 'Pompa oleju': 'olej', 'Filtr powietrza': 'filtr', 'Filtr paliwa': 'filtr', 'Gaźnik': 'filtr', 'Świeca': 'swieca', 'Napęd': 'naped', 'Zawieszenie': 'zawieszenie', 'Łożysko wahacza': 'zawieszenie', 'Główka ramy': 'zawieszenie', 'Remont silnika': 'cylinder', 'Korba': 'korba', 'Łożyska silnika': 'korba', 'Tłok': 'cylinder', 'Stan cylindra': 'cylinder', 'Zawór wydechowy': 'cylinder', 'Luzy zaworowe': 'cylinder', 'Rozrząd': 'cylinder' };
/** Temat zdjęcia dla rodzaju pracy; pozostałe prace pokazują narzędzia. */
export const workPhoto = category => WORK[category] ?? 'warsztat';
/** Autorzy i licencje: [tytuł, autor, licencja, strona]. Zdjęcia są przycięte i zmniejszone, a sceny z jazdy zamienione na czarno-białe. */
export const CREDITS = [
  ["GSXR Shock (3639723588)", "Andrew Napier", "CC BY 2.0", "https://commons.wikimedia.org/wiki/File:GSXR_Shock_(3639723588).jpg"],
  ["Garelli Cross 1968 10", "Huhu Uet", "CC BY-SA 3.0", "https://commons.wikimedia.org/wiki/File:Garelli_Cross_1968_10.jpg"],
  ["Albero motore Motoforce Minarelli AM", "A7N8X", "CC BY-SA 4.0", "https://commons.wikimedia.org/wiki/File:Albero_motore_Motoforce_Minarelli_AM.jpg"],
  ["Albero motore originale Minarelli AM", "A7N8X", "CC BY-SA 4.0", "https://commons.wikimedia.org/wiki/File:Albero_motore_originale_Minarelli_AM.jpg"],
  ["Piston rings 3", "Honda CB77 Restoration", "CC BY 2.0", "https://commons.wikimedia.org/wiki/File:Piston_rings_3.jpg"],
  ["Motorcycle Engine Block", "Paul The Writer", "CC0", "https://commons.wikimedia.org/wiki/File:Motorcycle_Engine_Block.jpg"],
  ["Scott No90, pic9", "Alf van Beem", "CC0", "https://commons.wikimedia.org/wiki/File:Scott_No90,_pic9.JPG"],
  ["MX Olimunllum Chain Wheel", "SICD Ltd", "CC0", "https://commons.wikimedia.org/wiki/File:MX_Olimunllum_Chain_Wheel.JPG"],
  ["Motorcycle chain", "sutulo", "CC0", "https://commons.wikimedia.org/wiki/File:Motorcycle_chain.jpg"],
  ["Motor oil refill with funnel", "Dvortygirl", "CC BY-SA 3.0", "https://commons.wikimedia.org/wiki/File:Motor_oil_refill_with_funnel.JPG"],
  ["Bougie3", "The Wong Family Pictures", "CC BY 2.0", "https://commons.wikimedia.org/wiki/File:Bougie3.jpg"],
  ["Elettrodi candele", "A7N8X", "CC BY-SA 4.0", "https://commons.wikimedia.org/wiki/File:Elettrodi_candele.jpg"],
  ["Worker holds a wrench while inspecting machinery in a workshop", "Shixart1985", "CC BY 2.0", "https://commons.wikimedia.org/wiki/File:Worker_holds_a_wrench_while_inspecting_machinery_in_a_workshop.jpg"],
  ["Car workshop tools", "ProjectManhattan", "CC BY-SA 3.0", "https://commons.wikimedia.org/wiki/File:Car_workshop_tools.jpg"],
  ["44 Gabelschluessel", "Pinguinsen", "CC BY-SA 4.0", "https://commons.wikimedia.org/wiki/File:44_Gabelschluessel.jpg"],
  ["Bruderwald Bamberg-20200106-RM-095212", "Ermell", "CC BY-SA 4.0", "https://commons.wikimedia.org/wiki/File:Bruderwald_Bamberg-20200106-RM-095212.jpg"],
  ["07 LSG 7338 010 Heidewald Weg durch den Wald mit alten Robinien", "ASteinMaxdorf", "CC BY-SA 4.0", "https://commons.wikimedia.org/wiki/File:07_LSG_7338_010_Heidewald_Weg_durch_den_Wald_mit_alten_Robinien.jpg"],
  ["2015 Droga leśna na Wapniarkę", "Jacek Halicki", "CC BY-SA 4.0", "https://commons.wikimedia.org/wiki/File:2015_Droga_le%C5%9Bna_na_Wapniark%C4%99.jpg"],
  ["Stickers on a notebook (Unsplash)", "Ian Schneider goian", "CC0", "https://commons.wikimedia.org/wiki/File:Stickers_on_a_notebook_(Unsplash).jpg"],
  ["Baron Fig 2017-01-12 (Unsplash)", "Baron Fig baronfig", "CC0", "https://commons.wikimedia.org/wiki/File:Baron_Fig_2017-01-12_(Unsplash).jpg"],
  ["Gotland Grand National October 2023 12", "Arild Vågen", "CC BY-SA 4.0", "https://commons.wikimedia.org/wiki/File:Gotland_Grand_National_October_2023_12.jpg"],
  ["Giacomo Amerio - FIM Hard Enduro Wolrd Championship - Abestone 2026 - 26", "Sandra Canet", "CC0", "https://commons.wikimedia.org/wiki/File:Giacomo_Amerio_-_FIM_Hard_Enduro_Wolrd_Championship_-_Abestone_2026_-_26.jpg"],
  ["Motocross in Yyteri 2010 - 1", "kallerna", "CC BY-SA 3.0", "https://commons.wikimedia.org/wiki/File:Motocross_in_Yyteri_2010_-_1.jpg"],
  ["Campeonato de España de Enduro 2021", "Aleix Vidal", "CC BY-SA 4.0", "https://commons.wikimedia.org/wiki/File:Campeonato_de_Espa%C3%B1a_de_Enduro_2021.jpg"],
  ["Giacomo Amerio - FIM Hard Enduro Wolrd Championship - Abestone 2026 - 4", "Sandra Canet", "CC0", "https://commons.wikimedia.org/wiki/File:Giacomo_Amerio_-_FIM_Hard_Enduro_Wolrd_Championship_-_Abestone_2026_-_4.jpg"],
  ["Motocross jump 2008", "Dagur Brynjólfsson", "CC BY-SA 2.0", "https://commons.wikimedia.org/wiki/File:Motocross_jump_2008.jpg"],
  ["Giacomo Amerio - FIM Hard Enduro Wolrd Championship - Abestone 2026 - 27", "Sandra Canet", "CC0", "https://commons.wikimedia.org/wiki/File:Giacomo_Amerio_-_FIM_Hard_Enduro_Wolrd_Championship_-_Abestone_2026_-_27.jpg"],
  ["Володимир Корся. Ендуро", "Володимир Корся", "CC BY-SA 4.0", "https://commons.wikimedia.org/wiki/File:%D0%92%D0%BE%D0%BB%D0%BE%D0%B4%D0%B8%D0%BC%D0%B8%D1%80_%D0%9A%D0%BE%D1%80%D1%81%D1%8F._%D0%95%D0%BD%D0%B4%D1%83%D1%80%D0%BE.jpg"],
  ["Motocross-Corseul-15-08-2007-Teddy-Divet", "Roar Pettersen", "domena publiczna", "https://commons.wikimedia.org/wiki/File:Motocross-Corseul-15-08-2007-Teddy-Divet.jpg"],
  ["Giacomo Amerio - FIM Hard Enduro Wolrd Championship - Abestone 2026 - 25", "Sandra Canet", "CC0", "https://commons.wikimedia.org/wiki/File:Giacomo_Amerio_-_FIM_Hard_Enduro_Wolrd_Championship_-_Abestone_2026_-_25.jpg"],
  ["Campeonato del Mundo de Portugal", "Aleix Vidal", "CC BY-SA 4.0", "https://commons.wikimedia.org/wiki/File:Campeonato_del_Mundo_de_Portugal.jpg"],
  ["Giacomo Amerio Italiano Estremo 2026 Mumbel Extreme", "GiacomoAmerio", "CC0", "https://commons.wikimedia.org/wiki/File:Giacomo_Amerio_Italiano_Estremo_2026_Mumbel_Extreme.jpg"],
  ["Last Chance Stampede and Fair 2012 (7680651710)", "SheltieBoy from USA", "CC BY 2.0", "https://commons.wikimedia.org/wiki/File:Last_Chance_Stampede_and_Fair_2012_(7680651710).jpg"],
  ["Rudi Strydom 2014 (Unsplash)", "Rudi Strydom drpain", "CC0", "https://commons.wikimedia.org/wiki/File:Rudi_Strydom_2014_(Unsplash).jpg"],
  ["PerryPrichardMotocross24HrWorldRecordGravityParkUSA", "Royalbroil", "CC BY-SA 3.0", "https://commons.wikimedia.org/wiki/File:PerryPrichardMotocross24HrWorldRecordGravityParkUSA.jpg"],
  ["USMC-07792", "U.S. Marine Corps", "domena publiczna", "https://commons.wikimedia.org/wiki/File:USMC-07792.jpg"],
  ["USMC-07853", "U.S. Marine Corps", "domena publiczna", "https://commons.wikimedia.org/wiki/File:USMC-07853.jpg"]
];
