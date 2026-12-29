import { NextRequest, NextResponse } from "next/server";
import { getQuotesActor } from "@/lib/quotes/actor";
import { createServiceClient } from "@/lib/supabase/service";
import { QUOTE_COLUMNS, type QuoteRow } from "@/lib/quotes/server";
import { pdfResponse, renderQuotePdf } from "@/lib/quotes/pdf-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ quoteId: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  const actor = await getQuotesActor({ manage: false });
  if (!actor.ok) return NextResponse.json({ error: actor.message }, { status: actor.status });
  const { quoteId } = await params;
  const { data: quote } = await actor.supabase.from("quotes").select(QUOTE_COLUMNS).eq("organization_id", actor.organizationId).eq("id", quoteId).maybeSingle<QuoteRow>();
  if (!quote) return NextResponse.json({ error: "Nie znaleziono oferty." }, { status: 404 });
  if (quote.gross_gr == null) return NextResponse.json({ error: "Oferta nie ma jeszcze kwoty." }, { status: 409 });
  const service = createServiceClient();
  if (!service) return NextResponse.json({ error: "Usługa PDF jest niedostępna." }, { status: 503 });
  try { return pdfResponse(await renderQuotePdf(service, quote, request.url), quote.number); }
  catch { return NextResponse.json({ error: "Nie udało się wygenerować PDF." }, { status: 503 }); }
}
