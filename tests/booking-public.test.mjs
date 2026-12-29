import test from "node:test";
import assert from "node:assert/strict";
import "./helpers-alias.mjs";
import { openingLines } from "../src/lib/booking/opening.mjs";
import { skyScene, sunAltitude, sunTimes } from "../src/lib/ui/sky.mjs";

const { publicPage } = await import("@/lib/booking/public-page");
const { bookingInput, visitAction, offersQuery } = await import("@/lib/booking/public-input");
const { TRADES } = await import("../src/lib/trades/presets.mjs");

const day = (weekday, opens, closes) => ({ weekday, is_open: Boolean(opens), opens_at: opens || "09:00", closes_at: closes || "17:00" });

test("godziny otwarcia łączą sąsiednie dni o tych samych godzinach", () => {
  const lines = openingLines([1, 2, 3, 4, 5].map(item => day(item, "09:00", "17:00")).concat([day(6, "10:00", "14:00"), day(7)]));
  assert.deepEqual(lines, [{ days: "pn.–pt.", time: "9:00–17:00" }, { days: "sob.", time: "10:00–14:00" }, { days: "niedz.", time: "zamknięte" }]);
  assert.deepEqual(openingLines([1, 2, 3, 4, 5, 6, 7].map(item => day(item))), [], "firma bez godzin nie pokazuje samego „zamknięte”");
});

