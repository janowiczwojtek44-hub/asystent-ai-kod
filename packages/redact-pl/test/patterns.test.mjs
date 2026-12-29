import test from "node:test";
import assert from "node:assert/strict";
import { redactParts, redactPersonalData, replaceTokens, restorePersonalData } from "../index.mjs";

/** ‹…› zaznacza dane, które mają zniknąć w całości. Reszta zdania zostaje bez zmian. */
const HIDDEN = `
konto ‹61-1090-1014-0000-0712-1981-2874›
konto ‹61\u00a01090\u00a01014\u00a00000\u00a00712\u00a01981\u00a02874›
‹pl61 1090 1014 0000 0712 1981 2874›
karta ‹4111-1111-1111-1111›
Amex ‹3782 822463 10005›
pesel: ‹900101 12345›
seria ‹ABC nr 123456›
paszport ‹ab 1234567›
‹601.234.567›
‹601\u00a0234\u00a0567›
‹(+48) 601 234 567›
‹601 23 45 67›
‹+380 67 123 45 67›
‹+1 (202) 555-0123›
nip ‹525 100 12 34›
firma ‹525-10-01-234›, faktura mailem
‹ul.Długa 5›
‹ul Długa 5›
‹ul. długa 5›
przy ‹ulicy długiej 5/3›
‹ul. 3 Maja 12›
‹ul. św. Anny 3›
‹ul. gen. Andersa 5›
‹Aleje Jerozolimskie 100›
mieszkam w ‹Lubikowie 12›
‹66-340› przytoczna
Proszę oddzwonić ‹512-345-678› po 17
kontakt: ‹48 512 345 678›
dzwonić na ‹81 534 12 34›
biuro ‹81 5341234› czynne do 16
fax ‹(81)534-12-34›
mam ‹0-81 534 12 34› stacjonarny
adres dostawy: ‹Kwiatowa 5/12›, Lublin
mieszkam na ‹Kwiatowej 5› w Lublinie
proszę przyjechać na ‹Kwiatową 5/12› o 10:00
‹ul. Krakowskie Przedmieście 12 m. 4›, domofon 4
‹al.Racławickie 8›
‹ul. Armii Krajowej 5a/12›, klatka B
‹ul. 1 Maja 5›
‹ul. 1000-lecia Państwa Polskiego 4›
‹ul. XX-lecia 5›
‹ul. Ks. J. Popiełuszki 3›
‹ul. Marii Skłodowskiej-Curie 3›
‹ul. bł. Karoliny 3›
‹ul. o. Kolbego 3b›
Adres: ‹Wola Mała 45›, gm. Lubartów
‹Nowa Wieś 12›, ‹21-100› Lubartów
‹21-100› Lubartów, ‹ul. Lipowa 2›
‹21-100› ‹Lubartów, Lipowa 2›
dowód nr ‹CBX 123456›
mój dowód: ‹cbx123456›
Dane do faktury: NIP ‹7740001454›
konto: ‹12 3456 7890 1234 5678 9012 3456›
przelew na ‹12345678901234567890123456›
mail ‹ania.k-92@wp.pl› lub ‹ANIA@WP.PL›
moja karta ‹4111111111111111› 12/27
moja karta ‹4111 1111 1111 1111› 12/27
PESEL dziecka: ‹15251012345›
whatsapp ‹+44 7911 123456›
‹0048512345678›
‹512345678› lub ‹698765432›
‹512345678›/‹698765432›
tel.: ‹512 345 678›.
tel.: ‹512.345.678›.
tel: ‹512 34 56 78›
tel ‹51 23 45 678›
tel ‹601 234 567› dzień dobry, mam pytanie
tel ‹601 234 567› os. do kontaktu mama
‹601 234 567› 15 maja pasuje
tel. ‹601 234 567›,15:30 pasuje
ul Długa czy ‹ul Krótka 7›?
na ‹osiedlu Słonecznym 3/14›
Odbiór: ‹Zielona 8›, brama po lewej
‹UL. DŁUGA 5 M. 3›
numer konta ‹PL 61 1090 1014 0000 0712 1981 2874›
Pozdrawiam, ‹+48 601-222-333›, ‹ul. Wiejska 4c/7›, ‹00-480› Warszawa
Wysyłka: ‹Os. Kolorowe 12/44›, ‹31-938› Kraków, tel ‹600700800›
Proszę o przelew na konto ‹PL27 1140 2004 0000 3002 0135 5387› (mBank)
nr konta to ‹27114020040000300201355387›
biuro tel. ‹81/534-12-34›
‹al. Jana Pawła II 5A/3›
‹ulica Stefana Batorego 14 lok 3›
mieszkam w bloku na ‹Lipowej 3/5›
dojazd: ‹Kolonia Zawadówka 15›
Dojazd do miejscowości ‹Stara Wieś 7›
kod pocztowy: ‹05-092›
‹05-092› Łomianki
paszport nr ‹EA1234567›
legitymuję się dowodem ‹DDA 123456›
pisać na ‹biuro.nowak (at) firma.com.pl›
‹ul. Wspólna 3/5/7›
‹ul. Długa nr 5 m 3›
‹ul. Długa 5, m. 3›
‹ul. Długa 5 mieszkanie 3›
‹pl. Konstytucji 3 Maja 5›
‹ul. 29 Listopada 130›
‹ul. 27 Wołyńskiej Dywizji Piechoty 3›
‹ul. Zielona-Boczna 5›
‹Aleja Wojska Polskiego 12/3›
adres: ‹Rynek 5›, Kazimierz Dolny
Mieszkamy przy ‹ul. Polnej 8›, trzeci dom
‹ul. Długa 5› Lublin 12.05 o 15:00
moja komórka ‹693.112.905›
telefon do żony ‹693112905›, do mnie ‹601112905›
Można dzwonić: ‹(0-22) 620 11 22›
‹+48 (81) 534 12 34›
IBAN ‹DE89 3704 0044 0532 0130 00›
zapłacę kartą ‹5425 2334 3010 9903› ważna 04/28
PESEL-e dzieci: ‹15251012345› i ‹17260112345›`.trim().split("\n");

