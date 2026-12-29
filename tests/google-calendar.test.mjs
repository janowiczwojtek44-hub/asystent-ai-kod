import test from "node:test";
import assert from "node:assert/strict";
import {
  canManageGoogleCalendarRole,
  cancelGoogleEvent,
  createGoogleEvent,
  createGoogleEventIfAvailable,
  getGoogleFreeBusy,
  GoogleCalendarError,
  hasCalendarScopes,
  hasTimeConflict,
  isCalendarWriter,
  listGoogleCalendars,
  listGoogleEvents,
  refreshGoogleAccessToken,
  resolveSoleManagedOrganization,
  updateGoogleEvent,
  updateGoogleEventIfAvailable,
} from "../src/lib/integrations/google-calendar.mjs";
import { matchesOAuthState } from "../src/lib/integrations/oauth-state.mjs";
import { createPkceChallenge } from "../src/lib/integrations/oauth-state.mjs";
import { createHash } from "node:crypto";

const json = (payload, status = 200) => new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });

test("OAuth state matches only the same value and rejects missing or differently sized input", () => {
  assert.equal(matchesOAuthState("a-random-state", "a-random-state"), true);
  assert.equal(matchesOAuthState("a-random-state", "a-random-statf"), false);
  assert.equal(matchesOAuthState("short", "longer"), false);
  assert.equal(matchesOAuthState(null, "expected"), false);
});

test("PKCE challenge uses S256 over the server-side verifier", () => {
  const verifier = "a-valid-random-verifier-value-for-pkce-0123456789";
  const expected = createHash("sha256").update(verifier, "utf8").digest("base64url");
  assert.equal(createPkceChallenge(verifier), expected);
});

test("OAuth scope validation requires event, calendar-list and free-busy permissions", () => {
  const scopes = "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events.freebusy";
  assert.equal(hasCalendarScopes(scopes), true);
  assert.equal(hasCalendarScopes("https://www.googleapis.com/auth/calendar.events"), false);
});

test("only organization owners and admins may manage integration actions", () => {
  assert.equal(canManageGoogleCalendarRole("owner"), true);
  assert.equal(canManageGoogleCalendarRole("admin"), true);
  assert.equal(canManageGoogleCalendarRole("member"), false);
  assert.equal(canManageGoogleCalendarRole("billing"), false);
});

test("tenant isolation rejects a member with multiple organizations, a different user, or a member role", () => {
  assert.equal(resolveSoleManagedOrganization([{ user_id: "user-a", organization_id: "org-a", role: "owner" }], "user-a"), "org-a");
  assert.equal(resolveSoleManagedOrganization([
    { user_id: "user-a", organization_id: "org-a", role: "owner" },
    { user_id: "user-a", organization_id: "org-b", role: "admin" },
  ], "user-a"), null);
  assert.equal(resolveSoleManagedOrganization([{ user_id: "user-b", organization_id: "org-a", role: "owner" }], "user-a"), null);
  assert.equal(resolveSoleManagedOrganization([{ user_id: "user-a", organization_id: "org-a", role: "member" }], "user-a"), null);
});

test("calendar write capability is limited to owner and writer access roles", () => {
  assert.equal(isCalendarWriter("owner"), true);
  assert.equal(isCalendarWriter("writer"), true);
  assert.equal(isCalendarWriter("reader"), false);
  assert.equal(isCalendarWriter("freeBusyReader"), false);
});

test("expired OAuth tokens refresh while retaining a refresh token when Google omits a replacement", async () => {
  let requestBody;
  const result = await refreshGoogleAccessToken({ access_token: "old", refresh_token: "refresh-keep", scope: "scope", token_type: "Bearer" }, {
    clientId: "client", clientSecret: "secret",
    fetchImpl: async (_url, init) => { requestBody = new URLSearchParams(init.body); return json({ access_token: "fresh", expires_in: 3600 }); },
  });
  assert.equal(requestBody.get("grant_type"), "refresh_token");
  assert.equal(result.tokens.access_token, "fresh");
  assert.equal(result.tokens.refresh_token, "refresh-keep");
  assert.ok(Date.parse(result.expiresAt) > Date.now());
});

test("an invalid Google refresh grant requires reauthorization", async () => {
  await assert.rejects(() => refreshGoogleAccessToken({ refresh_token: "expired" }, {
    clientId: "client", clientSecret: "secret", fetchImpl: async () => json({ error: "invalid_grant" }, 400),
  }), error => error instanceof GoogleCalendarError && error.code === "reauthorization_required" && error.status === 401);
});

