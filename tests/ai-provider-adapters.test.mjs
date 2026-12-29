import test from "node:test";
import assert from "node:assert/strict";
import { createProviderAdapter, getProviderIds, supportsTask } from "../src/lib/ai/provider-adapters.mjs";
import { PLATFORM_MAX_PRICE } from "../src/lib/ai/models.mjs";

const ids = ["openai", "anthropic", "gemini", "mistral", "deepseek", "xai", "openrouter"];
test("registers all required adapters", () => assert.deepEqual(getProviderIds().sort(), [...ids].sort()));

test("model listings are read-only catalog calls and mark unverified capabilities unknown", async () => {
  let call;
  const adapter = createProviderAdapter("mistral", async (url, init) => {
    call = { url, init };
    return Response.json({ data: [{ id: "mistral-large-latest" }, { id: "mistral-embed" }] });
  });
  const models = await adapter.listModels("secret");
  assert.equal(call.init.method, "GET");
  assert.equal(models[0].capabilities.text, "unknown");
  assert.equal(models[1].capabilities.text, "unknown");
  assert.equal(supportsTask(models[0], "post_generation"), false);
});

test("each adapter targets its own provider API and normalizes generated text", async () => {
  const fixtures = {
    openai: ["https://api.openai.com/v1/responses", { output: [{ content: [{ type: "output_text", text: "ok" }] }] }],
    anthropic: ["https://api.anthropic.com/v1/messages", { content: [{ type: "text", text: "ok" }] }],
    gemini: ["https://generativelanguage.googleapis.com/v1beta/models/model:generateContent", { candidates: [{ content: { parts: [{ text: "ok" }] } }] }],
    mistral: ["https://api.mistral.ai/v1/chat/completions", { choices: [{ message: { content: "ok" } }] }],
    deepseek: ["https://api.deepseek.com/chat/completions", { choices: [{ message: { content: "ok" } }] }],
    xai: ["https://api.x.ai/v1/chat/completions", { choices: [{ message: { content: "ok" } }] }],
    openrouter: ["https://openrouter.ai/api/v1/chat/completions", { choices: [{ message: { content: "ok" } }] }],
  };
  for (const provider of ids) {
    let request;
    const [expectedUrl, payload] = fixtures[provider];
    const adapter = createProviderAdapter(provider, async (url, init) => {
      request = { url, init };
      return Response.json(payload);
    });
    const result = await adapter.complete({ apiKey: "secret", model: "model", instructions: "system", input: "user", maxOutputTokens: 100 });
    assert.equal(request.url, expectedUrl);
    assert.equal(result.output[0].content[0].text, "ok");
    assert.equal(request.init.method, "POST");
  }
});

test("OpenRouter: every request demands zero retention and no training, whatever the model", async () => {
  for (const model of ["google/gemma-4-31b-it", "vendor/model:free", "openrouter/free"]) {
    let body;
    const adapter = createProviderAdapter("openrouter", async (_url, init) => { body = JSON.parse(init.body); return Response.json({ choices: [{ message: { content: "ok" } }] }); });
    await adapter.complete({ apiKey: "secret", model, instructions: "", input: "", maxOutputTokens: 32 });
    // Operatora w awarii może zastąpić inny, ale z tymi samymi warunkami i nie droższy.
    assert.deepEqual(body.provider, { data_collection: "deny", zdr: true, allow_fallbacks: true, require_parameters: true, max_price: PLATFORM_MAX_PRICE }, model);
    assert.deepEqual(body.reasoning, { enabled: false }, "za myślenie też się płaci");
    assert.equal(body.max_tokens, 32);
  }
});

test("a paid answer that cannot be used still reports what it cost", async () => {
  const empty = createProviderAdapter("openrouter", async () => Response.json({ choices: [{ message: { content: "" } }], usage: { prompt_tokens: 10, completion_tokens: 0, cost: 0.0004 } }));
  await assert.rejects(empty.complete({ apiKey: "secret", model: "m/x", instructions: "", input: "", maxOutputTokens: 32 }), { code: "provider_empty_response", costUsd: 0.0004 });
});

test("OpenRouter's catalog says which models are free of charge", async () => {
  const adapter = createProviderAdapter("openrouter", async () => Response.json({ data: [{ id: "vendor/model:free", architecture: { output_modalities: ["text"] } }, { id: "vendor/paid", architecture: { output_modalities: ["text"] } }] }));
  const models = await adapter.listModels("secret");
  assert.equal(models.find(model => model.id === "vendor/model:free").free, true);
  assert.equal(models.find(model => model.id === "vendor/paid").free, false);
});

