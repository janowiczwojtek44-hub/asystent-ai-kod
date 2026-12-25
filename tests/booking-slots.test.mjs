import test from "node:test";
import assert from "node:assert/strict";
import { createSlotFinder, defaultHours, stayCalendar, stayRooms, workingWindow } from "../src/lib/booking/slots.mjs";
import { atWarsaw } from "../src/lib/booking/time.mjs";

const HOURS = [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, is_open: weekday <= 5, opens_at: "09:00:00", closes_at: "17:00:00" }));
const SETTINGS = { slot_step_min: 60, lead_time_min: 120, horizon_days: 30, buffer_min: 0, break_start: null, break_end: null, closed_on_holidays: true };
const CUT = { id: "cut", duration_min: 60, capacity: 1, resource_ids: [], fixed_times: [] };
const NOW = new Date("2026-12-22T08:00:00Z"); // wtorek, 9:00 w Polsce
const visit = (day, hour, minutes, extra = {}) => ({ id: `${day}-${hour}-${extra.resource_id || ""}-${extra.id || ""}`, kind: "visit", status: "booked", service_id: "cut", resource_id: null, people: null,
  starts_at: atWarsaw(day, hour * 60).toISOString(), ends_at: atWarsaw(day, hour * 60 + minutes).toISOString(), ...extra });
const finder = (extra = {}) => createSlotFinder({ now: NOW, hours: HOURS, settings: SETTINGS, service: CUT, resources: [], visits: [], ...extra });
const labels = slots => slots.map(slot => slot.label);

test("one-person company: working hours, lead time and existing visits decide", () => {
  assert.deepEqual(labels(finder().day("2026-12-23")), ["9:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00"]);
  // Dziś najwcześniej za dwie godziny.
  assert.deepEqual(labels(finder().day("2026-12-22")), ["11:00", "12:00", "13:00", "14:00", "15:00", "16:00"]);
  assert.deepEqual(labels(finder({ visits: [visit("2026-12-23", 10, 90)] }).day("2026-12-23")), ["9:00", "12:00", "13:00", "14:00", "15:00", "16:00"]);
  // Odwołana wizyta i „nie przyszedł” nie zajmują terminu.
  assert.equal(finder({ visits: [visit("2026-12-23", 10, 60, { status: "cancelled" }), visit("2026-12-23", 11, 60, { status: "no_show" })] }).day("2026-12-23").length, 8);
});

test("closed days: weekend, holiday, past and too far ahead", () => {
  assert.deepEqual(finder().day("2026-12-26"), []);
  assert.deepEqual(finder().day("2026-12-24"), [], "Wigilia");
  assert.equal(finder({ settings: { ...SETTINGS, closed_on_holidays: false } }).day("2026-12-24").length, 8);
  assert.deepEqual(finder().day("2026-12-21"), []);
  assert.deepEqual(finder().day("2027-02-10"), []);
});

test("break and buffer between visits are respected", () => {
  const settings = { ...SETTINGS, break_start: "12:00", break_end: "13:00", buffer_min: 15 };
  assert.deepEqual(labels(finder({ settings, visits: [visit("2026-12-23", 10, 60)] }).day("2026-12-23")), ["13:00", "14:00", "15:00", "16:00"]);
});

test("a visit must fit before closing time", () => {
  assert.deepEqual(labels(finder({ service: { ...CUT, duration_min: 150 } }).day("2026-12-23")), ["9:00", "10:00", "11:00", "12:00", "13:00", "14:00"]);
});

