import test from "node:test";
import assert from "node:assert/strict";
import { briefEmail, clientEmail, clientSms, ownerEmail, smsHref, visitSummary, whatsappHref } from "../src/lib/booking/messages.mjs";
import { visitsCalendar } from "../src/lib/booking/ics.mjs";
import { feedToken, readFeedToken, readVisitLink, requestHash, shownVisitToken, visitToken } from "../src/lib/booking/links.mjs";
import { TRADES } from "../src/lib/trades/presets.mjs";

const NOW = new Date("2026-12-22T16:00:00Z"); // wtorek 17:00
const DATA = {
  visit: { kind: "visit", status: "booked", title: "Strzyżenie damskie", startsAt: "2026-12-23T13:00:00Z", endsAt: "2026-12-23T14:00:00Z", people: null, priceGr: 12000, address: "", clientName: "Anna Nowak", place: "onsite", prepNote: "Nie myj włosów.", resource: "Ania", resourceKind: "person" },
  settings: { trade: "fryzjer", slug: "salon-zaneta", cancelWindowH: 12, signature: "", rules: "" },
  business: { name: "Salon Żaneta", address: "ul. Kwiatowa 5, Lublin", phone: "600 100 200", reviewUrl: "https://g.page/r/x/review" },
};
const LINKS = { now: NOW, visitUrl: "https://app.test/wizyta/abc", bookingUrl: "https://app.test/r/salon-zaneta" };

test("the reminder says when, what, where and how to change it", () => {
  const { subject, body } = clientEmail("remind_day", DATA, LINKS);
  assert.equal(subject, "Salon Żaneta: przypomnienie o wizycie jutro o 14:00");
  for (const part of ["Przypominamy o wizycie jutro o 14:00", "środa, 23 grudnia 2026, 14:00–15:00", "Strzyżenie damskie", "Ania", "ul. Kwiatowa 5, Lublin", "120 zł", "Nie myj włosów.", LINKS.visitUrl, "tel. 600 100 200"]) assert.ok(body.includes(part), part);
});

test("the person is named in the words of the trade, a workshop bay is not mentioned", () => {
  const body = (trade, resource, resourceKind) => clientEmail("confirm", { ...DATA, visit: { ...DATA.visit, resource, resourceKind }, settings: { ...DATA.settings, trade } }, LINKS).body;
  assert.match(body("fryzjer", "Ania", "person"), /U kogo: Ania/);
  assert.match(body("nauka-jazdy", "pan Darek", "person"), /Instruktor: pan Darek/);
  assert.match(body("gastronomia", "Przy oknie", "station"), /Stolik: Przy oknie/);
  assert.doesNotMatch(body("mechanik", "Podnośnik 1", "station"), /Podnośnik/);
});

test("no message has gaps, undefined values or too long a subject, in any trade", () => {
  for (const trade of TRADES) for (const type of ["confirm", "received", "accepted", "moved", "cancelled", "remind_day", "remind_soon", "review", "recall"]) {
    for (const visit of [DATA.visit, { ...DATA.visit, priceGr: null, resource: null, prepNote: "", title: "", clientName: null, address: "ul. Polna 1", place: "client" }]) {
      const { subject, body } = clientEmail(type, { visit: { ...visit, kind: trade.mode === "stays" ? "stay" : "visit" }, settings: { ...DATA.settings, trade: trade.key }, business: { ...DATA.business, phone: "", address: "" } }, LINKS);
      assert.ok(subject.length > 10 && subject.length <= 200, `${trade.key} ${type}`);
      assert.doesNotMatch(body, /undefined|null|NaN|\n{3,}|\{|\}/, `${trade.key} ${type}`);
      assert.ok(body.length < 2500);
    }
  }
});

test("a stay lists arrival, departure and the room", () => {
  const stay = { ...DATA, visit: { ...DATA.visit, kind: "stay", title: "Domek nad stawem", startsAt: "2027-07-02T13:00:00Z", endsAt: "2027-07-04T09:00:00Z", people: 4, priceGr: 90000, resource: "Domek nad stawem", place: null, prepNote: "" }, settings: { ...DATA.settings, trade: "noclegi" } };
  const { subject, body } = clientEmail("confirm", stay, LINKS);
  assert.match(subject, /pobyt od piątku, 2 lipca/);
  for (const part of ["Przyjazd: piątek, 2 lipca 2027, od 15:00", "Wyjazd: niedziela, 4 lipca 2027, do 11:00", "Domek nad stawem", "Osoby: 4", "900 zł"]) assert.ok(body.includes(part), part);
  // Pobytu klient sam nie przełoży, więc żadna wiadomość tego nie obiecuje.
  assert.match(clientSms("remind", stay, LINKS), /Potwierdź lub odwołaj: https/);
  for (const type of ["remind", "confirm"]) assert.doesNotMatch(clientSms(type, stay, LINKS), /zmień termin|zmiana terminu/);
  for (const type of ["received", "confirm", "remind_day", "remind_soon"]) assert.doesNotMatch(clientEmail(type, stay, LINKS).body, /zmienić/);
});

