import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { queueClaimedMessages, type ClaimedMessage } from "@/lib/booking/notify";

/** Kolumna, w której baza zaznacza, że dana wiadomość została już przejęta. */
const MARKS: Record<string, string> = { remind_soon: "remind_soon_at", remind_day: "remind_day_at", review: "review_at", recall: "recall_at", deposit_remind: "deposit_remind_at", deposit_late: "deposit_late_at" };

/** Zapis do kolejki się nie udał: zdejmujemy oznaczenia, żeby następny takt spróbował jeszcze raz. */
async function release(service: SupabaseClient, claimed: ClaimedMessage[]) {
  await Promise.all(Object.entries(MARKS).map(async ([type, column]) => {
    const ids = claimed.flatMap(message => message.type === type && "visit_id" in message ? [message.visit_id] : []);
    if (ids.length) await service.from("visits").update({ [column]: null }).in("id", ids);
  }));
  // Zwolniony termin wraca na chwilę do „czeka na zaliczkę”: nikt nie może stracić rezerwacji bez wiadomości.
  const released = claimed.flatMap(message => message.type === "released" && "visit_id" in message ? [message.visit_id] : []);
  if (released.length) await service.from("visits").update({ status: "pending", cancelled_by: null, cancelled_at: null, attention: null }).in("id", released).eq("cancelled_by", "deadline");
  const briefs = claimed.filter(message => message.type === "brief").map(message => message.organization_id);
  if (briefs.length) await service.from("booking_settings").update({ brief_sent_on: null }).in("organization_id", briefs);
}

/**
 * Takt co minutę: przypomnienia o wizytach i zaliczkach, poranny plan dnia, prośby o opinię i zaproszenia na kolejną wizytę.
 * Baza wybiera i oznacza należne wiadomości jednym zapytaniem, więc dwa takty naraz nie wyślą nic podwójnie.
 */
export async function runVisitMessages(service: SupabaseClient, limit = 4, now = new Date()) {
  const { data, error } = await service.rpc("claim_visit_messages", { batch_size: limit });
  if (error) throw new Error("visit_messages_unavailable");
  const claimed = (Array.isArray(data) ? data : []) as ClaimedMessage[];
  if (!claimed.length) return { claimed: 0, queued: 0 };
  const result = await queueClaimedMessages(service, claimed, now);
  if (result.retry.length) await release(service, result.retry);
  return { claimed: claimed.length, queued: result.queued };
}