test("with two people a time stays free until both are busy", () => {
  const resources = [{ id: "ania", kind: "person", capacity: 1, is_active: true, online: true, hours: null }, { id: "kasia", kind: "person", capacity: 1, is_active: true, online: true, hours: null }];
  const slots = finder({ resources, visits: [visit("2026-12-23", 10, 60, { resource_id: "ania" }), visit("2026-12-23", 12, 60, { resource_id: "ania" }), visit("2026-12-23", 12, 60, { resource_id: "kasia" })] }).day("2026-12-23");
  assert.deepEqual(labels(slots), ["9:00", "10:00", "11:00", "13:00", "14:00", "15:00", "16:00"]);
  assert.deepEqual(slots.find(slot => slot.label === "10:00").resourceIds, ["kasia"]);
  // Ania ma już dwie wizyty, Kasia jedną: nowa trafi do mniej zajętej.
  assert.equal(slots.find(slot => slot.label === "9:00").resourceIds[0], "kasia");
  // Wizyta bez przypisanej osoby zajmuje jedną z nich.
  assert.equal(finder({ resources, visits: [visit("2026-12-23", 10, 60), visit("2026-12-23", 10, 60, { resource_id: "ania" })] }).day("2026-12-23").some(slot => slot.label === "10:00"), false);
  // Wybrana osoba.
  assert.equal(finder({ resources, resourceId: "ania", visits: [visit("2026-12-23", 10, 60, { resource_id: "ania" })] }).day("2026-12-23").some(slot => slot.label === "10:00"), false);
});

test("own working hours of a person and services limited to chosen people", () => {
  const resources = [{ id: "ania", kind: "person", capacity: 1, is_active: true, online: true, hours: { 3: ["12:00", "20:00"], 4: null } }, { id: "kasia", kind: "person", capacity: 1, is_active: false, online: true, hours: null }];
  const own = finder({ resources });
  assert.deepEqual(labels(own.day("2026-12-23")), ["12:00", "13:00", "14:00", "15:00", "16:00", "17:00", "18:00", "19:00"]);
  assert.deepEqual(own.day("2026-12-31"), [], "w czwartki ta osoba nie pracuje");
  // Usługę robi tylko nieaktywna osoba, więc nie ma wolnych godzin.
  assert.deepEqual(finder({ resources, service: { ...CUT, resource_ids: ["kasia"] } }).day("2026-12-23"), []);
});

test("a visit without a person counts against those who are at work, not the whole team", () => {
  const resources = [{ id: "ania", kind: "person", capacity: 1, is_active: true, online: true, hours: { 3: ["12:00", "20:00"] } }, { id: "kasia", kind: "person", capacity: 1, is_active: true, online: true, hours: null }];
  const slots = finder({ resources, visits: [visit("2026-12-23", 9, 60), visit("2026-12-23", 13, 60)] });
  assert.equal(slots.day("2026-12-23").some(slot => slot.label === "9:00"), false, "o 9:00 pracuje tylko Kasia, a jedna wizyta już jest");
  assert.equal(slots.day("2026-12-23").some(slot => slot.label === "13:00"), true, "o 13:00 pracują obie");
  assert.deepEqual(slots.poolAt(atWarsaw("2026-12-23", 600).toISOString()), ["kasia"]);
  assert.deepEqual(slots.poolAt(atWarsaw("2026-12-23", 840).toISOString()).sort(), ["ania", "kasia"]);
});

test("time blocks close the whole company or one person", () => {
  const resources = [{ id: "ania", kind: "person", capacity: 1, is_active: true, online: true, hours: null }];
  const block = visit("2026-12-23", 9, 240, { kind: "block", service_id: null });
  assert.deepEqual(labels(finder({ resources, visits: [block] }).day("2026-12-23")), ["13:00", "14:00", "15:00", "16:00"]);
  assert.deepEqual(labels(finder({ visits: [block], settings: { ...SETTINGS, buffer_min: 30 } }).day("2026-12-23")), ["13:00", "14:00", "15:00", "16:00"], "przy blokadzie nie doliczamy przerwy");
});

test("busy time from Google takes one person out, not the whole team", () => {
  const busy = [{ start: atWarsaw("2026-12-23", 600).toISOString(), end: atWarsaw("2026-12-23", 660).toISOString() }];
  assert.equal(finder({ busy }).day("2026-12-23").some(slot => slot.label === "10:00"), false);
  const resources = ["a", "b"].map(id => ({ id, kind: "person", capacity: 1, is_active: true, online: true, hours: null }));
  assert.equal(finder({ busy, resources }).day("2026-12-23").some(slot => slot.label === "10:00"), true);
});

