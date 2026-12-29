import { addressParser } from "postal-mime";
import { clientSender, MAX_SENDER, senderAddress } from "../inbox/automated.mjs";
import { cleanText, htmlToText } from "../inbox/mail-text.mjs";
import { readableText } from "../inbox/readable.mjs";
import { isGoogleRateLimit } from "./google-limits.mjs";

const API_ROOT = "https://gmail.googleapis.com/gmail/v1/users/me";
/** Wiele zapytań w jednym. Google zaleca najwyżej 50 naraz. */
const BATCH_URL = "https://gmail.googleapis.com/batch/gmail/v1", BATCH_SIZE = 50;

export class GmailApiError extends Error {
  constructor(code, message, status = 502, outcome = "permanent") {
    super(message);
    this.name = "GmailApiError";
    this.code = code;
    this.status = status;
    this.outcome = outcome;
  }
}

function validId(id) {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(id);
}

async function gmailRequest(path, accessToken, { fetchImpl = fetch, method = "GET", body } = {}) {
  if (typeof accessToken !== "string" || accessToken.length < 20 || accessToken.length > 4096) {
    throw new GmailApiError("reauthorization_required", "Google authorization is missing.", 401);
  }
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("..")) throw new GmailApiError("invalid_request", "Invalid Gmail API path.", 500);
  let response;
  try {
    response = await fetchImpl(`${API_ROOT}${path}`, {
      method,
      headers: { authorization: `Bearer ${accessToken}`, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new GmailApiError("provider_outcome_unknown", "Gmail did not return a response.", 502, method === "POST" ? "unknown" : "retryable");
  }
  const result = await response.json().catch(() => null);
  if (response.status === 401) throw new GmailApiError("reauthorization_required", "Google authorization expired.", 401);
  if (response.status === 403 && isGoogleRateLimit(result)) throw new GmailApiError("provider_retryable_error", "Gmail rate limit reached.", 429, "retryable");
  if (response.status === 403) throw new GmailApiError("permission_denied", "Google denied the Gmail request.", 403);
  if (response.status === 429) throw new GmailApiError("provider_retryable_error", "Gmail rate limit reached.", 429, "retryable");
  if (!response.ok) {
    if (response.status >= 500 && method === "POST") throw new GmailApiError("provider_outcome_unknown", "Gmail returned an uncertain send result.", 502, "unknown");
    if (response.status >= 500) throw new GmailApiError("provider_retryable_error", "Gmail is temporarily unavailable.", 503, "retryable");
    throw new GmailApiError("provider_rejected", "Gmail rejected the request.", 400);
  }
  return result;
}

function headerValue(payload, name) {
  const header = payload?.payload?.headers?.find(item => String(item.name || "").toLowerCase() === name.toLowerCase());
  return typeof header?.value === "string" ? header.value.slice(0, 2000) : "";
}

const isBulk = message => Boolean(headerValue(message, "List-Unsubscribe") || headerValue(message, "List-Id") || /bulk|list|junk/i.test(headerValue(message, "Precedence")));

function collectText(part, preferPlain = true) {
  if (!part || typeof part !== "object") return "";
  const mime = String(part.mimeType || "").toLowerCase();
  const data = part.body?.data;
  if (typeof data === "string" && ((preferPlain && mime === "text/plain") || (!preferPlain && mime === "text/html"))) {
    return Buffer.from(data, "base64url").toString("utf8");
  }
  for (const child of Array.isArray(part.parts) ? part.parts : []) {
    const text = collectText(child, preferPlain);
    if (text) return text;
  }
  return "";
}

function plainText(value, max = 12000) {
  return cleanText(readableText(value), max);
}

/**
 * Same as a list, but only message ids — one request per page, no per-message details.
 * Returns ids newest first and whether Gmail had more pages than we read.
 */
export async function listGmailMessageIds(accessToken, { query = "in:inbox", maxPages = 5, pageSize = 50, fetchImpl = fetch } = {}) {
  const ids = [];
  let pageToken = "";
  let pages = 0;
  do {
    const params = new URLSearchParams({ q: query.slice(0, 300), maxResults: String(pageSize) });
    if (pageToken) params.set("pageToken", pageToken);
    const result = await gmailRequest(`/messages?${params}`, accessToken, { fetchImpl });
    for (const item of Array.isArray(result?.messages) ? result.messages : []) if (validId(item?.id)) ids.push(item.id);
    pageToken = typeof result?.nextPageToken === "string" ? result.nextPageToken : "";
    pages++;
  } while (pageToken && pages < Math.max(1, Math.min(10, maxPages)));
  return { ids: [...new Set(ids)], truncated: Boolean(pageToken) };
}

/** Lista { id, threadId } (jedna strona) — np. do szukania zwrotek po wątku. */
export async function listGmailMessageRefs(accessToken, { query = "in:inbox", maxResults = 20, fetchImpl = fetch } = {}) {
  const params = new URLSearchParams({ q: query.slice(0, 300), maxResults: String(Math.max(1, Math.min(500, Math.trunc(maxResults)))) });
  const result = await gmailRequest(`/messages?${params}`, accessToken, { fetchImpl });
  return (Array.isArray(result?.messages) ? result.messages : []).filter(item => validId(item?.id) && validId(item?.threadId)).map(item => ({ id: item.id, threadId: item.threadId }));
}

/** Nagłówki wielu wiadomości kilkoma zapytaniami. Skasowane w międzyczasie pomijamy. Czego Google nie podał nawet za drugim razem, zgłaszamy jako przerwę. */
async function gmailHeaders(accessToken, ids, names, { fetchImpl = fetch, pauseMs = 1000 } = {}) {
  const found = new Map();
  const query = `format=metadata&fields=id,threadId,internalDate,payload/headers&${names.map(name => `metadataHeaders=${name}`).join("&")}`;
  let left = ids.filter(validId);
  for (let round = 0; left.length && round < 2; round++) {
    if (round) await new Promise(resolve => setTimeout(resolve, pauseMs));
    const again = [];
    for (let from = 0; from < left.length; from += BATCH_SIZE) {
      const part = left.slice(from, from + BATCH_SIZE), boundary = "asystent_batch";
      const body = `${part.map((id, index) => `--${boundary}\r\nContent-Type: application/http\r\nContent-ID: <m${index}>\r\n\r\nGET /gmail/v1/users/me/messages/${id}?${query}\r\n\r\n`).join("")}--${boundary}--\r\n`;
      let text = "";
      try {
        const response = await fetchImpl(BATCH_URL, { method: "POST", headers: { authorization: `Bearer ${accessToken}`, "content-type": `multipart/mixed; boundary=${boundary}` }, body, cache: "no-store", signal: AbortSignal.timeout(20000) });
        if (response.ok) text = await response.text();
      } catch { /* bez odpowiedzi: cała paczka wraca do drugiej rundy */ }
      const answers = new Map([...text.matchAll(/Content-ID: <response-m(\d+)>[\s\S]*?HTTP\/[\d.]+ (\d{3})[\s\S]*?\r?\n\r?\n([\s\S]*?)(?=\r?\n--|$)/gi)].map(([, index, status, json]) => [Number(index), { status: Number(status), json }]));
      for (const [index, id] of part.entries()) {
        const answer = answers.get(index);
        if (answer?.status === 401) throw new GmailApiError("reauthorization_required", "Google authorization expired.", 401);
        if (answer?.status === 404) continue;
        let message = null;
        if (answer?.status === 200) try { message = JSON.parse(answer.json); } catch { /* ucięta odpowiedź: spróbujemy jeszcze raz */ }
        if (message?.id === id) found.set(id, message); else again.push(id);
      }
    }
    left = again;
  }
  if (left.length) throw new GmailApiError("provider_retryable_error", "Gmail did not return every message.", 503, "retryable");
  return found;
}

const moment = message => { const at = Number(message?.internalDate); return at > 0 ? new Date(at).toISOString() : null; };
const isAutomatic = message => { const value = headerValue(message, "Auto-Submitted").trim(); return Boolean(value) && !/^no\b/i.test(value); };

/** `full`: strona wyników była pełna, więc starszych maili nie widzieliśmy. */
async function readSent(accessToken, { sinceDays = 3, to = "", threads = null, limit = 100, fetchImpl = fetch, pauseMs = 1000 } = {}) {
  const refs = await listGmailMessageRefs(accessToken, { query: `in:sent newer_than:${sinceDays}d${to ? ` to:${to}` : ""}`, maxResults: limit, fetchImpl });
  const found = await gmailHeaders(accessToken, refs.filter(ref => !threads || threads.has(ref.threadId)).map(ref => ref.id), ["To", "Cc", "Bcc", "Auto-Submitted"], { fetchImpl, pauseMs });
  const sent = [...found.values()].filter(message => !isAutomatic(message)).map(message => ({
    at: moment(message), thread: String(message.threadId || ""), references: [],
    to: [...new Set(addressParser(["To", "Cc", "Bcc"].map(name => headerValue(message, name)).filter(Boolean).join(", "), { flatten: true }).map(person => senderAddress(person.address)).filter(Boolean))],
  }));
  return { sent, full: refs.length >= limit };
}

/**
 * Maile wysłane z tego konta przez człowieka: do kogo, kiedy i w którym wątku. Bez treści i tematów.
 * `to`: tylko do tego adresu. `threads`: tylko z tych wątków.
 */
export async function listGmailSent(accessToken, options = {}) {
  return (await readSent(accessToken, options)).sent;
}

/** Przegląd skrzynki z ostatnich dni, w tej samej postaci co z IMAP (mail-protocols.mjs). */
export async function scanGmailMailbox(accessToken, { own = "", sinceDays = 30, limit = 250, fetchImpl = fetch, pauseMs = 1000 } = {}) {
  const refs = await listGmailMessageRefs(accessToken, { query: `in:inbox -category:promotions -category:social newer_than:${sinceDays}d`, maxResults: limit, fetchImpl });
  const found = await gmailHeaders(accessToken, refs.map(ref => ref.id), ["From", "Reply-To", "Message-ID", "List-Unsubscribe", "List-Id", "Precedence", "Auto-Submitted"], { fetchImpl, pauseMs });
  const inbox = [...found.values()].map(message => {
    const bulk = isBulk(message), sender = cleanText(headerValue(message, "From"), MAX_SENDER), from = cleanText(clientSender({ from: sender, replyTo: headerValue(message, "Reply-To"), own, bulk }), MAX_SENDER);
    return { uid: 0, id: message.id, gmailId: message.id, thread: message.threadId || "", at: moment(message), from, messageId: headerValue(message, "Message-ID"), machine: bulk || (isAutomatic(message) && from === sender), answered: false };
  });
  const { sent, full } = await readSent(accessToken, { sinceDays, limit, fetchImpl, pauseMs });
  const oldest = list => list.map(item => item.at).filter(Boolean).sort()[0] || null;
  // Przegląd sięga tylko tak daleko, jak obie listy.
  return { inbox, sent, since: [refs.length >= limit ? oldest(inbox) : null, full ? oldest(sent) : null].filter(Boolean).sort().pop() || null };
}

export async function listGmailMessages(accessToken, { query = "in:inbox", maxResults = 30, fetchImpl = fetch } = {}) {
  const size = Math.max(1, Math.min(50, Math.trunc(maxResults)));
  const params = new URLSearchParams({ q: query.slice(0, 300), maxResults: String(size) });
  const result = await gmailRequest(`/messages?${params}`, accessToken, { fetchImpl });
  const messages = Array.isArray(result?.messages) ? result.messages.filter(item => validId(item.id)).slice(0, size) : [];
  const summaries = [];
  for (let index = 0; index < messages.length; index += 5) {
    const batch = await Promise.all(messages.slice(index, index + 5).map(async item => {
      const detail = await gmailRequest(`/messages/${encodeURIComponent(item.id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`, accessToken, { fetchImpl });
      return {
        id: detail.id,
        threadId: detail.threadId,
        from: headerValue(detail, "From"),
        to: headerValue(detail, "To"),
        subject: headerValue(detail, "Subject") || "(bez tematu)",
        date: headerValue(detail, "Date"),
        snippet: plainText(detail.snippet, 500),
        unread: Array.isArray(detail.labelIds) && detail.labelIds.includes("UNREAD"),
      };
    }));
    summaries.push(...batch);
  }
  return summaries;
}

/** `own` to adres firmy: mail z formularza na stronie, wysłany „od siebie do siebie”, dostaje adres klienta z Reply-To. */
export async function getGmailMessage(accessToken, messageId, { fetchImpl = fetch, own = "" } = {}) {
  if (!validId(messageId)) throw new GmailApiError("invalid_message", "Invalid Gmail message id.", 400);
  const result = await gmailRequest(`/messages/${encodeURIComponent(messageId)}?format=full`, accessToken, { fetchImpl });
  const body = collectText(result.payload, true) || htmlToText(collectText(result.payload, false));
  return {
    id: result.id,
    threadId: result.threadId,
    from: cleanText(clientSender({ from: headerValue(result, "From"), replyTo: headerValue(result, "Reply-To"), own, bulk: isBulk(result) }), MAX_SENDER),
    to: headerValue(result, "To"),
    subject: cleanText(headerValue(result, "Subject"), 500) || "(bez tematu)",
    date: headerValue(result, "Date"),
    // Kiedy mail dotarł według Gmaila (ms). Datę z nagłówka wpisuje nadawca, więc bywa zmyślona.
    arrivedAt: Number(result.internalDate) || 0,
    messageId: headerValue(result, "Message-ID"),
    references: headerValue(result, "References"),
    body: plainText(body),
    unread: Array.isArray(result.labelIds) && result.labelIds.includes("UNREAD"),
  };
}

function mailboxAddress(header) {
  const raw = plainText(header, 1000);
  const match = raw.match(/<([^<>\s]+@[^<>\s]+)>/);
  const address = (match?.[1] || raw).trim();
  if (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(address) || /[\r\n]/.test(address)) throw new GmailApiError("invalid_recipient", "The message sender address is not valid.", 400);
  return address;
}

function encodedHeader(value) {
  const safe = plainText(value, 2000).replace(/[\r\n]+/g, " ").trim();
  return `=?UTF-8?B?${Buffer.from(safe, "utf8").toString("base64")}?=`;
}

/** Mail wysłany bez człowieka: odpowiedź automatu („reply”) albo potwierdzenie i przypomnienie („notice”). Nie odpisują na niego inne automaty. */
const autoHeader = auto => auto ? [`Auto-Submitted: ${auto === "reply" ? "auto-replied" : "auto-generated"}`] : [];

export async function sendGmailReply(accessToken, message, replyBody, { fetchImpl = fetch, auto = "" } = {}) {
  if (!validId(message?.id) || !validId(message?.threadId)) throw new GmailApiError("invalid_message", "Invalid Gmail message reference.", 400);
  const body = plainText(replyBody, 10000).trim();
  if (!body) throw new GmailApiError("invalid_message", "Reply cannot be empty.", 400);
  const to = mailboxAddress(message.from);
  const subjectText = plainText(message.subject || "(bez tematu)", 500).replace(/^[\s]*re\s*:\s*/i, "");
  const subject = encodedHeader(/^re:/i.test(message.subject || "") ? message.subject : `Re: ${subjectText}`);
  const headers = [`To: ${to}`, `Subject: ${subject}`, "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", ...autoHeader(auto)];
  if (message.messageId && !/[\r\n]/.test(message.messageId)) headers.push(`In-Reply-To: ${message.messageId.slice(0, 998)}`);
  const references = [message.references, message.messageId].filter(Boolean).join(" ").replace(/[\r\n]/g, " ").slice(-1500);
  if (references) headers.push(`References: ${references}`);
  const rawMime = `${headers.join("\r\n")}\r\n\r\n${Buffer.from(body, "utf8").toString("base64")}`;
  const result = await gmailRequest("/messages/send", accessToken, {
    fetchImpl,
    method: "POST",
    body: { raw: Buffer.from(rawMime, "utf8").toString("base64url"), threadId: message.threadId },
  });
  if (!validId(result?.id)) throw new GmailApiError("provider_outcome_unknown", "Gmail did not confirm the sent reply.", 502, "unknown");
  return { id: result.id, threadId: result.threadId };
}

/** Sends a new e-mail (not a reply) from the connected Gmail account. */
export async function sendGmailMessage(accessToken, { to, subject, body, auto = "" }, { fetchImpl = fetch } = {}) {
  const recipient = String(to || "").trim();
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(recipient)) throw new GmailApiError("invalid_recipient", "Invalid recipient.", 400);
  const text = plainText(body, 10000).trim();
  if (!text) throw new GmailApiError("invalid_message", "Message cannot be empty.", 400);
  const headers = [`To: ${recipient}`, `Subject: ${encodedHeader(plainText(subject || "(bez tematu)", 300))}`, "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", ...autoHeader(auto)];
  const rawMime = `${headers.join("\r\n")}\r\n\r\n${Buffer.from(text, "utf8").toString("base64")}`;
  const result = await gmailRequest("/messages/send", accessToken, { fetchImpl, method: "POST", body: { raw: Buffer.from(rawMime, "utf8").toString("base64url") } });
  if (!validId(result?.id)) throw new GmailApiError("provider_outcome_unknown", "Gmail did not confirm the sent message.", 502, "unknown");
  return { id: result.id, threadId: validId(result?.threadId) ? result.threadId : result.id };
}

export async function markGmailMessageHandled(accessToken, messageId, { fetchImpl = fetch } = {}) {
  if (!validId(messageId)) throw new GmailApiError("invalid_message", "Invalid Gmail message id.", 400);
  const result = await gmailRequest(`/messages/${encodeURIComponent(messageId)}/modify`, accessToken, {
    fetchImpl,
    method: "POST",
    body: { removeLabelIds: ["UNREAD"] },
  });
  return { id: result?.id || messageId, unread: Array.isArray(result?.labelIds) && result.labelIds.includes("UNREAD") };
}
