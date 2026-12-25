import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSystemAdminActor } from "@/lib/admin/system-admin";
import { hasSameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const schema = z.object({ userId: z.string().uuid(), note: z.string().max(5000) });

export async function PUT(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") { const status = actor.status === "unauthenticated" ? 401 : actor.status === "forbidden" ? 403 : 503; return NextResponse.json({ error: status === 401 ? "Zaloguj się." : status === 403 ? "Brak uprawnień administratora systemu." : "Panel administracyjny jest niedostępny." }, { status }); }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Nieprawidłowa notatka." }, { status: 400 });
  const { error } = await actor.service.rpc("set_system_admin_customer_note", { actor_user_id: actor.user.id, target_user_id: parsed.data.userId, new_note: parsed.data.note });
  if (error) { console.error("Customer note update failed", { code: error.code }); return NextResponse.json({ error: "Nie udało się zapisać notatki." }, { status: error.code === "42501" ? 403 : 409 }); }
  return NextResponse.json({ updated: true });
}
