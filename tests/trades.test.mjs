import test from "node:test";
import assert from "node:assert/strict";
import { TRADES, tradeByKey, tradeForIndustry, wordsFor } from "../src/lib/trades/presets.mjs";
import { isValidSlug } from "../src/lib/booking/slug.mjs";

test("every trade can set up a calendar in one click", () => {
  assert.ok(TRADES.length >= 18);
  assert.equal(new Set(TRADES.map(trade => trade.key)).size, TRADES.length);
  for (const trade of TRADES) {
    assert.ok(isValidSlug(trade.key), trade.key);
    assert.ok(trade.name.length >= 4 && trade.name.length <= 40, trade.key);
    assert.ok(["visits", "stays"].includes(trade.mode), trade.key);
    assert.ok([5, 10, 15, 20, 30, 60].includes(trade.step), trade.key);
    if (trade.mode === "visits") assert.ok(trade.services.length >= 2, `${trade.key}: usługi`);
    else assert.ok(trade.rooms.length >= 1, `${trade.key}: pokoje`);
    for (const service of trade.services || []) {
      assert.ok(service.name.length <= 120 && service.duration_min >= 5 && service.duration_min <= 1440, `${trade.key}: ${service.name}`);
      assert.ok(!service.recall_days || (service.recall_days >= 7 && service.recall_days <= 730), service.name);
      assert.ok(!("price_gr" in service), "nie zgadujemy cen właściciela");
    }
    assert.ok(trade.fields.length <= 6);
    for (const field of trade.fields) assert.match(field.key, /^[a-z_]{2,30}$/);
  }
});

test("client fields never ask about health", () => {
  const text = JSON.stringify(TRADES.map(trade => trade.fields)).toLowerCase();
  for (const word of ["alerg", "uczulen", "chorob", "leki", "lekarst", "ciąż", "pesel"]) assert.equal(text.includes(word), false, word);
});

test("industry typed in the company profile finds the right trade", () => {
  const cases = { "Usługi remontowe": "remonty", "Salon Fryzjerski": "fryzjer", "Barber shop": "barber", "Agroturystyka": "noclegi", "Fotografia ślubna": "fotograf", "Kawiarnia": "gastronomia",
    "Warsztat samochodowy": "mechanik", "Studio paznokci": "kosmetyka", "Hydraulika": "instalator", "Szkoła językowa": "korepetycje", "Biuro rachunkowe": "biuro", "Strzyżenie psów": "groomer", "Oprogramowanie AI dla małych firm": "biuro", "Coś zupełnie innego": "inna", "": "inna" };
  for (const [industry, key] of Object.entries(cases)) assert.equal(tradeForIndustry(industry).key, key, industry);
});

test("each trade speaks its own language", () => {
  assert.equal(wordsFor("fryzjer").acc, "wizytę");
  assert.equal(wordsFor("korepetycje").loc, "lekcji");
  assert.equal(wordsFor("noclegi").nom, "pobyt");
  assert.equal(wordsFor("nie-ma-takiej").nom, "wizyta");
  assert.equal(tradeByKey("nie-ma-takiej").key, "inna");
  for (const trade of TRADES) for (const form of ["nom", "gen", "acc", "loc", "few", "many", "fresh", "booked", "next", "yours"]) assert.ok(trade.words[form], `${trade.key}: ${form}`);
});
