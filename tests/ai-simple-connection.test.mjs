import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PLATFORM_MAX_PRICE, PLATFORM_MODELS, nextQuotaReset, pickPaidModel } from "../src/lib/ai/models.mjs";
import { MAX_AI_ATTEMPTS, baseSubject, messageFingerprint, parseTriageResults, retryPlan } from "../src/lib/inbox/queue.mjs";
import { createProviderAdapter, isTemplateJson, providerErrorCode } from "../src/lib/ai/provider-adapters.mjs";

test("models live in one place: two cheap paid ones, never a free one", () => {
  assert.equal(PLATFORM_MODELS[0], "google/gemma-4-31b-it");
  // Operatorzy darmowych modeli mogą zapisywać treść i się na niej uczyć, więc nie dostaną wiadomości klientów.
  for (const model of PLATFORM_MODELS) assert.doesNotMatch(model, /free/, model);
  assert.ok(PLATFORM_MAX_PRICE.prompt <= 0.4 && PLATFORM_MAX_PRICE.completion <= 1, "najwyżej tyle, ile policzył specjalista");
  for (const file of ["src/lib/ai/provider.ts", "src/lib/ai/models.mjs"]) assert.doesNotMatch(readFileSync(file, "utf8"), /"[a-z0-9-]+\/[a-z0-9.-]+:free"/, file);
});

test("paid keys get a model picked from the provider's own list", () => {
  assert.equal(pickPaidModel("openai", ["gpt-4o", "gpt-6-luna", "gpt-6.2-sol"]), "gpt-6-luna");
  assert.equal(pickPaidModel("anthropic", ["claude-sonnet-5-5", "claude-haiku-5-5"]), "claude-haiku-5-5");
  assert.equal(pickPaidModel("gemini", ["gemini-3.7-flash", "gemini-4-hydrogen"]), "gemini-3.7-flash");
  assert.equal(pickPaidModel("openai", ["whisper-1"]), null);
  assert.equal(pickPaidModel("mistral", ["mistral-large"]), null);
});

test("the same message from the same person has the same fingerprint", () => {
  const a = messageFingerprint("Jan <jan@example.pl>", "Dzień dobry,\n  czy macie   wolny termin?");
  assert.equal(a, messageFingerprint("jan@example.pl", "dzień dobry, czy macie wolny termin?"));
  assert.notEqual(a, messageFingerprint("ola@example.pl", "Dzień dobry, czy macie wolny termin?"));
  assert.match(a, /^[0-9a-f]{64}$/);
  for (const subject of ["Re: Bukiet na ślub", "RE: Fwd: Bukiet na ślub", "Odp: Bukiet na ślub", "PD: Bukiet na ślub", "Re[2]: Bukiet na ślub"]) assert.equal(baseSubject(subject), "Bukiet na ślub", subject);
  assert.equal(baseSubject("Reklamacja"), "Reklamacja");
  assert.equal(baseSubject(null), "");
});

test("retries: daily limit waits for the reset, missing connection waits, errors back off and stop", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  assert.equal(nextQuotaReset(new Date("2026-12-10T22:30:00Z")), "2026-12-11T00:05:00.000Z");
  assert.deepEqual(retryPlan("free_daily_limit", 2, now), { retryAt: "2026-12-11T00:05:00.000Z", attempts: 2, giveUp: false });
  assert.deepEqual(retryPlan("provider_reconnect_required", 0, now), { retryAt: "2026-12-10T12:30:00.000Z", attempts: 0, giveUp: false });
  const first = retryPlan("provider_rate_limited", 0, now);
  assert.equal(first.attempts, 1);
  assert.equal(first.retryAt, "2026-12-10T12:02:00.000Z");
  assert.equal(retryPlan("provider_timeout", MAX_AI_ATTEMPTS - 1, now).giveUp, true);
  assert.deepEqual(retryPlan("provider_model_busy", 3, now), { retryAt: "2026-12-10T12:15:00.000Z", attempts: 3, giveUp: false });
});

test("batch triage output keeps only known message ids and valid categories", () => {
  const raw = "```json\n" + JSON.stringify({ results: [
    { id: "m1", categories: ["lead", "BAD KEY"], summary: "Pytanie o termin", important_reason: "", suggested_action: "Odpisz", priority: 140, needs_owner: false, needs_reply: true },
    { id: "m9", categories: ["spam"], summary: "x", important_reason: "", suggested_action: "", priority: 0, needs_owner: false, needs_reply: false },
  ] }) + "\n```";
  const results = parseTriageResults(raw, ["m1", "m2"]);
  assert.deepEqual([...results.keys()], ["m1"]);
  assert.deepEqual(results.get("m1"), { categories: ["lead"], summary: "Pytanie o termin", reason: "", action: "Odpisz", priority: 100, needsOwner: false, needsReply: true });
  assert.equal(parseTriageResults("not json", ["m1"]).size, 0);
});

