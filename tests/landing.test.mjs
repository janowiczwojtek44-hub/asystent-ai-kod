import test from "node:test";
import assert from "node:assert/strict";
import { comparePlans } from "../src/app/landing/compare-plans.ts";
import { access, readFile } from "node:fs/promises";
import { monthlyTimeBack } from "../src/lib/time-saved.ts";
import { needsAccount } from "../src/lib/auth/next-path.mjs";
import { recallLabel, TRADES } from "../src/lib/trades/presets.mjs";
import { STORIES, STREET, streetFor } from "../src/lib/trades/stories.mjs";
import { deepSky, whiteContrast } from "../src/lib/ui/sky.mjs";
import { tidy } from "../src/lib/ui/typo.mjs";

test("biały tekst na niebie jest czytelny o każdej porze doby", () => {
  for (const day of ["2026-05-20", "2026-12-22"]) for (let minutes = 0; minutes < 1440; minutes += 1) {
    const sky = deepSky(day, minutes);
    for (const part of ["top", "deep"]) assert.ok(whiteContrast(sky[part]) >= 4.5, `${day} ${minutes} ${part} ${sky[part]} ${whiteContrast(sky[part])}`);
  }
});

test("licznik godzin na stronie głównej liczy tak samo jak aplikacja", () => {
  const back = monthlyTimeBack({ messages: 12, visits: 25, posts: 2 });
  assert.equal(Math.round(back.total / 60), 38);
  assert.equal(back.total, back.messages + back.visits + back.posts);
  assert.equal(monthlyTimeBack({ messages: 0, visits: 0, posts: 0 }).total, 0);
  assert.equal(monthlyTimeBack({ messages: -5, visits: 0, posts: 0 }).total, 0);
});

test("droższy plan pokazuje tylko to, co ma ponad tańszy", () => {
  const offer = (name, price, features) => ({ id: name, name, price, description: "", features });
  const [basic, full] = comparePlans([offer("Pełny", "49,99", ["Skrzynka", "Kalendarz", "Oferty"]), offer("Mały", "29,99", ["Skrzynka", "Kalendarz"])]);
  assert.deepEqual([basic.name, basic.value, basic.includes, basic.features], ["Mały", "29,99 zł", "", ["Skrzynka", "Kalendarz"]]);
  assert.deepEqual([full.name, full.value, full.includes, full.features], ["Pełny", "49,99 zł", "Mały", ["Oferty"]]);
  // Plan, który nie zawiera tańszego, pokazuje całą swoją listę.
  assert.deepEqual(comparePlans([offer("A", "10", ["x"]), offer("B", "20", ["y"])])[1].features, ["y"]);
  assert.equal(comparePlans([offer("Firma", "do ustalenia", [])])[0].value, "do ustalenia");
});

test("jednoliterowe słowa nie zostają na końcu wiersza", () => {
  assert.equal(tidy("Wolne terminy w tym tygodniu i o każdej porze"), "Wolne terminy w\u00a0tym tygodniu i\u00a0o\u00a0każdej porze");
  assert.equal(tidy("Po 120 zł za 40 m²"), "Po 120\u00a0zł za 40\u00a0m²");
  assert.equal(tidy("Auto i ławka"), "Auto i\u00a0ławka");
});

test("każda branża ma swój dom, szyld, podgląd linku i miejsce w mapie strony", async () => {
  const street = await readFile("src/app/landing/street.tsx", "utf8"), houses = street.slice(street.indexOf("const HOUSES")), signs = street.slice(street.indexOf("const SIGNS"), street.indexOf("const Sign ="));
  for (const { key } of STORIES) {
    assert.match(houses, new RegExp(`^  "?${key}"?: <`, "m"), `brak domu: ${key}`);
    await access(`public/og/${key}.jpg`);
    assert.equal(streetFor(key).length, STREET.length);
    assert.ok(streetFor(key).includes(key) && new Set(streetFor(key)).size === STREET.length, key);
  }
  for (const [, name] of houses.matchAll(/(?:sign|name)="([a-z]+)"/g)) assert.match(signs, new RegExp(`^  ${name}: <`, "m"), `brak szyldu: ${name}`);
  for (const { key } of TRADES) await access(`public/og/r-${key}.jpg`);
  assert.match(await readFile("src/app/sitemap.ts", "utf8"), /STORIES\.map\(story => \(\{ url: `\$\{SITE_URL\}\/dla\/\$\{story\.key\}`/);
});

test("aplikację można dodać do ekranu telefonu", async () => {
  const manifest = JSON.parse(await readFile("public/manifest.webmanifest", "utf8"));
  assert.equal(manifest.display, "standalone");
  for (const { src } of manifest.icons) await access(`public${src}`);
  for (const file of ["favicon.ico", "icon.svg", "apple-touch-icon.png", "og.jpg"]) await access(`public/${file}`);
  for (const { url } of manifest.shortcuts) assert.ok(needsAccount(new URL(url, "https://x").pathname), url);
  // Klient firmy nie instaluje aplikacji właściciela ze strony rezerwacji, wizyty ani oferty.
  for (const page of ["r/[slug]", "wizyta/[token]", "oferta/[token]"]) assert.match(await readFile(`src/app/${page}/page.tsx`, "utf8"), /manifest: null/);
});

test("odstęp zaproszenia czyta się po polsku", () => {
  assert.deepEqual([7, 14, 28, 30, 42, 60, 90, 180, 365, 10].map(recallLabel), ["po tygodniu", "po 2 tygodniach", "po 4 tygodniach", "po miesiącu", "po 6 tygodniach", "po 2 miesiącach", "po 3 miesiącach", "po pół roku", "po roku", "po 10 dniach"]);
});

test("trzy plany: każdy droższy mówi tylko, co dochodzi", () => {
  const offer = (name, price, features) => ({ id: name, name, price, description: "", features });
  const calendar = ["Kalendarz wizyt", "Statystyki"], assistant = ["Kalendarz wizyt", "Jedna skrzynka", "Statystyki"], all = ["Kalendarz wizyt", "Jedna skrzynka", "Oferty PDF", "Statystyki"];
  const plans = comparePlans([offer("Komplet", "69", all), offer("Kalendarz", "29", calendar), offer("Asystent", "49", assistant)]);
  assert.deepEqual(plans.map(plan => [plan.name, plan.value, plan.monthly, plan.includes, plan.features]), [
    ["Kalendarz", "29 zł", true, "", calendar], ["Asystent", "49 zł", true, "Kalendarz", ["Jedna skrzynka"]], ["Komplet", "69 zł", true, "Asystent", ["Oferty PDF"]],
  ]);
});
