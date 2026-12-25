import "server-only";
import { createServiceClient } from "@/lib/supabase/service";
import { isSystemAdministrator } from "@/lib/admin/feature-access";
import { decryptAiProviderKey } from "@/lib/ai/provider-vault.mjs";
import { createProviderAdapter, type AiImage, type AiTask, type ProviderId } from "@/lib/ai/provider-adapters.mjs";
import { OUTAGE_CODES, askModels } from "@/lib/ai/fallback.mjs";
import { recordSafeApplicationError } from "@/lib/observability/error-log";
import { FREE_DAILY_LIMIT, OPENROUTER_MODELS, PAID_PROVIDER_IDS, RETIRED_PROVIDER_IDS, freeBudgetAllows, quotaDayStart, taskRole } from "@/lib/ai/models.mjs";

export type ProviderConfig = {
  provider: ProviderId; model: string; apiKey: string; capabilities: Record<string, string>;
  /** Darmowe AI przez OpenRouter (wspólny dzienny limit). */
  free?: boolean;
  /** Zapasowe modele, tylko gdy główny zawiedzie. */
  fallbackModels?: string[];
  /** Zadanie w tle: nikt nie czeka przy ekranie, a kolejka i tak ponowi je później. */
  background?: boolean;
};
export type ProviderAccess = { ok: true; config: ProviderConfig } | { ok: false; code: string };

function context(organizationId: string, provider: string) { return `ai-provider:${organizationId}:${provider}`; }

type ProviderRow = { provider: string; encrypted_api_key: string | null; model: string | null; cost_consent_at: string | null; updated_at: string | null; daily_request_limit: number | null; last_error_code: string | null; last_used_at: string | null };

export async function hasByokAiFeatureAccess(organizationId: string, userId: string) {
  const service = createServiceClient();
  if (!service) return false;
  const { data, error } = await service.rpc("byok_ai_feature_access", { target_organization_id: organizationId, target_user_id: userId });
  if (!error && data === true) return true;
  return isSystemAdministrator(userId, service);
}

/** Zapytania do darmowego AI od północy UTC (limit jest wspólny dla wszystkich darmowych modeli). */
export async function freeRequestsToday(organizationId: string) {
  const service = createServiceClient();
  if (!service) return 0;
  const { count } = await service.from("ai_usage").select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId).eq("provider", "openrouter").gte("created_at", quotaDayStart())
    // Odmowa przeciążonego albo wycofanego modelu nie zużywa odpowiedzi; nie liczymy jej do naszego limitu.
    .or(`error_code.is.null,error_code.not.in.(${[...OUTAGE_CODES].join(",")})`);
  return count ?? 0;
}

/** Stan darmowego limitu dla ustawień AI: ile zapytań dziś użyto i czy OpenRouter już odmówił. */
export async function freeQuotaStatus(organizationId: string) {
  const service = createServiceClient();
  if (!service) return null;
  const { data: row } = await service.from("organization_ai_providers").select("daily_request_limit,last_error_code,last_used_at")
    .eq("organization_id", organizationId).eq("provider", "openrouter").maybeSingle();
  if (!row) return null;
  const used = await freeRequestsToday(organizationId);
  const limit = row.daily_request_limit || FREE_DAILY_LIMIT;
  const exhausted = row.last_error_code === "free_daily_limit" && Boolean(row.last_used_at && row.last_used_at >= quotaDayStart());
  return { used: Math.min(used, limit), limit, exhausted };
}

/** Modele, o których wycofaniu już daliśmy znać: jeden wpis w dzienniku na uruchomienie serwera wystarczy. */
const reportedGone = new Set<string>();

type TaskResult = Awaited<ReturnType<ReturnType<typeof createProviderAdapter>["complete"]>>;

/** Sam tekst odpowiedzi modelu. */
export const taskText = (payload: { output?: Array<{ content?: Array<{ type?: string; text?: string }> }> } | null | undefined) =>
  payload?.output?.flatMap(entry => entry.content || []).find(entry => entry.type === "output_text")?.text || "";

/**
 * Dobiera dostawcę i model do zadania. Klient niczego nie wybiera:
 * - własny płatny klucz (OpenAI, Gemini, Claude) obsługuje wszystkie zadania,
 * - w przeciwnym razie darmowe AI przez OpenRouter: pisanie najpierw Gemma, a gdy
 *   jest przeciążona — jeden stały zapasowy model; zadania pomocnicze tak samo,
 *   sprawdzony model z jednym zapasowym.
 * Zadania pomocnicze i te w tle nie zużywają zapasu zostawionego na pisanie.
 */
