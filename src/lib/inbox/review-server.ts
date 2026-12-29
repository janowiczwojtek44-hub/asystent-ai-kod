import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasCustomerFeatureAccess } from "@/lib/admin/feature-access";
import { aiWrites } from "@/lib/ai/allowance-view.mjs";
import { isAppNotification, isNoiseCase } from "@/lib/inbox/automated.mjs";
import type { ConversationRow } from "@/lib/inbox/conversation.mjs";
import { loadExclusions } from "@/lib/inbox/exclusions-server";
import { matchesExclusion } from "@/lib/inbox/exclusions.mjs";
import { messageKey, REVIEW_DAYS, reviewMailbox, withoutNotices } from "@/lib/inbox/mail-review.mjs";
import { loadMailboxes, openMailbox, type Mailbox, type MailChannel } from "@/lib/inbox/mailbox-server";
import { closeOutside, type OpenMail } from "@/lib/inbox/outside-server";
import { CASE_COLUMNS, loadLearned, MAIL_CHANNELS } from "@/lib/inbox/thread";
import { mustRead, mustSave } from "@/lib/outage";
import type { InboxCase } from "@/app/inbox/shared";
import type { InboxMode } from "@/lib/inbox/channels";

/**
 * Przegląd skrzynki po połączeniu poczty: ilu osobom z ostatnich 30 dni nikt nie odpisał. Idzie małymi krokami, bo serwer ma na jedno
 * wywołanie mało czasu i zapytań: najpierw same nagłówki, potem treść po kilka wiadomości. Kolejne kroki uruchamia przeglądarka,
 * a gdy ktoś zamknie stronę, dokończy je harmonogram.
 */
export type ReviewRow = {
  organization_id: string; channel: MailChannel; status: "queued" | "reading" | "done" | "failed"; days: number; since: string | null; sent_known: boolean | null;
  people: number; answered: number; waiting: number; listed: number; pending_ids: string[]; drafts: boolean; attempts: number; lease_until: string | null; error_code: string | null; requested_at: string; finished_at: string | null;
};
export const REVIEW_COLUMNS = "organization_id,channel,status,days,since,sent_known,people,answered,waiting,listed,pending_ids,drafts,attempts,lease_until,error_code,requested_at,finished_at";
/** Tyle trwa najwyżej jeden krok. Dopiero po tym czasie może go powtórzyć ktoś inny. */
const LEASE_MS = 90_000;
/** Tyle treści pobieramy w jednym kroku i tyle razy ponawiamy krok, zanim powiemy, że się nie udało. */
const READ_STEP = 8, MAX_ATTEMPTS = 5;
/** To, co widzi przeglądarka: bez numerów wiadomości i spraw technicznych. */
export type ReviewView = Pick<ReviewRow, "channel" | "status" | "days" | "since" | "sent_known" | "people" | "answered" | "waiting" | "listed" | "drafts" | "error_code" | "requested_at" | "finished_at"> & { /** Ile treści zostało do pobrania. */ left: number };
/** `expired`: skrzynki, które trzeba połączyć jeszcze raz. `ai`: czy firma ma połączone AI. */
export type ReviewState = { mailboxes: MailChannel[]; expired: MailChannel[]; reviews: ReviewView[]; cases: InboxCase[]; modes: Partial<Record<MailChannel, InboxMode>>; ai: boolean };
const VIEW_COLUMNS = "channel,status,days,since,sent_known,people,answered,waiting,listed,pending_ids,drafts,error_code,requested_at,finished_at";
/** Tyle wiadomości pokazuje ekran: pełne listy ze wszystkich skrzynek i to, co te osoby dopisały później. Dłuższą treść widać w Skrzynce. */
const LIST_LIMIT = 200, BODY_LIMIT = 6000;
/** Chwilę po przeglądzie następny nic by nie zmienił. */
const AGAIN_AFTER_MS = 2 * 60_000;
/** Tyle czasu kolejne kroki uruchamia otwarta strona. Potem dokańcza je serwer. */
const PAGE_MS = 2 * 60_000;
const KNOWN_COLUMNS = "id,channel,source_message_id,source_thread_id,sender,subject,received_at,status,reply_status,category_keys,needs_reply,answered_elsewhere_at";
type KnownMail = ConversationRow & OpenMail & { source_message_id: string; needs_reply: boolean | null };

