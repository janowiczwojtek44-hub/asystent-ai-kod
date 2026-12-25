import test from "node:test";
import assert from "node:assert/strict";
import { arrivalChoices, arrivalPhone, arrivalTimes, arrivesAt, askedFields, byArrival, canChangeArrival, openTimes } from "../src/lib/booking/arrival.mjs";
import { briefEmail, clientEmail, clientSms, ownerEmail } from "../src/lib/booking/messages.mjs";
import { daySummary, nextEvents, visitMatters } from "../src/lib/today/day.mjs";
import { atWarsaw } from "../src/lib/booking/time.mjs";
import { wordsFor } from "../src/lib/trades/presets.mjs";

const ASK = { ask_arrival: true, checkin_time: "15:00:00", arrival_until: "18:00:00" }, DAY = "2027-07-05";
const at = (day, hours, minutes = 0) => atWarsaw(day, hours * 60 + minutes);
const booking = (extra = {}) => ({ kind: "stay", status: "booked", startsAt: at(DAY, 15).toISOString(), endsAt: at("2027-07-08", 11).toISOString(), arrival: "18:30", ...extra });

test("godziny do wyboru: co pół godziny od zameldowania do ustawionej godziny", () => {
  assert.deepEqual(arrivalTimes(ASK), ["15:00", "15:30", "16:00", "16:30", "17:00", "17:30", "18:00"]);
  assert.deepEqual(arrivalTimes({ checkin_time: "16:00", arrival_until: "14:00" }), ["16:00"], "najpóźniejsza godzina nie bywa wcześniejsza niż zameldowanie");
});

test("w dniu przyjazdu zostają tylko godziny przed nami, a późna rezerwacja dostaje najbliższą", () => {
  const times = arrivalTimes(ASK);
  assert.deepEqual(openTimes(times, DAY, at("2027-07-04", 17)), times);
  assert.deepEqual(openTimes(times, DAY, at(DAY, 17, 10)), ["17:30", "18:00"]);
  assert.deepEqual(openTimes(times, DAY, at(DAY, 19, 10)), ["19:30"]);
  assert.deepEqual(openTimes(times, DAY, at(DAY, 23, 50)), ["23:30"]);
  assert.deepEqual(arrivalChoices(booking(), ASK, at(DAY, 16, 45)), ["17:00", "17:30", "18:00"]);
});

test("gość zmienia godzinę do końca dnia przyjazdu i tylko wtedy, gdy firma o nią pyta", () => {
  assert.equal(canChangeArrival(booking(), ASK, at(DAY, 20)), true, "doba już trwa, ale gość może być w drodze");
  assert.equal(canChangeArrival(booking(), ASK, at("2027-07-06", 8)), false);
  assert.equal(canChangeArrival(booking({ status: "cancelled" }), ASK, at(DAY, 10)), false);
  assert.equal(canChangeArrival(booking(), { ...ASK, ask_arrival: false }, at(DAY, 10)), false);
  assert.equal(canChangeArrival(booking({ kind: "visit" }), ASK, at(DAY, 10)), false);
});

test("telefon na dzień przyjazdu: osobny numer albo numer firmy", () => {
  assert.equal(arrivalPhone({ arrival_phone: "+48600100200" }, { phone: "+48500500500" }), "600 100 200");
  assert.equal(arrivalPhone({ arrival_phone: "" }, { phone: "+48 500 500 500" }), "500 500 500");
  assert.equal(arrivalPhone(null, null), "");
});

test("kolejność przyjazdów i początek w kalendarzu", () => {
  const late = booking({ arrival: "20:00" }), early = booking({ arrival: "15:30", startsAt: at(DAY, 16).toISOString() }), unknown = booking({ arrival: null });
  assert.deepEqual([unknown, late, early].sort(byArrival), [early, late, unknown]);
  assert.equal(arrivesAt(late), at(DAY, 20).toISOString()); assert.equal(arrivesAt(unknown), unknown.startsAt);
});

test("gotowe pytanie branży o godzinę znika, gdy pytamy o nią przy każdym pobycie", () => {
  const fields = [{ key: "przyjazd" }, { key: "zwierzeta" }];
  assert.deepEqual(askedFields(fields, true), [{ key: "zwierzeta" }]); assert.deepEqual(askedFields(fields, false), fields);
});

const NOW = at("2027-07-01", 10);
const message = (visit = {}, settings = {}) => ({
  visit: { kind: "stay", status: "booked", title: "Pokój dwuosobowy", startsAt: at(DAY, 15).toISOString(), endsAt: at("2027-07-08", 11).toISOString(), people: 2, priceGr: 60000, clientName: "Jan Nowak", place: null, roomNumber: "4", arrival: "18:30", ...visit },
  settings: { trade: "noclegi", slug: "folwark", cancelWindowH: 24, signature: "", askArrival: true, arrivalPhone: "+48600100200", ...settings }, business: { name: "Folwark", phone: "+48500500500" },
});
const LINK = { now: NOW, visitUrl: "https://link", bookingUrl: "https://link" };

