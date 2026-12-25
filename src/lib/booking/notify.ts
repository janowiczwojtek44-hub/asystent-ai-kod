import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appUrl } from "@/lib/app-url.mjs";
import { briefEmail, clientEmail, ownerEmail, type BriefVisit, type ClientEmailType, type EmailText, type OwnerEmailType, type VisitMessageData } from "@/lib/booking/messages.mjs";
import { bookingUrl, visitUrl } from "@/lib/booking/server";

/** Wynik kolejkowania. Wizyta jest zapisana niezależnie od tego, czy wiadomość da się wysłać. */
export type NotifyResult = "queued" | "no_email" | "no_mailbox" | "failed";
/** to: e-mail klienta, owner: adres powiadomień właściciela (pusty, gdy ich nie chce). */
type VisitMessage = VisitMessageData & { type: string; organization_id: string; visit_id: string; actor: string | null; channel: string | null; to: string | null; owner?: string | null };
type BriefMessage = { type: "brief"; organization_id: string; actor: string | null; channel: string | null; to: string | null; trade?: string; fields?: Array<{ key: string; label: string }>; askArrival?: boolean; business: { name: string | null; email: string | null }; visits: BriefVisit[] };
export type ClaimedMessage = VisitMessage | BriefMessage;

const calendarUrl = (visitId?: string) => `${appUrl()}/calendar${visitId ? `?wizyta=${visitId}` : ""}`;
/** Numer wizyty jest potrzebny do tytułu przelewu z zaliczką. */
const withId = (message: VisitMessage): VisitMessage => ({ ...message, visit: { ...message.visit, id: message.visit_id } });
const loadMessage = async (service: SupabaseClient, visitId: string, type: string) => {
  const message = (await service.rpc("get_visit_message", { target_visit_id: visitId, message_type: type })).data as VisitMessage | null;
  return message ? withId(message) : null;
};
// visit: do klienta, notice: do właściciela. Statystyki liczą tylko wiadomości do klientów.
const row = (message: { organization_id: string; actor: string | null; channel: string | null }, visitId: string | null, recipient: string, email: EmailText, now: Date, kind: "visit" | "notice" = "visit") => ({
  organization_id: message.organization_id, created_by: message.actor, channel: message.channel, recipient: recipient.slice(0, 320), subject: email.subject.slice(0, 300), body: email.body.slice(0, 8000), send_at: now.toISOString(), kind, visit_id: visitId,
});

/** E-mail do klienta o wizycie. Trafia do kolejki i wychodzi ze skrzynki firmy w ciągu minuty. */
export async function queueClientEmail(service: SupabaseClient, visitId: string, type: ClientEmailType, now = new Date(), { limited = false } = {}): Promise<NotifyResult> {
  const message = await loadMessage(service, visitId, type);
  if (!message?.actor) return "failed";
  if (!message.to) return "no_email";
  if (!message.channel) return "no_mailbox";
  if (limited && await tooMany(service, message, "visit", now)) return "failed";
  const email = clientEmail(type, message, { now, visitUrl: visitUrl(visitId), bookingUrl: bookingUrl(message.settings.slug) });
  const { error } = await service.from("scheduled_messages").insert(row(message, visitId, message.to, email, now));
  return error ? "failed" : "queued";
}

/** Ile wiadomości o jednej wizycie, wywołanych przez klienta, wychodzi najwyżej w ciągu doby. Kto ma link, mógłby klikać w kółko. */
const NOTICES_A_DAY = 6;
async function tooMany(service: SupabaseClient, message: VisitMessage, kind: "visit" | "notice", now: Date) {
  const { count } = await service.from("scheduled_messages").select("id", { count: "exact", head: true }).eq("organization_id", message.organization_id).eq("visit_id", message.visit_id).eq("kind", kind).gte("created_at", new Date(now.getTime() - 86400000).toISOString());
  return (count || 0) >= NOTICES_A_DAY;
}

/** Powiadomienie właściciela o tym, co zrobił klient na stronie rezerwacji. */
export async function queueOwnerEmail(service: SupabaseClient, visitId: string, type: OwnerEmailType, options: { previousStartsAt?: string; previousArrival?: string; client?: { phone?: string | null; email?: string | null; note?: string }; now?: Date } = {}): Promise<NotifyResult> {
  const now = options.now || new Date(), message = await loadMessage(service, visitId, type);
  if (!message?.actor) return "failed";
  if (!message.owner) return "no_email";
  if (!message.channel) return "no_mailbox";
  if (await tooMany(service, message, "notice", now)) return "failed";
  const email = ownerEmail(type, { ...message, client: options.client }, { now, calendarUrl: calendarUrl(visitId), previousStartsAt: options.previousStartsAt, previousArrival: options.previousArrival });
  const { error } = await service.from("scheduled_messages").insert(row(message, visitId, message.owner, email, now, "notice"));
  return error ? "failed" : "queued";
}

/** Należne przypomnienia (takt co minutę): jedna paczka treści, jeden zapis do kolejki. */
export async function queueClaimedMessages(service: SupabaseClient, claimed: ClaimedMessage[], now = new Date()) {
  const build = (message: ClaimedMessage) => {
    if (!message.actor || !message.channel) return [];
    if (message.type === "brief") {
      const brief = message as BriefMessage, to = brief.to || brief.business.email || "";
      return to && brief.visits.length ? [row(brief, null, to, briefEmail(brief, { now, calendarUrl: calendarUrl() }), now, "notice")] : [];
    }
    const visit = withId(message as VisitMessage), id = visit.visit_id;
    // Termin zwolniony bez wpłaty: wiadomość dostają obie strony. Brak wpłaty po terminie: tylko właściciel.
    const toOwner = ["deposit_late", "released"].includes(visit.type) && visit.owner ? [row(visit, id, visit.owner, ownerEmail(visit.type as OwnerEmailType, visit, { now, calendarUrl: calendarUrl(id) }), now, "notice")] : [];
    if (visit.type === "deposit_late" || !visit.to) return toOwner;
    return [row(visit, id, visit.to, clientEmail(visit.type as ClientEmailType, visit, { now, visitUrl: visitUrl(id), bookingUrl: bookingUrl(visit.settings.slug) }), now), ...toOwner];
  };
  // Błąd w treści jednej wiadomości nie może zatrzymać pozostałych.
  const rows = claimed.flatMap(message => { try { return build(message); } catch { console.error("Visit message skipped", { type: message.type, visitId: "visit_id" in message ? message.visit_id : null }); return []; } });
  if (!rows.length) return { queued: 0, failed: false };
  const { error } = await service.from("scheduled_messages").insert(rows);
  return { queued: error ? 0 : rows.length, failed: Boolean(error) };
}
