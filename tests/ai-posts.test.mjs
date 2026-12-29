import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";
import { memoryDb } from "./helpers-db.mjs";
import { askModels } from "../src/lib/ai/fallback.mjs";
import { QUESTION_POST_RULE } from "../src/lib/knowledge/gaps.mjs";

// Pisanie i poprawianie postów: prawdziwy kod tras, podstawione odpowiedzi AI. Kolejna odpowiedź z listy to kolejny model.
const ORG = "org-1";
let asked, answers;
const textOf = value => value.output[0].content[0].text;
globalThis.askAi = async request => {
  asked = request;
  const result = await askModels({ models: answers, accept: value => request.readable(textOf(value)), ask: async answer => ({ model: "test", output: [{ content: [{ type: "output_text", text: typeof answer === "string" ? answer : JSON.stringify(answer) }] }] }) });
  return { ok: true, response: { ok: true, status: 200 }, payload: result.value, model: "test", provider: "openrouter" };
};
stub("@/lib/ai/provider", `
  export const getOrganizationAiProvider = async () => ({ ok: true, config: { source: "platform", provider: "openrouter", model: "test" } });
  export const reservedModel = config => config.source + ":" + config.provider + ":" + config.model;
  export const createAiTaskResponse = (_organization, _task, request) => globalThis.askAi(request);
  export const providerErrorMessage = code => code;`);
stub("@/lib/ai/usage", "export const canRecordAiUsage = () => true; export const recordAiUsage = async event => { globalThis.usage.push(event.errorCode || event.status); };");
stub("@/lib/observability/error-log", "export const recordSafeApplicationError = async () => {}, reportSafeApplicationError = () => {};");
stub("@/lib/supabase/organization", `export const getSingleOrganizationMembership = async () => ({ kind: "single", membership: { organization_id: "${ORG}", role: "owner" } });`);
stub("@/lib/supabase/server", "export const createClient = async () => globalThis.posts;");
stub("@/lib/supabase/service", "export const createServiceClient = () => globalThis.posts;");
const { NextRequest } = await import("next/server.js");
const generate = (await import("@/app/api/content/generate/route")).POST, revise = (await import("@/app/api/social/posts/revise/route")).POST;
process.env.NEXT_PUBLIC_APP_URL = "https://app.test";

const send = async (route, body, ...models) => {
  answers = models; globalThis.usage = [];
  globalThis.posts = Object.assign(memoryDb({ organization_members: [{ organization_id: ORG, user_id: "user-1", role: "owner" }], social_posts: [], organization_ai_knowledge: [], business_profiles: [{ organization_id: ORG, business_name: "Salon Testowy", industry: "fryzjer" }] },
    { rpc: { begin_ai_request: "new", finish_ai_request: true, reserve_ai_usage: "reservation-1" } }), { auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) } });
  const answer = await route(new NextRequest("https://app.test/api", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", Origin: "https://app.test", "Idempotency-Key": "00000000-0000-4000-8000-000000000001" } }));
  return { status: answer.status, ...await answer.json() };
};
const brief = { topic: "Czy można przyjść z psem?", platform: "Facebook", goal: "Edukacja klientów", tone: "Naturalny i przyjazny", includeEmoji: true };
const three = (first = "Często pytacie, czy można przyjść z psem. Napiszcie do nas przed wizytą.") => ({ variant_1: first, variant_2: "Pies i fryzjer w jeden dzień? Dajcie znać w wiadomości, a wszystko ustalimy.", variant_3: "Macie pytanie przed wizytą? Skrzynka jest otwarta, odpisujemy codziennie." });

test("post z pytania klienta: AI dostaje zakaz zgadywania odpowiedzi", async () => {
  const answer = await send(generate, brief, three());
  assert.equal(answer.status, 200, JSON.stringify(answer)); assert.equal(answer.variants.length, 3);
  assert.ok(asked.instructions.includes(QUESTION_POST_RULE)); assert.match(asked.instructions, /Temat bywa pytaniem klienta/);
  assert.match(QUESTION_POST_RULE, /nie zgaduj i niczego nie sugeruj, także emotikonami/);
});

test("obce słowo w poście: pisze zapasowy model, a gdy i on zawiedzie, właściciel dostaje komunikat zamiast posta", async () => {
  const bad = three("Zapraszamy z 수용 psem do naszego salonu.");
  assert.equal((await send(generate, brief, bad, three())).content, three().variant_1);
  const failed = await send(generate, brief, bad, bad);
  assert.deepEqual([failed.status, failed.content, failed.variants, globalThis.usage], [502, undefined, undefined, ["invalid_model_output"]]);
});

test("poprawiony post: obce słowo odpada, chyba że właściciel prosi o taki język", async () => {
  const change = { body: "Zapraszamy na strzyżenie.", instruction: "Skróć", platform: "facebook" };
  assert.equal((await send(revise, change, "Wpadaj na 欢迎 strzyżenie!", "Wpadaj na strzyżenie!")).body, "Wpadaj na strzyżenie!");
  const failed = await send(revise, change, "Wpadaj na 欢迎 strzyżenie!");
  assert.deepEqual([failed.status, failed.body, globalThis.usage], [502, undefined, ["invalid_model_output"]]);
  assert.equal((await send(revise, { ...change, instruction: "Przetłumacz na ukraiński" }, "Запрошуємо на стрижку!")).body, "Запрошуємо на стрижку!");
});
