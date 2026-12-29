// Reszta taktu co minutę: ile zadań zmieści się w limicie zapytań, kto jest pierwszy i czy błąd jednej kolejki nie zatrzymuje pozostałych.
import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";
import { memoryDb } from "./helpers-db.mjs";
import { COST, fits, queueOrder, TICK_REQUESTS } from "../src/lib/social/tick-budget.mjs";

const w = globalThis.w = {};
process.env.OAUTH_TOKEN_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString("base64");
stub("@/lib/supabase/service", "export const createServiceClient = () => globalThis.w.db;");
stub("@/lib/social/scheduler-auth.mjs", "export const hasValidSchedulerAuthorization = () => true;");
stub("@/lib/release/public-mvp.mjs", "export const arePublicConnectorsEnabled = () => true; export const isPublicRelease = () => false;");
stub("@/lib/booking/reminders", "export const runVisitMessages = async () => ({ claimed: 0, queued: 0 });");
stub("@/lib/booking/openings-server", "export const runVisitOpenings = async () => null;");
stub("@/lib/stats/weekly-server", "export const runWeeklyReports = async () => ({ claimed: 0, queued: 0 });");
stub("@/lib/plans/trial-reminder-server", "export const runTrialReminders = async () => ({ claimed: 0, queued: 0 });");
stub("@/lib/inbox/scheduled", "export const runScheduledMessages = async () => ({ claimed: globalThis.w.messages, sent: 0 }); export const checkScheduledBounces = async () => null;");
stub("@/lib/inbox/processor", "export const getOrganizationOperator = async () => 'osoba'; export const runInboxQueue = async () => { globalThis.w.did('skrzynka'); return globalThis.w.ai; };");
stub("@/lib/inbox/review-server", "export const abandonedReview = async () => { globalThis.w.did('przegląd'); return null; }, dropReview = async () => {}, stepReview = async () => null;");
stub("@/lib/integrations/imap-server", "export const syncImapMailbox = async (_db, firm) => { globalThis.w.did('imap ' + firm); if (firm === globalThis.w.badMailbox) throw new Error('test'); return { ok: true, added: 0, processed: 0 }; };");
stub("@/lib/automation/gmail", "export const processGmailAutomation = async (_job, { maxMails }) => { globalThis.w.did('gmail ' + maxMails); return { status: 'succeeded', errorCode: null, itemsFound: 0, itemsProcessed: 0, read: globalThis.w.read }; };");
stub("@/lib/quotes/server", "export const runQuoteMaintenance = async (_db, limit) => { globalThis.w.did('oferty ' + limit); return { expired: 0, followups: 0 }; };");
stub("@/lib/admin/feature-access", "export const collectsInbox = async () => true; export const isSystemAdministrator = async () => false;");
const { encryptOAuthTokens } = await import("@/lib/integrations/token-vault.mjs");
const { POST } = await import("@/app/api/internal/social-scheduler/route");
const { NextRequest } = await import("next/server.js");

const OLD = "2027-01-01T00:00:00.000Z", mailboxOf = organization_id => ({ organization_id, provider: "imap_mail", connection_status: "connected", last_synced_at: OLD });
const tick = async (t, { minute = "11", rpc = {}, tables = {}, broken, ...values } = {}) => {
  const calls = [], sizes = {};
  const claims = Object.fromEntries(["claim_due_social_jobs", "claim_due_ai_suggestion_jobs", "claim_due_automations"].map(name => [name, args => { sizes[name] = args.batch_size; return (rpc[name] || []).slice(0, args.batch_size); }]));
  const db = memoryDb({ organization_integrations: [], ...tables }, { rpc: { system_feature_is_enabled: true, finish_automation_run: null, ...rpc, ...claims }, broken });
  Object.assign(w, { db, messages: 0, ai: null, read: 0, badMailbox: null, did: name => calls.push(name) }, values);
  process.env.SOCIAL_SCHEDULER_SECRET = "x".repeat(40);
  t.mock.timers.enable({ apis: ["Date"], now: new Date(`2027-01-05T10:${minute}:00Z`) }); const errors = t.mock.method(console, "error", () => {});
  const response = await POST(new NextRequest("http://localhost/api/internal/social-scheduler", { method: "POST" }));
  t.mock.timers.reset(); errors.mock.restore();
  return { status: response.status, body: await response.json(), calls, sizes, db };
};

