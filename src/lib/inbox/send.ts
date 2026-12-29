import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptOAuthTokens } from "@/lib/integrations/token-vault.mjs";
import { sendMetaPrivateText, replyMetaComment, sendWhatsAppText, MetaGraphError } from "@/lib/integrations/meta-graph.mjs";
import { getWhatsAppConfig, graphVersion } from "@/lib/integrations/whatsapp-server";
import { sendOutlookReply, MicrosoftGraphError } from "@/lib/integrations/microsoft-graph.mjs";
import { getGmailMessage, sendGmailReply, GmailApiError } from "@/lib/integrations/gmail-api.mjs";
import { getGmailAutomationAccess } from "@/lib/integrations/gmail-server";
import { getOutlookAccessForOrganization } from "@/lib/integrations/outlook-server";
import { getGmailByPassword, getImapConfig, sendFromMailbox } from "@/lib/integrations/imap-server";
import { findGmailThread, MailProtocolError } from "@/lib/integrations/mail-protocols.mjs";
import { isAutomatedSender, senderAddress } from "@/lib/inbox/automated.mjs";
import { closeAnswered } from "@/lib/inbox/thread";
import { isTemporary } from "@/lib/inbox/scheduled-status.mjs";
import { mustReach, OutageError, SHORT_BREAK } from "@/lib/outage";

export type SendableCase = {
  id: string; channel: string; source_message_id: string; source_thread_id: string | null;
  source_account_id: string | null; received_at: string | null; sender?: string | null; subject?: string | null;
};
export type SendResult =
  | { ok: true; provider: string; account?: string; messageId?: string; threadId?: string }
  | { ok: false; status: number; message: string; outcome: "permanent" | "unknown" | "retryable"; code: string };

const WINDOW_24H = 24 * 60 * 60 * 1000;
/** Wysyłka trwa najwyżej kilkadziesiąt sekund. Starsza blokada to ślad po przerwanym procesie. */
const SEND_LOCK_MS = 10 * 60 * 1000;
/** Nic nie wyszło, bo na tę wiadomość ktoś już odpisał albo właśnie odpisuje. */
export const ANSWERED_CODES = new Set(["already_answered", "send_in_progress"]);
const fail = (status: number, message: string, code: string, outcome: "permanent" | "unknown" | "retryable" = "permanent"): SendResult => ({ ok: false, status, message, code, outcome });
/** Nic jeszcze nie wyszło, bo baza albo dostawca chwilowo nie odpowiada. Taką wiadomość wolno spokojnie wysłać jeszcze raz. */
export const shortBreak = (code = "database_unavailable") => fail(503, SHORT_BREAK, code, "retryable");

/**
 * reply: odpowiedź człowieka na wiadomość, na którą nikt jeszcze nie odpisał.
 * auto: odpowiedź automatu. Szkic musi nadal czekać, a AI nie może być wstrzymane w tej rozmowie.
 * again: następna wiadomość w sprawie, na którą firma już odpisała (oferta, przypomnienie o ofercie).
 */
export type SendKind = "reply" | "auto" | "again";

/** Zajmuje wiadomość na czas wysyłki. To jeden zapis w bazie, więc z dwóch wywołań naraz wiersz dostanie tylko jedno. */
async function claimSend(service: SupabaseClient, organizationId: string, caseId: string, kind: SendKind): Promise<SendResult | null> {
  const now = Date.now();
  let query = service.from("inbox_cases").update({ send_lock_at: new Date(now).toISOString() }).eq("organization_id", organizationId).eq("id", caseId)
    .or(`send_lock_at.is.null,send_lock_at.lt.${new Date(now - SEND_LOCK_MS).toISOString()}`);
  if (kind === "reply") query = query.neq("reply_status", "sent");
  if (kind === "auto") query = query.eq("reply_status", "suggested").eq("ai_paused", false);
  const { data, error } = await query.select("id");
  if (error) return fail(503, "Nie udało się sprawdzić, czy ktoś już odpisał. Spróbuj ponownie za chwilę.", "database_unavailable", "retryable");
  if (data?.length) return null;
  const { data: item } = await service.from("inbox_cases").select("reply_status").eq("organization_id", organizationId).eq("id", caseId).maybeSingle();
  return item?.reply_status === "sent" && kind !== "again" ? fail(409, "Na tę wiadomość już odpowiedziano.", "already_answered")
    : fail(409, "Ta odpowiedź właśnie się wysyła. Odśwież skrzynkę za chwilę.", "send_in_progress", "retryable");
}