test("marketing messages always say how to stop them", () => {
  for (const type of ["review", "recall"]) assert.match(clientEmail(type, DATA, LINKS).body, /Nie chcesz takich wiadomości\?/);
  assert.match(clientEmail("review", DATA, LINKS).body, /g\.page/);
  assert.match(clientEmail("recall", DATA, LINKS).body, /\/r\/salon-zaneta/);
  assert.doesNotMatch(clientEmail("remind_day", DATA, LINKS).body, /Nie chcesz takich wiadomości/);
});

test("text messages are short and one tap away", () => {
  const text = clientSms("remind", DATA, LINKS);
  assert.equal(text, "Salon Żaneta: przypominamy o wizycie jutro o 14:00. Potwierdź lub zmień termin: https://app.test/wizyta/abc");
  for (const type of ["remind", "confirm", "cancelled", "moved", "early", "invite", "onway", "late"]) { const sms = clientSms(type, DATA, LINKS); assert.ok(sms.length <= 300, type); assert.doesNotMatch(sms, /undefined|null/); }
  assert.equal(smsHref("+48600100200", "Cześć & do jutra"), "sms:+48600100200?&body=Cze%C5%9B%C4%87%20%26%20do%20jutra");
  assert.equal(whatsappHref("+48600100200", "Hej"), "https://wa.me/48600100200?text=Hej");
});

test("the owner learns who, when and what to do", () => {
  const { subject, body } = ownerEmail("new", { ...DATA, client: { phone: "+48600100200", email: "anna@example.com", note: "Mam krótkie włosy" } }, { now: NOW, calendarUrl: "https://app.test/calendar" });
  assert.equal(subject, "Nowa rezerwacja: jutro o 14:00, Strzyżenie damskie");
  for (const part of ["Anna Nowak", "600 100 200", "anna@example.com", "Mam krótkie włosy", "https://app.test/calendar"]) assert.ok(body.includes(part), part);
  assert.match(ownerEmail("cancelled", DATA, { now: NOW, calendarUrl: "x" }).subject, /^Odwołana/);
  assert.match(ownerEmail("moved", DATA, { now: NOW, calendarUrl: "x", previousStartsAt: "2026-12-23T09:00:00Z" }).body, /Poprzednio: jutro o 10:00/);
});

test("the morning brief lists the day", () => {
  const { subject, body } = briefEmail({ business: DATA.business, visits: [{ startsAt: "2026-12-22T08:00:00Z", endsAt: "2026-12-22T09:00:00Z", title: "Strzyżenie", kind: "visit", status: "booked", clientName: "Anna Nowak", clientPhone: "+48600100200", address: "" }, { startsAt: "2026-12-22T10:30:00Z", endsAt: "2026-12-22T11:00:00Z", title: "", kind: "visit", status: "pending", clientName: null, clientPhone: null, address: "ul. Polna 1" }] }, { now: NOW, calendarUrl: "https://app.test/calendar", trade: "fryzjer" });
  assert.equal(subject, "Plan na dziś: 2 wizyty, pierwsza o 9:00");
  assert.match(body, /9:00–10:00 {2}Anna Nowak, Strzyżenie, tel\. 600 100 200/);
  assert.match(body, /11:30–12:00 {2}Bez nazwiska, ul\. Polna 1 \(do potwierdzenia\)/);
});

test("the morning brief says what to know about each client", () => {
  const visit = { startsAt: "2026-12-22T08:00:00Z", endsAt: "2026-12-22T09:00:00Z", title: "Kąpiel", kind: "visit", status: "booked", clientName: "Luna", clientPhone: null, address: "", people: 1, details: { rasa: "beagle", inne: "nie pokazuj" }, clientNote: "Boi się\nsuszarki" };
  const data = { business: DATA.business, trade: "groomer", fields: [{ key: "rasa", label: "Rasa" }, { key: "waga", label: "Waga" }], visits: [visit, { ...visit, people: 4, details: {}, clientNote: "" }] };
  const { body } = briefEmail(data, { now: new Date("2026-12-22T06:00:00Z"), calendarUrl: "x" });
  assert.match(body, /Luna, Kąpiel\n {4}Rasa: beagle\n {4}Od klienta: „Boi się suszarki”\n9:00–10:00 {2}Luna, Kąpiel, 4 osoby\n/);
  assert.match(body, /Razem 5 osób\./);
  assert.ok(!body.includes("nie pokazuj") && !body.includes("Waga"));
  // Bardzo długi dzień mieści się w jednej wiadomości: zostaje sama lista.
  const long = briefEmail({ ...data, visits: Array.from({ length: 60 }, () => ({ ...visit, clientNote: "a".repeat(400) })) }, { now: new Date("2026-12-22T06:00:00Z"), calendarUrl: "x" }).body;
  assert.ok(long.length < 8000 && !long.includes("Od klienta"));
});