test("kolejność: skrzynka co drugi raz pierwsza, a każda z pozostałych kiedyś otwiera takt", () => {
  const others = ["gmail", "imap", "posts", "suggestions", "review", "quotes"], first = new Set();
  for (let minute = 0; minute < 48; minute += 1) {
    const order = queueOrder(others, minute);
    assert.deepEqual([...order].sort(), ["inbox", ...others].sort(), "nikt nie znika");
    if (Math.floor(minute / 2) % 2 === 0) assert.equal(order[0], "inbox"); else { assert.equal(order.at(-1), "inbox"); first.add(order[0]); }
    // W parzystej minucie wysyłka bywa duża i kolejki nie ruszają. Nieparzysta musi więc sama obsłużyć każdego.
    if (minute % 2) assert.deepEqual(order, queueOrder(others, minute - 1));
  }
  assert.deepEqual([...first].sort(), [...others].sort());
});

test("ile się zmieści", () => {
  assert.deepEqual([fits(38, 16, 2), fits(20, 16, 2), fits(15, 16, 2), fits(-5, 16, 2), fits(100, 9, 2)], [2, 1, 0, 0, 2]);
  for (const [name, cost] of Object.entries(COST)) assert.ok(cost <= TICK_REQUESTS, `${name} zmieści się w pustym takcie`);
});

test("awaria jednej kolejki nie zatrzymuje pozostałych, a takt i tak zgłasza błąd", async t => {
  for (const name of ["claim_due_automations", "system_feature_is_enabled", "claim_due_ai_suggestion_jobs", "organization_integrations"]) {
    const { status, calls } = await tick(t, { broken: ({ table, rpc }) => (table || rpc) === name ? "57014" : null });
    assert.equal(status, 503, name);
    for (const other of ["skrzynka", "przegląd"]) assert.ok(calls.includes(other), `${name}: ${other}`);
    assert.ok(calls.some(call => call.startsWith("oferty")), name);
  }
  const { status, calls } = await tick(t); assert.equal(status, 200); assert.ok(calls.includes("skrzynka"));
});

test("po odpowiedzi AI i dwóch wiadomościach nie zaczynamy tego, co się już nie zmieści", async t => {
  const jobs = ["a", "b"].map(run_id => ({ run_id, automation_key: "gmail_monitor", organization_id: run_id }));
  // 38 − 20 (wiadomości) = 18 na wszystko.
  const busy = await tick(t, { minute: "13", messages: 2, ai: { ok: true }, rpc: { claim_due_automations: jobs }, tables: { organization_integrations: [mailboxOf("firma")] } });
  const spent = busy.calls.reduce((sum, call) => sum + (call === "skrzynka" ? COST.inbox : call.startsWith("imap") ? COST.imap : call.startsWith("gmail") ? COST.gmail + Number(call.split(" ")[1]) * COST.mail : 0), 0);
  assert.ok(spent <= TICK_REQUESTS - 2 * COST.message, `${spent}: ${busy.calls}`);
  const calm = await tick(t, { rpc: { claim_due_automations: jobs } });
  assert.equal(calm.sizes.claim_due_automations, 2, "w spokojnym takcie obie firmy"); assert.equal(calm.calls.filter(call => call.startsWith("gmail")).length, 2);
});

test("skrzynka, której nie dało się sprawdzić, idzie na koniec kolejki", async t => {
  const { status, db, calls } = await tick(t, { badMailbox: "zepsuta", tables: { organization_integrations: [mailboxOf("zepsuta"), mailboxOf("dobra")] } });
  assert.equal(status, 200); assert.ok(calls.includes("imap dobra"));
  assert.notEqual(db.tables.organization_integrations.find(row => row.organization_id === "zepsuta").last_synced_at, OLD);
});

