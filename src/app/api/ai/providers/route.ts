import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAiKnowledgeActor } from "@/lib/ai/knowledge-actor";
import { createServiceClient } from "@/lib/supabase/service";
import { encryptAiProviderKey, isAiProviderKeyringReady } from "@/lib/ai/provider-vault.mjs";
import { createProviderAdapter, getProviderIds, type ProviderId } from "@/lib/ai/provider-adapters.mjs";
import { PAID_PROVIDER_IDS, RETIRED_PROVIDER_IDS, pickPaidModel } from "@/lib/ai/models.mjs";
import { freeQuotaStatus, hasByokAiFeatureAccess } from "@/lib/ai/provider";
import { hasSameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Własny klucz tylko dla płatnych API: ChatGPT (OpenAI), Gemini i Claude. Darmowe AI łączy się przyciskiem „Połącz AI”.
const schema = z.object({ provider: z.enum(["openai", "gemini", "anthropic"]), apiKey: z.string().trim().min(10).max(512), costConsent: z.literal(true) });
const ctx = (org: string, provider: string) => `ai-provider:${org}:${provider}`;

async function actorContext() {
  const actor = await getAiKnowledgeActor();
  if (!actor.ok) return { response: NextResponse.json({ error: actor.message }, { status: actor.status }) };
  const service = createServiceClient();
  if (!service) return { response: NextResponse.json({ error: "Usługa konfiguracji AI jest niedostępna." }, { status: 503 }) };
  return { actor, service };
}

export async function GET() {
  const context = await actorContext();
  if ("response" in context) return context.response;
  const { data, error } = await context.service.from("organization_ai_providers")
    .select("provider,model,connection_status,last_used_at,last_error_code,updated_at,cost_consent_at")
    .eq("organization_id", context.actor.organizationId);
  if (error) return NextResponse.json({ error: "Nie udało się odczytać połączenia AI." }, { status: 503 });
  const rows = data || [];
  const paid = rows.filter(row => (PAID_PROVIDER_IDS as readonly string[]).includes(row.provider) && row.cost_consent_at && row.model && row.model !== "provider-managed")
    .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  const openrouter = rows.find(row => row.provider === "openrouter");
  return NextResponse.json({
    providers: rows.map(row => ({
      provider: row.provider, status: row.connection_status, lastErrorCode: row.last_error_code, lastUsedAt: row.last_used_at,
      retired: (RETIRED_PROVIDER_IDS as readonly string[]).includes(row.provider),
      // Klucz płatny zapisany przed zmianą (bez dobranego modelu) trzeba zapisać ponownie.
      needsReconnect: (RETIRED_PROVIDER_IDS as readonly string[]).includes(row.provider) || ((PAID_PROVIDER_IDS as readonly string[]).includes(row.provider) && !paid.some(item => item.provider === row.provider)),
    })),
    active: paid[0] ? { provider: paid[0].provider, kind: "paid" } : openrouter ? { provider: "openrouter", kind: "free" } : null,
    quota: openrouter && !paid[0] ? await freeQuotaStatus(context.actor.organizationId) : null,
    encryptionReady: isAiProviderKeyringReady(),
  }, { headers: { "Cache-Control": "private, no-store" } });
}

/** Zapisuje własny płatny klucz: sprawdza go u dostawcy i dobiera model z jednego miejsca (models.mjs). */
export async function PUT(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Odśwież stronę i spróbuj ponownie." }, { status: 403 });
  const context = await actorContext();
  if ("response" in context) return context.response;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Wklej cały klucz API i potwierdź, że koszty nalicza dostawca." }, { status: 400 });
  const { provider, apiKey } = parsed.data;
  if (!isAiProviderKeyringReady()) return NextResponse.json({ error: "Zapisywanie kluczy jest chwilowo wyłączone. Napisz do nas." }, { status: 503 });
  if (!await hasByokAiFeatureAccess(context.actor.organizationId, context.actor.user.id)) return NextResponse.json({ error: "Funkcja AI nie jest włączona w Twoim pakiecie." }, { status: 403 });
  let model: string | null;
  try { model = pickPaidModel(provider, (await createProviderAdapter(provider as ProviderId).listModels(apiKey)).map(item => item.id)); }
  catch (cause) {
    const code = typeof cause === "object" && cause && "code" in cause ? String(cause.code) : "";
    if (code === "provider_credentials_rejected") return NextResponse.json({ error: "Klucz nie działa. Sprawdź, czy skopiowałeś cały klucz z płatnego konta API." }, { status: 400 });
    if (code === "provider_no_credits") return NextResponse.json({ error: "Konto API nie ma środków. Doładuj je u dostawcy i spróbuj ponownie." }, { status: 400 });
    return NextResponse.json({ error: "Nie udało się teraz sprawdzić klucza. Spróbuj za minutę." }, { status: 502 });
  }
  if (!model) return NextResponse.json({ error: "Ten klucz nie ma dostępu do modelu, którego używamy. Sprawdź, czy to klucz z płatnego konta API." }, { status: 409 });
  let encrypted: string;
  try { encrypted = encryptAiProviderKey(apiKey, ctx(context.actor.organizationId, provider)); }
  catch { return NextResponse.json({ error: "Nie udało się zaszyfrować klucza." }, { status: 503 }); }
  const { data: existing } = await context.service.from("organization_ai_providers").select("provider").eq("organization_id", context.actor.organizationId).eq("provider", provider).maybeSingle();
  const now = new Date().toISOString();
  const { error } = await context.service.from("organization_ai_providers").upsert({
    organization_id: context.actor.organizationId, provider, encrypted_api_key: encrypted, model,
    connection_status: "connected", last_error_code: null, last_tested_at: now, cost_consent_at: now, updated_at: now, updated_by: context.actor.user.id,
  }, { onConflict: "organization_id,provider" });
  if (error) { console.error("AI provider credential save failed", { code: error.code, provider }); return NextResponse.json({ error: "Nie udało się zapisać klucza." }, { status: 503 }); }
  const { error: auditError } = await context.service.from("ai_provider_audit").insert({ organization_id: context.actor.organizationId,
    actor_user_id: context.actor.user.id, provider, action: existing ? "key_changed" : "connected", model });
  if (auditError) console.error("AI provider audit insert failed", { code: auditError.code, provider });
  return NextResponse.json({ saved: true, provider }, { headers: { "Cache-Control": "no-store" } });
}

/** „Rozłącz” / „Usuń klucz”: usuwa zapisany klucz z naszej bazy. */
export async function DELETE(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Odśwież stronę i spróbuj ponownie." }, { status: 403 });
  const context = await actorContext();
  if ("response" in context) return context.response;
  const provider = request.nextUrl.searchParams.get("provider") || "";
  if (!getProviderIds().includes(provider as ProviderId)) return NextResponse.json({ error: "Nieznany dostawca." }, { status: 400 });
  const { data: removed, error } = await context.service.from("organization_ai_providers").delete().eq("organization_id", context.actor.organizationId).eq("provider", provider).select("provider").maybeSingle();
  if (error) return NextResponse.json({ error: "Nie udało się rozłączyć." }, { status: 503 });
  if (removed) {
    const { error: auditError } = await context.service.from("ai_provider_audit").insert({ organization_id: context.actor.organizationId,
      actor_user_id: context.actor.user.id, provider, action: "disconnected", model: null });
    if (auditError) console.error("AI provider disconnect audit insert failed", { code: auditError.code, provider });
  }
  return NextResponse.json({ disconnected: true }, { headers: { "Cache-Control": "no-store" } });
}
