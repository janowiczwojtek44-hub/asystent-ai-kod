import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getQuotesActor } from "@/lib/quotes/actor";
import { hasSameOrigin } from "@/lib/http";
import { loadPricing } from "@/lib/quotes/server";
import { firstIssue } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  minOrderGr: z.number().int().min(0).max(10_000_000_000),
  validityDays: z.number().int().min(1, "Ważność oferty: od 1 do 365 dni.").max(365, "Ważność oferty: od 1 do 365 dni."),
  approvalRequired: z.boolean(),
  followupDays: z.number().int().min(1).max(60).nullable(),
  paymentTerms: z.string().trim().max(600),
  offerNotes: z.string().trim().max(2000),
  taxId: z.string().trim().max(20).regex(/^[0-9 -]*$/, "NIP może zawierać tylko cyfry."),
  bankAccount: z.string().trim().max(40).regex(/^[0-9A-Z ]*$/, "Numer konta może zawierać cyfry i litery PL."),
});

export async function GET() {
  const actor = await getQuotesActor();
  if (!actor.ok) return NextResponse.json({ error: actor.message }, { status: actor.status });
  const { settings } = await loadPricing(actor.supabase, actor.organizationId, { activeOnly: false });
  return NextResponse.json({ settings }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PUT(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const actor = await getQuotesActor();
  if (!actor.ok) return NextResponse.json({ error: actor.message }, { status: actor.status });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error, "Sprawdź ustawienia.") }, { status: 400 });
  const value = parsed.data;
  const { error } = await actor.supabase.from("quote_settings").upsert({
    organization_id: actor.organizationId, min_order_gr: value.minOrderGr, validity_days: value.validityDays, approval_required: value.approvalRequired,
    followup_days: value.followupDays, payment_terms: value.paymentTerms, offer_notes: value.offerNotes, tax_id: value.taxId, bank_account: value.bankAccount,
    updated_at: new Date().toISOString(), updated_by: actor.user.id,
  }, { onConflict: "organization_id" });
  if (error) return NextResponse.json({ error: "Nie udało się zapisać ustawień wycen." }, { status: 503 });
  return NextResponse.json({ ok: true });
}
