import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { hasSameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Emergency stop for every background automation of the active organization.
 * Authorization is enforced again inside the database function.
 */
export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const db = await createClient();
  if (!db) return NextResponse.json({ error: "Supabase nie jest skonfigurowany." }, { status: 503 });
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.json({ error: "Zaloguj się ponownie." }, { status: 401 });
  const membership = await getSingleOrganizationMembership(db, user.id);
  if (membership.kind !== "single") return NextResponse.json({ error: membership.kind === "ambiguous" ? "Wybierz aktywną firmę." : "Nie udało się ustalić organizacji." }, { status: membership.kind === "ambiguous" ? 409 : 403 });
  if (!["owner", "admin"].includes(membership.membership.role)) return NextResponse.json({ error: "Tylko właściciel lub administrator może zatrzymać automatyzacje." }, { status: 403 });

  const organizationId = membership.membership.organization_id;
  const { data, error } = await db.rpc("stop_all_automations", { target_organization_id: organizationId });
  if (error) {
    const status = error.code === "42501" ? 403 : error.code === "42883" ? 503 : 500;
    return NextResponse.json({ error: error.code === "42883" ? "Brakuje migracji 0058 w bazie danych." : "Nie udało się zatrzymać automatyzacji." }, { status });
  }

  return NextResponse.json({ result: data }, { headers: { "Cache-Control": "private, no-store" } });
}
