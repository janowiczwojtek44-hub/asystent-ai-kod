// Wiadomości o zaliczce: co dostaje gość, co właściciel i czego nigdy nie piszemy.
import test from "node:test";
import assert from "node:assert/strict";
import { briefEmail, clientEmail, clientSms, ownerEmail } from "../src/lib/booking/messages.mjs";
import { depositCode } from "../src/lib/booking/deposit.mjs";
import { TRADES } from "../src/lib/trades/presets.mjs";

const NOW = new Date("2026-12-23T16:00:00Z"), ID = "3f2a91c4-5d6e-4f70-8a9b-0c1d2e3f4a5b";
const deposit = { gr: 30000, kind: "zaliczka", askedAt: "2026-12-23T15:00:00Z", dueOn: "2026-12-26", sentAt: null, paidAt: null, settledAt: null, kept: false };
const STAY = {
  visit: { id: ID, kind: "stay", status: "pending", title: "Domek nad stawem", startsAt: "2027-01-08T14:00:00Z", endsAt: "2027-01-10T10:00:00Z", people: 4, priceGr: 100000, address: "", clientName: "Anna Nowak", place: null, prepNote: "", resource: "Domek nad stawem", resourceKind: "room" },
  deposit, pay: { account: "61109010140000071219812874", name: "Folwark Testowy", blik: "+48600100200" },
  settings: { trade: "noclegi", slug: "folwark", cancelWindowH: 48, signature: "", rules: "", depositTerms: "" }, business: { name: "Folwark Testowy", address: "Leśna 1", phone: "600 100 200", reviewUrl: "" },
};
const LINKS = { now: NOW, visitUrl: "https://app.test/wizyta/abc", bookingUrl: "https://app.test/r/folwark" };
const paid = { ...STAY, visit: { ...STAY.visit, status: "booked" }, deposit: { ...deposit, paidAt: "2026-12-24T10:00:00Z" }, pay: null };

test("prośba o zaliczkę: ile, do kiedy, gdzie wpłacić i co to znaczy", () => {
  const { subject, body } = clientEmail("deposit", STAY, LINKS);
  assert.equal(subject, "Folwark Testowy: zaliczka 300 zł do 26 grudnia");
  for (const part of ["wpłać zaliczkę 300 zł do soboty, 26 grudnia", "Numer konta: 61 1090 1014 0000 0712 1981 2874", "Odbiorca: Folwark Testowy", "Kwota: 300 zł", `Tytuł: Zaliczka ${depositCode(ID)} 08.01.2027`, "Albo BLIK na telefon: 600 100 200", LINKS.visitUrl, "Przyjazd: piątek, 8 stycznia 2027", "jest do zwrotu"]) assert.ok(body.includes(part), part);
  assert.doesNotMatch(body, /zarezerwowany\./, "rezerwacja nie jest jeszcze pewna");
  assert.ok(clientEmail("deposit", { ...STAY, settings: { ...STAY.settings, depositTerms: "Zwracamy całość do 14 dni przed przyjazdem." } }, LINKS).body.includes("Zwracamy całość do 14 dni"), "zasady firmy zastępują zdanie ogólne");
  assert.doesNotMatch(clientEmail("deposit", { ...STAY, pay: { ...STAY.pay, account: null } }, LINKS).body, /Numer konta|Odbiorca|Albo/);
});

test("zadatek pisze o sobie po swojemu", () => {
  const data = { ...STAY, deposit: { ...deposit, kind: "zadatek" } }, { subject, body } = clientEmail("deposit", data, LINKS);
  assert.match(subject, /zadatek 300 zł/); assert.match(body, /wpłać zadatek 300 zł/); assert.match(body, /podwójną kwotę/); assert.doesNotMatch(body, /zaliczk/i);
  const same = clientEmail("deposit", { ...STAY, deposit: { ...deposit, kind: "zadatek_1x" } }, LINKS);
  assert.match(same.subject, /zadatek 300 zł/); assert.match(same.body, /oddaje całą wpłaconą kwotę/); assert.doesNotMatch(same.body, /podwójn|1x/);
  assert.match(clientEmail("paid", { ...paid, deposit: { ...paid.deposit, kind: "zadatek" } }, LINKS).body, /zadatek dotarł\./);
});

