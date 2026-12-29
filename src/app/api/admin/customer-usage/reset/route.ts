import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSystemAdminActor } from "@/lib/admin/system-admin";
import { hasSameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const schema = z.object({ organizationId: z.string().uuid(), userId: z.string().uuid().nullable() });

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") { const status = actor.status === "unauthenticated" ? 401 : actor.status === "forbidden" ? 403 : 503; return NextResponse.json({ error: status === 401 ? "Zaloguj się." : status === 403 ? "Brak uprawnień administratora systemu." : "Panel administracyjny jest niedostępny." }, { status }); }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Nieprawidłowa organizacja lub użytkownik." }, { status: 400 });
  const { error } = await actor.service.rpc("reset_system_admin_ai_usage", { actor_user_id: actor.user.id, target_organization_id: parsed.data.organizationId, target_user_id: parsed.data.userId });
  if (error) { console.error("Admin AI usage reset failed", { code: error.code }); return NextResponse.json({ error: "Nie udało się zresetować liczników." }, { status: error.code === "42501" ? 403 : 409 }); }
  return NextResponse.json({ reset: true });
}
