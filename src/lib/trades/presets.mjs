// Branże: z jednego miejsca bierzemy usługi z czasem trwania, pola klienta i słownictwo.
// Cen nie podpowiadamy — tych nie znamy. Pola klienta nigdy nie pytają o zdrowie.
import { plain } from "../booking/slug.mjs";

const words = (nom, gen, acc, loc, few, many, fresh, booked, next, yours) => ({ nom, gen, acc, loc, few, many, fresh, booked, next, yours });
const WIZYTA = words("wizyta", "wizyty", "wizytę", "wizycie", "wizyty", "wizyt", "Nowa wizyta", "umówiona", "kolejną wizytę", "Twoja wizyta");
const TERMIN = words("termin", "terminu", "termin", "terminie", "terminy", "terminów", "Nowy termin", "umówiony", "kolejny termin", "Twój termin");
const LEKCJA = words("lekcja", "lekcji", "lekcję", "lekcji", "lekcje", "lekcji", "Nowa lekcja", "umówiona", "kolejną lekcję", "Twoja lekcja");
const TRENING = words("trening", "treningu", "trening", "treningu", "treningi", "treningów", "Nowy trening", "umówiony", "kolejny trening", "Twój trening");
const REZERWACJA = words("rezerwacja", "rezerwacji", "rezerwację", "rezerwacji", "rezerwacje", "rezerwacji", "Nowa rezerwacja", "przyjęta", "kolejną rezerwację", "Twoja rezerwacja");
const POBYT = words("pobyt", "pobytu", "pobyt", "pobycie", "pobyty", "pobytów", "Nowy pobyt", "zarezerwowany", "kolejny pobyt", "Twój pobyt");
const SPOTKANIE = words("spotkanie", "spotkania", "spotkanie", "spotkaniu", "spotkania", "spotkań", "Nowe spotkanie", "umówione", "kolejne spotkanie", "Twoje spotkanie");
const SESJA = words("sesja", "sesji", "sesję", "sesji", "sesje", "sesji", "Nowa sesja", "umówiona", "kolejną sesję", "Twoja sesja");

/** Usługa: nazwa, czas w minutach i dodatki (przypomnienie o powrocie, miejsce, liczba miejsc, przygotowanie). */
const s = (name, duration_min, extra = {}) => ({ name, duration_min, ...extra });
const field = (key, label, placeholder = "", ask_online = false) => ({ key, label, placeholder, ask_online });
const PEOPLE = { kind: "person", one: "Osoba", acc: "osobę", many: "Osoby", hint: "Kto przyjmuje klientów? Pracujesz solo? Zostaw puste.", example: "np. Ania" };
const CREWS = { kind: "person", one: "Ekipa", acc: "ekipę", many: "Ekipy", hint: "Masz więcej niż jedną ekipę? Dodaj je, a terminy nie będą się blokować.", example: "np. Ekipa 1" };
const stations = (one, many, hint, example) => ({ kind: "station", one, acc: one.toLowerCase(), many, hint, example });

/** Jak daleko w przód przyjmujemy zapisy na start. Ślub, tort i nocleg zamawia się z dużym wyprzedzeniem. */
const FAR = new Set(["noclegi", "fotograf", "catering", "gastronomia"]);
export const horizonFor = trade => FAR.has(trade.key) ? 365 : 60;

