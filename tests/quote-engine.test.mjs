import test from "node:test";
import assert from "node:assert/strict";
import { calculateQuote, validateQuoteParams, percentOf, formatPln, parsePlnToGr, normalizeService } from "../src/lib/quotes/engine.mjs";

const cleaning = normalizeService({
  id: "s1", name: "Mycie okien", unit: "m2", basePriceGr: 1200, vatBp: 2300, pricingMode: "fixed",
  quantityParam: "powierzchnia",
  parameters: [
    { key: "powierzchnia", label: "Powierzchnia okien", type: "number", required: true, min: 1, max: 1000 },
    { key: "ekspres", label: "Termin ekspresowy", type: "boolean", required: false },
    { key: "odleglosc", label: "Odległość dojazdu (km)", type: "number", required: true, min: 0, max: 500 },
  ],
  modifiers: [
    { type: "multiplier", label: "Ekspres", percentBp: 3000, when: { param: "ekspres", equals: true } },
    { type: "per_unit_over", label: "Dojazd powyżej 20 km", param: "odleglosc", threshold: 20, amountGr: 150 },
    { type: "surcharge", label: "Środki czystości", amountGr: 2000 },
    { type: "discount", label: "Rabat za duże zlecenie", percentBp: 1000, when: { param: "powierzchnia", gte: 100 } },
  ],
});

test("percentOf rounds half-up to a grosz", () => {
  assert.equal(percentOf(1005, 5000), 503); // 502.5 → 503
  assert.equal(percentOf(1004, 5000), 502);
  assert.equal(percentOf(333, 2300), 77);   // 76.59 → 77
  assert.equal(percentOf(0, 2300), 0);
});

test("base × quantity, surcharge and VAT 23%", () => {
  const result = calculateQuote(cleaning, { powierzchnia: 10, odleglosc: 5 }, { minOrderGr: 0 });
  assert.equal(result.ok, true);
  assert.equal(result.netGr, 12000 + 2000);
  assert.equal(result.vatGr, 3220);
  assert.equal(result.grossGr, 17220);
  assert.deepEqual(result.lines.map(line => line.amountGr), [12000, 2000]);
});

test("modifier order: multiplier → per-unit over threshold → surcharge → discount", () => {
  const result = calculateQuote(cleaning, { powierzchnia: 100, ekspres: true, odleglosc: 30 }, { minOrderGr: 0 });
  // 100 × 12,00 = 1200,00; +30% = 360,00; 10 km × 1,50 = 15,00; +20,00; subtotal 1595,00; -10% = 159,50 → 1435,50
  assert.equal(result.netGr, 143550);
  assert.deepEqual(result.lines.map(line => [line.label, line.amountGr]), [
    ["Mycie okien (100 m² × 12,00 zł)", 120000], ["Ekspres (+30%)", 36000], ["Dojazd powyżej 20 km (10 × 1,50 zł)", 1500],
    ["Środki czystości", 2000], ["Rabat za duże zlecenie (−10%)", -15950],
  ]);
  assert.equal(result.vatGr, percentOf(143550, 2300));
});

test("minimum order lifts the net amount", () => {
  const result = calculateQuote(cleaning, { powierzchnia: 1, odleglosc: 0 }, { minOrderGr: 10000 });
  assert.equal(result.netGr, 10000);
  assert.equal(result.minApplied, true);
  assert.equal(result.lines.at(-1).label, "Wyrównanie do minimalnej kwoty zlecenia");
});

test("VAT rates 0/5/8/23%", () => {
  for (const [vatBp, vat] of [[0, 0], [500, 500], [800, 800], [2300, 2300]]) {
    const service = normalizeService({ id: "x", name: "Usługa", unit: "projekt", basePriceGr: 10000, vatBp, pricingMode: "fixed" });
    const result = calculateQuote(service, {}, {});
    assert.equal(result.vatGr, vat);
    assert.equal(result.grossGr, 10000 + vat);
  }
});

test("range pricing returns min and max from the same engine", () => {
  const service = normalizeService({ id: "r", name: "Remont łazienki", unit: "projekt", pricingMode: "range", rangeMinGr: 800000, rangeMaxGr: 1500000, vatBp: 800,
    modifiers: [{ type: "surcharge", label: "Wywóz gruzu", amountGr: 30000 }] });
  const result = calculateQuote(service, {}, {});
  assert.equal(result.ok, true);
  assert.equal(result.range.min.netGr, 830000);
  assert.equal(result.range.max.netGr, 1530000);
  assert.equal(result.range.max.grossGr, 1530000 + percentOf(1530000, 800));
  assert.equal(result.grossGr, result.range.max.grossGr);
});

test("missing and invalid parameters are reported, nothing is priced", () => {
  const missing = validateQuoteParams(cleaning, { ekspres: true });
  assert.deepEqual(missing.missing, ["powierzchnia", "odleglosc"]);
  const invalid = calculateQuote(cleaning, { powierzchnia: -4, odleglosc: "daleko" }, {});
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors.powierzchnia);
  assert.ok(invalid.errors.odleglosc);
});

test("text numbers from chat are accepted (\"12,5 m2\")", () => {
  const result = validateQuoteParams(cleaning, { powierzchnia: "12,5 m2", odleglosc: "0", ekspres: "tak" });
  assert.equal(result.ok, true);
  assert.equal(result.values.powierzchnia, 12.5);
  assert.equal(result.values.ekspres, true);
});

test("fractional quantity is rounded half-up to a grosz", () => {
  const result = calculateQuote(cleaning, { powierzchnia: 12.5, odleglosc: 0 }, {});
  assert.equal(result.lines[0].amountGr, 15000);
});

test("normalizeService rejects unsafe definitions", () => {
  assert.throws(() => normalizeService({ id: "x", name: "A", unit: "szt", basePriceGr: -1, vatBp: 2300 }));
  assert.throws(() => normalizeService({ id: "x", name: "A", unit: "szt", basePriceGr: 100, vatBp: 1900 }));
  assert.throws(() => normalizeService({ id: "x", name: "A", unit: "projekt", pricingMode: "range", rangeMinGr: 500, rangeMaxGr: 100, vatBp: 2300 }));
  assert.throws(() => normalizeService({ id: "x", name: "A", unit: "szt", basePriceGr: 100, vatBp: 2300, modifiers: [{ type: "eval", label: "x" }] }));
});

test("money formatting and parsing in grosze", () => {
  assert.equal(formatPln(125000), "1 250,00 zł");
  assert.equal(formatPln(-15950), "−159,50 zł");
  assert.equal(formatPln(5), "0,05 zł");
  assert.equal(parsePlnToGr("1 250,00 zł"), 125000);
  assert.equal(parsePlnToGr("12.5"), 1250);
  assert.equal(parsePlnToGr("abc"), null);
});
