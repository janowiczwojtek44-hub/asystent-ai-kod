// Zwolniony termin: komu i którą godzinę proponujemy, co się dzieje po kliknięciu i co widzi właściciel.
import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";
import { ANIA, bookingWorld, busy, COLOR, CUT, KASIA, SALON, VISIT } from "./helpers-booking.mjs";

stub("@/lib/supabase/service", "export const createServiceClient = () => globalThis.service;");
const { openingWords, pickSlot, recovered, recoveredText } = await import("@/lib/booking/openings.mjs");
const { clientEmail, ownerEmail } = await import("@/lib/booking/messages.mjs");
const { runVisitOpenings } = await import("@/lib/booking/openings-server");
const { visitUrl } = await import("@/lib/booking/server");
const { waitingFor, canOffer } = await import("@/lib/booking/view");
const { visitMatters } = await import("@/lib/today/day.mjs");
const { wordsFor } = await import("@/lib/trades/presets.mjs");
const { NextRequest } = await import("next/server.js");
const route = await import("@/app/api/public/visits/[token]/route");

const OPENING = "dddddddd-1111-4111-8111-111111111111", person = number => `eeeeeee${number}-1111-4111-8111-111111111111`;
// Wtorek 5 stycznia, 14:00–15:00 w Polsce, u Kasi.
const freed = { startsAt: "2027-01-05T13:00:00.000Z", endsAt: "2027-01-05T14:00:00.000Z" }, now = new Date("2027-01-04T08:00:00Z");
const candidate = (number, values = {}) => ({
  type: "offer", organization_id: SALON, visit_id: person(number), actor: "actor", channel: "gmail", to: `osoba${number}@example.com`, serviceId: CUT, resourceId: KASIA, people: 1,
  visit: { kind: "visit", status: "booked", title: "Strzyżenie damskie", startsAt: "2027-01-08T09:00:00Z", endsAt: "2027-01-08T10:00:00Z", priceGr: 12000 },
  settings: { trade: "fryzjer", slug: "salon-ani", cancelWindowH: 24, signature: "" }, business: { name: "Salon Ani", phone: "+48600100200" }, ...values,
});
/** Salon, w którym Kasia i Ania mają zajęte wszystko poza podanymi godzinami (czas polski). */
function salon(candidates, { free = [[14, 15]], opening = {}, saved = 1, change = () => {} } = {}) {
  const world = bookingWorld(tables => {
    const at = hour => `2027-01-05T${String(Math.floor(hour) - 1).padStart(2, "0")}:${hour % 1 ? "30" : "00"}:00+00:00`;
    for (const who of [KASIA, ANIA]) for (let hour = 9; hour < 17; hour += .5) if (who === ANIA || !free.some(([from, to]) => hour >= from && hour < to)) tables.visits.push(busy(at(hour), at(hour + .5), { id: `${who}-${hour}`, resource_id: who }));
    change(tables);
  });
  const sent = [], rpc = world.db.rpc;
  world.db.rpc = async (name, args) => {
    if (name === "claim_visit_opening") return { data: { id: OPENING, organizationId: SALON, operator: null, ...freed, ...opening, candidates }, error: null };
    if (name === "send_visit_offers") { sent.push(args); return { data: saved, error: null }; }
    return rpc(name, args);
  };
  return { ...world, sent };
}
const offers = world => world.sent[0].offers.map(item => [item.visit_id.slice(7, 8), item.starts_at.slice(11, 16), item.ends_at.slice(11, 16)]);

test("the offered hour touches the freed one and starts as close to it as possible", () => {
  const slot = (start, end) => ({ start: `2027-01-05T${start}:00.000Z`, end: `2027-01-05T${end}:00.000Z` }), pick = slots => pickSlot(slots, freed)?.start.slice(11, 16);
  assert.equal(pick([slot("12:00", "13:00"), slot("13:00", "14:00"), slot("13:30", "14:30")]), "13:00");
  assert.equal(pick([slot("12:30", "14:00"), slot("13:30", "15:00")]), "12:30", "przy tej samej odległości wcześniejsza");
  assert.equal(pick([slot("12:00", "13:00"), slot("14:00", "15:00")]), undefined, "te godziny były wolne i bez odwołania");
  assert.equal(pick([]), undefined);
});

