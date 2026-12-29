import assert from "node:assert/strict";
import test from "node:test";
import { depositState, waitsForDeposit } from "../src/lib/booking/deposit.mjs";
import { acceptVisit, askedDeposit, depositStep, moreTime, movedDueOn, restoreVisit } from "../src/lib/booking/deposit-steps.mjs";

const now = new Date("2026-12-23T12:00:00Z"), stamp = now.toISOString();
const settings = { deposit_kind: "zaliczka", deposit_days: 3, pay_account: "61109010140000071219812874", pay_blik: null };
const asked = { gr: 30000, kind: "zaliczka", askedAt: "2026-12-22T12:00:00Z", dueOn: "2026-12-25", sentAt: null, paidAt: null, settledAt: null, kept: false };
const visit = (change = {}, deposit = asked) => ({ status: "pending", startsAt: "2027-01-10T14:00:00Z", priceGr: 100000, deposit, cancelledBy: null, ...change });
/** Zmiana w kolumnach bazy nałożona na wizytę: sprawdzamy stan, a nie same pola. */
const after = (item, change) => ({
  ...item, status: change.status ?? item.status,
  deposit: "deposit_gr" in change && change.deposit_gr === null ? null : { ...(item.deposit || { gr: 0, kind: "zaliczka", askedAt: null, dueOn: null, sentAt: null, paidAt: null, settledAt: null, kept: false }),
    ...Object.fromEntries([["gr", "deposit_gr"], ["kind", "deposit_kind"], ["askedAt", "deposit_asked_at"], ["dueOn", "deposit_due_on"], ["sentAt", "deposit_sent_at"], ["paidAt", "deposit_paid_at"], ["settledAt", "deposit_settled_at"], ["kept", "deposit_kept"]].filter(([, column]) => column in change).map(([key, column]) => [key, change[column]])) },
});
const step = (name, item, options = {}) => depositStep(name, item, { settings, now, ...options });

test("potwierdzenie prośby o termin: bez zaliczki od razu w kalendarzu, z zaliczką najpierw prośba o wpłatę", () => {
  assert.deepEqual(acceptVisit(visit({}, null), settings, now), { change: { status: "booked", attention: null }, message: "accepted" });
  const planned = visit({}, { ...asked, askedAt: null, dueOn: null }), result = acceptVisit(planned, settings, now);
  assert.equal(result.message, "deposit");
  assert.equal(depositState(after(planned, result.change), now), "waiting");
  assert.equal(result.change.deposit_due_on, "2026-12-26");
  assert.equal(result.change.deposit_gr, 30000);
  assert.match(acceptVisit(visit(), settings, now).error, /czeka na zaliczkę/);
  assert.match(acceptVisit(visit({ status: "booked" }, null), settings, now).error, /nie czeka już/);
  assert.match(acceptVisit(planned, { ...settings, pay_account: null }, now).error, /numer konta/, "nie prosimy o wpłatę, gdy nie wiadomo dokąd");
});

test("wpłynęła: rezerwacja jest pewna, a klient dostaje wiadomość", () => {
  const paid = step("paid", visit());
  assert.deepEqual(paid, { change: { deposit_paid_at: stamp, status: "booked", attention: null }, message: "paid" });
  assert.equal(depositState(after(visit(), paid.change), now), "paid");
  assert.match(step("paid", visit({ status: "booked" }, { ...asked, paidAt: stamp })).error, /już zaznaczona/);
  assert.match(step("paid", visit({}, null)).error, /nie ma zaliczki/);
  const late = step("paid", visit({ status: "cancelled", cancelledBy: "deadline" }));
  assert.deepEqual(late, { change: { deposit_paid_at: stamp }, message: null }, "pieniądze dotarły po zwolnieniu terminu: odwołana zostaje odwołana");
  assert.equal(depositState(after(visit({ status: "cancelled" }), late.change), now), "refund");
  assert.equal(step("paid", visit({ startsAt: "2026-12-22T14:00:00Z" })).message, null, "po terminie nie piszemy już do klienta");
});

