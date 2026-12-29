import "server-only";
import { createServiceClient } from "@/lib/supabase/service";
import { isSystemAdministrator } from "@/lib/admin/feature-access";
import { decryptAiProviderKey } from "@/lib/ai/provider-vault.mjs";
import { createProviderAdapter, type AiImage, type AiTask, type ProviderId } from "@/lib/ai/provider-adapters.mjs";
import { askModels } from "@/lib/ai/fallback.mjs";
import { reportSafeApplicationError } from "@/lib/observability/error-log";
import { PAID_PROVIDER_IDS, PLATFORM_MODELS, RETIRED_PROVIDER_IDS, UNKNOWN_COST_USD } from "@/lib/ai/models.mjs";
import { allowanceBlocks, type AiAllowance, type AiSource } from "@/lib/ai/budget.mjs";
import { reportServerKey, serverKey } from "@/lib/ai/server-key";

export type ProviderConfig = {
  provider: ProviderId; model: string; apiKey: string;
  /** Kto płaci: firma swoim kluczem (own), jej plan (platform) albo okres próbny (trial). Dwa ostatnie idą na kluczu serwera. */
  source: AiSource;
  /** Ile dolarów kosztowały zapytania od ostatniego zapisu zużycia, razem z tymi, których odpowiedzi nie użyliśmy. */
  spentUsd?: number;
  /** Zapasowe modele, tylko gdy główny zawiedzie. */
  fallbackModels?: string[];
  /** Zadanie w tle: nikt nie czeka przy ekranie, a kolejka i tak ponowi je później. */
  background?: boolean;
};
export type ProviderAccess = { ok: true; config: ProviderConfig } | { ok: false; code: string };

function context(organizationId: string, provider: string) { return `ai-provider:${organizationId}:${provider}`; }

type ProviderRow = { provider: string; encrypted_api_key: string | null; model: string | null; cost_consent_at: string | null; updated_at: string | null };

export async function hasByokAiFeatureAccess(organizationId: string, userId: string) {
  const service = createServiceClient();
  if (!service) return false;
  const { data, error } = await service.rpc("byok_ai_feature_access", { target_organization_id: organizationId, target_user_id: userId });
  if (!error && data === true) return true;
  return isSystemAdministrator(userId, service);
}

/** Modele, o których wycofaniu już daliśmy znać: jeden wpis w dzienniku na uruchomienie serwera wystarczy. */
const reportedGone = new Set<string>();

type TaskResult = Awaited<ReturnType<ReturnType<typeof createProviderAdapter>["complete"]>>;

/** Sam tekst odpowiedzi modelu. */
export const taskText = (payload: { output?: Array<{ content?: Array<{ type?: string; text?: string }> }> } | null | undefined) =>
  payload?.output?.flatMap(entry => entry.content || []).find(entry => entry.type === "output_text")?.text || "";

/** Nazwa rezerwacji w bazie: po pierwszym członie baza wie, z którego budżetu ją policzyć. */
export const reservedModel = (config: ProviderConfig) => `${config.source}:${config.provider}:${config.model}`;

/**
 * Dobiera klucz i model do zadania. Klient niczego nie wybiera:
 * - własny płatny klucz firmy (Zaawansowane) obsługuje wszystko i nie ma naszego limitu,
 * - plan i okres próbny: tani płatny model na kluczu serwera, w granicach budżetu,
 * - bez planu i próby AI nie pisze, także na własnym kluczu.
 * `posts`: automatyczny pomysł na post. Z niego rezygnujemy pierwszego, gdy budżet się kończy.
 */
