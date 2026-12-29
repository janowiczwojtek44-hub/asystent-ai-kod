import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hasSameOrigin } from "@/lib/http";
import { createServiceClient } from "@/lib/supabase/service";
import { getVisitsActor, loadBookingConfig, toVisit, VISIT_COLUMNS, type VisitRow } from "@/lib/booking/server";
import { loadBusyVisits } from "@/lib/booking/availability";
import { placeVisit } from "@/lib/booking/conflicts";
import { resolveClient } from "@/lib/booking/clients";
import { acceptVisit, depositStep, movedDueOn, restoreVisit } from "@/lib/booking/deposit-steps.mjs";
import { waitsForDeposit } from "@/lib/booking/deposit.mjs";
import { arrivalField, visitInput, visitTimes } from "@/lib/booking/input";
import { queueClientEmail, type NotifyResult } from "@/lib/booking/notify";
import { stayPrice } from "@/lib/booking/rooms.mjs";
import { addDays, dayKey, daysBetween } from "@/lib/booking/time.mjs";
import type { ClientEmailType } from "@/lib/booking/messages.mjs";
import type { BookingSettings } from "@/lib/booking/types";
import { reopenQuoteAfterVisit } from "@/lib/quotes/server";
import { firstIssue } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ visitId: string }> };
const fail = (error: string, status = 400, extra: Record<string, unknown> = {}) => NextResponse.json({ error, ...extra }, { status });
const isId = (value: string) => z.string().uuid().safeParse(value).success;

const patchSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("update"), visit: visitInput, notify: z.boolean().default(false), force: z.boolean().default(false) }),
  z.object({ action: z.literal("status"), status: z.enum(["booked", "confirmed", "done", "no_show"]), force: z.boolean().default(false) }),
  z.object({ action: z.literal("accept"), notify: z.boolean().default(true) }),
  z.object({ action: z.literal("cancel"), notify: z.boolean().default(false), following: z.boolean().default(false), offer: z.boolean().default(false) }),
  /** Wolny termin po odwołanej wizycie: wyślij go osobom, które chcą przyjść wcześniej. */
  z.object({ action: z.literal("offer") }),
  /** Godzina przyjazdu wpisana po rozmowie z gościem. notify: wyślij mu potwierdzenie. */
  z.object({ action: z.literal("arrival"), time: arrivalField.nullable(), notify: z.boolean().default(false) }),
  z.object({ action: z.literal("note"), note: z.string().trim().max(2000) }),
  z.object({ action: z.enum(["seen", "reminded"]) }),
  z.object({ action: z.literal("deposit"), step: z.enum(["paid", "unpaid", "waive", "ask", "remind", "returned", "kept", "unsettled"]), amountGr: z.number().int().min(0).max(100_000_000).nullish(), notify: z.boolean().default(true) }),
  z.object({ action: z.literal("email"), type: z.enum(["confirm", "moved", "remind_day", "arrival"]) }),
]);

export async function GET(_request: NextRequest, { params }: Params) {
  const actor = await getVisitsActor({ manage: false });
  if (!actor.ok) return fail(actor.message, actor.status);
  const { visitId } = await params;
  if (!isId(visitId)) return fail("Nie ma takiej wizyty.", 404);
  const { data } = await actor.supabase.from("visits").select(VISIT_COLUMNS).eq("organization_id", actor.organizationId).eq("id", visitId).maybeSingle();
  return data ? NextResponse.json({ visit: toVisit(data as unknown as VisitRow) }, { headers: { "Cache-Control": "private, no-store" } }) : fail("Nie ma takiej wizyty.", 404);
}