test("po wpłacie gość wie, że rezerwacja jest pewna i ile zostało do zapłaty", () => {
  const { subject, body } = clientEmail("paid", paid, LINKS);
  assert.match(subject, /zaliczka dotarła, pobyt od piątku, 8 stycznia/);
  for (const part of ["Twój pobyt jest zarezerwowany.", "Cena za pobyt: 1000 zł", "Zaliczka: 300 zł, wpłacona", "Zostaje do zapłaty: 700 zł"]) assert.ok(body.replace(/ /g, " ").replace("1 000", "1000").includes(part), part);
  assert.doesNotMatch(body, /Numer konta/);
  assert.match(clientEmail("remind_day", paid, LINKS).body, /Zostaje do zapłaty: 700 zł/);
  assert.doesNotMatch(clientEmail("paid", { ...paid, visit: { ...paid.visit, priceGr: null } }, LINKS).body, /Zostaje do zapłaty/);
  assert.doesNotMatch(clientEmail("paid", { ...paid, visit: { ...paid.visit, priceFrom: true } }, LINKS).body, /Zostaje do zapłaty/, "przy cenie „od” reszta nie jest znana");
});

test("przypomnienie, zwolniony termin i odwołanie mówią, co z pieniędzmi", () => {
  const remind = clientEmail("deposit_remind", STAY, LINKS);
  assert.match(remind.subject, /przypomnienie: zaliczka 300 zł do 26 grudnia/); assert.match(remind.body, /61 1090/); assert.match(remind.body, /Przelew jest już w drodze\?/);
  const missing = clientEmail("deposit_remind", { ...STAY, deposit: { ...deposit, sentAt: "2026-12-24T10:00:00Z" } }, LINKS);
  assert.match(missing.subject, /nie widzimy jeszcze wpłaty 300 zł/); assert.match(missing.body, /Sprawdź proszę, czy przelew wyszedł/); assert.match(missing.body, /61 1090/); assert.doesNotMatch(missing.body, /już w drodze/);
  const released = clientEmail("released", { ...STAY, visit: { ...STAY.visit, status: "cancelled" }, pay: null }, LINKS);
  assert.match(released.body, /zwolniliśmy termin od piątku, 8 stycznia/); assert.match(released.body, /Odpisz na tę wiadomość/); assert.ok(released.body.includes(LINKS.bookingUrl)); assert.doesNotMatch(released.body, /Numer konta/);
  const off = { ...paid, visit: { ...paid.visit, status: "cancelled" } };
  assert.match(clientEmail("cancelled", off, LINKS).body, /Wpłaconą zaliczkę \(300 zł\) zwrócimy\./);
  assert.match(clientEmail("cancelled", { ...off, deposit: { ...off.deposit, kind: "zadatek" } }, LINKS).body, /W sprawie zwrotu zadatku \(300 zł\) odezwiemy się osobno\./);
  assert.match(clientEmail("cancelled", { ...off, deposit: { ...off.deposit, kind: "zadatek_1x" } }, LINKS).body, /Wpłacony zadatek \(300 zł\) zwrócimy\./);
  assert.match(clientSms("cancelled", { ...off, deposit: { ...off.deposit, kind: "zadatek_1x" } }, LINKS), /Wpłacony zadatek zwrócimy/);
  assert.doesNotMatch(clientEmail("cancelled", { ...STAY, visit: { ...STAY.visit, status: "cancelled" } }, LINKS).body, /zaliczk/i, "bez wpłaty nie ma czego zwracać");
});

test("zanim firma potwierdzi termin, nikt nie prosi o pieniądze", () => {
  const { body } = clientEmail("received", { ...STAY, deposit: { ...deposit, askedAt: null, dueOn: null }, pay: null }, LINKS);
  assert.match(body, /Po potwierdzeniu poprosimy o zaliczkę 300 zł\. Teraz nic nie wpłacaj\./);
  assert.doesNotMatch(body, /Numer konta/);
  assert.match(clientEmail("moved", STAY, LINKS).body, /Rezerwacja czeka na zaliczkę 300 zł do soboty, 26 grudnia/);
});

test("SMS o zaliczce prowadzi do strony z danymi, a nie podaje konta", () => {
  const text = clientSms("deposit", STAY, LINKS);
  assert.equal(text, "Folwark Testowy: prosimy o zaliczkę 300 zł do 26 grudnia. Dane do wpłaty: https://app.test/wizyta/abc");
  // Po terminie albo po zgłoszonym przelewie nie podajemy starej daty i nie prosimy drugi raz o to samo.
  for (const change of [{ dueOn: "2026-12-22" }, { sentAt: "2026-12-23T10:00:00Z" }]) assert.equal(clientSms("deposit", { ...STAY, deposit: { ...deposit, ...change } }, LINKS), "Folwark Testowy: nie widzimy jeszcze zaliczki 300 zł. Dane do wpłaty: https://app.test/wizyta/abc");
  const off = { ...paid, visit: { ...paid.visit, status: "cancelled" } };
  assert.match(clientSms("cancelled", off, LINKS), /Wpłaconą zaliczkę zwrócimy\./);
  assert.doesNotMatch(clientSms("cancelled", { ...off, deposit: { ...off.deposit, kind: "zadatek" } }, LINKS), /zwrócimy/);
  assert.match(clientSms("paid", paid, LINKS), /zaliczka dotarła, dziękujemy\. Pobyt od piątku, 8 stycznia jest potwierdzony/);
});