/** Ceny, wymiary, daty i ilości podobne do numerów. AI ma je zobaczyć w całości, bo inaczej źle odpowie. */
const PLAIN = `
mam budżet 80-120 zł
od 50-150 PLN
potrzebuję 50-100 kubków
Budżet: 80-120
między 10:00 a 12:00, 25.12.2026
Nocleg w Kazimierzu Dolnym na 2 noce
Proszę o wycenę łazienki 2,5 x 3 m, płytki 60x60, budżet 15 000-20 000 zł
Termin 12-14.06.2027, 2 osoby dorosłe i 3 dzieci (4, 7, 10 lat)
Interesuje mnie pokój nr 12 na 3 doby od 5.07 do 8.07
Auto: Skoda Octavia 2.0 TDI 2015, przebieg 180 000 km
Czy można przyjść o 10.30 albo 11.15 w sobotę 14 marca?
Tort na 25-30 osób, waga 3-4 kg, cena do 350 zł
dywan 160-230 cm ile kosztuje pranie?
Potrzebne 120 m2 paneli, listwy 45 mb
Zamówienie nr 4821/2026 z 3.12.2026
Faktura FV 12/2026 jest już opłacona
W godzinach 8-16, od poniedziałku do piątku
Rezerwacja dla 4 os. Termin 12.05 pasuje
Rezerwacja dla 4 os. Termin 12-14.05 pasuje
Ulica jest zamknięta do 15 maja, jak dojechać?
os. dorosłe 2, dzieci 1
Plac zabaw 5 minut od domku?
Rynek 12 czerwca będzie zamknięty
Kod rabatowy 20-100 działa?
Cena 1 234 567 zł za działkę 12 345 m2
pieczenie 20-220 stopni
rozmiar 36-42, kolor czarny
rozmiar 98-104 dla chłopca
wzrost 98-104, macie takie bluzy?
Nr zamówienia 123456
seria ABC, model 1234
Nr rejestracyjny LU 1234A
25.12.2026-27.12.2026 dla 2 osób
od 2026-12-27 do 2026-12-30
Godziny 09:00-17:00, przerwa 13:00-13:30
panele 1380x193x8 mm
blaty 100 200 300 cm
opakowania po 100 250 500 ml
mieszkam w Krakowie 5 lat
Przyjedziemy do Krakowa 5 maja
przyjedziemy do Lublina 12.05 rano
Dojazd do Zakopanego 3 godziny?
ulica ma 5 m szerokości
serwer 192.168.100.200 nie działa
wersja 10.15.7 systemu
sala na 80-120 osób
ok. 80-120 krzeseł
Golf 7, Kraków, silnik 1.4
Domek 3 jest wolny?
adres mailowy podam później
adres podam 12 maja
12 500 zł brutto, 10 162,60 zł netto
VIN WVWZZZ1KZ6W000001
Poproszę 2 pokoje 2-osobowe, 24-26 stycznia
płatność 50/50 możliwa?
Passat B8 2.0 190 KM, klucz nr 3
mam 160 cm wzrostu i 55 kg
od poniedziałku 4.01 do piątku 8.01
300-400 zł za sztukę
okna 120x140, 5 sztuk
proszę na 17:30, ewentualnie 18.15
Ile kosztuje przegląd przy 120 000 km?
Strona www.firma.pl. Termin 12.05?
sezon 2026/27
wymiary pokoju 4,5 na 3,2
Dom z 1985 roku, 140 m2
LEGO 42115 na zamówienie
podłoga 10-120 mm grubości
NIP prześlę jutro
Proszę o 3 próbki: RAL 7016, RAL 9005
termin: 2027-01-15 godz. 12:30
kwota 1234,56 zł
kupon ABC123
nr seryjny SN12345678
telewizor TV55NU7172
przedział wiekowy 5-10 lat
8-12 osób + 2 psy
1 Maja o 12 pasuje
Osiedle jest głośne 24 godziny na dobę
Aleja gwiazd w 2026
Ulica Sezamkowa to teatrzyk, ile kosztuje bilet dla 20 dzieci?
Dostawa do Lublina 3 dni robocze?
dostawa we wtorek 5 stycznia
wysyłka w 24 h, koszt 15-20 zł
Pokoje 101, 102 i 103 wolne?
14 dni na zwrot, paragon 0045/12/2026
Opony 205/55 R16, 4 sztuki
Rozstaw śrub 5x112, felga 16-calowa
Wesele 26.06.2027, 80-120 gości, budżet do 40 000 zł
Od 20-150 ludzi, zależy od pogody
Chcę kupić 100-150 cegieł i 25-100 worków cementu`.trim().split("\n");