test("calendar list is paginated and exposes only non-secret calendar metadata", async () => {
  let calls = 0;
  const calendars = await listGoogleCalendars("access", { fetchImpl: async url => {
    calls++;
    if (String(url).includes("pageToken")) return json({ items: [{ id: "second", summary: "Oddział", accessRole: "writer" }] });
    return json({ items: [{ id: "first", summary: "Główny", primary: true, accessRole: "owner", secret: "must-not-return" }], nextPageToken: "next" });
  } });
  assert.equal(calls, 2);
  assert.equal(calendars[0].primary, true);
  assert.equal("secret" in calendars[0], false);
  assert.equal(calendars[1].id, "second");
});

test("event reads return live Google events and omit cancelled records", async () => {
  const result = await listGoogleEvents("access", "calendar@example.com", {
    timeMin: "2026-01-01T00:00:00Z", timeMax: "2026-01-02T00:00:00Z",
    fetchImpl: async url => {
      assert.match(String(url), /calendar%40example\.com/);
      return json({ items: [
        { id: "event-one", summary: "Wizyta", status: "confirmed", start: { dateTime: "2026-01-01T10:00:00+01:00" }, end: { dateTime: "2026-01-01T11:00:00+01:00" } },
        { id: "cancelled", status: "cancelled" },
      ] });
    },
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].summary, "Wizyta");
});

test("availability detects overlapping Google busy periods and permits adjacent periods", () => {
  const busy = [{ start: "2026-01-01T10:00:00Z", end: "2026-01-01T11:00:00Z" }];
  assert.equal(hasTimeConflict(busy, "2026-01-01T10:30:00Z", "2026-01-01T11:30:00Z"), true);
  assert.equal(hasTimeConflict(busy, "2026-01-01T11:00:00Z", "2026-01-01T12:00:00Z"), false);
});

test("free-busy requests target only the selected Google calendar", async () => {
  let requestPayload;
  const busy = await getGoogleFreeBusy("access", "org-calendar", {
    timeMin: "2026-01-01T10:00:00Z", timeMax: "2026-01-01T11:00:00Z",
    fetchImpl: async (_url, init) => { requestPayload = JSON.parse(init.body); return json({ calendars: { "org-calendar": { busy: [{ start: "2026-01-01T10:15:00Z", end: "2026-01-01T10:45:00Z" }] } } }); },
  });
  assert.deepEqual(requestPayload.items, [{ id: "org-calendar" }]);
  assert.equal(busy.length, 1);
});

test("event writes are confirmed only by a confirmed Google response", async () => {
  const saved = await createGoogleEvent("access", "calendar-id", { summary: "Consultation" }, { fetchImpl: async (_url, init) => {
    assert.equal(init.method, "POST");
    return json({ id: "event-created", status: "confirmed", summary: "Consultation" });
  } });
  assert.equal(saved.id, "event-created");
  await assert.rejects(() => createGoogleEvent("access", "calendar-id", { summary: "No confirmation" }, { fetchImpl: async () => json({ status: "tentative" }) }), error => error.code === "write_unconfirmed");
});

test("a busy interval blocks event creation before any write request is sent", async () => {
  const methods = [];
  await assert.rejects(() => createGoogleEventIfAvailable("access", "calendar-id", {
    summary: "Conflicting appointment", start: { dateTime: "2026-01-01T10:30:00Z" }, end: { dateTime: "2026-01-01T11:30:00Z" },
  }, { fetchImpl: async (url, init) => {
    methods.push(init.method);
    assert.match(String(url), /freeBusy$/);
    return json({ calendars: { "calendar-id": { busy: [{ start: "2026-01-01T10:00:00Z", end: "2026-01-01T11:00:00Z" }] } } });
  } }), error => error.code === "slot_unavailable" && error.status === 409);
  assert.deepEqual(methods, ["POST"]);
});

test("idempotent event creation tags Google events and checks availability before the first write", async () => {
  const calls = [];
  const key = "8eaf28f0-6080-4b74-a945-5baed9ab20a3";
  const requestHash = "a".repeat(64);
  const saved = await createGoogleEventIfAvailable("access", "calendar-id", {
    summary: "Konsultacja", description: "Opis", start: { dateTime: "2026-01-01T10:00:00Z" }, end: { dateTime: "2026-01-01T11:00:00Z" },
  }, { idempotencyKey: key, requestHash, fetchImpl: async (url, init) => {
    calls.push({ url: String(url), method: init.method });
    if (String(url).includes("privateExtendedProperty")) return json({ items: [] });
    if (String(url).endsWith("/freeBusy")) return json({ calendars: { "calendar-id": { busy: [] } } });
    const payload = JSON.parse(init.body);
    assert.equal(payload.extendedProperties.private.asystent_ai_idempotency_key, key);
    assert.equal(payload.extendedProperties.private.asystent_ai_request_hash, requestHash);
    return json({ id: "event-one", status: "confirmed", summary: payload.summary });
  } });
  assert.equal(saved.id, "event-one");
  assert.equal(calls.length, 3);
  assert.equal(calls[1].method, "POST");
  assert.equal(calls[2].method, "POST");
});

