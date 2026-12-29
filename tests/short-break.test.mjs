// Chwilowa przerwa bazy to nie „odłączone konto”. Wiadomość czeka na następną próbę, a nie przepada z nieprawdziwym powodem.
import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";
import { memoryDb } from "./helpers-db.mjs";
import { nextScheduledStep, isTemporary } from "../src/lib/inbox/scheduled-status.mjs";
import { takeTurns } from "../src/lib/inbox/bounces.mjs";
import { isGoogleRateLimit } from "../src/lib/integrations/google-limits.mjs";
import { listGmailMessageIds } from "../src/lib/integrations/gmail-api.mjs";
import { listGoogleCalendars } from "../src/lib/integrations/google-calendar.mjs";

Object.assign(process.env, { OAUTH_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"), GOOGLE_CLIENT_ID: "test", GOOGLE_CLIENT_SECRET: "test", MICROSOFT_CLIENT_ID: "test", MICROSOFT_CLIENT_SECRET: "test" });
stub("@/lib/supabase/service", "export const createServiceClient = () => globalThis.db;");
stub("@/lib/release/public-mvp.mjs", "export const arePublicConnectorsEnabled = () => true; export const isPublicRelease = () => false;");
const { isOutage, mustReach, OutageError } = await import("@/lib/outage");
const { sendScheduledMessage, runScheduledMessages } = await import("@/lib/inbox/scheduled");
const { getGmailAutomationAccess } = await import("@/lib/integrations/gmail-server");
const { getOutlookAccessForOrganization } = await import("@/lib/integrations/outlook-server");

test("awaria to brak odpowiedzi, a odmowa bazy to odpowiedź", () => {
  for (const code of ["", undefined, "57014", "08006", "53300", "40001", "40P01", "55P03", "58030", "XX000", "PGRST000", "PGRST003"]) assert.equal(isOutage({ code }), true, String(code));
  for (const code of ["42501", "23505", "22P02", "P0002", "PGRST116", "PGRST202"]) assert.equal(isOutage({ code }), false, code);
  assert.equal(isOutage(null), false);
  assert.doesNotThrow(() => mustReach({ error: null }, { error: { code: "42501" } })); assert.throws(() => mustReach({ error: null }, { error: { code: "57014" } }), OutageError);
});

const row = channel => ({ id: "a", organization_id: "firma", created_by: "osoba", channel, case_id: null, recipient: "ola@wp.pl", subject: "Temat", body: "Treść", send_at: "", status: "sending", attempts: 1 });
const tables = () => ({ organization_members: [{ organization_id: "firma", user_id: "osoba", role: "owner" }], inbox_exclusions: [], organization_integrations: [], inbox_cases: [] });
const world = failing => globalThis.db = memoryDb(tables(), { rpc: { system_admin_resolve_feature_access: true }, broken: ({ table, rpc }) => failing.includes(table || rpc) ? "network" : null });

test("zaplanowana wiadomość czeka, gdy nie da się czegoś odczytać, i odpada, gdy konto naprawdę jest odłączone", async () => {
  for (const [channel, table] of [["gmail", "organization_members"], ["gmail", "inbox_exclusions"], ["gmail", "organization_integrations"], ["gmail", "system_admin_resolve_feature_access"], ["other_email", "organization_integrations"], ["imap_email", "get_inbox_provider_token_bundle"], ["whatsapp", "get_inbox_provider_token_bundle"]]) {
    const result = await sendScheduledMessage(world([table]), row(channel));
    assert.deepEqual([result.ok, result.outcome], [false, "retryable"], `${channel}: ${table}`);
    assert.equal(nextScheduledStep(result.code, result.outcome, 1, Date.now()).status, "scheduled", `${channel}: ${table}`);
  }
  for (const channel of ["gmail", "other_email", "imap_email", "whatsapp"]) assert.equal((await sendScheduledMessage(world([]), row(channel))).outcome, "permanent", channel);
  const reply = await sendScheduledMessage(world(["inbox_cases"]), { ...row("gmail"), case_id: "sprawa" }); assert.equal(reply.outcome, "retryable");
  assert.equal((await sendScheduledMessage(world([]), { ...row("gmail"), case_id: "sprawa" })).code, "case_not_found");
});

test("Gmail i Outlook mówią o przerwie, a nie o utraconym dostępie", async () => {
  for (const table of ["organization_members", "organization_integrations", "system_admin_resolve_feature_access"]) { world([table]); const access = await getGmailAutomationAccess("firma", "osoba"); assert.deepEqual([access.code, isTemporary(access.code)], ["database_unavailable", true], table); }
  world([]); assert.equal((await getGmailAutomationAccess("firma", "osoba")).code, "gmail_not_connected"); assert.equal(isTemporary("gmail_not_connected"), false);
  world(["organization_integrations"]); assert.equal((await getOutlookAccessForOrganization("firma", "osoba")).status, 503);
  world([]); assert.equal((await getOutlookAccessForOrganization("firma", "osoba")).status, 409);
});

test("wynik wysyłki zapisujemy do skutku, bo bez niego ktoś wysłałby wiadomość drugi raz", async t => {
  t.mock.method(console, "error", () => {}); t.mock.method(globalThis, "setTimeout", done => { done(); return 0; });
  let failures = 2;
  const message = { ...row("messenger"), channel: "messenger", status: "sending" };
  const db = globalThis.db = memoryDb({ ...tables(), scheduled_messages: [message] }, { rpc: { claim_due_scheduled_messages: [message] }, broken: ({ table, op }) => table === "scheduled_messages" && op === "update" && failures-- > 0 ? "network" : null });
  await runScheduledMessages(db, 1);
  assert.equal(db.tables.scheduled_messages[0].status, "failed"); assert.equal(db.tables.scheduled_messages[0].error_code, "channel_not_supported");
});

test("zwrotki: przy wielu firmach każda dostaje swoją turę", () => {
  const firms = ["a", "b", "c"];
  assert.deepEqual([0, 1, 2, 3].map(turn => takeTurns(firms, 1, turn)[0]), ["a", "b", "c", "a"]);
  assert.deepEqual(takeTurns(firms, 2, 1), ["c", "a"]); assert.deepEqual(takeTurns(["a"], 2, 5), ["a"]); assert.deepEqual(takeTurns([], 1, 3), []);
});

const google = (reason, status = 403) => async () => Response.json({ error: { code: status, errors: [{ reason }] } }, { status });
test("Google: za dużo zapytań to nie brak zgody", async () => {
  for (const reason of ["rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded", "quotaExceeded", "RATE_LIMIT_EXCEEDED"]) assert.equal(isGoogleRateLimit({ error: { errors: [{ reason }] } }), true, reason);
  assert.equal(isGoogleRateLimit({ error: { details: [{ reason: "RATE_LIMIT_EXCEEDED" }] } }), true);
  for (const payload of [null, {}, { error: "invalid_grant" }, { error: { errors: [{ reason: "insufficientPermissions" }] } }, { error: { errors: [null] } }]) assert.equal(isGoogleRateLimit(payload), false);
  const token = "t".repeat(40);
  await assert.rejects(listGmailMessageIds(token, { query: "in:inbox", fetchImpl: google("userRateLimitExceeded") }), error => error.outcome === "retryable" && error.status === 429);
  await assert.rejects(listGmailMessageIds(token, { query: "in:inbox", fetchImpl: google("insufficientPermissions") }), { code: "permission_denied" });
  await assert.rejects(listGoogleCalendars(token, { fetchImpl: google("rateLimitExceeded") }), { code: "google_unavailable" });
  await assert.rejects(listGoogleCalendars(token, { fetchImpl: google("forbidden") }), { code: "google_forbidden" });
});