export const TRADES = [
  { key: "fryzjer", name: "Fryzjer", at: "salonie fryzjerskim", match: ["fryzjer", "wlos", "hair", "koloryzac"], mode: "visits", step: 30, buffer: 0, lead: 120, words: WIZYTA, staff: PEOPLE,
    services: [s("Strzyżenie damskie", 60, { recall_days: 56 }), s("Strzyżenie męskie", 30, { recall_days: 35 }), s("Strzyżenie dziecka", 30), s("Koloryzacja", 150, { recall_days: 56, prep_note: "Nie myj włosów w dniu koloryzacji." }), s("Odrosty", 120, { recall_days: 42 }), s("Modelowanie", 45), s("Upięcie okolicznościowe", 75, { prep_note: "Umyj włosy dzień wcześniej, bez odżywki." })],
    fields: [field("kolor", "Kolor i proporcje", "np. 7.1 + 8.0, 6%"), field("dlugosc", "Długość włosów", "krótkie, średnie, długie", true)] },
  { key: "barber", name: "Barber", at: "barbershopie", match: ["barber", "broda", "golibrod"], mode: "visits", step: 15, buffer: 0, lead: 60, words: WIZYTA, staff: { ...PEOPLE, example: "np. Kuba" },
    services: [s("Strzyżenie", 45, { recall_days: 28 }), s("Strzyżenie i broda", 75, { recall_days: 28 }), s("Trymowanie brody", 30, { recall_days: 21 }), s("Strzyżenie maszynką", 30, { recall_days: 28 }), s("Strzyżenie juniora", 30)],
    fields: [field("fason", "Ulubiony fason", "np. mid fade, broda na 6 mm")] },
  { key: "kosmetyka", name: "Kosmetyka i paznokcie", at: "salonie kosmetycznym", match: ["kosmety", "paznok", "manicure", "beauty", "rzes", "brwi", "makijaz", "depilac", "urod"], mode: "visits", step: 15, buffer: 10, lead: 180, words: WIZYTA, staff: { ...PEOPLE, example: "np. Ola" },
    services: [s("Manicure hybrydowy", 75, { recall_days: 21 }), s("Przedłużanie paznokci", 120, { recall_days: 28 }), s("Uzupełnienie paznokci", 90, { recall_days: 28 }), s("Pedicure", 75, { recall_days: 35 }), s("Henna i regulacja brwi", 30, { recall_days: 28 }), s("Laminacja rzęs", 60, { recall_days: 42, prep_note: "Przyjdź bez makijażu oczu." }), s("Oczyszczanie twarzy", 75, { recall_days: 35, prep_note: "Przyjdź bez makijażu." })],
    fields: [field("odcien", "Ulubione kolory", "np. nude, czerwień 204"), field("ksztalt", "Kształt paznokci", "np. migdał, krótkie")] },
  { key: "masaz", name: "Masaż i odnowa", at: "gabinecie masażu", match: ["masaz", "fizjo", "rehabilit", "spa", "odnow", "osteopat"], mode: "visits", step: 30, buffer: 15, lead: 180, words: WIZYTA, staff: { ...PEOPLE, example: "np. Marek" },
    services: [s("Masaż klasyczny", 60, { recall_days: 30 }), s("Masaż relaksacyjny", 60, { recall_days: 30 }), s("Masaż pleców", 30, { recall_days: 30 }), s("Masaż sportowy", 60, { recall_days: 21 }), s("Terapia manualna", 45), s("Pierwsza konsultacja", 60)],
    fields: [field("nacisk", "Preferowany nacisk", "lekki, średni, mocny")] },
  { key: "trener", name: "Trener i zajęcia", at: "studiu treningowym", match: ["trener", "fitness", "silown", "joga", "yoga", "pilates", "taniec", "tanec", "sport", "sztuki walki", "crossfit"], mode: "visits", step: 60, buffer: 0, lead: 180, words: TRENING, staff: { ...PEOPLE, one: "Trener", acc: "trenera", many: "Trenerzy", example: "np. Patryk" },
    services: [s("Trening personalny", 60, { recall_days: 14 }), s("Trening w parze", 60, { recall_days: 14 }), s("Zajęcia grupowe", 60, { capacity: 10 }), s("Konsultacja i plan", 45), s("Trening online", 45, { place: "remote" })],
    fields: [field("cel", "Cel", "np. siła, bieg na 10 km", true), field("karnet", "Karnet", "np. 10 wejść, zostało 4")] },
  { key: "mechanik", name: "Warsztat samochodowy", at: "warsztacie", match: ["mechanik", "warsztat", "samochod", "motoryz", "auto serwis", "serwis aut", "blachar", "lakiernic"], mode: "visits", step: 30, buffer: 0, lead: 240, words: WIZYTA, staff: stations("Stanowisko", "Stanowiska", "Ile aut przyjmujesz naraz? Dodaj podnośniki lub stanowiska.", "np. Podnośnik 1"),
    services: [s("Wymiana oleju i filtrów", 45, { recall_days: 365 }), s("Diagnostyka komputerowa", 45), s("Klocki i tarcze", 120), s("Serwis klimatyzacji", 60, { recall_days: 365 }), s("Geometria kół", 60), s("Przegląd przed podróżą", 60), s("Wymiana opon", 45, { recall_days: 180 }), s("Większa naprawa (zostawiasz auto)", 480)],
    fields: [field("auto", "Marka i model", "np. Skoda Octavia 1.6 TDI", true), field("rejestracja", "Nr rejestracyjny", "np. LU 12345", true), field("rocznik", "Rocznik", "np. 2016"), field("przebieg", "Przebieg", "np. 182 000 km")] },
  { key: "detailing", name: "Detailing, myjnia i opony", at: "studiu detailingu", match: ["detailing", "myjni", "opon", "wulkaniz", "auto spa", "tapicer"], mode: "visits", step: 30, buffer: 15, lead: 240, words: WIZYTA, staff: stations("Stanowisko", "Stanowiska", "Ile aut mieści się naraz?", "np. Boks 1"),
    services: [s("Mycie ręczne", 60, { recall_days: 30 }), s("Sprzątanie wnętrza", 120, { recall_days: 90, prep_note: "Zabierz z auta rzeczy osobiste." }), s("Pranie tapicerki", 240, { recall_days: 180, prep_note: "Zabierz z auta rzeczy osobiste." }), s("Polerowanie lakieru", 480), s("Powłoka ochronna", 720), s("Wymiana opon", 45, { recall_days: 180 })],
    fields: [field("auto", "Marka i model", "np. Mazda CX-5", true), field("rejestracja", "Nr rejestracyjny", "np. LU 12345")] },
  { key: "remonty", name: "Remonty i wykończenia", at: "firmie remontowej", match: ["remont", "zlota raczka", "budow", "wykonczen", "glazur", "malarz", "malow", "stolar", "meble", "elewac", "dachy", "dekarz", "podlog", "okna"], mode: "visits", step: 60, buffer: 30, lead: 720, words: TERMIN, staff: CREWS,
    services: [s("Oględziny i wycena", 60, { place: "client", prep_note: "Przygotuj wymiary lub rzut mieszkania, jeśli je masz." }), s("Pomiar", 45, { place: "client" }), s("Dzień prac", 480, { place: "client" }), s("Pół dnia prac", 240, { place: "client" }), s("Odbiór prac", 60, { place: "client" }), s("Poprawki", 120, { place: "client" })],
    fields: [field("zakres", "Rodzaj prac", "np. łazienka, malowanie", true), field("metraz", "Metraż", "np. 48 m²", true), field("pietro", "Piętro i dojazd", "np. 3. piętro, bez windy")] },
  { key: "instalator", name: "Hydraulik i elektryk", at: "firmie instalacyjnej", match: ["hydraul", "elektry", "instala", "kotl", "piec", "gazow", "klimatyzac", "fotowolt", "pompy ciepla", "alarm", "slusar", "agd"], mode: "visits", step: 30, buffer: 30, lead: 120, words: WIZYTA, staff: { ...CREWS, one: "Fachowiec", acc: "fachowca", many: "Fachowcy", example: "np. Tomek" },
    services: [s("Awaria", 90, { place: "client", prep_note: "Do przyjazdu zakręć wodę lub wyłącz bezpiecznik." }), s("Diagnoza usterki", 60, { place: "client" }), s("Montaż lub podłączenie", 120, { place: "client" }), s("Wymiana (kran, gniazdko, lampa)", 60, { place: "client" }), s("Przegląd instalacji", 60, { place: "client", recall_days: 365 }), s("Oględziny i wycena", 45, { place: "client" })],
    fields: [field("usterka", "Co się dzieje", "np. cieknie pod zlewem", true), field("wejscie", "Piętro i wejście", "np. klatka B, 2. piętro")] },
  { key: "sprzatanie", name: "Sprzątanie", at: "firmie sprzątającej", match: ["sprzata", "czysto", "mycie okien", "pralni"], mode: "visits", step: 30, buffer: 30, lead: 720, words: TERMIN, staff: CREWS,
    services: [s("Sprzątanie mieszkania", 180, { place: "client", recall_days: 14 }), s("Sprzątanie domu", 240, { place: "client", recall_days: 14 }), s("Mycie okien", 120, { place: "client", recall_days: 90 }), s("Sprzątanie po remoncie", 360, { place: "client" }), s("Sprzątanie biura", 120, { place: "client", recall_days: 7 }), s("Pranie kanapy lub dywanu", 120, { place: "client", recall_days: 180 })],
    fields: [field("metraz", "Metraż", "np. 62 m²", true), field("zwierzeta", "Zwierzęta w domu", "np. kot"), field("wejscie", "Jak wejść", "np. klucz u sąsiadki")] },
  { key: "ogrody", name: "Ogrody i tereny zielone", at: "firmie ogrodniczej", match: ["ogrod", "trawnik", "zielen", "drzew", "nawadnia", "koszen"], mode: "visits", step: 60, buffer: 30, lead: 720, words: TERMIN, staff: CREWS,
    services: [s("Koszenie trawnika", 90, { place: "client", recall_days: 14 }), s("Przycinanie żywopłotu", 180, { place: "client", recall_days: 120 }), s("Oględziny i wycena", 60, { place: "client" }), s("Zakładanie trawnika", 480, { place: "client" }), s("Wertykulacja", 180, { place: "client", recall_days: 365 }), s("Porządki sezonowe", 240, { place: "client", recall_days: 180 })],
    fields: [field("powierzchnia", "Powierzchnia ogrodu", "np. 600 m²", true), field("wjazd", "Wjazd i prąd", "np. brama od ulicy, gniazdko na tarasie")] },
  { key: "fotograf", name: "Fotograf", at: "studiu fotografii", match: ["fotogra", "foto", "filmow", "wideo", "video"], mode: "visits", step: 30, buffer: 30, lead: 1440, words: SESJA, staff: PEOPLE,
    services: [s("Sesja rodzinna", 90, { recall_days: 365 }), s("Sesja biznesowa", 60), s("Sesja noworodkowa", 180), s("Sesja w plenerze", 120, { place: "client" }), s("Reportaż (ślub, chrzest)", 480, { place: "client" }), s("Zdjęcia do dokumentów", 15), s("Rozmowa przed ślubem", 45)],
    fields: [field("okazja", "Okazja", "np. roczek, ślub 12 czerwca", true), field("osoby", "Ile osób", "np. 4", true)] },
  { key: "groomer", name: "Groomer i zwierzęta", at: "salonie dla zwierząt", match: ["groomer", "psi fryzjer", "psow", "psa", "zwierz", "pies", "kot", "behawior"], mode: "visits", step: 30, buffer: 15, lead: 180, words: WIZYTA, staff: { ...PEOPLE, example: "np. Magda" },
    services: [s("Strzyżenie małego psa", 90, { recall_days: 56, prep_note: "Wyprowadź psa na spacer przed wizytą." }), s("Strzyżenie średniego psa", 120, { recall_days: 56, prep_note: "Wyprowadź psa na spacer przed wizytą." }), s("Strzyżenie dużego psa", 180, { recall_days: 70, prep_note: "Wyprowadź psa na spacer przed wizytą." }), s("Kąpiel i suszenie", 60, { recall_days: 42 }), s("Trymowanie", 120, { recall_days: 90 }), s("Obcinanie pazurów", 15, { recall_days: 42 })],
    fields: [field("imie_pupila", "Imię pupila", "np. Figa", true), field("rasa", "Rasa i waga", "np. maltańczyk, 4 kg", true), field("zachowanie", "Zachowanie", "np. boi się suszarki")] },
  { key: "korepetycje", name: "Korepetycje i kursy", at: "szkole", match: ["korepet", "jezyk", "nauka", "szkol", "kurs", "lekcj", "edukac", "muzy"], mode: "visits", step: 30, buffer: 0, lead: 180, words: LEKCJA, staff: { ...PEOPLE, one: "Prowadzący", acc: "prowadzącego", many: "Prowadzący", example: "np. pani Ewa" },
    services: [s("Lekcja indywidualna", 60, { recall_days: 14 }), s("Lekcja online", 60, { place: "remote", recall_days: 14 }), s("Przygotowanie do egzaminu", 90, { recall_days: 14 }), s("Zajęcia w grupie", 90, { capacity: 6 }), s("Lekcja próbna", 45)],
    fields: [field("poziom", "Klasa lub poziom", "np. 8 klasa, B1", true), field("temat", "Nad czym pracujemy", "np. ułamki, matura z angielskiego", true)] },
  { key: "nauka-jazdy", name: "Nauka jazdy", at: "ośrodku szkolenia kierowców", match: ["nauka jazdy", "prawo jazdy", "osk", "szkola jazdy", "kierowc"], mode: "visits", step: 60, buffer: 0, lead: 720, words: TERMIN, staff: { ...PEOPLE, one: "Instruktor", acc: "instruktora", many: "Instruktorzy", example: "np. pan Darek" },
    services: [s("Jazda (2 godziny)", 120), s("Jazda doszkalająca", 60), s("Egzamin wewnętrzny", 60), s("Jazda przed egzaminem", 120)],
    fields: [field("kategoria", "Kategoria", "np. B", true), field("godziny", "Wyjeżdżone godziny", "np. 12 z 30"), field("odbior", "Skąd odebrać", "np. spod szkoły")] },
  { key: "noclegi", name: "Noclegi i agroturystyka", at: "obiekcie", match: ["agrotur", "nocleg", "hotel", "pensjonat", "domki", "domek", "apartament", "pokoj", "kwater", "kemping", "camping"], mode: "stays", step: 60, buffer: 0, lead: 720, words: POBYT, staff: { kind: "room", one: "Pokój lub domek", acc: "pokój lub domek", many: "Pokoje i domki", hint: "Dodaj to, co wynajmujesz.", example: "np. Domek nad stawem" },
    services: [], rooms: [{ name: "Domek 1", capacity: 4 }, { name: "Domek 2", capacity: 6 }, { name: "Pokój dwuosobowy", capacity: 2 }],
    fields: [field("przyjazd", "Godzina przyjazdu", "np. około 17:00", true), field("zwierzeta", "Zwierzęta", "np. jeden pies", true), field("dzieci", "Dzieci", "np. dwoje, 3 i 6 lat", true)] },
  { key: "gastronomia", name: "Restauracja i kawiarnia", at: "restauracji", match: ["restaurac", "kawiarn", "gastronom", "bistro", "pizz", "bar ", "pub"], mode: "visits", step: 30, buffer: 0, lead: 60, words: REZERWACJA, staff: stations("Stolik", "Stoliki", "Dodaj stoliki i liczbę miejsc. Rezerwacja sama wybierze najmniejszy, który pasuje.", "np. Stolik przy oknie"),
    services: [s("Rezerwacja stolika", 120), s("Spotkanie rodzinne lub firmowe", 180), s("Degustacja", 90)],
    fields: [field("okazja", "Okazja", "np. urodziny", true), field("krzeselko", "Krzesełko dla dziecka", "np. jedno", true)] },
  { key: "catering", name: "Catering i cukiernia", at: "pracowni", match: ["cater", "cukier", "piekarn", "tort", "ciast"], mode: "visits", step: 15, buffer: 0, lead: 1440, words: TERMIN, staff: PEOPLE,
    services: [s("Odbiór zamówienia", 15), s("Rozmowa o torcie", 30), s("Degustacja", 45), s("Dostawa", 60, { place: "client" }), s("Obsługa przyjęcia", 300, { place: "client" })],
    fields: [field("okazja", "Okazja", "np. komunia, 18. urodziny", true), field("osoby", "Liczba osób", "np. 40", true), field("smak", "Smak i dekoracja", "np. malina, bez lukru", true)] },
  { key: "tatuaz", name: "Tatuaż i piercing", at: "studiu tatuażu", match: ["tatua", "tattoo", "piercing", "kolczyk"], mode: "visits", step: 30, buffer: 30, lead: 1440, words: SESJA, staff: { ...PEOPLE, one: "Artysta", acc: "artystę", many: "Artyści", example: "np. Igor" },
    services: [s("Konsultacja projektu", 30), s("Mały tatuaż", 120, { prep_note: "Zjedz posiłek i wyśpij się przed sesją." }), s("Sesja pół dnia", 240, { prep_note: "Zjedz posiłek i wyśpij się przed sesją." }), s("Sesja cały dzień", 420, { prep_note: "Zjedz posiłek i wyśpij się przed sesją." }), s("Poprawka", 60), s("Piercing", 30)],
    fields: [field("miejsce", "Miejsce i rozmiar", "np. przedramię, 12 cm", true), field("styl", "Styl", "np. fineline", true)] },
  { key: "biuro", name: "Biuro i doradztwo", at: "biurze", match: ["biuro", "kancelar", "doradz", "rachunk", "ksiegow", "prawn", "adwokat", "ubezpiecz", "nieruchom", "finans", "konsult", "oprogramow", "informat", "marketing", "it ", "projekt", "architekt", "psycholog", "coach"], mode: "visits", step: 30, buffer: 15, lead: 720, words: SPOTKANIE, staff: { ...PEOPLE, example: "np. mec. Nowak" },
    services: [s("Konsultacja", 60), s("Konsultacja online", 45, { place: "remote" }), s("Krótka rozmowa telefoniczna", 15, { place: "remote" }), s("Spotkanie u klienta", 90, { place: "client" }), s("Podpisanie dokumentów", 30, { prep_note: "Weź dowód osobisty." })],
    fields: [field("firma", "Firma", "np. Kowalski Sp. z o.o.", true), field("temat", "Temat", "np. rozliczenie roczne", true)] },
  { key: "inna", name: "Inna działalność", at: "firmie", match: [], mode: "visits", step: 30, buffer: 0, lead: 120, words: WIZYTA, staff: PEOPLE,
    services: [s("Wizyta", 60), s("Krótka wizyta", 30), s("Konsultacja", 45)],
    fields: [] },
];