test("retry with the same idempotency key returns the matching Google event without a second write", async () => {
  const key = "8eaf28f0-6080-4b74-a945-5baed9ab20a3";
  const requestHash = "b".repeat(64);
  let calls = 0;
  const saved = await createGoogleEventIfAvailable("access", "calendar-id", {
    summary: "Konsultacja", start: { dateTime: "2026-01-01T10:00:00Z" }, end: { dateTime: "2026-01-01T11:00:00Z" },
  }, { idempotencyKey: key, requestHash, fetchImpl: async url => {
    calls++;
    assert.match(String(url), /privateExtendedProperty/);
    return json({ items: [{ id: "existing-event", summary: "Konsultacja", status: "confirmed", extendedProperties: { private: { asystent_ai_request_hash: requestHash } } }] });
  } });
  assert.equal(saved.id, "existing-event");
  assert.equal(calls, 1);
});

test("idempotency key cannot be reused for a different event request", async () => {
  await assert.rejects(() => createGoogleEventIfAvailable("access", "calendar-id", {
    summary: "Inna konsultacja", start: { dateTime: "2026-01-01T10:00:00Z" }, end: { dateTime: "2026-01-01T11:00:00Z" },
  }, { idempotencyKey: "8eaf28f0-6080-4b74-a945-5baed9ab20a3", requestHash: "c".repeat(64), fetchImpl: async () => json({ items: [
    { id: "existing-event", status: "confirmed", extendedProperties: { private: { asystent_ai_request_hash: "d".repeat(64) } } },
  ] }) }), error => error.code === "idempotency_conflict" && error.status === 409);
});

test("retry cannot recreate an event cancelled in Google with the same idempotency key", async () => {
  await assert.rejects(() => createGoogleEventIfAvailable("access", "calendar-id", {
    summary: "Odwołana konsultacja", start: { dateTime: "2026-01-01T10:00:00Z" }, end: { dateTime: "2026-01-01T11:00:00Z" },
  }, { idempotencyKey: "8eaf28f0-6080-4b74-a945-5baed9ab20a3", requestHash: "e".repeat(64), fetchImpl: async url => {
    assert.match(String(url), /showDeleted=true/);
    return json({ items: [{ id: "cancelled-event", status: "cancelled", extendedProperties: { private: { asystent_ai_request_hash: "e".repeat(64) } } }] });
  } }), error => error.code === "idempotency_conflict" && error.status === 409);
});

test("updating an event checks other events first and excludes only the event being moved", async () => {
  const methods = [];
  const fetchImpl = async (url, init) => {
    methods.push(init.method);
    if (String(url).includes("/events?")) return json({ items: [
      { id: "event-self", summary: "Existing", status: "confirmed", start: { dateTime: "2026-01-01T10:00:00Z" }, end: { dateTime: "2026-01-01T11:00:00Z" } },
      { id: "event-other", summary: "Other", status: "confirmed", start: { dateTime: "2026-01-01T10:30:00Z" }, end: { dateTime: "2026-01-01T11:30:00Z" } },
    ] });
    return json({ id: "event-self", status: "confirmed", summary: "Moved" });
  };
  await assert.rejects(() => updateGoogleEventIfAvailable("access", "calendar-id", "event-self", {
    summary: "Moved", start: { dateTime: "2026-01-01T10:30:00Z" }, end: { dateTime: "2026-01-01T11:30:00Z" },
  }, { fetchImpl }), error => error.code === "slot_unavailable");
  assert.deepEqual(methods, ["GET"]);
  assert.equal(typeof updateGoogleEvent, "function");
});

test("events can be updated and cancelled through the provider API", async () => {
  const methods = [];
  const fetchImpl = async (_url, init) => { methods.push(init.method); return init.method === "DELETE" ? new Response(null, { status: 204 }) : json({ id: "event-edit", status: "confirmed" }); };
  const updated = await updateGoogleEvent("access", "calendar-id", "event-edit", { summary: "New title" }, { fetchImpl });
  assert.equal(updated.status, "confirmed");
  assert.equal(await cancelGoogleEvent("access", "calendar-id", "event-edit", { fetchImpl }), true);
  assert.deepEqual(methods, ["PATCH", "DELETE"]);
});

test("Google authorization errors are surfaced as reauthorization failures", async () => {
  await assert.rejects(() => listGoogleCalendars("expired", { fetchImpl: async () => json({}, 401) }), error => error.code === "reauthorization_required");
});
