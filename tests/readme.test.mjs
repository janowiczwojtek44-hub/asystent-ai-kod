import test from "node:test";
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { redactPersonalData } from "../packages/redact-pl/index.mjs";

const read = async path => (await readFile(path, "utf8")).replace(/\r\n/g, "\n");
const readme = await read("README.md");
const all = pattern => [...readme.matchAll(pattern)].map(match => match[1]);

test("każdy plik i folder, do którego prowadzi README, istnieje", async () => {
  const links = all(/\]\((?!https?:|#)([^)]+)\)/g), folders = all(/^\| `([\w.-]+\/[\w./-]+)` \|/gm);
  assert.ok(links.length >= 15 && folders.length >= 10, `${links.length} odnośników, ${folders.length} folderów`);
  for (const path of [...links, ...folders]) await access(path);
});

test("przykład maskowania daje dokładnie taki wynik", () => {
  const [, input, hidden] = /redactPersonalData\("([^"]+)"\)\.text;\n\/\/ (.+)\n/.exec(readme);
  assert.equal(redactPersonalData(input).text, hidden);
});

test("polecenia, narzędzia MCP, znak w linku i progi z README są takie jak w kodzie", async () => {
  const { scripts } = JSON.parse(await read("package.json"));
  for (const name of all(/`npm run ([\w:-]+)`/g)) assert.ok(scripts[name], name);
  const tools = await read("src/lib/mcp/booking-tools.ts");
  const [, first, second] = /dwoma narzędziami: `(\w+)` i `(\w+)`/.exec(readme);
  assert.deepEqual([...tools.matchAll(/^\s+name: "(\w+)", title:/gm)].map(match => match[1]), [first, second]);
  await access("src/app/api/mcp/route.ts");
  const { ORIGINS } = await import("../src/lib/booking/origin.mjs"), { ENOUGH } = await import("../src/lib/quotes/acceptance.mjs");
  assert.ok(ORIGINS.includes(/\?z=(\w+)/.exec(readme)[1]));
  assert.equal(Number(/Po (\d+) ofertach/.exec(readme)[1]), ENOUGH);
  const [, firms] = /group by f\.trade, f\.asked having count\(\*\)>=(\d+)/.exec(await read("supabase/migrations/0107_deposit_effect.sql"));
  assert.ok(readme.includes(`od ${firms} firm w każdej z dwóch porównywanych grup`));
});