test("provider errors: daily limit, no private endpoint and missing credits are told apart", () => {
  assert.equal(providerErrorCode(429, { error: { message: "Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day" } }), "free_daily_limit");
  assert.equal(providerErrorCode(429, { error: { message: "Rate limit exceeded: free-models-per-min." } }), "provider_rate_limited");
  // Żaden operator nie spełnia warunków prywatności: pisze drugi model, a administrator dostaje błąd „ai_model_gone”.
  assert.equal(providerErrorCode(404, { error: { message: "No endpoints found matching your data policy" } }), "provider_model_unavailable");
  assert.equal(providerErrorCode(404, { error: { message: "No endpoints found for model" } }), "provider_model_unavailable");
  assert.equal(providerErrorCode(402, { error: { message: "Insufficient credits" } }), "provider_no_credits");
  assert.equal(providerErrorCode(429, { error: { code: "insufficient_quota", message: "You exceeded your current quota" } }), "provider_no_credits");
  assert.equal(providerErrorCode(401, {}), "provider_credentials_rejected");
  assert.equal(providerErrorCode(429, { error: { code: 429, message: "Provider returned error", metadata: { raw: "google/gemma-4-31b-it:free is temporarily rate-limited upstream. Please retry shortly" } } }), "provider_model_busy");
});

test("answers come in a strict JSON shape; a provider without it gets the shape in the instructions", async () => {
  const bodies = [], answer = async (_url, init) => { bodies.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: "{\"reply\":\"ok\"}" } }] }); };
  const schema = { type: "object", properties: { reply: { type: "string" } }, required: ["reply"], additionalProperties: false }, request = { apiKey: "secret", instructions: "Napisz odpowiedź.", input: "{}", maxOutputTokens: 200, jsonSchema: schema };
  await createProviderAdapter("openrouter", answer).complete({ ...request, model: PLATFORM_MODELS[0] });
  assert.equal(bodies[0].response_format.type, "json_schema"); assert.equal(bodies[0].response_format.json_schema.strict, true);
  await createProviderAdapter("deepseek", answer).complete({ ...request, model: "deepseek-chat" });
  assert.deepEqual(bodies[1].response_format, { type: "json_object" });
  assert.match(bodies[1].messages[0].content, /Napisz odpowiedź\.[\s\S]*"reply"/);
});

test("an interrupted (timed out) response is a timeout, not an empty answer", async () => {
  const adapter = createProviderAdapter("openrouter", async (_url, init) => new Response(new ReadableStream({ start(controller) {
    controller.enqueue(new TextEncoder().encode("{"));
    init.signal.addEventListener("abort", () => controller.error(init.signal.reason));
  } }), { status: 200, headers: { "content-type": "application/json" } }));
  await assert.rejects(adapter.complete({ apiKey: "k", model: PLATFORM_MODELS[0], instructions: "x", input: "{}", maxOutputTokens: 50, timeoutMs: 50 }), { code: "provider_timeout" });
});

test("a template instead of a reply is rejected so the fixed fallback model writes it", async () => {
  assert.equal(isTemplateJson('{"reply":"__REPLY_PLACEHOLDER__","can_answer":false,"missing_information":"__MISSING_INFO_PLACEHOLDER__","needs_owner":false}'), true);
  assert.equal(isTemplateJson('{"type":"object","properties":{"reply":{"type":"string"}}}'), true);
  assert.equal(isTemplateJson("nie json"), true);
  assert.equal(isTemplateJson('{"reply":"Dzień dobry, bukiet przygotujemy na sobotę.","can_answer":false,"missing_information":"cena bukietu","needs_owner":false}'), false);
  const adapter = createProviderAdapter("deepseek", async () => Response.json({ choices: [{ message: { content: '{"reply":"__REPLY_PLACEHOLDER__"}' } }] }));
  const schema = { type: "object", properties: { reply: { type: "string" } }, required: ["reply"], additionalProperties: false };
  await assert.rejects(adapter.complete({ apiKey: "k", model: "deepseek-chat", instructions: "x", input: "{}", maxOutputTokens: 50, jsonSchema: schema }), { code: "provider_invalid_output" });
});
