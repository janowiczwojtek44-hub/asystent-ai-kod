import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSystemAdminActor } from "@/lib/admin/system-admin";
import { hasSameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function denied(status: string) {
  if (status === "unauthenticated") return NextResponse.json({ error: "Zaloguj się." }, { status: 401 });
  if (status === "forbidden") return NextResponse.json({ error: "Brak uprawnień administratora systemu." }, { status: 403 });
  return NextResponse.json({ error: "Panel administracyjny nie jest skonfigurowany." }, { status: 503 });
}

type Row = { organization_id: string; gmail_address: string; status: string; requested_at: string; approved_at: string | null };

/** Zgłoszenia Gmaila: oczekujące oraz zatwierdzone w ostatnich 30 dniach. */
export async function GET() {
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") return denied(actor.status);
  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  const { data, error } = await actor.service.from("gmail_access_requests")
    .select("organization_id,gmail_address,status,requested_at,approved_at")
    .or(`status.eq.pending,approved_at.gte.${since}`).order("requested_at", { ascending: true }).limit(200);
  if (error) return NextResponse.json({ error: "Nie udało się pobrać zgłoszeń." }, { status: 503 });
  const rows = (data || []) as Row[];
  const ids = [...new Set(rows.map(row => row.organization_id))];
  const { data: orgs } = ids.length ? await actor.service.from("organizations").select("id,name").in("id", ids) : { data: [] };
  const names = new Map((orgs || []).map((org: { id: string; name: string }) => [org.id, org.name]));
  return NextResponse.json({ requests: rows.map(row => ({ ...row, organization_name: names.get(row.organization_id) || "Firma" })) });
}

const patchSchema = z.object({ organizationId: z.string().uuid(), action: z.enum(["approve", "reopen"]) });

/** Administrator dodał adres w Google Cloud i zatwierdza zgłoszenie (albo cofa zatwierdzenie). */
export async function PATCH(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") return denied(actor.status);
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Nieprawidłowe zgłoszenie." }, { status: 400 });
  const approve = parsed.data.action === "approve";
  const { data, error } = await actor.service.from("gmail_access_requests")
    .update(approve
      ? { status: "approved", approved_at: new Date().toISOString(), approved_by: actor.user.id }
      : { status: "pending", approved_at: null, approved_by: null })
    .eq("organization_id", parsed.data.organizationId).select("organization_id").maybeSingle();
  if (error || !data) return NextResponse.json({ error: "Nie udało się zapisać zmiany." }, { status: error ? 503 : 404 });
  console.info("Gmail access request updated", { organization: parsed.data.organizationId, action: parsed.data.action, admin: actor.user.id });
  return NextResponse.json({ ok: true });
}
