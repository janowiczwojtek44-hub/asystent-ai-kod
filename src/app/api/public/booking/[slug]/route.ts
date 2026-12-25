import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasSameOrigin } from "@/lib/http";
import { createServiceClient } from "@/lib/supabase/service";
import { arrivalTimes, openTimes } from "@/lib/booking/arrival.mjs";
import { findFreeDays, loadBusyVisits } from "@/lib/booking/availability";
import { depositDueOn, depositFor } from "@/lib/booking/deposit.mjs";
import { visitToken } from "@/lib/booking/links.mjs";
import { queueClientEmail, queueOwnerEmail } from "@/lib/booking/notify";
import { calendarOperator, findPublicPage, networkHash } from "@/lib/booking/public";
import { bookingInput, slotsQuery, type BookingInput } from "@/lib/booking/public-input";
import { publicPage } from "@/lib/booking/public-page";
import { linkKey } from "@/lib/booking/server";
import { cardId, cardOffers, guestCard, sameCard } from "@/lib/booking/rooms.mjs";
import { stayCalendar, stayRooms, stayTimes } from "@/lib/booking/slots.mjs";
import { answerStays } from "@/lib/booking/stays";
import { addDays, atWarsaw, dayKey, daysBetween } from "@/lib/booking/time.mjs";
import type { BookingConfig } from "@/lib/booking/types";
import { SHORT_BREAK } from "@/lib/outage";
import { firstIssue, issueField } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ slug: string }> };
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ error, ...extra }, { status });
const CLOSED = "Rezerwacje online są teraz wyłączone. Skontaktuj się z firmą bezpośrednio.";
const TAKEN = "Ktoś był szybszy i ten termin jest już zajęty. Wybierz inny.";
const UNIT_TAKEN = "Ten pokój ktoś właśnie zajął. Wybierz inny albo zostaw wybór nam.";
/** Odpowiedzi bazy, która podejmuje ostateczną decyzję pod blokadą. */
const REFUSED: Record<string, [string, number]> = {
  slot_taken: [TAKEN, 409], offline: [CLOSED, 409], service_unavailable: ["Tej usługi nie można teraz zarezerwować online. Wybierz inną.", 409],
  out_of_range: ["Ten termin jest za daleko albo już minął. Wybierz inny.", 409], too_many_active: ["Na ten numer lub e-mail jest już kilka rezerwacji. Zadzwoń do firmy, żeby dodać kolejną.", 429],
  arrival_required: ["Wybierz godzinę przyjazdu.", 400], too_many: ["Za dużo rezerwacji naraz. Spróbuj później albo zadzwoń do firmy.", 429],
};

/** Wolne terminy: godziny usługi, noce w kalendarzu przyjazdów albo pokoje na wybrany pobyt. */
export async function GET(request: NextRequest, { params }: Params) {
  const service = createServiceClient();
  if (!service) return fail(SHORT_BREAK, 503);
  const found = await findPublicPage(service, (await params).slug).catch(() => "down" as const);
  if (found === "down") return fail(SHORT_BREAK, 503);
  if (!found) return fail(CLOSED, 404);
  const { config, organizationId } = found, page = publicPage(config), query = Object.fromEntries(request.nextUrl.searchParams);
  try {
    if (page.stays) {
      const answer = await answerStays(service, organizationId, config, query);
      return answer.ok ? NextResponse.json(answer.body, { headers: { "Cache-Control": "no-store" } }) : fail(answer.error, 400);
    }
    const parsed = slotsQuery.safeParse(query);
    if (!parsed.success) return fail(firstIssue(parsed.error), 400);
    const { from, days, people, resource } = parsed.data, item = page.services.find(entry => entry.id === parsed.data.service);
    if (!item) return fail(REFUSED.service_unavailable[0], 404);
    const free = await findFreeDays(service, organizationId, {
      config, service: config.services.find(entry => entry.id === item.id)!, people: Math.min(people, item.maxPeople), resourceId: item.people.some(person => person.id === resource) ? resource : null,
      from, days, forClient: true, operatorId: await calendarOperator(service, organizationId, config),
    });
    return NextResponse.json({ days: free.days.map(({ day, slots }) => ({ day, slots: slots.map(({ start, label, left }) => ({ start, label, left })) })) }, { headers: { "Cache-Control": "no-store" } });
  } catch { return fail("Nie udało się pobrać wolnych terminów. Spróbuj ponownie za chwilę.", 503); }
}