/** Ustawia przegląd w kolejce od nowa. Prośba o szkice zostaje z poprzedniego razu. */
export async function queueReview(service: SupabaseClient, organizationId: string, channels: MailChannel[]) {
  if (!channels.length) return true;
  const { error } = await service.from("mailbox_reviews").upsert(channels.map(channel => ({
    organization_id: organizationId, channel, status: "queued", days: REVIEW_DAYS, since: null, sent_known: null, people: 0, answered: 0, waiting: 0, listed: 0,
    pending_ids: [], attempts: 0, lease_until: null, error_code: null, requested_at: new Date().toISOString(), finished_at: null,
  })), { onConflict: "organization_id,channel" });
  if (error) console.error("Mailbox review not queued", { code: error.code || "network" });
  return !error;
}

/** Świeżo połączona skrzynka: od razu sprawdzamy, kto dalej czeka. false, gdy plan firmy nie obejmuje Skrzynki, bo wtedy poczta służy tylko do wysyłania. */
export async function reviewNewMailbox(service: SupabaseClient, client: SupabaseClient, organizationId: string, userId: string, channel: MailChannel) {
  return await hasCustomerFeatureAccess(client, userId, organizationId, "gmail") && await queueReview(service, organizationId, [channel]);
}

/** Firma, której przegląd nikt już nie prowadzi, bo właściciel zamknął stronę. Najdłużej czekająca najpierw. */
export async function abandonedReview(service: SupabaseClient, now = new Date()): Promise<string | null> {
  const { data } = await service.from("mailbox_reviews").select("organization_id").in("status", ["queued", "reading"]).lt("requested_at", new Date(now.getTime() - PAGE_MS).toISOString())
    .or(`lease_until.is.null,lease_until.lt.${now.toISOString()}`).order("requested_at", { ascending: true }).limit(1);
  return data?.[0]?.organization_id || null;
}

/** Firma straciła dostęp do Skrzynki w trakcie przeglądu: kończymy go, żeby nie blokował pozostałych. */
export async function dropReview(service: SupabaseClient, organizationId: string) {
  const { error } = await service.from("mailbox_reviews").update({ status: "failed", error_code: "inbox_not_in_plan", pending_ids: [], lease_until: null, finished_at: new Date().toISOString() }).eq("organization_id", organizationId).in("status", ["queued", "reading"]);
  if (error) console.error("Mailbox review not closed", { code: error.code || "network" });
}

/** Zaczyna przegląd skrzynek, których jeszcze nie sprawdzaliśmy albo się to nie udało. `again`: także tych sprawdzonych wcześniej. */
export async function startReview(service: SupabaseClient, organizationId: string, again = false): Promise<"started" | "no_mailbox" | "unavailable"> {
  const [{ connected }, known] = await Promise.all([loadMailboxes(service, organizationId), service.from("mailbox_reviews").select("channel,status,finished_at").eq("organization_id", organizationId)]);
  if (known.error) return "unavailable";
  if (!connected.length) return "no_mailbox";
  const due = connected.filter(channel => {
    const row = known.data.find(entry => entry.channel === channel);
    return !row || row.status === "failed" || (again && row.status === "done" && Date.now() - Date.parse(row.finished_at) > AGAIN_AFTER_MS);
  });
  return await queueReview(service, organizationId, due) ? "started" : "unavailable";
}

/** Właściciel prosi o szkice dla osób z przeglądu. Dopiero od tej chwili AI czyta ich wiadomości, a wysyła je nadal człowiek. */
export async function askForDrafts(service: SupabaseClient, organizationId: string) {
  const { error } = await service.from("mailbox_reviews").update({ drafts: true }).eq("organization_id", organizationId).eq("drafts", false);
  return !error;
}

/** Wszystko, co pokazuje ekran „kto dalej czeka na odpowiedź”. `db`: sesja osoby z firmy, więc o widoczności decyduje baza. */
export async function loadReview(db: SupabaseClient, service: SupabaseClient, organizationId: string): Promise<ReviewState> {
  const [boxes, reviews, settings, allowance] = await Promise.all([
    loadMailboxes(db, organizationId),
    db.from("mailbox_reviews").select(VIEW_COLUMNS).eq("organization_id", organizationId).order("requested_at", { ascending: true }),
    db.from("inbox_channel_settings").select("channel,mode").eq("organization_id", organizationId).in("channel", MAIL_CHANNELS),
    db.rpc("get_ai_allowance", { target_organization_id: organizationId }),
  ]);
  mustRead(reviews, settings, allowance);
  const shown = ((reviews.data || []) as unknown as ReviewRow[]).filter(row => boxes.connected.includes(row.channel) || boxes.expired.includes(row.channel));
  let cases: InboxCase[] = [];
  if (shown.length) {
    const rows = () => db.from("inbox_cases").select(CASE_COLUMNS).eq("organization_id", organizationId).in("channel", shown.map(row => row.channel)).order("received_at", { ascending: false, nullsFirst: false }).limit(LIST_LIMIT);
    const [listed, later] = await Promise.all([rows().eq("in_review", true), rows().eq("in_review", false).gte("received_at", shown[0].requested_at)]);
    mustRead(listed, later);
    cases = ([...(listed.data || []), ...(later.data || [])] as unknown as InboxCase[]).map(row => ({ ...row, message_body: String(row.message_body || "").slice(0, BODY_LIMIT) }));
  }
  return {
    mailboxes: boxes.connected, expired: boxes.expired, cases, ai: aiWrites(allowance.data),
    modes: Object.fromEntries((settings.data || []).map(row => [row.channel, row.mode])),
    reviews: shown.map(({ channel, status, days, since, sent_known, people, answered, waiting, listed, drafts, error_code, requested_at, finished_at, pending_ids }) =>
      ({ channel, status, days, since, sent_known, people, answered, waiting, listed, drafts, error_code, requested_at, finished_at, left: pending_ids.length })),
  };
}

