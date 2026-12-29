import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { replyToCase, shortBreak, whatsAppWindowClosed, type SendResult, type SendableCase } from "@/lib/inbox/send";
import { mustReach, OutageError } from "@/lib/outage";
import { MAILBOX_FEATURES } from "@/lib/admin/feature-access";
import { getGmailAutomationAccess } from "@/lib/integrations/gmail-server";
import { getOutlookAccessForOrganization } from "@/lib/integrations/outlook-server";
import { getGmailByPassword, getImapConfig, sendFromMailbox } from "@/lib/integrations/imap-server";
import { getWhatsAppConfig, graphVersion } from "@/lib/integrations/whatsapp-server";
import { sendGmailMessage, listGmailMessageRefs, getGmailMessage, GmailApiError } from "@/lib/integrations/gmail-api.mjs";
import { BOUNCE_WINDOW_MS, BOUNCE_ORGS_PER_TICK, bounceSearchQuery, matchBounces, bounceErrorCode, takeTurns } from "@/lib/inbox/bounces.mjs";
import { sendOutlookMessage, MicrosoftGraphError } from "@/lib/integrations/microsoft-graph.mjs";
import { MailProtocolError } from "@/lib/integrations/mail-protocols.mjs";
import { sendWhatsAppText, MetaGraphError } from "@/lib/integrations/meta-graph.mjs";
import { matchesExclusion } from "@/lib/inbox/exclusions.mjs";
import { loadExclusions } from "@/lib/inbox/exclusions-server";
import { CHANNEL_PROVIDER, isTemporary } from "@/lib/inbox/scheduled-status.mjs";
import { processScheduledBatch } from "@/lib/inbox/scheduled-runner.mjs";

export type ScheduledMessage = {
  id: string; organization_id: string; created_by: string; channel: string; case_id: string | null;
  recipient: string; subject: string; body: string; send_at: string; status: string; attempts: number;
  /** message: napisana w Skrzynce. visit i notice: potwierdzenia, przypomnienia i powiadomienia z kalendarza. */ kind?: string;
};

/** Pamięć jednego taktu: uprawnienia, wyjątki i dostęp do skrzynki firmy pobieramy raz, nie przy każdej wiadomości. */
export type SendMemo = Map<string, Promise<unknown>>;
const once = <T>(memo: SendMemo, key: string, load: () => PromiseLike<T>) => {
  if (!memo.has(key)) memo.set(key, Promise.resolve(load()));
  return memo.get(key) as Promise<T>;
};

const fail = (message: string, code: string, outcome: "permanent" | "unknown" | "retryable" = "permanent"): SendResult => ({ ok: false, status: 409, message, code, outcome });

/**
 * Sends one scheduled message: a reply in an existing conversation, or a new message.
 * Gdy baza nie odpowiada, wiadomość czeka na następną próbę. Wcześniej przepadała z powodem, który nie był prawdziwy.
 */
export async function sendScheduledMessage(service: SupabaseClient, row: ScheduledMessage, memo: SendMemo = new Map()): Promise<SendResult> {
  try { return await deliver(service, row, memo); }
  catch (error) { if (error instanceof OutageError) return shortBreak(); throw error; }
}

