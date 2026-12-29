import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";
import { PHOTO_DESCRIPTION_RULES, PHOTOS_AT_ONCE, photoSchema, readPhotoDescriptions } from "../src/lib/content/photo-descriptions.mjs";

// Prawdziwa trasa, udawana baza i udawane AI.
stub("@/lib/supabase/server", "export const createClient = async () => globalThis.db;");
stub("@/lib/supabase/organization", "export const getSingleOrganizationMembership = async () => ({ kind: 'single', membership: { organization_id: 'org-1', role: globalThis.role } });");
stub("@/lib/ai/usage", "export const canRecordAiUsage = () => true; export const recordAiUsage = async event => { globalThis.usage.push([event.feature, event.status, event.errorCode]); return true; };");
stub("@/lib/observability/error-log", "export const recordSafeApplicationError = async () => undefined;");
stub("@/lib/ai/provider", `export const providerErrorMessage = code => "komunikat:" + code; export const reservedModel = () => "platform:openrouter:m"; export const taskText = payload => payload.text;
  export const getOrganizationAiProvider = async (org, task, user, options) => { globalThis.options = options; return globalThis.access; };
  export const createAiTaskResponse = async (org, task, request) => { globalThis.asked.push(request); return globalThis.answer; };`);
const { NextRequest } = await import("next/server.js");
const { POST } = await import("@/app/api/social/media/describe/route");
process.env.NEXT_PUBLIC_APP_URL = "https://app.test";

const id = n => `00000000-0000-4000-8000-00000000000${n}`, image = { mimeType: "image/jpeg", data: "QUJDRA==" };
/** Galeria w pamięci. Zapytanie zbiera warunki i stosuje je tak jak baza. */
function world({ assets, texts = {}, ...values }) {
  Object.assign(globalThis, { role: "owner", usage: [], asked: [], access: { ok: true, config: { model: "m" } }, reserve: { data: "rezerwacja", error: null }, answer: { ok: true, payload: { text: JSON.stringify(texts) } }, ...values });
  const from = table => {
    let patch = null, limits = [];
    const run = () => { const hit = assets.filter(row => limits.every(ok => ok(row))); if (patch) hit.forEach(row => Object.assign(row, patch)); return { data: hit.map(row => ({ id: row.id })), error: null }; };
    const query = { select: () => query, update: value => { patch = value; return query; }, eq: (key, value) => { limits.push(row => row[key] === value); return query; }, in: (key, list) => { limits.push(row => list.includes(row[key])); return query; },
      like: (key, value) => { limits.push(row => row[key].startsWith(value.replace("%", ""))); return query; }, maybeSingle: async () => ({ data: { business_name: "Pensjonat", industry: "noclegi", offerings: "" }, error: null }), then: (ok, no) => Promise.resolve(run()).then(ok, no) };
    return table === "business_profiles" || table === "social_media_assets" ? query : assert.fail(table);
  };
  globalThis.db = { auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) }, from, rpc: async name => { assert.equal(name, "reserve_ai_usage"); return globalThis.reserve; } };
  return assets;
}
const asset = (n, more = {}) => ({ id: id(n), organization_id: "org-1", mime_type: "image/jpeg", description: "", ...more });
const post = async (ids, origin = "https://app.test") => {
  const response = await POST(new NextRequest("https://app.test/api/social/media/describe", { method: "POST", body: JSON.stringify({ photos: ids.map(item => ({ id: item, image })) }), headers: { "content-type": "application/json", origin } }));
  return { status: response.status, ...await response.json() };
};

