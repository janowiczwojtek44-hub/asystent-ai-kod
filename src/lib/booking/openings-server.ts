import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { finderFor, loadBusyVisits, movingOptions, type findFreeDays } from "@/lib/booking/availability";
import { clientEmail } from "@/lib/booking/messages.mjs";
import { withId, type VisitMessage } from "@/lib/booking/notify";
import { pickSlot } from "@/lib/booking/openings.mjs";
import { loadBookingConfig, visitUrl } from "@/lib/booking/server";
import { dayKey, dayRange } from "@/lib/booking/time.mjs";
import { loadGoogleBusy } from "@/lib/integrations/google-calendar-server";

type Candidate = VisitMessage & { serviceId: string | null; resourceId: string | null; people: number | null };
type Opening = { id: string; organizationId: string; startsAt: string; endsAt: string; operator: string | null; candidates: Candidate[] };
/** Propozycja na stronie wizyty. open: można brać, gone: ktoś był szybszy. */
export type VisitOffer = { openingId: string; startsAt: string; endsAt: string; state: "open" | "gone" };
type FreeDays = Awaited<ReturnType<typeof findFreeDays>>;

/** Komu zwolniony termin naprawdę pasuje: każdy ma swoją usługę, jej czas i osobę, więc godzinę liczymy każdemu z osobna. */
async function fitting(service: SupabaseClient, opening: Opening, now: Date) {
  const day = dayKey(opening.startsAt), config = await loadBookingConfig(service, opening.organizationId);
  const [visits, busy] = await Promise.all([
    loadBusyVisits(service, opening.organizationId, day, 1),
    config.googleConnected && opening.operator ? loadGoogleBusy(opening.organizationId, opening.operator, dayRange(day, 1)) : Promise.resolve([]),
  ]);
  return opening.candidates.flatMap(candidate => {
    // Bez linku nie ma czego kliknąć, więc taki e-mail nie może wyjść.
    const options = movingOptions(config, candidate), url = visitUrl(candidate.visit_id);
    if (!options || !candidate.to || !url) return [];
    const slot = pickSlot(finderFor({ config, ...options, visits, busy, people: candidate.people || 1, ignoreVisitId: candidate.visit_id, now, forClient: true }).day(day), opening);
    if (!slot) return [];
    const email = clientEmail("offer", withId(candidate), { now, visitUrl: url, freeAt: slot.start, freeTo: slot.end });
    return [{ visit_id: candidate.visit_id, starts_at: slot.start, ends_at: slot.end, recipient: candidate.to, ...email }];
  });
}

/** Takt co minutę: jeden zwolniony termin i do dziesięciu osób, które na niego czekają. Propozycje i e-maile zapisują się razem. */
export async function runVisitOpenings(service: SupabaseClient, now = new Date()) {
  const { data, error } = await service.rpc("claim_visit_opening");
  if (error) throw new Error("visit_openings_unavailable");
  const opening = data as Opening | null;
  if (!opening) return null;
  const offers = opening.candidates.length ? await fitting(service, opening, now) : [];
  const sent = await service.rpc("send_visit_offers", { target_opening_id: opening.id, offers });
  if (sent.error) throw new Error("visit_offers_not_saved");
  return { offered: Number(sent.data) || 0 };
}

/** Propozycja dla klienta na stronie jego wizyty. Bez odpowiedzi bazy strona po prostu jej nie pokazuje. */
export async function loadOffer(service: SupabaseClient, visitId: string): Promise<VisitOffer | null> {
  const { data, error } = await service.rpc("get_visit_offer", { target_visit_id: visitId });
  return error ? null : data as VisitOffer | null;
}

export async function declineOffer(service: SupabaseClient, visitId: string, openingId: string) {
  const { data } = await service.from("visit_offers").update({ answer: "declined" }).eq("opening_id", openingId).eq("visit_id", visitId).is("answer", null).select("visit_id");
  return Boolean(data?.length);
}

/** „Biorę ten termin”. Kalendarz sprawdzamy jeszcze raz, a ostateczną decyzję podejmuje baza pod blokadą. */
export async function takeOffer(service: SupabaseClient, openingId: string, visitId: string, free: (day: string) => Promise<FreeDays | null>) {
  const { data: row, error: unread } = await service.from("visit_offers").select("starts_at,answer").eq("opening_id", openingId).eq("visit_id", visitId).maybeSingle<{ starts_at: string; answer: string | null }>();
  if (unread) return null;
  if (!row) return { ok: false as const, gone: true };
  // Kto już odpowiedział, tego nie liczymy drugi raz: baza wie, czy to powtórzone kliknięcie tej samej osoby.
  const start = new Date(row.starts_at).toISOString(), found = row.answer ? null : await free(dayKey(start)), slot = found?.days[0]?.slots.find(item => item.start === start);
  if (!row.answer && !slot) {
    await service.from("visit_offers").update({ answer: "gone" }).eq("opening_id", openingId).eq("visit_id", visitId).is("answer", null);
    return { ok: false as const, gone: true };
  }
  const { data, error } = await service.rpc("take_visit_offer", { target_visit_id: visitId, target_opening_id: openingId, candidates: slot && found ? found.finder.poolAt(slot.start) : [] });
  if (error || !data) return null;
  const result = data as { ok: boolean; code?: string; repeated?: boolean; recovered_gr?: number | null };
  return result.ok ? { ok: true as const, repeated: Boolean(result.repeated), recoveredGr: result.recovered_gr ?? null } : { ok: false as const, gone: ["gone", "not_found"].includes(result.code || "") };
}
