import { NextRequest, NextResponse } from "next/server";
import { getSystemAdminActor } from "@/lib/admin/system-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") {
    const status = actor.status === "unauthenticated" ? 401 : actor.status === "forbidden" ? 403 : 503;
    return NextResponse.json({ error: status === 401 ? "Zaloguj się." : status === 403 ? "Brak uprawnień administratora systemu." : "Panel administracyjny jest niedostępny." }, { status });
  }
  const search = request.nextUrl.searchParams.get("search")?.trim().slice(0, 200) || "";
  const page = Math.max(0, Math.min(10000, Number(request.nextUrl.searchParams.get("page") || 0) || 0));
  const { data, error } = await actor.service.rpc("get_system_admin_users", {
    actor_user_id: actor.user.id, search_term: search, row_limit: 100, row_offset: page * 100,
  });
  if (error || !Array.isArray(data)) {
    console.error("System admin user list failed", { code: error?.code });
    return NextResponse.json({ error: "Nie udało się pobrać listy użytkowników." }, { status: 503 });
  }
  const userIds = data.map((item: { user_id: string }) => item.user_id);
  const { data: packageOverview, error: assignmentError } = await actor.service.rpc("get_system_admin_user_package_overview", { actor_user_id: actor.user.id, target_user_ids: userIds });
  if (assignmentError) return NextResponse.json({ error: "Nie udało się pobrać przypisanych pakietów." }, { status: 503 });
  const users = data.map((item: { user_id: string }) => {
    const active = (packageOverview || {})[item.user_id] as { name?: string; endsAt?: string | null } | undefined;
    return { ...item, current_package: active?.name || null, package_ends_at: active?.endsAt || null };
  });
  return NextResponse.json({ users, page, hasMore: data.length === 100 }, { headers: { "Cache-Control": "private, no-store" } });
}