test("potwierdzenie podaje godzinę i numer na zmiany, ale nigdy numeru pokoju", () => {
  for (const type of ["confirm", "arrival", "remind_day", "paid", "received"]) {
    const { subject, body } = clientEmail(type, message(), LINK);
    assert.match(body, /około 18:30/, type); assert.match(body, /zadzwoń: 600 100 200/, type);
    assert.doesNotMatch(`${subject}\n${body}`, /nr 4/, type);
  }
  assert.match(clientEmail("arrival", message(), LINK).subject, /przyjazd 5 lipca, około 18:30/);
  assert.match(clientEmail("remind_day", message({ arrival: null }), LINK).body, /Podaj nam jeszcze godzinę przyjazdu/);
});

test("bez włączonej opcji wiadomości nie wspominają o godzinie", () => {
  const off = message({ arrival: null }, { askArrival: false, arrivalPhone: "" });
  for (const type of ["confirm", "remind_day", "received"]) assert.doesNotMatch(clientEmail(type, off, LINK).body, /Godzina przyjazdu|innej porze|O której/, type);
  assert.doesNotMatch(clientSms("remind", off, LINK), /około|godzin/);
});

test("zaliczka: godzina i telefon są już w pierwszej wiadomości", () => {
  const data = { ...message({ id: "7f1ccca5-3f4d-4d6e-8f2a-111111111111", status: "pending" }), deposit: { gr: 18000, kind: "zaliczka", askedAt: NOW.toISOString(), dueOn: "2027-07-03", sentAt: null, paidAt: null, settledAt: null, kept: false } };
  assert.match(clientEmail("deposit", data, LINK).body, /około 18:30[\s\S]*Przyjedziesz o innej porze\? .*zadzwoń: 600 100 200/);
});

test("SMS: potwierdza godzinę albo o nią pyta", () => {
  assert.match(clientSms("arrival", message(), LINK), /^Folwark: zapisaliśmy przyjazd: .*około 18:30\. W razie zmiany zadzwoń: 600 100 200/);
  assert.match(clientSms("arrival", message({ arrival: null }), LINK), /o której przyjedziesz .*Wybierz godzinę: https:\/\/link/);
});

test("właściciel dostaje numer pokoju, godzinę i to, co się zmieniło", () => {
  const { subject, body } = ownerEmail("arrival", message(), { now: NOW, previousArrival: "16:00" });
  assert.match(subject, /^Godzina przyjazdu: około 18:30, .*nr 4$/); assert.match(body, /Będzie około 18:30, a nie o 16:00/); assert.match(body, /Pokój dwuosobowy, nr 4/);
  assert.match(ownerEmail("new", message({ arrival: null }), { now: NOW }).body, /Godzina przyjazdu: jeszcze nie podana/);
});

test("poranny plan: godzina, pokój i bez dawnej odpowiedzi z karty klienta", () => {
  const visit = { ...message().visit, clientPhone: "+48600600600", details: { przyjazd: "koło 14", zwierzeta: "pies" } };
  const { body } = briefEmail({ business: { name: "Folwark" }, visits: [visit], trade: "noclegi", fields: [{ key: "przyjazd", label: "Godzina przyjazdu" }, { key: "zwierzeta", label: "Zwierzęta" }], askArrival: true }, { now: at(DAY, 7) });
  assert.match(body, /Przyjazd około 18:30.*Jan Nowak.*nr 4/); assert.match(body, /pies/); assert.doesNotMatch(body, /koło 14/);
});

test("Start: kto i o której przyjedzie, a brak godziny to sprawa na dziś", () => {
  const base = { title: "Pokój dwuosobowy", people: 2, address: "", tone: 0, hasEmail: true, remindable: false, resource: "Pokój dwuosobowy", roomNumber: "4" };
  const visits = [{ ...booking(), ...base, id: "a", who: "Anna Nowak" }, { ...booking({ arrival: null }), ...base, id: "b", who: "Jan Kowal", roomNumber: "3" }];
  const settings = { trade: "noclegi", mode: "stays", online: true, remindDay: true, remindSoon: false, checkin: "15:00:00", checkout: "11:00:00", askArrival: true };
  const data = { settings, hours: null, rooms: 3, mailbox: true, visits, matters: [], earlier: 0, work: [] }, words = wordsFor("noclegi"), now = at(DAY, 9);
  assert.match(daySummary(data, now, words), /około 18:30/);
  const next = JSON.stringify(nextEvents(visits, now));
  assert.match(next, /nr 4/); assert.match(next, /18:30/);
  assert.ok(visitMatters(data, now, words).some(item => item.kind === "visits_arrival"));
  assert.ok(!visitMatters({ ...data, settings: { ...settings, askArrival: false } }, now, words).some(item => item.kind === "visits_arrival"));
});