async function deliver(service: SupabaseClient, row: ScheduledMessage, memo: SendMemo): Promise<SendResult> {
  const actor = row.created_by, owner = `${row.organization_id}:${actor}`;
  // Autor musi nadal być właścicielem lub administratorem firmy.
  const { data: member, error: memberError } = await once(memo, `member:${owner}`, () => service.from("organization_members").select("role").eq("organization_id", row.organization_id).eq("user_id", actor).maybeSingle());
  mustReach({ error: memberError });
  if (!member || !["owner", "admin"].includes(member.role)) return fail("Autor wiadomości nie ma już uprawnień w tej firmie.", "author_not_allowed");
  const exclusions = await once(memo, `exclusions:${row.organization_id}`, () => loadExclusions(service, row.organization_id));
  if (exclusions === null) return fail("Nie udało się sprawdzić wyjątków skrzynki.", "exclusions_unavailable", "retryable");

  if (row.case_id) {
    const { data: item, error } = await service.from("inbox_cases").select("id,channel,source_message_id,source_thread_id,source_account_id,received_at,sender,subject")
      .eq("organization_id", row.organization_id).eq("id", row.case_id).maybeSingle<SendableCase>();
    mustReach({ error });
    if (!item) return fail("Rozmowa nie istnieje.", "case_not_found");
    if (matchesExclusion(item.sender, exclusions)) return fail("Ta rozmowa jest na liście wyjątków.", "excluded_contact");
    return replyToCase(service, row.organization_id, actor, item, row.body);
  }

  const to = row.recipient.trim(), auto = row.kind === "visit" || row.kind === "notice" ? "notice" as const : "" as const;
  if (matchesExclusion(to, exclusions)) return fail("Odbiorca jest na liście wyjątków.", "excluded_contact");
  try {
    if (row.channel === "gmail") {
      const access = await once(memo, `gmail:${owner}`, () => getGmailAutomationAccess(row.organization_id, actor, MAILBOX_FEATURES));
      if (!access.ok) {
        if (isTemporary(access.code)) return shortBreak(access.code);
        // Wiadomość zaplanowana, zanim firma przeszła na hasło aplikacji: wychodzi z tego samego Gmaila.
        const config = await once(memo, `gmail-password:${owner}`, () => getGmailByPassword(service, row.organization_id, actor));
        if (!config) return fail("Gmail nie jest połączony lub wymaga ponownej autoryzacji.", access.code);
        await sendFromMailbox(config, { to, subject: row.subject, body: row.body, fresh: true, auto });
        return { ok: true, provider: "imap_mail", account: config.email };
      }
      const sent = await sendGmailMessage(access.accessToken, { to, subject: row.subject, body: row.body, auto });
      return { ok: true, provider: "google_gmail", account: access.email, messageId: sent.id, threadId: sent.threadId };
    }
    if (row.channel === "other_email") {
      const access = await once(memo, `outlook:${owner}`, () => getOutlookAccessForOrganization(row.organization_id, actor));
      if (!access.ok) return access.status >= 500 ? shortBreak("provider_unavailable") : fail(access.message, "outlook_unavailable");
      await sendOutlookMessage(access.accessToken, { to, subject: row.subject, body: row.body });
      return { ok: true, provider: "microsoft_outlook", account: access.email };
    }
    if (row.channel === "imap_email") {
      const config = await once(memo, `imap:${owner}`, () => getImapConfig(service, row.organization_id, actor));
      if (!config) return fail("Skrzynka pocztowa nie jest połączona.", "imap_not_connected");
      await sendFromMailbox(config, { to, subject: row.subject, body: row.body, fresh: true, auto });
      return { ok: true, provider: "imap_mail", account: config.email };
    }
    if (row.channel === "whatsapp") {
      const config = await getWhatsAppConfig(service, row.organization_id, actor);
      if (!config) return fail("WhatsApp nie jest połączony.", "whatsapp_not_connected");
      const digits = to.replace(/\D/g, "");
      if (await whatsAppWindowClosed(service, row.organization_id, digits)) return fail("Klient nie pisał w ciągu ostatnich 24 godzin — WhatsApp nie pozwala wtedy wysłać zwykłej wiadomości.", "messaging_window_closed");
      await sendWhatsAppText({ phoneNumberId: config.phoneNumberId, accessToken: config.accessToken, to: digits, message: row.body }, { version: graphVersion() });
      return { ok: true, provider: "whatsapp" };
    }
    return fail("Nową wiadomość w tym kanale można wysłać tylko jako odpowiedź w rozmowie.", "channel_not_supported");
  } catch (error) {
    if (error instanceof OutageError) throw error;
    if (error instanceof MetaGraphError || error instanceof MicrosoftGraphError || error instanceof GmailApiError || error instanceof MailProtocolError) {
      return { ok: false, status: 502, message: "Dostawca odrzucił wiadomość.", code: String(error.code).slice(0, 80), outcome: error.outcome as "permanent" | "unknown" | "retryable" };
    }
    return fail("Nie udało się wysłać wiadomości.", "provider_error", "unknown");
  }
}

/** Konto, z którego firma wysyła w danym kanale (adres e-mail albo nazwa), albo "" gdy nieznane. */
export async function connectedAccount(service: SupabaseClient, organizationId: string, channel: string) {
  const provider = (CHANNEL_PROVIDER as Record<string, string>)[channel];
  if (!provider) return "";
  const { data } = await service.from("organization_integrations").select("provider_account_email,provider_account_name")
    .eq("organization_id", organizationId).eq("provider", provider).maybeSingle();
  return String(data?.provider_account_email || data?.provider_account_name || "");
}

