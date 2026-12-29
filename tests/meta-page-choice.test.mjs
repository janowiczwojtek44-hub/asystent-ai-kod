import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";

// Wybór strony na Facebooku: baza odmawia, gdy tę samą stronę obsługuje już inna firma, a właściciel dostaje jasny komunikat.
stub("@/lib/supabase/server", "export const createClient = async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) } });");
stub("@/lib/supabase/organization", "export const getSingleOrganizationMembership = async () => ({ kind: 'single', membership: { organization_id: 'org-1', role: 'owner' } });");
stub("@/lib/supabase/service", "export const createServiceClient = () => ({ rpc: async () => ({ error: globalThis.pageError }) });");
stub("@/lib/release/public-mvp.mjs", "export const arePublicConnectorsEnabled = () => true;");
stub("@/lib/admin/feature-access", "export const hasCustomerFeatureAccess = async () => true; export const META_FEATURES = [];");
const { POST } = await import("@/app/api/integrations/meta/pages/route");
const { NextRequest } = await import("next/server");

test("strona zajęta przez inną firmę: wyjaśnienie bez zdradzania, która to firma", async () => {
  const log = [console.info, console.error]; console.info = console.error = () => {};
  try {
    for (const [code, status, text] of [["23505", 409, /obsługuje już inne konto/], ["42501", 403, /nie jest dostępna/], ["57014", 409, /Nie udało się wybrać/], [null, 200, null]]) {
      globalThis.pageError = code && { code, message: "Firma Kowalski" };
      const response = await POST(new NextRequest("https://example.test/api/integrations/meta/pages", { method: "POST", body: JSON.stringify({ pageId: "111" }), headers: { origin: "https://example.test", host: "example.test" } })), body = await response.json();
      assert.equal(response.status, status, code); if (text) { assert.match(body.error, text); assert.doesNotMatch(body.error, /Kowalski/); } else assert.equal(body.selectedPageId, "111");
    }
  } finally { [console.info, console.error] = log; }
});
