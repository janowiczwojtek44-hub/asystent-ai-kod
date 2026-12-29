import test from "node:test";
import assert from "node:assert/strict";
import { calculateQuote, normalizeService, priceListForAi, serviceFromRow } from "../src/lib/quotes/engine.mjs";
import { addRate, removeRate, withMode, withUnit } from "../src/lib/quotes/person-prices.mjs";

const EMPTY = { unit: "usluga", pricingMode: "fixed", basePriceGr: null, quantityParam: "ilosc", timesParam: null, rates: [], parameters: [{ key: "ilosc", label: "Ilość", type: "number", required: true, min: 1 }], modifiers: [] };
const price = (draft, amounts) => ({ ...draft, basePriceGr: amounts[0], rates: draft.rates.map((rate, index) => ({ ...rate, amountGr: amounts[index + 1] })) });
const saved = draft => normalizeService({ id: "s", name: "Śniadanie", vatBp: 0, ...draft });
const breakfast = saved(price(withUnit(EMPTY, "osobodoba"), [7000, 5000]));
const count = (params, service = breakfast) => calculateQuote(service, params, {});
const lines = result => result.lines.map(line => [line.label, line.amountGr]);

test("śniadanie dla 2 osób przez 4 doby to 70 zł × 2 × 4", () => {
  const result = count({ dorosli: "2", doby: "4 doby" });
  assert.equal(result.grossGr, 56000);
  assert.deepEqual(lines(result), [["Śniadanie, dorośli (70,00 zł × 2 osoby × 4 doby)", 56000]]);
});

test("dzieci mają własną cenę i własną linijkę", () => {
  const result = count({ dorosli: 2, dzieci: 1, doby: 5 });
  assert.equal(result.grossGr, (2 * 7000 + 5000) * 5);
  assert.deepEqual(lines(result), [["Śniadanie, dorośli (70,00 zł × 2 osoby × 5 dób)", 70000], ["Śniadanie, dzieci (50,00 zł × 1 osoba × 5 dób)", 25000]]);
  assert.equal(count({ dorosli: 0, dzieci: 3, doby: 1 }).grossGr, 15000, "same dzieci też da się policzyć");
});

test("o liczbę osób i dób trzeba dopytać, a połówek i zera nie liczymy", () => {
  assert.deepEqual(count({ dorosli: 2 }).missing, ["doby"]);
  assert.deepEqual(count({ dzieci: 2, doby: 1 }).missing, ["dorosli"]);
  assert.match(count({ dorosli: 0, doby: 2 }).errors.dorosli, /większa od zera/);
  assert.match(count({ dorosli: 1.5, doby: 2 }).errors.dorosli, /pełną liczbę/);
  assert.ok(count({ dorosli: 1, doby: 0 }).errors.doby);
});

test("procent, rabat i VAT liczą się od sumy wszystkich grup", () => {
  const result = calculateQuote(saved({ ...price(withUnit(EMPTY, "osobodoba"), [7000, 5000]), vatBp: 800, modifiers: [{ type: "discount", label: "Dłuższy pobyt", percentBp: 1000, when: { param: "doby", gte: 4 } }] }), { dorosli: 1, dzieci: 1, doby: 4 }, {});
  assert.equal(result.netGr, 48000 - 4800); assert.equal(result.vatGr, 3456);
});

test("cena grupy musi być podana i dotyczyć osobnego pytania", () => {
  assert.throws(() => saved({ ...withUnit(EMPTY, "osobodoba"), basePriceGr: 7000 }), /Podaj cenę: Dzieci/);
  assert.throws(() => saved({ ...EMPTY, basePriceGr: 1, rates: [{ param: "ilosc", amountGr: 1 }] }), /kogo dotyczy/);
  assert.throws(() => saved({ ...EMPTY, basePriceGr: 1, timesParam: "ilosc" }), /mnożymy/);
});

test("AI dostaje pytania, ale nigdy cen; stary wiersz z bazy liczy się jak dotąd", () => {
  assert.doesNotMatch(JSON.stringify(priceListForAi([breakfast])), /7000|5000|rates/);
  const old = serviceFromRow({ id: "o", name: "Śniadanie", description: "", unit: "usluga", vat_bp: 0, pricing_mode: "fixed", base_price_gr: 7000, range_min_gr: null, range_max_gr: null, quantity_param: "ilosc", parameters: EMPTY.parameters, modifiers: [] });
  assert.deepEqual(lines(count({ ilosc: 2 }, old)), [["Śniadanie (2 × 70,00 zł)", 14000]]);
});

test("zmiana jednostki dobiera pytania i nie gubi własnych", () => {
  const own = { key: "dieta", label: "Dieta", type: "text", required: false }, extra = { type: "surcharge", label: "Pokój", amountGr: 100, when: { param: "ilosc", gte: 2 } };
  const stay = withUnit({ ...EMPTY, parameters: [...EMPTY.parameters, own], modifiers: [extra] }, "osobodoba");
  assert.deepEqual(stay.parameters.map(param => param.key), ["dorosli", "dzieci", "doby", "dieta"]);
  assert.deepEqual([stay.quantityParam, stay.timesParam, stay.modifiers[0]], ["dorosli", "doby", extra], "o warunek dopłaty pyta edytor, sami go nie kasujemy");
  const person = withUnit(price(stay, [7000, 5000]), "osoba");
  assert.deepEqual([person.timesParam, person.rates, person.parameters.map(param => param.key)], [null, [{ param: "dzieci", amountGr: 5000 }], ["dorosli", "dzieci", "dieta"]]);
  const back = withUnit(person, "szt");
  assert.deepEqual([back.quantityParam, back.rates, back.parameters.map(param => param.key)], ["ilosc", [], ["ilosc", "dieta"]]);
  assert.equal(count({ doby: 3 }, saved({ ...withUnit(EMPTY, "doba"), basePriceGr: 1000 })).lines[0].label, "Śniadanie (3 doby × 10,00 zł)");
  const { unit, ...same } = withUnit(EMPTY, "m2"); assert.equal(unit, "m2"); assert.deepEqual({ ...same, unit: "usluga" }, EMPTY);
});

test("kolejne grupy i widełki", () => {
  const three = addRate(withUnit(EMPTY, "osobodoba"));
  assert.equal(three.rates[2 - 1].param, "grupa_1"); assert.equal(removeRate(three, "grupa_1").parameters.length, 3);
  assert.equal(addRate(removeRate(three, "dzieci")).rates[1].param, "dzieci");
  const range = withMode(three, "range"), priced = saved({ ...range, rangeMinGr: 5000, rangeMaxGr: 7000 });
  assert.deepEqual(range.parameters.map(param => param.label), ["Liczba osób", "Liczba dób"]);
  const result = count({ dorosli: 2, doby: 2 }, priced);
  assert.deepEqual([result.range.min.grossGr, result.grossGr], [20000, 28000]);
  assert.equal(withUnit({ ...EMPTY, pricingMode: "range" }, "osoba").parameters[0].label, "Liczba osób");
});
