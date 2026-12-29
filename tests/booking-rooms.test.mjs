import test from "node:test";
import assert from "node:assert/strict";
import { cardChoice, cardOffers, chosenCard, chosenItem, guestCard, guestUnits, inCardOrder, nextNumber, NO_GUEST, numberInName, numbersText, roomCards, roomLabel, roomTag, sameCard, stayPrice, unitText } from "../src/lib/booking/rooms.mjs";
import { stayCalendar, stayRooms } from "../src/lib/booking/slots.mjs";
import { roomRows, weekendRows } from "../src/lib/booking/share.mjs";
import { parseQuickEntry } from "../src/lib/booking/quick-entry.mjs";
import { addDays, atWarsaw } from "../src/lib/booking/time.mjs";

const room = (id, name, number = "", twin = null, extra = {}) => ({ id, name, room_number: number, twin_of: twin, kind: "room", capacity: 2, price_gr: 20000, is_active: true, online: true, ...extra });
// Folwark: domek i trzy takie same pokoje, wpisane nie po kolei.
const ROOMS = [room("domek", "Domek", "", null, { capacity: 4, price_gr: 45000 }), room("a", "Pokój dwuosobowy", "4"), room("b", "Pokój dwuosobowy", "12", "a"), room("c", "Pokój dwuosobowy", "3", "a")];
const SETTINGS = { checkin_time: "15:00", checkout_time: "11:00", min_nights: 1, horizon_days: 365, lead_time_min: 0 };
const stay = (from, to, id) => ({ id: `${from}-${id}`, kind: "stay", status: "booked", service_id: null, resource_id: id, people: 2, starts_at: atWarsaw(from, 900).toISOString(), ends_at: atWarsaw(to, 660).toISOString() });
const offers = (arrival, departure, visits) => cardOffers(stayRooms({ arrival, departure, people: 2, rooms: ROOMS, visits, settings: SETTINGS, onlineOnly: true }), ROOMS);

test("właściciel widzi numer, a pokój z nazwą zamiast numeru zostaje przy nazwie", () => {
  assert.equal(roomTag("4"), "nr 4"); assert.equal(roomTag("poddasze"), "poddasze"); assert.equal(roomTag(""), "");
  assert.equal(roomLabel("Pokój dwuosobowy", "4"), "Pokój dwuosobowy, nr 4"); assert.equal(roomLabel("Domek", ""), "Domek");
});

test("takie same pokoje to jedna karta, a w kalendarzu stoją obok siebie po kolei numerami", () => {
  assert.deepEqual(roomCards(ROOMS).map(card => [card.id, card.rooms.map(item => item.room_number)]), [["domek", [""]], ["a", ["3", "4", "12"]]]);
  assert.deepEqual(inCardOrder(ROOMS).map(item => item.id), ["domek", "c", "a", "b"]);
  assert.deepEqual(sameCard(ROOMS, "c").map(item => item.id).sort(), ["a", "b", "c"]);
  assert.equal(numbersText(roomCards(ROOMS)[1].rooms), "nr 3, 4, 12");
});

test("podpowiedzi numerów: z nazwy pokoju i następny wolny", () => {
  assert.equal(numberInName("Pokój nr 4"), "4"); assert.equal(numberInName("Pokój 12A"), "12A"); assert.equal(numberInName("Pokój dwuosobowy"), "");
  assert.equal(nextNumber(["3", "4"]), "5"); assert.equal(nextNumber(["poddasze"]), "1"); assert.equal(nextNumber(["2", "3", "4a"]), "5");
});

test("gość widzi jeden pokój, dopóki choć jeden z takich samych jest wolny przez cały pobyt", () => {
  assert.deepEqual(offers("2027-07-05", "2027-07-08", []).map(offer => [offer.id, offer.roomIds.length, offer.totalGr]), [["a", 3, 60000], ["domek", 1, 135000]]);
  const two = [stay("2027-07-04", "2027-07-06", "a"), stay("2027-07-07", "2027-07-09", "c")];
  assert.deepEqual(offers("2027-07-05", "2027-07-08", two)[0].roomIds, ["b"]);
  // Każdy z trzech jest zajęty choć jedną noc, więc całego pobytu nie da się przyjąć bez przeprowadzki.
  assert.deepEqual(offers("2027-07-05", "2027-07-08", [...two, stay("2027-07-06", "2027-07-07", "b")]).map(offer => offer.id), ["domek"]);
  assert.equal(stayCalendar({ from: "2027-07-05", days: 1, people: 2, rooms: sameCard(ROOMS, "a"), visits: two, settings: SETTINGS, now: new Date("2027-07-01T10:00:00Z") })[0].free, 2);
});

test("gość trafia do pokoju, w którym zostaje najmniej pustych nocy", () => {
  // W pokoju c ktoś wyjeżdża w dniu przyjazdu: nowy pobyt domyka kalendarz, a dwa pozostałe zostają wolne.
  assert.equal(offers("2027-07-05", "2027-07-08", [stay("2027-07-02", "2027-07-05", "c"), stay("2027-07-01", "2027-07-02", "a")])[0].roomIds[0], "c");
  assert.equal(offers("2027-07-05", "2027-07-08", [stay("2027-07-08", "2027-07-10", "b")])[0].roomIds[0], "b");
});

