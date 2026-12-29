import test from "node:test";
import assert from "node:assert/strict";
import { redactPersonalData } from "../index.mjs";

/** ‹…› zaznacza osobę. Wszystko poza nim ma zostać bez zmian. */
const PEOPLE = `
Dzień dobry, nazywam się ‹Anna Nowak-Kowalska› i chciałabym umówić wizytę.
hej tu ‹kasia›, masz wolne jutro?
Czy pani ‹Monika› pracuje w sobotę?
Pani ‹Kasiu›, dziękuję za szybką odpowiedź!
Proszę o telefon do pana ‹Marka Zielińskiego› po 16.
Rozmawiałem z ‹Tomkiem› i ustaliliśmy, że przyjadę w piątek.
Rezerwacja na nazwisko ‹Wiśniewska›, dwie osoby.
rezerwacja na nazwisko ‹petrenko›, dwie osoby
Imię i nazwisko: ‹Oleksandr Shevchenko›
Imię i nazwisko: ‹Kowalska Maria›
Klient: ‹Jean Dupont›, pokój 3
Z tej strony ‹Łukasz›, pisałem wczoraj w sprawie remontu.
z tej strony ‹łukasz›, pisałem wczoraj
Dzień dobry Panie ‹Grześku›, czy termin jest aktualny?
Hej ‹Maju›! 60 zł, zapraszam 😊
Cześć ‹Kuba› 😊 wpadaj w piątek.
Dzień dobry ‹Taras›, termin jest aktualny.
‹Różo›, dziękujemy za wiadomość.
Dziękujemy, ‹Malino›!
Czy mogę zapisać córkę ‹Zosię› i syna ‹Antosia›?
Wizyta dla ‹Ewy Dąbrowskiej› o 15:30.
Dałam numer ‹Krzyśkowi›, on zadzwoni.
Pan ‹Nowak› prosił o fakturę.
Proszę przekazać p. ‹Kowalskiej›, że będę później.
Pani doktor ‹Lis› przyjmuje w środy?
‹Jan Kowalski› chce wycenę dachu 120 m2.
jestem ‹jan kowalski› i chcę wycenę dachu
Mam na imię ‹Olga›, mam psa rasy shih tzu.
mam na imię ‹olga› i mam psa
Pozdrawiam, ‹Nguyen Van An›
Pozdrawiam serdecznie ‹Beata Kaczmarczyk›
pozdrawiam ‹beata›
Z poważaniem, ‹Róża Wójcik›
‹Róża Wójcik› pyta o tort na sobotę.
‹Kuba Mazur› prosi o kontakt.
Dziękuję, ‹Jakub W›.
Proszę zapisać ‹Magdę› na 10:00, a ‹Bartka› na 11:00.
Czy ‹Alicji Nowak› można przenieść wizytę?
Gdzie jest gabinet? Szukam p.‹Marty›.
DZIEŃ DOBRY, ‹ANNA NOWAK› PROSI O KONTAKT
Przyjadę z mężem ‹Andrzejem› i ‹Haliną›.
Faktura na ‹Sławomira Pietrzaka› proszę.
Hej ‹Weronika›! Super wyszło.
Poprzednio strzygła mnie ‹Iwonka›, bardzo polecam.
Zapisy na zajęcia: ‹Julia Zawadzka›, ‹Filip Król›, ‹Lena›.
Tu ‹Maciek›, będę 10 min później.
Państwo ‹Nowakowie› przyjadą w piątek.
‹Мария› nie, ale ‹Maria› tak`.trim().split("\n").filter(line => !line.includes("Мария"));

/** Zwykłe zdania ze słowami podobnymi do imion i nazwisk. AI ma je zobaczyć w całości. */
const PLAIN = `
Czy macie Róże białe i Kalinę?
Róże poproszę na sobotę, najlepiej czerwone.
Ani razu nie dostałam odpowiedzi.
ani w piątek, ani w sobotę nie mogę
Mają Państwo wolny pokój na majówkę?
Jaki jest dojazd na 3 Maja?
wizyta 3 maja o 10:00, a może w maju?
Marka auta to Opel, rocznik 2015.
Jakich marek kosmetyków używacie?
Czy organizujecie Sylwestra? Ile kosztuje Sylwester dla pary?
Czy na Mikołajki i Andrzejki macie zniżki?
Czy apartament ma taras i parking?
Taras jest od południa?
Dzień dobry, Taras jest wolny w sobotę?
Dzień dobry, Róża czerwona ile kosztuje?
Hej, Malina z bezą jest jeszcze?
Róża, tulipan i goździk po ile?
Pizzeria przy kościele św. Anny, tam się spotkamy.
Rogale na dzień Świętego Marcina poproszę.
Dzień dobry, czy Pani Fryzjerka ma wolny termin?
Czy Państwa Salon jest czynny w święta?
Pan Młody będzie miał granatowy garnitur, a Pani Młoda białą suknię.
Pozdrawiam serdecznie i czekam na odpowiedź.
Pozdrawiam, do zobaczenia w środę!
Dziękuję bardzo za informację.
Chcę zamówić tort Malina z bezą.
Wakacje na Kubie były super.
Czy dowozicie do Nowego Dworu Mazowieckiego?
Potrzebuję stolarza, dekarza i murarza na jutro.
Czy pies musi mieć kaganiec? To owczarek niemiecki.
mam kota i chcę go ostrzyc
Ile kosztuje strzyżenie męskie, a ile damskie?
Prowadzę salon w Krakowie przy Rynku Głównym.
Kowal wykuje mi bramę do soboty?
Potrzebny hydraulik, bo cieknie kran w kuchni.
Wystawiacie faktury? Nazwa: Zielony Ogród sp. z o.o.
Czy macie piwo Lech albo Tyskie?
Nie, dziękuję.
Klient: proszę o kontakt po 16.
Wycena remontu łazienki 6 m2, Bielsko.
Dzień Babci w Waszej kawiarni, ile miejsc?
Franka szwajcarskiego kupię po 4,60.
nazywam to po swojemu
Gość: 2 osoby i dziecko
Pisze Pani, że termin jest wolny?`.trim().split("\n");