type Refusal = { ok: false; error: string; status: number; taken?: boolean; unit?: boolean; field?: string };
type Plan = { ok: true; booking: Record<string, unknown> & { starts_at: string }; depositGr: number | null } | Refusal;

/** Termin sprawdzamy tymi samymi zasadami, które pokazały go klientowi; na końcu i tak rozstrzyga baza. */
async function planVisit(service: SupabaseClient, organizationId: string, config: BookingConfig, input: Extract<BookingInput, { kind: "visit" }>): Promise<Plan> {
  const offer = publicPage(config).services.find(item => item.id === input.serviceId), item = config.services.find(entry => entry.id === input.serviceId);
  if (!offer || !item) return { ok: false, error: REFUSED.service_unavailable[0], status: 409 };
  if (offer.place === "client" && !input.address) return { ok: false, error: "Podaj adres, pod który mamy przyjechać.", status: 400 };
  const people = Math.min(input.people, offer.maxPeople), start = new Date(input.start).toISOString(), day = dayKey(start);
  const { days, finder } = await findFreeDays(service, organizationId, {
    config, service: item, people, resourceId: offer.people.some(person => person.id === input.resourceId) ? input.resourceId : null, from: day, days: 1, forClient: true, operatorId: await calendarOperator(service, organizationId, config),
  });
  const slot = days[0]?.slots.find(entry => entry.start === start);
  if (!slot) return { ok: false, error: TAKEN, status: 409, taken: true };
  return { ok: true, depositGr: offer.depositGr, booking: { kind: "visit", service_id: item.id, title: item.name, price_gr: item.price_gr, starts_at: slot.start, ends_at: slot.end, candidates: finder.poolAt(slot.start), people: offer.maxPeople > 1 ? people : null } };
}

