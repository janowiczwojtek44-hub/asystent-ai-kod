import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";
import { memoryDb } from "./helpers-db.mjs";

// Import poczty na bazie w pamięci: awaria bazy to nie to samo co „nie ma nic nowego”.
stub("@/lib/supabase/service", "export const createServiceClient = () => globalThis.mailDb;");
stub("@/lib/admin/feature-access", "export const isSystemAdministrator = async () => false; export const collectsInbox = async () => true;");
stub("@/lib/inbox/actor", `export const getInboxActor = async () => ({ ok: true, actor: { organizationId: "org-1", userId: "user-1" } });`);
stub("@/lib/integrations/gmail-server", `export const getGmailAutomationAccess = async () => ({ ok: true, email: "firma@example.com", accessToken: "test" });`);
stub("@/lib/integrations/gmail-api.mjs", `
  export class GmailApiError extends Error {}
  export const sendGmailReply = async () => {};
  export const getGmailMessage = async (_token, id) => ({ id, threadId: id, from: "Anna <anna@example.com>", subject: "Pytanie", body: "Ile kosztuje?", date: new Date(globalThis.mailbox[id]).toUTCString() });
  export const listGmailMessageIds = async (_token, { query }) => { const after = Number(/after:(\\d+)/.exec(query)[1]) * 1000; return { ids: Object.keys(globalThis.mailbox).filter(id => globalThis.mailbox[id] >= after).reverse(), truncated: false }; };
  export const listGmailMessages = async () => Object.keys(globalThis.mailbox).map(id => ({ id }));
  export const scanGmailMailbox = async () => ({ inbox: [], sent: [], since: null });
  export const listGmailSent = async () => { if (globalThis.sentMail === "awaria") throw new Error("test"); return globalThis.sentMail || []; };`);
const { processGmailAutomation } = await import("@/lib/automation/gmail");
const { POST } = await import("@/app/api/inbox/sync/route");
const { NextRequest } = await import("next/server");

const HOUR = 3_600_000, hours = count => Date.now() - count * HOUR;
const job = () => ({ organization_id: "org-1", automation_key: "gmail_monitor", interval_minutes: 5, scheduled_for: new Date().toISOString() });
const database = () => {
  const state = { broken: null };
  globalThis.mailbox = { stary: hours(20), nowy: hours(0.02) };
  globalThis.mailDb = memoryDb({ organization_members: [{ organization_id: "org-1", user_id: "user-1", role: "owner" }], inbox_exclusions: [],
    organization_integrations: [{ organization_id: "org-1", provider: "google_gmail", last_synced_at: new Date(hours(24)).toISOString() }] },
  { rpc: { system_admin_resolve_feature_access: true }, defaults: { inbox_cases: { reply_status: "none" } }, broken: ({ table, op }) => state.broken === `${op} ${table}` ? "network" : null });
  return Object.assign(state, { tables: globalThis.mailDb.tables });
};

test("gdy nie da się odczytać, dokąd doszliśmy, kursor zostaje na miejscu i stary mail nie przepada", async () => {
  const state = database(), before = state.tables.organization_integrations[0].last_synced_at;
  for (const table of ["organization_integrations", "inbox_exclusions", "inbox_cases"]) {
    state.broken = `select ${table}`;
    assert.equal((await processGmailAutomation(job())).status, "failed", table);
    assert.equal(state.tables.organization_integrations[0].last_synced_at, before, table);
  }
  state.broken = null;
  assert.equal((await processGmailAutomation(job())).status, "succeeded");
  assert.deepEqual(state.tables.inbox_cases.map(row => row.source_message_id).sort(), ["nowy", "stary"]);
  assert.notEqual(state.tables.organization_integrations[0].last_synced_at, before);
});

test("„Sprawdź teraz” przy awarii mówi o awarii, a nie „0 nowych”", async () => {
  const state = database(), ask = () => POST(new NextRequest("https://example.test/api/inbox/sync", { method: "POST", body: JSON.stringify({ channel: "gmail" }), headers: { origin: "https://example.test", host: "example.test" } }));
  state.broken = "select inbox_exclusions";
  const down = await ask(); assert.equal(down.status, 503); assert.match((await down.json()).error, /chwilowo/);
  state.broken = null;
  const up = await ask(); assert.equal(up.status, 200); assert.equal((await up.json()).added, 2);
});

test("odpowiedź z telefonu zamyka rozmowę w Skrzynce, a błąd tego sprawdzenia nie psuje pobierania poczty", async () => {
  const closed = [], state = database();
  globalThis.mailDb.rpc = async (name, args) => { if (name !== "close_answered_outside") return { data: true, error: null }; closed.push(...args.answers.map(answer => answer.id)); return { data: args.answers.map(answer => answer.id), error: null }; };
  globalThis.sentMail = "awaria";
  assert.equal((await processGmailAutomation(job())).status, "succeeded"); assert.equal(state.tables.inbox_cases.length, 2);
  globalThis.sentMail = [{ at: new Date(hours(1)).toISOString(), thread: "stary", to: ["anna@example.com"], references: [] }];
  assert.equal((await processGmailAutomation(job())).status, "succeeded");
  assert.deepEqual(closed, [state.tables.inbox_cases.find(row => row.source_message_id === "stary").id], "nowsza wiadomość dalej czeka");
  // „Sprawdź teraz” nie wysyła do AI wiadomości, na którą ktoś już odpisał.
  const fresh = database(); globalThis.mailDb.rpc = async (name, args) => ({ data: name === "close_answered_outside" ? args.answers.map(answer => answer.id) : true, error: null });
  const response = await POST(new NextRequest("https://example.test/api/inbox/sync", { method: "POST", body: JSON.stringify({ channel: "gmail" }), headers: { origin: "https://example.test", host: "example.test" } }));
  assert.deepEqual((await response.json()).caseIds, [fresh.tables.inbox_cases.find(row => row.source_message_id === "nowy").id]);
  globalThis.sentMail = null;
});
