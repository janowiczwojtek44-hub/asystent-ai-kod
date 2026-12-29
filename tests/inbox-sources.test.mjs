import test from "node:test";
import assert from "node:assert/strict";
import { leaksNumbers, numberFacts, priceTexts, sourceNotes, sourcesOf, unknownAmounts } from "../src/lib/inbox/sources.mjs";

const company = { business_name: "Salon", communication_style: "Luźno", prices: "Koloryzacja od 1 200 zł, strzyżenie 60", opening_hours: { pon: "9-17" }, faqs: [], address: "  ", booking_info: null };
const calendar = { kind: "visits", services: ["Strzyżenie: 30 min, 60 zł"], asked: { day: "poniedziałek, 28 grudnia", freeTimes: ["10:00", "12:30"] }, nearestFree: [], deposit: null };
const entry = (title, content) => `Fakt: ${title}\nZakres: general\nKiedy stosować: gdy klient pyta o szczegóły\nWażne do: bez terminu\nTreść: ${content}`;

test("numer dostaje tylko to, co firma naprawdę wypełniła, a treść faktów się nie zmienia", () => {
  const { facts, numbers, knowledge } = numberFacts({ company, calendar, knowledge: [entry("Parking", "Parking jest za budynkiem."), "bez nagłówka"] });
  assert.deepEqual(numbers, { "company.prices": 1, "company.opening_hours": 2, "calendar.services": 3, "calendar.asked": 4 });
  assert.deepEqual(facts.map(fact => fact.label), ["ceny z profilu firmy", "godziny z profilu firmy", "usługi i ceny z kalendarza", "wolne terminy z kalendarza", "„Parking” z bazy wiedzy", "„wpis” z bazy wiedzy"]);
  assert.equal(knowledge[0], entry("Parking", "Parking jest za budynkiem.").replace("Fakt:", "Fakt 5:"));
  assert.deepEqual(numberFacts({}), { facts: [], numbers: {}, knowledge: [] });
  assert.ok(numberFacts({ knowledge: [entry("x".repeat(200), "a")] }).facts[0].label.length < 85);
});

test("zostają tylko źródła, które istnieją i pasują do odpowiedzi", () => {
  const { facts } = numberFacts({ company, calendar, knowledge: [entry("Parking", "Parking jest za budynkiem.")] });
  assert.deepEqual(sourcesOf([4, 4, 0, -1, 77, 1.5, "2", null], facts, "W poniedziałek wolne jest o 12:30."), ["wolne terminy z kalendarza"]);
  assert.deepEqual(sourcesOf([5], facts, "Tak, mamy miejsca parkingowe."), ["„Parking” z bazy wiedzy"], "odmiana słowa nie przeszkadza");
  assert.deepEqual(sourcesOf([5], facts, "Dzień dobry, strzyżenie kosztuje 60 zł."), [], "wskazał fakt, z którego nie skorzystał");
  assert.deepEqual(sourcesOf([2], facts, "Pracujemy od 9:00 do 17:00."), ["godziny z profilu firmy"]);
  assert.deepEqual(sourcesOf(undefined, facts, "60 zł"), []); assert.deepEqual(sourcesOf([5], facts, "Szczegóły podam później, gdy pani zapyta."), [], "opis pól wpisu to nie jego treść");
});

test("kwota spoza danych firmy jest podejrzana, niezależnie od zapisu", () => {
  const known = priceTexts({ company, calendar });
  assert.deepEqual(unknownAmounts("Koloryzacja od 1200 zł, 1.200 zł albo 1 200,00 zł, strzyżenie 60,00 zł lub PLN 60.", known), []);
  assert.deepEqual(unknownAmounts("To będzie 80 zł, razem 99,50 PLN lub 20 €. Jeszcze raz: 80 zł, 70zl, EUR 15.", known), ["80 zł", "99,50 PLN", "20 €", "70zl", "EUR 15"]);
  assert.deepEqual(unknownAmounts("Wizyta trwa 45 minut, nr 512.", known), []); assert.deepEqual(unknownAmounts("", []), []);
  assert.deepEqual(unknownAmounts("Dojazd 0 zł.", known), ["0 zł"], "darmowe jest tylko to, co firma tak nazwała");
  assert.deepEqual(unknownAmounts("Dojazd 0 zł.", [...known, "Dojazd do 10 km bezpłatny."]), []);
});