test("everybody gets an hour that fits their own service, and those it does not fit get nothing", async () => {
  const world = salon([candidate(1), candidate(2, { serviceId: COLOR }), candidate(3, { serviceId: "nie-ma-takiej" }), candidate(4, { to: null })]);
  assert.deepEqual(await runVisitOpenings(world.db, now), { offered: 1 });
  assert.equal(world.sent[0].target_opening_id, OPENING);
  assert.deepEqual(offers(world), [["1", "13:00", "14:00"]], "koloryzacja trwa dwie godziny, a wolna jest jedna");
  const wide = salon([candidate(1), candidate(2, { serviceId: COLOR })], { free: [[13, 15]] });
  await runVisitOpenings(wide.db, now);
  assert.deepEqual(offers(wide), [["1", "13:00", "14:00"], ["2", "12:00", "14:00"]], "gdy obok też jest wolne, zmieści się dłuższa usługa");
});

test("the same person is kept, and only a missing one can be replaced", async () => {
  const other = salon([candidate(1, { resourceId: ANIA })]);
  await runVisitOpenings(other.db, now);
  assert.deepEqual(offers(other), [], "kto chodzi do Ani, nie dostaje godziny u Kasi");
  const gone = salon([candidate(1, { resourceId: ANIA })], { change: tables => { tables.booking_resources[1].is_active = false; } });
  await runVisitOpenings(gone.db, now);
  assert.deepEqual(offers(gone), [["1", "13:00", "14:00"]]);
});

test("a slot that is taken again or too close is not offered to anybody, and the opening gets closed", async () => {
  const again = salon([candidate(1)], { free: [] });
  await runVisitOpenings(again.db, now);
  assert.deepEqual(again.sent[0].offers, []);
  const late = salon([candidate(1)]);
  await runVisitOpenings(late.db, new Date("2027-01-05T12:30:00Z"));
  assert.deepEqual(late.sent[0].offers, [], "firma przyjmuje najpóźniej godzinę przed");
  const alone = salon([]);
  assert.deepEqual(await runVisitOpenings(alone.db, now), { offered: 1 });
  assert.equal(alone.db.calls.length, 0, "bez chętnych nie czytamy kalendarza");
});

test("an e-mail without a working link never goes out", async () => {
  const key = process.env.OAUTH_TOKEN_ENCRYPTION_KEY, world = salon([candidate(1)]);
  try { process.env.OAUTH_TOKEN_ENCRYPTION_KEY = ""; await runVisitOpenings(world.db, now); } finally { process.env.OAUTH_TOKEN_ENCRYPTION_KEY = key; }
  assert.deepEqual(world.sent[0].offers, []);
});

test("nothing to do costs one question, and a silent database is an error, not an empty calendar", async () => {
  assert.equal(await runVisitOpenings({ rpc: async () => ({ data: null, error: null }) }, now), null);
  await assert.rejects(runVisitOpenings({ rpc: async () => ({ data: null, error: { code: "x" } }) }, now), /visit_openings_unavailable/);
  const world = salon([candidate(1)]), rpc = world.db.rpc;
  world.db.rpc = async (name, args) => name === "send_visit_offers" ? { data: null, error: { code: "x" } } : rpc(name, args);
  await assert.rejects(runVisitOpenings(world.db, now), /visit_offers_not_saved/);
});

test("the e-mail says what is free, what stays when nobody clicks, and has the link", () => {
  const email = clientEmail("offer", candidate(1), { now, visitUrl: "https://app.test/wizyta/abc", freeAt: freed.startsAt, freeTo: freed.endsAt });
  assert.equal(email.subject, "Salon Ani: zwolniło się jutro o 14:00, bierzesz?");
  assert.match(email.body, /wtorek, 5 stycznia[^\n]*, 14:00–15:00/); assert.match(email.body, /Kto pierwszy, ten ma:\nhttps:\/\/app\.test\/wizyta\/abc/);
  assert.match(email.body, /Teraz masz zapisane: [^\n]*8 stycznia, 10:00, Strzyżenie damskie\. Jeśli nowa godzina nie pasuje, nic nie rób\./);
  const data = { ...candidate(1), visit: { ...candidate(1).visit, ...freed, clientName: "Ola" } };
  const owner = ownerEmail("filled", data, { now, recoveredGr: 18000, previousStartsAt: "2027-01-08T09:00:00Z" });
  assert.equal(owner.subject, "Luka zapełniona: jutro o 14:00, Strzyżenie damskie"); assert.match(owner.body, /Odzyskane: 180 zł\./); assert.match(owner.body, /Klient: Ola/); assert.match(owner.body, /Poprzednio: /);
  assert.doesNotMatch(ownerEmail("filled", data, { now }).body, /Odzyskane/, "przy łańcuszku przesunięć nie liczymy tej samej straty drugi raz");
});

