// Jeden wiersz, którego baza nigdy nie przyjmie, nie może zatrzymać wiadomości innych firm. Awaria bazy to co innego: wtedy próbujemy jeszcze raz.
import "./helpers-alias.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { memoryDb } from "./helpers-db.mjs";
import { processScheduledBatch } from "../src/lib/inbox/scheduled-runner.mjs";

process.env.OAUTH_TOKEN_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString("base64");
const { runVisitMessages } = await import("@/lib/booking/reminders");
const { runWeeklyReports } = await import("@/lib/stats/weekly-server");
const { queueMessages, queueRow } = await import("@/lib/booking/notify");
const { storeMail } = await import("@/lib/inbox/store");

const now = new Date("2027-03-09T16:00:00Z");
const brief = (firm, extra = {}) => ({ type: "brief", organization_id: firm, actor: "wlasciciel", channel: "gmail", to: `${firm}@example.com`, business: { name: firm, email: "" },
  visits: [{ startsAt: "2027-03-10T09:00:00Z", endsAt: "2027-03-10T10:00:00Z", title: "Strzyżenie", clientName: "Anna", status: "booked", kind: "visit", people: null, resource: "" }], ...extra });
const bad = firm => ({ table, op, values }) => table === "scheduled_messages" && op === "insert" && [values].flat().some(row => row.organization_id === firm) ? "23503" : null;
const world = (claimed, broken) => memoryDb({ booking_settings: claimed.map(item => ({ organization_id: item.organization_id, brief_sent_on: "2027-03-09" })), scheduled_messages: [] }, { rpc: { claim_visit_messages: claimed }, broken });

test("przypomnienia: zły wiersz jednej firmy odpada, a pozostałe wychodzą i nikt nie próbuje w kółko", async t => {
  t.mock.method(console, "error", () => {});
  const db = world([brief("pierwsza"), brief("zepsuta"), brief("druga")], bad("zepsuta"));
  assert.deepEqual(await runVisitMessages(db, 4, now), { claimed: 3, queued: 2 });
  assert.deepEqual(db.tables.scheduled_messages.map(row => row.organization_id), ["pierwsza", "druga"]);
  assert.deepEqual(db.tables.booking_settings.map(row => row.brief_sent_on), Array(3).fill("2027-03-09"), "oznaczenia zostają, więc ta sama paczka nie wróci za minutę");
});

test("przypomnienia: przy awarii bazy wszystkie wracają do kolejki", async () => {
  const db = world([brief("pierwsza"), brief("druga")], ({ table }) => table === "scheduled_messages" ? "network" : null);
  assert.deepEqual(await runVisitMessages(db, 4, now), { claimed: 2, queued: 0 });
  assert.deepEqual(db.tables.booking_settings.map(row => row.brief_sent_on), [null, null]);
});

test("wiadomości jednej wizyty: gdy zapisała się tylko część, reszty nie wysyłamy drugi raz razem z nią", async t => {
  t.mock.method(console, "error", () => {});
  const email = { subject: "Temat", body: "Treść" }, row = (firm, to) => queueRow({ organization_id: firm, actor: "a", channel: "gmail" }, null, to, email, now);
  let inserts = 0;
  // Paczka odpada przez zły wiersz, a w połowie zapisywania pojedynczo baza przestaje odpowiadać.
  const db = memoryDb({}, { broken: ({ op }) => op !== "insert" ? null : ++inserts === 1 ? "23514" : inserts >= 3 ? "network" : null });
  assert.deepEqual(await queueMessages(db, [[row("a", "klient@x.pl"), row("a", "wlasciciel@x.pl")], [], [row("b", "klient@y.pl")]]), { queued: 1, retry: [2] });
});

test("raport tygodniowy: zły wiersz nie cofa oznaczeń innych firm", async t => {
  t.mock.method(console, "error", () => {});
  const report = firm => ({ organization_id: firm, actor: "wlasciciel", channel: "gmail", to: `${firm}@example.com`, business: firm, from: "2027-03-01", replies: { people: 4, written: 3, automated: 1 }, visits: { online: 2, after_hours: 1, done: 3, revenue_gr: 30000 }, channels: [] });
  const claimed = ["pierwsza", "zepsuta"].map(report), db = memoryDb({ business_profiles: claimed.map(item => ({ organization_id: item.organization_id, weekly_report_on: "2027-03-08" })), scheduled_messages: [] },
    { rpc: { claim_weekly_reports: claimed }, broken: bad("zepsuta") });
  assert.deepEqual(await runWeeklyReports(db, new Date("2027-03-08T07:30:00Z")), { claimed: 2, queued: 1 });
  assert.deepEqual(db.tables.business_profiles.map(row => row.weekly_report_on), ["2027-03-08", "2027-03-08"]);
});

test("nowe maile: jeden, którego baza nie przyjmie, nie blokuje pozostałych, a awaria to null", async t => {
  t.mock.method(console, "error", () => {});
  const mail = id => ({ organization_id: "a", channel: "gmail", source_message_id: id }), rows = ["1", "zły", "3"].map(mail);
  const db = memoryDb({}, { broken: ({ values }) => [values].flat().some(row => row.source_message_id === "zły") ? "22P05" : null });
  assert.equal((await storeMail(db, rows)).length, 2);
  assert.deepEqual(db.tables.inbox_cases.map(row => row.source_message_id), ["1", "3"]);
  assert.equal(await storeMail(memoryDb({}, { broken: () => "network" }), rows), null);
  assert.deepEqual(await storeMail(db, []), []);
});

test("zaplanowane wiadomości: kłopot z zapisem jednego wyniku nie zatrzymuje następnych", async () => {
  const done = [], logs = [], rows = ["a", "b"].map(id => ({ id, attempts: 1 }));
  const result = await processScheduledBatch({ claim: async () => rows, send: async () => ({ ok: true }), finish: async (row, data) => { if (row.id === "a") throw new Error("test"); done.push([row.id, data.status]); }, log: entry => logs.push(entry.code) });
  assert.equal(result.sent, 2); assert.deepEqual(done, [["b", "sent"]]); assert.deepEqual(logs, ["result_not_saved"]);
});
