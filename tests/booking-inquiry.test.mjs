import assert from "node:assert/strict";
import test from "node:test";
import { asksAboutOffer, offerFacts, asksForPrice, asksForTime, factsText, readInquiry, readLateInquiry, senderContact, stayFacts, visitFacts } from "../src/lib/booking/inquiry.mjs";
import { spread } from "../src/lib/booking/share.mjs";

const today = "2026-12-22"; // wtorek
const services = [{ id: "s1", name: "Strzyżenie damskie" }, { id: "s2", name: "Koloryzacja" }];
const read = (text, extra = {}) => readInquiry(text, { today, services, ...extra });
const slots = (...labels) => labels.map(label => ({ label }));

test("pytanie o termin poznajemy po słowach, a zwykłe wiadomości zostawiamy w spokoju", () => {
  for (const text of ["Czy jest wolny termin w piątek?", "Chciałabym umówić się na koloryzację", "Kiedy mogę przyjść?", "Czy macie wolne pokoje w styczniu?", "Proszę o rezerwację"]) assert.equal(asksForTime(text), true, text);
  for (const text of ["Dziękuję, było super!", "Ile kosztuje koloryzacja?", "Przesyłam fakturę za grudzień"]) assert.equal(asksForTime(text), false, text);
});

test("dzień, godzina i usługa z dłuższej wiadomości", () => {
  const found = read("Dzień dobry,\nz tej strony Marta. Czy jest szansa na strzyżenie damskie w środę o 14:30? Mój numer to 600 100 200.\nPozdrawiam");
  assert.deepEqual([found.day, found.minutes, found.serviceId, found.phone], ["2026-12-23", 870, "s1", "+48600100200"]);
});

test("cytowana korespondencja nie podsuwa starego terminu", () => {
  const found = read("Poproszę o termin w styczniu.\n\nW dniu 12 grudnia 2026 Salon Ania <salon@example.com> napisał(a):\n> Zapraszamy 15 grudnia o 9:00");
  assert.deepEqual([found.day, found.minutes], [null, null]);
});

test("pora dnia zawęża propozycje, a gdy nic w niej nie ma, zostaje cały dzień", () => {
  const inquiry = read("Czy macie coś wolnego jutro po południu?");
  assert.deepEqual(inquiry.part, { from: 720, to: 1080 });
  const facts = visitFacts({ inquiry, days: [{ day: "2026-12-23", slots: slots("9:00", "10:00", "13:00", "15:30", "18:30") }] });
  assert.deepEqual(facts.asked.freeTimes, ["13:00", "15:30"]);
  assert.deepEqual(visitFacts({ inquiry, days: [{ day: "2026-12-23", slots: slots("9:00", "10:00") }] }).asked.freeTimes, ["9:00", "10:00"]);
});

test("wolna godzina, o którą pyta klient", () => {
  const facts = visitFacts({ inquiry: read("Czy jest wolne w środę o 14?"), days: [{ day: "2026-12-23", slots: slots("9:00", "13:30", "14:00") }], bookingUrl: "https://a.pl/r/salon" });
  assert.equal(facts.asked.timeIsFree, true);
  assert.equal(factsText(facts), "W środę, 23 grudnia o 14:00 jest wolne.\nTermin można zarezerwować od razu tutaj: https://a.pl/r/salon");
});

test("zajęta godzina: najbliższe wolne tego samego dnia", () => {
  const facts = visitFacts({ inquiry: read("Czy jest wolne w środę o 14?"), days: [{ day: "2026-12-23", slots: slots("9:00", "9:30", "10:00", "12:30", "15:00", "16:00") }] });
  assert.deepEqual(facts.asked.freeTimes, ["10:00", "12:30", "15:00", "16:00"]);
  assert.equal(factsText(facts), "W środę, 23 grudnia o 14:00 jest już zajęte. Tego dnia wolne jest o 10:00, 12:30, 15:00 lub 16:00.");
});

test("pełny dzień: podajemy dni najbliżej niego, po kolei", () => {
  const facts = visitFacts({ inquiry: read("Proszę o termin 30 grudnia"), days: [
    { day: "2026-12-23", slots: slots("9:00") }, { day: "2026-12-28", slots: slots("10:00") }, { day: "2026-12-29", slots: slots("11:00", "12:00") }, { day: "2026-12-30", slots: [] }, { day: "2026-12-31", slots: slots("9:30") },
  ] });
  assert.equal(facts.asked.freeTimes.length, 0);
  assert.deepEqual(facts.nearestFree.map(item => item.day), ["w poniedziałek, 28 grudnia", "we wtorek, 29 grudnia", "w czwartek, 31 grudnia"]);
  assert.match(factsText(facts), /^W środę, 30 grudnia nie mamy już wolnych godzin\.\nNajbliższe wolne terminy:\nw poniedziałek, 28 grudnia: 10:00\n/);
});

