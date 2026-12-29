import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hasSameOrigin } from "@/lib/http";
import { CLIENT_COLUMNS, getVisitsActor, toVisit, VISIT_COLUMNS, type VisitRow } from "@/lib/booking/server";
import { clientRow } from "@/lib/booking/clients";
import { clientInput } from "@/lib/booking/input";
import { firstIssue } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ clientId: string }> };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const isId = (value: string) => z.string().uuid().safeParse(value).success;

export async function GET(_request: NextRequest, { params }: Params) {
  const actor = await getVisitsActor({ manage: false });
  if (!actor.ok) return fail(actor.message, actor.status);
  const { clientId } = await params;
  if (!isId(clientId)) return fail("Nie ma takiego klienta.", 404);
  const [{ data: client }, { data: visits }] = await Promise.all([
    actor.supabase.from("clients").select(CLIENT_COLUMNS).eq("organization_id", actor.organizationId).eq("id", clientId).maybeSingle(),
    actor.supabase.from("visits").select(VISIT_COLUMNS).eq("organization_id", actor.organizationId).eq("client_id", clientId).order("starts_at", { ascending: false }).limit(60),
  ]);
  if (!client) return fail("Tego klienta już nie ma.", 404);
  return NextResponse.json({ client, visits: ((visits || []) as unknown as VisitRow[]).map(toVisit) }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PATCH(request: NextRequest, { params }: Params) {
  if (!hasSameOrigin(request)) return fail("Nieprawidłowe źródło żądania.", 403);
  const actor = await getVisitsActor();
  if (!actor.ok) return fail(actor.message, actor.status);
  const { clientId } = await params, parsed = clientInput.safeParse(await request.json().catch(() => null));
  if (!isId(clientId)) return fail("Nie ma takiego klienta.", 404);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { marketing } = parsed.data, base = actor.supabase.from("clients");
  const { data: before } = await base.select("marketing_consent_at").eq("organization_id", actor.organizationId).eq("id", clientId).maybeSingle();
  if (!before) return fail("Tego klienta już nie ma.", 404);
  const { data, error } = await actor.supabase.from("clients").update({
    ...clientRow(parsed.data), ...(marketing === undefined ? {} : { marketing_consent_at: marketing ? before.marketing_consent_at || new Date().toISOString() : null }),
  }).eq("organization_id", actor.organizationId).eq("id", clientId).select(CLIENT_COLUMNS).maybeSingle();
  return error || !data ? fail("Nie udało się zapisać zmian. Spróbuj ponownie.", 503) : NextResponse.json({ client: data });
}

/** Usuwa klienta i jego dane z wizyt. Terminy i kwoty zostają w statystykach bez danych osobowych. */
export async function DELETE(request: NextRequest, { params }: Params) {
  if (!hasSameOrigin(request)) return fail("Nieprawidłowe źródło żądania.", 403);
  const actor = await getVisitsActor();
  if (!actor.ok) return fail(actor.message, actor.status);
  const { clientId } = await params;
  if (!isId(clientId)) return fail("Nie ma takiego klienta.", 404);
  const { data, error } = await actor.supabase.from("clients").delete().eq("organization_id", actor.organizationId).eq("id", clientId).select("id");
  if (error) return fail("Nie udało się usunąć klienta.", 503);
  return data?.length ? NextResponse.json({ deleted: true }) : fail("Tego klienta już nie ma.", 404);
}
