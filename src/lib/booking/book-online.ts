// Rezerwacja online od początku do końca: wolne godziny, sprawdzenie terminu, zapis i wiadomości.
// Nie wie, kto pyta. Tak samo rezerwuje klient na stronie firmy i asystent AI klienta przez serwer MCP.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { arrivalTimes, openTimes } from "@/lib/booking/arrival.mjs";
import { findFreeDays, loadBusyVisits } from "@/lib/booking/availability";
import { depositDueOn, depositFor } from "@/lib/booking/deposit.mjs";
import { shownVisitToken } from "@/lib/booking/links.mjs";
import { queueClientEmail, queueOwnerEmail } from "@/lib/booking/notify";
import type { Origin } from "@/lib/booking/origin.mjs";
import { calendarOperator } from "@/lib/booking/public";
import type { BookingInput } from "@/lib/booking/public-input";
import { publicPage, type PublicDay } from "@/lib/booking/public-page";
import { cardId, cardOffers, guestCard, sameCard } from "@/lib/booking/rooms.mjs";
import { linkKey } from "@/lib/booking/server";
import { stayCalendar, stayRooms, stayTimes } from "@/lib/booking/slots.mjs";
import { addDays, atWarsaw, dayKey, daysBetween } from "@/lib/booking/time.mjs";
import type { BookingConfig } from "@/lib/booking/types";

/** Firma z włączoną stroną rezerwacji, tak jak zwraca ją findPublicPage. */
export type OpenPage = { organizationId: string; config: BookingConfig };
/** Odmowa. status: kod HTTP, taken: termin zajęty, unit: zajęty konkretny pokój, field: pole do poprawy, depositGr: kwota, na którą klient musi się zgodzić. */
export type Refusal = { ok: false; error: string; status: number; taken?: boolean; unit?: boolean; field?: string; depositGr?: number | null };
/** Zapisana rezerwacja. path: strona wizyty dla klienta, mail: potwierdzenie poszło e-mailem, deposit: czeka na wpłatę. */
export type Booked = { ok: true; id: string; status: string; path: string; mail: boolean; deposit: boolean; depositGr: number | null; dueOn: string | null; title: string; startsAt: string; endsAt: string };
type Plan = { ok: true; booking: Record<string, unknown> & { title: string; starts_at: string; ends_at: string }; depositGr: number | null } | Refusal;

export const CLOSED = "Rezerwacje online są teraz wyłączone. Skontaktuj się z firmą bezpośrednio.";
export const NOT_OFFERED = "Tej usługi nie można teraz zarezerwować online. Wybierz inną.";
const TAKEN = "Ktoś był szybszy i ten termin jest już zajęty. Wybierz inny.";
const UNIT_TAKEN = "Ten pokój ktoś właśnie zajął. Wybierz inny albo zostaw wybór nam.";
const NO_ARRIVAL = "Wybierz godzinę przyjazdu.";
/** Odpowiedzi bazy, która podejmuje ostateczną decyzję pod blokadą. */
const REFUSED: Record<string, [string, number]> = {
  slot_taken: [TAKEN, 409], offline: [CLOSED, 409], service_unavailable: [NOT_OFFERED, 409], arrival_required: [NO_ARRIVAL, 400],
  out_of_range: ["Ten termin jest za daleko albo już minął. Wybierz inny.", 409], too_many_active: ["Na ten numer lub e-mail jest już kilka rezerwacji. Zadzwoń do firmy, żeby dodać kolejną.", 429],
  assistant_off: ["Ta firma nie przyjmuje już rezerwacji przez asystentów AI. Zarezerwuj na jej stronie albo zadzwoń.", 409],
  too_many: ["Za dużo rezerwacji naraz. Spróbuj później albo zadzwoń do firmy.", 429],
};
const refuse = (error: string, status: number, extra: Partial<Refusal> = {}): Refusal => ({ ok: false, error, status, ...extra });

/** Wolne godziny usługi. null: tej usługi nie ma na stronie rezerwacji. */
export async function freeHours(service: SupabaseClient, { organizationId, config }: OpenPage, wanted: { serviceId: string; personId?: string; people: number; from: string; days: number }): Promise<PublicDay[] | null> {
  const offer = publicPage(config).services.find(item => item.id === wanted.serviceId), item = config.services.find(entry => entry.id === wanted.serviceId);
  if (!offer || !item) return null;
  const { days } = await findFreeDays(service, organizationId, {
    config, service: item, people: Math.min(wanted.people, offer.maxPeople), resourceId: offer.people.some(person => person.id === wanted.personId) ? wanted.personId : null,
    from: wanted.from, days: wanted.days, forClient: true, operatorId: await calendarOperator(service, organizationId, config),
  });
  return days.map(({ day, slots }) => ({ day, slots: slots.map(({ start, label, left }) => ({ start, label, left })) }));
}

