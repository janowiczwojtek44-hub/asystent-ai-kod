import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const files = folder => readdirSync(folder, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? files(join(folder, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(folder, entry.name)] : []);

test("adres po wejściu z linku porządkuje tylko tidyAddress, inaczej „Wstecz” zostawia zły ekran", () => {
  const own = files("src/app").filter(file => readFileSync(file, "utf8").includes("history.replaceState")).map(file => file.replaceAll("\\", "/"));
  // Te miejsca zmieniają adres dopiero po kliknięciu (zamknięcie okna, zakładka, część ekranu), gdy Next.js pilnuje już historii.
  assert.deepEqual(own.sort(), ["src/app/landing/login.tsx", "src/app/social/social-workspace.tsx", "src/app/ui/panes.tsx"]);
  for (const file of own) {
    const effects = readFileSync(file, "utf8").match(/useEffect\(\(\) =>[\s\S]*?\}, \[[^\]]*\]\);/g) || [];
    for (const effect of effects) assert.doesNotMatch(effect, /replaceState|\b(show|back|go|closed)\(/, `${file}: adres zmieniany bez kliknięcia`);
  }
  assert.match(readFileSync("src/lib/ui/address.ts", "utf8"), /setTimeout\([\s\S]+history\.replaceState\(null/);
});

test("ekran przywrócony przez „Wstecz” pobiera świeże dane i do tego czasu nie przyjmuje kliknięć", () => {
  assert.match(readFileSync("src/app/app-shell.tsx", "utf8"), /<FreshOnReturn version=\{crypto\.randomUUID\(\)\}>\{children\}<\/FreshOnReturn>/);
  const source = readFileSync("src/app/fresh-on-return.tsx", "utf8");
  assert.match(source, /inert=\{waiting\}/);
  assert.match(source, /if \(old\) router\.refresh\(\)/);
});