test("cofnięta wpłata wraca do czekania, a przy odwołanej po prostu znika", () => {
  const paid = visit({ status: "confirmed" }, { ...asked, paidAt: stamp }), back = step("unpaid", paid);
  assert.ok(waitsForDeposit(after(paid, back.change)));
  assert.equal(back.message, null);
  const early = visit({ status: "booked" }, { ...asked, askedAt: null, dueOn: null, paidAt: stamp });
  assert.ok(waitsForDeposit(after(early, step("unpaid", early).change)), "wpłata bez wcześniejszej prośby też wraca do czekania");
  assert.deepEqual(step("unpaid", visit({ status: "cancelled" }, { ...asked, paidAt: stamp })).change, { deposit_paid_at: null });
  assert.match(step("unpaid", visit({ status: "cancelled" }, { ...asked, paidAt: stamp, settledAt: stamp })).error, /rozliczenie/);
  assert.match(step("unpaid", visit()).error, /nie jest zaznaczona/);
});

test("bez zaliczki: rezerwacja jest pewna i nie zostaje po niej ślad", () => {
  const free = step("waive", visit());
  assert.equal(free.message, "accepted");
  assert.equal(after(visit(), free.change).deposit, null);
  assert.equal(free.change.status, "booked");
  assert.deepEqual(Object.entries(free.change).filter(([key, value]) => key.startsWith("deposit_") && value).length, 0);
  assert.match(step("waive", visit({ status: "booked" }, { ...asked, paidAt: stamp })).error, /Odśwież/);
});

test("prośba o zaliczkę przy rezerwacji z telefonu i zmiana kwoty", () => {
  const phone = visit({ status: "confirmed" }, null), result = step("ask", phone, { amountGr: 25000 });
  assert.equal(result.message, "deposit");
  assert.equal(depositState(after(phone, result.change), now), "waiting");
  assert.equal(result.change.confirmed_at, null);
  const changed = step("ask", visit({}, { ...asked, kind: "zadatek", sentAt: stamp }), { amountGr: 40000 });
  assert.deepEqual([changed.change.deposit_gr, changed.change.deposit_kind, changed.change.deposit_sent_at], [40000, "zadatek", null], "umówiony rodzaj wpłaty zostaje");
  assert.match(step("ask", phone, { amountGr: 100001 }).error, /większa niż cena/);
  assert.match(step("ask", phone, { amountGr: 50 }).error, /1 zł/);
  assert.match(step("ask", phone).error, /1 zł/);
  assert.match(step("ask", visit({ startsAt: "2026-12-22T14:00:00Z" }, null), { amountGr: 5000 }).error, /przed terminem/);
  assert.match(step("ask", visit({ status: "booked" }, { ...asked, paidAt: stamp }), { amountGr: 5000 }).error, /najpierw ją cofnij/);
  assert.match(step("ask", phone, { amountGr: 5000, settings: { ...settings, pay_account: null } }).error, /numer konta/);
  assert.equal(step("ask", phone, { amountGr: 5000, settings: { ...settings, pay_account: null, pay_blik: "+48600100200" } }).message, "deposit", "wystarczy sam BLIK");
});

test("przypomnienie: przed terminem tylko wiadomość, po terminie także więcej czasu", () => {
  assert.deepEqual(step("remind", visit()), { change: { deposit_remind_at: stamp }, message: "deposit_remind" });
  const late = visit({}, { ...asked, dueOn: "2026-12-21" }), result = step("remind", late);
  assert.equal(result.change.deposit_due_on, "2026-12-26");
  assert.equal(result.change.deposit_late_at, null, "po nowym terminie właściciel znowu dostanie znać");
  assert.equal(depositState(after(late, result.change), now), "waiting");
  assert.equal(moreTime(late, { ...settings, deposit_days: 14 }, now), "2026-12-26", "najwyżej trzy dodatkowe dni");
  assert.equal(moreTime(late, { ...settings, deposit_days: 0 }, now), "2026-12-24", "co najmniej jeden");
  assert.equal(moreTime({ ...late, startsAt: "2026-12-24T10:00:00Z" }, settings, now), "2026-12-23");
  assert.match(step("remind", visit({ status: "booked" }, null)).error, /nie czeka/);
});

