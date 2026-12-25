// Zaliczki na ekranach właściciela: etykiety, lista spraw obok kalendarza i treść SMS-a.
import test from "node:test";
import assert from "node:assert/strict";
import "./helpers-alias.mjs";
import { wordsFor } from "../src/lib/trades/presets.mjs";
import { clientSms } from "../src/lib/booking/messages.mjs";

const { inboxGroups, messageData, needsLook, visitLabel, visitMark } = await import("@/lib/booking/view");
const now = new Date("2026-12-23T12:00:00Z"), words = wordsFor("noclegi");
const asked = { gr: 30000, kind: "zaliczka", askedAt: "2026-12-22T12:00:00Z", dueOn: "2026-12-25", sentAt: null, paidAt: null, settledAt: null, kept: false };
let counter = 0;
const visit = (change = {}, deposit = asked) => ({
  id: `v${++counter}`, kind: "stay", status: "pending", title: "Domek", startsAt: "2027-01-10T14:00:00.000Z", endsAt: "2027-01-12T10:00:00.000Z", people: 2, priceGr: 100000, address: "", note: "", clientNote: "", source: "online", seriesId: null, attention: null,
  wantsEarlier: false, confirmedAt: null, cancelledBy: null, remindedAt: null, serviceId: null, resourceId: null, who: "Anna", phone: "+48600100200", email: null, client: null, url: "https://app.test/wizyta/abc", deposit, ...change,
});

test("rezerwacja z zaliczką czeka na wpłatę, a nie na decyzję", () => {
  assert.equal(visitLabel(visit(), words), "czeka na zaliczkę");
  assert.equal(visitLabel(visit({}, { ...asked, kind: "zadatek" }), words), "czeka na zadatek");
  assert.equal(visitLabel(visit({}, { ...asked, askedAt: null, dueOn: null }), words), "do potwierdzenia", "zanim poprosimy o pieniądze, decyduje właściciel");
  assert.equal(visitLabel(visit({ status: "booked" }, { ...asked, paidAt: "2026-12-23T10:00:00Z" }), words), "zarezerwowany");
  assert.equal(visitMark(visit()), "cal-state is-deposit");
  assert.equal(visitMark(visit({}, null)), "cal-state is-pending");
});

test("lista spraw: decyzje osobno, zaliczki osobno, najpierw te, które czekają na właściciela", () => {
  const list = [
    visit({ who: "czeka" }), visit({ who: "czeka krócej" }, { ...asked, dueOn: "2026-12-24" }), visit({ who: "po terminie" }, { ...asked, dueOn: "2026-12-21" }), visit({ who: "zgłoszony" }, { ...asked, sentAt: "2026-12-23T10:00:00Z" }),
    visit({ who: "zwrot", status: "cancelled", endsAt: "2026-12-01T10:00:00.000Z" }, { ...asked, paidAt: "2026-11-20T10:00:00Z" }), visit({ who: "prośba" }, null), visit({ who: "prośba z zaliczką" }, { ...asked, askedAt: null, dueOn: null }),
    visit({ who: "przełożona", attention: "moved" }), visit({ who: "nowa", status: "booked", attention: "new" }, null), visit({ who: "dawna", status: "booked", attention: "new", endsAt: "2026-12-20T10:00:00.000Z" }, null),
  ];
  const { check, deposits, urgent } = inboxGroups(list, now), names = items => items.map(item => item.who);
  assert.deepEqual(names(check), ["prośba", "prośba z zaliczką", "przełożona", "nowa"]);
  assert.deepEqual(names(deposits), ["zgłoszony", "po terminie", "zwrot", "czeka krócej", "czeka", "przełożona"]);
  assert.equal(urgent, 7, "spokojne czekanie na wpłatę nie zawyża licznika");
  assert.equal(inboxGroups([visit({ attention: "new" })], now).urgent, 1, "nową rezerwację z zaliczką trzeba choć raz zobaczyć");
});

test("na liście zostaje to, co ma jeszcze coś do zrobienia", () => {
  assert.ok(needsLook(visit(), now));
  assert.ok(needsLook(visit({ status: "cancelled" }, { ...asked, paidAt: "2026-12-23T10:00:00Z" }), now), "pieniądze do oddania");
  assert.ok(!needsLook(visit({ status: "cancelled" }, { ...asked, paidAt: "2026-12-23T10:00:00Z", settledAt: "2026-12-23T11:00:00Z" }), now));
  assert.ok(!needsLook(visit({ status: "booked" }, { ...asked, paidAt: "2026-12-23T10:00:00Z" }), now));
  assert.ok(!needsLook(visit({ kind: "block", attention: "new" }, null), now));
});

test("SMS właściciela o wpłacie prowadzi na stronę rezerwacji", () => {
  const config = { settings: { trade: "noclegi", online_enabled: true, slug: "folwark", cancel_window_h: 12, signature: "", rules: "", deposit_terms: "", pay_account: "61109010140000071219812874", pay_blik: null, pay_name: "" }, services: [], resources: [], business: { name: "Folwark", address: "", phone: "", reviewUrl: "" } };
  const data = messageData(visit(), config);
  assert.deepEqual(data.pay, { account: "61109010140000071219812874", name: "Folwark", blik: null });
  assert.equal(messageData(visit({ status: "booked" }, { ...asked, paidAt: "2026-12-23T10:00:00Z" }), config).pay, null, "po wpłacie konta już nie podajemy");
  assert.match(clientSms("deposit", data, { now, visitUrl: "https://app.test/wizyta/abc" }), /prosimy o zaliczkę 300 zł do 25 grudnia\. Dane do wpłaty: https:\/\/app\.test\/wizyta\/abc/);
});
