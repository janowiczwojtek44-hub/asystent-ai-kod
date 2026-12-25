import { MAX_SENDER } from "../inbox/automated.mjs";
import { cleanText, htmlToText } from "../inbox/mail-text.mjs";
import { readableText } from "../inbox/readable.mjs";

const GRAPH_ROOT = "https://graph.microsoft.com/v1.0";

export class MicrosoftGraphError extends Error {
  constructor(code, message, status = 502, outcome = "permanent") { super(message); this.name = "MicrosoftGraphError"; this.code = code; this.status = status; this.outcome = outcome; }
}

async function request(path, accessToken, { fetchImpl = fetch, method = "GET", body } = {}) {
  if (typeof accessToken !== "string" || accessToken.length < 20 || accessToken.length > 8192) throw new MicrosoftGraphError("reauthorization_required", "Microsoft authorization is missing.", 401);
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.includes("..")) throw new MicrosoftGraphError("invalid_request", "Invalid Microsoft Graph path.", 400);
  let response;
  try {
    response = await fetchImpl(`${GRAPH_ROOT}${path}`, { method, headers: { Authorization: `Bearer ${accessToken}`, ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), cache: "no-store", signal: AbortSignal.timeout(15000) });
  } catch { throw new MicrosoftGraphError("network_error", "Microsoft Graph did not return a response.", 502, method === "POST" ? "unknown" : "retryable"); }
  if (response.status === 401) throw new MicrosoftGraphError("reauthorization_required", "Microsoft authorization must be renewed.", 401);
  if (response.status === 403) throw new MicrosoftGraphError("permission_denied", "Microsoft denied the requested mail permission.", 403);
  if (response.status === 429) throw new MicrosoftGraphError("provider_rate_limited", "Microsoft Graph rate limit reached.", 429, "retryable");
  if (method === "POST" && response.status === 202) return { accepted: true };
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status >= 500 && method === "POST") throw new MicrosoftGraphError("provider_outcome_unknown", "Microsoft Graph returned an uncertain result.", 502, "unknown");
    if (response.status >= 500) throw new MicrosoftGraphError("provider_unavailable", "Microsoft Graph is temporarily unavailable.", 503, "retryable");
    throw new MicrosoftGraphError("provider_rejected", "Microsoft Graph rejected the request.", 400);
  }
  return payload;
}

/** „Imię <adres>”, tak samo jak w innych skrzynkach. Bez adresu nie działały wyjątki ani rozpoznawanie powiadomień. */
const person = from => from?.name && from.address && from.name !== from.address ? `${from.name} <${from.address}>` : from?.address || from?.name;

export async function listOutlookMessages(accessToken, { fetchImpl = fetch, top = 30 } = {}) {
  const limit = Math.max(1, Math.min(50, Math.trunc(top)));
  const query = new URLSearchParams({ "$top": String(limit), "$orderby": "receivedDateTime desc", "$select": "id,conversationId,from,subject,receivedDateTime,bodyPreview,body,isRead" });
  const result = await request(`/me/mailFolders/inbox/messages?${query}`, accessToken, { fetchImpl });
  return (Array.isArray(result?.value) ? result.value : []).filter(item => typeof item.id === "string" && item.id.length <= 500).map(item => ({
    id: item.id, threadId: typeof item.conversationId === "string" ? item.conversationId : "",
    from: cleanText(person(item.from?.emailAddress), MAX_SENDER),
    subject: cleanText(item.subject || "(bez tematu)", 500), date: typeof item.receivedDateTime === "string" ? item.receivedDateTime : "",
    body: cleanText(readableText(item.body?.contentType === "text" ? item.body.content : htmlToText(item.body?.content || item.bodyPreview)), 20000),
    unread: item.isRead === false,
  }));
}

export async function sendOutlookReply(accessToken, messageId, body, { fetchImpl = fetch } = {}) {
  if (typeof messageId !== "string" || !messageId || messageId.length > 500 || /[\r\n\0]/.test(messageId) || typeof body !== "string" || !body.trim() || body.length > 10000) {
    throw new MicrosoftGraphError("invalid_reply", "Invalid Outlook reply.", 400);
  }
  await request(`/me/messages/${encodeURIComponent(messageId)}/reply`, accessToken, { fetchImpl, method: "POST", body: { comment: body.trim() } });
  return { accepted: true };
}

/** Sends a new e-mail (not a reply) from the connected Outlook account. */
export async function sendOutlookMessage(accessToken, { to, subject, body }, { fetchImpl = fetch } = {}) {
  const recipient = String(to || "").trim();
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(recipient) || typeof body !== "string" || !body.trim() || body.length > 10000) {
    throw new MicrosoftGraphError("invalid_message", "Invalid Outlook message.", 400);
  }
  await request("/me/sendMail", accessToken, { fetchImpl, method: "POST", body: {
    message: { subject: String(subject || "").slice(0, 300), body: { contentType: "Text", content: body.trim() }, toRecipients: [{ emailAddress: { address: recipient } }] },
    saveToSentItems: true,
  } });
  return { accepted: true };
}