const mask = (text, options) => redactPersonalData(text, options).text, type = text => /\[([A-Z]+)_1\]/.exec(mask(text))?.[1];

test("numery, dokumenty, kontakty i adresy znikają w każdym zwykłym zapisie", () => {
  const wrong = HIDDEN.filter(line => mask(line.replace(/[‹›]/g, "")).replace(/\[[A-Z]+_\d+\]/g, "¤") !== line.replace(/‹[^›]+›/g, "¤")).map(line => `${line}\n   → ${mask(line.replace(/[‹›]/g, ""))}`);
  assert.deepEqual(wrong, []);
});

test("ceny, wymiary, daty i ilości zostają", () => {
  const wrong = PLAIN.filter(line => mask(line) !== line).map(line => `${line}\n   → ${mask(line)}`);
  assert.deepEqual(wrong, []);
});

test("znacznik mówi AI, co ukryto", () => {
  const cases = { EMAIL: "jan@example.pl", IBAN: "PL61 1090 1014 0000 0712 1981 2874", KONTO: "61109010140000071219812874", KARTA: "4111 1111 1111 1111", PESEL: "90010112345", NIP: "7740001454", DOWOD: "CBX 123456", PASZPORT: "EA1234567", TELEFON: "601 234 567", ADRES: "ul. Długa 5/3", KOD: "66-340 Przytoczna" };
  assert.deepEqual(Object.fromEntries(Object.entries(cases).map(([name, text]) => [name, type(text)])), Object.fromEntries(Object.keys(cases).map(name => [name, name])));
  assert.equal(type("48601234567"), "TELEFON", "kierunkowy bez plusa"); assert.equal(type("48121254321"), "TELEFON", "zła cyfra kontrolna, więc to nie PESEL"); assert.equal(type("48121254320"), "PESEL", "osoba z 1948 roku");
  assert.equal(type("4111111111111112"), undefined, "numer zamówienia, bo nie zgadza się cyfra kontrolna karty");
  assert.equal(replaceTokens(mask("NIP 7740001454, tel. 601 234 567, ul. Długa 5")), "NIP NIP, tel. numer telefonu, adres");
});

test("telefon i adres samej firmy zostają widoczne, a klienta nie", () => {
  const keep = ['{"address":"ul. Kwiatowa 5, 20-001 Lublin","phone":"+48 511 000 111","email":"Salon@Example.pl"}'];
  for (const text of ["Czy to ul. Kwiatowa 5?", "jak dojechać na ulicę Kwiatową 5", "dzwonić na 511-000-111?", "pisać na salon@example.pl?", "20-001 Lublin"]) assert.equal(mask(text, { keep }), text);
  assert.equal(mask("Mieszkam na ul. Kwiatowej 7, tel. 511 000 112, 20-002 Lublin", { keep }), "Mieszkam na [ADRES_1], tel. [TELEFON_1], [KOD_1] Lublin");
});

test("przywracanie: każdy tekst wraca bez zmian, także z ręcznie wpisanym znacznikiem", () => {
  for (const line of [...HIDDEN, ...PLAIN]) { const text = line.replace(/[‹›]/g, ""), { text: hidden, map } = redactPersonalData(text); assert.equal(restorePersonalData(hidden, map), text); }
  const { parts, restore } = redactParts(["Mój numer to [TELEFON_1]", "a nie 601 234 567"]);
  assert.deepEqual(parts, ["Mój numer to [TELEFON_1]", "a nie [TELEFON_2]"]); assert.equal(restore(parts.join(" ")), "Mój numer to [TELEFON_1] a nie 601 234 567");
});

test("długi, złośliwie zbudowany tekst nie zajmuje serwera", () => {
  for (const piece of ["ul. A ", "ul. aaaa bbbb cccc ", "ulica ", "Aaaa Bbbb Cccc ", "1 ", "1.", "0-", "(+48) ", "+1 ", "48 ", "seria abc nr ", "mieszkam w bloku na ", "adres : ", "ul. św. gen. ks. ", "ul. 3 Maja ", "ul. i i i ", "PL ", "AB12 ABCD ", "a.", "a (at) ", "12-345 ", "Ł", "123456789012 "]) {
    const text = piece.repeat(Math.ceil(60_000 / piece.length)), started = performance.now();
    redactPersonalData(text, { keep: [text.slice(0, 20_000)] });
    const took = performance.now() - started;
    assert.ok(took < 1500, `${piece}: ${Math.round(took)} ms`);
  }
  assert.equal(mask(`ul.${" ".repeat(60_000)}5`).length, 60_004);
});