test("bez dnia: najbliższe terminy rozłożone po dniu, bez identyfikatorów i nazwisk", () => {
  const facts = visitFacts({ inquiry: read("Kiedy mogę przyjść?"), services: ["Koloryzacja: 150 min, od 320 zł"], days: [{ day: "2026-12-22", slots: [] }, { day: "2026-12-23", slots: slots("9:00", "9:30", "10:00", "11:00", "12:30", "14:00", "16:00") }] });
  assert.equal(facts.asked, null);
  assert.deepEqual(facts.nearestFree, [{ day: "w środę, 23 grudnia", times: ["9:00", "10:00", "12:30", "16:00"] }]);
  assert.deepEqual(Object.keys(facts).sort(), ["asked", "askedService", "bookingLink", "deposit", "kind", "nearestFree", "services"]);
  assert.equal(factsText(visitFacts({ inquiry: read("Kiedy mogę przyjść?"), days: [] })), "W najbliższych dniach nie mamy wolnych terminów.");
  const asked = service => visitFacts({ inquiry: read("Kiedy mogę przyjść?"), service, days: [] }).askedService;
  assert.deepEqual([asked({ name: "Strzyżenie damskie", facts: ["1 godz.", "120 zł"] }), asked({ name: "Konsultacja", facts: ["30 min", ""] }), asked({ name: "Masaż" }), asked(null)], ["Strzyżenie damskie: 1 godz., 120 zł", "Konsultacja: 30 min", "Masaż", null], "cena i czas od razu przy usłudze, o którą pyta klient");
});

test("dzień, na który nie ma jeszcze zapisów, nie jest ani wolny, ani zajęty", () => {
  const facts = visitFacts({ inquiry: read("Czy 12 czerwca jest wolny?"), days: [{ day: "2026-12-23", slots: slots("9:00") }], bookingUrl: "https://a.pl/r/foto", lastDay: "2027-02-20" });
  assert.deepEqual([facts.asked.notOpenYet, facts.asked.freeTimes, facts.nearestFree], [true, [], []]);
  assert.match(factsText(facts), /^W sobotę, 12 czerwca: tak daleko nie otworzyliśmy jeszcze zapisów\. Sprawdzę/);
  assert.equal(visitFacts({ inquiry: read("Czy jutro jest wolne?"), days: [], lastDay: "2027-02-20" }).asked.notOpenYet, undefined);
  const stay = stayFacts({ inquiry: readInquiry("Wolne pokoje 10-12 stycznia?", { today }), offers: [], lastDay: "2027-01-05" });
  assert.match(factsText(stay), /^Na 10 stycznia nie otworzyliśmy jeszcze rezerwacji/);
});

test("„jutro” w starym mailu liczy się od dnia, w którym klient napisał", () => {
  const late = (text, written) => { const { day, endDay, minutes, people } = readLateInquiry(text, { written, today, services }); return { day, endDay, minutes, people }; };
  assert.deepEqual(late("Czy jutro o 14:00 jest wolne dla 2 osób?", "2026-12-02"), { day: null, endDay: null, minutes: 840, people: 2 }, "3 grudnia już minęło, ale godzina dalej pasuje");
  assert.equal(late("Czy 28 grudnia jest wolne?", "2026-12-02").day, "2026-12-28");
  assert.equal(late("Czy jutro jest wolne?", null).day, read("Czy jutro jest wolne?").day);
  assert.equal(late("Czy jutro jest wolne?", "2027-05-01").day, read("Czy jutro jest wolne?").day, "zły zegar nadawcy niczego nie psuje");
});

test("noclegi: wolne pokoje w podanych dniach albo prośba o daty", () => {
  const inquiry = readInquiry("Dzień dobry, czy są wolne pokoje 10-12 stycznia dla 4 osób?", { today });
  assert.deepEqual([inquiry.day, inquiry.endDay, inquiry.people], ["2027-01-10", "2027-01-12", 4]);
  const facts = stayFacts({ inquiry, offers: [{ name: "Domek pod lasem", totalGr: 76000 }, { name: "Pokój rodzinny", totalGr: null }], minNights: 2, bookingUrl: "https://a.pl/r/dom" });
  assert.match(factsText(facts), /^W terminie od 10 stycznia do 12 stycznia mamy wolne: Domek pod lasem \(760.zł za 2 noce\), Pokój rodzinny\.\nWolne terminy i ceny są tutaj: https:\/\/a\.pl\/r\/dom$/);
  assert.equal(factsText(stayFacts({ inquiry, offers: [], minNights: 2 })), "Od 10 stycznia do 12 stycznia nie mamy już wolnych miejsc.");
  assert.equal(factsText(stayFacts({ inquiry, offers: [], minNights: 3 })), "Przyjmujemy na co najmniej 3 noce.");
  assert.match(factsText(stayFacts({ inquiry: readInquiry("Czy macie wolne noclegi?", { today }), minNights: 2 })), /^Proszę podać dzień przyjazdu/);
});