/**
 * Jedyna droga wysyłki odpowiedzi: zajmuje wiadomość, wysyła i zapisuje wynik. Dzięki temu dwa kliknięcia, druga osoba z firmy
 * albo automat nie wyślą klientowi drugiej odpowiedzi. Uprawnienia sprawdza ten, kto wywołuje.
 */
export async function replyToCase(service: SupabaseClient, organizationId: string, actorUserId: string | null, item: SendableCase, body: string,
  { kind = "reply", record = true, send = sendInboxReply }: { kind?: SendKind; /** false: wynik zapisuje oferta, nie sprawa. */ record?: boolean; send?: typeof sendInboxReply } = {}): Promise<SendResult> {
  const taken = await claimSend(service, organizationId, item.id, kind);
  if (taken) return taken;
  const result = await send(service, organizationId, actorUserId || "", item, body, kind === "auto" ? "reply" : "");
  if (record) await recordInboxSend(service, organizationId, actorUserId, item.id, body, result, kind);
  else await service.from("inbox_cases").update({ send_lock_at: null }).eq("organization_id", organizationId).eq("id", item.id);
  return result;
}

/** Wysyła przez dostawcę kanału. Bez blokady i bez zapisu wyniku: te robi replyToCase. `auto` oznacza maila wysłanego bez człowieka. */
async function sendInboxReply(service: SupabaseClient, organizationId: string, actorUserId: string, item: SendableCase, body: string, auto: "" | "reply" = ""): Promise<SendResult> {
  const text = body.trim();
  if (isAutomatedSender(item.sender)) return fail(409, "To automatyczna wiadomość — nadawca nie odbiera odpowiedzi. Oznacz ją jako załatwioną.", "automated_sender");
  if (!text) return fail(400, "Odpowiedź jest pusta.", "empty_reply");
  try {
    if (item.channel === "gmail") {
      const access = await getGmailAutomationAccess(organizationId, actorUserId);
      if (!access.ok) {
        if (isTemporary(access.code)) return shortBreak(access.code);
        // To samo konto połączone hasłem aplikacji: rozmowy zapisane wcześniej przez Google dalej działają.
        const config = await getGmailByPassword(service, organizationId, actorUserId, item.source_account_id);
        if (!config) return fail(409, "Gmail nie jest połączony lub wymaga ponownej autoryzacji w Integracjach.", access.code);
        const thread = await findGmailThread({ host: config.imapHost, port: config.imapPort, user: config.email, password: config.password }, item.source_message_id).catch(() => null);
        await sendFromMailbox(config, { to: senderAddress(item.sender), subject: item.subject || "", inReplyTo: thread?.messageId, references: thread?.references, body: text, auto });
        return { ok: true, provider: "imap_mail" };
      }
      const original = await getGmailMessage(access.accessToken, item.source_message_id, { own: access.email });
      await sendGmailReply(access.accessToken, original, text, { auto });
      return { ok: true, provider: "google_gmail" };
    }
    if (item.channel === "other_email") {
      const access = await getOutlookAccessForOrganization(organizationId, actorUserId);
      if (!access.ok) return access.status >= 500 ? shortBreak("provider_unavailable") : fail(access.status, access.message, "outlook_unavailable");
      await sendOutlookReply(access.accessToken, item.source_message_id, text);
      return { ok: true, provider: "microsoft_outlook" };
    }
    if (item.channel === "imap_email") {
      const config = await getImapConfig(service, organizationId, actorUserId);
      if (!config) return fail(409, "Skrzynka pocztowa nie jest połączona. Połącz ją w Integracjach.", "imap_not_connected");
      await sendFromMailbox(config, { to: senderAddress(item.sender), subject: item.subject || "", inReplyTo: item.source_thread_id, body: text, auto });
      return { ok: true, provider: "imap_mail" };
    }
    if (item.channel === "whatsapp") {
      const config = await getWhatsAppConfig(service, organizationId, actorUserId);
      if (!config) return fail(409, "WhatsApp nie jest połączony. Połącz numer w Integracjach.", "whatsapp_not_connected");
      const to = String(item.source_thread_id || "").replace(/\D/g, "");
      const closed = await whatsAppWindowClosed(service, organizationId, to);
      if (closed) return fail(409, "Minęły 24 godziny od ostatniej wiadomości klienta. WhatsApp pozwala wtedy pisać tylko zatwierdzonymi szablonami — odpisz klientowi z telefonu.", "messaging_window_closed");
      await sendWhatsAppText({ phoneNumberId: config.phoneNumberId, accessToken: config.accessToken, to, message: text }, { version: graphVersion() });
      return { ok: true, provider: "whatsapp" };
    }
    if (!["messenger", "instagram_dm", "facebook_comments", "instagram_comments"].includes(item.channel)) return fail(501, "Wysyłka dla tego kanału nie jest obsługiwana.", "channel_not_supported");

    const key = process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "";
    if (!key) return fail(503, "Brakuje serwerowego sejfu tokenów.", "token_vault_missing");
    const bundle = await service.rpc("get_meta_token_bundle", { target_organization_id: organizationId, actor_user_id: actorUserId }), encrypted = bundle.data;
    mustReach(bundle);
    if (typeof encrypted !== "string") return fail(409, "Brak połączenia Meta. Połącz konto w Integracjach.", "meta_not_connected");
    const tokens = decryptOAuthTokens(encrypted, key, `${organizationId}:meta`);
    const scopes = new Set(String(tokens.scope || "").split(/\s+/));
    if (item.channel === "messenger" && !scopes.has("pages_messaging")) return fail(403, "Połącz Meta ponownie i przyznaj uprawnienie pages_messaging.", "scope_missing");
    if (item.channel === "instagram_dm" && !["instagram_manage_messages", "instagram_manage_messaging"].some(scope => scopes.has(scope))) return fail(403, "Połącz Meta ponownie i przyznaj uprawnienie instagram_manage_messages.", "scope_missing");
    if (item.channel === "facebook_comments" && !scopes.has("pages_manage_engagement")) return fail(403, "Połącz Meta ponownie i przyznaj uprawnienie pages_manage_engagement.", "scope_missing");
    if (item.channel === "instagram_comments" && !scopes.has("instagram_manage_comments")) return fail(403, "Połącz Meta ponownie i przyznaj uprawnienie instagram_manage_comments.", "scope_missing");
    const sourceAccountId = item.source_account_id || "";
    const page = (tokens.pages || []).find(candidate => candidate.id === sourceAccountId || candidate.instagramAccount?.id === sourceAccountId);
    if (!page?.accessToken) return fail(409, "Nie znaleziono strony lub konta przypisanego do tej wiadomości.", "page_token_missing");
    if (item.channel.endsWith("comments") && !page.tasks.includes("MODERATE")) return fail(403, "Konto Meta musi mieć zadanie MODERATE dla tej strony, aby odpowiadać na komentarze.", "moderate_task_missing");
    const version = process.env.META_GRAPH_API_VERSION?.trim() || "v27.0";
    if (item.channel === "messenger" || item.channel === "instagram_dm") {
      const { data: latest, error } = await service.from("inbox_cases").select("received_at").eq("organization_id", organizationId).eq("channel", item.channel)
        .eq("source_thread_id", item.source_thread_id || "").order("received_at", { ascending: false }).limit(1).maybeSingle();
      mustReach({ error });
      if (!latest?.received_at || Date.now() - Date.parse(latest.received_at) > WINDOW_24H) return fail(409, "Minęło 24 godziny od ostatniej wiadomości klienta — Meta nie pozwala już odpowiedzieć zwykłą wiadomością.", "messaging_window_closed");
      const recipientId = String(item.source_thread_id || "").split("_")[0] || "";
      await sendMetaPrivateText({ pageId: page.id, recipientId, pageAccessToken: page.accessToken, message: text }, { version });
    } else {
      await replyMetaComment({ commentId: item.source_message_id, pageAccessToken: page.accessToken, message: text }, { version });
    }
    return { ok: true, provider: "meta" };
  } catch (error) {
    if (error instanceof MetaGraphError || error instanceof MicrosoftGraphError || error instanceof GmailApiError || error instanceof MailProtocolError) {
      return fail(error.status || 502, error.outcome === "unknown" ? "Dostawca nie potwierdził wysyłki. Sprawdź rozmowę u dostawcy przed ponowieniem." : "Dostawca odrzucił odpowiedź.", error.code, error.outcome as "permanent" | "unknown" | "retryable");
    }
    if (error instanceof OutageError) return shortBreak();
    return fail(502, "Nie udało się wysłać odpowiedzi.", "provider_error");
  }
}

