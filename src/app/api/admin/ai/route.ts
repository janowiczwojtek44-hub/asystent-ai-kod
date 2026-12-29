import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSystemAdminActor } from "@/lib/admin/system-admin";
import { createServiceClient } from "@/lib/supabase/service";
import { hasSameOrigin } from "@/lib/http";
import { serverKey } from "@/lib/ai/server-key";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
function denied(status: string) {
  const code = status === "unauthenticated" ? 401 : status === "forbidden" ? 403 : 503;
  return NextResponse.json({ error: code === 401 ? "Zaloguj się." : code === 403 ? "Brak uprawnień administratora systemu." : "Panel administracyjny jest niedostępny." }, { status: code });
}

/** Koszt AI w tym miesiącu, firma po firmie, i stan wyłącznika. Samego klucza nie pokazujemy, tylko to, czy jest. */
export async function GET() {
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") return denied(actor.status);
  const [control, costs] = await Promise.all([
    actor.service.from("ai_provider_controls").select("enabled").eq("provider", "openrouter").maybeSingle(),
    actor.service.rpc("get_system_admin_ai_costs", { actor_user_id: actor.user.id }),
  ]);
  if (control.error || costs.error || !costs.data) {
    console.error("AI costs unavailable", { code: control.error?.code || costs.error?.code || "empty" });
    return NextResponse.json({ error: "Nie udało się pobrać kosztów AI." }, { status: 503 });
  }
  return NextResponse.json({ enabled: control.data?.enabled === true, keyReady: Boolean(serverKey()), costs: costs.data }, { headers: { "Cache-Control": "private, no-store" } });
}

const updateSchema = z.object({ action: z.literal("provider"), enabled: z.boolean() });
export async function PUT(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") return denied(actor.status);
  const service = createServiceClient();
  if (!service) return NextResponse.json({ error: "Brak konfiguracji serwerowej." }, { status: 503 });
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Nieprawidłowe ustawienie dostawcy." }, { status: 400 });
  const { error: updateError } = await service.from("ai_provider_controls").update({ enabled: parsed.data.enabled, updated_at: new Date().toISOString(), updated_by: actor.user.id }).eq("provider", "openrouter");
  if (updateError) return NextResponse.json({ error: "Nie udało się zmienić dostawcy." }, { status: 503 });
  const { error } = await service.from("ai_provider_admin_audit").insert({ actor_user_id: actor.user.id, provider: "openrouter", model: null, action: parsed.data.enabled ? "provider_enabled" : "provider_disabled" });
  if (error) {
    console.error("Provider control audit insert failed", { code: error.code });
    return NextResponse.json({ error: "Ustawienie zmieniono, ale nie zapisano audytu. Zgłoś problem operatorowi." }, { status: 503 });
  }
  return NextResponse.json({ updated: true });
}
