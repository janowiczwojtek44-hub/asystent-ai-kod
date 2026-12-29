import assert from "node:assert/strict";
import test from "node:test";
import { factLine, featureLine, hasDetails, MAX_FEATURES, ownFeature, photoSet, rememberedFeatures, splitFeatures } from "../src/lib/booking/showcase.mjs";

test("features read like a sentence, names written with capitals stay as they are", () => {
  assert.equal(featureLine(["Wi-Fi", "Prywatna łazienka", "Kuchnia"]), "Wi-Fi, prywatna łazienka, kuchnia");
  assert.equal(featureLine(["TV", "Faktura VAT", "Łóżeczko dla dziecka"]), "TV, faktura VAT, łóżeczko dla dziecka");
  assert.equal(featureLine(["2 łazienki", "sauna"]), "2 łazienki, sauna");
  assert.equal(featureLine(["Parking", "Taras", "Kominek"], 2), "parking, taras");
  assert.equal(featureLine([]), "");
});

test("short facts skip empty ones and never leave a unit alone on the next line", () => {
  assert.equal(factLine(["do 4 osób", "", "380 zł za noc", null, "zaliczka 228 zł"]), "do 4\u00a0osób, 380\u00a0zł za noc, zaliczka 228\u00a0zł");
  assert.equal(factLine(["1 godz. 30 min", "od 1 250,50 zł"]), "1\u00a0godz. 30\u00a0min, od 1 250,50\u00a0zł");
  assert.equal(factLine([]), "");
});

test("the owner's own words start with a capital, like the ready ones", () => {
  assert.equal(ownFeature("  miejsce   na ognisko "), "Miejsce na ognisko");
  assert.equal(ownFeature("łódka w cenie"), "Łódka w cenie");
  assert.equal(ownFeature("eKSiążka"), "eKSiążka", "własna pisownia zostaje");
  assert.equal(ownFeature("   "), "");
});

test("details open only when there is more to see than on the list", () => {
  const item = { description: "", features: [], photos: [] };
  assert.equal(hasDetails(item), false);
  assert.equal(hasDetails({ ...item, description: "Strzyżenie z myciem i stylizacją." }), false, "krótki opis mieści się na liście");
  assert.equal(hasDetails({ ...item, description: "a".repeat(121) }), true);
  assert.equal(hasDetails({ ...item, description: "Pierwsza linia\nDruga linia\nTrzecia linia" }), true, "kilka akapitów");
  assert.equal(hasDetails({ ...item, features: ["Taras"] }), true);
  assert.equal(hasDetails({ ...item, photos: [{ id: "x", width: 1600, height: 1200 }] }), true);
});

test("the browser gets both sizes of a photo with their real widths", () => {
  assert.deepEqual(photoSet({ id: "0f8fad5b-d9cb-469f-a165-70867728950e", width: 1600, height: 1200 }), {
    src: "/zdjecie/0f8fad5b-d9cb-469f-a165-70867728950e-s.jpg",
    srcSet: "/zdjecie/0f8fad5b-d9cb-469f-a165-70867728950e-s.jpg 640w, /zdjecie/0f8fad5b-d9cb-469f-a165-70867728950e.jpg 1600w",
  });
  assert.match(photoSet({ id: "0f8fad5b-d9cb-469f-a165-70867728950e", width: 900, height: 1200 }).srcSet, / 480w, .* 900w$/, "zdjęcie pionowe");
  assert.equal(photoSet({ id: "0f8fad5b-d9cb-469f-a165-70867728950e", width: 500, height: 400 }).srcSet, undefined, "mały oryginał ma jeden rozmiar");
});

test("several amenities can be typed at once", () => {
  assert.deepEqual(splitFeatures("wspólna kuchnia, grill;sauna\n  "), ["Wspólna kuchnia", "Grill", "Sauna"]);
  assert.deepEqual(splitFeatures(""), []);
  assert.deepEqual(splitFeatures(undefined), []);
  assert.ok(MAX_FEATURES >= 30);
});

test("amenities added to one room are offered again at the next one", () => {
  const items = [{ features: ["Wi-Fi", "Wspólna kuchnia"] }, { features: ["wspólna kuchnia", "Widok na staw"] }, {}, { features: null }];
  assert.deepEqual(rememberedFeatures(items, ["Wi-Fi", "Kuchnia"]), ["Wspólna kuchnia", "Widok na staw"], "bez gotowych i bez powtórzeń");
  assert.deepEqual(rememberedFeatures([], ["Wi-Fi"]), []);
});

test("rooms described one by one are worth opening", () => {
  assert.equal(hasDetails({ description: "", features: [], photos: [], units: [{ id: "a", tag: "nr 4", note: "widok na staw" }] }), true);
});
