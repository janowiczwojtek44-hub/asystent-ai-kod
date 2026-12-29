import { isGoogleRateLimit } from "./google-limits.mjs";

const API_ROOT = "https://www.googleapis.com/calendar/v3";
const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events";

export class GoogleCalendarError extends Error {
  constructor(code, message, status = 502) {
    super(message);
    this.name = "GoogleCalendarError";
    this.code = code;
    this.status = status;
  }
}

async function readJson(response) {
  return response.json().catch(() => ({}));
}

export async function refreshGoogleAccessToken(tokens, { clientId, clientSecret, fetchImpl = fetch }) {
  if (!tokens?.refresh_token) throw new GoogleCalendarError("reauthorization_required", "Google authorization must be renewed.", 401);
  const response = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: tokens.refresh_token, grant_type: "refresh_token" }),
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
  });
  const data = await readJson(response);
  if (!response.ok || typeof data.access_token !== "string") {
    if (data.error === "invalid_grant") throw new GoogleCalendarError("reauthorization_required", "Google authorization expired.", 401);
    throw new GoogleCalendarError("google_unavailable", "Google could not refresh the authorization.", 502);
  }
  return {
    tokens: {
      ...tokens,
      access_token: data.access_token,
      ...(data.refresh_token ? { refresh_token: data.refresh_token } : {}),
      token_type: data.token_type || tokens.token_type || "Bearer",
      scope: data.scope || tokens.scope,
    },
    expiresAt: new Date(Date.now() + Math.max(60, Number(data.expires_in) || 3600) * 1000).toISOString(),
  };
}

