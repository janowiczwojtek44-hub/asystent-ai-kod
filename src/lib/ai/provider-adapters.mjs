import { REASONING_OFF_MODELS, STRUCTURED_OUTPUT_MODELS } from "./models.mjs";

const PROVIDERS = Object.freeze({
  openai: { origin: "https://api.openai.com/v1", listPath: "/models", protocol: "openai-responses" },
  anthropic: { origin: "https://api.anthropic.com/v1", listPath: "/models", protocol: "anthropic-messages" },
  gemini: { origin: "https://generativelanguage.googleapis.com/v1beta", listPath: "/models", protocol: "gemini-content" },
  mistral: { origin: "https://api.mistral.ai/v1", listPath: "/models", protocol: "mistral-chat" },
  deepseek: { origin: "https://api.deepseek.com", listPath: "/models", protocol: "deepseek-chat" },
  xai: { origin: "https://api.x.ai/v1", listPath: "/language-models", protocol: "xai-chat" },
  openrouter: { origin: "https://openrouter.ai/api/v1", listPath: "/models?output_modalities=text", protocol: "openrouter-chat" },
});

const ALLOWED_PROVIDERS = new Set(Object.keys(PROVIDERS));
const VALID_MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,179}$/;
const KNOWN_NON_TEXT = /(?:^|[-_/])(embedding|embeddings|image|audio|tts|transcription|whisper|moderation|realtime)(?:[-_/]|$)/i;