/** Termin sprawdzamy tymi samymi zasadami, które pokazały go klientowi; na końcu i tak rozstrzyga baza. */
async function planVisit(service: SupabaseClient, { organizationId, config }: OpenPage, input: Extract<BookingInput, { kind: "visit" }>): Promise<Plan> {
  const offer = publicPage(config).services.find(item => item.id === input.serviceId), item = config.services.find(entry => entry.id === input.serviceId);
  if (!offer || !item) return refuse(NOT_OFFERED, 409);
  if (offer.place === "client" && !input.address) return refuse("Podaj adres, pod który mamy przyjechać.", 400);
  const people = Math.min(input.people, offer.maxPeople), start = new Date(input.start).toISOString(), day = dayKey(start);
  const { days, finder } = await findFreeDays(service, organizationId, {
    config, service: item, people, resourceId: offer.people.some(person => person.id === input.resourceId) ? input.resourceId : null, from: day, days: 1, forClient: true, operatorId: await calendarOperator(service, organizationId, config),
  });
  const slot = days[0]?.slots.find(entry => entry.start === start);
  if (!slot) return refuse(TAKEN, 409, { taken: true });
  return { ok: true, depositGr: offer.depositGr, booking: { kind: "visit", service_id: item.id, title: item.name, price_gr: item.price_gr, starts_at: slot.start, ends_at: slot.end, candidates: finder.poolAt(slot.start), people: offer.maxPeople > 1 ? people : null } };
}

async function planStay(service: SupabaseClient, { organizationId, config }: OpenPage, input: Extract<BookingInput, { kind: "stay" }>): Promise<Plan> {
  const settings = config.settings!, { arrival, departure, people } = input, nights = daysBetween(arrival, departure), rooms = config.resources;
  if (nights < Math.max(1, settings.min_nights) || nights > 90) return refuse("Wybierz inny czas pobytu.", 400);
  // Godzina z listy na stronie. Firma, która o nią nie pyta, nie dostaje jej wcale.
  if (settings.ask_arrival && !openTimes(arrivalTimes(settings), arrival).includes(input.time || "")) return refuse(NO_ARRIVAL, 400, { field: "time" });
  // Dwa tygodnie zapasu z obu stron: z takich samych pokoi wybieramy ten, który zostawi najmniej pustych nocy.
  const visits = await loadBusyVisits(service, organizationId, addDays(arrival, -14), nights + settings.min_nights + 29);
  const open = stayCalendar({ from: arrival, days: 1, people, rooms, visits, settings, onlineOnly: true })[0]?.arrival;
  // Konkretny pokój: tylko z tej karty i tylko, gdy właściciel pozwala wybierać.
  const card = sameCard(rooms, input.roomId), main = card.find(item => item.id === cardId(item)), wanted = card.find(item => item.id === input.unitId);
  if (input.unitId && (!wanted || !main || !guestCard(main, rooms).pick)) return refuse("Nie da się już wybrać tego pokoju. Odśwież stronę.", 409);
  const room = open && cardOffers(stayRooms({ arrival, departure, people, rooms: wanted ? [wanted] : card, visits, settings, onlineOnly: true }), rooms)[0];
  if (!room) return wanted ? refuse(UNIT_TAKEN, 409, { unit: true }) : refuse(TAKEN, 409, { taken: true });
  const { checkin, checkout } = stayTimes(settings);
  return { ok: true, depositGr: depositFor(settings, rooms.find(item => item.id === room.id), room.totalGr), booking: { kind: "stay", title: room.name, price_gr: room.totalGr, starts_at: atWarsaw(arrival, checkin).toISOString(), ends_at: atWarsaw(departure, checkout).toISOString(), candidates: room.roomIds, people, arrival: settings.ask_arrival ? input.time : null, room_chosen: Boolean(wanted) } };
}

