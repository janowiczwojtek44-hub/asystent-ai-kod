import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hasSameOrigin } from "@/lib/http";
import { createServiceClient } from "@/lib/supabase/service";
import { findPublicQuote } from "@/lib/quotes/public";
import { addQuoteEvent, offerTotal } from "@/lib/quotes/server";
import { SHORT_BREAK } from "@/lib/outage";
import { firstIssue } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ token: string }> };
const schema = z.discriminatedUnion("action", [
  /** `total`: kwota, którą klient widział na stronie (suma oferty z groszami i dolną granicą widełek). Starsze otwarte karty jej nie wysyłają. */
  z.object({ action: z.literal("accept"), total: z.string().max(60).optional() }),
  z.object({ action: z.literal("question"), message: z.string().trim().min(3, "Napisz pytanie (min. 3 znaki).").max(2000) }),
]);

/** Customer response from the public offer page: accept, or ask a question (goes to the owner's inbox). */
export async function POST(request: NextRequest, { params }: Params) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error, "Nieprawidłowe żądanie.") }, { status: 400 });
  const service = createServiceClient();
  if (!service) return NextResponse.json({ error: SHORT_BREAK }, { status: 503 });
  const { token } = await params;
  const found = await findPublicQuote(service, token).catch(() => "down" as const);
  if (found === "down") return NextResponse.json({ error: SHORT_BREAK }, { status: 503 });
  if (!found) return NextResponse.json({ error: "Oferta nie istnieje lub link jest nieaktualny." }, { status: 404 });
  const { quote } = found;
  const now = new Date().toISOString();
  if (parsed.data.action === "accept") {
    if (quote.status === "zaakceptowana") return NextResponse.json({ status: quote.status });
    if (!["wyslana", "otwarta"].includes(quote.status)) return NextResponse.json({ error: quote.status === "wygasla" ? "Oferta wygasła. Napisz do nas, przygotujemy nową." : "Tej oferty nie można już zaakceptować." }, { status: 409 });
    // Firma mogła zmienić cenę po otwarciu strony. Zgoda dotyczy tylko kwoty, którą klient widział.
    if (parsed.data.total !== undefined && parsed.data.total !== offerTotal(quote)) return NextResponse.json({ error: "Firma zmieniła cenę tej oferty. Odśwież stronę i sprawdź nową kwotę." }, { status: 409 });
    const accepting = service.from("quotes").update({ status: "zaakceptowana", responded_at: now, updated_at: now }).eq("id", quote.id).in("status", ["wyslana", "otwarta"]);
    const { data: updated, error } = await (quote.gross_gr == null ? accepting.is("gross_gr", null) : accepting.eq("gross_gr", quote.gross_gr)).select("id");
    if (error) return NextResponse.json({ error: SHORT_BREAK }, { status: 503 });
    if (!updated?.length) return NextResponse.json({ error: "Tej oferty nie można już zaakceptować." }, { status: 409 });
    await addQuoteEvent(service, quote.organization_id, quote.id, "accepted_by_customer");
    if (quote.inbox_case_id) await service.from("inbox_cases").update({ status: "owner_decision", priority: 95, important_reason: `Klient zaakceptował ofertę ${quote.number}. Umów termin realizacji.`.slice(0, 800), updated_at: now }).eq("id", quote.inbox_case_id).eq("organization_id", quote.organization_id);
    return NextResponse.json({ status: "zaakceptowana" });
  }
  const { count } = await service.from("quote_events").select("id", { count: "exact", head: true }).eq("quote_id", quote.id).eq("event_type", "customer_question").gte("created_at", new Date(Date.now() - 10 * 60_000).toISOString());
  if ((count ?? 0) >= 3) return NextResponse.json({ error: "Wysłano już kilka pytań. Odpowiemy najszybciej, jak to możliwe." }, { status: 429 });
  await service.from("quotes").update({ customer_message: parsed.data.message, updated_at: now }).eq("id", quote.id);
  await addQuoteEvent(service, quote.organization_id, quote.id, "customer_question", { message: parsed.data.message });
  if (quote.inbox_case_id) {
    await service.from("inbox_cases").update({ status: "owner_decision", priority: 90, reply_status: "none", reply_draft: null, ai_draft: null, important_reason: `Pytanie do oferty ${quote.number}: ${parsed.data.message}`.slice(0, 800), updated_at: now })
      .eq("id", quote.inbox_case_id).eq("organization_id", quote.organization_id);
  }
  return NextResponse.json({ status: quote.status, question: true });
}
