import { MAX_SENDER, senderAddress } from "../inbox/automated.mjs";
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

const MESSAGE_FIELDS = "id,conversationId,from,subject,receivedDateTime,bodyPreview,body,isRead";
const usable = item => typeof item?.id === "string" && item.id.length <= 500;
const readMessage = item => ({
  id: item.id, threadId: typeof item.conversationId === "string" ? item.conversationId : "",
  from: cleanText(person(item.from?.emailAddress), MAX_SENDER),
  subject: cleanText(item.subject || "(bez tematu)", 500), date: typeof item.receivedDateTime === "string" ? item.receivedDateTime : "",
  body: cleanText(readableText(item.body?.contentType === "text" ? item.body.content : htmlToText(item.body?.content || item.bodyPreview)), 20000),
  unread: item.isRead === false,
});

export async function listOutlookMessages(accessToken, { fetchImpl = fetch, top = 30 } = {}) {
  const limit = Math.max(1, Math.min(50, Math.trunc(top)));
  const query = new URLSearchParams({ "$top": String(limit), "$orderby": "receivedDateTime desc", "$select": MESSAGE_FIELDS });
  const result = await request(`/me/mailFolders/inbox/messages?${query}`, accessToken, { fetchImpl });
  return (Array.isArray(result?.value) ? result.value : []).filter(usable).map(readMessage);
}

/** Treść jednej wiadomości. null: już jej nie ma. */
export async function getOutlookMessage(accessToken, messageId, { fetchImpl = fetch } = {}) {
  if (!usable({ id: messageId }) || /[\r\n\0]/.test(messageId)) return null;
  try { return readMessage(await request(`/me/messages/${encodeURIComponent(messageId)}?${new URLSearchParams({ "$select": MESSAGE_FIELDS })}`, accessToken, { fetchImpl })); }
  catch (error) { if (error?.code === "provider_rejected") return null; throw error; }
}

const time = value => { const at = Date.parse(value || ""); return Number.isFinite(at) ? new Date(at).toISOString() : null; };
const sinceDate = days => new Date(Date.now() - days * 86400000).toISOString();

/** Maile wysłane z tego konta: do kogo, kiedy i w którym wątku. Bez treści i tematów. */
export async function listOutlookSent(accessToken, { sinceDays = 3, limit = 100, fetchImpl = fetch } = {}) {
  const query = new URLSearchParams({ "$top": String(limit), "$filter": `sentDateTime ge ${sinceDate(sinceDays)}`, "$orderby": "sentDateTime desc", "$select": "conversationId,toRecipients,ccRecipients,bccRecipients,sentDateTime" });
  const result = await request(`/me/mailFolders/sentitems/messages?${query}`, accessToken, { fetchImpl });
  return (Array.isArray(result?.value) ? result.value : []).map(item => ({
    at: time(item.sentDateTime), thread: typeof item.conversationId === "string" ? item.conversationId : "", references: [],
    to: [...new Set([item.toRecipients, item.ccRecipients, item.bccRecipients].flat().map(entry => senderAddress(entry?.emailAddress?.address)).filter(Boolean))],
  }));
}

/** Nagłówek List-Unsubscribe pod nazwą, pod którą trzyma go Outlook. Po nim poznajemy newslettery. */
const UNSUBSCRIBE = "singleValueExtendedProperties($filter=id eq 'String 0x1045')";

/** Przegląd skrzynki z ostatnich dni, w tej samej postaci co z IMAP (mail-protocols.mjs). */
export async function scanOutlookMailbox(accessToken, { sinceDays = 30, limit = 250, fetchImpl = fetch } = {}) {
  const query = new URLSearchParams({ "$top": String(limit), "$filter": `receivedDateTime ge ${sinceDate(sinceDays)}`, "$orderby": "receivedDateTime desc", "$select": "id,conversationId,from,internetMessageId,receivedDateTime", "$expand": UNSUBSCRIBE });
  const result = await request(`/me/mailFolders/inbox/messages?${query}`, accessToken, { fetchImpl });
  const inbox = (Array.isArray(result?.value) ? result.value : []).filter(usable).map(item => ({
    uid: 0, id: item.id, gmailId: "", thread: typeof item.conversationId === "string" ? item.conversationId : "", at: time(item.receivedDateTime),
    from: cleanText(person(item.from?.emailAddress), MAX_SENDER), messageId: cleanText(item.internetMessageId, 500), machine: Boolean(item.singleValueExtendedProperties?.[0]?.value), answered: false,
  }));
  const sent = await listOutlookSent(accessToken, { sinceDays, limit, fetchImpl });
  const oldest = list => list.length >= limit ? list.map(item => item.at).filter(Boolean).sort()[0] || null : null;
  return { inbox, sent, since: [oldest(inbox), oldest(sent)].filter(Boolean).sort().pop() || null };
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
