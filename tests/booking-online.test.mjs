import test from "node:test";
import assert from "node:assert/strict";
import { ANIA, bookingWorld, busy, COLOR, COTTAGE, CUT, FARM, HOME, KASIA, ROOM_4, ROOM_5, SALON, VISIT } from "./helpers-booking.mjs";

const { bookOnline, freeHours, planBooking } = await import("@/lib/booking/book-online");
const { findPublicPage } = await import("@/lib/booking/public");
const { bookingInput } = await import("@/lib/booking/public-input");

const visit = values => bookingInput.parse({ kind: "visit", serviceId: CUT, start: "2027-01-07T09:00:00.000Z", name: "Anna Nowak", phone: "600 100 300", email: "Anna@Example.com", ...values });
const stay = values => bookingInput.parse({ kind: "stay", roomId: ROOM_4, arrival: "2027-01-08", departure: "2027-01-10", time: "18:00", people: 2, name: "Jan Kowal", phone: "600100300", deposit: 15000, ...values });
const FROM_SITE = { origin: "instagram", requestHash: "skrot" };

test("rezerwacja z serwera: cena, koniec i lista osób pochodzą z ustawień firmy, nie od klienta", async () => {
  const { db, bookings } = bookingWorld(), open = await findPublicPage(db, "salon-ani");
  const result = await bookOnline(db, open, visit({ details: { dlugosc: "do ramion", tajne: "podrzucone" }, note: "Proszę cicho" }), FROM_SITE);
  assert.equal(result.ok, true); assert.equal(result.id, VISIT); assert.match(result.path, /^\/wizyta\/[A-Za-z0-9_-]{40,}$/); assert.equal(result.mail, true);
  const [{ target_organization_id: organizationId, booking }] = bookings();
  assert.equal(organizationId, SALON); assert.equal(booking.price_gr, 12000); assert.equal(booking.ends_at, "2027-01-07T10:00:00.000Z"); assert.deepEqual([...booking.candidates].sort(), [KASIA, ANIA].sort());
  assert.equal(booking.came_from, "instagram"); assert.equal(booking.by_assistant, false); assert.equal(booking.request_hash, "skrot"); assert.equal(booking.email, "anna@example.com"); assert.equal(booking.phone, "+48600100300");
  assert.equal(booking.client_note, "Długość włosów: do ramion\nProszę cicho"); assert.deepEqual(booking.details, { dlugosc: "do ramion" }, "pole, o które firma nie pyta online, odpada");
  assert.deepEqual(globalThis.mails.sent, [["client", VISIT, "confirm"], ["owner", VISIT, "new"]]);
});

test("nieznane źródło nie zatrzymuje rezerwacji", async () => {
  const { db, bookings } = bookingWorld(), open = await findPublicPage(db, "salon-ani"), input = visit({ origin: "podejrzane" });
  assert.equal(input.origin, null);
  assert.equal((await bookOnline(db, open, input, { origin: input.origin, requestHash: "" })).ok, true); assert.equal(bookings()[0].booking.came_from, null);
});

test("zajęty, nieistniejący i zbyt bliski termin nie trafia do bazy", async () => {
  const { db, bookings } = bookingWorld(tables => tables.visits.push(busy("2027-01-07T09:00:00.000Z", "2027-01-07T10:00:00.000Z"), busy("2027-01-07T09:30:00.000Z", "2027-01-07T10:30:00.000Z", { resource_id: ANIA })));
  const open = await findPublicPage(db, "salon-ani");
  for (const start of ["2027-01-07T09:00:00.000Z", "2027-01-07T09:07:00.000Z", "2027-01-04T08:30:00.000Z", "2027-01-09T10:00:00.000Z", "2028-01-07T09:00:00.000Z"]) {
    const result = await bookOnline(db, open, visit({ start }), FROM_SITE);
    assert.deepEqual([result.ok, result.status, result.taken], [false, 409, true], start);
  }
  assert.equal(bookings().length, 0); assert.deepEqual(globalThis.mails.sent, []);
});

test("wybrana osoba: rezerwacja tylko u niej, a obca wartość nie wymusi nikogo", async () => {
  const { db, bookings } = bookingWorld(), open = await findPublicPage(db, "salon-ani");
  await bookOnline(db, open, visit({ resourceId: ANIA }), FROM_SITE); await bookOnline(db, open, visit({ resourceId: ROOM_4 }), FROM_SITE);
  assert.deepEqual(bookings()[0].booking.candidates, [ANIA]); assert.equal(bookings()[1].booking.candidates.length, 2);
});

test("klient godzi się na kwotę, którą widział: inna zaliczka zatrzymuje zapis i mówi, ile jest naprawdę", async () => {
  const { db, bookings } = bookingWorld(() => {}, { saved: { status: "pending", deposit: true } }), open = await findPublicPage(db, "salon-ani");
  for (const deposit of [null, 4900]) { const result = await bookOnline(db, open, visit({ serviceId: COLOR, deposit }), FROM_SITE); assert.deepEqual([result.ok, result.status, result.depositGr], [false, 409, 5000]); }
  assert.equal((await bookOnline(db, open, visit({ deposit: 100 }), FROM_SITE)).depositGr, null, "przy usłudze bez zaliczki żadna kwota nie przejdzie");
  assert.equal(bookings().length, 0);
  const result = await bookOnline(db, open, visit({ serviceId: COLOR, deposit: 5000 }), FROM_SITE);
  assert.deepEqual([result.ok, result.status, result.deposit, result.depositGr, result.dueOn], [true, "pending", true, 5000, "2027-01-06"]); assert.equal(bookings()[0].booking.deposit_due_on, "2027-01-06", "najpóźniej dzień przed wizytą");
  assert.deepEqual(globalThis.mails.sent[0], ["client", VISIT, "deposit"]);
});

