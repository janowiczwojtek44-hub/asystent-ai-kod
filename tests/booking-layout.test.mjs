import test from "node:test";
import assert from "node:assert/strict";
import { boardRange, columnMin, daySpan, layoutColumn, staySpan } from "../src/lib/booking/layout.mjs";
import { skyColor, skyGradient, skyPhase, skyStops, sunTimes } from "../src/lib/ui/sky.mjs";

const visit = (startsAt, endsAt) => ({ startsAt, endsAt });

test("a visit is cut to the day it is shown on", () => {
  assert.deepEqual(daySpan(visit("2026-12-28T09:00:00Z", "2026-12-28T10:30:00Z"), "2026-12-28"), { from: 600, to: 690, startsBefore: false, endsAfter: false });
  assert.equal(daySpan(visit("2026-12-28T09:00:00Z", "2026-12-28T10:30:00Z"), "2026-12-29"), null);
  const leave = visit("2026-12-28T23:00:00Z", "2026-12-30T23:00:00Z"); // 29 i 30 grudnia, całe dni
  assert.deepEqual(daySpan(leave, "2026-12-29"), { from: 0, to: 1440, startsBefore: false, endsAfter: true });
  assert.deepEqual(daySpan(leave, "2026-12-30"), { from: 0, to: 1440, startsBefore: true, endsAfter: false });
  assert.equal(daySpan(leave, "2026-12-31"), null);
});

test("the board covers working hours and visits outside them", () => {
  assert.deepEqual(boardRange([{ from: 540, to: 1020 }], []), { from: 540, to: 1020 });
  assert.deepEqual(boardRange([{ from: 540, to: 1020 }], [{ from: 435, to: 480 }, { from: 1110, to: 1165 }]), { from: 420, to: 1200 });
  assert.deepEqual(boardRange([null], [{ from: 0, to: 1440 }]), { from: 480, to: 1080 }, "whole-day leave does not stretch the board");
  assert.deepEqual(boardRange([{ from: 600, to: 660 }], []), { from: 600, to: 840 }, "never shorter than four hours");
});

test("overlapping visits get lanes, separate ones keep full width", () => {
  const placed = layoutColumn([{ id: "a", from: 540, to: 660 }, { id: "b", from: 600, to: 630 }, { id: "c", from: 640, to: 700 }, { id: "d", from: 700, to: 760 }]);
  const by = Object.fromEntries(placed.map(item => [item.id, [item.lane, item.lanes]]));
  assert.deepEqual(by, { a: [0, 2], b: [1, 2], c: [1, 2], d: [0, 1] });
  assert.deepEqual(layoutColumn([]), []);
});

test("a day in the week view is wide enough for a name in every lane", () => {
  const at = (...spans) => layoutColumn(spans.map(([from, to]) => ({ from, to })));
  assert.equal(columnMin([]), 0, "an empty day keeps the usual width");
  assert.equal(columnMin(at([540, 600], [600, 660])), 0, "visits one after another need no extra room");
  assert.equal(columnMin(at([540, 660], [600, 690])), 124);
  assert.equal(columnMin(at([540, 660], [540, 600], [570, 630], [720, 780])), 186, "the busiest hour decides");
});

test("a stay runs from its arrival column to its departure column", () => {
  const stay = visit("2026-12-28T14:00:00Z", "2026-12-31T10:00:00Z");
  assert.deepEqual(staySpan(stay, "2026-12-27", 14), { from: 1, to: 4, startsBefore: false, endsAfter: false });
  assert.deepEqual(staySpan(stay, "2026-12-30", 14), { from: -0.5, to: 1, startsBefore: true, endsAfter: false });
  assert.equal(staySpan(stay, "2027-01-01", 14), null);
  assert.equal(staySpan(stay, "2026-12-01", 14), null);
});

test("sunrise and sunset match central Poland within a few minutes", () => {
  const near = (value, hour, minute) => assert.ok(Math.abs(value - (hour * 60 + minute)) <= 6, `${value} vs ${hour}:${minute}`);
  near(sunTimes("2026-12-22").sunrise, 7, 49); near(sunTimes("2026-12-22").sunset, 15, 30); // Łódź
  near(sunTimes("2026-06-21").sunrise, 4, 23); near(sunTimes("2026-06-21").sunset, 21, 5);
  near(sunTimes("2026-03-20").sunrise, 5, 46); near(sunTimes("2026-03-20").sunset, 17, 53);
});

test("the sky is ordered, continuous and named by phase", () => {
  for (const day of ["2026-06-21", "2026-12-21", "2026-03-29", "2026-10-25"]) {
    const stops = skyStops(day).map(([at]) => at);
    assert.deepEqual(stops, [...stops].sort((left, right) => left - right), day);
  }
  assert.equal(skyColor("2026-12-22", 0), skyColor("2026-12-22", 1440));
  assert.match(skyGradient("2026-12-22", { from: 540, to: 1020, direction: "to bottom" }), /^linear-gradient\(to bottom, #[0-9a-f]{6} 0%.*#[0-9a-f]{6} 100%\)$/);
  assert.deepEqual([180, 460, 720, 930, 1200].map(minutes => skyPhase("2026-12-22", minutes)), ["night", "dawn", "day", "dusk", "night"]);
});