// ------------------------------------------------------------ kliknięcie klienta
async function click(body, { offer = {}, visit = {}, taken = { ok: true, status: "booked", recovered_gr: 12000 }, free, change } = {}) {
  const world = salon([], { free, change: tables => {
    tables.visits.push({ id: VISIT, organization_id: SALON, kind: "visit", status: "booked", title: "Strzyżenie damskie", service_id: CUT, resource_id: KASIA, people: 1, starts_at: "2027-01-08T09:00:00+00:00", ends_at: "2027-01-08T10:00:00+00:00", contact_name: "Ola", contact_email: "ola@example.com", ...visit });
    tables.visit_offers = [{ opening_id: OPENING, visit_id: VISIT, starts_at: freed.startsAt, answer: null, ...offer }];
    change?.(tables);
  } });
  const asked = [], rpc = world.db.rpc;
  world.db.rpc = async (name, args) => { if (name !== "take_visit_offer") return rpc(name, args); asked.push(args); return { data: taken, error: taken ? null : { code: "x" } }; };
  globalThis.service = world.db;
  const token = visitUrl(VISIT).split("/").at(-1);
  const response = await route.POST(new NextRequest(`https://app.test/api/public/visits/${token}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", origin: "https://app.test" } }), { params: Promise.resolve({ token }) });
  return { ...await response.json(), status: response.status, asked, offer: world.tables.visit_offers[0], sent: globalThis.mails.sent };
}
const take = { action: "take", opening: OPENING };

test("one click takes the offered hour, and the owner hears about it once", async () => {
  const done = await click(take);
  assert.deepEqual([done.status, done.ok], [200, true]);
  assert.deepEqual(done.asked, [{ target_visit_id: VISIT, target_opening_id: OPENING, candidates: [KASIA] }]);
  assert.deepEqual(done.sent, [["owner", VISIT, "filled"]]);
  const twice = await click(take, { offer: { answer: "taken" }, taken: { ok: true, repeated: true } });
  assert.deepEqual([twice.status, twice.sent], [200, []], "drugie kliknięcie to nie błąd i nie drugi e-mail");
});

test("whoever is late keeps the old visit and is told so", async () => {
  const lost = await click(take, { taken: { ok: false, code: "gone" } });
  assert.deepEqual([lost.status, lost.gone, lost.sent], [409, true, []]); assert.match(lost.error, /Ktoś był szybszy.*Twój termin zostaje bez zmian/);
  const full = await click(take, { free: [] });
  assert.deepEqual([full.status, full.gone, full.asked, full.offer.answer], [409, true, [], "gone"], "termin zajęty ręcznie w kalendarzu");
  const stranger = await click(take, { change: tables => { tables.visit_offers = []; } });
  assert.deepEqual([stranger.status, stranger.asked], [409, []], "bez propozycji nie ma czego brać");
  assert.equal((await click(take, { taken: null })).status, 503);
});

test("the firm offered it itself, so the usual deadline for changes does not matter", async () => {
  const visit = { starts_at: "2027-01-05T15:00:00+00:00", ends_at: "2027-01-05T16:00:00+00:00" }, change = tables => { tables.booking_settings[0].cancel_window_h = 48; };
  assert.equal((await click(take, { visit, change })).status, 200);
  assert.equal((await click({ action: "move", start: freed.startsAt }, { visit, change })).status, 409, "zwykła zmiana jest już zamknięta");
});

test("no thanks closes the offer and changes nothing else", async () => {
  const no = await click({ action: "decline", opening: OPENING });
  assert.deepEqual([no.status, no.offer.answer, no.asked, no.sent], [200, "declined", [], []]);
  assert.equal((await click({ action: "decline", opening: OPENING }, { offer: { answer: "gone" } })).status, 409);
  assert.equal((await click({ action: "take", opening: "nie-numer" })).status, 400);
});

// ------------------------------------------------------------ właściciel
test("the owner reads what happens with the slot in one sentence", () => {
  assert.equal(openingWords(null), "");
  assert.match(openingWords({ status: "new", offered: 0 }), /Za chwilę zaproponujemy/);
  assert.match(openingWords({ status: "offered", offered: 1 }), /ten termin 1 osobie\./); assert.match(openingWords({ status: "offered", offered: 3 }), /3 osobom\. Kto pierwszy/);
  assert.equal(openingWords({ status: "taken", offered: 3, takenBy: "Ola" }), "Ten termin wzięła już inna osoba: Ola.");
  assert.match(openingWords({ status: "closed", offered: 2 }), /Nikt nie wziął/); assert.match(openingWords({ status: "closed", offered: 0 }), /nie było komu/);
});

test("recovered money counts today's filled cancellations only", () => {
  const row = values => ({ status: "taken", cause: "cancelled", takenAt: "2027-01-04T12:00:00Z", recoveredGr: 18000, ...values }), sum = (...rows) => recovered(rows, "2027-01-04");
  assert.deepEqual(sum(row(), row({ recoveredGr: null }), row({ cause: "moved", recoveredGr: null }), row({ status: "offered", takenAt: null }), row({ takenAt: "2027-01-03T12:00:00Z" })), { count: 2, gr: 18000 });
  assert.equal(recoveredText(sum()), "");
  assert.equal(recoveredText(sum(row())), "Odzyskane dziś: 180 zł. Miejsce po odwołanej wizycie zajęła inna osoba.");
  assert.match(recoveredText(sum(row(), row())), /^Odzyskane dziś: 360 zł\. Zapełniły się 2 miejsca/); assert.match(recoveredText({ count: 5, gr: 0 }), /^Zapełniło się 5 miejsc/);
});

test("the start screen follows the slot from the cancellation to the new person", () => {
  const settings = { trade: "fryzjer", mode: "visits", online: true, remindDay: false, remindSoon: false }, words = wordsFor("fryzjer");
  const gone = { id: "a", kind: "visit", status: "cancelled", attention: "cancelled", cancelledBy: "client", title: "Strzyżenie", startsAt: freed.startsAt, who: "Ewa", since: null };
  const opening = values => ({ visitId: "a", takenVisitId: null, cause: "cancelled", status: "offered", offered: 3, takenBy: null, takenAt: null, recoveredGr: null, ...values });
  const say = (matters, openings) => visitMatters({ settings, matters, earlier: 4, openings }, now, words)[0];
  assert.match(say([gone], []).detail, /4 osoby chcą przyjść wcześniej/);
  assert.match(say([gone], [opening()]).detail, /Zaproponowaliśmy ten termin 3 osobom/);
  const moved = say([{ ...gone, id: "b", status: "booked", attention: "moved", cancelledBy: null, who: "Ola" }], [opening({ status: "taken", takenVisitId: "b", recoveredGr: 18000 })]);
  assert.equal(moved.title, "Luka zapełniona: Ola"); assert.match(moved.detail, /Bierze wolny termin jutro o 14:00\. Odzyskane 180 zł\./);
});

test("in the calendar only later visits wait, and only those who want e-mails get them", () => {
  const visit = (id, startsAt, values = {}) => ({ id, startsAt, email: "a@example.com", client: null, ...values }), slot = visit("x", freed.startsAt);
  const queue = [visit("1", "2027-01-04T09:00:00.000Z"), slot, visit("2", "2027-01-06T09:00:00.000Z"), visit("3", "2027-01-07T09:00:00.000Z", { client: { remindersOff: true } }), visit("4", "2027-01-08T09:00:00.000Z", { email: null })];
  assert.deepEqual(waitingFor(queue, slot).map(item => item.id), ["2", "3", "4"]); assert.deepEqual(waitingFor(queue, slot).filter(canOffer).map(item => item.id), ["2"]);
});
