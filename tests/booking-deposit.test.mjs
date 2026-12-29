import assert from "node:assert/strict";
import test from "node:test";
import { bankAccount, depositCode, depositDueOn, depositFor, depositRule, depositSentence, depositState, depositWords, formatAccount, isKeepable, refundRules, transferQr, transferTitle, waitsForDeposit } from "../src/lib/booking/deposit.mjs";
import { qrCode } from "../src/lib/ui/qr.mjs";

const off = { deposit_mode: "none", deposit_percent: 30, deposit_fixed_gr: 20000 }, percent = { ...off, deposit_mode: "percent" }, fixed = { ...off, deposit_mode: "fixed" }, chosen = { ...off, deposit_mode: "chosen" };

test("kwota zaliczki: procent do pełnych złotych, stała kwota i własna kwota pozycji", () => {
  assert.equal(depositFor(percent, { deposit_gr: null }, 100000), 30000);
  assert.equal(depositFor(percent, { deposit_gr: null }, 33350), 10000, "30% z 333,50 zł to okrągłe 100 zł");
  assert.equal(depositFor(percent, { deposit_gr: null }, 200), 100, "nigdy mniej niż złotówka");
  assert.equal(depositFor(percent, { deposit_gr: null }, null), null, "procent bez ceny nic nie znaczy");
  assert.equal(depositFor(fixed, { deposit_gr: null }, 100000), 20000);
  assert.equal(depositFor(fixed, { deposit_gr: null }, null), 20000, "stała kwota działa też bez ceny");
  assert.equal(depositFor(fixed, { deposit_gr: null }, 15000), 15000, "zaliczka nie przekracza ceny");
  assert.equal(depositFor(fixed, { deposit_gr: null }, 0), null, "za darmową usługę nie prosimy o wpłatę");
  assert.equal(depositFor(percent, { deposit_gr: 50000 }, 100000), 50000, "własna kwota ma pierwszeństwo");
  assert.equal(depositFor(percent, { deposit_gr: 0 }, 100000), null, "zero przy pozycji wyłącza zaliczkę");
  assert.equal(depositFor(chosen, { deposit_gr: null }, 100000), null);
  assert.equal(depositFor(chosen, { deposit_gr: 5000 }, null), 5000);
  assert.equal(depositFor(off, { deposit_gr: 5000 }, 100000), null, "wyłączone zaliczki wyłączają też kwoty przy pozycjach");
  assert.equal(depositFor(null, null, 100000), null);
});

test("termin wpłaty: tyle dni, ile ustawiła firma, ale najpóźniej dzień przed przyjazdem", () => {
  const now = new Date("2026-12-23T20:00:00Z");
  assert.equal(depositDueOn({ days: 3, startsAt: "2027-01-10T14:00:00Z", now }), "2026-12-26");
  assert.equal(depositDueOn({ days: 7, startsAt: "2026-12-26T14:00:00Z", now }), "2026-12-25");
  assert.equal(depositDueOn({ days: 7, startsAt: "2026-12-24T14:00:00Z", now }), "2026-12-23");
  assert.equal(depositDueOn({ days: 3, startsAt: "2026-12-23T21:00:00Z", now }), "2026-12-23", "na dziś: jeszcze dziś");
  assert.equal(depositDueOn({ days: 0, startsAt: "2027-01-10T14:00:00Z", now: new Date("2026-12-23T23:30:00Z") }), "2026-12-24", "liczy się polska data");
});

test("stan zaliczki mówi, kto ma teraz ruch", () => {
  const now = new Date("2026-12-23T12:00:00Z"), deposit = { gr: 30000, kind: "zaliczka", askedAt: "2026-12-20T12:00:00Z", dueOn: "2026-12-23", sentAt: null, paidAt: null, settledAt: null, kept: false };
  const state = (status, change = {}) => depositState({ status, deposit: { ...deposit, ...change } }, now);
  assert.equal(depositState({ status: "booked", deposit: null }, now), "none");
  assert.equal(state("pending", { askedAt: null, dueOn: null }), "planned");
  assert.equal(state("pending"), "waiting", "ostatniego dnia jeszcze nie po terminie");
  assert.equal(state("pending", { dueOn: "2026-12-22" }), "late");
  assert.equal(state("pending", { dueOn: "2026-12-22", sentAt: "2026-12-22T10:00:00Z" }), "sent");
  assert.equal(state("booked", { paidAt: "2026-12-22T10:00:00Z" }), "paid");
  assert.equal(state("done", { paidAt: "2026-12-22T10:00:00Z" }), "paid");
  assert.equal(state("cancelled", { paidAt: "2026-12-22T10:00:00Z" }), "refund");
  assert.equal(state("cancelled", { paidAt: "2026-12-22T10:00:00Z", settledAt: "2026-12-23T10:00:00Z" }), "returned");
  assert.equal(state("cancelled", { paidAt: "2026-12-22T10:00:00Z", settledAt: "2026-12-23T10:00:00Z", kept: true }), "kept");
  assert.equal(state("cancelled"), "none", "odwołana bez wpłaty: nie ma czego rozliczać");
  assert.deepEqual(["pending", "booked", "cancelled"].map(status => waitsForDeposit({ status, deposit })), [true, false, false]);
  assert.equal(waitsForDeposit({ status: "pending", deposit: null }), false);
});

