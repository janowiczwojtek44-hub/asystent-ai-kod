import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { senderAddress } from "@/lib/inbox/automated.mjs";
import type { ConversationRow } from "@/lib/inbox/conversation.mjs";
import { outsideContact, REVIEW_DAYS } from "@/lib/inbox/mail-review.mjs";
import { mailDate } from "@/lib/inbox/mail-text.mjs";
import { closeOutside, type OpenMail } from "@/lib/inbox/outside-server";
import { isTemporary } from "@/lib/inbox/scheduled-status.mjs";
import { MAIL_CHANNELS } from "@/lib/inbox/thread";
import { getGmailMessage, listGmailSent, scanGmailMailbox } from "@/lib/integrations/gmail-api.mjs";
import { getGmailAutomationAccess } from "@/lib/integrations/gmail-server";
import { getImapConfig } from "@/lib/integrations/imap-server";
import { fetchImapMessages, findSentTo, scanImapMailbox, type InboxHeader, type SentMail } from "@/lib/integrations/mail-protocols.mjs";
import { getOutlookMessage, listOutlookSent, scanOutlookMailbox } from "@/lib/integrations/microsoft-graph.mjs";
import { getOutlookAccessForOrganization } from "@/lib/integrations/outlook-server";
import { OutageError, SHORT_BREAK } from "@/lib/outage";

export type MailChannel = "imap_email" | "gmail" | "other_email";
export type MailContent = { id: string; threadId: string | null; from: string; subject: string; body: string; date: string | null; autoSubmitted: boolean };
/** Jedna skrzynka firmy, bez względu na to, jak jest połączona. */
export type Mailbox = {
  channel: MailChannel; /** Adres firmy: po nim poznajemy własne maile. */ own: string; /** Wartość source_account_id zapisywanych wiadomości. */ accountId: string;
  /** Nagłówki z ostatnich dni, z odebranych i z wysłanych. */
  scan: () => Promise<{ inbox: InboxHeader[]; sent: SentMail[] | null; since: string | null }>;
  /** Treść wskazanych wiadomości. Czego już nie ma, tego nie zwraca. */
  read: (ids: string[]) => Promise<MailContent[]>;
  /** Co ktoś z firmy napisał na ten adres w ostatnich dniach. null: nie da się tego sprawdzić. */
  sentTo: (address: string, days: number) => Promise<SentMail[] | null>;
};
export type MailboxResult = { ok: true; mailbox: Mailbox } | { ok: false; status: number; message: string };

const PROVIDERS: Record<string, MailChannel> = { imap_mail: "imap_email", google_gmail: "gmail", microsoft_outlook: "other_email" };

/** Skrzynki firmy, od ostatnio połączonej: działające i te, które trzeba połączyć jeszcze raz. Ten sam Gmail połączony na dwa sposoby to jedna skrzynka. */
export async function loadMailboxes(db: SupabaseClient, organizationId: string): Promise<{ connected: MailChannel[]; expired: MailChannel[] }> {
  const { data } = await db.from("organization_integrations").select("provider,provider_account_email,connection_status").eq("organization_id", organizationId).in("connection_status", ["connected", "reauthorization_required"])
    .in("provider", Object.keys(PROVIDERS)).order("connected_at", { ascending: false });
  const byPassword = (data || []).find(row => row.provider === "imap_mail" && row.connection_status === "connected")?.provider_account_email;
  const own = (data || []).filter(row => row.provider !== "google_gmail" || !byPassword || row.provider_account_email !== byPassword);
  const having = (status: string) => own.filter(row => row.connection_status === status).map(row => PROVIDERS[row.provider as string]);
  return { connected: having("connected"), expired: having("reauthorization_required") };
}

export async function openMailbox(service: SupabaseClient, organizationId: string, userId: string, channel: MailChannel): Promise<MailboxResult> {
  try { return await open(service, organizationId, userId, channel); }
  catch (error) { if (error instanceof OutageError) return { ok: false, status: 503, message: SHORT_BREAK }; throw error; }
}

