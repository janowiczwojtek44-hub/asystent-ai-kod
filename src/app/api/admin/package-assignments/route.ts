import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSystemAdminActor } from "@/lib/admin/system-admin";
import { hasSameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") return NextResponse.json({ error: actor.status === "unauthenticated" ? "Zaloguj się." : actor.status === "forbidden" ? "Brak uprawnień administratora systemu." : "Panel administracyjny jest niedostępny." }, { status: actor.status === "unauthenticated" ? 401 : actor.status === "forbidden" ? 403 : 503 });
  const parsed = z.object({ userId: z.string().uuid(), packageId: z.string().uuid(), startsAt: z.string().datetime({ offset: true }), endsAt: z.string().datetime({ offset: true }).nullable() }).safeParse(await request.json().catch(() => null));
  if (!parsed.success || parsed.data.endsAt && new Date(parsed.data.endsAt) <= new Date(parsed.data.startsAt)) return NextResponse.json({ error: "Wybierz pakiet i poprawny okres dostępu." }, { status: 400 });
  const { data, error } = await actor.service.rpc("assign_system_admin_package", { actor_user_id: actor.user.id, target_user_id: parsed.data.userId, target_package_id: parsed.data.packageId, new_starts_at: parsed.data.startsAt, new_ends_at: parsed.data.endsAt });
  if (error) { console.error("System admin package assignment failed", { code: error.code }); return NextResponse.json({ error: error.code === "22023" ? "Nie można przypisać pakietu: konto nie ma poprawnego członkostwa albo okres jest nieprawidłowy." : "Nie udało się przypisać pakietu." }, { status: error.code === "42501" ? 403 : 409 }); }
  return NextResponse.json({ assignmentId: data }, { status: 201 });
}

export async function DELETE(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") return NextResponse.json({ error: actor.status === "unauthenticated" ? "Zaloguj się." : actor.status === "forbidden" ? "Brak uprawnień administratora systemu." : "Panel administracyjny jest niedostępny." }, { status: actor.status === "unauthenticated" ? 401 : actor.status === "forbidden" ? 403 : 503 });
  const userId = z.string().uuid().safeParse(request.nextUrl.searchParams.get("userId"));
  if (!userId.success) return NextResponse.json({ error: "Wybierz poprawne konto użytkownika." }, { status: 400 });
  const { error } = await actor.service.rpc("remove_system_admin_user_package", { actor_user_id: actor.user.id, target_user_id: userId.data });
  if (error) { console.error("System admin package removal failed", { code: error.code }); return NextResponse.json({ error: error.code === "P0002" ? "Użytkownik nie należy do żadnej firmy." : "Nie udało się odebrać pakietu. Sprawdź, czy migracja 0062 jest zastosowana." }, { status: error.code === "42501" ? 403 : error.code === "P0002" ? 404 : 409 }); }
  return NextResponse.json({ removed: true });
}
