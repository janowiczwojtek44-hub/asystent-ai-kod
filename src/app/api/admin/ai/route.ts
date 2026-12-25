import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSystemAdminActor } from "@/lib/admin/system-admin";
import { createServiceClient } from "@/lib/supabase/service";
import { hasSameOrigin } from "@/lib/http";
import { isAllowedFreeModel } from "@/lib/ai/provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
function denied(status: string) {
  const code = status === "unauthenticated" ? 401 : status === "forbidden" ? 403 : 503;
  return NextResponse.json({ error: code === 401 ? "Zaloguj się." : code === 403 ? "Brak uprawnień administratora systemu." : "Panel administracyjny jest niedostępny." }, { status: code });
}

export async function GET() {
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") return denied(actor.status);
  const service = createServiceClient();
  if (!service) return NextResponse.json({ error: "Brak konfiguracji serwerowej." }, { status: 503 });
  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  const [{ data: controls, error: controlsError }, { data: models, error: modelsError },
    { count: connectedCount, error: connectedError }, { data: providers, error: providersError },
    { count: requestCount, error: requestError }, { count: failedCount, error: failedError }] = await Promise.all([
    service.from("ai_provider_controls").select("provider,enabled,experimental,updated_at"),
    service.from("ai_provider_model_controls").select("provider,model,enabled,updated_at"),
    service.from("organization_ai_providers").select("organization_id", { count: "exact", head: true }).not("encrypted_api_key", "is", null),
    service.from("organization_ai_providers").select("organization_id,provider,model,connection_status,last_tested_at,last_error_code,last_used_at").or("connection_status.eq.error,last_error_code.not.is.null").limit(1000),
    service.from("ai_usage").select("id", { count: "exact", head: true }).eq("provider", "openrouter").gte("created_at", since),
    service.from("ai_usage").select("id", { count: "exact", head: true }).eq("provider", "openrouter").eq("status", "failed").gte("created_at", since),
  ]);
  if (controlsError || modelsError || connectedError || providersError || requestError || failedError) {
    return NextResponse.json({ error: "Nie udało się pobrać statystyk dostawcy AI." }, { status: 503 });
  }
  const orgIds = [...new Set((providers || []).map(row => row.organization_id))];
  const { data: organizations } = orgIds.length ? await service.from("organizations").select("id,name").in("id", orgIds) : { data: [] };
  const names = new Map((organizations || []).map(org => [org.id, org.name]));
  return NextResponse.json({ controls: controls || [], models: models || [], stats: { connectedOrganizations: connectedCount ?? 0,
    requests30d: requestCount ?? 0, failed30d: failedCount ?? 0 }, organizations: (providers || []).map(row => ({ organizationId: row.organization_id,
      name: names.get(row.organization_id) || "Organizacja", model: row.model, status: row.connection_status,
      lastTestedAt: row.last_tested_at, lastUsedAt: row.last_used_at, lastErrorCode: row.last_error_code })).filter(row => row.status === "error" || row.lastErrorCode) },
    { headers: { "Cache-Control": "private, no-store" } });
}

const updateSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("provider"), enabled: z.boolean() }),
  z.object({ action: z.literal("model"), model: z.string().trim().min(1).max(180), enabled: z.boolean() }),
]);
export async function PUT(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") return denied(actor.status);
  const service = createServiceClient();
  if (!service) return NextResponse.json({ error: "Brak konfiguracji serwerowej." }, { status: 503 });
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || (parsed.data.action === "model" && !isAllowedFreeModel(parsed.data.model))) return NextResponse.json({ error: "Nieprawidłowe ustawienie dostawcy lub modelu." }, { status: 400 });
  let action: string;
  let model: string | null = null;
  if (parsed.data.action === "provider") {
    const { error } = await service.from("ai_provider_controls").update({ enabled: parsed.data.enabled, updated_at: new Date().toISOString(), updated_by: actor.user.id }).eq("provider", "openrouter");
    if (error) return NextResponse.json({ error: "Nie udało się zmienić dostawcy." }, { status: 503 });
    action = parsed.data.enabled ? "provider_enabled" : "provider_disabled";
  } else {
    model = parsed.data.model;
    const { error } = await service.from("ai_provider_model_controls").upsert({ provider: "openrouter", model, enabled: parsed.data.enabled, updated_at: new Date().toISOString(), updated_by: actor.user.id }, { onConflict: "provider,model" });
    if (error) return NextResponse.json({ error: "Nie udało się zmienić modelu." }, { status: 503 });
    action = parsed.data.enabled ? "model_enabled" : "model_disabled";
  }
  const { error } = await service.from("ai_provider_admin_audit").insert({ actor_user_id: actor.user.id, provider: "openrouter", model, action });
  if (error) {
    console.error("Provider control audit insert failed", { code: error.code });
    return NextResponse.json({ error: "Ustawienie zmieniono, ale nie zapisano audytu. Zgłoś problem operatorowi." }, { status: 503 });
  }
  return NextResponse.json({ updated: true });
}
