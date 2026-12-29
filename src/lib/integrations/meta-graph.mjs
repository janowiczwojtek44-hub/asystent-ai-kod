import { cleanText } from "../inbox/mail-text.mjs";

const GRAPH_HOST = "https://graph.facebook.com";
const DEFAULT_VERSION = "v27.0";

export class MetaGraphError extends Error {
  constructor(code, message, { status = 502, outcome = "permanent", providerCode = null } = {}) {
    super(message);
    this.name = "MetaGraphError";
    this.code = code;
    this.status = status;
    this.outcome = outcome;
    this.providerCode = providerCode;
  }
}

function resolveVersion(version) {
  const normalized = String(version || DEFAULT_VERSION).trim();
  if (!/^v\d{1,3}\.\d{1,2}$/.test(normalized)) {
    throw new MetaGraphError("configuration", "Invalid Meta Graph API version.", { status: 503 });
  }
  return normalized;
}

function safeId(value) {
  return typeof value === "string" && /^[0-9]{1,40}$/.test(value);
}

/** Kody odmowy z powodu zbyt wielu zapytań: aplikacji, użytkownika, strony i konta firmowego. */
const RATE_LIMITS = new Set([4, 17, 32, 341, 613, 80001, 80002]);

async function graphRequest(path, accessToken, { fetchImpl = fetch, version, method = "GET", body, json } = {}) {
  if (typeof accessToken !== "string" || accessToken.length < 20 || accessToken.length > 4096) {
    throw new MetaGraphError("reauthorization_required", "Meta authorization is missing or invalid.", { status: 401 });
  }
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("..")) {
    throw new MetaGraphError("configuration", "Invalid Meta Graph API path.", { status: 500 });
  }
  const apiVersion = resolveVersion(version);
  const url = new URL(`/${apiVersion}${path}`, GRAPH_HOST);
  let response;
  try {
    response = await fetchImpl(url, {
      method,
      headers: {
        authorization: `Bearer ${accessToken}`,
        ...(json ? { "content-type": "application/json" } : body ? { "content-type": "application/x-www-form-urlencoded" } : {}),
      },
      ...(json ? { body: JSON.stringify(json) } : body ? { body: new URLSearchParams(body) } : {}),
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    // Odczyt niczego nie zmienia, więc wolno go powtórzyć. Zapis mógł dojść, choć odpowiedź nie wróciła.
    if (method === "GET") throw new MetaGraphError("provider_retryable_error", "Meta request did not return a response.", { status: 503, outcome: "retryable" });
    throw new MetaGraphError("provider_outcome_unknown", "Meta request did not return a response.", { status: 502, outcome: "unknown" });
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.error) {
    const error = payload?.error || {};
    const providerCode = Number.isInteger(error.code) ? error.code : null;
    if (providerCode === 190) throw new MetaGraphError("reauthorization_required", "Meta authorization must be renewed.", { status: 401, providerCode });
    if (providerCode === 10 || providerCode === 200 || response.status === 403) {
      throw new MetaGraphError("permission_denied", "Meta denied the requested permission.", { status: 403, providerCode });
    }
    // „Przejściowy” błąd serwera przy zapisie nie mówi, czy post już powstał. Powtórka mogłaby go opublikować drugi raz.
    // Pewna jest tylko odmowa z powodu limitu zapytań: wtedy Meta niczego nie zaczęła.
    if (response.status === 429 || RATE_LIMITS.has(providerCode) || (method === "GET" && (error.is_transient === true || response.status >= 500))) {
      throw new MetaGraphError("provider_retryable_error", "Meta temporarily rejected the request.", { status: 503, outcome: "retryable", providerCode });
    }
    if (response.status >= 500 || error.is_transient === true) {
      throw new MetaGraphError("provider_outcome_unknown", "Meta returned a server error.", { status: 502, outcome: "unknown", providerCode });
    }
    throw new MetaGraphError("provider_rejected", "Meta rejected the request.", { status: 502, providerCode });
  }
  return payload;
}

async function tokenRequest(params, { fetchImpl = fetch, version } = {}) {
  const apiVersion = resolveVersion(version);
  const url = new URL(`/${apiVersion}/oauth/access_token`, GRAPH_HOST);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  let response;
  try {
    response = await fetchImpl(url, { cache: "no-store", signal: AbortSignal.timeout(15000) });
  } catch {
    throw new MetaGraphError("provider_unavailable", "Meta authorization could not be exchanged.", { status: 502 });
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok || typeof payload?.access_token !== "string") {
    const providerCode = Number.isInteger(payload?.error?.code) ? payload.error.code : null;
    throw new MetaGraphError("oauth_exchange_failed", "Meta rejected the authorization exchange.", { status: 502, providerCode });
  }
  return {
    accessToken: payload.access_token,
    tokenType: typeof payload.token_type === "string" ? payload.token_type : "bearer",
    expiresIn: Number.isFinite(Number(payload.expires_in)) ? Math.max(0, Number(payload.expires_in)) : 0,
  };
}

export async function exchangeMetaAuthorizationCode({ code, appId, appSecret, redirectUri }, options = {}) {
  for (const value of [code, appId, appSecret, redirectUri]) {
    if (typeof value !== "string" || !value.trim() || value.length > 4096) {
      throw new MetaGraphError("configuration", "Meta OAuth configuration is incomplete.", { status: 503 });
    }
  }
  const shortLived = await tokenRequest({
    client_id: appId,
    client_secret: appSecret,
    redirect_uri: redirectUri,
    code,
  }, options);
  const longLived = await tokenRequest({
    grant_type: "fb_exchange_token",
    client_id: appId,
    client_secret: appSecret,
    fb_exchange_token: shortLived.accessToken,
  }, options);
  return longLived;
}

export async function getMetaIdentity(accessToken, options = {}) {
  const result = await graphRequest("/me?fields=id,name", accessToken, options);
  if (!safeId(result?.id) || typeof result?.name !== "string" || !result.name.trim()) {
    throw new MetaGraphError("account_unavailable", "Meta did not return a usable account identity.", { status: 502 });
  }
  return { id: result.id, name: result.name.slice(0, 200) };
}

export async function getMetaGrantedPermissions(accessToken, options = {}) {
  const result = await graphRequest("/me/permissions", accessToken, options);
  return (Array.isArray(result?.data) ? result.data : [])
    .filter(permission => permission?.status === "granted" && typeof permission.permission === "string")
    .map(permission => permission.permission)
    .filter((permission, index, all) => all.indexOf(permission) === index);
}

export async function revokeMetaPermissions(accessToken, { fetchImpl = fetch, version } = {}) {
  const result = await graphRequest("/me/permissions", accessToken, { fetchImpl, version, method: "DELETE" });
  return result?.success === true;
}

const PAGE_FIELDS = "id,name,access_token,tasks,instagram_business_account{id,username}";
const PAGE_FIELDS_WITHOUT_TASKS = "id,name,access_token,instagram_business_account{id,username}";

function normalizeMetaPage(page) {
  if (!safeId(page?.id) || typeof page.name !== "string" || typeof page.access_token !== "string") return null;
  return {
    id: page.id,
    name: page.name.slice(0, 200),
    accessToken: page.access_token,
    tasks: Array.isArray(page.tasks) ? page.tasks.filter(task => typeof task === "string").slice(0, 20) : [],
    instagramAccount: safeId(page.instagram_business_account?.id) ? {
      id: page.instagram_business_account.id,
      username: typeof page.instagram_business_account.username === "string" ? page.instagram_business_account.username.slice(0, 100) : "",
    } : null,
  };
}

/** Reads every page of a Graph list edge without ever following provider-supplied URLs. */
async function listGraphEdge(path, fields, accessToken, options, limit = 500) {
  const rows = [];
  let after = "";
  for (let pageNumber = 0; pageNumber < 10; pageNumber += 1) {
    const query = new URLSearchParams({ fields, limit: "100" });
    if (after) query.set("after", after);
    const result = await graphRequest(`${path}?${query}`, accessToken, options);
    for (const row of Array.isArray(result.data) ? result.data : []) {
      rows.push(row);
      if (rows.length >= limit) return rows;
    }
    const cursor = result.paging?.cursors?.after;
    if (!result.paging?.next || typeof cursor !== "string" || cursor.length > 512 || cursor === after) break;
    after = cursor;
  }
  return rows;
}

/** Fetches managed Pages (me/accounts) without ever following provider-supplied URLs. Page tokens stay server-side. */
export async function listMetaPages(userAccessToken, options = {}) {
  const rows = await listGraphEdge("/me/accounts", PAGE_FIELDS, userAccessToken, options);
  return rows.map(normalizeMetaPage).filter(Boolean);
}

/**
 * Pages of one business portfolio (owned_pages / client_pages). Needs business_management.
 * Meta does not document `tasks` on these edges, so when it rejects the field (code 100)
 * we read the pages again without it; such pages get no tasks and are not offered for publishing.
 */
async function listBusinessPages(businessId, edge, userAccessToken, options) {
  try {
    return await listGraphEdge(`/${businessId}/${edge}`, PAGE_FIELDS, userAccessToken, options);
  } catch (error) {
    if (!(error instanceof MetaGraphError) || error.code !== "provider_rejected" || error.providerCode !== 100) throw error;
    return listGraphEdge(`/${businessId}/${edge}`, PAGE_FIELDS_WITHOUT_TASKS, userAccessToken, options);
  }
}

/**
 * Finds the Pages the person can use. First me/accounts (Pages with a personal role or chosen
 * in the Facebook dialog). When that list is empty — typical for a Page owned by a business
 * portfolio — reads me/businesses and each portfolio's owned_pages and client_pages.
 * A missing business_management permission is reported, not thrown.
 * Returns only names, IDs and tasks besides the server-side Page tokens.
 */
export async function discoverMetaPages(userAccessToken, options = {}) {
  const accountPages = await listMetaPages(userAccessToken, options);
  if (accountPages.length > 0) return { pages: accountPages, source: "accounts", businessCount: 0, businessError: "" };
  let businesses;
  try {
    businesses = (await listGraphEdge("/me/businesses", "id,name", userAccessToken, options, 20)).filter(business => safeId(business?.id));
  } catch (error) {
    if (!(error instanceof MetaGraphError) || error.code === "reauthorization_required") throw error;
    return { pages: [], source: "accounts", businessCount: 0, businessError: error.code };
  }
  const pages = new Map();
  let businessError = "";
  for (const business of businesses) {
    for (const edge of ["owned_pages", "client_pages"]) {
      let rows = [];
      try { rows = await listBusinessPages(business.id, edge, userAccessToken, options); } catch (error) {
        if (!(error instanceof MetaGraphError) || error.code === "reauthorization_required") throw error;
        businessError = error.code;
      }
      for (const page of rows.map(normalizeMetaPage).filter(Boolean)) if (!pages.has(page.id) && pages.size < 500) pages.set(page.id, page);
    }
  }
  return { pages: [...pages.values()], source: "business", businessCount: businesses.length, businessError };
}

/**
 * Publishing to /{page}/feed and /{page}/photos needs a Page token of a person who can do the
 * CREATE_CONTENT task. MANAGE (full control) includes every Page task, so it is accepted too.
 * MODERATE, MESSAGING or ANALYZE alone are not enough to publish.
 */
export function canPublishToMetaPage(tasks) {
  return Array.isArray(tasks) && (tasks.includes("CREATE_CONTENT") || tasks.includes("MANAGE"));
}

/** Every permission with its status (granted / declined / expired), for diagnostics. */
export async function getMetaPermissionStatuses(accessToken, options = {}) {
  const result = await graphRequest("/me/permissions", accessToken, options);
  return (Array.isArray(result?.data) ? result.data : [])
    .filter(permission => typeof permission?.permission === "string")
    .map(permission => ({ permission: permission.permission.slice(0, 100), status: String(permission.status || "").slice(0, 20) }));
}

/** Granular scopes (with the Page / business IDs they cover) from debug_token. Uses the app token; returns no token. */
export async function getMetaGranularScopes(userAccessToken, { appId, appSecret }, options = {}) {
  if (typeof userAccessToken !== "string" || userAccessToken.length < 20 || userAccessToken.length > 4096
    || !/^\d{5,30}$/.test(String(appId || "")) || typeof appSecret !== "string" || appSecret.length < 16) {
    throw new MetaGraphError("configuration", "Meta diagnostics configuration is incomplete.", { status: 503 });
  }
  const query = new URLSearchParams({ input_token: userAccessToken });
  const result = await graphRequest(`/debug_token?${query}`, `${appId}|${appSecret}`, options);
  const data = result?.data || {};
  return {
    isValid: data.is_valid === true,
    type: typeof data.type === "string" ? data.type.slice(0, 20) : "",
    expiresAt: Number.isFinite(Number(data.expires_at)) ? Number(data.expires_at) : null,
    granularScopes: (Array.isArray(data.granular_scopes) ? data.granular_scopes : [])
      .filter(item => typeof item?.scope === "string")
      .map(item => ({ scope: item.scope.slice(0, 100), targetIds: Array.isArray(item.target_ids) ? item.target_ids.filter(safeId).slice(0, 100) : [] })),
  };
}

export function metaPagePublicMetadata(page) {
  if (!page || !safeId(page.id)) throw new MetaGraphError("invalid_page", "Invalid Meta Page.", { status: 400 });
  return {
    id: page.id,
    name: typeof page.name === "string" ? page.name.slice(0, 200) : "",
    tasks: Array.isArray(page.tasks) ? page.tasks.filter(task => typeof task === "string").slice(0, 20) : [],
    instagramAccount: page.instagramAccount && safeId(page.instagramAccount.id) ? {
      id: page.instagramAccount.id,
      username: typeof page.instagramAccount.username === "string" ? page.instagramAccount.username.slice(0, 100) : "",
    } : null,
  };
}

/** Publishes text to an authorized Facebook Page. Non-text media is intentionally rejected. */
export async function publishMetaPageText({ pageId, pageAccessToken, message }, options = {}) {
  if (!safeId(pageId) || typeof message !== "string" || !message.trim() || message.length > 63206) {
    throw new MetaGraphError("invalid_post", "Invalid Facebook Page post.", { status: 400 });
  }
  const response = await graphRequest(`/${pageId}/feed`, pageAccessToken, {
    ...options,
    method: "POST",
    body: { message: message.trim() },
  });
  if (typeof response?.id !== "string" || !response.id) {
    throw new MetaGraphError("provider_outcome_unknown", "Meta did not confirm the published post.", { status: 502, outcome: "unknown" });
  }
  return { id: response.id };
}

export async function publishMetaPagePhoto({ pageId, pageAccessToken, imageUrl, caption }, options = {}) {
  if (!safeId(pageId) || typeof imageUrl !== "string" || !/^https:\/\//.test(imageUrl)
    || typeof caption !== "string" || caption.length > 63206) {
    throw new MetaGraphError("invalid_post", "Invalid Facebook Page photo post.", { status: 400 });
  }
  const response = await graphRequest(`/${pageId}/photos`, pageAccessToken, {
    ...options, method: "POST", body: { url: imageUrl, caption: caption.trim(), published: "true" },
  });
  const id = typeof response?.post_id === "string" ? response.post_id : response?.id;
  if (typeof id !== "string" || !id) throw new MetaGraphError("provider_outcome_unknown", "Meta did not confirm the Facebook photo post.", { status: 502, outcome: "unknown" });
  return { id };
}

export async function publishInstagramPhoto({ instagramAccountId, pageAccessToken, imageUrl, caption }, options = {}) {
  if (!safeId(instagramAccountId) || typeof imageUrl !== "string" || !/^https:\/\//.test(imageUrl)
    || typeof caption !== "string" || !caption.trim() || caption.length > 2200) {
    throw new MetaGraphError("invalid_post", "Instagram requires one accessible JPEG image and a caption under 2,200 characters.", { status: 400 });
  }
  // Samo przygotowanie zdjęcia niczego nie publikuje. Post powstaje dopiero przy media_publish, więc wcześniejszy kłopot wolno powtórzyć.
  const again = error => { throw error instanceof MetaGraphError && error.outcome === "unknown" ? new MetaGraphError("provider_retryable_error", error.message, { status: 503, outcome: "retryable", providerCode: error.providerCode }) : error; };
  const container = await graphRequest(`/${instagramAccountId}/media`, pageAccessToken, {
    ...options, method: "POST", body: { image_url: imageUrl, caption: caption.trim() },
  }).catch(again);
  if (typeof container?.id !== "string" || !safeId(container.id)) {
    throw new MetaGraphError("provider_retryable_error", "Meta did not confirm the Instagram media container.", { status: 503, outcome: "retryable" });
  }
  let finished = false;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const state = await graphRequest(`/${container.id}?fields=status_code`, pageAccessToken, options);
    if (state?.status_code === "FINISHED") { finished = true; break; }
    if (state?.status_code === "ERROR" || state?.status_code === "EXPIRED") {
      throw new MetaGraphError("provider_rejected", "Meta could not prepare this Instagram image.", { status: 400 });
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  if (!finished) throw new MetaGraphError("provider_retryable_error", "Instagram media processing did not finish in time.", { status: 503, outcome: "retryable" });
  const published = await graphRequest(`/${instagramAccountId}/media_publish`, pageAccessToken, {
    ...options, method: "POST", body: { creation_id: container.id },
  });
  if (typeof published?.id !== "string" || !safeId(published.id)) {
    throw new MetaGraphError("provider_outcome_unknown", "Meta did not confirm the Instagram post.", { status: 502, outcome: "unknown" });
  }
  return { id: published.id };
}

export async function sendMetaPrivateText({ pageId, recipientId, pageAccessToken, message }, options = {}) {
  if (!safeId(pageId) || !safeId(recipientId) || typeof message !== "string" || !message.trim() || message.length > 2000) {
    throw new MetaGraphError("invalid_message", "Invalid Meta private reply.", { status: 400 });
  }
  const result = await graphRequest(`/${pageId}/messages`, pageAccessToken, { ...options, method: "POST", body: { recipient: JSON.stringify({ id: recipientId }), message: JSON.stringify({ text: message.trim() }) } });
  if (typeof result?.message_id !== "string" && typeof result?.recipient_id !== "string") throw new MetaGraphError("provider_outcome_unknown", "Meta did not confirm the private message.", { status: 502, outcome: "unknown" });
  return { messageId: result.message_id || "", recipientId: result.recipient_id || recipientId };
}

export async function replyMetaComment({ commentId, pageAccessToken, message }, options = {}) {
  if (!safeId(commentId) || typeof message !== "string" || !message.trim() || message.length > 8000) throw new MetaGraphError("invalid_comment_reply", "Invalid Meta comment reply.", { status: 400 });
  const result = await graphRequest(`/${commentId}/replies`, pageAccessToken, { ...options, method: "POST", body: { message: message.trim() } });
  if (typeof result?.id !== "string" || !result.id) throw new MetaGraphError("provider_outcome_unknown", "Meta did not confirm the comment reply.", { status: 502, outcome: "unknown" });
  return { id: result.id };
}

/**
 * Subscribes the app to a Page's webhook events (Messenger messages, feed
 * comments). Without it Meta does not deliver the Page's events to the app.
 */
export async function subscribeMetaPageWebhooks({ pageId, pageAccessToken, fields = ["messages", "feed"] }, options = {}) {
  if (!safeId(pageId)) throw new MetaGraphError("invalid_page", "Invalid Meta Page ID.", { status: 400 });
  const result = await graphRequest(`/${pageId}/subscribed_apps`, pageAccessToken, { ...options, method: "POST", body: { subscribed_fields: fields.join(",") } });
  return result?.success === true;
}

// ----------------------------------------------------------------- WhatsApp Cloud API

/** Reads the business phone number (display number and verified name). */
export async function getWhatsAppPhoneNumber({ phoneNumberId, accessToken }, options = {}) {
  if (!safeId(phoneNumberId)) throw new MetaGraphError("invalid_phone_number_id", "Invalid WhatsApp phone number ID.", { status: 400 });
  const result = await graphRequest(`/${phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`, accessToken, options);
  return {
    displayPhoneNumber: typeof result?.display_phone_number === "string" ? result.display_phone_number.slice(0, 40) : "",
    verifiedName: typeof result?.verified_name === "string" ? result.verified_name.slice(0, 200) : "",
  };
}

/** Subscribes this app to the WhatsApp Business Account webhooks (incoming messages). */
export async function subscribeWhatsAppWebhooks({ wabaId, accessToken }, options = {}) {
  if (!safeId(wabaId)) throw new MetaGraphError("invalid_waba_id", "Invalid WhatsApp Business Account ID.", { status: 400 });
  const result = await graphRequest(`/${wabaId}/subscribed_apps`, accessToken, { ...options, method: "POST" });
  return { success: result?.success === true };
}

/** Sends a plain text message (allowed within 24 hours of the customer's last message). */
export async function sendWhatsAppText({ phoneNumberId, accessToken, to, message }, options = {}) {
  const recipient = String(to || "").replace(/\D/g, "");
  if (!safeId(phoneNumberId) || recipient.length < 7 || recipient.length > 15 || typeof message !== "string" || !message.trim() || message.length > 4096) {
    throw new MetaGraphError("invalid_message", "Invalid WhatsApp message.", { status: 400 });
  }
  const result = await graphRequest(`/${phoneNumberId}/messages`, accessToken, { ...options, method: "POST",
    json: { messaging_product: "whatsapp", recipient_type: "individual", to: recipient, type: "text", text: { preview_url: false, body: message.trim() } } });
  const id = Array.isArray(result?.messages) ? result.messages[0]?.id : null;
  if (typeof id !== "string") throw new MetaGraphError("provider_outcome_unknown", "WhatsApp did not confirm the message.", { status: 502, outcome: "unknown" });
  return { messageId: id };
}

/** Normalizes a WhatsApp Business Account webhook into incoming text messages. */
export function normalizeWhatsAppWebhook(payload) {
  const output = [];
  if (!payload || payload.object !== "whatsapp_business_account") return output;
  for (const entry of Array.isArray(payload.entry) ? payload.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      const value = change?.value;
      if (change?.field !== "messages" || !value || typeof value !== "object") continue;
      const phoneNumberId = String(value.metadata?.phone_number_id || "");
      if (!safeId(phoneNumberId)) continue;
      const names = new Map((Array.isArray(value.contacts) ? value.contacts : []).map(contact => [String(contact?.wa_id || ""), String(contact?.profile?.name || "").slice(0, 120)]));
      for (const message of Array.isArray(value.messages) ? value.messages : []) {
        const from = String(message?.from || "").replace(/\D/g, "");
        const id = typeof message?.id === "string" ? message.id.slice(0, 500) : "";
        if (!id || from.length < 7 || from.length > 15) continue;
        const kind = String(message.type || "");
        const body = kind === "text" ? String(message.text?.body || "")
          : kind === "button" ? String(message.button?.text || "")
          : kind === "interactive" ? String(message.interactive?.button_reply?.title || message.interactive?.list_reply?.title || "")
          : ["image", "video", "document", "audio", "sticker", "location", "contacts"].includes(kind)
            ? `Klient wysłał ${({ image: "zdjęcie", video: "film", document: "plik", audio: "wiadomość głosową", sticker: "naklejkę", location: "lokalizację", contacts: "kontakt" })[kind]}${message[kind]?.caption ? `: ${String(message[kind].caption)}` : ""}. Otwórz WhatsApp, aby to zobaczyć.`
            : "";
        if (!body.trim()) continue;
        const name = names.get(from) || "";
        output.push({ phoneNumberId, messageId: id, from, sender: cleanText(name ? `${name} <+${from}>` : `+${from}`, 500),
          body: cleanText(body, 20000), timestamp: Number(message.timestamp) || undefined });
      }
    }
  }
  return output.slice(0, 1000);
}

/** Ostatnie rozmowy strony na Messengerze: osoba (ID w obrębie strony i imię) oraz czas ostatniej wiadomości. Bez samej strony i bez powtórzeń. */
export async function listMetaMessengerContacts({ pageId, pageAccessToken, limit = 50 }, options = {}) {
  if (!safeId(pageId)) throw new MetaGraphError("configuration", "Invalid Meta Page id.", { status: 400 });
  const query = new URLSearchParams({ platform: "messenger", fields: "participants,updated_time", limit: String(Math.min(Math.max(Number(limit) || 50, 1), 100)) });
  const result = await graphRequest(`/${pageId}/conversations?${query}`, pageAccessToken, options);
  const contacts = [];
  const seen = new Set();
  for (const conversation of Array.isArray(result.data) ? result.data : []) {
    const people = Array.isArray(conversation?.participants?.data) ? conversation.participants.data : [];
    for (const person of people) {
      if (!safeId(person?.id) || person.id === pageId || seen.has(person.id)) continue;
      seen.add(person.id);
      contacts.push({
        id: person.id,
        name: typeof person.name === "string" && person.name.trim() ? person.name.trim().slice(0, 120) : "Osoba z Messengera",
        updatedAt: typeof conversation.updated_time === "string" ? conversation.updated_time.slice(0, 40) : null,
      });
    }
  }
  return contacts;
}
