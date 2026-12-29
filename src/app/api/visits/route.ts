import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hasSameOrigin } from "@/lib/http";
import { createServiceClient } from "@/lib/supabase/service";
import { getVisitsActor, loadBookingConfig, loadEarlyQueue, loadVisitInbox, loadVisits, toVisit, VISIT_COLUMNS, type VisitRow } from "@/lib/booking/server";
import { loadBusyVisits } from "@/lib/booking/availability";
import { placeVisit } from "@/lib/booking/conflicts";
import { resolveClient } from "@/lib/booking/clients";
import { askedDeposit, canTakeDeposits, NO_ACCOUNT } from "@/lib/booking/deposit-steps.mjs";
import { visitInput, visitTimes } from "@/lib/booking/input";
import { queueClientEmail, type NotifyResult } from "@/lib/booking/notify";
import { loadGoogleBusy } from "@/lib/integrations/google-calendar-server";
import { chosenItem, NO_GUEST, stayPrice } from "@/lib/booking/rooms.mjs";
import { addDays, dayRange, daysBetween, formatDay, isDay } from "@/lib/booking/time.mjs";
import { holidayName } from "@/lib/booking/holidays.mjs";
import { acceptQuoteForVisit } from "@/lib/quotes/server";
import { firstIssue } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const fail = (error: string, status = 400, extra: Record<string, unknown> = {}) => NextResponse.json({ error, ...extra }, { status });

export async function GET(request: NextRequest) {
  const actor = await getVisitsActor({ manage: false });
  if (!actor.ok) return fail(actor.message, actor.status);
  const from = request.nextUrl.searchParams.get("from") || "", days = Math.min(62, Math.max(1, Number(request.nextUrl.searchParams.get("days")) || 7));
  if (!isDay(from)) return fail("Wybierz dzień.");
  const range = dayRange(from, days);
  try {
    const [visits, inbox, busy, queue] = await Promise.all([loadVisits(actor.supabase, actor.organizationId, { from: range.start, to: range.end }), loadVisitInbox(actor.supabase, actor.organizationId), loadGoogleBusy(actor.organizationId, actor.userId, range), loadEarlyQueue(actor.supabase, actor.organizationId)]);
    return NextResponse.json({ visits, inbox, busy, queue }, { headers: { "Cache-Control": "private, no-store" } });
  } catch { return fail("Nie udało się wczytać wizyt. Odśwież stronę.", 503); }
}

const createSchema = visitInput.extend({
  notify: z.boolean().default(false),
  /** Powtarzanie: co ile dni i ile razy łącznie. */
  repeat: z.object({ every: z.union([z.literal(7), z.literal(14), z.literal(21), z.literal(28)]), count: z.number().int().min(2).max(52) }).nullish(),
  onConflict: z.enum(["ask", "force", "skip"]).default("ask"),
  /** Zaliczka przy rezerwacji z telefonu: termin jest zajęty, ale czeka na wpłatę. */
  depositGr: z.number().int().min(100, "Wpisz kwotę wpłaty, co najmniej 1 zł.").max(100_000_000).nullish(),
});

