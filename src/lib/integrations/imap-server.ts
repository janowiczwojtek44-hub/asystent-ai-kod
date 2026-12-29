import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptOAuthTokens, encryptOAuthTokens, isValidEncryptionKey, type OAuthTokenBundle } from "@/lib/integrations/token-vault.mjs";
import { MailProtocolError, readImapMailbox, sendSmtpReply, type ImapEntry } from "@/lib/integrations/mail-protocols.mjs";
import { loadExclusions } from "@/lib/inbox/exclusions-server";
import { matchesExclusion } from "@/lib/inbox/exclusions.mjs";
import { storeMail } from "@/lib/inbox/store";
import { closeAnsweredOutside } from "@/lib/inbox/outside-server";
import { mustReach, SHORT_BREAK } from "@/lib/outage";
import { isAppNotification, senderAddress } from "@/lib/inbox/automated.mjs";

export type ImapConfig = {
  preset: string; email: string; password: string;
  imapHost: string; imapPort: number; smtpHost: string; smtpPort: number;
  /** Nazwa firmy pokazywana klientowi przy adresie. Dokładana przy odczycie, nie zapisywana. */
  fromName?: string;
};
/** Tyle dni wstecz szukamy przy pierwszym sprawdzeniu i po dłuższej przerwie, a tyle przy zwykłym. */
const FIRST_LOOK_DAYS = 7, USUAL_LOOK_DAYS = 3;
/** Z „Wysłanych” wystarczą dwa ostatnie dni, bo zaglądamy tam co kilka minut. */
const USUAL_SENT_DAYS = 2;
/** Najwięcej treści pobranych w jednym sprawdzeniu ponad limit zapisu (część odpadnie: wyjątki, własne powiadomienia). */
const EXTRA_FETCH = 7;
const context = (organizationId: string) => `${organizationId}:imap_mail`;
const vaultKey = () => process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "";

/** Encrypts the mailbox credentials with the server token-vault key. */
export function sealImapConfig(organizationId: string, config: ImapConfig) {
  const key = vaultKey();
  if (!isValidEncryptionKey(key)) throw new Error("token_vault_missing");
  const bundle = { access_token: "imap", token_type: "imap", scope: "imap smtp", account_email: config.email, imap: config } as unknown as OAuthTokenBundle;
  return encryptOAuthTokens(bundle, key, context(organizationId));
}

/** null: skrzynka nie jest połączona. Gdy baza nie odpowiada, rzuca OutageError. */
export async function getImapConfig(service: SupabaseClient, organizationId: string, actorUserId: string): Promise<ImapConfig | null> {
  const key = vaultKey();
  if (!isValidEncryptionKey(key)) return null;
  const { data: encrypted, error } = await service.rpc("get_inbox_provider_token_bundle", { target_organization_id: organizationId, actor_user_id: actorUserId, target_provider: "imap_mail" });
  mustReach({ error });
  if (error || typeof encrypted !== "string") return null;
  let config: ImapConfig | null;
  try { config = (decryptOAuthTokens(encrypted, key, context(organizationId)) as unknown as { imap: ImapConfig }).imap || null; }
  catch { return null; }
  if (!config) return null;
  const { data: profile } = await service.from("business_profiles").select("business_name").eq("organization_id", organizationId).maybeSingle<{ business_name: string | null }>();
  return { ...config, fromName: profile?.business_name || "" };
}

/**
 * Gmail połączony hasłem aplikacji. Zastępuje połączenie przez Google, gdy tamto wygasło albo zostało odłączone.
 * `account` to adres, na który przyszła wiadomość: odpowiadamy tylko z tego samego konta.
 */
export async function getGmailByPassword(service: SupabaseClient, organizationId: string, actorUserId: string, account?: string | null) {
  const config = await getImapConfig(service, organizationId, actorUserId);
  if (!config || config.preset !== "gmail") return null;
  return !account || account.trim().toLowerCase() === config.email ? config : null;
}

/** Wysyła maila ze skrzynki firmy: odpowiedź w wątku albo nową wiadomość (fresh). */
export const sendFromMailbox = (config: ImapConfig, message: Parameters<typeof sendSmtpReply>[1]) =>
  sendSmtpReply({ host: config.smtpHost, port: config.smtpPort, user: config.email, password: config.password, from: config.email, fromName: config.fromName }, message);