test("nadawca wiadomości wypełnia dane klienta", () => {
  assert.deepEqual(senderContact('"Anna Nowak" <Anna@Example.com>', "gmail"), { name: "Anna Nowak", email: "anna@example.com", phone: "" });
  assert.deepEqual(senderContact("anna@example.com", "imap_email"), { name: "", email: "anna@example.com", phone: "" });
  assert.deepEqual(senderContact("Marek <48600100200>", "whatsapp"), { name: "Marek", email: "", phone: "+48600100200" });
  assert.deepEqual(senderContact("48600100200", "whatsapp"), { name: "", email: "", phone: "+48600100200" });
  assert.deepEqual(senderContact("7300112233445566", "messenger"), { name: "", email: "", phone: "" });
});

test("rozkładanie godzin zawsze zachowuje pierwszą i ostatnią", () => {
  assert.deepEqual(spread([1, 2, 3, 4, 5, 6, 7], 3), [1, 4, 7]);
  assert.deepEqual(spread([1, 2], 3), [1, 2]);
});

test("a price question is recognised too", () => {
  for (const text of ["Ile kosztuje koloryzacja?", "Ile za tort na komunię?", "Jaka jest cena strzyżenia?", "Po ile manicure?", "Proszę o cennik"]) assert.equal(asksForPrice(text), true, text);
  for (const text of ["Dziękuję, było super!", "Ile czasu trwa zabieg?", "Jestem docentem", "Ceniony fachowiec"]) assert.equal(asksForPrice(text), false, text);
});

test("odpowiedź mówi o zaliczce, zanim klient zarezerwuje", () => {
  const inquiry = readInquiry("Wolne pokoje 10-12 stycznia dla 2 osób?", { today });
  const stay = stayFacts({ inquiry, offers: [{ name: "Domek pod lasem", totalGr: 76000, depositGr: 22800 }, { name: "Pokój rodzinny", totalGr: null, depositGr: null }], bookingUrl: "https://a.pl/r/dom", deposit: "Rezerwację potwierdza zaliczka: 30% ceny." });
  assert.deepEqual(stay.asked.freeRooms.map(room => room.deposit), ["228 zł", null]); assert.equal(stay.deposit, "Rezerwację potwierdza zaliczka: 30% ceny.");
  assert.match(factsText(stay), /Rezerwację potwierdza zaliczka: 30% ceny\.\nWolne terminy i ceny są tutaj/);
  assert.doesNotMatch(factsText(stayFacts({ inquiry, offers: [], deposit: "Rezerwację potwierdza zaliczka: 30% ceny." })), /zaliczka/, "bez wolnych miejsc nie ma o czym mówić");
  const visit = visitFacts({ inquiry: read("Czy jest wolne w środę o 14?"), days: [{ day: "2026-12-23", slots: slots("14:00") }], deposit: "Rezerwację potwierdza zadatek: 200 zł." });
  assert.match(factsText(visit), /jest wolne\.\nRezerwację potwierdza zadatek: 200 zł\.$/);
  assert.equal(visitFacts({ inquiry: read("Kiedy mogę przyjść?"), days: [] }).deposit, null);
});

test("the draft knows what a room or a service offers, in the owner's own words", () => {
  const rooms = [
    { name: "Domek pod lasem", facts: ["do 4 os.", "380 zł za noc"], features: ["Parking", "Zwierzęta mile widziane"], description: "Drewniany domek\n\nna skraju lasu." },
    { name: "Pokój dwuosobowy", facts: ["do 2 os.", ""], features: [], description: "" },
    { name: "Apartament", facts: [], features: [], description: "Dla rodziny." },
  ];
  assert.deepEqual(offerFacts(rooms), ["Domek pod lasem: do 4 os., 380 zł za noc, Parking, Zwierzęta mile widziane. Drewniany domek na skraju lasu.", "Pokój dwuosobowy: do 2 os.", "Apartament. Dla rodziny."]);
});

test("long offers keep the prompt short, the asked item keeps most of its description", () => {
  const about = "słowo ".repeat(300), many = Array.from({ length: 30 }, (_, index) => ({ name: `Usługa ${index}`, facts: ["1 godz."], features: [], description: about }));
  const lines = offerFacts(many, { focus: "Usługa 3" });
  assert.equal(lines.length, 25);
  assert.equal(lines[0].endsWith("…"), true);
  assert.ok(lines[0].length < 90, "przy długiej ofercie opis to najwyżej jedno zdanie");
  assert.ok(lines[3].length > 600 && lines[3].length < 760);
  assert.ok(offerFacts(many.slice(0, 3))[0].length < 330);
  assert.ok(lines.join("").length < 4000);
});

test("questions about what is on site bring in the offer", () => {
  for (const text of ["Czy można przyjechać z psem?", "Macie parking?", "Czy w domku jest Wi-Fi i kuchnia?", "Czy pokój ma prywatną łazienkę?", "Czy śniadanie jest w cenie?", "Jest łóżeczko dla dziecka?", "Proszę o zdjęcia domku", "Ile osób zmieści się w domku?"]) assert.equal(asksAboutOffer(text), true, text);
  for (const text of ["Dziękuję za pomoc", "Proszę o fakturę za maj", "Reklamacja zamówienia 1234", "Do zobaczenia jutro!"]) assert.equal(asksAboutOffer(text), false, text);
});
