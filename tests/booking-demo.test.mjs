import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { demoAfter, demoAnswers, demoConfig, demoDay, DEMO_TRADES } from "../src/lib/booking/demo.mjs";
import { photoSet } from "../src/lib/booking/showcase.mjs";
import { longestDay } from "../src/lib/booking/slots.mjs";
import { addDays, dayKey } from "../src/lib/booking/time.mjs";
import { TRADES } from "../src/lib/trades/presets.mjs";

const NOW = new Date("2026-05-12T20:00:00+02:00"), TODAY = dayKey(NOW);
const CONTACT = { name: "Karolina Maj", phone: "600 100 200", email: "karolina@example.com", address: "", note: "", details: {}, marketing: true, earlier: false };

test("każda branża ma przykładową firmę z cenami i wolnymi terminami", () => {
  assert.deepEqual([...DEMO_TRADES].sort(), TRADES.map(trade => trade.key).filter(key => key !== "inna").sort());
  for (const key of DEMO_TRADES) {
    const config = demoConfig(key, NOW), answers = demoAnswers(config, NOW);
    if (config.settings.mode === "stays") {
      assert.equal(config.resources.filter(room => !room.twin_of).length, TRADES.find(trade => trade.key === key).rooms.length);
      assert.ok(answers.nights({ from: TODAY, days: 60, people: 2 }).some(night => night.arrival), key);
      continue;
    }
    for (const service of config.services.filter(item => item.duration_min <= longestDay(config))) {
      const days = answers.days({ service: service.id, resource: "", people: 1, from: TODAY, days: 28 }), free = days.filter(day => day.slots.length).length;
      // Praca na cały dzień bywa zajęta przez tydzień, ale w cztery tygodnie coś musi się znaleźć.
      assert.ok(free >= (service.duration_min >= 300 ? 1 : 3), `${key}: ${service.name}, wolnych dni: ${free}`);
    }
  }
});

test("po rezerwacji właściciel widzi wizytę w dniu klienta, a wiadomości mają prawdziwe terminy", () => {
  const config = demoConfig("fryzjer", NOW), answers = demoAnswers(config, NOW), service = config.services[0];
  const day = answers.days({ service: service.id, resource: "", people: 1, from: addDays(TODAY, 3), days: 14 }).find(item => item.slots.length), start = day.slots[0].start;
  const after = demoAfter(config, { kind: "visit", serviceId: service.id, resourceId: null, start, people: 1, ...CONTACT }, NOW);
  assert.equal(after.calendar.filter(item => item.fresh).length, 1);
  assert.equal(after.calendar.find(item => item.fresh).who, "Karolina Maj");
  assert.deepEqual(after.calendar.map(item => item.time), [...after.calendar.map(item => item.time)].sort((a, b) => a.localeCompare(b, "pl", { numeric: true })));
  assert.match(after.confirm.lines.join(" "), /Strzyżenie damskie/);
  assert.match(after.remind.at, /, 17:00$/);
  assert.match(after.remind.subject, /jutro/);
  assert.ok(after.invite && after.review.lines.length > 1);
  for (const letter of [after.confirm, after.remind, after.review, after.invite]) assert.doesNotMatch(letter.lines.join("\n"), /https?:/);
});

test("bez e-maila zostaje gotowy SMS, a bez zgody nie ma opinii ani zaproszenia", () => {
  const config = demoConfig("mechanik", NOW), answers = demoAnswers(config, NOW), service = config.services[0];
  const slot = answers.days({ service: service.id, resource: "", people: 1, from: addDays(TODAY, 2), days: 14 }).find(item => item.slots.length).slots[0];
  const after = demoAfter(config, { kind: "visit", serviceId: service.id, resourceId: null, start: slot.start, people: 1, ...CONTACT, email: "", marketing: false }, NOW);
  assert.equal(after.confirm, null); assert.equal(after.remind, null); assert.equal(after.marketing, false);
  assert.match(after.sms, /^Warsztat u Zbyszka: przypominamy/);
});