test("one line summary for lists", () => assert.equal(visitSummary(DATA.visit, NOW), "jutro o 14:00, Strzyżenie damskie"));

test("calendar file follows the standard", () => {
  const file = visitsCalendar({ name: "Salon, Żaneta", visits: [{ id: "11111111-1111-4111-8111-111111111111", title: "Strzyżenie; damskie", startsAt: "2026-12-23T13:00:00Z", endsAt: "2026-12-23T14:00:00Z", location: "ul. Kwiatowa 5, Lublin", description: "Bardzo długi opis ".repeat(10) + "\nkoniec", url: "https://app.test/wizyta/abc", cancelled: false, updatedAt: "2026-12-22T10:00:00Z" }] });
  assert.ok(file.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n") && file.endsWith("END:VCALENDAR\r\n"));
  assert.match(file, /DTSTART:20261223T130000Z\r\n/);
  assert.match(file, /SUMMARY:Strzyżenie\\; damskie\r\n/);
  assert.match(file, /LOCATION:ul\. Kwiatowa 5\\, Lublin\r\n/);
  for (const line of file.split("\r\n")) assert.ok(Buffer.byteLength(line, "utf8") <= 75, line);
  assert.ok(file.replace(/\r\n /g, "").includes("\\nkoniec"));
  assert.equal(file.replace(/\r\n/g, "").includes("\n"), false);
});

const KEY = Buffer.alloc(32, 7).toString("base64"), OTHER = Buffer.alloc(32, 8).toString("base64"), ID = "3b9c2f0e-5a41-4f0b-9c55-2f1f2ad6a001";
test("visit links are signed and cannot be guessed or altered", () => {
  const token = visitToken(ID, KEY);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(readVisitLink(token, KEY), { visitId: ID, fromMessage: true });
  assert.equal(readVisitLink(token, OTHER), null);
  assert.equal(readVisitLink(`${token.slice(0, 5)}${token[5] === "A" ? "B" : "A"}${token.slice(6)}`, KEY), null);
  for (const bad of ["", "abc", null, "x".repeat(43), `${token}a`]) assert.equal(readVisitLink(bad, KEY), null);
});

test("link z ekranu po rezerwacji otwiera tę samą wizytę, ale nie udaje linku z wiadomości", () => {
  const shown = shownVisitToken(ID, KEY);
  assert.match(shown, /^[A-Za-z0-9_-]{43}$/); assert.notEqual(shown, visitToken(ID, KEY));
  assert.deepEqual(readVisitLink(shown, KEY), { visitId: ID, fromMessage: false });
  assert.equal(readVisitLink(shown, OTHER), null); assert.throws(() => shownVisitToken("abc", KEY));
});

test("calendar feed links stop working when the owner changes them", () => {
  const token = feedToken(ID, 3, KEY);
  assert.deepEqual(readFeedToken(token, KEY), { organizationId: ID, version: 3 });
  assert.equal(readFeedToken(token, OTHER), null);
  assert.equal(readFeedToken(visitToken(ID, KEY), KEY), null, "link do wizyty nie otwiera kalendarza");
  assert.equal(readVisitLink(token, KEY), null);
});

test("network address is only kept as a daily hash", () => {
  const hash = requestHash("203.0.113.7", "2026-12-22", ID, KEY);
  assert.match(hash, /^[A-Za-z0-9_-]{22}$/);
  assert.notEqual(hash, requestHash("203.0.113.7", "2026-12-23", ID, KEY));
  assert.equal(hash.includes("203"), false);
});

test("the guest reads the room number only when they picked that room, the owner always", () => {
  const visit = { ...DATA.visit, kind: "stay", title: "Pokój dwuosobowy", resource: "Pokój dwuosobowy", resourceKind: "room", roomNumber: "4", roomNote: "widok na staw", startsAt: "2027-07-05T13:00:00Z", endsAt: "2027-07-08T09:00:00Z" };
  const data = chosen => ({ ...DATA, visit: { ...visit, roomChosen: chosen }, settings: { ...DATA.settings, trade: "agroturystyka" } });
  assert.match(clientEmail("confirm", data(true), LINKS).body, /Pokój dwuosobowy, nr 4 ?[(:,].*widok na staw/);
  assert.doesNotMatch(clientEmail("confirm", data(false), LINKS).body, /nr 4|widok na staw/);
  assert.match(ownerEmail("new", data(true), LINKS).body, /nr 4[\s\S]*Ten pokój wybrał sam gość\./);
  assert.match(ownerEmail("new", data(false), LINKS).body, /nr 4/);
  assert.doesNotMatch(ownerEmail("new", data(false), LINKS).body, /wybrał sam gość/);
});
