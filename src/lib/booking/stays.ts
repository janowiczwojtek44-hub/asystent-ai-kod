import type { SupabaseClient } from "@supabase/supabase-js";
import { loadBusyVisits } from "@/lib/booking/availability";
import { depositFor } from "@/lib/booking/deposit.mjs";
import { publicPage, type PublicNight, type PublicOffer } from "@/lib/booking/public-page";
import { nightsQuery, offersQuery } from "@/lib/booking/public-input";
import { cardOffers, sameCard } from "@/lib/booking/rooms.mjs";
import { stayCalendar, stayRooms } from "@/lib/booking/slots.mjs";
import { daysBetween } from "@/lib/booking/time.mjs";
import type { BookingConfig } from "@/lib/booking/types";
import { firstIssue } from "@/lib/validation";

export type StayAnswer = { ok: true; body: { nights: Array<PublicNight & { rooms?: string[] }> } | { rooms: PublicOffer[] } } | { ok: false; error: string };

/** Wolne noce albo wolne pokoje na wybrany pobyt. To samo widzi gość na stronie i właściciel w podglądzie; `names` dodaje, które pokoje są wolne danej nocy. */
export async function answerStays(client: SupabaseClient, organizationId: string, config: BookingConfig, query: Record<string, string>, { names = false } = {}): Promise<StayAnswer> {
  const settings = config.settings!, only = (room?: string) => room ? sameCard(config.resources, room) : config.resources;
  if (query.arrival) {
    const parsed = offersQuery.safeParse(query);
    if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
    const { arrival, departure, people } = parsed.data, nights = daysBetween(arrival, departure);
    if (nights < Math.max(1, settings.min_nights) || nights > 90) return { ok: false, error: "Wybierz inny czas pobytu." };
    const visits = await loadBusyVisits(client, organizationId, arrival, nights + 1), page = publicPage(config);
    const offers = cardOffers(stayRooms({ arrival, departure, people, rooms: only(parsed.data.room), visits, settings, onlineOnly: true }), config.resources).flatMap(offer => {
      const room = page.rooms.find(item => item.id === offer.id);
      return room ? [{ ...room, nights: offer.nights, totalGr: offer.totalGr, depositGr: depositFor(settings, config.resources.find(item => item.id === offer.id), offer.totalGr), ...(room.pick ? { free: offer.roomIds } : {}) }] : [];
    });
    return { ok: true, body: { rooms: offers } };
  }
  const parsed = nightsQuery.safeParse(query);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  const { from, days, people } = parsed.data, visits = await loadBusyVisits(client, organizationId, from, days + settings.min_nights + 1);
  return { ok: true, body: { nights: stayCalendar({ from, days, people, rooms: only(parsed.data.room), visits, settings, onlineOnly: true, names }) } };
}
