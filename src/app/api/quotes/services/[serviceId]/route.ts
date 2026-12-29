import { NextRequest, NextResponse } from "next/server";
import { getQuotesActor } from "@/lib/quotes/actor";
import { hasSameOrigin } from "@/lib/http";
import { serviceRowFromInput } from "@/lib/quotes/service-input";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ serviceId: string }> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function guard(request: NextRequest, params: Params["params"]) {
  if (!hasSameOrigin(request)) return { error: NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 }) };
  const actor = await getQuotesActor();
  if (!actor.ok) return { error: NextResponse.json({ error: actor.message }, { status: actor.status }) };
  const { serviceId } = await params;
  if (!UUID.test(serviceId)) return { error: NextResponse.json({ error: "Nie znaleziono usługi." }, { status: 404 }) };
  return { actor, serviceId };
}

export async function PUT(request: NextRequest, { params }: Params) {
  const ctx = await guard(request, params);
  if ("error" in ctx) return ctx.error;
  const input = serviceRowFromInput(await request.json().catch(() => null));
  if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });
  const { data, error } = await ctx.actor.supabase.from("quote_services").update({ ...input.row, updated_at: new Date().toISOString() })
    .eq("organization_id", ctx.actor.organizationId).eq("id", ctx.serviceId).select("*").maybeSingle();
  if (error) return NextResponse.json({ error: "Nie udało się zapisać usługi." }, { status: 503 });
  if (!data) return NextResponse.json({ error: "Nie znaleziono usługi." }, { status: 404 });
  return NextResponse.json({ service: data });
}

/** Removes a service from the price list. Existing offers keep their frozen copy of lines. */
export async function DELETE(request: NextRequest, { params }: Params) {
  const ctx = await guard(request, params);
  if ("error" in ctx) return ctx.error;
  const { error } = await ctx.actor.supabase.from("quote_services").delete().eq("organization_id", ctx.actor.organizationId).eq("id", ctx.serviceId);
  if (error) return NextResponse.json({ error: "Nie udało się usunąć usługi." }, { status: 503 });
  return NextResponse.json({ deleted: true });
}

/** Restores a just-deleted service (toast „Cofnij”) under the same id. */
export async function POST(request: NextRequest, { params }: Params) {
  const ctx = await guard(request, params);
  if ("error" in ctx) return ctx.error;
  const input = serviceRowFromInput(await request.json().catch(() => null));
  if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });
  const { data, error } = await ctx.actor.supabase.from("quote_services").insert({ ...input.row, id: ctx.serviceId, organization_id: ctx.actor.organizationId }).select("*").single();
  if (error) return NextResponse.json({ error: "Nie udało się przywrócić usługi." }, { status: 503 });
  return NextResponse.json({ service: data }, { status: 201 });
}