export async function getOrganizationAiProvider(organizationId: string, task: AiTask, userId: string, options: { background?: boolean } = {}): Promise<ProviderAccess> {
  if (!["post_generation", "ad_copy", "message_reply", "comment_analysis"].includes(task)) return { ok: false, code: "task_not_supported" };
  const service = createServiceClient();
  if (!service) return { ok: false, code: "encryption_unavailable" };
  // Uprawnienie sprawdzamy przed jakimkolwiek zapytaniem do dostawcy.
  if (!await hasByokAiFeatureAccess(organizationId, userId)) return { ok: false, code: "ai_feature_disabled" };
  const { data, error } = await service.from("organization_ai_providers")
    .select("provider,encrypted_api_key,model,cost_consent_at,updated_at,daily_request_limit,last_error_code,last_used_at").eq("organization_id", organizationId);
  if (error) return { ok: false, code: "not_configured" };
  const rows = (data || []) as ProviderRow[];
  const role = taskRole(task);

  // Własny płatny klucz: zapisany z potwierdzeniem kosztów i z dobranym modelem.
  const paid = rows.filter(row => (PAID_PROVIDER_IDS as readonly string[]).includes(row.provider) && row.encrypted_api_key && row.cost_consent_at && row.model && row.model !== "provider-managed")
    .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0];
  const chosen = paid || rows.find(row => row.provider === "openrouter" && row.encrypted_api_key);
  if (!chosen) return { ok: false, code: rows.some(row => (RETIRED_PROVIDER_IDS as readonly string[]).includes(row.provider) || (PAID_PROVIDER_IDS as readonly string[]).includes(row.provider)) ? "provider_reconnect_required" : "not_configured" };

  if (!paid) {
    const limit = chosen.daily_request_limit || FREE_DAILY_LIMIT;
    const today = quotaDayStart();
    if (chosen.last_error_code === "free_daily_limit" && chosen.last_used_at && chosen.last_used_at >= today) return { ok: false, code: "free_daily_limit" };
    const used = await freeRequestsToday(organizationId);
    if (!freeBudgetAllows({ used, limit, role, background: options.background })) return { ok: false, code: role === "helper" || options.background ? "free_daily_reserve" : "free_daily_limit" };
  }

  let apiKey: string;
  try { apiKey = decryptAiProviderKey(String(chosen.encrypted_api_key), context(organizationId, chosen.provider)); }
  catch { return { ok: false, code: "credentials_unreadable" }; }
  if (paid) return { ok: true, config: { provider: paid.provider as ProviderId, model: String(paid.model), apiKey, capabilities: {} } };
  const [model, ...fallbackModels] = role === "writing" ? [OPENROUTER_MODELS.writing, OPENROUTER_MODELS.writingFallback] : OPENROUTER_MODELS.helper;
  return { ok: true, config: { provider: "openrouter", model, apiKey, capabilities: {}, free: true, fallbackModels, background: options.background } };
}

/**
 * Pyta AI. `readable` mówi, czy odpowiedź da się użyć: nieczytelną (np. ucięty JSON)
 * zastępuje odpowiedź zapasowego modelu, zamiast błędu na ekranie klienta.
 */
export async function createAiTaskResponse(organizationId: string, task: AiTask, request: {
  instructions: string; input: string; images?: AiImage[]; max_output_tokens?: number; timeout_ms?: number;
  text?: { format?: { type?: string; name?: string; strict?: boolean; schema?: Record<string, unknown> } };
  readable?: (text: string) => boolean;
  /** Bez drugiego podejścia: wywołujący ma w zanadrzu własne wyjście. */
  once?: boolean;
}, config?: ProviderConfig, signal?: AbortSignal) {
  if (!config) return { ok: false as const, status: 409, code: "actor_required" };
  const jsonSchema = request.text?.format?.type === "json_schema" ? request.text.format.schema : undefined;
  const { readable } = request, adapter = createProviderAdapter(config.provider);
  const answer = await askModels<TaskResult>({
    models: [config.model, ...(config.fallbackModels || [])], signal,
    ask: model => adapter.complete({
      apiKey: config.apiKey, model, instructions: request.instructions, input: request.input, images: request.images,
      maxOutputTokens: request.max_output_tokens ?? 1200, jsonSchema, signal, ...(request.timeout_ms ? { timeoutMs: request.timeout_ms } : {}),
    }),
    ...(readable ? { accept: (result: TaskResult) => readable(taskText(result)) } : {}),
    // Klient czeka przy ekranie: gdy wszystko jest zajęte, próbujemy sami drugi raz. Płatnych modeli nie ponawiamy.
    rounds: config.free && !config.background && !request.once ? 2 : 1,
    onError: (model, error) => {
      if (error.code !== "provider_model_unavailable" || reportedGone.has(model)) return;
      reportedGone.add(model);
      console.error("AI model is gone, replace it in src/lib/ai/models.mjs", { model });
      void recordSafeApplicationError({ organizationId, category: "ai", code: "ai_model_gone", route: `ai/${model.replace(/[^a-z0-9./-]/gi, "-")}`, severity: "critical" });
    },
  });
  if (!answer.ok) return { ok: false as const, ...answer.error };
  return { ok: true as const, response: { ok: true, status: 200 }, payload: answer.value, model: answer.value.model, provider: answer.value.provider };
}