async function googleRequest(path, accessToken, { fetchImpl = fetch, method = "GET", body } = {}) {
  const response = await fetchImpl(`${API_ROOT}${path}`, {
    method,
    headers: { authorization: `Bearer ${accessToken}`, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 401) throw new GoogleCalendarError("reauthorization_required", "Google authorization is no longer valid.", 401);
  if (response.status === 403 && !isGoogleRateLimit(await readJson(response).catch(() => null))) throw new GoogleCalendarError("google_forbidden", "Google denied access to this calendar.", 403);
  if (response.status === 404) throw new GoogleCalendarError("calendar_not_found", "The selected calendar or event no longer exists.", 404);
  if (response.status === 409 || response.status === 412) throw new GoogleCalendarError("google_conflict", "Google reported a calendar conflict.", 409);
  if (!response.ok) throw new GoogleCalendarError("google_unavailable", "Google Calendar could not complete the request.", 502);
  if (response.status === 204) return null;
  return readJson(response);
}

export async function listGoogleCalendars(accessToken, options) {
  const results = [];
  let pageToken;
  do {
    const params = new URLSearchParams({ maxResults: "250" });
    if (pageToken) params.set("pageToken", pageToken);
    const page = await googleRequest(`/users/me/calendarList?${params}`, accessToken, options);
    for (const item of page.items || []) {
      if (item.id && item.summary) results.push({ id: item.id, summary: item.summary, primary: Boolean(item.primary), accessRole: item.accessRole || "reader", timeZone: item.timeZone || "UTC" });
    }
    pageToken = page.nextPageToken;
  } while (pageToken && results.length < 1000);
  return results;
}

export async function listGoogleEvents(accessToken, calendarId, { timeMin, timeMax, ...options }) {
  const results = [];
  let pageToken;
  do {
    const params = new URLSearchParams({ timeMin, timeMax, singleEvents: "true", orderBy: "startTime", maxResults: "250" });
    if (pageToken) params.set("pageToken", pageToken);
    const page = await googleRequest(`/calendars/${encodeURIComponent(calendarId)}/events?${params}`, accessToken, options);
    for (const event of page.items || []) {
      if (event.id && event.status !== "cancelled") results.push({
        id: event.id,
        summary: event.summary || "(bez tytułu)",
        description: event.description || "",
        start: event.start?.dateTime || (event.start?.date ? `${event.start.date}T00:00:00` : ""),
        end: event.end?.dateTime || (event.end?.date ? `${event.end.date}T00:00:00` : ""),
        htmlLink: event.htmlLink || "",
        status: event.status || "confirmed",
        transparency: event.transparency || "opaque",
      });
    }
    pageToken = page.nextPageToken;
  } while (pageToken && results.length < 1000);
  return results;
}

export async function findGoogleEventByIdempotencyKey(accessToken, calendarId, idempotencyKey, options) {
  const params = new URLSearchParams({
    privateExtendedProperty: `asystent_ai_idempotency_key=${idempotencyKey}`,
    showDeleted: "true",
    maxResults: "2",
  });
  const page = await googleRequest(`/calendars/${encodeURIComponent(calendarId)}/events?${params}`, accessToken, options);
  const matches = page.items || [];
  if (matches.length > 1) throw new GoogleCalendarError("idempotency_conflict", "The idempotency key matched multiple Google events.", 409);
  return matches[0] || null;
}

export async function getGoogleFreeBusy(accessToken, calendarId, { timeMin, timeMax, ...options }) {
  const response = await fetchImplFor(options)("https://www.googleapis.com/calendar/v3/freeBusy", {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: JSON.stringify({ timeMin, timeMax, items: [{ id: calendarId }] }),
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 401) throw new GoogleCalendarError("reauthorization_required", "Google authorization is no longer valid.", 401);
  if (response.status === 403 && !isGoogleRateLimit(await readJson(response).catch(() => null))) throw new GoogleCalendarError("google_forbidden", "Google denied access to calendar availability.", 403);
  if (!response.ok) throw new GoogleCalendarError("google_unavailable", "Google Calendar availability could not be read.", 502);
  const data = await readJson(response);
  const calendar = data.calendars?.[calendarId];
  if (!calendar || calendar.errors?.length) throw new GoogleCalendarError("calendar_not_found", "The selected calendar availability is unavailable.", 404);
  return calendar.busy || [];
}

function fetchImplFor(options) { return options.fetchImpl || fetch; }

export async function createGoogleEvent(accessToken, calendarId, event, options) {
  const saved = await googleRequest(`/calendars/${encodeURIComponent(calendarId)}/events?sendUpdates=all`, accessToken, { ...options, method: "POST", body: event });
  if (!saved?.id || saved.status !== "confirmed") throw new GoogleCalendarError("write_unconfirmed", "Google did not confirm the calendar event.", 502);
  return saved;
}

export async function createGoogleEventIfAvailable(accessToken, calendarId, event, options) {
  const start = event.start?.dateTime;
  const end = event.end?.dateTime;
  if (!start || !end) throw new GoogleCalendarError("invalid_event_time", "A timed event requires start and end times.", 400);
  const idempotencyKey = options?.idempotencyKey;
  const requestHash = options?.requestHash;
  if (idempotencyKey) {
    const existing = await findGoogleEventByIdempotencyKey(accessToken, calendarId, idempotencyKey, options);
    if (existing) {
      if (existing.extendedProperties?.private?.asystent_ai_request_hash !== requestHash) {
        throw new GoogleCalendarError("idempotency_conflict", "This idempotency key was already used for a different event.", 409);
      }
      if (existing.status === "cancelled") {
        throw new GoogleCalendarError("idempotency_conflict", "This idempotency key belongs to a cancelled Google event.", 409);
      }
      if (existing.status !== "confirmed") throw new GoogleCalendarError("write_unconfirmed", "Google did not confirm the calendar event.", 502);
      return existing;
    }
  }
  const busy = await getGoogleFreeBusy(accessToken, calendarId, { timeMin: start, timeMax: end, fetchImpl: options?.fetchImpl });
  if (hasTimeConflict(busy, start, end)) throw new GoogleCalendarError("slot_unavailable", "The selected time is busy.", 409);
  const eventWithIdempotency = idempotencyKey ? {
    ...event,
    extendedProperties: { private: { asystent_ai_idempotency_key: idempotencyKey, asystent_ai_request_hash: requestHash } },
  } : event;
  return createGoogleEvent(accessToken, calendarId, eventWithIdempotency, options);
}

export async function updateGoogleEvent(accessToken, calendarId, eventId, event, options) {
  const saved = await googleRequest(`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}?sendUpdates=all`, accessToken, { ...options, method: "PATCH", body: event });
  if (!saved?.id || saved.id !== eventId || saved.status !== "confirmed") throw new GoogleCalendarError("write_unconfirmed", "Google did not confirm the calendar update.", 502);
  return saved;
}

export async function updateGoogleEventIfAvailable(accessToken, calendarId, eventId, event, options) {
  const start = event.start?.dateTime;
  const end = event.end?.dateTime;
  if (!start || !end) throw new GoogleCalendarError("invalid_event_time", "A timed event requires start and end times.", 400);
  const events = await listGoogleEvents(accessToken, calendarId, { timeMin: start, timeMax: end, fetchImpl: options?.fetchImpl });
  const otherBusy = events.filter(item => item.id !== eventId && item.transparency !== "transparent").map(item => ({ start: item.start, end: item.end }));
  if (hasTimeConflict(otherBusy, start, end)) throw new GoogleCalendarError("slot_unavailable", "The selected time is busy.", 409);
  return updateGoogleEvent(accessToken, calendarId, eventId, event, options);
}

export async function cancelGoogleEvent(accessToken, calendarId, eventId, options) {
  await googleRequest(`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}?sendUpdates=all`, accessToken, { ...options, method: "DELETE" });
  return true;
}

export function isCalendarWriter(accessRole) { return accessRole === "owner" || accessRole === "writer"; }
export function canManageGoogleCalendarRole(role) { return role === "owner" || role === "admin"; }
export function resolveSoleManagedOrganization(memberships, userId) {
  if (!Array.isArray(memberships) || memberships.length !== 1 || memberships[0]?.user_id !== userId || !canManageGoogleCalendarRole(memberships[0]?.role)) return null;
  return typeof memberships[0].organization_id === "string" ? memberships[0].organization_id : null;
}
export function hasTimeConflict(busyPeriods, start, end) {
  const from = new Date(start).getTime();
  const to = new Date(end).getTime();
  return busyPeriods.some(period => new Date(period.start).getTime() < to && new Date(period.end).getTime() > from);
}

export function hasCalendarScopes(scope) {
  const scopes = new Set(String(scope || "").split(/\s+/));
  return [CALENDAR_SCOPE, "https://www.googleapis.com/auth/calendar.calendarlist.readonly", "https://www.googleapis.com/auth/calendar.events.freebusy"].every(value => scopes.has(value));
}
