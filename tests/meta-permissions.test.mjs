import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const start = await readFile(new URL("../src/app/api/integrations/meta/start/route.ts", import.meta.url), "utf8");
const callback = await readFile(new URL("../src/app/api/integrations/meta/callback/route.ts", import.meta.url), "utf8");
const reply = await readFile(new URL("../src/lib/inbox/send.ts", import.meta.url), "utf8");
const webhook = await readFile(new URL("../src/app/api/webhooks/meta/route.ts", import.meta.url), "utf8");

test("Meta OAuth requests comment scopes and validates Facebook and Instagram separately", () => {
  assert.match(start, /pages_manage_engagement/);
  assert.match(start, /instagram_manage_comments/);
  assert.match(callback, /pages_manage_engagement/);
  assert.match(callback, /instagram_manage_comments/);
});

test("public comment replies require their channel permission and page moderation task", () => {
  assert.match(reply, /facebook_comments.*pages_manage_engagement/);
  assert.match(reply, /instagram_comments.*instagram_manage_comments/);
  assert.match(reply, /page\.tasks\.includes\("MODERATE"\)/);
});

test("Meta webhook normalization ignores a Page or Instagram account's own comments", () => {
  assert.equal((webhook.match(/String\(from\?\.id \|\| ""\) === entryId/g) || []).length, 2);
});

test("connecting Meta subscribes each Page to webhook events", async () => {
  const { subscribeMetaPageWebhooks } = await import("../src/lib/integrations/meta-graph.mjs");
  let request;
  const ok = await subscribeMetaPageWebhooks({ pageId: "12345", pageAccessToken: "x".repeat(40) }, { fetchImpl: async (url, init) => { request = { url: String(url), init }; return Response.json({ success: true }); } });
  assert.equal(ok, true);
  assert.match(request.url, /\/12345\/subscribed_apps$/);
  assert.equal(new URLSearchParams(request.init.body).get("subscribed_fields"), "messages,feed");
  assert.match(callback, /subscribeMetaPageWebhooks\(/);
});

test("Meta login asks for business pages again and disconnect removes every stored trace", async () => {
  assert.match(start, /"business_management"/);
  assert.match(start, /auth_type: "rerequest"/);
  const migration = await readFile(new URL("../supabase/migrations/0090_meta_disconnect_cleanup.sql", import.meta.url), "utf8");
  const disconnect = migration.slice(migration.indexOf("function public.disconnect_meta"), migration.indexOf("function public.store_meta_connection"));
  assert.match(disconnect, /delete from asystent_private\.integration_oauth_tokens/);
  assert.match(disconnect, /delete from public\.organization_integrations/);
  assert.match(disconnect, /delete from public\.organization_meta_pages/);
  const store = migration.slice(migration.indexOf("function public.store_meta_connection"), migration.indexOf("function public.select_meta_page"));
  assert.match(store, /delete from public\.organization_meta_pages where organization_id = target_organization_id/);
  assert.doesNotMatch(store, /set is_available = false/);
  assert.match(migration, /page_tasks && array\['CREATE_CONTENT','MANAGE'\]/);
});

test("Meta diagnostics are owner-only and never return tokens", async () => {
  const debug = await readFile(new URL("../src/app/api/integrations/meta/debug/route.ts", import.meta.url), "utf8");
  assert.match(debug, /role !== "owner"/);
  assert.doesNotMatch(debug, /accessToken:|access_token:/);
  assert.match(debug, /no-store/);
  assert.match(callback, /console\.info\("Meta pages discovered"/);
  assert.doesNotMatch(callback.slice(callback.indexOf("Meta pages discovered"), callback.indexOf("Meta pages discovered") + 400), /accessToken/);
});

test("manual and scheduled publishing accept the same Page tasks as Page selection", async () => {
  const scheduler = await readFile(new URL("../src/app/api/internal/social-scheduler/route.ts", import.meta.url), "utf8");
  assert.match(scheduler, /!canPublishToMetaPage\(page\.tasks\)/);
  assert.doesNotMatch(scheduler, /includes\("CREATE_CONTENT"\)/);
  const read = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");
  const body = sql => {
    const text = sql.replace(/\r\n/g, "\n");
    const from = text.indexOf("function public.begin_manual_meta_publication");
    return text.slice(from, text.indexOf("$function$;", from));
  };
  const before = body(await read("0021_manual_meta_publication.sql"));
  const after = body(await read("0091_meta_publish_manage_task.sql"));
  // Zmienia się wyłącznie warunek zadań strony; cała reszta kontroli dostępu zostaje.
  assert.equal(after, before.replace("p.page_tasks @> array['CREATE_CONTENT']::text[]", "p.page_tasks && array['CREATE_CONTENT','MANAGE']::text[]"));
  assert.notEqual(after, before);
});