export async function PATCH(request: NextRequest, { params }: Params) {
  if (!hasSameOrigin(request)) return fail("Nieprawidłowe źródło żądania.", 403);
  const actor = await getVisitsActor();
  if (!actor.ok) return fail(actor.message, actor.status);
  const { visitId } = await params, parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!isId(visitId)) return fail("Nie ma takiej wizyty.", 404);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { supabase, organizationId, userId } = actor, input = parsed.data, now = new Date(), stamp = now.toISOString();
  const { data: found } = await supabase.from("visits").select(VISIT_COLUMNS).eq("organization_id", organizationId).eq("id", visitId).maybeSingle();
  if (!found) return fail("Tej wizyty już nie ma.", 404);
  const current = toVisit(found as unknown as VisitRow), upcoming = Date.parse(current.startsAt) > now.getTime();
  let change: Record<string, unknown>, message: ClientEmailType | null = null;
  const depositRules = async () => (await supabase.from("booking_settings").select("deposit_kind,deposit_days,pay_account,pay_blik").eq("organization_id", organizationId).maybeSingle<Pick<BookingSettings, "deposit_kind" | "deposit_days" | "pay_account" | "pay_blik">>()).data;
  if (input.action === "email") {
    const service = createServiceClient();
    const open = input.type === "arrival" ? dayKey(current.startsAt) >= dayKey(now) : upcoming;
    if (!service || !open || !["pending", "booked", "confirmed"].includes(current.status)) return fail("Do tej wizyty nie można już wysłać wiadomości.", 409);
    if (input.type === "arrival" && !current.arrival) return fail("Najpierw wpisz godzinę przyjazdu.", 409);
    if (waitsForDeposit(current) && !["moved", "arrival"].includes(input.type)) return fail("Ta rezerwacja czeka na wpłatę, więc nie jest jeszcze pewna.", 409);
    const email = await queueClientEmail(service, visitId, input.type, now);
    if (email === "no_email") return fail("Ten klient nie ma adresu e-mail.", 409);
    if (email === "no_mailbox") return fail("Połącz skrzynkę w Integracjach, żeby wysyłać e-maile.", 409);
    if (email !== "queued") return fail("Nie udało się przygotować wiadomości. Spróbuj ponownie.", 503);
    if (input.type === "remind_day") await supabase.from("visits").update({ remind_day_at: stamp }).eq("organization_id", organizationId).eq("id", visitId);
    return NextResponse.json({ visit: { ...current, remindedAt: input.type === "remind_day" ? stamp : current.remindedAt }, changed: 0, email });
  }

  // Kto może o to poprosić i ile osób czeka, sprawdza baza.
  const offer = async () => Number((await supabase.rpc("offer_freed_slot", { target_visit_id: visitId })).data) || 0;
  if (input.action === "offer") {
    if (current.status !== "cancelled" || !upcoming) return fail("Ten termin nie jest już wolny. Odśwież stronę.", 409);
    const asked = await offer();
    return asked ? NextResponse.json({ visit: { ...current, opening: { status: "new", offered: 0, takenBy: null } }, changed: 0, email: null, asked }) : fail("Nikt nie czeka teraz na wcześniejszy termin.", 409);
  }

  if (input.action === "update") {
    const next = input.visit, config = await loadBookingConfig(supabase, organizationId), times = visitTimes(next, config.settings || {});
    if ("error" in times) return fail(times.error);
    if (next.kind !== current.kind) return fail("Nie można zmienić rodzaju wpisu. Dodaj nowy.");
    let visits;
    try { visits = await loadBusyVisits(supabase, organizationId, next.day, next.endDay ? Math.max(1, daysBetween(next.day, next.endDay) + 1) : 1); } catch { return fail("Nie udało się sprawdzić terminów. Spróbuj ponownie.", 503); }
    const timeChanged = times.from.toISOString() !== current.startsAt || times.to.toISOString() !== current.endsAt;
    const place = placeVisit({ config, visits, kind: next.kind, serviceId: next.serviceId || null, resourceId: next.resourceId || null, ...times, people: next.people || 1, ignoreVisitId: visitId });
    if (place.conflict && !input.force && (timeChanged || place.resourceId !== current.resourceId)) return fail(place.conflict, 409, { conflict: true });
    let clientId = next.clientId || null, contactName: string | null | undefined;
    if (next.kind !== "block" && !clientId && next.newClient) {
      const resolved = await resolveClient(supabase, organizationId, userId, next.newClient, "manual");
      if (!resolved) return fail("Nie udało się zapisać klienta. Spróbuj ponownie.", 503);
      clientId = resolved.id; contactName = resolved.contactName;
    }
    const moved = times.from.toISOString() !== current.startsAt, sameClient = clientId === (current.client?.id || null), dueOn = moved ? movedDueOn(current, times.from, now) : null;
    // Pobyt nazywa się jak nocleg, także po przeniesieniu do innego pokoju.
    const named = next.kind === "stay" ? config.resources.find(item => item.id === place.resourceId)?.name : config.services.find(item => item.id === next.serviceId)?.name;
    change = {
      client_id: next.kind === "block" ? null : clientId, service_id: next.kind === "visit" ? next.serviceId || null : null, resource_id: place.resourceId, title: next.title || named || current.title,
      starts_at: times.from.toISOString(), ends_at: times.to.toISOString(), people: next.people || null, price_gr: next.kind === "block" ? null : next.priceGr ?? (next.kind === "stay" ? stayPrice(config.resources.find(item => item.id === place.resourceId), daysBetween(next.day, next.endDay || addDays(next.day, 1))) : null), address: next.address, note: next.note,
      ...(sameClient ? {} : { contact_name: contactName ?? null, contact_phone: null, contact_email: null }),
      ...(moved ? { moved_at: stamp, confirmed_at: null, remind_day_at: null, remind_soon_at: null, ...(current.status === "confirmed" ? { status: "booked" } : {}) } : {}),
      ...(dueOn ? { deposit_due_on: dueOn } : {}),
      ...(next.kind === "stay" && next.arrival !== undefined ? { arrival_time: next.arrival } : {}),
    };
    if (moved && input.notify && times.from > now) message = "moved";
  } else if (input.action === "status") {
    if (waitsForDeposit(current) && input.status !== "no_show") return fail("Ta rezerwacja czeka na wpłatę. Zaznacz ją albo potwierdź bez zaliczki.", 409);
    // Przywrócenie odwołanej wizyty: ktoś mógł już zająć ten termin.
    if (current.status === "cancelled" && upcoming && !input.force) {
      const config = await loadBookingConfig(supabase, organizationId), from = new Date(current.startsAt), to = new Date(current.endsAt);
      let visits;
      try { visits = await loadBusyVisits(supabase, organizationId, dayKey(from), daysBetween(dayKey(from), dayKey(to)) + 1); } catch { return fail("Nie udało się sprawdzić terminów. Spróbuj ponownie.", 503); }
      const place = placeVisit({ config, visits, kind: current.kind, serviceId: current.serviceId, resourceId: current.resourceId, from, to, people: current.people || 1, ignoreVisitId: visitId });
      if (place.conflict) return fail(place.conflict, 409, { conflict: true });
    }
    change = current.status === "cancelled" ? restoreVisit(current, input.status, current.deposit ? await depositRules() : null, now) : { status: input.status, attention: null, ...(input.status === "confirmed" ? { confirmed_at: stamp } : {}) };
  } else if (input.action === "accept" || input.action === "deposit") {
    const settings = current.deposit || input.action === "deposit" ? await depositRules() : null;
    const result = input.action === "accept" ? acceptVisit(current, settings, now) : depositStep(input.step, current, { settings, amountGr: input.amountGr, now });
    if (!result.change) return fail(result.error, 409);
    change = result.change;
    if (input.notify && upcoming) message = result.message;
  } else if (input.action === "cancel") {
    change = { status: "cancelled", attention: null, cancelled_at: stamp, cancelled_by: "owner" };
    if (input.notify && upcoming) message = "cancelled";
  } else if (input.action === "arrival") {
    if (current.kind !== "stay") return fail("Godzinę przyjazdu podaje się tylko przy pobycie.");
    change = { arrival_time: input.time, ...(current.attention === "arrival" ? { attention: null } : {}) };
    if (input.notify && input.time && dayKey(current.startsAt) >= dayKey(now)) message = "arrival";
  } else if (input.action === "note") change = { note: input.note };
  else if (input.action === "seen") change = { attention: null };
  else change = { remind_day_at: stamp };

  let query = supabase.from("visits").update(change).eq("organization_id", organizationId);
  // „Ta i następne” z powtarzanej serii.
  query = input.action === "cancel" && input.following && current.seriesId ? query.eq("series_id", current.seriesId).gte("starts_at", current.startsAt).in("status", ["pending", "booked", "confirmed"]) : query.eq("id", visitId);
  // Pieniądze zaznacza jedna osoba naraz: ktoś inny mógł w tej chwili odwołać wizytę albo kliknąć to samo.
  if (input.action === "accept" || input.action === "deposit") {
    query = query.eq("status", current.status);
    query = current.deposit?.paidAt ? query.not("deposit_paid_at", "is", null) : query.is("deposit_paid_at", null);
  }
  const { data, error } = await query.select(VISIT_COLUMNS);
  if (error || !data?.length) return !error && ["accept", "deposit"].includes(input.action) ? fail("Ta rezerwacja właśnie się zmieniła. Odśwież stronę.", 409) : fail("Nie udało się zapisać zmiany. Spróbuj ponownie.", 503);
  const visits = (data as unknown as VisitRow[]).map(toVisit), service = createServiceClient();
  const email: NotifyResult | null = message && service ? await queueClientEmail(service, visitId, message, now) : null;
  // Przypomnienie nie wyszło: automatyczne ma nadal swoją szansę.
  if (message === "deposit_remind" && email !== "queued") await supabase.from("visits").update({ deposit_remind_at: null }).eq("organization_id", organizationId).eq("id", visitId);
  const asked = input.action === "cancel" && input.offer && upcoming ? await offer() : 0;
  return NextResponse.json({ visit: visits.find(item => item.id === visitId) || visits[0], changed: visits.length, email, asked });
}

/** Usuwa wpis na stałe (pomyłka, wolne). Wizyty z klientem zwykle się odwołuje, żeby została historia. */
export async function DELETE(request: NextRequest, { params }: Params) {
  if (!hasSameOrigin(request)) return fail("Nieprawidłowe źródło żądania.", 403);
  const actor = await getVisitsActor();
  if (!actor.ok) return fail(actor.message, actor.status);
  const { visitId } = await params;
  if (!isId(visitId)) return fail("Nie ma takiej wizyty.", 404);
  const { data, error } = await actor.supabase.from("visits").delete().eq("organization_id", actor.organizationId).eq("id", visitId).select("id,quote_id");
  if (error) return fail("Nie udało się usunąć wpisu.", 503);
  if (!data?.length) return fail("Tego wpisu już nie ma.", 404);
  const quoteId = data[0].quote_id as string | null, service = quoteId ? createServiceClient() : null;
  if (quoteId && service) await reopenQuoteAfterVisit(service, actor.organizationId, quoteId, visitId, actor.userId);
  return NextResponse.json({ deleted: true });
}
