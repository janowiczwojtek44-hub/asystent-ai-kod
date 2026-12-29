import assert from "node:assert/strict";
import test from "node:test";
import { cardLines, hourRows, rangeLabel, roomRows, shareText, weekendRows } from "../src/lib/booking/share.mjs";
import { stayCalendar } from "../src/lib/booking/slots.mjs";
import { addDays } from "../src/lib/booking/time.mjs";

const ROOMS = [{ id: "a", name: "Domek pod lasem" }, { id: "b", name: "Pokój dwuosobowy" }];
const nights = (from, plan) => plan.map((rooms, index) => ({ day: addDays(from, index), rooms: [...rooms] }));

test("godziny są rozłożone po całym dniu, a dni bez miejsc znikają", () => {
  const rows = hourRows([{ day: "2026-12-23", labels: ["9:00", "10:30", "13:00", "14:00", "15:00", "16:00"] }, { day: "2026-12-28", labels: [] }, { day: "2026-12-29", labels: ["12:00"] }], 3);
  assert.deepEqual(rows.map(row => [row.title, row.items.map(item => item.label), row.more]), [["śr. 23.12", ["9:00", "14:00", "16:00"], true], ["wt. 29.12", ["12:00"], false]]);
  assert.equal(shareText({ heading: "Wolne terminy", detail: "Strzyżenie damskie", rows, bookingUrl: "https://app.test/r/salon-zaneta", businessName: "Salon Żaneta" }),
    "Wolne terminy\nStrzyżenie damskie\n\nśr. 23.12: 9:00, 14:00, 16:00 i inne\nwt. 29.12: 12:00\n\nZapisz się w minutę: https://app.test/r/salon-zaneta\n\nSalon Żaneta");
});

test("bez strony rezerwacji prosimy o telefon albo wiadomość", () => {
  assert.match(shareText({ heading: "Wolne terminy", rows: [], phone: "511 000 111" }), /wszystko jest już zajęte\.\n\nZadzwoń \(511 000 111\) albo napisz do nas\.$/);
  assert.match(shareText({ heading: "Wolne terminy", rows: [] }), /Napisz do nas, żeby się zapisać\.$/);
  assert.match(shareText({ heading: "Wolne weekendy", rows: [], reserve: "pobyt" }), /Napisz do nas, żeby zarezerwować\.$/);
  assert.match(shareText({ heading: "Wolne weekendy", rows: [], bookingUrl: "https://app.test/r/domki", reserve: "pobyt" }), /Zarezerwuj pobyt w minutę: https/);
});

test("podpis na grafice: sam link, a adres i telefon tylko na życzenie", () => {
  const link = { bookingUrl: "https://app.test/r/salon" };
  assert.deepEqual(cardLines(link), ["app.test/r/salon"]);
  assert.deepEqual(cardLines({ ...link, address: "Lipowa 1, Poznań", phone: "511 000 111" }), ["app.test/r/salon", "Lipowa 1, Poznań, 511 000 111"]);
  assert.deepEqual(cardLines({ phone: "511 000 111", address: "Lipowa 1, Poznań" }), ["Zapisy: 511 000 111", "Lipowa 1, Poznań"]);
  assert.deepEqual(cardLines({ reserve: "pobyt" }), ["Napisz do nas, żeby zarezerwować"]);
});

test("okres zapisany krótko, także na przełomie miesięcy", () => {
  assert.equal(rangeLabel("2026-12-27", "2026-12-30"), "27–30 grudnia");
  assert.equal(rangeLabel("2026-12-30", "2027-01-02"), "30 grudnia – 2 stycznia");
});

test("okresy pokoju kończą się w dniu wyjazdu i mieszczą najkrótszy pobyt", () => {
  // 27–29.12 wolne oba, 30.12 tylko b, 31.12 zajęte, 1.01 tylko a (jedna noc), 2.01 zajęte, od 3.01 oba.
  const plan = nights("2026-12-27", ["ab", "ab", "ab", "b", "", "a", "", "ab", "ab"]);
  const rows = roomRows(plan, ROOMS, 2);
  assert.deepEqual(rows.map(row => [row.title, row.items.map(item => item.label)]), [["Domek pod lasem", ["27–30 grudnia", "od 3 stycznia"]], ["Pokój dwuosobowy", ["27–31 grudnia", "od 3 stycznia"]]]);
  assert.deepEqual(roomRows(plan, ROOMS, 1)[0].items.map(item => item.label), ["27–30 grudnia", "1–2 stycznia", "od 3 stycznia"]);
  assert.equal(roomRows(plan, ROOMS, 1, 2)[0].more, true);
});

test("weekend jest wolny, gdy ten sam pokój jest wolny w piątek i w sobotę", () => {
  const plan = nights("2027-01-07", ["ab", "ab", "a", "ab", "ab", "ab", "ab", "", "ab", "ab"]);
  assert.deepEqual(weekendRows(plan, ROOMS).map(row => [row.title, row.items.map(item => item.label)]), [["8–10 stycznia", ["Domek pod lasem"]], ["15–17 stycznia", ["Domek pod lasem", "Pokój dwuosobowy"]]]);
});

test("właściciel widzi, które pokoje są wolne, a strona publiczna tylko ile", () => {
  const rooms = ROOMS.map(room => ({ ...room, kind: "room", is_active: true, capacity: 2, price_gr: null }));
  const options = { from: "2027-01-11", days: 2, rooms, visits: [{ kind: "stay", status: "booked", resource_id: "a", starts_at: "2027-01-11T14:00:00Z", ends_at: "2027-01-12T10:00:00Z" }], settings: { horizon_days: 365, min_nights: 1 }, now: new Date("2026-12-22T10:00:00Z") };
  assert.deepEqual(stayCalendar({ ...options, names: true }).map(night => night.rooms), [["b"], ["a", "b"]]);
  assert.equal("rooms" in stayCalendar(options)[0], false);
});