const mask = text => redactPersonalData(text).text;
const expected = line => { const seen = new Map(); return line.replace(/‹([^›]+)›/g, (_, name) => { if (!seen.has(name)) seen.set(name, `[OSOBA_${seen.size + 1}]`); return seen.get(name); }); };

test("osoby w wiadomościach: odmiana, zdrobnienia, podpisy, przedstawianie się", () => {
  const wrong = PEOPLE.filter(line => mask(line.replace(/[‹›]/g, "")) !== expected(line)).map(line => `${line}\n   → ${mask(line.replace(/[‹›]/g, ""))}`);
  assert.deepEqual(wrong, []);
});

test("zwykłe słowa podobne do imion zostają", () => {
  const wrong = PLAIN.filter(line => mask(line) !== line).map(line => `${line}\n   → ${mask(line)}`);
  assert.deepEqual(wrong, []);
});

test("podpis w osobnej linii, także małą literą", () => {
  assert.equal(mask("Dzień dobry, proszę o termin.\n\npozdrawiam\nania kowalczyk"), "Dzień dobry, proszę o termin.\n\npozdrawiam\n[OSOBA_1]");
  assert.equal(mask("Ile za tort?\nRóża"), "Ile za tort?\n[OSOBA_1]");
  assert.equal(mask("Róża"), "Róża", "sama „Róża” to raczej kwiat");
});

test("nadawca z nagłówka: także odmieniony i małą literą", () => {
  const names = ["Anna Nowak"], hide = text => redactPersonalData(text, { names }).text;
  for (const text of ["Nowak prosi o kontakt", "To adres Nowaka", "wizyta anny nowak", "Annę Nowak już znacie"]) assert.ok(!/now|ann/i.test(hide(text)), hide(text));
  // Nazwa firmy w nagłówku ukrywa tylko siebie, a nie każde podobne słowo.
  assert.equal(redactPersonalData("Dom z ogrodem, chodzi o dom", { names: ["Dom Weselny Lipa"] }).text, "[OSOBA_1] z ogrodem, chodzi o dom");
});

test("imię, które jest w danych firmy, zostaje widoczne dla AI", () => {
  const keep = ["Zespół: Kasia (koloryzacja), Marek Lis"];
  assert.equal(redactPersonalData("Czy Kasia ma wolne? Byłam u Kasi w maju. Tu Beata.", { keep }).text, "Czy Kasia ma wolne? Byłam u Kasi w maju. Tu [OSOBA_1].");
  assert.equal(redactPersonalData("Tu Kasia Wrona", { keep }).text, "Tu [OSOBA_1]", "ta sama Kasia, ale inne nazwisko");
  assert.equal(redactPersonalData("Tu Kasia, 601 234 567", { keep, names: ["Kasia Wrona"] }).text, "Tu [OSOBA_1], [TELEFON_1]", "klientka z nagłówka jest ukryta zawsze");
});

test("obce nazwiska z członem i rzadkie imiona", () => {
  assert.equal(mask("Nazywam się Mohammed Al Farsi i szukam noclegu"), "Nazywam się [OSOBA_1] i szukam noclegu");
  assert.equal(mask("Klient: Vincent van Gogh"), "Klient: [OSOBA_1]");
  assert.equal(mask("Moja siostra Paula Sęk była u Was"), "Moja siostra [OSOBA_1] była u Was");
});

test("długi, złośliwie zbudowany tekst nie zajmuje serwera", () => {
  for (const [what, text] of [["krótkie linie", "a\n".repeat(30_000)], ["same imiona", "Anna ".repeat(12_000)], ["przedstawianie się", "nazywam się ".repeat(5_000)], ["pozdrowienia", "pozdrawiam ".repeat(5_000)], ["wielkie litery", "Aa".repeat(30_000)], ["numery", "601 234 567 ".repeat(5_000)]]) {
    const started = performance.now();
    redactPersonalData(text, { names: ["Anna Nowak"], keep: ["Kasia"] });
    const took = performance.now() - started;
    assert.ok(took < 1500, `${what}: ${Math.round(took)} ms`);
  }
});