/** Nowa wizyta, pobyt albo wolne — także powtarzane. Kolizję zgłaszamy; właściciel decyduje, czy zapisać. */
export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return fail("Nieprawidłowe źródło żądania.", 403);
  const actor = await getVisitsActor();
  if (!actor.ok) return fail(actor.message, actor.status);
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const input = parsed.data, { supabase, organizationId, userId } = actor, now = new Date();
  const config = await loadBookingConfig(supabase, organizationId);
  if (!config.settings) return fail("Najpierw ustaw kalendarz.", 409);
  const first = visitTimes(input, config.settings);
  if ("error" in first) return fail(first.error);
  if (input.serviceId && !config.services.some(item => item.id === input.serviceId)) return fail("Tej usługi już nie ma. Odśwież stronę.", 409);
  if (input.resourceId && input.resourceId !== "auto" && !chosenItem(config.resources, input.resourceId)) return fail("Tej osoby lub miejsca już nie ma. Odśwież stronę.", 409);
  if (input.kind === "stay" && !input.clientId && !input.newClient) return fail(NO_GUEST);
  if (input.depositGr) {
    if (input.kind === "block" || input.repeat || first.from <= now) return fail("O wpłatę można poprosić przy jednym, przyszłym terminie.");
    if (!canTakeDeposits(config.settings)) return fail(NO_ACCOUNT, 409);
  }

  const starts = Array.from({ length: input.repeat?.count || 1 }, (_, index) => addDays(input.day, index * (input.repeat?.every || 0)));
  const nights = input.endDay ? daysBetween(input.day, input.endDay) : 0;
  let busy;
  // Przy pobycie patrzymy szerzej, żeby z takich samych pokoi wybrać ten, który zostawi najmniej pustych nocy.
  const spare = input.kind === "stay" ? 14 : 0;
  try { busy = await loadBusyVisits(supabase, organizationId, addDays(input.day, -spare), daysBetween(input.day, starts[starts.length - 1]) + Math.max(1, nights) + 1 + 2 * spare); }
  catch { return fail("Nie udało się sprawdzić terminów. Spróbuj ponownie.", 503); }
  const planned = starts.map(day => {
    const times = visitTimes({ ...input, day, endDay: input.endDay ? addDays(day, nights) : null }, config.settings!) as { from: Date; to: Date };
    const place = placeVisit({ config, visits: busy, kind: input.kind, serviceId: input.serviceId || null, resourceId: input.resourceId || null, ...times, people: input.people || 1 });
    const holiday = input.repeat && config.settings!.closed_on_holidays ? holidayName(day) : "";
    return { day, ...times, resourceId: place.resourceId, holiday: Boolean(holiday), conflict: place.conflict || (holiday ? `Święto: ${holiday}.` : null) };
  });
  const clashes = planned.filter(item => item.conflict);
  if (clashes.length && input.onConflict === "ask") return fail(input.repeat ? `Nie wszystkie terminy są wolne: ${clashes.slice(0, 4).map(item => `${formatDay(item.day, "short")}${item.holiday ? " (święto)" : ""}`).join(", ")}${clashes.length > 4 ? ` i jeszcze ${clashes.length - 4}` : ""}` : clashes[0].conflict!, 409, { conflict: true, clashes: clashes.length, total: planned.length });
  const chosen = input.onConflict === "skip" ? planned.filter(item => !item.conflict) : planned;
  if (!chosen.length) return fail("Wszystkie te terminy są zajęte.", 409);

  const service = config.services.find(item => item.id === input.serviceId), room = config.resources.find(item => item.id === chosen[0].resourceId);
  // Cena z cennika pokoju, który dostał gość, także gdy właściciel wybrał „pierwszy wolny”.
  const priceGr = input.kind === "block" ? null : input.priceGr ?? (input.kind === "stay" ? stayPrice(room, daysBetween(input.day, input.endDay || addDays(input.day, 1))) : null);
  if (input.depositGr && priceGr && input.depositGr > priceGr) return fail("Zaliczka jest większa niż cena.");

  let clientId = input.clientId || null, contactName: string | null = null, knownName: string | null = null;
  if (input.kind !== "block" && !clientId && input.newClient) {
    const resolved = await resolveClient(supabase, organizationId, userId, input.newClient, input.caseId ? "inbox" : "manual");
    if (!resolved) return fail("Nie udało się zapisać klienta. Spróbuj ponownie.", 503);
    clientId = resolved.id; contactName = resolved.contactName; knownName = resolved.contactName ? resolved.known?.name || null : null;
  }
  const seriesId = chosen.length > 1 ? randomUUID() : null;
  const { data, error } = await supabase.from("visits").insert(chosen.map(item => ({
    organization_id: organizationId, created_by: userId, kind: input.kind, status: input.kind !== "block" && item.to < now ? "done" : "booked", client_id: input.kind === "block" ? null : clientId, service_id: input.kind === "visit" ? input.serviceId || null : null,
    resource_id: item.resourceId, title: input.title || service?.name || (input.kind === "stay" ? room?.name || "Pobyt" : input.kind === "block" ? "Wolne" : ""), starts_at: item.from.toISOString(), ends_at: item.to.toISOString(), people: input.people || null, price_gr: priceGr,
    address: input.address, note: input.note, contact_name: contactName, source: seriesId ? "series" : input.caseId ? "inbox" : "manual", series_id: seriesId, inbox_case_id: input.caseId || null, quote_id: input.quoteId || null, arrival_time: input.kind === "stay" ? input.arrival || null : null,
    ...(input.depositGr ? askedDeposit({ gr: input.depositGr, kind: config.settings!.deposit_kind, days: config.settings!.deposit_days, startsAt: item.from }, now) : {}),
  }))).select(VISIT_COLUMNS);
  if (error || !data?.length) return fail(error?.code === "23503" ? "Tego klienta albo oferty już nie ma. Odśwież stronę." : "Nie udało się zapisać wizyty. Spróbuj ponownie.", error?.code === "23503" ? 409 : 503);
  const visits = (data as unknown as VisitRow[]).map(toVisit).sort((left, right) => left.startsAt.localeCompare(right.startsAt));
  let email: NotifyResult | null = null;
  const admin = createServiceClient();
  if (input.quoteId && admin) await acceptQuoteForVisit(admin, organizationId, input.quoteId, visits[0].id, userId, now);
  if (input.notify && input.kind !== "block" && admin && Date.parse(visits[0].startsAt) > now.getTime()) email = await queueClientEmail(admin, visits[0].id, input.depositGr ? "deposit" : "confirm", now);
  return NextResponse.json({ visits, email, knownName, skipped: planned.length - chosen.length }, { status: 201 });
}
