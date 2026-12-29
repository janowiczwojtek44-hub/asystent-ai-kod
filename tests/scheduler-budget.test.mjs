// Jeden takt może wykonać 50 zapytań na zewnątrz. Zwolniony termin zużywa ich kilkanaście, więc w tym samym takcie wysyłamy mniej wiadomości i na tym kończymy.
import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";

const steps = globalThis.steps = { opening: null, claimed: 0, calls: [] };
stub("@/lib/supabase/service", "export const createServiceClient = () => ({ rpc: async name => { globalThis.steps.calls.push(name); return { data: [], error: null }; } });");
stub("@/lib/social/scheduler-auth.mjs", "export const hasValidSchedulerAuthorization = () => true;");
stub("@/lib/release/public-mvp.mjs", "export const arePublicConnectorsEnabled = () => false; export const isPublicRelease = () => false;");
stub("@/lib/booking/reminders", "export const runVisitMessages = async () => ({ claimed: 0, queued: 0 });");
stub("@/lib/booking/openings-server", "export const runVisitOpenings = async () => { if (globalThis.steps.opening instanceof Error) throw globalThis.steps.opening; return globalThis.steps.opening; };");
stub("@/lib/stats/weekly-server", "export const runWeeklyReports = async () => ({ claimed: 0, queued: 0 });");
stub("@/lib/plans/trial-reminder-server", "export const runTrialReminders = async () => ({ claimed: 0, queued: 0 });");
stub("@/lib/inbox/scheduled", "export const runScheduledMessages = async (service, limit) => { globalThis.steps.calls.push(`wysyłka ${limit}`); return { claimed: Math.min(limit, globalThis.steps.claimed), sent: 0 }; }; export const checkScheduledBounces = async () => null;");
stub("@/lib/inbox/processor", "export const getOrganizationOperator = async () => null; export const runInboxQueue = async () => { globalThis.steps.calls.push('skrzynka'); return null; };");
stub("@/lib/inbox/review-server", "export const abandonedReview = async () => null, dropReview = async () => {}, stepReview = async () => null;");
stub("@/lib/integrations/imap-server", "export const syncImapMailbox = async () => ({ ok: true, added: 0, processed: 0 });");
stub("@/lib/automation/gmail", "export const processGmailAutomation = async () => ({ status: 'idle' });");
stub("@/lib/quotes/server", "export const runQuoteMaintenance = async () => null;");
const { POST } = await import("@/app/api/internal/social-scheduler/route");
const { NextRequest } = await import("next/server.js");

const tick = async (t, minute, values) => {
  Object.assign(steps, { opening: null, claimed: 0, calls: [] }, values);
  process.env.SOCIAL_SCHEDULER_SECRET = "x".repeat(40);
  t.mock.timers.enable({ apis: ["Date"], now: new Date(`2027-01-05T10:${minute}:00Z`) }); t.mock.method(console, "error", () => {});
  const response = await POST(new NextRequest("http://localhost/api/internal/social-scheduler", { method: "POST" }));
  t.mock.timers.reset();
  return { body: await response.json(), calls: steps.calls };
};

for (const minute of ["10", "11"]) test(`minuta ${minute}: po zwolnionym terminie wychodzą najwyżej dwie wiadomości, a reszta kolejek czeka na następny takt`, async t => {
  const { body, calls } = await tick(t, minute, { opening: { offered: 5 }, claimed: 5 });
  assert.deepEqual(calls, ["wysyłka 2"]);
  assert.deepEqual(body.visitOpenings, { offered: 5 });
});

test("bez zwolnionego terminu parzysta minuta wysyła cztery wiadomości, a nieparzysta dwie i idzie dalej", async t => {
  assert.deepEqual((await tick(t, "10", { claimed: 9 })).calls, ["wysyłka 4"]);
});

test("nieparzysta minuta robi też pozostałe kolejki", async t => {
  const { calls } = await tick(t, "11", { claimed: 9 });
  assert.equal(calls[0], "wysyłka 2"); assert.ok(calls.includes("skrzynka"));
});

test("błąd przy zwolnionych terminach nie zatrzymuje pozostałych kolejek", async t => {
  const { calls } = await tick(t, "11", { opening: new Error("visit_openings_unavailable") });
  assert.ok(calls.includes("skrzynka"));
});