export async function getOrganizationAiProvider(organizationId: string, task: AiTask, userId: string, options: { background?: boolean; posts?: boolean } = {}): Promise<ProviderAccess> {
  if (!["post_generation", "ad_copy", "message_reply", "comment_analysis"].includes(task)) return { ok: false, code: "task_not_supported" };
  const service = createServiceClient();
  if (!service) return { ok: false, code: "encryption_unavailable" };
  // Uprawnienie sprawdzamy przed jakimkolwiek zapytaniem do dostawcy.
  if (!await hasByokAiFeatureAccess(organizationId, userId)) return { ok: false, code: "ai_feature_disabled" };
  const [{ data, error }, { data: allowed, error: allowanceError }] = await Promise.all([
    service.from("organization_ai_providers")
      .select("provider,encrypted_api_key,model,cost_consent_at,updated_at").eq("organization_id", organizationId),
    service.rpc("ai_allowance", { target_organization_id: organizationId }),
  ]);
  if (error || allowanceError || !allowed) return { ok: false, code: "ai_reservation_failed" };
  const allowance = allowed as AiAllowance;
  if (allowance.source === "none") return { ok: false, code: "ai_plan_required" };
  const rows = (data || []) as ProviderRow[];
  const { background, posts } = options;

  // Własny płatny klucz: zapisany z potwierdzeniem kosztów i z dobranym modelem.
  const paid = rows.filter(row => (PAID_PROVIDER_IDS as readonly string[]).includes(row.provider) && row.encrypted_api_key && row.cost_consent_at && row.model && row.model !== "provider-managed")
    .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0];
  if (paid) {
    let apiKey: string;
    try { apiKey = decryptAiProviderKey(String(paid.encrypted_api_key), context(organizationId, paid.provider)); } catch { return { ok: false, code: "credentials_unreadable" }; }
    return { ok: true, config: { source: "own", provider: paid.provider as ProviderId, model: String(paid.model), apiKey, background } };
  }
  // Dostęp włączony ręcznie, bez planu: AI działa tylko na kluczu firmy.
  if (allowance.source === "manual") {
    const old = rows.some(row => (RETIRED_PROVIDER_IDS as readonly string[]).includes(row.provider) || (PAID_PROVIDER_IDS as readonly string[]).includes(row.provider));
    return { ok: false, code: old ? "provider_reconnect_required" : "ai_plan_required" };
  }

  const code = allowanceBlocks(allowance, { posts });
  if (code) return { ok: false, code };
  // Firma ma prawo do AI, a na serwerze brakuje klucza albo administrator zatrzymał pisanie. To nasza sprawa, nie klienta.
  const apiKey = serverKey();
  if (!apiKey) reportServerKey("missing", organizationId);
  if (!apiKey || allowance.paused) return { ok: false, code: "ai_setup_pending" };
  const [model, ...fallbackModels] = PLATFORM_MODELS;
  return { ok: true, config: { source: allowance.source, provider: "openrouter", model, fallbackModels, apiKey, background } };
}

/** Kłopot z naszym kluczem: brak środków, wyczerpany limit wydatków albo zły klucz. Klient nic z tym nie zrobi. */
const SERVER_KEY_CODES = new Set(["provider_no_credits", "provider_credentials_rejected"]);
/** Po tych błędach nie wiadomo, czy dostawca policzył za zapytanie. */
const UNKNOWN_COST_CODES = new Set(["provider_timeout", "provider_network_error", "request_cancelled"]);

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
  // Koszt liczymy z każdej próby, także tej, której odpowiedzi nie użyliśmy: dostawca i tak ją policzył.
  const spend = (cost: number | undefined) => { config.spentUsd = (config.spentUsd || 0) + (cost || 0); };
  const answer = await askModels<TaskResult>({
    models: [config.model, ...(config.fallbackModels || [])], signal,
    ask: async model => {
      const result = await adapter.complete({
        apiKey: config.apiKey, model, instructions: request.instructions, input: request.input, images: request.images,
        maxOutputTokens: request.max_output_tokens ?? 1200, jsonSchema, signal, ...(request.timeout_ms ? { timeoutMs: request.timeout_ms } : {}),
      });
      spend(result.usage?.provider_cost_usd ?? (config.source === "own" ? 0 : UNKNOWN_COST_USD));
      return result;
    },
    ...(readable ? { accept: (result: TaskResult) => readable(taskText(result)) } : {}),
    // Klient czeka przy ekranie: gdy wszystko jest zajęte, próbujemy sami drugi raz. Własnego płatnego klucza firmy nie obciążamy powtórkami.
    rounds: config.source !== "own" && !config.background && !request.once ? 2 : 1,
    onError: (model, error) => {
      if (config.source !== "own") spend(error.costUsd ?? (UNKNOWN_COST_CODES.has(error.code) ? UNKNOWN_COST_USD : 0));
      if (error.code !== "provider_model_unavailable" || reportedGone.has(model)) return;
      reportedGone.add(model);
      console.error("AI model is gone, replace it in src/lib/ai/models.mjs", { model });
      reportSafeApplicationError({ organizationId, category: "ai", code: "ai_model_gone", route: `ai/${model.replace(/[^a-z0-9./-]/gi, "-")}`, severity: "critical" });
    },
  });
  if (!answer.ok) {
    const { code, status } = answer.error;
    if (config.source === "own" || !SERVER_KEY_CODES.has(code)) return { ok: false as const, code, status };
    reportServerKey(code, organizationId);
    return { ok: false as const, code: "ai_setup_pending", status };
  }
  return { ok: true as const, response: { ok: true, status: 200 }, payload: answer.value, model: answer.value.model, provider: answer.value.provider };
}

