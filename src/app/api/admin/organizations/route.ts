import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSystemAdminActor } from "@/lib/admin/system-admin";
import { hasSameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function errorResponse(status: string) {
  if (status === "unauthenticated") return NextResponse.json({ error: "Zaloguj się." }, { status: 401 });
  if (status === "forbidden") return NextResponse.json({ error: "Brak uprawnień administratora systemu." }, { status: 403 });
  if (status === "setup") return NextResponse.json({ error: "Supabase nie jest skonfigurowany." }, { status: 503 });
  return NextResponse.json({ error: "Panel administracyjny nie jest skonfigurowany." }, { status: 503 });
}

export async function GET() {
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") return errorResponse(actor.status);
  const [{ data, error }, { data: audit, error: auditError }, { data: limits, error: limitsError }, { data: metrics, error: metricsError }, { data: details, error: detailsError }] = await Promise.all([
    actor.service.rpc("get_system_admin_overview", { actor_user_id: actor.user.id }),
    actor.service.rpc("get_system_admin_audit", { actor_user_id: actor.user.id, row_limit: 100 }),
    actor.service.rpc("get_system_admin_ai_limits_full", { actor_user_id: actor.user.id }),
    actor.service.rpc("get_system_admin_metrics", { actor_user_id: actor.user.id }),
    actor.service.rpc("get_system_admin_organization_details", { actor_user_id: actor.user.id }),
  ]);
  if (error || auditError || limitsError || metricsError || detailsError || !Array.isArray(data) || !Array.isArray(audit) || !Array.isArray(limits) || !Array.isArray(details)) {
    console.error("System admin overview failed", { code: error?.code || auditError?.code || limitsError?.code || metricsError?.code || detailsError?.code });
    return NextResponse.json({ error: "Nie udało się pobrać danych administracyjnych." }, { status: 503 });
  }
  const metadata = new Map(details.map((item: { organization_id: string; created_at: string; owner_email: string | null }) => [item.organization_id, item]));
  const organizations = data.map((item: Record<string, unknown>) => ({ ...item, ...(metadata.get(String(item.organization_id)) || {}) }));
  return NextResponse.json({ organizations, audit, limits, metrics });
}

const updateSchema = z.object({
  organizationId: z.string().uuid(),
  enabled: z.boolean(),
  validUntil: z.string().datetime({ offset: true }).nullable(),
  reason: z.string().trim().max(1000),
});

export async function PUT(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") return errorResponse(actor.status);
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Sprawdź status, datę wygaśnięcia i opis zmiany." }, { status: 400 });
  if (parsed.data.validUntil && Date.parse(parsed.data.validUntil) <= Date.now()) {
    return NextResponse.json({ error: "Data wygaśnięcia musi być w przyszłości." }, { status: 400 });
  }
  const { error } = await actor.service.rpc("set_organization_access", {
    actor_user_id: actor.user.id,
    target_organization_id: parsed.data.organizationId,
    new_enabled: parsed.data.enabled,
    new_valid_until: parsed.data.validUntil,
    new_reason: parsed.data.reason,
  });
  if (error) {
    console.error("System admin access update failed", { code: error.code });
    return NextResponse.json({ error: error.code === "42501" ? "Brak uprawnień administratora systemu." : "Nie udało się zapisać dostępu organizacji." }, { status: error.code === "42501" ? 403 : 409 });
  }
  return NextResponse.json({ updated: true });
}