test("kłopot z wiadomością nie cofa rezerwacji", async () => {
  const { db } = bookingWorld(), open = await findPublicPage(db, "salon-ani");
  globalThis.mails.client = async () => { throw new Error("poczta"); }; globalThis.mails.owner = async () => { throw new Error("poczta"); };
  const result = await bookOnline(db, open, visit(), FROM_SITE);
  assert.equal(result.ok, true); assert.equal(result.mail, false);
});

test("odmowa bazy i awaria to dwie różne odpowiedzi", async () => {
  const cases = [["slot_taken", 409, true], ["offline", 409, undefined], ["too_many", 429, undefined], ["too_many_active", 429, undefined], ["assistant_off", 409, undefined], ["cos_nowego", 400, undefined]];
  for (const [code, status, taken] of cases) {
    const { db } = bookingWorld(() => {}, { saved: { ok: false, id: undefined, code } }), result = await bookOnline(db, await findPublicPage(db, "salon-ani"), visit(), FROM_SITE);
    assert.deepEqual([result.ok, result.status, result.taken], [false, status, taken], code); assert.ok(result.error.length > 20); assert.deepEqual(globalThis.mails.sent, []);
  }
  const broken = bookingWorld(() => {}, { broken: ({ rpc }) => rpc === "book_visit_online" ? "network" : null });
  assert.equal((await bookOnline(broken.db, await findPublicPage(broken.db, "salon-ani"), visit(), FROM_SITE)).status, 503);
  const dark = bookingWorld(() => {}, { broken: ({ table }) => table === "visits" ? "network" : null });
  assert.equal((await bookOnline(dark.db, await findPublicPage(dark.db, "salon-ani"), visit(), FROM_SITE)).status, 503); assert.equal(dark.bookings().length, 0);
});

test("dojazd do klienta wymaga adresu, a formularz pobytu nie przejdzie w salonie", async () => {
  const { db } = bookingWorld(), open = await findPublicPage(db, "salon-ani");
  assert.match((await planBooking(db, open, visit({ serviceId: HOME }))).error, /adres/); assert.equal((await planBooking(db, open, visit({ serviceId: HOME, address: "ul. Krótka 1, Kraków" }))).ok, true);
  assert.equal((await planBooking(db, open, stay())).status, 400);
});

test("nocleg: cena za cały pobyt, godzina przyjazdu i konkretny pokój", async () => {
  const { db, bookings } = bookingWorld(), open = await findPublicPage(db, "folwark");
  assert.equal(open.organizationId, FARM);
  const result = await bookOnline(db, open, stay({ unitId: ROOM_5 }), FROM_SITE);
  assert.equal(result.ok, true); assert.equal(result.depositGr, 15000);
  const { booking } = bookings()[0];
  assert.deepEqual([booking.price_gr, booking.arrival, booking.room_chosen, booking.candidates], [50000, "18:00", true, [ROOM_5]]); assert.equal(booking.starts_at, "2027-01-08T14:00:00.000Z");
  assert.equal((await planBooking(db, open, stay({ time: null }))).field, "time"); assert.equal((await planBooking(db, open, stay({ departure: "2027-01-09" }))).status, 400, "krótszy niż najkrótszy pobyt");
  assert.equal((await planBooking(db, open, stay({ unitId: COTTAGE }))).status, 409, "pokój z innej karty");
});

test("zajęty konkretny pokój: gość dowiaduje się, że inne są wolne", async () => {
  const taken = { organization_id: FARM, kind: "stay", service_id: null };
  const { db } = bookingWorld(tables => tables.visits.push(busy("2027-01-08T14:00:00.000Z", "2027-01-10T10:00:00.000Z", { ...taken, resource_id: ROOM_5 }))), open = await findPublicPage(db, "folwark");
  assert.equal((await planBooking(db, open, stay({ unitId: ROOM_5 }))).unit, true);
  const any = await planBooking(db, open, stay()); assert.equal(any.ok, true); assert.deepEqual(any.booking.candidates, [ROOM_4]);
});

test("wolne godziny: bez zajętych, a usługi spoza strony nie ma", async () => {
  const { db } = bookingWorld(tables => tables.visits.push(busy("2027-01-07T08:00:00.000Z", "2027-01-07T16:00:00.000Z"))), open = await findPublicPage(db, "salon-ani"), ask = { people: 1, from: "2027-01-07", days: 1 };
  assert.equal((await freeHours(db, open, { ...ask, serviceId: CUT, personId: KASIA }))[0].slots.length, 0);
  const [{ day, slots }] = await freeHours(db, open, { ...ask, serviceId: CUT, personId: ANIA });
  assert.equal(day, "2027-01-07"); assert.deepEqual(slots[0], { start: "2027-01-07T08:00:00.000Z", label: "9:00", left: 1 }, "klient nie dostaje identyfikatorów osób");
  assert.equal(await freeHours(db, open, { ...ask, serviceId: KASIA }), null);
});