test("właściciel wie, na co czeka i po jakim tytule znajdzie wpłatę", () => {
  const owner = (type, data = STAY) => ownerEmail(type, data, { now: NOW, calendarUrl: "https://app.test/calendar" }), title = `Zaliczka ${depositCode(ID)} 08.01.2027`;
  const fresh = owner("new");
  assert.match(fresh.subject, /^Nowa rezerwacja, czeka na zaliczkę: /); assert.match(fresh.body, /300 zł do soboty, 26 grudnia/); assert.ok(fresh.body.includes(title));
  assert.match(owner("new", { ...STAY, deposit: { ...deposit, askedAt: null, dueOn: null } }).body, /Po potwierdzeniu klient dostanie prośbę o zaliczkę 300 zł/);
  const sent = owner("deposit_sent");
  assert.match(sent.subject, /^Klient zgłosił przelew 300 zł: /); assert.ok(sent.body.includes(title)); assert.match(sent.body, /Wpłynęła/);
  const late = owner("deposit_late");
  assert.match(late.subject, /^Minął termin wpłaty 300 zł: /); assert.match(late.body, /Termin wpłaty minął w sobotę, 26 grudnia, a w kalendarzu nadal nie ma wpłaty \(zaliczka 300 zł\)/);
  assert.match(owner("deposit_late", { ...STAY, deposit: { ...deposit, sentAt: "2026-12-25T10:00:00Z" } }).body, /Klient zgłosił przelew w piątek, 25 grudnia/);
  const released = owner("released", { ...STAY, visit: { ...STAY.visit, status: "cancelled" } });
  assert.match(released.subject, /^Termin zwolniony/); assert.match(released.body, /znowu wolny/);
  assert.match(owner("cancelled", { ...paid, visit: { ...paid.visit, status: "cancelled" } }).body, /Zaliczka 300 zł jest wpłacona\. Rozlicz ją w kalendarzu/);
});

test("poranny plan mówi, ile zostało do zapłaty i kto jeszcze nie wpłacił", () => {
  const row = { ...STAY.visit, clientPhone: null }, plan = visit => briefEmail({ business: STAY.business, trade: "noclegi", visits: [visit] }, { now: NOW, calendarUrl: "x" }).body.replace(/ /g, " ");
  assert.match(plan({ ...row, status: "booked", deposit: paid.deposit }), /wpłacone 300 zł, zostaje 700 zł/);
  assert.match(plan({ ...row, deposit }), /\(czeka na zaliczkę\)/);
  assert.doesNotMatch(plan({ ...row, deposit }), /do potwierdzenia/);
});

test("żadna wiadomość o zaliczce nie ma dziur, w żadnej branży", () => {
  for (const trade of TRADES) for (const kind of ["zaliczka", "zadatek"]) for (const pay of [STAY.pay, { account: null, name: "", blik: "+48600100200" }, { account: STAY.pay.account, name: "", blik: null }]) for (const type of ["deposit", "deposit_remind", "paid", "released", "received", "moved", "cancelled"]) {
    const { subject, body } = clientEmail(type, { ...STAY, pay, visit: { ...STAY.visit, kind: trade.mode === "stays" ? "stay" : "visit", title: "" }, deposit: { ...deposit, kind, ...(type === "paid" ? { paidAt: "2026-12-24T10:00:00Z" } : {}) }, settings: { ...STAY.settings, trade: trade.key }, business: { ...STAY.business, name: "", phone: "", address: "" } }, LINKS);
    assert.ok(subject.length > 10 && subject.length <= 200); assert.doesNotMatch(`${subject}\n${body}`, /undefined|null|NaN|\n{3,}|\{|\}|^(Numer|Odbiorca|Kwota|Tytuł|Adres|Nocleg|Cena|Zostaje)[^\n]*: *$/m, `${trade.key} ${type}`); assert.ok(body.length < 2500);
  }
});
