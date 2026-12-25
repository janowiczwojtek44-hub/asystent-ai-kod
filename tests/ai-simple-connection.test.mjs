import test from "node:test";
import assert from "node:assert/strict";
import { FREE_DAILY_LIMIT, OPENROUTER_MODELS, WRITING_RESERVE, freeBudgetAllows, nextQuotaReset, pickPaidModel, quotaDayStart, taskRole } from "../src/lib/ai/models.mjs";
import { buildAuthorizeUrl, challengeFor, createPkcePair, decodeOauthCookie, encodeOauthCookie, exchangeOpenRouterCode, openRouterDailyLimit } from "../src/lib/ai/openrouter-oauth.mjs";
import { MAX_AI_ATTEMPTS, baseSubject, messageFingerprint, parseTriageResults, retryPlan } from "../src/lib/inbox/queue.mjs";
import { createProviderAdapter, isTemplateJson, providerErrorCode } from "../src/lib/ai/provider-adapters.mjs";

test("models live in one place: writing is Gemma :free with one fixed fallback, helper too", () => {
  assert.equal(OPENROUTER_MODELS.writing, "google/gemma-4-31b-it:free");
  assert.equal(OPENROUTER_MODELS.helper.length, 2);
  // Segregowanie zaczyna od innego dostawcy niż pisanie, a Gemma jest jego zapasem.
  assert.ok(!OPENROUTER_MODELS.helper[0].startsWith("google/"));
  // Zapas do pisania u innego dostawcy niż Gemma.
  assert.ok(!OPENROUTER_MODELS.writingFallback.startsWith("google/"));
  for (const model of [OPENROUTER_MODELS.writing, OPENROUTER_MODELS.writingFallback, ...OPENROUTER_MODELS.helper]) assert.ok(model.endsWith(":free"), model);
  assert.equal(taskRole("comment_analysis"), "helper");
  for (const task of ["post_generation", "ad_copy", "message_reply"]) assert.equal(taskRole(task), "writing");
});

test("paid keys get a model picked from the provider's own list", () => {
  assert.equal(pickPaidModel("openai", ["gpt-4o", "gpt-6-luna", "gpt-6.2-sol"]), "gpt-6-luna");
  assert.equal(pickPaidModel("anthropic", ["claude-sonnet-5-5", "claude-haiku-5-5"]), "claude-haiku-5-5");
  assert.equal(pickPaidModel("gemini", ["gemini-3.7-flash", "gemini-4-hydrogen"]), "gemini-3.7-flash");
  assert.equal(pickPaidModel("openai", ["whisper-1"]), null);
  assert.equal(pickPaidModel("mistral", ["mistral-large"]), null);
});

test("helper and background tasks leave a reserve of the daily free limit for writing", () => {
  const cap = FREE_DAILY_LIMIT - WRITING_RESERVE;
  assert.equal(freeBudgetAllows({ used: cap - 1, role: "helper" }), true);
  assert.equal(freeBudgetAllows({ used: cap, role: "helper" }), false);
  assert.equal(freeBudgetAllows({ used: cap, role: "writing", background: true }), false);
  assert.equal(freeBudgetAllows({ used: cap, role: "writing" }), true);
  assert.equal(freeBudgetAllows({ used: FREE_DAILY_LIMIT, role: "writing" }), false);
  const now = new Date("2026-12-10T22:30:00Z");
  assert.equal(quotaDayStart(now), "2026-12-10T00:00:00.000Z");
  assert.equal(nextQuotaReset(now), "2026-12-11T00:05:00.000Z");
});

test("PKCE uses S256 (RFC 7636 test vector) and the authorize URL carries only what OpenRouter needs", () => {
  assert.equal(challengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  const pair = createPkcePair();
  assert.ok(pair.verifier.length >= 43 && pair.verifier.length <= 128);
  assert.equal(pair.challenge, challengeFor(pair.verifier));
  const url = new URL(buildAuthorizeUrl({ callbackUrl: "http://localhost:3000/api/ai/openrouter/callback", challenge: pair.challenge, state: pair.state }));
  assert.equal(url.origin + url.pathname, "https://openrouter.ai/auth");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("code_challenge"), pair.challenge);
  assert.equal(url.searchParams.get("callback_url"), "http://localhost:3000/api/ai/openrouter/callback");
  assert.equal(url.searchParams.get("state"), pair.state);
  assert.equal(url.searchParams.get("code_verifier"), null);
});

test("the login cookie is bound to company and user and expires", () => {
  const now = 1_800_000_000_000;
  const cookie = encodeOauthCookie({ verifier: "v".repeat(64), state: "s1", organizationId: "org-1", userId: "user-1", now });
  assert.deepEqual(decodeOauthCookie(cookie, now + 60_000), { verifier: "v".repeat(64), state: "s1", organizationId: "org-1", userId: "user-1" });
  assert.equal(decodeOauthCookie(cookie, now + 16 * 60_000), null);
  assert.equal(decodeOauthCookie("garbage", now), null);
  assert.equal(decodeOauthCookie(undefined, now), null);
});

