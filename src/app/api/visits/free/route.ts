import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getVisitsActor, loadBookingConfig } from "@/lib/booking/server";
import { findFreeDays } from "@/lib/booking/availability";
import { answerStays } from "@/lib/booking/stays";
import { isDay } from "@/lib/booking/time.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const optionalId = z.string().uuid().nullish().catch(null);
const query = z.object({ from: z.string().refine(isDay), days: z.coerce.number().int().min(1).max(31).default(7), service: optionalId, resource: optionalId, ignore: optionalId, duration: z.coerce.number().int().min(5).max(1440).optional(), people: z.coerce.number().int().min(1).max(200).default(1), online: z.enum(["1"]).optional() });

/** Wolne godziny dla właściciela: przy zapisie wizyty i do udostępnienia klientom. */
export async function GET(request: NextRequest) {
  const actor = await getVisitsActor({ manage: false });
  if (!actor.ok) return NextResponse.json({ error: actor.message }, { status: actor.status });
  const values = Object.fromEntries(request.nextUrl.searchParams);
  if (values.stays === "1") {
    try {
      const answer = await answerStays(actor.supabase, actor.organizationId, await loadBookingConfig(actor.supabase, actor.organizationId), values, { names: true });
      return answer.ok ? NextResponse.json(answer.body, { headers: { "Cache-Control": "private, no-store" } }) : NextResponse.json({ error: answer.error }, { status: 400 });
    } catch { return NextResponse.json({ error: "Nie udało się sprawdzić wolnych terminów." }, { status: 503 }); }
  }
  const parsed = query.safeParse(values);
  if (!parsed.success) return NextResponse.json({ error: "Wybierz dzień i usługę." }, { status: 400 });
  const input = parsed.data, config = await loadBookingConfig(actor.supabase, actor.organizationId), known = config.services.find(item => item.id === input.service);
  const service = known ? { ...known, ...(input.duration ? { duration_min: input.duration } : {}) } : { id: "", duration_min: input.duration || 60, capacity: 1, resource_ids: [] };
  try {
    const { days } = await findFreeDays(actor.supabase, actor.organizationId, { config, service, from: input.from, days: input.days, people: input.people, resourceId: input.resource, ignoreVisitId: input.ignore, forClient: input.online === "1", operatorId: actor.userId });
    return NextResponse.json({ days }, { headers: { "Cache-Control": "private, no-store" } });
  } catch { return NextResponse.json({ error: "Nie udało się sprawdzić wolnych terminów." }, { status: 503 }); }
}
