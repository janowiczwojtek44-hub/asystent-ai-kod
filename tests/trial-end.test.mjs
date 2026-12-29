import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";
import { memoryDb } from "./helpers-db.mjs";

// Koniec okresu próbnego: wiadomości przychodzą dalej, a właściciel dowiaduje się o końcu wcześniej.
stub("@/lib/supabase/service", "export const createServiceClient = () => globalThis.service;");
const { collectsInbox } = await import("@/lib/admin/feature-access");

test("czy serwer odbiera wiadomości firmy, wie baza: jedno pytanie, a bez odpowiedzi nie zgadujemy", async () => {
  const ask = async (answer, options) => { const db = memoryDb({}, { rpc: { collects_inbox: answer }, ...options }); return [await collectsInbox(db, "org-1"), db.calls.map(call => call.rpc)]; };
  assert.deepEqual(await ask(true), [true, ["collects_inbox"]]);
  assert.equal((await ask(false))[0], false, "po 30 dniach albo po zatrzymaniu przez właściciela");
  assert.equal((await ask(true, { broken: () => "57014" }))[0], false);
});

stub("@/lib/supabase/server", "export const createClient = async () => globalThis.client;");
stub("@/lib/supabase/organization", "export const getSingleOrganizationMembership = async () => globalThis.membership;");
process.env.NEXT_PUBLIC_APP_URL ||= "https://app.example";
const { trialEndingEmail } = await import("../src/lib/plans/trial-reminder.mjs");
const { isAppNotification } = await import("../src/lib/inbox/automated.mjs");
const { runTrialReminders } = await import("@/lib/plans/trial-reminder-server");
const { DELETE } = await import("@/app/api/plans/collecting/route");
const { NextRequest } = await import("next/server.js");

const trial = (extra = {}) => ({ assignment_id: "a-1", organization_id: "org-1", ends_at: "2027-01-10T11:00:00Z", business: "Salon Ania", actor: "u1", channel: "gmail", to: "ania@example.com", written: 43, ...extra });
const AT = new Date("2027-01-07T09:20:00Z");

test("e-mail przed końcem próby mówi, ile asystent napisał, ile osób czeka i co będzie dalej", () => {
  const { subject, body } = trialEndingEmail(trial(), { waiting: 6, plansUrl: "https://app.example/plans" });
  assert.equal(subject, "Okres próbny kończy się 10 stycznia");
  assert.equal(body, `Dzień dobry! Okres próbny w firmie Salon Ania kończy się 10 stycznia.

W czasie próby asystent napisał 43 odpowiedzi, a teraz na odpowiedź czeka 6 klientów.

Potem niczego nie usuniemy. Wiadomości od klientów będą przychodzić jeszcze przez 30 dni, tylko asystent przestanie odpisywać.

Żeby odpisywał dalej bez przerwy, zamów plan: https://app.example/plans

Powiadomienie z aplikacji OgarniAI.`);
  assert.ok(isAppNotification(body), "nie wraca do skrzynki jako wiadomość od klienta");
  assert.doesNotMatch(trialEndingEmail(trial({ written: 0, business: null })).body, /napisał|czeka|firmie|undefined|null|\n\n\n/, "bez liczb nie wymyślamy zdania");
});

test("e-mail o końcu próby wychodzi raz, a błąd zapisu oddaje próbę do następnej godziny", async () => {
  const asked = [], waiting = Array.from({ length: 2 }, (_, index) => ({ id: `c${index}`, organization_id: "org-1", channel: "gmail", sender: `klient${index}@example.com`, subject: "Termin", source_thread_id: `t${index}`, received_at: "2027-01-06T10:00:00Z", category_keys: [], status: "new", reply_status: "none" }));
  const world = (claimed, options = {}) => memoryDb({ scheduled_messages: [], inbox_cases: structuredClone(waiting), system_admin_package_assignments: [{ assignment_id: "a-1", reminded_at: "teraz" }, { assignment_id: "a-9", reminded_at: "teraz" }] }, { rpc: { claim_trial_reminders: args => { asked.push(args); return claimed; } }, ...options });
  let db = world([trial(), trial({ assignment_id: "a-2", organization_id: "org-2", channel: null })]);
  assert.deepEqual(await runTrialReminders(db, new Date("2027-01-07T09:21:00Z")), { claimed: 0, queued: 0 }); assert.equal(asked.length, 0, "poza jedną minutą w godzinie nie pytamy bazy");
  assert.deepEqual(await runTrialReminders(db, AT), { claimed: 2, queued: 1 });
  const [message] = db.tables.scheduled_messages;
  assert.deepEqual([message.organization_id, message.recipient, message.kind, message.channel], ["org-1", "ania@example.com", "notice", "gmail"]);
  assert.match(message.body, /czekają 2 klienci/); assert.match(message.body, /\/plans/);
  db = world([trial()], { broken: ({ table }) => table === "scheduled_messages" ? "57014" : null });
  assert.deepEqual(await runTrialReminders(db, AT), { claimed: 1, queued: 0 });
  assert.deepEqual(db.tables.system_admin_package_assignments.map(row => row.reminded_at), [null, "teraz"]);
});

test("odbieranie wiadomości po próbie zatrzymuje tylko zalogowana osoba, o roli decyduje baza", async () => {
  const send = async ({ user = { id: "u1" }, error = null, origin = "https://app.example" } = {}) => {
    const db = memoryDb({}, { rpc: { stop_inbox_collecting: null } }), rpc = db.rpc;
    globalThis.client = Object.assign(db, { rpc: async (name, args) => { const answer = await rpc(name, args); return error ? { data: null, error: { code: error } } : answer; }, auth: { getUser: async () => ({ data: { user } }) } }); globalThis.membership = { kind: "single", membership: { organization_id: "org-1", role: "owner" } };
    const response = await DELETE(new NextRequest("https://app.example/api/plans/collecting", { method: "DELETE", headers: { origin, host: "app.example" } }));
    return [response.status, db.calls.filter(call => call.rpc).map(call => call.args)];
  };
  assert.deepEqual(await send(), [200, [{ target_organization_id: "org-1" }]]);
  assert.equal((await send({ error: "42501" }))[0], 403); assert.equal((await send({ error: "57014" }))[0], 503);
  assert.deepEqual(await send({ user: null }), [401, []]); assert.deepEqual(await send({ origin: "https://zly.example" }), [403, []]);
});
