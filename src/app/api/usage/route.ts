import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";

export async function GET() {
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Supabase nie jest skonfigurowany." }, { status: 503 });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Zaloguj się." }, { status: 401 });
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind !== "single") {
    return NextResponse.json({ error: membership.kind === "ambiguous" ? "Wybierz aktywną firmę." : "Nie udało się ustalić firmy." }, { status: membership.kind === "ambiguous" ? 409 : 403 });
  }
  if (!(["owner", "admin"] as string[]).includes(membership.membership.role)) {
    return NextResponse.json({ error: "Podsumowanie zużycia jest dostępne dla właściciela i administratora firmy." }, { status: 403 });
  }

  const { data, error } = await supabase.rpc("get_ai_usage_summary", {
    target_organization_id: membership.membership.organization_id,
  });
  if (error || !Array.isArray(data) || data.length !== 1) {
    console.error("AI usage summary failed", { code: error?.code });
    return NextResponse.json({ error: "Nie udało się odczytać podsumowania AI. Sprawdź migrację 0012." }, { status: 503 });
  }
  const row = data[0] as Record<string, unknown>;
  return NextResponse.json({ summary: {
    event_count: Number(row.event_count),
    succeeded_count: Number(row.succeeded_count),
    failed_count: Number(row.failed_count),
    input_tokens: Number(row.input_tokens),
    output_tokens: Number(row.output_tokens),
    priced_event_count: Number(row.priced_event_count),
    estimated_cost_usd: row.estimated_cost_usd === null ? null : Number(row.estimated_cost_usd),
  } });
}
