import "./helpers-alias.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { memoryDb } from "./helpers-db.mjs";
import { ENOUGH, acceptanceByService, quoteOutcome, roundBetween, splitByPrice } from "../src/lib/quotes/acceptance.mjs";
const { loadAcceptance } = await import("../src/lib/quotes/acceptance-server.ts");

const sent = { sent_at: "2026-05-01T10:00:00Z", opened_at: null, inbox_case_id: null, gross_gr: 100000, range_min_gross_gr: null, params: {} };
/** count ofert po price zł, z których zgodziło się agreed klientów. */
const offers = (...groups) => groups.flatMap(([price, count, agreed]) => Array.from({ length: count }, (_, index) => ({ price: price * 100, agreed: index < agreed })));

test("co jest zgodą, co odmową, a czego nie wiemy", () => {
  const booked = new Set(["z-wizyta"]), cases = [
    [{ status: "zaakceptowana" }, true], [{ status: "odrzucona" }, false], [{ status: "wyslana" }, null], [{ status: "otwarta", opened_at: "2026-05-02T10:00:00Z" }, null],
    [{ status: "wygasla", opened_at: "2026-05-02T10:00:00Z" }, false], [{ status: "wygasla", inbox_case_id: "sprawa" }, false], [{ status: "wygasla" }, null],
    [{ status: "wygasla", id: "z-wizyta", opened_at: "2026-05-02T10:00:00Z" }, true], [{ status: "odrzucona", sent_at: null }, null], [{ status: "zaakceptowana", sent_at: null }, null], [{ status: "zaakceptowana", gross_gr: null }, null],
  ];
  for (const [quote, expected] of cases) assert.equal(quoteOutcome({ id: "x", ...sent, ...quote }, booked), expected, JSON.stringify(quote));
});

test("granica to najokrąglejsza kwota między dwiema cenami", () => {
  for (const [low, high, value] of [[340000, 361000, 350000], [98000, 104000, 100000], [110000, 130000, 120000], [349900, 350000, 350000], [350000, 350100, 350100], [3150, 3300, 3200], [99, 101, 100], [1, 2, 2]]) assert.equal(roundBetween(low, high).value, value, `${low}–${high}`);
  for (let low = 1; low < 4000; low += 7) for (const gap of [1, 3, 50, 900]) { const { value } = roundBetween(low, low + gap); assert.ok(value > low && value <= low + gap, `${low} ${gap} ${value}`); }
});

test("poniżej trzydziestu ofert z wynikiem nic nie pokazujemy", () => {
  const few = offers([1000, 15, 15], [5000, 14, 0]);
  assert.equal(few.length, ENOUGH - 1); assert.deepEqual(splitByPrice(few), { bands: [], turn: null });
  assert.equal(splitByPrice([...few, { price: 500000, agreed: false }]).turn.from, 300000);
});

test("kwota, od której klienci rezygnują, z wynikiem po obu stronach", () => {
  const { bands, turn } = splitByPrice(offers([1500, 10, 8], [2400, 10, 7], [3600, 5, 1], [4800, 6, 1]));
  assert.deepEqual(turn, { from: 300000, below: { agreed: 15, total: 20 }, above: { agreed: 2, total: 11 } });
  assert.deepEqual(bands.map(band => [band.from, band.to, band.agreed, band.total]), [[null, 200000, 8, 10], [200000, 300000, 7, 10], [300000, null, 2, 11]]);
  assert.equal(bands.reduce((all, band) => all + band.total, 0), 31, "każda oferta jest w dokładnie jednym przedziale");
});

test("mała różnica albo więcej zgód przy wyższej cenie to nie granica", () => {
  assert.equal(splitByPrice(offers([1000, 15, 9], [3000, 15, 6])).turn, null);
  assert.equal(splitByPrice(offers([1000, 20, 2], [3000, 20, 18])).turn, null);
  assert.equal(splitByPrice(offers([1000, 20, 18], [3000, 20, 2])).turn.from, 200000);
  // Jedna z dwóch granic trafiłaby się przypadkiem raz na 26 razy, ale sprawdzamy dwie, więc łącznie raz na 13.
  assert.equal(splitByPrice(offers([1000, 10, 8], [2000, 10, 8], [3000, 10, 4])).turn, null);
});

test("ta sama cena w każdej ofercie i pojedyncze wyjątki", () => {
  const one = splitByPrice(offers([350, 32, 18]));
  assert.deepEqual(one, { bands: [{ from: null, to: null, low: 35000, high: 35000, agreed: 18, total: 32 }], turn: null });
  const nearly = splitByPrice(offers([350, 30, 18], [900, 2, 0]));
  assert.equal(nearly.bands.length, 1, "dwie droższe oferty to za mało na osobny przedział"); assert.deepEqual([nearly.bands[0].low, nearly.bands[0].high], [35000, 90000]);
  assert.deepEqual(splitByPrice(offers([350, 30, 20], [450, 12, 3])).bands.map(band => [band.low, band.high, band.total]), [[35000, 35000, 30], [45000, 45000, 12]]);
});