test("numer konta: spacje i PL nie przeszkadzają, literówka nie przejdzie", () => {
  assert.equal(bankAccount("PL 61 1090 1014 0000 0712 1981 2874"), "61109010140000071219812874");
  assert.equal(bankAccount("61-1090-1014-0000-0712-1981-2874"), "61109010140000071219812874");
  assert.equal(bankAccount("61 1090 1014 0000 0712 1981 2847"), "", "przestawione cyfry");
  assert.equal(bankAccount("61 1090 1014 0000 0712 1981 287"), "");
  assert.equal(bankAccount("DE 61109010140000071219812874"), "");
  assert.equal(bankAccount(""), "");
  assert.equal(formatAccount("61109010140000071219812874"), "61 1090 1014 0000 0712 1981 2874");
});

test("tytuł przelewu ma krótki kod i mieści się w banku", () => {
  const id = "3f2a91c4-5d6e-4f70-8a9b-0c1d2e3f4a5b", title = transferTitle({ id, kind: "zaliczka", startsAt: "2027-01-10T14:00:00Z" });
  assert.match(depositCode(id), /^[2-9A-HJ-NP-Z]{6}$/);
  assert.equal(depositCode(id), depositCode(id.toUpperCase()));
  assert.notEqual(depositCode(id), depositCode("4f2a91c4-5d6e-4f70-8a9b-0c1d2e3f4a5b"));
  assert.equal(title, `Zaliczka ${depositCode(id)} 10.01.2027`);
  assert.ok(transferTitle({ id, kind: "zadatek", startsAt: "2027-01-10T14:00:00Z" }).length <= 32);
});

test("kod QR ma układ polskich banków i nigdy nie psuje go nazwa firmy", () => {
  const base = { account: "61109010140000071219812874", amountGr: 30000, name: "Folwark Lipowy", title: "Zaliczka ABC234 10.01.2027" };
  assert.equal(transferQr(base), "|PL|61109010140000071219812874|030000|Folwark Lipowy|Zaliczka ABC234 10.01.2027|||");
  const odd = transferQr({ ...base, name: "Müller | „Żółw” i Spółka z o.o. w Świdnicy" }).split("|");
  assert.equal(odd.length, 9);
  assert.equal(odd[4], "Muller Żółw i Spółka");
  assert.ok(odd[4].length <= 20);
  assert.equal(transferQr({ ...base, amountGr: 1000000 }), "", "powyżej 9 999,99 zł kwota nie mieści się w kodzie");
  assert.equal(transferQr({ ...base, amountGr: 999999 }).split("|")[3], "999999");
  assert.equal(transferQr({ ...base, account: "" }), "");
  assert.ok(qrCode(transferQr({ ...base, name: "ŻÓŁĆŻÓŁĆŻÓŁĆŻÓŁĆŻÓŁĆ", title: "ŻÓŁĆŻÓŁĆŻÓŁĆŻÓŁĆŻÓŁĆŻÓŁĆŻÓŁĆŻÓŁĆ" })).length > 20, "najdłuższa treść mieści się w kodzie");
});

test("zaliczka i zadatek odmieniają się same", () => {
  assert.equal(depositWords("zaliczka").acc, "zaliczkę");
  assert.equal(depositWords("zadatek").gen, "zadatku");
  assert.deepEqual(["zaliczka", "zadatek", "zadatek_1x"].map(isKeepable), [false, true, true]);
  assert.match(refundRules("zadatek", ""), /podwójną kwotę/);
  assert.equal(refundRules("zadatek", "Do 14 dni oddajemy."), "Do 14 dni oddajemy.");
  assert.equal(refundRules("zadatek_1x", "Do 14 dni oddajemy."), "Do 14 dni oddajemy.\nJeśli rezerwację odwoła firma, oddaje całą wpłaconą kwotę.", "własny opis nie przemilcza umówionej zasady");
  assert.equal(depositWords("cokolwiek").nom, "zaliczka");
});

test("zasada i zdanie o zaliczce do odpowiedzi na pytanie o termin", () => {
  assert.deepEqual([percent, fixed, chosen, off].map(depositRule), ["30% ceny", "200 zł", "", ""]);
  assert.equal(depositSentence({ ...percent, deposit_kind: "zaliczka" }), "Rezerwację potwierdza zaliczka: 30% ceny.");
  assert.equal(depositSentence({ ...percent, deposit_kind: "zadatek" }, 9600), "Rezerwację potwierdza zadatek: 96 zł.");
  assert.equal(depositSentence({ ...chosen, deposit_kind: "zaliczka" }), "Przy części rezerwacji prosimy o zaliczkę.");
  assert.deepEqual([depositSentence(off), depositSentence(null), depositSentence({ ...percent, deposit_kind: "zaliczka" }, null)], ["", "", ""], "bez zaliczki nic nie mówimy");
});