test("w zakresie liczy się każda kwota", () => {
  const known = ["Strzyżenie 60 zł, koloryzacja 80 zł"];
  for (const text of ["60-80 zł", "od 60 do 80 zł", "60 – 80 złotych", "60 zł - 80 zł", "60 lub 80 zł", "60/80 zł"]) assert.deepEqual(unknownAmounts(text, known), [], text);
  for (const [text, found] of [["40-80 zł", "40-80 zł"], ["od 40 do 80 zł", "40 do 80 zł"], ["40\u00a0–\u00a080 zł", "40 – 80 zł"], ["40 zł - 80 zł", "40 zł"], ["40 albo 80 zł", "40 albo 80 zł"], ["60-90 zł", "60-90 zł"], ["40, a potem 80 zł", null]]) assert.deepEqual(unknownAmounts(text, known), found ? [found] : [], text);
});

test("czas trwania, godziny i telefon z danych firmy nie potwierdzają ceny", () => {
  const known = priceTexts({ company: { ...company, phone: "+48 600 100 200", address: "Polna 25" }, calendar, knowledge: [entry("Pobyt", "Doba od 15:00, do 4 os., 35 m², zaliczka 20%, sezon od 10 maja 2027 roku. Śniadanie 45 zł.").replace("bez terminu", "2027-05-31")] });
  assert.deepEqual(unknownAmounts("Śniadanie 45 zł, strzyżenie 60 zł.", known), []);
  for (const amount of ["30 zł", "9 zł", "17 zł", "25 zł", "15 zł", "4 zł", "35 zł", "20 zł", "10 zł", "31 zł", "600 zł", "2027 zł"]) assert.deepEqual(unknownAmounts(amount, known), [amount], amount);
});

test("numery faktów nie trafiają do klienta", () => {
  for (const text of ["Zgodnie z faktem 3 mamy parking", "Tak [2].", "fakt nr 7", "used_facts: 1"]) assert.ok(leaksNumbers(text), text);
  for (const text of ["Faktura 12/2026 jest gotowa", "To fakt, mamy 3 fotele", "Zapraszamy [OSOBA_1]", "artefakt 5"]) assert.ok(!leaksNumbers(text), text);
});

test("zdania pod szkicem znikają, gdy nie są już potrzebne", () => {
  const stored = { used: ["ceny z profilu firmy", "„Parking” z bazy wiedzy"], unsure: ["80 zł"], asked: ["80 zł"] };
  assert.deepEqual(sourceNotes(stored, "Koszt to 80\u00a0zł."), { known: "Skąd asystent to wie: ceny z profilu firmy, „Parking” z bazy wiedzy.", check: "Sprawdź kwotę 80 zł. Nie ma jej w danych Twojej firmy.", asked: "" });
  assert.match(sourceNotes(stored, "Tak, zapraszamy.").asked, /^Klient podał kwotę 80 zł\. Nie ma jej .* asystent nie odpisze sam\./, "klient zaproponował cenę, a w szkicu jej nie widać");
  assert.equal(sourceNotes(stored, "Koszt to 60 zł.").check, ""); assert.match(sourceNotes({ unsure: ["80 zł", "90 zł"] }, "80 zł i 90 zł").check, /^Sprawdź kwoty 80 zł, 90 zł\. Nie ma ich/);
  for (const broken of [null, undefined, "tekst", { used: "x", unsure: [5] }]) assert.deepEqual(sourceNotes(broken, "80 zł"), { known: "", check: "", asked: "" });
});
