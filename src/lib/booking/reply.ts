import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { findFreeDays, loadBusyVisits } from "@/lib/booking/availability";
import { depositFor, depositSentence } from "@/lib/booking/deposit.mjs";
import { offerFacts, readLateInquiry, stayFacts, visitFacts, type StayFacts, type VisitFacts } from "@/lib/booking/inquiry.mjs";
import { money } from "@/lib/booking/money.mjs";
import { channelOrigin, withOrigin } from "@/lib/booking/origin.mjs";
import { cardOffers, guestUnits, sameCard, unitText, type GuestUnit } from "@/lib/booking/rooms.mjs";
import { RESOURCE_COLUMNS, SERVICE_COLUMNS, SETTINGS_COLUMNS, bookingUrl } from "@/lib/booking/server";
import { defaultHours, stayRooms, type HoursRow } from "@/lib/booking/slots.mjs";
import { addDays, dayKey, daysBetween, durationLabel } from "@/lib/booking/time.mjs";
import type { BookingResource, BookingService, BookingSettings } from "@/lib/booking/types";

/** Czym różnią się takie same pokoje, np. „nr 4: widok na staw”. Krótko, bo cała oferta idzie w każdym zapytaniu do AI. */
const unitFacts = (units: GuestUnit[]) => { const known = units.filter(unit => unit.note); return known.length ? [`różnice między pokojami (${known.map(unitText).join("; ").slice(0, 400)})`] : []; };

/** Ile dni do przodu proponujemy w odpowiedzi. */
const WINDOW_DAYS = 14;

/**
 * Wolne terminy do odpowiedzi na wiadomość klienta: te same, które widzi klient na stronie rezerwacji.
 * Zwraca wyłącznie wolne godziny oraz ofertę z cenami i opisami — żadnych danych innych klientów. Brak kalendarza → null.
 * channel: kanał rozmowy. Link do rezerwacji go pamięta, więc w Statystykach widać, skąd przyszedł klient.
 * written: kiedy klient napisał. „Jutro” w mailu sprzed tygodnia to nie jutro liczone od dziś.
 */
export async function calendarFacts(client: SupabaseClient, organizationId: string, operatorId: string, text: string, { channel = "", written = null, now = new Date() }: { channel?: string; written?: string | null; now?: Date } = {}): Promise<VisitFacts | StayFacts | null> {
  const { data: settings } = await client.from("booking_settings").select(SETTINGS_COLUMNS).eq("organization_id", organizationId).maybeSingle<BookingSettings>();
  if (!settings) return null;
  const [services, resources, hours, google] = await Promise.all([
    client.from("booking_services").select(SERVICE_COLUMNS).eq("organization_id", organizationId).eq("is_active", true).order("position").order("created_at").limit(100),
    client.from("booking_resources").select(RESOURCE_COLUMNS).eq("organization_id", organizationId).order("position").order("created_at").limit(100),
    client.from("business_hours").select("weekday,is_open,opens_at,closes_at").eq("organization_id", organizationId),
    client.from("organization_integrations").select("connection_status").eq("organization_id", organizationId).eq("provider", "google_calendar").eq("connection_status", "connected").limit(1),
  ]);
  if (services.error || resources.error || hours.error) throw new Error("calendar_unavailable");
  const today = dayKey(now), offered = ((services.data || []) as BookingService[]).filter(item => item.online), all = (resources.data || []) as BookingResource[];
  const lastDay = addDays(today, settings.horizon_days);
  const link = settings.online_enabled ? withOrigin(bookingUrl(settings.slug), channelOrigin(channel)) : "", inquiry = readLateInquiry(text, { written: written ? dayKey(new Date(written)) : null, today, services: offered, resources: all.filter(item => !item.twin_of) });

  if (settings.mode === "stays") {
    // Kilka takich samych pokoi to dla gościa jedna pozycja. Numery podajemy tylko wtedy, gdy właściciel opisał, czym pokoje się różnią.
    const open = all.filter(item => item.kind === "room" && item.is_active && item.online), rooms = open.filter(item => !item.twin_of), nights = inquiry.day && inquiry.endDay ? daysBetween(inquiry.day, inquiry.endDay) : 0;
    const possible = nights >= Math.max(1, settings.min_nights) && nights <= 90 && inquiry.day! >= today;
    const offers = possible ? cardOffers(stayRooms({ arrival: inquiry.day!, departure: inquiry.endDay!, people: inquiry.people || 1, rooms: open, visits: await loadBusyVisits(client, organizationId, inquiry.day!, nights + 1), settings, onlineOnly: true }), open) : null;
    const priced = offers?.map(offer => ({ ...offer, depositGr: depositFor(settings, rooms.find(room => room.id === offer.id), offer.totalGr) })) || null;
    const about = rooms.map(room => ({ ...room, facts: [`do ${room.capacity} os.`, room.price_gr ? `${money(room.price_gr)} za noc` : "", ...unitFacts(guestUnits({}, sameCard(open, room.id)))] }));
    return stayFacts({ rooms: offerFacts(about, { focus: rooms.find(room => room.id === inquiry.resourceId)?.name || (rooms.length === 1 ? rooms[0].name : "") }), inquiry, offers: priced, minNights: settings.min_nights, bookingUrl: link, lastDay, deposit: priced?.length && !priced.some(offer => offer.depositGr) ? "" : depositSentence(settings) });
  }

  const asked = offered.find(item => item.id === inquiry.serviceId) || (offered.length === 1 ? offered[0] : null), service = asked || offered[0] || null;
  const from = inquiry.day && inquiry.day > addDays(today, WINDOW_DAYS - 4) ? addDays(inquiry.day, -3) : today;
  const { days } = await findFreeDays(client, organizationId, {
    config: { settings, services: offered, resources: all, hours: defaultHours((hours.data || []) as HoursRow[]), googleConnected: Boolean(google.data?.length) },
    service: service || { id: "", duration_min: 60, capacity: 1, resource_ids: [] }, // Stolik musi zmieścić gości, zajęcia muszą mieć tyle miejsc. Gdzie indziej liczba osób nie zmienia terminu.
    people: settings.trade === "gastronomia" || (service && service.capacity > 1) ? inquiry.people || 1 : 1, resourceId: inquiry.resourceId, from, days: WINDOW_DAYS, forClient: true, operatorId, now,
  });
  const about = offered.map(item => ({ ...item, facts: [durationLabel(item.duration_min), item.price_gr ? `${item.price_from ? "od " : ""}${money(item.price_gr)}` : ""] }));
  return visitFacts({ services: offerFacts(about, { focus: asked?.name }), service: about.find(item => item.id === asked?.id), inquiry, days, bookingUrl: link, lastDay, deposit: depositSentence(settings, asked ? depositFor(settings, asked, asked.price_gr) : undefined) });
}
