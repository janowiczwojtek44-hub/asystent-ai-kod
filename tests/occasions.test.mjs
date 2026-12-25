import test from "node:test";
import assert from "node:assert/strict";
import { easterSunday, polishOccasions, upcomingOccasions, parseTrendsRss, fetchPolishTrends, buildContentContext, seasonOf } from "../src/lib/content/occasions.mjs";

const day = time => new Date(time).toISOString().slice(0, 10);

test("Easter and moveable occasions match the Polish calendar", () => {
  assert.equal(day(easterSunday(2026)), "2026-04-05");
  assert.equal(day(easterSunday(2027)), "2027-03-28");
  const list = polishOccasions(2026);
  const find = name => list.find(item => item.name === name)?.date;
  assert.equal(find("Tłusty Czwartek"), "2026-02-12");
  assert.equal(find("Boże Ciało"), "2026-06-04");
  assert.equal(find("Black Friday"), "2026-11-27");
  assert.equal(find("Początek roku szkolnego"), "2026-09-01");
  assert.equal(polishOccasions(2024).find(item => item.name === "Początek roku szkolnego")?.date, "2024-09-02");
});

test("upcoming occasions use the local date and cross the new year", () => {
  const list = upcomingOccasions(new Date("2026-12-20T23:30:00Z"), { timeZone: "Europe/Warsaw", days: 14 });
  assert.deepEqual(list.map(item => item.name), ["Pierwszy dzień zimy", "Wigilia", "Boże Narodzenie", "Sylwester", "Nowy Rok"]);
  assert.equal(list[0].inDays, 0);
  assert.equal(list.at(-1).date, "2027-01-01");
});

test("a quiet day carries a note against selling", () => {
  const list = upcomingOccasions(new Date("2026-10-30T10:00:00Z"), { days: 3 });
  assert.ok(list.find(item => item.name === "Wszystkich Świętych")?.note);
});

test("parses Google Trends RSS into topics with one headline", () => {
  const xml = `<rss><channel><title>Daily</title>
    <item><title>bruno mars warszawa</title><ht:news_item><ht:news_item_title>Bruno Mars wystąpi w Warszawie &amp; goście</ht:news_item_title></ht:news_item><ht:news_item><ht:news_item_title>Drugi</ht:news_item_title></ht:news_item></item>
    <item><title>pogoda</title></item><item><title>pogoda</title></item></channel></rss>`;
  assert.deepEqual(parseTrendsRss(xml), [{ topic: "bruno mars warszawa", headline: "Bruno Mars wystąpi w Warszawie & goście" }, { topic: "pogoda" }]);
  assert.deepEqual(parseTrendsRss(null), []);
});

test("trend fetch failures fall back to an empty list", async () => {
  assert.deepEqual(await fetchPolishTrends(async () => { throw new Error("offline"); }), []);
  assert.deepEqual(await fetchPolishTrends(async () => new Response("nope", { status: 429 })), []);
  assert.deepEqual(await fetchPolishTrends(async () => new Response("<item><title>narty</title></item>")), [{ topic: "narty" }]);
});

test("content context names the day and season", () => {
  const context = buildContentContext(new Date("2026-12-03T09:00:00Z"), { trends: [{ topic: "narty" }] });
  assert.equal(context.today, "czwartek, 3 grudnia 2026");
  assert.equal(context.season, "zima");
  assert.equal(context.upcomingOccasions[0].name, "Mikołajki");
  assert.equal(context.upcomingOccasions[0].inDays, 3);
  assert.deepEqual(context.trendingInPoland, [{ topic: "narty" }]);
  assert.equal(seasonOf(7), "lato");
});
