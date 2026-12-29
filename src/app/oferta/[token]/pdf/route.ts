import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { findPublicQuote } from "@/lib/quotes/public";
import { pdfResponse, renderQuotePdf } from "@/lib/quotes/pdf-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ token: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  const { token } = await params, service = createServiceClient(), found = service ? await findPublicQuote(service, token).catch(() => null) : null;
  // Strona oferty sama wyjaśni, czy link jest zły, czy to chwilowa przerwa.
  if (!service || !found) return new NextResponse(null, { status: 303, headers: { Location: `/oferta/${token}` } });
  try { return pdfResponse(await renderQuotePdf(service, found.quote, request.url), found.quote.number); }
  catch { return new NextResponse("Nie udało się przygotować PDF. Wróć do oferty i spróbuj ponownie za chwilę.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } }); }
}
