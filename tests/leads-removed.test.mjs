import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { SCREENS } from "../src/lib/auth/next-path.mjs";

const root = new URL("../", import.meta.url);
const files = readdirSync(new URL("src", root), { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && /\.(ts|tsx|mjs|mts)$/.test(entry.name)).map(entry => `${entry.parentPath}/${entry.name}`);

test("moduł Leady jest usunięty: ani ekranu, ani API, ani zapytań do map i wyszukiwarek", () => {
  for (const path of ["src/app/leads", "src/app/api/leads", "src/lib/leads"]) assert.equal(existsSync(new URL(path, root)), false, path);
  assert.ok(!SCREENS.includes("/leads"));
  assert.ok(files.length > 200, `przejrzane pliki: ${files.length}`);
  const mentions = files.filter(file => /tavily|overpass|nominatim|from\("lead|["'`/]leads["'`/?]|\bLead(y|ów|ach)\b/i.test(readFileSync(file, "utf8")));
  assert.deepEqual(mentions, []);
});

test("oferta nie obiecuje Leadów, a po module nie zostają dane w bazie", () => {
  const sql = name => readFileSync(new URL(`supabase/migrations/${name}.sql`, root), "utf8").replace(/--.*$/gm, "");
  assert.match(sql("0094_leads_module_off"), /array_remove\(feature_keys, 'leads'\)/);
  const removal = sql("0096_remove_leads");
  for (const line of ["drop table public.leads;", "drop table public.lead_searches;", "delete from public.system_feature_flags where feature_key = 'leads';"]) assert.ok(removal.includes(line), line);
  assert.doesNotMatch(removal, /cascade/i);
});