/** Czego nie zrobi czekanie do jutra: te sprawy załatwia właściciel albo nowy plan. */
const NEEDS_OWNER = new Set(["provider_reconnect_required", "provider_no_credits", "ai_feature_disabled", "credentials_unreadable", "provider_credentials_rejected",
  "ai_budget_reached", "ai_plan_required", "ai_not_in_plan", "ai_trial_limit", "ai_trial_connect", "ai_trial_reused"]);
const TODAY_IS_OVER = new Set(["free_daily_limit", "ai_trial_pool"]);

/** Komunikat dla klienta. `queued`: wiadomość czeka w kolejce, więc asystent dokończy bez klikania. */
export function providerErrorMessage(code: string, { queued = false }: { queued?: boolean } = {}) {
  if (queued && code === "ai_setup_pending") return "Pisanie przez AI ma chwilową przerwę po naszej stronie. Asystent sam dokończy.";
  if (queued && !NEEDS_OWNER.has(code)) return TODAY_IS_OVER.has(code) ? "Limit AI na dziś się skończył. Asystent sam dokończy jutro rano." : "AI jest teraz zajęte. Asystent sam dokończy za kilkanaście minut.";
  switch (code) {
    case "ai_budget_reached": return "Limit odpowiedzi AI na ten miesiąc się skończył. Wiadomości przychodzą dalej, ale asystent nie pisze. Weź wyższy plan albo poczekaj do pierwszego.";
    case "ai_budget_reserve": return "Limit odpowiedzi AI na ten miesiąc jest prawie wykorzystany. Resztę zostawiamy na odpowiedzi klientom.";
    case "ai_trial_limit": return "Odpowiedzi AI z okresu próbnego się skończyły. Wiadomości przychodzą dalej. Zamów plan, a asystent wróci do pisania.";
    case "ai_trial_connect": return "Odpowiedzi AI na start się skończyły. Podłącz skrzynkę, Facebooka albo WhatsApp w Integracjach, a asystent wróci do pisania.";
    case "ai_trial_reused": return "Podłączone tu konto korzystało już z okresu próbnego w innej firmie, więc asystent nie pisze. Zamów plan albo odłącz je i podłącz inne.";
    case "ai_plan_required": return "Asystent teraz nie pisze, bo firma nie ma planu. Wybierz go w zakładce „Plany i cennik”.";
    case "ai_not_in_plan":
    case "ai_feature_disabled": return "Twój plan nie obejmuje pisania przez AI. Zmienisz go w zakładce „Plany i cennik”.";
    case "free_daily_limit":
    case "ai_trial_pool": return "Limit AI na dziś się skończył. Odnowi się w nocy, więc spróbuj jutro.";
    case "ai_setup_pending": return "Pisanie przez AI ma chwilową przerwę po naszej stronie. Już to widzimy. Spróbuj ponownie później.";
    case "provider_no_credits": return "Twoje konto API nie ma środków. Doładuj je u dostawcy albo usuń własny klucz w Integracjach.";
    case "provider_reconnect_required":
    case "credentials_unreadable":
    case "provider_credentials_rejected": return "Twój własny klucz API nie działa. Wklej go ponownie albo usuń w Integracjach.";
    case "ai_concurrency_guard": return "Za dużo próśb do AI naraz. Spróbuj ponownie za chwilę.";
    case "ai_reservation_failed": return "Nie udało się sprawdzić limitu AI. Spróbuj ponownie za chwilę.";
    case "provider_rate_limited": return "AI jest teraz zajęte. Spróbuj ponownie za kilka minut.";
    case "provider_model_busy": return "AI jest teraz przeciążone. To, co masz w formularzu, zostaje. Spróbuj ponownie za kilka minut.";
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

