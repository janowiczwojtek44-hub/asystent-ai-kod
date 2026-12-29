import test from "node:test";
import assert from "node:assert/strict";
import { addDays, atWarsaw, dayClock, dayKey, dayRange, durationLabel, formatDay, formatTime, minutesLabel, minutesOfDay, onDay, parseTime, relativeDay, weekdayOf, weekStart } from "../src/lib/booking/time.mjs";
import { holidayName, polishHolidays } from "../src/lib/booking/holidays.mjs";
import { formatPhone, normalizePhone } from "../src/lib/booking/phone.mjs";
import { slugify, isValidSlug } from "../src/lib/booking/slug.mjs";

test("wall clock in Poland maps to the right instant in winter, summer and on the change day", () => {
  assert.equal(atWarsaw("2026-12-23", 14 * 60).toISOString(), "2026-12-23T13:00:00.000Z");
  assert.equal(atWarsaw("2027-07-01", 9 * 60 + 30).toISOString(), "2027-07-01T07:30:00.000Z");
  // 28 marca 2027 zegary idą do przodu o 2:00.
  assert.equal(atWarsaw("2027-03-28", 60).toISOString(), "2027-03-28T00:00:00.000Z");
  assert.equal(atWarsaw("2027-03-28", 10 * 60).toISOString(), "2027-03-28T08:00:00.000Z");
  // Minuty powyżej doby przechodzą na kolejny dzień.
  assert.equal(atWarsaw("2026-12-23", 25 * 60).toISOString(), "2026-12-24T00:00:00.000Z");
});

test("dayClock gives the same instants as atWarsaw, also on days when the clocks change", () => {
  for (const day of ["2026-12-23", "2027-03-28", "2027-10-31", "2027-07-01"]) {
    const clock = dayClock(day);
    for (const minutes of [0, 30, 60, 150, 200, 540, 1439]) {
      if (day === "2027-03-28" && minutes === 150) continue; // tej godziny nie ma
      assert.equal(clock(minutes), atWarsaw(day, minutes).getTime(), `${day} ${minutes}`);
    }
  }
});

test("day helpers", () => {
  assert.equal(dayKey(new Date("2026-12-22T23:30:00Z")), "2026-12-23");
  assert.equal(minutesOfDay("2026-12-22T23:30:00Z"), 30);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(weekdayOf("2026-12-22"), 2);
  assert.equal(weekStart("2026-12-27"), "2026-12-21");
  assert.deepEqual(dayRange("2026-12-23"), { start: "2026-12-22T23:00:00.000Z", end: "2026-12-23T23:00:00.000Z" });
  assert.equal(dayRange("2026-12-21", 7).end, "2026-12-27T23:00:00.000Z");
});

test("times and durations read and write the Polish way", () => {
  assert.equal(parseTime("9:05"), 545);
  assert.equal(parseTime("09:00:00"), 540);
  assert.equal(parseTime("24:00"), 1440);
  assert.equal(parseTime("25:00"), null);
  assert.equal(parseTime("abc"), null);
  assert.equal(minutesLabel(545), "9:05");
  assert.equal(formatTime("2026-12-23T13:00:00Z"), "14:00");
  assert.equal(durationLabel(45), "45 min");
  assert.equal(durationLabel(60), "1 godz.");
  assert.equal(durationLabel(150), "2 godz. 30 min");
});

test("days are named with the right preposition", () => {
  assert.equal(formatDay("2026-12-23"), "środa, 23 grudnia");
  assert.equal(formatDay("2026-12-23", "short"), "śr. 23.12");
  assert.equal(formatDay("2027-01-05", "full"), "wtorek, 5 stycznia 2027");
  assert.equal(onDay("2026-12-22"), "we wtorek, 22 grudnia");
  assert.equal(onDay("2026-12-23"), "w środę, 23 grudnia");
  assert.equal(relativeDay("2026-12-22", "2026-12-22"), "dziś");
  assert.equal(relativeDay("2026-12-23", "2026-12-22"), "jutro");
  assert.equal(relativeDay("2026-12-24", "2026-12-22"), "pojutrze");
  assert.equal(relativeDay("2026-12-29", "2026-12-22"), "we wtorek, 29 grudnia");
});

test("there are fourteen statutory holidays, Christmas Eve included", () => {
  const list = polishHolidays(2027);
  assert.equal(list.length, 14);
  assert.equal(holidayName("2026-12-24"), "Wigilia");
  assert.equal(holidayName("2027-03-29"), "Poniedziałek Wielkanocny");
  assert.equal(holidayName("2027-05-27"), "Boże Ciało");
  assert.equal(holidayName("2026-12-23"), "");
});

test("phone numbers are stored in one format", () => {
  assert.equal(normalizePhone("600 100 200"), "+48600100200");
  assert.equal(normalizePhone("+48 600-100-200"), "+48600100200");
  assert.equal(normalizePhone("0048600100200"), "+48600100200");
  assert.equal(normalizePhone("48600100200"), "+48600100200");
  assert.equal(normalizePhone("(81) 532 10 10"), "+48815321010");
  assert.equal(normalizePhone("+49 151 23456789"), "+4915123456789");
  assert.equal(normalizePhone("12345"), "");
  assert.equal(normalizePhone("600100200 wew. 5"), "");
  assert.equal(formatPhone("+48600100200"), "600 100 200");
  assert.equal(formatPhone("+4915123456789"), "+49 151 234 567 89");
  assert.equal(formatPhone(""), "");
});

test("the booking address is short, readable and safe", () => {
  assert.equal(slugify("Salon Fryzjerski „Żaneta” & Spółka"), "salon-fryzjerski-zaneta-spolka");
  assert.equal(slugify("Łódź — Ćwiczenia"), "lodz-cwiczenia");
  assert.equal(slugify("??"), "");
  assert.ok(slugify("a".repeat(80)).length <= 48);
  assert.equal(slugify("Bardzo długa nazwa firmy remontowo budowlanej Kowalski i synowie").endsWith("-"), false);
  assert.equal(isValidSlug("salon-zaneta"), true);
  assert.equal(isValidSlug("-salon"), false);
  assert.equal(isValidSlug("ab"), false);
  assert.equal(isValidSlug("Salon"), false);
});