/** Czego nie zrobi czekanie: te sprawy klient musi załatwić sam. */
const NEEDS_OWNER = new Set(["free_models_blocked", "provider_reconnect_required", "provider_no_credits", "ai_feature_disabled", "not_configured", "credentials_unreadable", "provider_credentials_rejected"]);

/** Komunikat dla klienta. `queued`: wiadomość czeka w kolejce, więc asystent dokończy bez klikania. */
export function providerErrorMessage(code: string, { queued = false }: { queued?: boolean } = {}) {
  if (queued && !NEEDS_OWNER.has(code)) return code.startsWith("free_daily") ? "Darmowy limit AI na dziś się skończył. Asystent sam dokończy jutro rano." : "Darmowe AI jest teraz zajęte. Asystent sam dokończy za kilkanaście minut.";
  switch (code) {
    case "free_daily_limit": return "Darmowy limit AI na dziś się skończył (ok. 50 zapytań dziennie). Odnowi się w nocy, więc spróbuj jutro.";
    case "free_daily_reserve": return "Darmowy limit AI na dziś jest prawie wykorzystany. Resztę zostawiamy na pisanie odpowiedzi, więc spróbuj jutro.";
    case "free_models_blocked": return "Ustawienia prywatności Twojego konta OpenRouter blokują darmowe modele. Otwórz openrouter.ai/settings/privacy i włącz darmowe modele, potem spróbuj ponownie.";
    case "provider_reconnect_required": return "Połączenie AI trzeba odnowić. Wejdź w Integracje i kliknij „Połącz AI”.";
    case "provider_no_credits": return "Twoje konto API nie ma środków. Doładuj je u dostawcy albo usuń własny klucz w Integracjach, żeby wrócić do darmowego AI.";
    case "ai_feature_disabled": return "Twój plan nie obejmuje pisania przez AI. Zmienisz go w zakładce „Plany i cennik”.";
    case "not_configured": return "Połącz AI w Integracjach — to jedno kliknięcie.";
    case "credentials_unreadable": return "Połączenie AI trzeba odnowić. Wejdź w Integracje i kliknij „Połącz AI”.";
    case "provider_credentials_rejected": return "Dostawca AI odrzucił połączenie. Wejdź w Integracje i połącz AI ponownie.";
    case "provider_rate_limited": return "Darmowe AI jest teraz zajęte. Spróbuj ponownie za kilka minut.";
    case "provider_model_busy": return "Darmowe AI jest teraz przeciążone. To, co masz w formularzu, zostaje. Spróbuj ponownie za kilka minut.";
    case "provider_timeout": return "AI odpowiadało zbyt długo. Spróbuj ponownie za chwilę.";
    case "provider_model_unavailable":
    case "provider_unavailable": return "AI jest chwilowo niedostępne. Spróbuj ponownie za kilka minut.";
    case "provider_empty_response": return "AI nie zwróciło odpowiedzi. Spróbuj ponownie za chwilę.";
    case "provider_invalid_output": return "AI zwróciło niepełną odpowiedź. Spróbuj ponownie za chwilę.";
    case "provider_network_error": return "Nie udało się połączyć z AI. Spróbuj ponownie za chwilę.";
    default: return "AI nie zadziałało tym razem. Spróbuj ponownie za chwilę.";
  }
}

export async function validateProviderKey(provider: ProviderId, apiKey: string) {
  try { return { ok: true as const, models: await createProviderAdapter(provider).listModels(apiKey) }; }
  catch (error) {
    const code = typeof error === "object" && error && "code" in error ? String(error.code) : "provider_unavailable";
    return { ok: false as const, code };
  }
}

/** True only for models the provider itself marks as free (OpenRouter ":free" variants). */
export const isAllowedFreeModel = (model: string, provider: string = "openrouter") => provider === "openrouter" && (model === "openrouter/free" || model.endsWith(":free"));