/** Sprawdza termin, cenę i zaliczkę. Niczego nie zapisuje. */
export async function planBooking(service: SupabaseClient, open: OpenPage, input: BookingInput): Promise<Plan> {
  if (publicPage(open.config).stays !== (input.kind === "stay")) return refuse("Odśwież stronę i spróbuj ponownie.", 400);
  try { return input.kind === "stay" ? await planStay(service, open, input) : await planVisit(service, open, input); }
  catch { return refuse("Nie udało się sprawdzić terminu. Spróbuj ponownie za chwilę.", 503); }
}

/**
 * Zapisuje rezerwację klienta. Limity i kolizje pilnuje jeszcze raz baza (book_visit_online), więc dwie osoby nie dostaną tego samego terminu.
 * origin: skąd klient przyszedł, requestHash: skrót adresu sieciowego do limitu nadużyć, assistant: rezerwuje asystent AI klienta.
 */
export async function bookOnline(service: SupabaseClient, open: OpenPage, input: BookingInput, { origin, requestHash, assistant = false }: { origin: Origin | null; requestHash: string; assistant?: boolean }): Promise<Booked | Refusal> {
  const { organizationId, config } = open, page = publicPage(config), plan = await planBooking(service, open, input);
  if (!plan.ok) return plan;
  // Klient godzi się na kwotę, którą widział. Zmieniona w międzyczasie wymaga jego nowej decyzji.
  if (input.deposit !== plan.depositGr) return refuse("Zasady wpłaty właśnie się zmieniły. Odśwież stronę, sprawdź kwotę i zarezerwuj jeszcze raz.", 409, { depositGr: plan.depositGr });

  // Odpowiedzi na pytania firmy zapisujemy przy wizycie: kartoteki stałego klienta nikt z zewnątrz nie zmieni.
  const details = Object.fromEntries(page.fields.flatMap(field => input.details[field.key] ? [[field.key, input.details[field.key]]] : []));
  const answers = page.fields.flatMap(field => details[field.key] ? [`${field.label}: ${details[field.key]}`] : []);
  const note = [...answers, input.note].filter(Boolean).join("\n").slice(0, 1000), dueOn = plan.depositGr ? depositDueOn({ days: config.settings!.deposit_days, startsAt: plan.booking.starts_at }) : null;
  const { data, error } = await service.rpc("book_visit_online", {
    target_organization_id: organizationId,
    booking: {
      ...plan.booking, name: input.name, phone: input.phone || "", email: input.email || "", marketing: input.marketing, wants_earlier: input.earlier, address: input.address, client_note: note, details,
      request_hash: requestHash, came_from: origin, by_assistant: assistant, deposit_gr: plan.depositGr, deposit_due_on: dueOn,
    },
  });
  const saved = data as { ok: boolean; id?: string; status?: string; code?: string; deposit?: boolean } | null;
  if (error || !saved) return refuse("Nie udało się zapisać rezerwacji. Spróbuj ponownie za chwilę.", 503);
  if (!saved.ok || !saved.id) {
    if (saved.code === "slot_taken" && plan.booking.room_chosen) return refuse(UNIT_TAKEN, 409, { unit: true });
    const [message, status] = REFUSED[saved.code || ""] || ["Nie udało się zapisać rezerwacji. Zadzwoń do firmy.", 400];
    return refuse(message, status, saved.code === "slot_taken" ? { taken: true } : {});
  }
  // Rezerwacja już jest. Kłopot z wiadomością nie może jej cofnąć ani przestraszyć klienta.
  const [client] = await Promise.all([
    // Dane do wpłaty wysyłamy zawsze, nawet gdy firma wyłączyła zwykłe potwierdzenia.
    config.settings?.confirm_email || saved.deposit ? queueClientEmail(service, saved.id, saved.deposit ? "deposit" : saved.status === "pending" ? "received" : "confirm").catch(() => "failed" as const) : "no_email" as const,
    queueOwnerEmail(service, saved.id, "new", { client: { phone: input.phone, email: input.email, note } }).catch(() => "failed" as const),
  ]);
  return {
    ok: true, id: saved.id, status: saved.status || "booked", path: `/wizyta/${shownVisitToken(saved.id, linkKey())}`, mail: Boolean(input.email && client === "queued"), deposit: Boolean(saved.deposit),
    depositGr: plan.depositGr, dueOn, title: plan.booking.title, startsAt: plan.booking.starts_at, endsAt: plan.booking.ends_at,
  };
}
