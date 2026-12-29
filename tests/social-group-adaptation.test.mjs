import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";

const revise = await readFile(new URL("../src/app/api/social/posts/revise/route.ts", import.meta.url), "utf8");
const social = await readFile(new URL("../src/app/social/social-workspace.tsx", import.meta.url), "utf8");
const posts = await readFile(new URL("../src/app/social/posts-workspace.tsx", import.meta.url), "utf8");
const migration = await readFile(new URL("../supabase/migrations/0069_remove_autoreklama.sql", import.meta.url), "utf8");
const exists = path => access(new URL(path, import.meta.url)).then(() => true, () => false);

test("dopasowanie posta do grup FB i doradca płatnych reklam są usunięte", async () => {
  assert.equal(await exists("../src/app/social/group-adaptation.tsx"), false);
  assert.equal(await exists("../src/app/social/ad-advisor.tsx"), false);
  assert.equal(await exists("../src/app/api/social/ad-plan/route.ts"), false);
  assert.doesNotMatch(social, /"groups"|"ads"|Grupy FB|AdAdvisor|GroupAdaptation/);
  assert.doesNotMatch(posts, /GroupAdaptation/);
  assert.doesNotMatch(revise, /groupSchema|GROUP_INSTRUCTIONS|facebookGroup/);
});

test("poprawianie posta wymaga polecenia i zostaje przy zadaniu post_generation", () => {
  assert.match(revise, /const aiTask = "post_generation"/);
  assert.match(revise, /Wpisz polecenie dla AI/);
});

test("autoreklama module is fully removed", async () => {
  assert.equal(await exists("../src/app/autoreklama/page.tsx"), false);
  assert.equal(await exists("../src/app/api/autoreklama/generate/route.ts"), false);
  assert.match(migration, /drop table if exists public\.organization_ad_groups/);
  assert.match(migration, /delete from public\.system_feature_flags where feature_key = 'autoreklama'/);
});