test("„pierwszy wolny” wskazuje kartę, a nie konkretny pokój", () => {
  assert.equal(chosenCard(cardChoice("a")), "a"); assert.equal(chosenCard("a"), null); assert.equal(chosenCard("auto"), null); assert.equal(chosenCard(null), null);
  assert.equal(chosenItem(ROOMS, cardChoice("a")).name, "Pokój dwuosobowy"); assert.equal(chosenItem(ROOMS, "b").room_number, "12"); assert.equal(chosenItem(ROOMS, "auto"), undefined);
});

test("szybki wpis rozumie numer pokoju, nazwę karty i godzinę przyjazdu", () => {
  const read = text => parseQuickEntry(text, { today: "2027-07-01", services: [], resources: ROOMS });
  const byNumber = read("Kowalscy 5-8.07 nr 12 o 18 600 100 200");
  assert.deepEqual([byNumber.resourceId, byNumber.minutes, byNumber.name, byNumber.day, byNumber.endDay], ["b", 1080, "Kowalscy", "2027-07-05", "2027-07-08"]);
  assert.equal(read("Kowalscy 5-8.07 pokój 3").resourceId, "c");
  assert.equal(read("Kowalscy 5-8.07 pokój dwuosobowy").resourceId, cardChoice("a"));
  assert.equal(read("Kowalscy 5-8.07 domek").resourceId, "domek");
});

test("wolne terminy do wysłania pokazują jedną pozycję na takie same pokoje", () => {
  const free = days => days.map((rooms, index) => ({ day: addDays("2027-07-08", index), free: rooms.length, arrival: rooms.length > 0, rooms }));
  const plan = free([["a", "domek"], ["a", "c"], ["c"], ["b", "c"], []]);
  assert.deepEqual(roomRows(plan, ROOMS, 1).map(row => row.title), ["Domek", "Pokój dwuosobowy"]);
  assert.deepEqual(weekendRows(plan, ROOMS).map(row => row.items.map(item => item.label)), [["Pokój dwuosobowy"]]);
});

// Goście pytają, który pokój jest na zdjęciu i dokąd ma widok.
const DESCRIBED = ROOMS.map(item => ({ ...item, room_note: { a: "widok na staw", c: "widok na las" }[item.id] || "" }));
const PHOTOS = [{ id: "p1", width: 1600, height: 1200, caption: "" }, { id: "p2", width: 1600, height: 1200, caption: "", room_id: "a" }, { id: "p3", width: 1600, height: 1200, caption: "", room_id: "b" }];

test("gość widzi numery takich samych pokoi dopiero, gdy właściciel napisze, czym się różnią", () => {
  assert.deepEqual(guestUnits({ photos: [] }, sameCard(ROOMS.map(item => ({ ...item, room_note: "" })), "a")), []);
  assert.deepEqual(guestUnits({ photos: [] }, sameCard(DESCRIBED, "a")), [
    { id: "c", tag: "nr 3", note: "widok na las" }, { id: "a", tag: "nr 4", note: "widok na staw" }, { id: "b", tag: "nr 12", note: "" },
  ], "po kolei numerami, także pokój bez opisu");
  assert.deepEqual(guestUnits({ photos: [{ ...PHOTOS[0], room_id: "domek" }] }, sameCard(DESCRIBED, "domek")), [], "jeden domek nie potrzebuje numeru");
  assert.equal(unitText({ tag: "nr 4", note: "widok na staw" }), "nr 4: widok na staw");
  assert.equal(unitText({ tag: "nr 12", note: "" }), "nr 12");
});

test("zdjęcie konkretnego pokoju jest podpisane jego numerem i widokiem", () => {
  const plain = ROOMS.map(item => ({ ...item, room_note: "" })), card = { id: "a", photos: PHOTOS, pick_room: true };
  const { photos, units, pick } = guestCard(card, DESCRIBED);
  assert.deepEqual(photos.map(photo => [photo.unit, photo.caption]), [[undefined, ""], ["a", "nr 4: widok na staw"], ["b", "nr 12"]]);
  assert.ok(photos.every(photo => !("room_id" in photo)), "gość nie dostaje pól z panelu właściciela");
  assert.equal(units.length, 3);
  assert.equal(pick, true);
  assert.equal(guestCard({ ...card, pick_room: false }, DESCRIBED).pick, false, "właściciel sam przydziela pokoje");
  assert.equal(guestCard(card, plain).units.length, 3, "samo podpisane zdjęcie wystarczy, żeby pokazać numery");
  assert.deepEqual(guestCard({ ...card, photos: PHOTOS.slice(0, 1) }, plain), { photos: [PHOTOS[0]], units: [], pick: false }, "bez opisów wszystko jest jak dawniej");
});

test("pobyt wpisany ręcznie kosztuje tyle samo, co zarezerwowany przez gościa", () => {
  const [online] = offers("2027-07-05", "2027-07-08", []).filter(item => item.id === "a");
  assert.equal(stayPrice(ROOMS[1], 3), 60000);
  assert.equal(stayPrice(ROOMS[1], 3), online.totalGr);
  assert.equal(stayPrice({ price_gr: null }, 3), null, "bez stawki nie zgadujemy");
  assert.equal(stayPrice(ROOMS[1], 0), null);
  assert.equal(stayPrice(undefined, 2), null);
  assert.match(NO_GUEST, /imię i nazwisko/);
});