const job = { job_id: "zadanie", organization_id: "firma", post_id: "post", platform: "facebook", post_body: "Tekst", idempotency_key: "k", lease_token: "l", attempt_number: 1 };
const finished = db => db.calls.filter(call => call.rpc === "finish_social_job").map(call => call.args);
const bundle = encryptOAuthTokens({ access_token: "test", scope: "pages_manage_posts", pages: [{ id: "123", accessToken: "p".repeat(40), tasks: ["CREATE_CONTENT"] }] }, process.env.OAUTH_TOKEN_ENCRYPTION_KEY, "firma:meta");
const connected = () => ({ organization_integrations: [{ organization_id: "firma", provider: "meta", connection_status: "connected", selected_meta_page_id: "123" }], organization_members: [{ organization_id: "firma", user_id: "osoba", role: "owner" }] });
const publishing = extra => ({ tables: connected(), rpc: { claim_due_social_jobs: [job], finish_social_job: "queued", system_admin_resolve_feature_access: true, get_meta_token_bundle: bundle }, ...extra });

test("zaplanowany post przy przerwie w bazie czeka na następną próbę, zamiast przepaść", async t => {
  const requests = [], network = t.mock.method(globalThis, "fetch", async url => { requests.push(String(url)); return Response.json({ id: "123_456" }); });
  for (const name of ["organization_members", "system_admin_resolve_feature_access", "get_meta_token_bundle", "social_post_media"]) {
    const { db } = await tick(t, publishing({ broken: ({ table, rpc }) => (table || rpc) === name ? "network" : null }));
    assert.deepEqual([finished(db)[0].result, finished(db)[0].failure_code], ["retryable_failure", "database_unavailable"], name);
  }
  assert.equal(requests.length, 0, "nic nie wyszło na Facebooka");
  const { db: done } = await tick(t, publishing()); assert.deepEqual([finished(done)[0].result, finished(done)[0].provider_post_identifier], ["published", "123_456"]);
  network.mock.restore();
  const { db } = await tick(t, { rpc: { claim_due_social_jobs: [job], finish_social_job: "failed" } });
  assert.equal(finished(db)[0].result, "permanent_failure", "bez połączonego Facebooka nie ma na co czekać");
});

test("wynik publikacji zapisujemy do skutku", async t => {
  let failures = 2; t.mock.method(globalThis, "setTimeout", done => { done(); return 0; });
  const { db, body } = await tick(t, { rpc: { claim_due_social_jobs: [job], finish_social_job: "failed" }, broken: ({ rpc }) => rpc === "finish_social_job" && failures-- > 0 ? "network" : null });
  assert.equal(finished(db).length, 3); assert.equal(JSON.stringify(body).includes("lease_finalize_failed"), false);
});

test("propozycje postów przy przerwie w bazie wracają do kolejki, a wyłączone kończą się od razu", async t => {
  const suggestion = { job_id: "s", organization_id: "firma", actor_user_id: "osoba", scheduled_for: OLD, platforms: ["facebook"], suggestions_per_platform: 1, lease_token: "l", attempt_number: 1 };
  const network = t.mock.method(globalThis, "fetch", async () => { throw new TypeError("fetch failed"); });
  const outcome = async (broken, enabled = true) => {
    const { db } = await tick(t, { tables: { organization_social_settings: [{ organization_id: "firma", suggestions_enabled: enabled }], business_profiles: [{ organization_id: "firma", business_name: "Salon" }] }, rpc: { claim_due_ai_suggestion_jobs: [suggestion] }, broken });
    const { result, failure_code } = db.calls.find(call => call.rpc === "finish_ai_suggestion_job").args; return [result, failure_code];
  };
  for (const name of ["organization_social_settings", "business_profiles", "social_posts"]) assert.deepEqual(await outcome(({ table }) => table === name ? "network" : null), ["retryable", "database_unavailable"], name);
  assert.deepEqual(await outcome(undefined, false), ["failed", "automation_disabled"]);
  network.mock.restore();
});