test("provider failures are surfaced once without automatic retries", async () => {
  let calls = 0;
  const adapter = createProviderAdapter("openai", async () => { calls += 1; return Response.json({ error: "unavailable" }, { status: 503 }); });
  await assert.rejects(() => adapter.complete({ apiKey: "secret", model: "gpt-4.1", instructions: "", input: "", maxOutputTokens: 32 }), error => error.code === "provider_unavailable");
  assert.equal(calls, 1);
});


test("OpenRouter keeps its existing models catalog and verifies only declared capabilities", async () => {
  let requestedUrl;
  const adapter = createProviderAdapter("openrouter", async url => {
    requestedUrl = url;
    return Response.json({ data: [
      { id: "vendor/text-model", architecture: { modality: "text->text", output_modalities: ["text"] }, supported_parameters: ["tools", "structured_outputs"] },
      { id: "vendor/image-model", architecture: { modality: "image->image", output_modalities: ["image"] }, supported_parameters: [] },
    ] });
  });
  const models = await adapter.listModels("secret");
  assert.match(requestedUrl, /models\?output_modalities=text$/);
  assert.equal(models[0].capabilities.text, "verified");
  assert.equal(models[0].capabilities.jsonSchema, "verified");
  assert.equal(supportsTask(models[0], "comment_analysis"), true);
  assert.equal(models[1].capabilities.text, "unknown");
  assert.equal(supportsTask(models[1], "post_generation"), false);
});

test("provider key validation errors never echo secret values", async () => {
  let calls = 0;
  const adapter = createProviderAdapter("openai", async (_url, init) => {
    calls += 1;
    assert.equal(init.headers.Authorization, "Bearer do-not-log-this-key");
    return Response.json({ error: { message: "bad key" } }, { status: 401 });
  });
  await assert.rejects(() => adapter.listModels("do-not-log-this-key"), error => {
    assert.equal(error.code, "provider_credentials_rejected");
    assert.equal(error.message.includes("do-not-log-this-key"), false);
    return true;
  });
  assert.equal(calls, 1);
});

test("model catalog timeout and cancellation fail closed", async () => {
  let calls = 0;
  const timeoutAdapter = createProviderAdapter("anthropic", async (_url, init) => {
    calls += 1;
    assert.ok(init.signal);
    await new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true }));
  });
  await assert.rejects(() => timeoutAdapter.listModels("secret", { timeoutMs: 1 }), error => error.code === "provider_timeout");
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => timeoutAdapter.listModels("secret", { signal: controller.signal }), error => error.code === "request_cancelled");
  assert.equal(calls, 1);
});

test("analysis task requires verified text and JSON; unknown JSON capability is rejected", () => {
  assert.equal(supportsTask({ capabilities: { text: "verified", json: "unknown", jsonSchema: "unknown" } }, "comment_analysis"), false);
  assert.equal(supportsTask({ capabilities: { text: "verified", json: "verified", jsonSchema: "verified" } }, "comment_analysis"), true);
  assert.equal(supportsTask({ capabilities: { text: "unknown", json: "verified", jsonSchema: "verified" } }, "comment_analysis"), false);
});


test("generation request cancellation reaches the provider transport", async () => {
  let calls = 0;
  const adapter = createProviderAdapter("openai", async (_url, init) => {
    calls += 1;
    await new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("cancelled", "AbortError")), { once: true }));
  });
  const controller = new AbortController();
  const pending = adapter.complete({ apiKey: "secret", model: "gpt-4.1", instructions: "", input: "", maxOutputTokens: 32, signal: controller.signal });
  controller.abort();
  await assert.rejects(() => pending, error => error.code === "request_cancelled");
  assert.equal(calls, 1);
});


test("preserves the explicitly selected legacy OpenRouter free router", async () => {
  const adapter = createProviderAdapter("openrouter", async () => Response.json({ data: [] }));
  const models = await adapter.listModels("secret");
  const legacy = models.find(model => model.id === "openrouter/free");
  assert.ok(legacy);
  assert.equal(supportsTask(legacy, "post_generation"), true);
  assert.equal(supportsTask(legacy, "comment_analysis"), true);
});

test("OpenRouter answers may come in several parts", async () => {
  const adapter = createProviderAdapter("openrouter", async () => { return Response.json({ choices: [{ message: { content: [{ type: "text", text: "Cześć" }, { type: "text", text: "!" }] } }] }); });
  const result = await adapter.complete({ apiKey: "secret", model: "vendor/model", instructions: "", input: "", maxOutputTokens: 400 });
  assert.equal(result.output[0].content[0].text, "Cześć!");
});