async function open(service: SupabaseClient, organizationId: string, userId: string, channel: MailChannel): Promise<MailboxResult> {
  if (channel === "imap_email") {
    const config = await getImapConfig(service, organizationId, userId);
    if (!config) return { ok: false, status: 409, message: "Połącz skrzynkę pocztową w Integracjach." };
    const access = { host: config.imapHost, port: config.imapPort, user: config.email, password: config.password }, gmail = config.preset === "gmail";
    return { ok: true, mailbox: {
      channel, own: config.email, accountId: config.email.slice(0, 100),
      scan: () => scanImapMailbox(access, { sinceDays: REVIEW_DAYS, gmail }),
      read: async ids => (await fetchImapMessages(access, ids, { gmail })).map(message => ({ id: message.id, threadId: message.messageId || null, from: message.from, subject: message.subject, body: message.body, date: message.date, autoSubmitted: message.autoSubmitted })),
      sentTo: (address, days) => findSentTo(access, address, { sinceDays: days, gmail }),
    } };
  }
  if (channel === "gmail") {
    const access = await getGmailAutomationAccess(organizationId, userId);
    if (!access.ok && isTemporary(access.code)) return { ok: false, status: 503, message: SHORT_BREAK };
    if (!access.ok) return { ok: false, status: 409, message: access.code === "gmail_not_connected" ? "Połącz Gmail w Integracjach." : "Gmail wymaga ponownego połączenia w Integracjach." };
    return { ok: true, mailbox: {
      channel, own: access.email, accountId: access.email.slice(0, 100),
      scan: () => scanGmailMailbox(access.accessToken, { own: access.email, sinceDays: REVIEW_DAYS }),
      read: async ids => (await Promise.all(ids.map(id => getGmailMessage(access.accessToken, id, { own: access.email }).catch(error => { if (error?.code === "provider_rejected") return null; throw error; }))))
        .flatMap(message => message ? [{ id: message.id, threadId: message.threadId || null, from: message.from, subject: message.subject, body: message.body, date: mailDate(message.date), autoSubmitted: false }] : []),
      sentTo: (address, days) => listGmailSent(access.accessToken, { sinceDays: days, to: address, limit: 30 }),
    } };
  }
  const access = await getOutlookAccessForOrganization(organizationId, userId);
  if (!access.ok) return { ok: false, status: access.status, message: access.message };
  return { ok: true, mailbox: {
    channel, own: access.email, accountId: "microsoft_outlook",
    scan: () => scanOutlookMailbox(access.accessToken, { sinceDays: REVIEW_DAYS }),
    read: async ids => (await Promise.all(ids.map(id => getOutlookMessage(access.accessToken, id)))).flatMap(message => message ? [{ id: message.id, threadId: message.threadId || null, from: message.from, subject: message.subject, body: message.body, date: mailDate(message.date), autoSubmitted: false }] : []),
    sentTo: async (address, days) => (await listOutlookSent(access.accessToken, { sinceDays: days })).filter(mail => mail.to.includes(address)),
  } };
}

/**
 * Ostatnie spojrzenie przed automatyczną odpowiedzią na maila: czy ktoś z firmy nie napisał już do tej osoby.
 * „answered”: odpowiedział na tę wiadomość, więc ją zamykamy. „contacted”: pisał do niej w innej sprawie. „unsure”: nie da się sprawdzić.
 */
export async function lookOutside(service: SupabaseClient, organizationId: string, userId: string, item: ConversationRow): Promise<"free" | "answered" | "contacted" | "unsure"> {
  if (!MAIL_CHANNELS.includes(item.channel)) return "free";
  try {
    const opened = await openMailbox(service, organizationId, userId, item.channel as MailChannel);
    if (!opened.ok) return "unsure";
    const sent = await opened.mailbox.sentTo(senderAddress(item.sender), 2);
    // Skrzynka bez folderu Wysłane: niczego się z niej nie dowiemy, więc zostaje jak dotąd.
    if (!sent) return "free";
    const state = outsideContact(item, sent);
    if (state === "answered") await closeOutside(service, organizationId, [{ status: "new", reply_status: "suggested", answered_elsewhere_at: null, ...item } as OpenMail], sent);
    return state;
  } catch (error) {
    console.error("Sent folder check failed", { code: error instanceof Error ? error.name : "unknown" });
    return "unsure";
  }
}
