import { NextRequest, NextResponse } from "next/server";
import { getSystemAdminActor } from "@/lib/admin/system-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const categories = new Set(["application", "auth", "database", "ai", "integration", "storage"]);

export async function GET(request: NextRequest) {
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") { const status = actor.status === "unauthenticated" ? 401 : actor.status === "forbidden" ? 403 : 503; return NextResponse.json({ error: status === 401 ? "Zaloguj się." : status === 403 ? "Brak uprawnień administratora systemu." : "Panel administracyjny jest niedostępny." }, { status }); }
  const params = request.nextUrl.searchParams;
  const from = params.get("from"); const to = params.get("to"); const category = params.get("category");
  const date = (value: string | null) => value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
  if ((from && !date(from)) || (to && !date(to)) || (from && to && Date.parse(to) <= Date.parse(from)) || (category && !categories.has(category))) return NextResponse.json({ error: "Nieprawidłowy filtr logów." }, { status: 400 });
  const { data, error } = await actor.service.rpc("get_system_admin_error_logs", {
    actor_user_id: actor.user.id, from_time: from ? date(from) : null, to_time: to ? date(to) : null,
    category_filter: category || null, row_limit: 200,
  });
  if (error || !Array.isArray(data)) { console.error("System error log retrieval failed", { code: error?.code }); return NextResponse.json({ error: "Nie udało się pobrać logów błędów." }, { status: 503 }); }
  return NextResponse.json({ logs: data }, { headers: { "Cache-Control": "private, no-store" } });
}