export class ProviderAdapterError extends Error {
  constructor(code, status = 502, retryable = false) {
    super(code);
    this.name = "ProviderAdapterError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

function capabilities(model, provider) {
  const architecture = model.architecture || {};
  const output = Array.isArray(model.output_modalities) ? model.output_modalities : Array.isArray(model.outputModalities) ? model.outputModalities : architecture.output_modalities;
  const supported = Array.isArray(model.supportedGenerationMethods) ? model.supportedGenerationMethods : [];
  const params = Array.isArray(model.supported_parameters) ? model.supported_parameters : [];
  const modality = String(architecture.modality || model.modality || "");
  const modalityOutput = modality.includes("->") ? modality.split("->")[1].split("+") : [];
  const protocolCaps = model.api_capabilities || {};
  const type = String(model.type || model.object || "").toLowerCase();
  const id = String(model.id || model.name || "").replace(/^models\//, "");
  const endpointConfirmsText = provider === "anthropic" || provider === "xai" && !KNOWN_NON_TEXT.test(id);
  const modalitiesConfirmText = output?.includes("text") || output?.includes("TEXT") || modalityOutput.includes("text") || supported.includes("generateContent") || model.capabilities?.completion_chat === true;
  const openAiFamilyConfirmsText = provider === "openai" && /^(gpt-|o[1-9](?:-|$)|chatgpt-)/i.test(id) && !KNOWN_NON_TEXT.test(id);
  const text = modalitiesConfirmText || endpointConfirmsText || openAiFamilyConfirmsText || type.includes("language") || type.includes("chat") ? "verified" : "unknown";
  const jsonSchema = params.includes("structured_outputs") || model.structuredOutputs === true
    || model.capabilities?.structured_output === true || model.capabilities?.json_schema === true
    || protocolCaps.responses?.json_schema === true;
  const json = jsonSchema || model.capabilities?.json === true || model.jsonOutput === true
    || protocolCaps.chat_completions?.json_output === true || protocolCaps.responses?.json_output === true;
  const image = model.input_modalities?.includes("image") || model.inputModalities?.includes("IMAGE") || model.capabilities?.vision === true;
  const tools = model.capabilities?.tools === true || params.includes("tools") || supported.includes("functionCalling");
  const streaming = model.capabilities?.streaming === true;
  return {
    text,
    image: image ? "verified" : "unknown",
    json: json ? "verified" : "unknown",
    jsonSchema: jsonSchema ? "verified" : "unknown",
    streaming: streaming ? "verified" : "unknown",
    toolCalling: tools ? "verified" : "unknown",
  };
}

/**
 * Kod błędu dostawcy. Rozróżnia dzienny limit darmowych modeli, ustawienia
 * prywatności konta blokujące darmowe modele i brak środków na płatnym koncie.
 */
export function providerErrorCode(status, payload) {
  const message = `${payload?.error?.message || payload?.message || ""} ${payload?.error?.code || ""} ${payload?.error?.type || ""}`.toLowerCase();
  const raw = JSON.stringify(payload?.error?.metadata || "").toLowerCase();
  if (/insufficient_quota|insufficient credits|credit balance|billing|requires more credits/.test(message) || status === 402) return "provider_no_credits";
  if (status === 429 && /per-day|per day|daily/.test(message + raw)) return "free_daily_limit";
  // Przeciążony jeden model u dostawcy (np. Google) — nie limit konta, więc zapasowy model może pomóc.
  if (status === 429 && /upstream/.test(message + raw)) return "provider_model_busy";
  if (status === 404 && /data policy|privacy|training|guardrail/.test(message)) return "free_models_blocked";
  if (status === 401 || status === 403) return "provider_credentials_rejected";
  if (status === 404) return "provider_model_unavailable";
  if (status === 429) return "provider_rate_limited";
  if (status >= 500) return "provider_unavailable";
  return "provider_request_rejected";
}

/**
 * Odpowiedź w trybie JSON bez ścisłego schematu bywa szablonem zamiast treści
 * (np. "__REPLY_PLACEHOLDER__") albo powtórzonym schematem. Takiej nie zapisujemy.
 */
export function isTemplateJson(text) {
  let value;
  try { value = JSON.parse(String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")); } catch { return true; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return true;
  if ("properties" in value && "type" in value) return true;
  let template = false;
  const visit = (node) => {
    if (typeof node === "string") { if (/__[A-Z][A-Z0-9_]*__|PLACEHOLDER/.test(node) || node === "string") template = true; return; }
    if (node && typeof node === "object") for (const child of Object.values(node)) visit(child);
  };
  visit(value);
  return template;
}

function authHeaders(provider, key) {
  if (provider === "anthropic") return { "x-api-key": key, "anthropic-version": "2023-06-01" };
  if (provider === "gemini") return { "x-goog-api-key": key };
  return { Authorization: `Bearer ${key}` };
}

async function fetchJson(fetchImpl, url, init, timeoutMs, signal) {
  let response;
  try {
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    response = await fetchImpl(url, { ...init, signal: combined, cache: "no-store" });
  } catch (error) {
    const cancelled = error?.name === "AbortError" || signal?.aborted;
    throw new ProviderAdapterError(cancelled ? "request_cancelled" : error?.name === "TimeoutError" ? "provider_timeout" : "provider_network_error", cancelled ? 499 : 502, false);
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const status = response.status;
    throw new ProviderAdapterError(providerErrorCode(status, payload), status >= 400 && status < 500 ? status : 502, false);
  }
  return payload;
}

function modelRows(provider, payload) {
  let rows;
  if (provider === "gemini") rows = payload?.models;
  else if (provider === "xai") rows = payload?.models || payload?.data;
  else rows = payload?.data || payload?.models;
  if (!Array.isArray(rows)) throw new ProviderAdapterError("provider_models_unavailable");
  const result = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const rawId = typeof row.id === "string" ? row.id : typeof row.name === "string" ? row.name : "";
    const id = rawId.replace(/^models\//, "");
    if (!VALID_MODEL_ID.test(id)) continue;
    result.push({ id, capabilities: capabilities(row, provider), availability: "listed_for_key", free: provider === "openrouter" && id.endsWith(":free") });
  }
  // Preserve the legacy OpenRouter model alias: the user explicitly configured
  // this router. OpenRouter documents that it filters candidate free models by
  // request capabilities; it is not used as a fallback when another selection fails.
  if (provider === "openrouter" && !result.some(model => model.id === "openrouter/free")) {
    result.push({ id: "openrouter/free", availability: "listed_for_key", free: true, capabilities: {
      text: "verified", image: "verified", json: "verified", jsonSchema: "verified", streaming: "verified", toolCalling: "verified",
    } });
  }
  return result;
}

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
export const MAX_IMAGE_BASE64 = 2800000;

/** Zdjęcie do zadania AI: JPEG/PNG/WebP w base64, nie większe niż ok. 2 MB. */
export function isAllowedImage(image) {
  return Boolean(image) && typeof image.mimeType === "string" && IMAGE_TYPES.has(image.mimeType)
    && typeof image.data === "string" && image.data.length > 0 && image.data.length <= MAX_IMAGE_BASE64
    && /^[A-Za-z0-9+/]+={0,2}$/.test(image.data);
}

const dataUrl = image => `data:${image.mimeType};base64,${image.data}`;

function requestPayload(provider, model, request) {
  const { instructions, input, maxOutputTokens, jsonSchema } = request;
  const images = (request.images || []).filter(isAllowedImage);
  if (provider === "anthropic") return {
    model, max_tokens: maxOutputTokens, system: instructions,
    messages: [{ role: "user", content: images.length ? [...images.map(image => ({ type: "image", source: { type: "base64", media_type: image.mimeType, data: image.data } })), { type: "text", text: input }] : input }],
    ...(jsonSchema ? { output_config: { format: { type: "json_schema", schema: jsonSchema } } } : {}),
  };
  if (provider === "gemini") return {
    systemInstruction: { parts: [{ text: instructions }] },
    contents: [{ role: "user", parts: [...images.map(image => ({ inline_data: { mime_type: image.mimeType, data: image.data } })), { text: input }] }],
    generationConfig: { maxOutputTokens, ...(jsonSchema ? { responseMimeType: "application/json", responseSchema: jsonSchema } : {}) },
  };
  const userContent = images.length ? [{ type: "text", text: input }, ...images.map(image => ({ type: "image_url", image_url: { url: dataUrl(image) } }))] : input;
  const messages = [{ role: "system", content: instructions }, { role: "user", content: userContent }];
  if (provider === "openai") return {
    model, instructions, max_output_tokens: maxOutputTokens, store: false,
    input: images.length ? [{ role: "user", content: [{ type: "input_text", text: input }, ...images.map(image => ({ type: "input_image", image_url: dataUrl(image) }))] }] : input,
    ...(jsonSchema ? { text: { format: { type: "json_schema", name: "task_result", strict: true, schema: jsonSchema } } } : {}),
  };
  if (provider === "xai") return {
    model, messages, max_tokens: maxOutputTokens, stream: false,
    ...(jsonSchema ? { response_format: { type: "json_schema", json_schema: { name: "task_result", strict: true, schema: jsonSchema } } } : {}),
  };
  const body = { model, messages, max_tokens: maxOutputTokens, stream: false };
  const freeModel = provider === "openrouter" && model.endsWith(":free");
  if (jsonSchema && provider === "openrouter" && (!freeModel || STRUCTURED_OUTPUT_MODELS.has(model))) body.response_format = { type: "json_schema", json_schema: { name: "task_result", strict: true, schema: jsonSchema } };
  else if (jsonSchema) {
    // Model bez ścisłego schematu: tryb JSON i opis wymaganego kształtu w instrukcji.
    body.response_format = { type: "json_object" };
    messages[0] = { role: "system", content: `${instructions}

Odpowiedz wyłącznie jednym obiektem JSON zgodnym z tym schematem (bez komentarzy i bez bloków kodu). Wypełnij pola prawdziwą treścią — nie zwracaj schematu ani szablonu:
${JSON.stringify(jsonSchema)}` };
  }
  return body;
}

function endpoint(provider, model) {
  const base = PROVIDERS[provider];
  if (provider === "openai") return `${base.origin}/responses`;
  if (provider === "anthropic") return `${base.origin}/messages`;
  if (provider === "gemini") return `${base.origin}/models/${encodeURIComponent(model)}:generateContent`;
  return `${base.origin}/chat/completions`;
}

function textFromResponse(provider, payload) {
  if (provider === "openai") {
    const items = Array.isArray(payload?.output) ? payload.output : [];
    return items.flatMap(item => Array.isArray(item.content) ? item.content : []).filter(item => item.type === "output_text" && typeof item.text === "string").map(item => item.text).join("");
  }
  if (provider === "anthropic") return (payload?.content || []).filter(item => item.type === "text" && typeof item.text === "string").map(item => item.text).join("");
  if (provider === "gemini") return (payload?.candidates?.[0]?.content?.parts || []).filter(item => typeof item.text === "string").map(item => item.text).join("");
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(part => typeof part === "string" ? part : typeof part?.text === "string" ? part.text : "").join("");
  return "";
}

function usageFromResponse(provider, usage) {
  if (!usage) return undefined;
  const input = usage.input_tokens ?? usage.prompt_tokens ?? usage.promptTokenCount ?? usage.inputTokens;
  const output = usage.output_tokens ?? usage.completion_tokens ?? usage.candidatesTokenCount ?? usage.outputTokens;
  const cost = typeof usage.cost === "number" ? usage.cost : undefined;
  return {
    ...(Number.isFinite(input) ? { input_tokens: input } : {}),
    ...(Number.isFinite(output) ? { output_tokens: output } : {}),
    ...(cost !== undefined && provider === "openrouter" ? { provider_cost_usd: cost } : {}),
  };
}

/** Dostawca bywa gadatliwy i cytuje w błędzie klucz. Do dziennika trafia bez długich ciągów znaków. */
const withoutKeys = text => text.replace(/[\w-]{16,}/g, "…");

export function getProviderIds() { return [...ALLOWED_PROVIDERS]; }

export function supportsTask(model, task) {
  if (!model || model.capabilities?.text !== "verified") return false;
  if (task === "comment_analysis") return model.capabilities?.jsonSchema === "verified";
  return ["post_generation", "ad_copy", "message_reply"].includes(task);
}

export function createProviderAdapter(provider, fetchImpl = fetch) {
  if (!ALLOWED_PROVIDERS.has(provider)) throw new ProviderAdapterError("provider_not_supported", 400);
  const config = PROVIDERS[provider];
  return {
    id: provider,
    async listModels(apiKey, { timeoutMs = 10000, signal } = {}) {
      if (signal?.aborted) throw new ProviderAdapterError("request_cancelled", 499, false);
      const payload = await fetchJson(fetchImpl, `${config.origin}${config.listPath}`, {
        method: "GET", headers: authHeaders(provider, apiKey),
      }, timeoutMs, signal);
      return modelRows(provider, payload);
    },
    /** Czy klucz działa. OpenRouter ma publiczną listę modeli, więc pytamy o sam klucz. */
    async verifyKey(apiKey, { timeoutMs = 10000 } = {}) {
      if (provider === "openrouter") {
        await fetchJson(fetchImpl, `${config.origin}/key`, { method: "GET", headers: authHeaders(provider, apiKey) }, timeoutMs);
        return true;
      }
      await fetchJson(fetchImpl, `${config.origin}${config.listPath}`, { method: "GET", headers: authHeaders(provider, apiKey) }, timeoutMs);
      return true;
    },
    async complete({ apiKey, model, instructions, input, images, maxOutputTokens, jsonSchema, signal, timeoutMs = 45000 }) {
      if (!VALID_MODEL_ID.test(model)) throw new ProviderAdapterError("provider_model_invalid", 400);
      if (signal?.aborted) throw new ProviderAdapterError("request_cancelled", 499);
      const body = requestPayload(provider, model, { instructions, input, images, maxOutputTokens, jsonSchema });
      const headers = { ...authHeaders(provider, apiKey), "Content-Type": "application/json" };
      if (provider === "openrouter") {
        headers["HTTP-Referer"] = "https://asystent-ai.app";
        headers["X-OpenRouter-Title"] = "Asystent AI";
        // Free OpenRouter endpoints are usually offered by providers that may log
        // prompts, so strict zero-retention routing would leave no endpoint. Paid
        // models keep the strict policy; free ones follow the account's own
        // privacy settings (the UI tells the client about this trade-off).
        const free = model === "openrouter/free" || model.endsWith(":free");
        body.provider = free ? { allow_fallbacks: true } : { data_collection: "deny", zdr: true, allow_fallbacks: false };
        if (free) {
          // Free routes often pick reasoning models that spend the whole token
          // budget on hidden reasoning and return empty content. Keep reasoning
          // short and out of the answer, and allow more (free) output tokens.
          body.reasoning = REASONING_OFF_MODELS.has(model) ? { enabled: false } : { effort: "low", exclude: true };
          body.max_tokens = Math.min(12000, Math.max(Number(body.max_tokens) || 0, 6000));
        }
      }
      const combined = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
      let response;
      try {
        response = await fetchImpl(endpoint(provider, model), {
          method: "POST", headers, body: JSON.stringify(body), signal: combined, cache: "no-store",
        });
      } catch (error) {
        throw new ProviderAdapterError(error?.name === "TimeoutError" ? "provider_timeout" : error?.name === "AbortError" ? "request_cancelled" : "provider_network_error", error?.name === "AbortError" ? 499 : 502, false);
      }
      let payload = await response.json().catch(() => null);
      // Odpowiedź przerwana w trakcie (limit czasu) to nie „pusta odpowiedź”.
      if (payload === null && combined.aborted) {
        throw signal?.aborted ? new ProviderAdapterError("request_cancelled", 499, false) : new ProviderAdapterError("provider_timeout", 504, false);
      }
      if (!response.ok) {
        const status = response.status;
        throw new ProviderAdapterError(providerErrorCode(status, payload), status >= 400 && status < 500 ? status : 502, false);
      }
      let output = textFromResponse(provider, payload);
      // A free OpenRouter route sometimes lands on a model that returns nothing.
      // Retrying costs nothing there, so try once more; paid models never retry.
      if (!output && provider === "openrouter" && (model === "openrouter/free" || model.endsWith(":free")) && !combined.aborted) {
        // Ponowienie: gdy model zabrakło miejsca na odpowiedź, dajemy mu go więcej.
        const ranOut = payload?.choices?.[0]?.finish_reason === "length";
        const retryBody = ranOut ? { ...body, max_tokens: 12000 } : body;
        const retry = await fetchImpl(endpoint(provider, model), { method: "POST", headers, body: JSON.stringify(retryBody), signal: combined, cache: "no-store" }).catch(() => null);
        const retryPayload = retry?.ok ? await retry.json().catch(() => null) : null;
        output = retryPayload ? textFromResponse(provider, retryPayload) : "";
        if (output) payload = retryPayload;
      }
      if (!output) {
        // Diagnostyka bez treści: który model odpowiedział i dlaczego nic nie zwrócił.
        const choice = payload?.choices?.[0];
        console.error("AI provider empty response", { provider, requested: model, served: typeof payload?.model === "string" ? payload.model.slice(0, 80) : null,
          finish: choice?.finish_reason ?? null, reasoningChars: typeof choice?.message?.reasoning === "string" ? choice.message.reasoning.length : 0,
          refusal: Boolean(choice?.message?.refusal), error: typeof payload?.error?.message === "string" ? withoutKeys(payload.error.message).slice(0, 160) : null,
          outputTokens: payload?.usage?.completion_tokens ?? null });
        throw new ProviderAdapterError("provider_empty_response", 502, false);
      }
      if (body.response_format?.type === "json_object" && isTemplateJson(output)) {
        console.error("AI provider template output", { provider, requested: model, chars: output.length });
        throw new ProviderAdapterError("provider_invalid_output", 502, false);
      }
      return {
        output: [{ type: "message", content: [{ type: "output_text", text: output }] }],
        usage: usageFromResponse(provider, payload?.usage || payload?.usageMetadata),
        finish_reason: payload?.choices?.[0]?.finish_reason ?? payload?.stop_reason ?? payload?.candidates?.[0]?.finishReason ?? null,
        provider, model,
      };
    },
  };
}

