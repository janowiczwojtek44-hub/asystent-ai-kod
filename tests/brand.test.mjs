import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { BRAND, BRAND_FULL } from "../src/lib/brand.mjs";

const files = readdirSync("src", { recursive: true }).map(String).filter(file => /\.(tsx?|mjs)$/.test(file)).map(file => join("src", file));

test("the installed app carries the current name", () => {
  const manifest = JSON.parse(readFileSync("public/manifest.webmanifest", "utf8"));
  assert.deepEqual([manifest.name, manifest.short_name], [BRAND_FULL, BRAND]);
});

test("the former name stays only where it is still true", () => {
  // Rodzaj programu („asystent AI klienta”, „Asystent AI dla fryzjerów”) i kafelek z modelem AI to nie nazwa aplikacji.
  const allowed = ["src/lib/brand.mjs", "src/lib/legal.ts", "src/lib/inbox/automated.mjs", "src/app/admin/system-settings.tsx", "src/app/dla/[branza]/page.tsx", "src/app/integrations/page.tsx"];
  const found = files.filter(file => /Asysten(t|ta|cie|tem|towi) AI/.test(readFileSync(file, "utf8"))).map(file => file.replaceAll("\\", "/")).sort();
  assert.deepEqual(found, allowed.sort());
});

test("graphics show the address and phone only when the owner asks for it", () => {
  const poster = readFileSync("src/app/plakat/poster-studio.tsx", "utf8"), sheet = readFileSync("src/app/calendar/share-sheet.tsx", "utf8"), choice = readFileSync("src/app/calendar/contact-choice.tsx", "utf8");
  assert.match(choice, /useState\(false\)/);
  assert.match(choice, /asystent-kontakt:\$\{organizationId\}/, "each company has its own choice");
  assert.match(poster, /\{contact && \(address \|\| phone\) &&/);
  assert.match(poster, /\{contact && phone &&/);
  assert.match(sheet, /phone = contact \? savedPhone : "", address = contact \? config\.business\.address : ""/);
});
