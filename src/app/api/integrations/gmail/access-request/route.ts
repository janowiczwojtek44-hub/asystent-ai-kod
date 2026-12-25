import { NextRequest, NextResponse } from "next/server";
import { getInboxActor } from "@/lib/inbox/actor";
import { hasSameOrigin } from "@/lib/http";
import { createServiceClient } from "@/lib/supabase/service";
import { normalizeGoogleAddress } from "@/lib/integrations/gmail-access.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Krok 1 Gmaila: firma zgłasza adres, który mamy dodać do listy kont Google.
 * Zapis robi serwer po sprawdzeniu, że to właściciel lub administrator firmy.
 */
export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Odśwież stronę i spróbuj ponownie." }, { status: 403 });
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.status === 403 ? "Konto Gmail może zgłosić tylko właściciel lub administrator firmy." : context.message }, { status: context.status });
  const body = await request.json().catch(() => null) as { email?: unknown } | null;
  const address = normalizeGoogleAddress(body?.email);
  if (!address) return NextResponse.json({ error: "Wpisz cały adres Gmail, np. jan.kowalski@gmail.com." }, { status: 400 });
  const service = createServiceClient();
  if (!service) return NextResponse.json({ error: "Nie udało się zapisać. Spróbuj za chwilę." }, { status: 503 });
  const { data: existing } = await service.from("gmail_access_requests").select("gmail_address,status")
    .eq("organization_id", context.actor.organizationId).maybeSingle();
  // Ten sam, już zatwierdzony adres zostaje zatwierdzony — nie cofamy weryfikacji.
  if (existing?.status === "approved" && existing.gmail_address === address) return NextResponse.json({ status: "approved", email: address });
  const { error } = await service.from("gmail_access_requests").upsert({
    organization_id: context.actor.organizationId, gmail_address: address, status: "pending",
    requested_by: context.actor.userId, requested_at: new Date().toISOString(), approved_at: null, approved_by: null,
  }, { onConflict: "organization_id" });
  if (error) {
    console.error("Gmail access request failed", { code: error.code });
    return NextResponse.json({ error: "Nie udało się zapisać zgłoszenia. Spróbuj za chwilę." }, { status: 503 });
  }
  return NextResponse.json({ status: "pending", email: address });
}