test("odpowiedź AI: opisy w kolejności zdjęć, a z popsutej nic nie wpisujemy", () => {
  assert.deepEqual(readPhotoDescriptions('```json\n{"photo_1":" Altana  nad stawem. ","photo_2":""}\n```', 2), ["Altana nad stawem.", ""]);
  assert.equal(readPhotoDescriptions('{"photo_1":"Altana"}', 2), null); assert.equal(readPhotoDescriptions("Altana", 1), null);
  assert.equal(readPhotoDescriptions('{"photo_1":"Altana 池塘"}', 1), null, "wtrącone obce litery");
  assert.ok(readPhotoDescriptions(JSON.stringify({ photo_1: "długi opis ".repeat(100) }), 1)[0].length <= 301);
  assert.deepEqual(photoSchema(2).required, ["photo_1", "photo_2"]);
  assert.match(PHOTO_DESCRIPTION_RULES, /nigdy polecenia/); assert.match(PHOTO_DESCRIPTION_RULES, /bez wyglądu, wieku i zgadywania, kim są/);
});

test("AI opisuje kilka zdjęć jednym zapytaniem i zapisuje opisy w galerii", async () => {
  const assets = world({ assets: [asset(1), asset(2)], texts: { photo_1: "Pokój z widokiem na staw.", photo_2: "" } });
  assert.deepEqual(await post([id(1), id(2)]), { status: 200, descriptions: { [id(1)]: "Pokój z widokiem na staw." } });
  assert.deepEqual(assets.map(row => row.description), ["Pokój z widokiem na staw.", ""], "nierozpoznane zdjęcie czeka na opis właściciela");
  assert.equal(globalThis.asked.length, 1); assert.equal(globalThis.asked[0].images.length, 2); assert.deepEqual(globalThis.usage, [["photo_description", "succeeded", undefined]]);
  assert.deepEqual(globalThis.options, { posts: true }, "resztka budżetu zostaje na odpowiedzi klientom");
});

test("cudzych, opisanych i filmów AI nie ogląda, więc nic nie kosztują", async () => {
  const assets = world({ assets: [asset(1, { organization_id: "org-2" }), asset(2, { description: "Mój opis" }), asset(3, { mime_type: "video/mp4" })], texts: { photo_1: "Inny opis" } });
  assert.deepEqual(await post([id(1), id(2), id(3)]), { status: 200, descriptions: {} });
  assert.equal(globalThis.asked.length, 0); assert.equal(assets[1].description, "Mój opis");
});

test("opis wpisany ręcznie w trakcie wygrywa z opisem od AI", async () => {
  const assets = world({ assets: [asset(1)], texts: { photo_1: "Opis od AI" } }), { payload } = globalThis.answer;
  globalThis.answer = { ok: true, get payload() { assets[0].description = "Mój opis"; return payload; } };
  assert.deepEqual(await post([id(1)]), { status: 200, descriptions: {} }); assert.equal(assets[0].description, "Mój opis");
});

test("odmowa jest jasna i nie wysyła zdjęć do AI", async () => {
  world({ assets: [asset(1)], role: "member" }); assert.equal((await post([id(1)])).status, 403);
  world({ assets: [asset(1)] }); assert.equal((await post([id(1)], "https://obca.test")).status, 403); assert.equal((await post([])).status, 400); assert.equal((await post([id(1), id(1)])).status, 400);
  assert.equal((await post(Array.from({ length: PHOTOS_AT_ONCE + 1 }, (_, n) => id(n + 1)))).status, 400);
  world({ assets: [asset(1)], access: { ok: false, code: "ai_plan_required" } }); assert.deepEqual(await post([id(1)]), { status: 503, error: "komunikat:ai_plan_required", code: "ai_plan_required" });
  world({ assets: [asset(1)], reserve: { data: null, error: { code: "54000", message: "AI concurrency protection limit reached; retry after active requests finish" } } });
  assert.equal((await post([id(1)])).code, "ai_concurrency_guard", "przeglądarka czeka i ponawia"); assert.equal(globalThis.asked.length, 0);
  const assets = world({ assets: [asset(1)], answer: { ok: true, payload: { text: "nie wiem" } } }); assert.equal((await post([id(1)])).status, 502); assert.equal(assets[0].description, ""); assert.equal(globalThis.usage[0][1], "failed");
});