/** Nagłówki z 30 dni: liczby, lista czekających i zamknięcie rozmów, na które ktoś odpisał z telefonu. */
async function scan(service: SupabaseClient, organizationId: string, mailbox: Mailbox): Promise<Partial<ReviewRow>> {
  const from = new Date(Date.now() - (REVIEW_DAYS + 1) * 86400000).toISOString();
  const [known, notices, rules, learned, found] = await Promise.all([
    service.from("inbox_cases").select(KNOWN_COLUMNS).eq("organization_id", organizationId).in("channel", MAIL_CHANNELS).gte("received_at", from).order("received_at", { ascending: false }).limit(1000),
    service.from("scheduled_messages").select("recipient,sent_at").eq("organization_id", organizationId).in("kind", ["visit", "notice"]).eq("status", "sent").gte("sent_at", from).order("sent_at", { ascending: false }).limit(1000),
    loadExclusions(service, organizationId), loadLearned(service, organizationId), mailbox.scan(),
  ]);
  mustRead(known, notices);
  if (!rules) throw new Error("exclusions_unavailable");
  const mails = (known.data || []) as unknown as KnownMail[], sent = withoutNotices(found.sent, (notices.data || []) as Array<{ recipient: string; sent_at: string }>);
  const keys = (rows: KnownMail[]) => new Set(rows.map(row => messageKey(row.source_message_id)));
  const result = reviewMailbox({
    inbox: found.inbox, sent, from: found.since, own: mailbox.own, rules: [...rules, ...[...learned.spam].map(value => ({ kind: "email" as const, value }))],
    done: keys(mails.filter(row => row.reply_status === "sent")), closed: keys(mails.filter(row => row.status === "resolved" || row.reply_status === "approved" || row.needs_reply === false)), noise: keys(mails.filter(row => isNoiseCase(row))),
  });
  const wanted = new Set(result.ids.map(messageKey)), known_ids = keys(mails);
  await closeOutside(service, organizationId, mails.filter(row => row.status !== "resolved" && !["sent", "approved"].includes(row.reply_status)), sent);
  // Lista z poprzedniego przeglądu przestaje obowiązywać, a wiadomości, które już są w Skrzynce, trafiają na nową.
  const listed = mails.filter(row => wanted.has(messageKey(row.source_message_id))).map(row => row.id);
  mustRead(await service.from("inbox_cases").update({ in_review: false }).eq("organization_id", organizationId).eq("channel", mailbox.channel).eq("in_review", true));
  if (listed.length) mustRead(await service.from("inbox_cases").update({ in_review: true }).eq("organization_id", organizationId).in("id", listed));
  return { since: found.since, sent_known: Boolean(found.sent), people: result.people, answered: result.answered, waiting: result.waiting, listed: result.listed, pending_ids: result.ids.filter(id => !known_ids.has(messageKey(id))) };
}

