import { NextRequest, NextResponse } from "next/server";
import { hasSameOrigin } from "@/lib/http";
import { createServiceClient } from "@/lib/supabase/service";
import { bookOnline, CLOSED, freeHours, NOT_OFFERED } from "@/lib/booking/book-online";
import { findPublicPage, networkHash } from "@/lib/booking/public";
import { bookingInput, slotsQuery } from "@/lib/booking/public-input";
import { answerStays } from "@/lib/booking/stays";
import { SHORT_BREAK } from "@/lib/outage";
import { firstIssue, issueField } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ slug: string }> };
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ error, ...extra }, { status });

/** Wolne terminy: godziny usługi, noce w kalendarzu przyjazdów albo pokoje na wybrany pobyt. */
export async function GET(request: NextRequest, { params }: Params) {
  const service = createServiceClient();
  if (!service) return fail(SHORT_BREAK, 503);
  const found = await findPublicPage(service, (await params).slug).catch(() => "down" as const);
  if (found === "down") return fail(SHORT_BREAK, 503);
  if (!found) return fail(CLOSED, 404);
  const query = Object.fromEntries(request.nextUrl.searchParams);
  try {
    if (found.config.settings!.mode === "stays") {
      const answer = await answerStays(service, found.organizationId, found.config, query);
      return answer.ok ? NextResponse.json(answer.body, { headers: { "Cache-Control": "no-store" } }) : fail(answer.error, 400);
    }
    const parsed = slotsQuery.safeParse(query);
    if (!parsed.success) return fail(firstIssue(parsed.error), 400);
    const days = await freeHours(service, found, { serviceId: parsed.data.service, personId: parsed.data.resource, people: parsed.data.people, from: parsed.data.from, days: parsed.data.days });
    return days ? NextResponse.json({ days }, { headers: { "Cache-Control": "no-store" } }) : fail(NOT_OFFERED, 404);
  } catch { return fail("Nie udało się pobrać wolnych terminów. Spróbuj ponownie za chwilę.", 503); }
}

/** Rezerwacja klienta. Bez konta i logowania, z limitami w bazie i polem-pułapką na automaty. */
export async function POST(request: NextRequest, { params }: Params) {
  if (!hasSameOrigin(request)) return fail("Nieprawidłowe źródło żądania.", 403);
  const parsed = bookingInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(firstIssue(parsed.error), 400, { field: issueField(parsed.error) });
  const input = parsed.data;
  if (input.website) return fail("Nie udało się zapisać rezerwacji. Zadzwoń do firmy.", 400);
  const service = createServiceClient();
  if (!service) return fail(SHORT_BREAK, 503);
  const found = await findPublicPage(service, (await params).slug).catch(() => "down" as const);
  if (found === "down") return fail(SHORT_BREAK, 503);
  if (!found) return fail(CLOSED, 404);
  const result = await bookOnline(service, found, input, { origin: input.origin, requestHash: networkHash(request, found.organizationId) });
  if (!result.ok) return fail(result.error, result.status, { ...(result.taken ? { taken: true } : {}), ...(result.unit ? { unit: true } : {}), ...(result.field ? { field: result.field } : {}) });
  return NextResponse.json({ path: `${result.path}?zapisano=${result.mail ? "mail" : "1"}`, status: result.status }, { status: 201 });
}