/** Pulls recent mail from the connected IMAP mailbox into the inbox and applies the channel mode. */
export async function syncImapMailbox(service: SupabaseClient, organizationId: string, actorUserId: string, options: { signal?: AbortSignal; maxNew?: number; processInline?: boolean } = {}) {
  const config = await getImapConfig(service, organizationId, actorUserId).catch(() => "down" as const);
  const exclusions = config && config !== "down" ? await loadExclusions(service, organizationId) : [];
  // Bez listy wyjątków nic nie pobieramy: mogłaby to być prywatna rozmowa.
  if (config === "down" || !exclusions) return { ok: false as const, status: 503, message: SHORT_BREAK, added: 0, processed: 0, warning: null, caseIds: [] as string[] };
  if (!config) return { ok: false as const, status: 409, message: "Połącz skrzynkę pocztową w Integracjach.", added: 0, processed: 0, warning: null as string | null, caseIds: [] as string[] };
  const maxNew = options.maxNew ?? 8;
  const { data: integration } = await service.from("organization_integrations").select("last_synced_at").eq("organization_id", organizationId).eq("provider", "imap_mail").maybeSingle<{ last_synced_at: string | null }>();
  const recent = integration?.last_synced_at && Date.now() - Date.parse(integration.last_synced_at) < 86400000;
  // Które maile już mamy. Gmail połączony wcześniej przez Google zapisał je pod tym samym numerem w kanale „gmail”.
  const pick = async (entries: ImapEntry[]) => {
    if (!entries.length) return entries;
    const { data, error } = await service.from("inbox_cases").select("source_message_id").eq("organization_id", organizationId).in("channel", ["imap_email", "gmail"])
      .in("source_message_id", entries.flatMap(entry => entry.gmailId ? [entry.id, entry.gmailId] : [entry.id]));
    if (error) throw new MailProtocolError("dedupe_unavailable", "Nie udało się sprawdzić zapisanych wiadomości.", "retryable");
    const known = new Set((data || []).map(row => row.source_message_id as string));
    return entries.filter(entry => !known.has(entry.id) && !known.has(entry.gmailId));
  };
  // Wyjątków i własnych powiadomień nie zapisujemy, więc wracałyby przy każdym sprawdzeniu i zajmowały miejsce klientom.
  const last = (from: string) => matchesExclusion(from, exclusions) || senderAddress(from) === config.email.toLowerCase();
  let messages, sent;
  try {
    ({ messages, sent } = await readImapMailbox({ host: config.imapHost, port: config.imapPort, user: config.email, password: config.password },
      { sinceDays: recent ? USUAL_LOOK_DAYS : FIRST_LOOK_DAYS, limit: 60, gmail: config.preset === "gmail", maxFetch: maxNew + EXTRA_FETCH, pick, last, sentDays: recent ? USUAL_SENT_DAYS : FIRST_LOOK_DAYS }));
  } catch (error) {
    const auth = error instanceof MailProtocolError && error.code === "auth_failed";
    if (auth) await service.from("organization_integrations").update({ connection_status: "reauthorization_required" }).eq("organization_id", organizationId).eq("provider", "imap_mail");
    return { ok: false as const, status: auth ? 401 : 502, message: auth ? "Serwer poczty odrzucił hasło. Połącz skrzynkę ponownie w Integracjach." : "Serwer poczty jest chwilowo niedostępny.", added: 0, processed: 0, warning: null, caseIds: [] as string[] };
  }
  const fresh = messages.filter(message => !matchesExclusion(message.from, exclusions) && !isAppNotification(message.body)).slice(0, maxNew);
  let caseIds: string[] = [];
  if (fresh.length) {
    const saved = await storeMail(service, fresh.map(message => ({
      organization_id: organizationId, channel: "imap_email", source_message_id: message.id, source_thread_id: message.messageId || null,
      source_account_id: config.email.slice(0, 100), sender: message.from.slice(0, 500), received_at: message.date,
      subject: message.subject, message_body: message.body, status: "new", priority: 0,
      // Machine-sent mail (auto-replies, notifications) is stored but never processed.
      last_analyzed_at: message.autoSubmitted ? new Date().toISOString() : null,
    })));
    if (!saved) return { ok: false as const, status: 503, message: "Nie udało się zapisać wiadomości w skrzynce.", added: 0, processed: 0, warning: null, caseIds: [] as string[] };
    caseIds = saved.filter(row => !row.last_analyzed_at).map(row => row.id);
    if (saved.length) await service.from("inbox_case_history").insert(saved.map(row => ({ organization_id: organizationId, case_id: row.id, actor_user_id: actorUserId, event_type: "received", details: { channel: "imap_email" } })));
  }
  // Na część z nich ktoś mógł już odpisać z telefonu.
  const answered = new Set(await closeAnsweredOutside(service, organizationId, sent));
  caseIds = caseIds.filter(id => !answered.has(id));
  // AI nie działa tu od razu: wiadomości segreguje w paczkach kolejka w harmonogramie.
  const processed = 0; const warning: string | null = null;
  const added = fresh.length ? caseIds.length : 0;
  await service.from("organization_integrations").update({ last_synced_at: new Date().toISOString() }).eq("organization_id", organizationId).eq("provider", "imap_mail");
  return { ok: true as const, status: 200, message: "", added, processed, warning, caseIds };
}
