import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getQuotesActor } from "@/lib/quotes/actor";
import { hasSameOrigin } from "@/lib/http";
import { createServiceClient } from "@/lib/supabase/service";
import { percentOf } from "@/lib/quotes/engine.mjs";
import { addQuoteEvent, QUOTE_COLUMNS, quoteLink, sendQuote, type QuoteRow } from "@/lib/quotes/server";
import { isOutage, SHORT_BREAK } from "@/lib/outage";
import { wordsFor } from "@/lib/trades/presets.mjs";
import { firstIssue } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ quoteId: string }> };

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("send") }),
  z.object({ action: z.literal("reject") }),
  z.object({ action: z.literal("restore") }),
  z.object({ action: z.literal("mark_accepted") }),
  z.object({ action: z.literal("set_price"), netGr: z.number().int().min(1, "Kwota musi być większa od zera.").max(10_000_000_000), vatBp: z.union([z.literal(0), z.literal(500), z.literal(800), z.literal(2300)]), serviceName: z.string().trim().min(1).max(120).optional() }),
  z.object({ action: z.literal("update"), customerName: z.string().trim().max(200), customerContact: z.string().trim().max(300), notes: z.string().trim().max(2000) }),
]);

export async function GET(_request: NextRequest, { params }: Params) {
  const actor = await getQuotesActor({ manage: false });
  if (!actor.ok) return NextResponse.json({ error: actor.message }, { status: actor.status });
  const { quoteId } = await params;
  const [{ data: quote }, { data: events }, { data: visits }, { data: booking }] = await Promise.all([
    actor.supabase.from("quotes").select(QUOTE_COLUMNS).eq("organization_id", actor.organizationId).eq("id", quoteId).maybeSingle(),
    actor.supabase.from("quote_events").select("event_type,details,created_at").eq("organization_id", actor.organizationId).eq("quote_id", quoteId).order("created_at", { ascending: false }).limit(40),
    actor.supabase.from("visits").select("id,starts_at").eq("organization_id", actor.organizationId).eq("quote_id", quoteId).neq("status", "cancelled").order("starts_at").limit(20),
    actor.supabase.from("booking_settings").select("trade").eq("organization_id", actor.organizationId).maybeSingle<{ trade: string }>(),
  ]);
  if (!quote) return NextResponse.json({ error: "Nie znaleziono oferty." }, { status: 404 });
  return NextResponse.json({ quote, events: events || [], visits: visits || [], bookLabel: booking ? `Umów ${wordsFor(booking.trade).acc}` : "" }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PATCH(request: NextRequest, { params }: Params) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const actor = await getQuotesActor();
  if (!actor.ok) return NextResponse.json({ error: actor.message }, { status: actor.status });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error, "Nieprawidłowa akcja.") }, { status: 400 });
  const service = createServiceClient();
  if (!service) return NextResponse.json({ error: "Usługa ofert jest niedostępna." }, { status: 503 });
  const { quoteId } = await params;
  const { data: quote, error: quoteError } = await service.from("quotes").select(QUOTE_COLUMNS).eq("organization_id", actor.organizationId).eq("id", quoteId).maybeSingle<QuoteRow>();
  if (isOutage(quoteError)) return NextResponse.json({ error: SHORT_BREAK }, { status: 503 });
  if (!quote) return NextResponse.json({ error: "Nie znaleziono oferty." }, { status: 404 });
  const now = new Date().toISOString();
  const body = parsed.data;
  const save = async (fields: Record<string, unknown>, event: string, details: Record<string, unknown> = {}) => {
    // Klient albo ktoś z firmy mógł przed chwilą zmienić stan oferty. Jego decyzji nie nadpisujemy tym, co było na ekranie wcześniej.
    const { data, error } = await service.from("quotes").update({ ...fields, updated_at: now }).eq("organization_id", actor.organizationId).eq("id", quote.id).eq("status", quote.status).select(QUOTE_COLUMNS).maybeSingle();
    if (!error && !data) return NextResponse.json({ error: "Oferta właśnie się zmieniła. Odśwież stronę i sprawdź jej stan." }, { status: 409 });
    if (error) return NextResponse.json({ error: "Nie udało się zapisać oferty." }, { status: 503 });
    await addQuoteEvent(service, actor.organizationId, quote.id, event, details, actor.user.id);
    return NextResponse.json({ quote: data });
  };
  switch (body.action) {
    case "send": {
      const result = await sendQuote(service, actor.organizationId, actor.user.id, quote.id);
      if (!result.ok) return NextResponse.json({ error: result.message }, { status: result.status });
      return NextResponse.json({ sent: true, link: result.link, via: result.sentVia });
    }
    case "reject":
      if (["zaakceptowana", "odrzucona"].includes(quote.status)) return NextResponse.json({ error: "Oferta jest już zamknięta." }, { status: 409 });
      return save({ status: "odrzucona", responded_at: now }, "rejected_by_owner", { previous: quote.status });
    case "restore": {
      const { data: events } = await service.from("quote_events").select("details").eq("quote_id", quote.id).eq("event_type", "rejected_by_owner").order("created_at", { ascending: false }).limit(1);
      const previous = String((events?.[0]?.details as { previous?: string } | undefined)?.previous || "do_zatwierdzenia");
      if (quote.status !== "odrzucona") return NextResponse.json({ error: "Oferta nie jest odrzucona." }, { status: 409 });
      return save({ status: previous, responded_at: null }, "restored");
    }
    case "mark_accepted":
      if (!["wyslana", "otwarta", "do_zatwierdzenia"].includes(quote.status)) return NextResponse.json({ error: "Tej oferty nie można oznaczyć jako zaakceptowanej." }, { status: 409 });
      return save({ status: "zaakceptowana", responded_at: now }, "accepted_by_owner");
    case "set_price": {
      if (["zaakceptowana", "odrzucona", "wygasla"].includes(quote.status)) return NextResponse.json({ error: "Oferta jest już zamknięta." }, { status: 409 });
      const vatGr = percentOf(body.netGr, body.vatBp);
      const name = body.serviceName || quote.service_name || "Usługa";
      return save({
        service_name: name, lines: [{ label: `${name} — cena indywidualna`, amountGr: body.netGr }], net_gr: body.netGr, vat_bp: body.vatBp, vat_gr: vatGr, gross_gr: body.netGr + vatGr,
        range_min_gross_gr: null, manual_price: true, missing_params: [], status: ["szkic", "wymaga_recznej_wyceny"].includes(quote.status) ? "do_zatwierdzenia" : quote.status,
      }, "manual_price", { net_gr: body.netGr, previous_gross_gr: quote.gross_gr });
    }
    case "update":
      return save({ customer_name: body.customerName, customer_contact: body.customerContact, notes: body.notes }, "edited");
  }
}

/** The public link of a sent offer (for copying when it was not sent through the inbox). */
export async function POST(request: NextRequest, { params }: Params) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const actor = await getQuotesActor();
  if (!actor.ok) return NextResponse.json({ error: actor.message }, { status: actor.status });
  const { quoteId } = await params;
  const { data: quote } = await actor.supabase.from("quotes").select("id,status").eq("organization_id", actor.organizationId).eq("id", quoteId).maybeSingle();
  if (!quote) return NextResponse.json({ error: "Nie znaleziono oferty." }, { status: 404 });
  if (["szkic", "do_zatwierdzenia", "wymaga_recznej_wyceny"].includes(quote.status)) return NextResponse.json({ error: "Link działa po wysłaniu oferty." }, { status: 409 });
  return NextResponse.json({ link: quoteLink(quote.id) });
}
