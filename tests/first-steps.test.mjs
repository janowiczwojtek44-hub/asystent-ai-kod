import test from "node:test";
import assert from "node:assert/strict";
import { TRADES, tradeForIndustry, tradeForName } from "../src/lib/trades/presets.mjs";
import { typicalHours, mainHours, hoursProblem, hoursText, offerText, priceText } from "../src/lib/company/first-steps.mjs";
import { longestDay } from "../src/lib/booking/slots.mjs";

test("company name already says what the company does", () => {
  const cases = {
    "Salon fryzjerski Ania": "fryzjer", "Auto-Serwis Kowalski": "mechanik", "Agroturystyka Folwark Lipowy": "noclegi", "Kot Bożena, usługi fryzjerskie": "fryzjer",
    "Kotlarski Remonty": "remonty", "Studio Urody Magnolia": "kosmetyka", "Barber Shop Brodacz": "barber", "Pizzeria Roma": "gastronomia", "Kancelaria Nowak": "biuro",
    "Szkoła językowa Lingua": "korepetycje", "Ośrodek Szkolenia Kierowców Start": "nauka-jazdy", "Złota Rączka Jan": "remonty", "Elektryk Nowak": "instalator", "Psi Fryzjer Figa": "groomer",
    "Auto Spa Lux": "detailing", "Kawiarnia kawka": "gastronomia", "Hotel pod Różą": "noclegi", "FOTO KASIA": "fotograf",
  };
  for (const [name, key] of Object.entries(cases)) assert.equal(tradeForName(name)?.key, key, name);
  for (const name of ["", "K", "Zielony Zakątek", "Przedszkole Bajka", "Janowicz i synowie"]) assert.equal(tradeForName(name), null, name);
});

test("saving the trade as text brings back the same trade", () => {
  for (const trade of TRADES) assert.equal(tradeForIndustry(trade.name).key, trade.key, trade.name);
});

test("typical hours are valid and let clients book the ready-made services", () => {
  for (const trade of TRADES) {
    const rows = typicalHours(trade.key);
    assert.deepEqual(rows.map(row => row.weekday), [1, 2, 3, 4, 5, 6, 7], trade.key);
    assert.equal(hoursProblem(rows), "", trade.key);
    assert.ok(rows.filter(row => row.is_open).length >= 5, trade.key);
    // Najwyżej jedna z pięciu pierwszych usług może trwać dłużej niż dzień pracy (np. powłoka ochronna): taką umawia się wiadomością.
    const day = longestDay({ hours: rows }), ready = trade.services.slice(0, 5);
    assert.ok(ready.filter(service => service.duration_min > day).length <= 1, trade.key);
  }
  assert.deepEqual(typicalHours("noclegi").map(row => row.is_open), Array(7).fill(true));
  assert.deepEqual(typicalHours("nieznana"), typicalHours("inna"));
});

test("the axis shows the hours of most days", () => {
  assert.deepEqual(mainHours(typicalHours("fryzjer")), { from: 540, to: 1080, days: "pn.–pt.", time: "9:00–18:00" });
  assert.equal(mainHours(typicalHours("inna").map(row => ({ ...row, is_open: false }))), null);
  const split = typicalHours("biuro").map(row => row.weekday === 3 ? { ...row, closes_at: "20:00" } : row);
  assert.deepEqual(mainHours(split), { from: 540, to: 1020, days: "", time: "9:00–17:00" });
  assert.deepEqual(mainHours([{ weekday: 6, is_open: true, opens_at: "10:00:00", closes_at: "14:30:00" }]), { from: 600, to: 870, days: "sob.", time: "10:00–14:30" });
});

test("wrong hours are named by the day", () => {
  const rows = typicalHours("inna").map(row => row.weekday === 3 ? { ...row, closes_at: "09:00" } : row);
  assert.equal(hoursProblem(rows), "Sprawdź godziny: w środę zamykasz przed otwarciem.");
  assert.equal(hoursProblem(rows.map(row => ({ ...row, is_open: row.weekday !== 3 && row.is_open }))), "");
});

test("opening hours text is the one the assistant reads", () => {
  assert.equal(hoursText(typicalHours("biuro")), ["Poniedziałek", "Wtorek", "Środa", "Czwartek", "Piątek"].map(day => `${day} 09:00–17:00`).join("; "));
  assert.equal(hoursText([]), "");
});

test("services become the offer and the price list", () => {
  const items = [{ name: " Strzyżenie damskie ", minutes: 60, priceGr: 12000 }, { name: "Koloryzacja", minutes: 150, priceGr: null }, { name: "", minutes: 30, priceGr: 100 }];
  assert.equal(offerText({ services: items }), "- Strzyżenie damskie (1 godz.)\n- Koloryzacja (2 godz. 30 min)");
  assert.equal(priceText({ services: items }).replace(/\u00a0/g, " "), "Strzyżenie damskie: 120 zł");
  const rooms = [{ name: "Domek pod lasem", capacity: 4, priceGr: 35000 }, { name: "Pokój", capacity: 1, priceGr: null }];
  assert.equal(offerText({ rooms }), "- Domek pod lasem, do 4 osób\n- Pokój, dla 1 osoby");
  assert.equal(priceText({ rooms }).replace(/\u00a0/g, " "), "Domek pod lasem: 350 zł za noc");
});
