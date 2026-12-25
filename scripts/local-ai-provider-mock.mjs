// Local-only fixture. Load in the Next process through NODE_OPTIONS during HTTP tests.
// It rejects outbound HTTPS and never accepts a real provider key.
const mockOrigin = "http://127.0.0.1:41337";
process.env.AI_PROVIDER_API_BASE_URL = mockOrigin;
process.env.AI_GENERATION_ENABLED = "true";
process.env.AI_PROVIDER_ENCRYPTION_ACTIVE_KEY_ID = "local-test-only";
process.env.AI_PROVIDER_ENCRYPTION_KEYS = JSON.stringify({ "local-test-only": Buffer.alloc(32, 0x55).toString("base64") });

const originalFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input, init) => {
  let url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const providerUrl = new URL(url);
  if (providerUrl.hostname === "openrouter.ai") {
    providerUrl.protocol = "http:";
    providerUrl.hostname = "127.0.0.1";
    providerUrl.port = "41337";
    providerUrl.pathname = providerUrl.pathname.replace(/^\/v1(?=\/)/, "/api/v1");
    url = providerUrl.href;
  }
  if (url.startsWith(`${mockOrigin}/api/v1/`)) {
    const parsed = new URL(url);
    if (parsed.pathname === "/api/v1/key" && init?.method !== "POST") {
      const authorization = new Headers(init?.headers).get("authorization") || "";
      if (authorization.includes("local-invalid")) return Response.json({ error: { message: "Invalid local fixture key." } }, { status: 401 });
      return Response.json({ data: { is_free_tier: true } });
    }
    if (parsed.pathname === "/api/v1/models") {
      if ((new Headers(init?.headers).get("authorization") || "").includes("local-invalid")) return Response.json({ error: { message: "Invalid local fixture key." } }, { status: 401 });
      return Response.json({ data: [
      { id: "test/free-fixture:free", output_modalities: ["text"], architecture: { modality: "text->text" }, pricing: { prompt: "0", completion: "0" }, supported_parameters: ["tools", "structured_outputs"] },
      { id: "test/plain-fixture:free", output_modalities: ["text"], architecture: { modality: "text->text" }, pricing: { prompt: "0", completion: "0" }, supported_parameters: ["tools"] },
      { id: "test/paid-fixture", output_modalities: ["text"], architecture: { modality: "text->text" }, pricing: { prompt: "0.01", completion: "0.02" }, supported_parameters: ["tools", "structured_outputs"] },
      ] });
    }
    if (parsed.pathname === "/api/v1/chat/completions" && init?.method === "POST") {
      const request = JSON.parse(String(init.body || "{}"));
      // Free models follow the account privacy settings (fallbacks allowed);
      // paid models must keep strict zero-retention routing.
      const freeModel = request.model === "openrouter/free" || String(request.model || "").endsWith(":free");
      const strictOk = request.provider?.allow_fallbacks === false && request.provider?.data_collection === "deny" && request.provider?.zdr === true;
      if (freeModel ? request.provider?.allow_fallbacks !== true : !strictOk) {
        return Response.json({ error: { message: "The local fixture requires privacy routing and disabled fallbacks." } }, { status: 400 });
      }
      const inputText = JSON.stringify(request.messages || []);
      if (inputText.includes("integration-provider-timeout")) throw new TypeError("Deterministic local mock timeout.");
      if (inputText.includes("integration-provider-rate-limit")) return Response.json({ error: { message: "Local deterministic rate limit." } }, { status: 429 });
      if (inputText.includes("integration-provider-failure")) return Response.json({ error: { message: "Local deterministic provider failure." } }, { status: 500 });
      const structured = request.response_format?.type === "json_schema";
      const content = structured ? JSON.stringify({
        variant_1: "Lokalny wariant pierwszy #test",
        variant_2: "Lokalny wariant drugi #test",
        variant_3: "Lokalny wariant trzeci #test",
      }) : "Lokalny szkic przygotowany przez kontrolowany mock.";
      return Response.json({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 50, cost: 0 } });
    }
    return Response.json({ error: { message: "Unsupported local AI mock request." } }, { status: 404 });
  }
  if (/^https?:\/\//i.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::|\/)/i.test(url)) throw new Error("Local integration test blocked outbound network traffic.");
  return originalFetch(input, init);
};