const FALLBACK = TRADES[TRADES.length - 1];
const SPECIFIC_FIRST = ["barber", "groomer", "nauka-jazdy", "detailing", "instalator", "tatuaz", "catering"];

/** Kiedy zaprosić na kolejny raz: „po 8 tygodniach”, „po 3 miesiącach”, „po roku”. */
export function recallLabel(days) {
  if (days === 365) return "po roku";
  if (days === 180) return "po pół roku";
  for (const [size, one, many] of [[30, "miesiącu", "miesiącach"], [7, "tygodniu", "tygodniach"]]) if (days % size === 0) return days === size ? `po ${one}` : `po ${days / size} ${many}`;
  return `po ${days} dniach`;
}

/** „Zarezerwuj wizytę”, „Zarezerwuj pobyt”, a w restauracji „Zarezerwuj stolik”. */
export const bookCall = trade => `Zarezerwuj ${trade.key === "gastronomia" ? "stolik" : trade.words.acc}`;
export const tradeByKey = key => TRADES.find(trade => trade.key === key) || FALLBACK;
export const wordsFor = key => tradeByKey(key).words;

/** Branża wprost z nazwy firmy, np. „Salon fryzjerski Ania”. Wygrywa najdłuższe trafienie. To tylko podpowiedź, więc bez pewności: null. */
export function tradeForName(name) {
  const text = ` ${plain(name).replace(/[^a-z0-9]+/g, " ").trim()} `, words = text.trim().split(" ");
  const hit = word => word.includes(" ") ? text.includes(` ${word}`) : word.length <= 3 ? words.includes(word) : word.length >= 6 ? text.includes(word) : words.some(item => item.startsWith(word));
  let best = null, length = 0;
  for (const trade of TRADES) for (const raw of trade.match) {
    const word = raw.trim();
    if (word.length > length && hit(word)) { best = trade; length = word.length; }
  }
  return best;
}

/** Branża wpisana słowami w profilu firmy -> gotowy zestaw. Bez trafienia: „inna”. */
export function tradeForIndustry(industry) {
  const text = ` ${plain(industry).replace(/[^a-z0-9]+/g, " ")} `;
  if (!text.trim()) return FALLBACK;
  const ordered = [...TRADES].sort((left, right) => Number(SPECIFIC_FIRST.includes(right.key)) - Number(SPECIFIC_FIRST.includes(left.key)));
  return ordered.find(trade => trade.match.some(word => text.includes(` ${word}`) || (word.length > 5 && text.includes(word)))) || FALLBACK;
}
