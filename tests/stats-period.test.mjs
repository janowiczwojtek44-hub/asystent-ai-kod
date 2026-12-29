import test from "node:test";
import assert from "node:assert/strict";
import { axisTop, change, statsPeriod } from "../src/lib/stats/period.mjs";

const now = "2026-12-22T20:00:00Z", today = "2026-12-22";

test("trwający miesiąc porównujemy z taką samą częścią poprzedniego", () => {
  const period = statsPeriod({ now, today });
  assert.deepEqual([period.kind, period.from, period.to, period.label, period.sentence], ["miesiac", "2026-12-01", "2027-01-01", "grudzień 2026", "W grudniu"]);
  assert.equal(period.compare.label, "1–22 listopada"); assert.equal(period.compare.start, "2026-10-31T23:00:00.000Z"); assert.equal(period.compare.end, "2026-11-22T20:00:00.000Z");
  assert.equal(period.nextDay, null, "przyszłości nie ma w statystykach"); assert.equal(period.previousDay, "2026-11-01");
});

test("zamknięty okres porównujemy z całym poprzednim, a granice liczą się według polskiego czasu", () => {
  const march = statsPeriod({ kind: "miesiac", day: "2026-03-15", now, today });
  assert.equal(march.start, "2026-02-28T23:00:00.000Z"); assert.equal(march.end, "2026-03-31T22:00:00.000Z", "w marcu zmienia się czas");
  assert.equal(march.compare.label, "1–28 lutego"); assert.equal(march.compare.end, march.start); assert.equal(march.nextDay, "2026-04-01");
  assert.equal(statsPeriod({ kind: "miesiac", day: "2025-09-02", now, today }).sentence, "We wrześniu 2025");
});

test("dłuższy miesiąc nie wychodzi poza koniec krótszego", () => {
  const period = statsPeriod({ now: "2027-03-31T12:00:00Z", today: "2027-03-31" });
  assert.equal(period.compare.label, "1–28 lutego"); assert.equal(period.compare.end, period.start);
});

test("tydzień i rok", () => {
  const week = statsPeriod({ kind: "tydzien", now, today });
  assert.deepEqual([week.from, week.label, week.sentence, week.compare.label], ["2026-12-21", "21–27 grudnia", "W tym tygodniu", "14–15 grudnia"]);
  assert.equal(statsPeriod({ kind: "tydzien", day: "2026-12-14", now, today }).sentence, "W zeszłym tygodniu");
  assert.equal(statsPeriod({ kind: "tydzien", day: "2026-12-02", now, today }).sentence, "W tygodniu 30 listopada – 6 grudnia");
  const year = statsPeriod({ kind: "rok", now, today });
  assert.deepEqual([year.label, year.sentence, year.compare.label], ["2026", "W tym roku", "1 stycznia – 22 grudnia 2025"]);
  assert.equal(statsPeriod({ kind: "rok", day: "2025-06-01", now, today }).compare.label, "2024");
});

test("tydzień zaczyna się w poniedziałek o północy polskiego czasu, także przy zmianie czasu", () => {
  const week = (now, today) => { const { start, end } = statsPeriod({ kind: "tydzien", now, today }); return [start, end]; };
  assert.deepEqual(week("2026-12-03T14:00:00Z", "2026-12-03"), ["2026-11-29T23:00:00.000Z", "2026-12-06T23:00:00.000Z"]);
  assert.deepEqual(week("2026-12-06T22:30:00Z", "2026-12-06"), ["2026-11-29T23:00:00.000Z", "2026-12-06T23:00:00.000Z"], "niedziela wieczorem to jeszcze stary tydzień");
  assert.deepEqual(week("2026-12-06T23:00:30Z", "2026-12-07")[0], "2026-12-06T23:00:00.000Z", "poniedziałek tuż po północy to już nowy");
  assert.deepEqual(week("2026-03-29T12:00:00Z", "2026-03-29"), ["2026-03-22T23:00:00.000Z", "2026-03-29T22:00:00.000Z"]);
});

test("nieznany okres i dzień z przyszłości albo z błędem dają bieżący miesiąc", () => {
  for (const input of [{ kind: "zawsze" }, { day: "2027-05-01" }, { day: "2026-13-40" }, { day: "x" }]) assert.equal(statsPeriod({ ...input, now, today }).from, "2026-12-01");
});

test("zmiana jest słowami, a oś ma okrągły koniec", () => {
  assert.deepEqual([change(12, 9), change(3, 5), change(4, 4), change(50000, 41600, value => `${value / 100} zł`)], ["o 3 więcej", "o 2 mniej", "tyle samo", "o 84 zł więcej"]);
  assert.deepEqual([0, 1, 3, 7, 9, 11, 26, 95, 130, 990].map(axisTop), [2, 2, 4, 8, 10, 20, 30, 100, 200, 1000]);
});
