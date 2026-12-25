import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");
const route = await read("../src/app/api/plans/trial/route.ts");
const page = await read("../src/app/plans/page.tsx");
const card = await read("../src/app/plans/trial-card.tsx");
const shell = await read("../src/app/app-shell.tsx");

test("starting a trial checks the request origin before calling the database", () => {
  const origin = route.indexOf("hasSameOrigin(request)");
  const rpc = route.indexOf('rpc("start_free_trial")');
  assert.ok(origin >= 0 && rpc > origin);
});

test("trial errors map to clear Polish messages and statuses", () => {
  assert.match(route, /trial_used[\s\S]*Okres próbny został już wykorzystany na tym koncie lub w tej firmie\./);
  assert.match(route, /has_plan[\s\S]*Masz już aktywny plan — okres próbny nie jest potrzebny\./);
  assert.match(route, /not_owner[\s\S]*Okres próbny może uruchomić właściciel firmy\./);
  assert.match(route, /status: 201/);
});

test("plans page is open to every signed-in user, including before onboarding", () => {
  assert.doesNotMatch(page, /redirect\("\/onboarding"\)/);
  assert.match(page, /Dokończ profil firmy/);
  assert.match(page, /<TrialCard/);
});

test("trial card offers three free days with a single primary action", () => {
  assert.match(card, /3 dni za darmo/);
  assert.match(card, /Zacznij 3 dni za darmo/);
  assert.match(card, /\/api\/plans\/trial/);
});

test("app shell shows the remaining trial time", () => {
  assert.match(shell, /rpc\("get_free_trial_status"\)/);
  assert.match(shell, /Okres próbny: zostało/);
});

test("an unavailable trial gets its own clear message instead of a generic failure", () => {
  assert.match(route, /trial_unavailable[\s\S]*status: 409[\s\S]*Okres próbny nie jest dostępny dla tego konta/);
});

test("the trial card says only the owner can start the trial", () => {
  assert.doesNotMatch(card, /właściciel lub administrator/);
  assert.match(card, /trial_unavailable/);
});

test("3 dni za darmo dają wszystkie funkcje: właścicielowi i firmie, bez nadpisywania ustawień administratora", async () => {
  const sql = await readFile(new URL("../supabase/migrations/0089_trial_all_features.sql", import.meta.url), "utf8");
  assert.match(sql, /interval '3 days'/);
  assert.match(sql, /from public\.system_feature_flags f where f\.feature_key <> 'maintenance_mode'/);
  assert.match(sql, /foreach feature in array all_features loop/);
  assert.match(sql, /insert into public\.organization_feature_entitlements[\s\S]*on conflict\(organization_id,feature_key\) do nothing/);
  assert.match(sql, /security definer/);
  assert.doesNotMatch(sql, /foreach feature in array pkg\.feature_keys/);
});
