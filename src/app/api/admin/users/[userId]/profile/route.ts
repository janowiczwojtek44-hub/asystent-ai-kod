import { NextResponse } from "next/server";
import { getSystemAdminActor } from "@/lib/admin/system-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ userId: string }> }) {
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") { const status = actor.status === "unauthenticated" ? 401 : actor.status === "forbidden" ? 403 : 503; return NextResponse.json({ error: status === 401 ? "Zaloguj się." : status === 403 ? "Brak uprawnień administratora systemu." : "Panel administracyjny jest niedostępny." }, { status }); }
  const { userId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) return NextResponse.json({ error: "Nieprawidłowy użytkownik." }, { status: 400 });
  const { data, error } = await actor.service.rpc("get_system_admin_customer", { actor_user_id: actor.user.id, target_user_id: userId });
  if (error || !data) return NextResponse.json({ error: error?.code === "P0002" ? "Nie znaleziono użytkownika." : "Nie udało się pobrać karty klienta." }, { status: error?.code === "P0002" ? 404 : 503 });
  return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
}