test("nocleg: cena za cały pobyt i termin od przyjazdu do wyjazdu", () => {
  const config = demoConfig("noclegi", NOW), answers = demoAnswers(config, NOW), nights = answers.nights({ from: TODAY, days: 60, people: 2 });
  const first = nights.findIndex((night, index) => night.arrival && nights[index + 1]?.free > 0), arrival = nights[first].day, departure = addDays(arrival, 2), offers = answers.rooms({ arrival, departure, people: 2 });
  if (!offers.length) return;
  assert.equal(offers[0].totalGr, offers[0].priceGr * 2);
  const after = demoAfter(config, { kind: "stay", roomId: offers[0].id, arrival, departure, people: 2, time: "18:30", ...CONTACT }, NOW);
  assert.match(after.confirm.lines.join(" "), /około 18:30/); assert.equal(after.calendar[0].time, "18:30");
  assert.equal(after.title, offers[0].name); assert.equal(after.invite, null);
});

test("najdłuższy dzień pracy bierze pod uwagę własne godziny osób", () => {
  const hours = [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, is_open: weekday <= 5, opens_at: "09:00", closes_at: "17:00" }));
  assert.equal(longestDay({ hours }), 480);
  assert.equal(longestDay({ hours, resources: [{ hours: { 3: ["08:00", "20:00"] } }, { hours: null }] }), 720);
  assert.equal(longestDay({ hours, resources: [{ hours: { 1: null, 2: null, 3: ["10:00", "12:00"], 4: null, 5: null } }] }), 120);
});

test("przykładowa data jest zawsze przed nami i nie wypada w święto", () => {
  assert.equal(demoDay(4, "2026-05-12"), "2026-05-21", "czwartek w przyszłym tygodniu, nie pojutrze");
  assert.equal(demoDay(5, "2026-12-18"), "2027-01-08", "Boże Narodzenie i Nowy Rok wypadają w piątek");
  assert.equal(demoDay(4, "2026-12-23"), "2026-12-31");
});

test("przykładowe domki mają zdjęcia z plików strony, opis i udogodnienia", () => {
  const resources = demoConfig("noclegi", NOW).resources.filter(room => !room.twin_of);
  for (const room of resources) {
    assert.ok(room.photos.length && room.features.length && room.description.length > 40, room.name);
    for (const photo of room.photos) {
      const { src, srcSet } = photoSet(photo);
      assert.match(src, /^\/przyklad\/[a-z-]+\.svg$/); assert.equal(srcSet, undefined);
      assert.ok(existsSync(new URL(`../public${src}`, import.meta.url)), src);
    }
  }
  assert.equal(new Set(resources.flatMap(room => room.photos.map(photo => photo.id))).size, resources.flatMap(room => room.photos).length);
});

test("w przykładzie noclegów gość wybiera pokój z konkretnym widokiem i dostaje właśnie ten", () => {
  const stays = DEMO_TRADES.map(key => demoConfig(key, NOW)).filter(config => config.settings.mode === "stays");
  let checked = 0;
  for (const config of stays) {
    const answers = demoAnswers(config, NOW), roomsOn = day => answers.rooms({ arrival: day, departure: addDays(day, 1), people: 2 }).find(item => item.pick && item.free.length > 1);
    const night = answers.nights({ from: TODAY, days: 60, people: 2 }).find(item => item.arrival && roomsOn(item.day)), card = roomsOn(night.day);
    assert.ok(card.units.some(unit => unit.note), "pokoje różnią się opisem");
    assert.ok(card.free.length && card.free.every(id => card.units.some(unit => unit.id === id)), "wolne są tylko pokoje z tej karty");
    for (const id of card.free) {
      const after = demoAfter(config, { ...CONTACT, kind: "stay", roomId: card.id, unitId: id, arrival: night.day, departure: addDays(night.day, 1), people: 2 }, NOW);
      assert.ok(after.calendar[0].title.includes(card.units.find(unit => unit.id === id).tag), after.calendar[0].title);
      checked++;
    }
  }
  assert.ok(checked >= 2);
});
