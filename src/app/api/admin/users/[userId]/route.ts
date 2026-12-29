import { NextRequest, NextResponse } from "next/server";
import { appUrl } from "@/lib/app-url.mjs";
import { z } from "zod";
import { hasSameOrigin } from "@/lib/http";
import { getSystemAdminActor } from "@/lib/admin/system-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.enum(["ban", "unban", "reset-password"]) }),
  z.object({ action: z.literal("delete"), confirmation: z.string().email().max(254) }),
]);

export async function POST(request: NextRequest, { params }: { params: Promise<{ userId: string }> }) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") {
    const status = actor.status === "unauthenticated" ? 401 : actor.status === "forbidden" ? 403 : 503;
    return NextResponse.json({ error: status === 401 ? "Zaloguj się." : status === 403 ? "Brak uprawnień administratora systemu." : "Panel administracyjny jest niedostępny." }, { status });
  }
  const { userId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId) || userId === actor.user.id) {
    return NextResponse.json({ error: "Nieprawidłowy użytkownik." }, { status: 400 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Nieprawidłowa operacja." }, { status: 400 });
  const { data: targetResult, error: targetError } = await actor.service.auth.admin.getUserById(userId);
  const target = targetResult?.user;
  if (targetError || !target) return NextResponse.json({ error: "Nie znaleziono użytkownika." }, { status: 404 });
  const { data: targetIsAdmin, error: adminCheckError } = await actor.service.rpc("is_system_admin", { target_user_id: userId });
  if (adminCheckError) return NextResponse.json({ error: "Nie udało się zweryfikować konta." }, { status: 503 });
  if (targetIsAdmin === true) return NextResponse.json({ error: "Konta administratora systemu nie można zmienić z tego panelu." }, { status: 409 });

  const action = parsed.data.action;
  if (action === "ban" || action === "unban") {
    const { error } = await actor.service.auth.admin.updateUserById(userId, { ban_duration: action === "ban" ? "876000h" : "none" });
    if (error) return NextResponse.json({ error: "Nie udało się zmienić statusu konta w Supabase Auth." }, { status: 502 });
    const { error: auditError } = await actor.service.rpc("record_system_admin_user_action", {
      actor_user_id: actor.user.id, target_user_id: userId, action_name: action === "ban" ? "user_banned" : "user_unbanned",
      before_data: { banned: action === "unban" }, after_data: { banned: action === "ban" },
    });
    if (auditError) return NextResponse.json({ error: "Status konta zmieniono, ale zapis audytu nie powiódł się. Zgłoś to operatorowi." }, { status: 503 });
    return NextResponse.json({ updated: true });
  }
  if (action === "reset-password") {
    if (!target.email) return NextResponse.json({ error: "Użytkownik nie ma adresu email do odzyskania konta." }, { status: 409 });
    const base = appUrl();
    let redirectTo: URL;
    try { redirectTo = new URL("/auth/callback?type=recovery", base); }
    catch { return NextResponse.json({ error: "Nieprawidłowy adres aplikacji." }, { status: 503 }); }
    const isDevelopmentLoopback = process.env.NODE_ENV === "development"
      && redirectTo.protocol === "http:"
      && ["localhost", "127.0.0.1", "::1"].includes(redirectTo.hostname);
    if (redirectTo.protocol !== "https:" && !isDevelopmentLoopback) return NextResponse.json({ error: "Reset hasła wymaga produkcyjnego HTTPS." }, { status: 503 });
    const { error } = await actor.service.auth.resetPasswordForEmail(target.email, { redirectTo: redirectTo.toString() });
    if (error) return NextResponse.json({ error: "Supabase Auth nie przyjął żądania resetu hasła." }, { status: 502 });
    const { error: auditError } = await actor.service.rpc("record_system_admin_user_action", {
      actor_user_id: actor.user.id, target_user_id: userId, action_name: "password_reset_requested",
      before_data: {}, after_data: { emailSent: true },
    });
    if (auditError) return NextResponse.json({ error: "Link resetujący wysłano, ale zapis audytu nie powiódł się." }, { status: 503 });
    return NextResponse.json({ updated: true });
  }

  if (parsed.data.action !== "delete") return NextResponse.json({ error: "Nieobsługiwana operacja." }, { status: 400 });
  if (parsed.data.confirmation.toLowerCase() !== target.email?.toLowerCase()) return NextResponse.json({ error: "Potwierdzenie musi dokładnie odpowiadać adresowi email konta." }, { status: 400 });
  const { data: canDelete, error: checkError } = await actor.service.rpc("check_system_admin_user_deletion", { actor_user_id: actor.user.id, target_user_id: userId });
  if (checkError) return NextResponse.json({ error: "Nie udało się sprawdzić zależności konta." }, { status: 503 });
  if (canDelete !== true) return NextResponse.json({ error: "Konto ma członkostwa, historię lub zależne dane. Najpierw wykonaj zatwierdzony transfer i przegląd retencji; automatyczne usunięcie zostało zablokowane." }, { status: 409 });
  const { error: deleteError } = await actor.service.auth.admin.deleteUser(userId);
  if (deleteError) return NextResponse.json({ error: "Supabase Auth odmówił usunięcia konta; dane nie zostały usunięte przez aplikację." }, { status: 409 });
  const { error: auditError } = await actor.service.rpc("record_system_admin_user_action", {
    actor_user_id: actor.user.id, target_user_id: userId, action_name: "user_deleted",
    before_data: { email: target.email }, after_data: { deleted: true },
  });
  if (auditError) return NextResponse.json({ error: "Konto usunięto, ale zapis audytu nie powiódł się. Zgłoś to operatorowi." }, { status: 503 });
  return NextResponse.json({ deleted: true });
}