async function planStay(service: SupabaseClient, organizationId: string, config: BookingConfig, input: Extract<BookingInput, { kind: "stay" }>): Promise<Plan> {
  const settings = config.settings!, { arrival, departure, people } = input, nights = daysBetween(arrival, departure), rooms = config.resources;
  if (nights < Math.max(1, settings.min_nights) || nights > 90) return { ok: false, error: "Wybierz inny czas pobytu.", status: 400 };
  // Godzina z listy na stronie. Firma, która o nią nie pyta, nie dostaje jej wcale.
  if (settings.ask_arrival && !openTimes(arrivalTimes(settings), arrival).includes(input.time || "")) return { ok: false, error: REFUSED.arrival_required[0], status: 400, field: "time" };
  // Dwa tygodnie zapasu z obu stron: z takich samych pokoi wybieramy ten, który zostawi najmniej pustych nocy.
  const visits = await loadBusyVisits(service, organizationId, addDays(arrival, -14), nights + settings.min_nights + 29);
  const open = stayCalendar({ from: arrival, days: 1, people, rooms, visits, settings, onlineOnly: true })[0]?.arrival;
  // Konkretny pokój: tylko z tej karty i tylko, gdy właściciel pozwala wybierać.
  const card = sameCard(rooms, input.roomId), main = card.find(item => item.id === cardId(item)), wanted = card.find(item => item.id === input.unitId);
  if (input.unitId && (!wanted || !main || !guestCard(main, rooms).pick)) return { ok: false, error: "Nie da się już wybrać tego pokoju. Odśwież stronę.", status: 409 };
  const room = open && cardOffers(stayRooms({ arrival, departure, people, rooms: wanted ? [wanted] : card, visits, settings, onlineOnly: true }), rooms)[0];
  if (!room) return wanted ? { ok: false, error: UNIT_TAKEN, status: 409, unit: true } : { ok: false, error: TAKEN, status: 409, taken: true };
  const { checkin, checkout } = stayTimes(settings);
  return { ok: true, depositGr: depositFor(settings, rooms.find(item => item.id === room.id), room.totalGr), booking: { kind: "stay", title: room.name, price_gr: room.totalGr, starts_at: atWarsaw(arrival, checkin).toISOString(), ends_at: atWarsaw(departure, checkout).toISOString(), candidates: room.roomIds, people, arrival: settings.ask_arrival ? input.time : null, room_chosen: Boolean(wanted) } };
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
  const { config, organizationId } = found, page = publicPage(config);
  if (page.stays !== (input.kind === "stay")) return fail("Odśwież stronę i spróbuj ponownie.", 400);
  let plan: Plan;
  try { plan = input.kind === "stay" ? await planStay(service, organizationId, config, input) : await planVisit(service, organizationId, config, input); }
  catch { return fail("Nie udało się sprawdzić terminu. Spróbuj ponownie za chwilę.", 503); }
  if (!plan.ok) return fail(plan.error, plan.status, { ...(plan.taken ? { taken: true } : {}), ...(plan.unit ? { unit: true } : {}), ...(plan.field ? { field: plan.field } : {}) });
  // Klient godzi się na kwotę, którą widział. Zmieniona w międzyczasie wymaga jego nowej decyzji.
  if (input.deposit !== plan.depositGr) return fail("Zasady wpłaty właśnie się zmieniły. Odśwież stronę, sprawdź kwotę i zarezerwuj jeszcze raz.", 409);

  // Odpowiedzi na pytania firmy zapisujemy przy wizycie: kartoteki stałego klienta nikt z zewnątrz nie zmieni.
  const details = Object.fromEntries(page.fields.flatMap(field => input.details[field.key] ? [[field.key, input.details[field.key]]] : []));
  const answers = page.fields.flatMap(field => details[field.key] ? [`${field.label}: ${details[field.key]}`] : []);
  const note = [...answers, input.note].filter(Boolean).join("\n").slice(0, 1000);
  const { data, error } = await service.rpc("book_visit_online", {
    target_organization_id: organizationId,
    booking: { ...plan.booking, name: input.name, phone: input.phone || "", email: input.email || "", marketing: input.marketing, wants_earlier: input.earlier, address: input.address, client_note: note, details, request_hash: networkHash(request, organizationId),
      deposit_gr: plan.depositGr, deposit_due_on: plan.depositGr ? depositDueOn({ days: config.settings!.deposit_days, startsAt: plan.booking.starts_at }) : null },
  });
  const saved = data as { ok: boolean; id?: string; status?: string; code?: string; deposit?: boolean } | null;
  if (error || !saved) return fail("Nie udało się zapisać rezerwacji. Spróbuj ponownie za chwilę.", 503);
  if (!saved.ok || !saved.id) {
    if (saved.code === "slot_taken" && plan.booking.room_chosen) return fail(UNIT_TAKEN, 409, { unit: true });
    const [message, status] = REFUSED[saved.code || ""] || ["Nie udało się zapisać rezerwacji. Zadzwoń do firmy.", 400];
    return fail(message, status, saved.code === "slot_taken" ? { taken: true } : {});
  }
  // Rezerwacja już jest. Kłopot z wiadomością nie może jej cofnąć ani przestraszyć klienta.
  const [client] = await Promise.all([
    // Dane do wpłaty wysyłamy zawsze, nawet gdy firma wyłączyła zwykłe potwierdzenia.
    config.settings?.confirm_email || saved.deposit ? queueClientEmail(service, saved.id, saved.deposit ? "deposit" : saved.status === "pending" ? "received" : "confirm").catch(() => "failed" as const) : "no_email" as const,
    queueOwnerEmail(service, saved.id, "new", { client: { phone: input.phone, email: input.email, note } }).catch(() => "failed" as const),
  ]);
  return NextResponse.json({ path: `/wizyta/${visitToken(saved.id, linkKey())}?zapisano=${input.email && client === "queued" ? "mail" : "1"}`, status: saved.status }, { status: 201 });
}