test("niebo zna porę dnia: noc z gwiazdami, południe z wysokim słońcem, zachód z ciepłym horyzontem", () => {
  const night = skyScene("2026-12-22", 0), noon = skyScene("2026-06-21", 780), { sunset } = sunTimes("2026-06-21"), dusk = skyScene("2026-06-21", sunset);
  assert.equal(night.stars, 1); assert.equal(noon.stars, 0);
  assert.ok(noon.sun.altitude > 55 && noon.moon.altitude < -55);
  assert.ok(Math.abs(sunAltitude("2026-06-21", sunset) + 0.833) < 0.5, "słońce zachodzi na horyzoncie");
  const [red, , blue] = [1, 3, 5].map(at => parseInt(dusk.low.slice(at, at + 2), 16));
  assert.ok(red > blue + 60, "o zachodzie przy horyzoncie jest ciepło"); assert.match(dusk.top, /^#[0-9a-f]{6}$/); assert.match(dusk.mid, /^#[0-9a-f]{6}$/);
});

const settings = {
  trade: "fryzjer", mode: "visits", slug: "salon", online_enabled: true, intro: "Zapraszamy", rules: "", slot_step_min: 30, lead_time_min: 60, horizon_days: 30, buffer_min: 0, break_start: null, break_end: null, closed_on_holidays: true,
  auto_confirm: true, choose_resource: true, cancel_window_h: 12, checkin_time: "15:00", checkout_time: "11:00", min_nights: 2, client_fields: [{ key: "a", label: "Uwagi", placeholder: "", ask_online: true }, { key: "b", label: "Wewnętrzne", placeholder: "", ask_online: false }], confirm_email: true,
  deposit_mode: "none", deposit_percent: 30, deposit_fixed_gr: null, deposit_kind: "zaliczka", deposit_days: 3, deposit_release: false, deposit_terms: "", pay_name: "Salon", pay_account: "61109010140000071219812874", pay_blik: "+48600100200",
};
const person = (id, values = {}) => ({ id, kind: "person", name: id, description: "", features: [], photos: [], deposit_gr: null, tone: 0, capacity: 1, price_gr: null, hours: null, online: true, is_active: true, position: 0, ...values });
const service = (id, values = {}) => ({ id, name: id, description: "", features: [], photos: [], deposit_gr: null, prep_note: "tajne", duration_min: 60, price_gr: 10000, price_from: false, capacity: 1, place: "onsite", resource_ids: [], recall_days: 30, fixed_times: [], online: true, tone: 0, is_active: true, position: 0, ...values });
const config = values => ({ settings, services: [], resources: [], hours: [], business: { name: "Salon", address: "", phone: "", email: "prywatny@example.com", industry: "", reviewUrl: "", logoUrl: "http://niebezpieczne.example/logo.png" }, mailboxes: [], googleConnected: false, bookingUrl: "", feedUrl: "tajny-link", accountHint: "27114020040000300201355387", ...values });

test("strona publiczna pokazuje tylko to, co można zarezerwować", () => {
  const page = publicPage(config({
    resources: [person("Ania"), person("Kasia"), person("Ukryta", { online: false }), person("Zwolniona", { is_active: false })],
    services: [service("Strzyżenie"), service("Tylko Ania", { resource_ids: ["Ania"] }), service("Tylko ukryta", { resource_ids: ["Ukryta"] }), service("Wyłączona", { online: false }), service("Grupa", { capacity: 8 })],
  }));
  assert.deepEqual(page.services.map(item => item.name), ["Strzyżenie", "Tylko Ania", "Grupa"]);
  assert.deepEqual(page.services[0].people.map(item => item.id), ["Ania", "Kasia"]);
  assert.deepEqual(page.services[1].people, [], "przy jednej osobie nie ma czego wybierać");
  assert.equal(page.services[2].maxPeople, 8);
  assert.deepEqual(page.fields.map(item => item.label), ["Uwagi"]);
  const text = JSON.stringify(page);
  for (const secret of ["prywatny@example.com", "tajny-link", "27114020040000300201355387", "tajne", "Ukryta", "Zwolniona", "niebezpieczne"]) assert.ok(!text.includes(secret), `na stronie publicznej nie może być: ${secret}`);
  const uploaded = config({}); uploaded.business.logoUrl = "/logo/3f2c1a90-5b7d-4e21-9c3a-0a1b2c3d4e5f.jpg";
  assert.equal(publicPage(uploaded).logoUrl, uploaded.business.logoUrl, "logo wgrane do aplikacji widać");
});

test("noclegi pokazują pokoje zamiast usług", () => {
  const page = publicPage(config({ settings: { ...settings, trade: "noclegi", mode: "stays" }, services: [service("Śniadanie")], resources: [person("Domek", { kind: "room", capacity: 4, price_gr: 30000 }), person("Remont", { kind: "room", online: false })] }));
  assert.ok(page.stays); assert.equal(page.services.length, 0); assert.deepEqual(page.rooms.map(item => item.name), ["Domek"]); assert.equal(page.maxGuests, 4); assert.equal(page.minNights, 2); assert.deepEqual(page.opening, []);
});

test("zaliczka jest widoczna przed rezerwacją, a numer konta dopiero po niej", () => {
  const asking = { ...settings, deposit_mode: "percent", deposit_terms: "Zwracamy do 14 dni przed terminem." };
  const page = publicPage(config({ settings: asking, services: [service("Tort"), service("Konsultacja", { deposit_gr: 0 }), service("Wesele", { deposit_gr: 50000, price_gr: 200000 }), service("Bez ceny", { price_gr: null })] }));
  assert.deepEqual(page.deposit, { kind: "zaliczka", days: 3, terms: "Zwracamy do 14 dni przed terminem.", rule: "30% ceny" });
  assert.deepEqual(page.services.map(item => item.depositGr), [3000, null, 50000, null]);
  for (const secret of ["61109010140000071219812874", "600100200"]) assert.ok(!JSON.stringify(page).includes(secret), "danych do wpłaty nie ma na stronie publicznej");
  assert.equal(publicPage(config({ services: [service("Wesele", { deposit_gr: 50000 })] })).deposit, null, "wyłączone zaliczki wyłączają też kwoty przy usługach");
  assert.equal(publicPage(config({ services: [service("Wesele", { deposit_gr: 50000 })] })).services[0].depositGr, null);
  assert.equal(publicPage(config({ settings: { ...asking, deposit_mode: "fixed", deposit_fixed_gr: 20000 } })).deposit.rule, "200 zł");
  assert.equal(publicPage(config({ settings: { ...asking, deposit_mode: "chosen" } })).deposit.rule, "");
});

test("usługa i pokój niosą na stronę zdjęcia, opis i cechy", () => {
  const photo = { id: "3f2c1a90-5b7d-4e21-9c3a-0a1b2c3d4e5f", width: 1600, height: 1067 };
  const page = publicPage(config({ resources: [person("Ania", { photos: [photo] }), person("Kasia")], services: [service("Strzyżenie", { photos: [photo], features: ["Kawa"], description: "Z myciem." })] }));
  assert.deepEqual([page.services[0].photos, page.services[0].features, page.services[0].description], [[photo], ["Kawa"], "Z myciem."]);
  assert.deepEqual(page.services[0].people.map(item => item.photo), [photo, null]);
});

const visit = { kind: "visit", serviceId: "4a4b7a0e-7a0c-4a51-9a55-0d8f3a3f7b11", start: "2027-01-07T11:30:00.000Z", name: "Olga Nowak", phone: "600 100 200" };
test("formularz klienta: poprawny telefon, bez linków w danych do e-maila", () => {
  const good = bookingInput.safeParse(visit);
  assert.ok(good.success); assert.equal(good.data.phone, "+48600100200"); assert.equal(good.data.marketing, false, "zgoda nie jest domyślna");
  for (const [field, value] of [["name", "Wygrana www.zle.pl"], ["name", "O"], ["phone", "123"], ["phone", ""], ["email", "nie-mail"], ["address", "https://zle.pl"], ["start", "jutro"]]) assert.ok(!bookingInput.safeParse({ ...visit, [field]: value }).success, `${field}: ${value}`);
  assert.equal(good.data.deposit, null); assert.equal(bookingInput.safeParse({ ...visit, deposit: 3000 }).data.deposit, 3000); assert.ok(!bookingInput.safeParse({ ...visit, deposit: -1 }).success);
  assert.ok(visitAction.safeParse({ action: "deposit", on: true }).success); assert.ok(!visitAction.safeParse({ action: "deposit" }).success);
  assert.ok(!visitAction.safeParse({ action: "delete" }).success); assert.ok(!offersQuery.safeParse({ arrival: "2027-02-30", departure: "2027-03-02" }).success);
});

test("każda branża ma stronę rezerwacji z poprawną odmianą", () => {
  for (const trade of TRADES) {
    const page = publicPage(config({ settings: { ...settings, trade: trade.key, mode: trade.mode } }));
    assert.ok(page.words.next && page.words.yours && page.words.booked, trade.key);
  }
});
