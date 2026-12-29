import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { listMetaMessengerContacts } from "../src/lib/integrations/meta-graph.mjs";
import { EXCLUSION_KINDS, matchesExclusion, normalizeExclusion } from "../src/lib/inbox/exclusions.mjs";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("Messenger contacts come from the Page's conversations, without the Page itself", async () => {
  let requested;
  const fetchImpl = async url => {
    requested = new URL(url);
    return Response.json({ data: [
      { updated_time: "2026-12-12T10:00:00+0000", participants: { data: [{ id: "111222333", name: "Mama" }, { id: "999", name: "Moja strona" }] } },
      { updated_time: "2026-12-11T10:00:00+0000", participants: { data: [{ id: "111222333", name: "Mama" }, { id: "999", name: "Moja strona" }] } },
      { updated_time: "2026-12-10T10:00:00+0000", participants: { data: [{ id: "bad id", name: "Zły" }, { id: "999", name: "Moja strona" }] } },
    ] });
  };
  const contacts = await listMetaMessengerContacts({ pageId: "999", pageAccessToken: "p".repeat(40) }, { fetchImpl });
  assert.equal(requested.hostname, "graph.facebook.com");
  assert.match(requested.pathname, /\/999\/conversations$/);
  assert.equal(requested.searchParams.get("platform"), "messenger");
  assert.deepEqual(contacts, [{ id: "111222333", name: "Mama", updatedAt: "2026-12-12T10:00:00+0000" }]);
});

test("a Messenger exclusion matches only that person's Messenger ID", () => {
  assert.ok(EXCLUSION_KINDS.includes("messenger"));
  assert.equal(normalizeExclusion("messenger", " 111222333 "), "111222333");
  assert.equal(normalizeExclusion("messenger", "Mama"), null);
  const rules = [{ kind: "messenger", value: "111222333" }];
  assert.equal(matchesExclusion("111222333", rules), true);
  assert.equal(matchesExclusion("1112223334", rules), false);
  assert.equal(matchesExclusion("mama@example.com", rules), false);
});

test("the database accepts the messenger kind", () => {
  const sql = read("supabase/migrations/0084_messenger_exclusions.sql");
  assert.match(sql, /kind = any \(array\['email'::text, 'domain'::text, 'phone'::text, 'contact'::text, 'messenger'::text\]\)/i);
});

test("excluding a Messenger conversation from the inbox stores it as a Messenger exclusion", () => {
  const route = read("src/app/api/inbox/exclusions/route.ts");
  assert.match(route, /item\.channel === "messenger" \? "messenger"/);
  assert.match(route, /messengerId/);
  const picker = read("src/app/api/inbox/exclusions/messenger/route.ts");
  assert.match(picker, /listMetaMessengerContacts\(/);
  assert.match(picker, /getInboxActor\(\)/);
});
