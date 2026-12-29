import test from "node:test";
import assert from "node:assert/strict";
import { nextSuggestionRun } from "../src/lib/social/suggestion-schedule.mjs";

test("chooses today's local time when it is still ahead", () => {
  assert.equal(nextSuggestionRun({ intervalDays: 7, localTime: "12:00", timezone: "Europe/Warsaw", now: new Date("2026-03-10T09:00:00Z") }), "2026-03-10T11:00:00.000Z");
});

test("chooses the next interval in the configured timezone after today's time", () => {
  assert.equal(nextSuggestionRun({ intervalDays: 2, localTime: "09:00", timezone: "Europe/Warsaw", now: new Date("2026-03-10T10:00:00Z") }), "2026-03-12T08:00:00.000Z");
});

test("rejects invalid cadence, clock values and timezones", () => {
  assert.throws(() => nextSuggestionRun({ intervalDays: 0, localTime: "09:00", timezone: "UTC" }), /invalid_interval/);
  assert.throws(() => nextSuggestionRun({ intervalDays: 1, localTime: "25:00", timezone: "UTC" }), /invalid_time/);
  assert.throws(() => nextSuggestionRun({ intervalDays: 1, localTime: "09:00", timezone: "Unknown/Zone" }), /invalid_timezone/);
});