test("classes run at fixed hours and show how many places are left", () => {
  const yoga = { id: "yoga", duration_min: 60, capacity: 3, resource_ids: [], fixed_times: [{ weekday: 3, time: "18:00" }, { weekday: 5, time: "7:30" }] };
  const group = { service: yoga, visits: [visit("2026-12-23", 18, 60, { service_id: "yoga", people: 2 })] };
  assert.deepEqual(finder(group).day("2026-12-23").map(slot => [slot.label, slot.left]), [["18:00", 1]]);
  assert.deepEqual(finder({ ...group, people: 2 }).day("2026-12-23"), [], "dla dwóch osób brakuje miejsca");
  assert.deepEqual(finder({ service: yoga }).day("2026-12-30").map(slot => [slot.label, slot.left]), [["18:00", 3]]);
  assert.deepEqual(finder({ service: yoga }).day("2026-12-29"), []);
});

test("a table is picked by size, the smallest that fits first", () => {
  const resources = [{ id: "t6", kind: "station", capacity: 6, is_active: true, online: true, hours: null }, { id: "t2", kind: "station", capacity: 2, is_active: true, online: true, hours: null }, { id: "t4", kind: "station", capacity: 4, is_active: true, online: true, hours: null }];
  assert.deepEqual(finder({ resources, people: 3 }).day("2026-12-23")[0].resourceIds, ["t4", "t6"]);
  assert.deepEqual(finder({ resources, people: 9 }).day("2026-12-23"), []);
});

test("moving a visit ignores the visit itself", () => {
  const visits = [visit("2026-12-23", 10, 60, { id: "x" })];
  assert.equal(finder({ visits, ignoreVisitId: visits[0].id }).day("2026-12-23").some(slot => slot.label === "10:00"), true);
});

test("missing opening hours fall back to Monday–Friday 9–17", () => {
  assert.equal(defaultHours([]).filter(day => day.is_open).length, 5);
  assert.deepEqual(workingWindow("2026-12-23", { hours: defaultHours([]), settings: SETTINGS }), { from: 540, to: 1020 });
});

const ROOMS = [{ id: "domek", name: "Domek", kind: "room", capacity: 4, price_gr: 45000, is_active: true, online: true }, { id: "pokoj", name: "Pokój", kind: "room", capacity: 2, price_gr: 20000, is_active: true, online: true }];
const STAY = { ...SETTINGS, checkin_time: "15:00", checkout_time: "11:00", min_nights: 2, horizon_days: 365, lead_time_min: 0 };
const stay = (from, to, room) => ({ id: `${from}-${room}`, kind: "stay", status: "booked", service_id: null, resource_id: room, people: 2, starts_at: atWarsaw(from, 900).toISOString(), ends_at: atWarsaw(to, 660).toISOString() });

test("rooms: a guest can arrive on the day another one leaves", () => {
  const visits = [stay("2027-07-01", "2027-07-05", "domek")];
  assert.deepEqual(stayRooms({ arrival: "2027-07-05", departure: "2027-07-08", people: 2, rooms: ROOMS, visits, settings: STAY }).map(room => [room.id, room.nights, room.totalGr]), [["pokoj", 3, 60000], ["domek", 3, 135000]]);
  assert.deepEqual(stayRooms({ arrival: "2027-07-04", departure: "2027-07-08", people: 2, rooms: ROOMS, visits, settings: STAY }).map(room => room.id), ["pokoj"]);
  assert.deepEqual(stayRooms({ arrival: "2027-07-04", departure: "2027-07-08", people: 4, rooms: ROOMS, visits, settings: STAY }), []);
});

test("the arrival calendar needs the minimum number of nights in one room", () => {
  const visits = [stay("2027-07-03", "2027-07-05", "domek"), stay("2027-07-02", "2027-07-06", "pokoj")];
  const days = stayCalendar({ from: "2027-07-01", days: 7, people: 1, rooms: ROOMS, visits, settings: STAY, now: NOW });
  assert.deepEqual(days.map(day => [day.day.slice(8), day.arrival, day.free]), [["01", true, 2], ["02", false, 1], ["03", false, 0], ["04", false, 0], ["05", true, 1], ["06", true, 2], ["07", true, 2]]);
});
