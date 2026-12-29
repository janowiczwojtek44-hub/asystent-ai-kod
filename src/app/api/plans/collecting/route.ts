import { NextResponse, type NextRequest } from "next/server";
import { hasSameOrigin } from "@/lib/http";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Po końcu próby albo planu właściciel może od razu przestać odbierać wiadomości, zamiast czekać 30 dni. */
export async function DELETE(request: NextRequest) {
  if (!hasSameOrigin(request)) return fail("Nieprawidłowe źródło żądania.", 403);
  const supabase = await createClient();
  if (!supabase) return fail("Usługa jest chwilowo niedostępna.", 503);
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return fail("Zaloguj się ponownie.", 401);
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind !== "single") return fail("Wybierz aktywną firmę.", 409);
  const { error } = await supabase.rpc("stop_inbox_collecting", { target_organization_id: membership.membership.organization_id });
  if (error?.code === "42501") return fail("Może to zrobić właściciel lub administrator firmy.", 403);
  if (error) { console.error("Inbox collecting stop failed", { code: error.code }); return fail("Nie udało się tego zapisać. Spróbuj ponownie za chwilę.", 503); }
  return NextResponse.json({ stopped: true });
}
