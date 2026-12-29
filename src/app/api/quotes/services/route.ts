import { NextRequest, NextResponse } from "next/server";
import { getQuotesActor } from "@/lib/quotes/actor";
import { hasSameOrigin } from "@/lib/http";
import { serviceRowFromInput } from "@/lib/quotes/service-input";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const actor = await getQuotesActor();
  if (!actor.ok) return NextResponse.json({ error: actor.message }, { status: actor.status });
  const { data, error } = await actor.supabase.from("quote_services").select("*").eq("organization_id", actor.organizationId).order("sort_order").order("created_at");
  if (error) return NextResponse.json({ error: "Nie udało się wczytać cennika." }, { status: 503 });
  return NextResponse.json({ services: data }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const actor = await getQuotesActor();
  if (!actor.ok) return NextResponse.json({ error: actor.message }, { status: actor.status });
  const input = serviceRowFromInput(await request.json().catch(() => null));
  if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });
  const { count } = await actor.supabase.from("quote_services").select("id", { count: "exact", head: true }).eq("organization_id", actor.organizationId);
  if ((count ?? 0) >= 100) return NextResponse.json({ error: "Cennik może mieć najwyżej 100 usług." }, { status: 409 });
  const { data, error } = await actor.supabase.from("quote_services").insert({ ...input.row, organization_id: actor.organizationId }).select("*").single();
  if (error) return NextResponse.json({ error: "Nie udało się zapisać usługi." }, { status: 503 });
  return NextResponse.json({ service: data }, { status: 201 });
}