test("rozliczenie po odwołaniu: zaliczkę oddajemy, zadatek można zatrzymać, pomyłkę cofnąć", () => {
  const refund = kind => visit({ status: "cancelled", cancelledBy: "client" }, { ...asked, kind, paidAt: stamp });
  assert.equal(depositState(after(refund("zaliczka"), step("returned", refund("zaliczka")).change), now), "returned");
  assert.match(step("kept", refund("zaliczka")).error, /tylko zadatek/);
  assert.equal(depositState(after(refund("zadatek_1x"), step("kept", refund("zadatek_1x")).change), now), "kept");
  const kept = after(refund("zadatek"), step("kept", refund("zadatek")).change);
  assert.equal(depositState(kept, now), "kept");
  assert.equal(depositState(after(kept, step("unsettled", kept).change), now), "refund");
  assert.match(step("returned", visit()).error, /rozliczać/);
  assert.match(step("unsettled", refund("zaliczka")).error, /rozliczona/);
});

test("przywrócona rezerwacja: wpłacone pieniądze zostają, oddane i niewpłacone trzeba wpłacić", () => {
  const cancelled = deposit => visit({ status: "cancelled", cancelledBy: "client" }, deposit), restored = deposit => after(cancelled(deposit), restoreVisit(cancelled(deposit), "booked", settings, now));
  assert.equal(depositState(restored({ ...asked, paidAt: stamp }), now), "paid");
  assert.equal(depositState(restored({ ...asked, paidAt: stamp, settledAt: stamp, kept: true }), now), "paid", "zatrzymany zadatek dalej jest u firmy");
  assert.equal(depositState(restored({ ...asked, paidAt: stamp, settledAt: stamp }), now), "waiting", "oddana zaliczka: czekamy na nową");
  assert.equal(depositState(restored({ ...asked, dueOn: "2026-12-20" }), now), "waiting");
  assert.equal(depositState(restored({ ...asked, askedAt: null, dueOn: null }), now), "planned", "odrzucona prośba wraca do potwierdzenia");
  assert.deepEqual(restoreVisit(cancelled(null), "booked", settings, now), { status: "booked", attention: null, cancelled_at: null, cancelled_by: null });
});

test("nowy termin wizyty przesuwa termin wpłaty tylko wtedy, gdy trzeba", () => {
  assert.equal(movedDueOn(visit(), "2027-01-20T10:00:00Z", now), "2026-12-25");
  assert.equal(movedDueOn(visit(), "2026-12-25T10:00:00Z", now), "2026-12-24");
  assert.equal(movedDueOn(visit(), "2026-12-23T18:00:00Z", now), "2026-12-23");
  assert.equal(movedDueOn(visit({ status: "booked" }, { ...asked, paidAt: stamp }), "2026-12-25T10:00:00Z", now), null);
  assert.equal(movedDueOn(visit({}, null), "2026-12-25T10:00:00Z", now), null);
});

test("prośba o wpłatę czyści ślady po poprzedniej", () => {
  const change = askedDeposit({ gr: 5000, kind: "zadatek", days: 1, startsAt: "2027-01-10T14:00:00Z" }, now);
  assert.deepEqual([change.status, change.deposit_sent_at, change.deposit_paid_at, change.deposit_settled_at, change.deposit_kept, change.deposit_remind_at, change.deposit_late_at, change.deposit_due_on], ["pending", null, null, null, false, null, null, "2026-12-24"]);
});
