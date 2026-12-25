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

export type SendableCase = {
  id: string; channel: string; source_message_id: string; source_thread_id: string | null;
  source_account_id: string | null; received_at: string | null; sender?: string | null; subject?: string | null;
};
export type SendResult =
  | { ok: true; provider: string; account?: string; messageId?: string; threadId?: string }
  | { ok: false; status: number; message: string; outcome: "permanent" | "unknown" | "retryable"; code: string };

const WINDOW_24H = 24 * 60 * 60 * 1000;
const fail = (status: number, message: string, code: string, outcome: "permanent" | "unknown" | "retryable" = "permanent"): SendResult => ({ ok: false, status, message, code, outcome });

/**
 * Sends a reply for an inbox case through the channel provider. Used both by
 * the human "approve and send" action and by automatic mode. The caller is
 * responsible for authorisation (owner/admin of the organisation) and for
 * recording the result on the case.
 */
export async function sendInboxReply(service: SupabaseClient, organizationId: string, actorUserId: string, item: SendableCase, body: string): Promise<SendResult> {
  const text = body.trim();
  if (isAutomatedSender(item.sender)) return fail(409, "To automatyczna wiadomość — nadawca nie odbiera odpowiedzi. Oznacz ją jako załatwioną.", "automated_sender");
  if (!text) return fail(400, "Odpowiedź jest pusta.", "empty_reply");
  try {
    if (item.channel === "gmail") {
      const access = await getGmailAutomationAccess(organizationId, actorUserId);
      if (!access.ok) {
        // To samo konto połączone hasłem aplikacji: rozmowy zapisane wcześniej przez Google dalej działają.
        const config = await getGmailByPassword(service, organizationId, actorUserId, item.source_account_id);
        if (!config) return fail(409, "Gmail nie jest połączony lub wymaga ponownej autoryzacji w Integracjach.", access.code);
        const thread = await findGmailThread({ host: config.imapHost, port: config.imapPort, user: config.email, password: config.password }, item.source_message_id).catch(() => null);
        await sendFromMailbox(config, { to: senderAddress(item.sender), subject: item.subject || "", inReplyTo: thread?.messageId, references: thread?.references, body: text });
        return { ok: true, provider: "imap_mail" };
      }
      const original = await getGmailMessage(access.accessToken, item.source_message_id, { own: access.email });
      await sendGmailReply(access.accessToken, original, text);
      return { ok: true, provider: "google_gmail" };
    }
    if (item.channel === "other_email") {
      const access = await getOutlookAccessForOrganization(organizationId, actorUserId);
      if (!access.ok) return fail(access.status, access.message, "outlook_unavailable");
      await sendOutlookReply(access.accessToken, item.source_message_id, text);
      return { ok: true, provider: "microsoft_outlook" };
    }
    if (item.channel === "imap_email") {
      const config = await getImapConfig(service, organizationId, actorUserId);
      if (!config) return fail(409, "Skrzynka pocztowa nie jest połączona. Połącz ją w Integracjach.", "imap_not_connected");
      await sendFromMailbox(config, { to: senderAddress(item.sender), subject: item.subject || "", inReplyTo: item.source_thread_id, body: text });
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
    const { data: encrypted } = await service.rpc("get_meta_token_bundle", { target_organization_id: organizationId, actor_user_id: actorUserId });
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
      const { data: latest } = await service.from("inbox_cases").select("received_at").eq("organization_id", organizationId).eq("channel", item.channel)
        .eq("source_thread_id", item.source_thread_id || "").order("received_at", { ascending: false }).limit(1).maybeSingle();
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
    return fail(502, "Nie udało się wysłać odpowiedzi.", "provider_error");
  }
}

/** True when the customer's last WhatsApp message is older than 24 hours (or there is none). */
export async function whatsAppWindowClosed(service: SupabaseClient, organizationId: string, phoneDigits: string) {
  if (!phoneDigits) return true;
  const { data: latest } = await service.from("inbox_cases").select("received_at").eq("organization_id", organizationId).eq("channel", "whatsapp")
    .eq("source_thread_id", phoneDigits).order("received_at", { ascending: false }).limit(1).maybeSingle();
  return !latest?.received_at || Date.now() - Date.parse(latest.received_at) > WINDOW_24H;
}

/** Records the outcome of a send attempt on the case and in its history. */
export async function recordInboxSend(service: SupabaseClient, organizationId: string, actorUserId: string | null, caseId: string, body: string, result: SendResult, automated: boolean) {
  const now = new Date().toISOString();
  if (result.ok) {
    await service.from("inbox_cases").update({ reply_draft: body, reply_status: "sent", status: "resolved", last_error_code: null, updated_at: now }).eq("organization_id", organizationId).eq("id", caseId);
    await service.from("inbox_case_history").insert({ organization_id: organizationId, case_id: caseId, actor_user_id: actorUserId, event_type: "reply_sent", details: { provider: result.provider, automated, human_approved: !automated } });
    // Wiadomość już wyszła: błąd przy porządkowaniu starszych pytań nie może wyglądać jak nieudana wysyłka.
    await closeAnswered(service, organizationId, actorUserId, caseId, automated).catch(() => console.error("Inbox thread close failed", { caseId }));
  } else {
    await service.from("inbox_cases").update({ reply_status: result.outcome === "unknown" ? "unknown" : "failed", last_error_code: result.code.slice(0, 80), updated_at: now }).eq("organization_id", organizationId).eq("id", caseId);
    await service.from("inbox_case_history").insert({ organization_id: organizationId, case_id: caseId, actor_user_id: actorUserId, event_type: "reply_failed", details: { outcome: result.outcome, error_code: result.code, automated } });
  }
}