test("code exchange sends the verifier once and maps failures to simple codes", async () => {
  let sent;
  const key = await exchangeOpenRouterCode({ code: "abc", verifier: "ver", fetchImpl: async (url, init) => { sent = { url, body: JSON.parse(init.body) }; return Response.json({ key: "sk-or-v1-" + "x".repeat(40) }); } });
  assert.ok(key.startsWith("sk-or-v1-"));
  assert.equal(sent.url, "https://openrouter.ai/api/v1/auth/keys");
  assert.deepEqual(sent.body, { code: "abc", code_verifier: "ver", code_challenge_method: "S256" });
  await assert.rejects(exchangeOpenRouterCode({ code: "abc", verifier: "ver", fetchImpl: async () => Response.json({ error: "expired" }, { status: 403 }) }), { code: "expired" });
  await assert.rejects(exchangeOpenRouterCode({ code: "abc", verifier: "ver", fetchImpl: async () => Response.json({}) }), { code: "exchange" });
  await assert.rejects(exchangeOpenRouterCode({ code: "abc", verifier: "ver", fetchImpl: async () => { throw new Error("offline"); } }), { code: "network" });
  assert.equal(await openRouterDailyLimit("k", { fetchImpl: async () => Response.json({ data: { is_free_tier: false } }) }), 1000);
  assert.equal(await openRouterDailyLimit("k", { fetchImpl: async () => Response.json({ data: { is_free_tier: true } }) }), 50);
  assert.equal(await openRouterDailyLimit("k", { fetchImpl: async () => { throw new Error("offline"); } }), 50);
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

test("provider errors: daily free limit, privacy block and missing credits are told apart", () => {
  assert.equal(providerErrorCode(429, { error: { message: "Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day" } }), "free_daily_limit");
  assert.equal(providerErrorCode(429, { error: { message: "Rate limit exceeded: free-models-per-min." } }), "provider_rate_limited");
  assert.equal(providerErrorCode(404, { error: { message: "No endpoints found matching your data policy (Free model publication). Configure: https://openrouter.ai/settings/privacy" } }), "free_models_blocked");
  assert.equal(providerErrorCode(404, { error: { message: "No endpoints found for model" } }), "provider_model_unavailable");
  assert.equal(providerErrorCode(402, { error: { message: "Insufficient credits" } }), "provider_no_credits");
  assert.equal(providerErrorCode(429, { error: { code: "insufficient_quota", message: "You exceeded your current quota" } }), "provider_no_credits");
  assert.equal(providerErrorCode(401, {}), "provider_credentials_rejected");
  assert.equal(providerErrorCode(429, { error: { code: 429, message: "Provider returned error", metadata: { raw: "google/gemma-4-31b-it:free is temporarily rate-limited upstream. Please retry shortly" } } }), "provider_model_busy");
});

test("Gemma (no structured outputs) gets JSON mode with the schema in the instructions", async () => {
  const bodies = [];
  const adapter = createProviderAdapter("openrouter", async (_url, init) => { bodies.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: "{\"reply\":\"ok\"}" } }] }); });
  const schema = { type: "object", properties: { reply: { type: "string" } }, required: ["reply"], additionalProperties: false };
  await adapter.complete({ apiKey: "secret", model: OPENROUTER_MODELS.writing, instructions: "Napisz odpowiedź.", input: "{}", maxOutputTokens: 200, jsonSchema: schema });
  assert.deepEqual(bodies[0].response_format, { type: "json_object" });
  assert.match(bodies[0].messages[0].content, /Napisz odpowiedź\.[\s\S]*"reply"/);
  await adapter.complete({ apiKey: "secret", model: OPENROUTER_MODELS.helper[0], instructions: "Posegreguj.", input: "{}", maxOutputTokens: 200, jsonSchema: schema });
  assert.equal(bodies[1].response_format.type, "json_schema");
  assert.deepEqual(bodies[1].reasoning, { enabled: false });
  assert.deepEqual(bodies[0].reasoning, { effort: "low", exclude: true });
});

test("an interrupted (timed out) response is a timeout, not an empty answer", async () => {
  const adapter = createProviderAdapter("openrouter", async (_url, init) => new Response(new ReadableStream({ start(controller) {
    controller.enqueue(new TextEncoder().encode("{"));
    init.signal.addEventListener("abort", () => controller.error(init.signal.reason));
  } }), { status: 200, headers: { "content-type": "application/json" } }));
  await assert.rejects(adapter.complete({ apiKey: "k", model: OPENROUTER_MODELS.helper[0], instructions: "x", input: "{}", maxOutputTokens: 50, timeoutMs: 50 }), { code: "provider_timeout" });
});

test("a template instead of a reply is rejected so the fixed fallback model writes it", async () => {
  assert.equal(isTemplateJson('{"reply":"__REPLY_PLACEHOLDER__","can_answer":false,"missing_information":"__MISSING_INFO_PLACEHOLDER__","needs_owner":false}'), true);
  assert.equal(isTemplateJson('{"type":"object","properties":{"reply":{"type":"string"}}}'), true);
  assert.equal(isTemplateJson("nie json"), true);
  assert.equal(isTemplateJson('{"reply":"Dzień dobry, bukiet przygotujemy na sobotę.","can_answer":false,"missing_information":"cena bukietu","needs_owner":false}'), false);
  const adapter = createProviderAdapter("openrouter", async () => Response.json({ choices: [{ message: { content: '{"reply":"__REPLY_PLACEHOLDER__"}' } }] }));
  const schema = { type: "object", properties: { reply: { type: "string" } }, required: ["reply"], additionalProperties: false };
  await assert.rejects(adapter.complete({ apiKey: "k", model: OPENROUTER_MODELS.writing, instructions: "x", input: "{}", maxOutputTokens: 50, jsonSchema: schema }), { code: "provider_invalid_output" });
});
