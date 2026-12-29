import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSystemAdminActor } from "@/lib/admin/system-admin";
import { hasSameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function denied(status: string) {
  const code = status === "unauthenticated" ? 401 : status === "forbidden" ? 403 : 503;
  return NextResponse.json({ error: code === 401 ? "Zaloguj się." : code === 403 ? "Brak uprawnień administratora systemu." : "Panel administracyjny jest niedostępny." }, { status: code });
}

export async function GET() {
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") return denied(actor.status);
  const { data, error } = await actor.service.rpc("get_system_admin_control_data", { actor_user_id: actor.user.id });
  if (error || !data) return NextResponse.json({ error: "Nie udało się pobrać ustawień systemu." }, { status: 503 });
  return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
}

const schema = z.object({
  scope: z.enum(["system", "organization", "user"]),
  feature: z.string().regex(/^[a-z][a-z0-9_]{1,63}$/),
  enabled: z.boolean(),
  organizationId: z.string().uuid().optional(),
  userId: z.string().uuid().optional(),
  startsAt: z.string().datetime({ offset: true }).optional(),
  endsAt: z.string().datetime({ offset: true }).nullable().optional(),
  note: z.string().trim().max(1000).default(""),
});

export async function PUT(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") return denied(actor.status);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Sprawdź zakres, funkcję i daty dostępu." }, { status: 400 });
  const value = parsed.data;
  let result;
  if (value.scope === "system") {
    if (value.feature === "ai_generation") return NextResponse.json({ error: "Dostęp BYOK kontrolują uprawnienia organizacji i jej własna konfiguracja." }, { status: 410 });
    const { error } = await actor.service.rpc("set_system_feature_flag", { actor_user_id: actor.user.id, feature: value.feature, new_enabled: value.enabled });
    result = { error };
  } else {
    if (!value.organizationId || (value.scope === "user" && !value.userId) || (value.scope === "organization" && value.userId)) return NextResponse.json({ error: "Wybierz poprawną organizację i opcjonalnego użytkownika." }, { status: 400 });
    const startsAt = value.startsAt ? new Date(value.startsAt) : new Date();
    const endsAt = value.endsAt ? new Date(value.endsAt) : null;
    if (endsAt && endsAt <= startsAt) return NextResponse.json({ error: "Data końca musi być późniejsza od daty początku." }, { status: 400 });
    const { error } = await actor.service.rpc("set_system_admin_feature_entitlement", {
      actor_user_id: actor.user.id, target_organization_id: value.organizationId, target_user_id: value.userId || null,
      feature: value.feature, new_enabled: value.enabled, new_starts_at: startsAt.toISOString(), new_ends_at: endsAt?.toISOString() || null, new_note: value.note,
    });
    result = { error };
  }
  if (result.error) {
    console.error("System admin feature update failed", { code: result.error.code });
    return NextResponse.json({ error: result.error.code === "42501" ? "Brak uprawnień administratora systemu." : "Nie udało się zapisać dostępu do funkcji." }, { status: result.error.code === "42501" ? 403 : 409 });
  }
  return NextResponse.json({ updated: true });
}
