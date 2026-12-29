import test from "node:test";
import assert from "node:assert/strict";
import { STORIES, STREET, DAY_START, axisPlace, storyByKey } from "../src/lib/trades/stories.mjs";
import { TRADES, horizonFor } from "../src/lib/trades/presets.mjs";

const CHANNELS = new Set(["E-mail", "Messenger", "WhatsApp", "Instagram", "Facebook"]);

test("każda branża poza „inną” ma własną historię dnia", () => {
  assert.deepEqual(STORIES.map(story => story.key).sort(), TRADES.map(trade => trade.key).filter(key => key !== "inna").sort());
  for (const key of STREET) assert.ok(storyByKey(key), key);
  assert.equal(new Set(STREET).size, 8);
});

test("doba ma sześć momentów po kolei, także w nocy po północy", () => {
  assert.equal(DAY_START, 300);
  assert.equal(axisPlace(300), 0);
  assert.ok(axisPlace(60) > axisPlace(1420), "1:00 jest na osi po 23:40");
  for (const story of STORIES) {
    const places = story.moments.map(moment => axisPlace(moment.at));
    assert.equal(places.length, 6, story.key);
    assert.deepEqual(places, [...places].sort((a, b) => a - b), story.key);
    assert.ok(story.moments.some(moment => moment.at >= story.open[1] || moment.at < story.open[0]), `${story.key}: coś dzieje się poza godzinami pracy`);
    assert.equal(story.faq.length, 3, story.key);
  }
});

test("historie obiecują tylko to, co aplikacja naprawdę robi", () => {
  for (const story of STORIES) for (const moment of story.moments) {
    const where = `${story.key} ${moment.title}`;
    assert.ok(moment.you && moment.title, where);
    if (moment.kind !== "message") continue;
    assert.ok(CHANNELS.has(moment.channel), `${where}: kanał ${moment.channel}`);
    // Asystent podaje link, a nie zapisuje sam z rozmowy.
    assert.doesNotMatch(moment.reply, /Zapisać\?|Zapisujemy\?|Zapisałem|Zapisałam|zarezerwował[ae]m/i, where);
    assert.ok(moment.reply.length <= 150, `${where}: ${moment.reply.length} znaków`);
  }
});

test("ślub, tort, stolik i nocleg można zamówić z rocznym wyprzedzeniem", () => {
  const far = TRADES.filter(trade => horizonFor(trade) === 365).map(trade => trade.key).sort();
  assert.deepEqual(far, ["catering", "fotograf", "gastronomia", "noclegi"]);
  assert.equal(horizonFor(TRADES.find(trade => trade.key === "fryzjer")), 60);
});