/** Background sender, called by the scheduler tick. Sends at most `limit` due messages. */
export async function runScheduledMessages(service: SupabaseClient, limit = 3) {
  const memo: SendMemo = new Map();
  return processScheduledBatch<ScheduledMessage>({
    limit,
    claim: async batch => {
      const { data, error } = await service.rpc("claim_due_scheduled_messages", { batch_size: batch });
      return error || !Array.isArray(data) ? null : data as ScheduledMessage[];
    },
    send: row => sendScheduledMessage(service, row, memo),
    finish: async (row, data) => {
      const { account: reported, messageId, threadId, ...fields } = data;
      // Zapisujemy, z którego konta wiadomość wyszła — firma mogła w międzyczasie podłączyć inną skrzynkę.
      const account = data.status === "sent" ? reported || await connectedAccount(service, row.organization_id, row.channel) : "";
      // Bez tego zapisu wysłana wiadomość wyglądałaby na niepewną i ktoś wysłałby ją drugi raz, więc próbujemy kilka razy.
      for (const wait of [0, 500, 2000]) {
        if (wait) await new Promise(resolve => setTimeout(resolve, wait));
        // Warunek status=sending: tylko proces, który pobrał wiadomość, może ją zamknąć (brak podwójnej wysyłki).
        const { error } = await service.from("scheduled_messages").update({ ...fields,
          ...(data.status === "sent" ? { sender_account: account ? account.slice(0, 320) : null, provider_message_id: messageId ? messageId.slice(0, 200) : null, provider_thread_id: threadId ? threadId.slice(0, 200) : null } : {}) })
          .eq("id", row.id).eq("status", "sending");
        if (!error) break;
        console.error("Scheduled message result not recorded", { id: row.id, code: error.code || "network" });
      }
    },
    log: entry => console.error("Scheduled message not sent", entry),
  });
}

type SentGmail = { id: string; organization_id: string; created_by: string; sent_at: string; provider_message_id: string | null; provider_thread_id: string | null };

/**
 * Zwrotki: Gmail przyjmuje wysyłkę, ale może ją później odrzucić (zły adres, blokada).
 * Dla wiadomości wysłanych w ostatnich 2 godzinach szukamy w skrzynce nadawcy maila od mailer-daemon
 * w tym samym wątku i wtedy oznaczamy wiadomość jako nieudaną z powodem.
 */
export async function checkScheduledBounces(service: SupabaseClient) {
  const since = new Date(Date.now() - BOUNCE_WINDOW_MS).toISOString();
  const { data, error } = await service.from("scheduled_messages").select("id,organization_id,created_by,sent_at,provider_message_id,provider_thread_id")
    .eq("status", "sent").eq("channel", "gmail").not("provider_message_id", "is", null).gte("sent_at", since).order("sent_at", { ascending: true }).limit(500);
  if (error || !data?.length) return { checked: 0, bounced: 0 };
  const byOrg = new Map<string, SentGmail[]>();
  for (const row of data as SentGmail[]) byOrg.set(row.organization_id, [...(byOrg.get(row.organization_id) || []), row]);
  let checked = 0, bounced = 0;
  // Tura trwa dwie minuty, bo w parzystej wysyłka bywa na tyle duża, że sprawdzanie zwrotek czeka na następną.
  for (const [organizationId, rows] of takeTurns([...byOrg].sort(([left], [right]) => left < right ? -1 : 1), BOUNCE_ORGS_PER_TICK, Math.floor(Date.now() / 120_000))) {
    try {
      const access = await getGmailAutomationAccess(organizationId, rows[0].created_by, MAILBOX_FEATURES);
      if (!access.ok) continue;
      checked++;
      const refs = await listGmailMessageRefs(access.accessToken, { query: bounceSearchQuery(rows[0].sent_at), maxResults: 20 });
      for (const match of matchBounces(refs, rows)) {
        const bounce = await getGmailMessage(access.accessToken, match.bounceId).catch(() => null);
        const code = bounceErrorCode(`${bounce?.subject || ""}\n${bounce?.body || ""}`);
        const { data: updated } = await service.from("scheduled_messages").update({ status: "failed", error_code: code, updated_at: new Date().toISOString() })
          .eq("id", match.scheduledId).eq("status", "sent").select("id");
        if (updated?.length) bounced++;
      }
    } catch (failure) {
      console.error("Bounce check failed", { code: failure instanceof GmailApiError ? failure.code : failure instanceof Error ? failure.name : "unknown" });
    }
  }
  return { checked, bounced };
}