/** True when the customer's last WhatsApp message is older than 24 hours (or there is none). Rzuca OutageError, gdy nie da się tego sprawdzić. */
export async function whatsAppWindowClosed(service: SupabaseClient, organizationId: string, phoneDigits: string) {
  if (!phoneDigits) return true;
  const { data: latest, error } = await service.from("inbox_cases").select("received_at").eq("organization_id", organizationId).eq("channel", "whatsapp")
    .eq("source_thread_id", phoneDigits).order("received_at", { ascending: false }).limit(1).maybeSingle();
  mustReach({ error });
  return !latest?.received_at || Date.now() - Date.parse(latest.received_at) > WINDOW_24H;
}

/** Zapisuje wynik wysyłki w sprawie i w jej historii, a przy tym zdejmuje blokadę. */
async function recordInboxSend(service: SupabaseClient, organizationId: string, actorUserId: string | null, caseId: string, body: string, result: SendResult, kind: SendKind) {
  const now = new Date().toISOString(), automated = kind === "auto";
  if (result.ok) {
    // Wiadomość już wyszła. Bez tego zapisu wyglądałaby na niewysłaną i ktoś wysłałby ją drugi raz, więc próbujemy kilka razy.
    for (const wait of [0, 500, 2000]) {
      if (wait) await new Promise(resolve => setTimeout(resolve, wait));
      const { error } = await service.from("inbox_cases").update({ reply_draft: body, reply_status: "sent", status: "resolved", last_error_code: null, send_lock_at: null, updated_at: now,
        // Oferta z cennika to nie poprawiony szkic AI, więc nie tworzy z nim pary.
        ...(kind === "again" ? { ai_draft: null } : {}) }).eq("organization_id", organizationId).eq("id", caseId);
      if (!error) break;
      console.error("Sent reply not recorded", { caseId, code: error.code || "network" });
    }
    await service.from("inbox_case_history").insert({ organization_id: organizationId, case_id: caseId, actor_user_id: actorUserId, event_type: "reply_sent", details: { provider: result.provider, automated, human_approved: !automated } });
    // Wiadomość już wyszła: błąd przy porządkowaniu starszych pytań nie może wyglądać jak nieudana wysyłka.
    await closeAnswered(service, organizationId, actorUserId, caseId, automated).catch(() => console.error("Inbox thread close failed", { caseId }));
  } else {
    const update = (values: Record<string, unknown>) => service.from("inbox_cases").update(values).eq("organization_id", organizationId).eq("id", caseId);
    // Klient dostał już wcześniejszą odpowiedź, a nie wyszła tylko oferta albo przypomnienie. Sprawa zostaje „wysłana”: inaczej automat albo ktoś z firmy odpisałby drugi raz.
    await update({ send_lock_at: null }).eq("reply_status", "sent");
    await update({ reply_status: result.outcome === "unknown" ? "unknown" : "failed", last_error_code: result.code.slice(0, 80), send_lock_at: null, updated_at: now }).neq("reply_status", "sent");
    await service.from("inbox_case_history").insert({ organization_id: organizationId, case_id: caseId, actor_user_id: actorUserId, event_type: "reply_failed", details: { outcome: result.outcome, error_code: result.code, automated } });
  }
}
