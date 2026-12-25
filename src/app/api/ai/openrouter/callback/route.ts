import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAiKnowledgeActor } from "@/lib/ai/knowledge-actor";
import { hasByokAiFeatureAccess } from "@/lib/ai/provider";
import { encryptAiProviderKey, isAiProviderKeyringReady } from "@/lib/ai/provider-vault.mjs";
import { OAUTH_CALLBACK_PATH, OAUTH_COOKIE, OauthExchangeError, decodeOauthCookie, exchangeOpenRouterCode, openRouterDailyLimit } from "@/lib/ai/openrouter-oauth.mjs";
import { createServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function sameText(a: string, b: string) {
  const left = Buffer.from(a); const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Powrót z OpenRouter: wymiana kodu na klucz, zapis zaszyfrowany, komunikat w Integracjach. */
export async function GET(request: NextRequest) {
  const finish = (query: string) => {
    const response = NextResponse.redirect(new URL(`/integrations?${query}#model-ai`, request.url));
    response.cookies.set(OAUTH_COOKIE, "", { httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "lax", path: OAUTH_CALLBACK_PATH, maxAge: 0 });
    response.headers.set("Cache-Control", "no-store");
    return response;
  };
  const params = request.nextUrl.searchParams;
  const code = params.get("code")?.trim() || "";
  const pending = decodeOauthCookie(request.cookies.get(OAUTH_COOKIE)?.value);
  // Odmowa lub zamknięcie okna zgody: OpenRouter wraca bez kodu.
  if (!code) return finish(pending ? "ai=cancelled" : "ai=error&reason=expired");
  if (!pending) return finish("ai=error&reason=expired");
  if (!sameText(params.get("state") || "", pending.state)) return finish("ai=error&reason=state");
  const actor = await getAiKnowledgeActor();
  if (!actor.ok) return actor.status === 401 ? NextResponse.redirect(new URL("/", request.url)) : finish("ai=error&reason=role");
  if (actor.organizationId !== pending.organizationId || actor.user.id !== pending.userId) return finish("ai=error&reason=state");
  if (!isAiProviderKeyringReady()) return finish("ai=error&reason=setup");
  if (!await hasByokAiFeatureAccess(actor.organizationId, actor.user.id)) return finish("ai=error&reason=feature");
  const service = createServiceClient();
  if (!service) return finish("ai=error&reason=setup");

  let key: string;
  try { key = await exchangeOpenRouterCode({ code, verifier: pending.verifier }); }
  catch (error) { return finish(`ai=error&reason=${error instanceof OauthExchangeError ? error.code : "exchange"}`); }
  const dailyLimit = await openRouterDailyLimit(key);
  let encrypted: string;
  try { encrypted = encryptAiProviderKey(key, `ai-provider:${actor.organizationId}:openrouter`); }
  catch { return finish("ai=error&reason=setup"); }

  const now = new Date().toISOString();
  const { data: existing } = await service.from("organization_ai_providers").select("provider").eq("organization_id", actor.organizationId).eq("provider", "openrouter").maybeSingle();
  const { error } = await service.from("organization_ai_providers").upsert({
    organization_id: actor.organizationId, provider: "openrouter", encrypted_api_key: encrypted, model: "provider-managed",
    connection_status: "connected", last_error_code: null, last_tested_at: now, daily_request_limit: dailyLimit, updated_at: now, updated_by: actor.user.id,
  }, { onConflict: "organization_id,provider" });
  if (error) { console.error("OpenRouter OAuth key save failed", { code: error.code }); return finish("ai=error&reason=save"); }
  const { error: auditError } = await service.from("ai_provider_audit").insert({ organization_id: actor.organizationId, actor_user_id: actor.user.id, provider: "openrouter", action: existing ? "key_changed" : "connected", model: "oauth" });
  if (auditError) console.error("OpenRouter OAuth audit insert failed", { code: auditError.code });
  return finish("ai=connected");
}