/** Treść kilku następnych wiadomości z listy trafia do Skrzynki jak każda inna. */
async function read(service: SupabaseClient, organizationId: string, userId: string, mailbox: Mailbox, pending: string[]): Promise<Partial<ReviewRow>> {
  const ids = pending.slice(0, READ_STEP);
  const [messages, rules] = await Promise.all([mailbox.read(ids), loadExclusions(service, organizationId)]);
  if (!rules) throw new Error("exclusions_unavailable");
  const fresh = messages.filter(message => !matchesExclusion(message.from, rules) && !isAppNotification(message.body));
  if (fresh.length) {
    const saved = await service.from("inbox_cases").upsert(fresh.map(message => ({
      organization_id: organizationId, channel: mailbox.channel, source_message_id: message.id.slice(0, 500), source_thread_id: message.threadId, source_account_id: mailbox.accountId,
      sender: message.from.slice(0, 500), received_at: message.date, subject: message.subject.slice(0, 500), message_body: message.body.slice(0, 20000), status: "new", priority: 0, in_review: true,
      last_analyzed_at: message.autoSubmitted ? new Date().toISOString() : null,
    })), { onConflict: "organization_id,channel,source_message_id", ignoreDuplicates: true }).select("id");
    if (!mustSave(saved)) throw new Error("review_mail_rejected");
    if (saved.data?.length) await service.from("inbox_case_history").insert(saved.data.map(row => ({ organization_id: organizationId, case_id: row.id, actor_user_id: userId, event_type: "received", details: { channel: mailbox.channel, review: true } })));
    // Zwykłe sprawdzanie poczty zapisało którąś z nich chwilę wcześniej.
    if ((saved.data?.length || 0) < fresh.length) mustRead(await service.from("inbox_cases").update({ in_review: true }).eq("organization_id", organizationId).eq("channel", mailbox.channel).in("source_message_id", fresh.map(message => message.id)));
  }
  return { pending_ids: pending.slice(READ_STEP) };
}

/** Jeden krok przeglądu firmy. Zwraca null, gdy nie ma nic do zrobienia albo krok właśnie robi ktoś inny. */
export async function stepReview(service: SupabaseClient, organizationId: string, userId: string): Promise<{ channel: MailChannel; status: ReviewRow["status"] } | null> {
  const now = new Date(), unfinished = ["queued", "reading"];
  const { data: waiting } = await service.from("mailbox_reviews").select("channel").eq("organization_id", organizationId).in("status", unfinished).order("requested_at", { ascending: true }).limit(3);
  let review: ReviewRow | null = null;
  for (const row of waiting || []) {
    const { data } = await service.from("mailbox_reviews").update({ lease_until: new Date(now.getTime() + LEASE_MS).toISOString() }).eq("organization_id", organizationId).eq("channel", row.channel).in("status", unfinished)
      .or(`lease_until.is.null,lease_until.lt.${now.toISOString()}`).select(REVIEW_COLUMNS).maybeSingle<ReviewRow>();
    if (data) { review = data; break; }
  }
  if (!review) return null;
  const channel = review.channel;
  // Przegląd zamówiony w międzyczasie od nowa ma nowszą godzinę i tego wyniku nie dostanie.
  const save = async (patch: Partial<ReviewRow>) => {
    const status = patch.status || "reading", done = status === "done" || status === "failed";
    const { error } = await service.from("mailbox_reviews").update({ ...patch, status, lease_until: null, finished_at: done ? new Date().toISOString() : null }).eq("organization_id", organizationId).eq("channel", channel).eq("requested_at", (review as ReviewRow).requested_at);
    if (error) console.error("Mailbox review not saved", { code: error.code || "network" });
    return { channel, status };
  };
  try {
    const opened = await openMailbox(service, organizationId, userId, channel);
    if (!opened.ok) {
      const { data: integration } = await service.from("organization_integrations").select("connection_status").eq("organization_id", organizationId).in("provider", [PROVIDER[channel]]).maybeSingle();
      if (integration?.connection_status !== "connected") return await save({ status: "failed", error_code: "mailbox_disconnected", pending_ids: [] });
      throw new Error("mailbox_unavailable");
    }
    const patch = review.status === "queued" ? await scan(service, organizationId, opened.mailbox) : await read(service, organizationId, userId, opened.mailbox, review.pending_ids);
    return await save({ ...patch, status: patch.pending_ids?.length ? "reading" : "done", attempts: 0, error_code: null });
  } catch (error) {
    const code = String((error as { code?: unknown })?.code || (error instanceof Error ? error.message : "unknown")).slice(0, 80);
    console.error("Mailbox review step failed", { channel, code });
    // Odrzucone hasło nie naprawi się samo: właściciel musi połączyć skrzynkę jeszcze raz.
    if (code === "auth_failed") {
      await service.from("organization_integrations").update({ connection_status: "reauthorization_required" }).eq("organization_id", organizationId).eq("provider", PROVIDER[channel]);
      return save({ status: "failed", error_code: "mailbox_disconnected", pending_ids: [] });
    }
    const attempts = review.attempts + 1;
    return save(attempts >= MAX_ATTEMPTS ? { status: "failed", error_code: "mailbox_unavailable", attempts } : { status: review.status, attempts });
  }
}
const PROVIDER: Record<MailChannel, string> = { imap_email: "imap_mail", gmail: "google_gmail", other_email: "microsoft_outlook" };