test("im więcej ofert, tym więcej przedziałów, ale nigdy bardzo małych", () => {
  for (const [count, parts] of [[30, 3], [59, 3], [60, 4], [100, 5], [400, 5]]) {
    const { bands } = splitByPrice(Array.from({ length: count }, (_, index) => ({ price: 100000 + index * 1370, agreed: index % 2 === 0 })));
    assert.equal(bands.length, parts, String(count)); assert.ok(bands.every(band => band.total >= 6), String(count));
  }
});

test("cena bez znaczenia rzadko daje fałszywą granicę", () => {
  let seed = 7, wrong = 0; const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  for (let run = 0; run < 1000; run++) if (splitByPrice(Array.from({ length: 40 }, () => ({ price: 50000 + Math.floor(random() * 40) * 10000, agreed: random() < 0.5 }))).turn) wrong += 1;
  assert.ok(wrong <= 50, `${wrong} na 1000`);
});

test("każda usługa liczona osobno, przy widełkach środek, a stawka za jednostkę tylko wtedy, gdy się zmieniała", () => {
  const services = [{ id: "malowanie", quantity_param: "ilosc" }, { id: "lazienka", quantity_param: null }, { id: "okna", quantity_param: "ilosc" }];
  const quote = (service_id, gross, agreed, more = {}) => ({ id: "x", ...sent, service_id, gross_gr: gross * 100, status: agreed ? "zaakceptowana" : "odrzucona", ...more });
  const quotes = [
    // Małe i duże zlecenia po 40 i 60 zł za m²: decyduje stawka, a nie wielkość.
    ...Array.from({ length: 40 }, (_, index) => { const area = index % 2 ? 30 : 100, rate = index < 20 ? 40 : 60; return quote("malowanie", area * rate, index < 20 ? index % 10 < 8 : index % 10 < 1, { params: { ilosc: area } }); }),
    ...Array.from({ length: 30 }, (_, index) => quote("lazienka", index < 15 ? 12000 : 30000, index < 15, { range_min_gross_gr: (index < 15 ? 8000 : 20000) * 100 })),
    ...Array.from({ length: 31 }, (_, index) => quote("okna", 10 * (index + 5), true, { params: { ilosc: index + 5 } })),
    quote(null, 100, true), quote("usunieta", 100, true), quote("malowanie", 100, true, { status: "wyslana" }),
  ];
  const { malowanie, lazienka, okna } = acceptanceByService(quotes, services);
  assert.deepEqual([malowanie.known, malowanie.agreed], [40, 18]);
  assert.equal(malowanie.unit.turn.from, 5000); assert.equal(malowanie.unit.bands.length, 2);
  assert.equal(lazienka.unit, null); assert.deepEqual([lazienka.total.bands[0].low, lazienka.total.bands.at(-1).high], [1000000, 2500000]);
  assert.equal(okna.unit, null, "zawsze 10 zł za m²"); assert.equal(okna.total.bands.length, 3);
  assert.deepEqual(acceptanceByService(null, [{ id: "a", quantity_param: null }]), { a: { known: 0, agreed: 0, total: { bands: [], turn: null }, unit: null } });
});

test("wczytywanie: tylko oferty tej firmy z ostatnich dwóch lat, a przy awarii nic zamiast zera", async () => {
  const now = new Date("2026-12-26T10:00:00Z"), rows = [{ id: "a", quantity_param: null }];
  const quote = (id, more = {}) => ({ id, organization_id: "firma", service_id: "a", ...sent, status: "wygasla", opened_at: "2026-05-02T10:00:00Z", ...more });
  const tables = {
    quotes: [quote("przyjeta", { status: "zaakceptowana" }), quote("po-terminie"), quote("odwolana-wizyta"), quote("cudza", { organization_id: "inna" }), quote("stara", { sent_at: "2024-12-20T10:00:00Z" }), quote("czeka", { status: "wyslana" }), quote("bez-uslugi", { service_id: null }), quote("niewyslana", { sent_at: null, status: "odrzucona" })],
    visits: [{ organization_id: "firma", quote_id: "po-terminie", status: "done", starts_at: "2026-06-01T10:00:00Z" }, { organization_id: "firma", quote_id: "odwolana-wizyta", status: "cancelled", starts_at: "2026-06-01T10:00:00Z" }, { organization_id: "inna", quote_id: "odwolana-wizyta", status: "done", starts_at: "2026-06-01T10:00:00Z" }],
  };
  const { a } = await loadAcceptance(memoryDb(tables), "firma", rows, now);
  assert.deepEqual([a.known, a.agreed], [3, 2]);
  for (const table of ["quotes", "visits"]) assert.equal(await loadAcceptance(memoryDb(tables, { broken: call => call.table === table ? "57P01" : null }), "firma", rows, now), null, table);
});
