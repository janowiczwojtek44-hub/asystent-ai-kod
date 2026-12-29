import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { hasSameOrigin } from "@/lib/http";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
const schema = z.object({ enabled: z.boolean() }).strict();

/** Włącza lub wyłącza raport, który przychodzi w poniedziałek rano. */
export async function PATCH(request: NextRequest) {
  if (!hasSameOrigin(request)) return fail("Nieprawidłowe źródło żądania.", 403);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Nie rozumiemy tej zmiany. Odśwież stronę i spróbuj ponownie.", 400);
  const supabase = await createClient();
  if (!supabase) return fail("Usługa jest chwilowo niedostępna.", 503);
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return fail("Zaloguj się ponownie.", 401);
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind !== "single") return fail("Wybierz aktywną firmę.", 409);
  if (!["owner", "admin"].includes(membership.membership.role)) return fail("Raport może włączyć właściciel lub administrator firmy.", 403);
  const { data, error } = await supabase.from("business_profiles").update({ weekly_report: parsed.data.enabled }).eq("organization_id", membership.membership.organization_id).select("weekly_report").maybeSingle();
  if (error || !data) return fail("Nie udało się zapisać. Spróbuj ponownie za chwilę.", 503);
  return NextResponse.json({ enabled: data.weekly_report });
}
