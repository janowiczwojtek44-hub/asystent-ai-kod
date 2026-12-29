import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";
import { memoryDb } from "./helpers-db.mjs";
import { isAppNotification } from "../src/lib/inbox/automated.mjs";
import { isReportTime, weeklyEmail } from "../src/lib/stats/weekly.mjs";

stub("@/lib/supabase/server", "export const createClient = async () => globalThis.client;");
stub("@/lib/supabase/organization", "export const getSingleOrganizationMembership = async () => globalThis.membership;");
process.env.NEXT_PUBLIC_APP_URL ||= "https://app.example";
const { runWeeklyReports } = await import("@/lib/stats/weekly-server");
const { PATCH } = await import("@/app/api/statistics/weekly/route");
const { NextRequest } = await import("next/server.js");

const report = (extra = {}) => ({ organization_id: "org-1", from: "2026-12-21", business: "Salon Ania", trade: "fryzjer", actor: "u1", channel: "gmail", to: "ania@example.com", has_hours: true,
  replies: { people: 23, written: 18, automated: 6 }, visits: { online: 12, after_hours: 5, done: 31, revenue_gr: 320000 },
  channels: [{ channel: "manual", visits: 20, revenue_gr: 200000 }, { channel: "instagram_dm", visits: 3, revenue_gr: 60000 }, { channel: "instagram_comments", visits: 1, revenue_gr: 24000 }, { channel: "gmail", visits: 2, revenue_gr: 30000 }], recovered: { count: 1, gr: 18000 }, ...extra });
const MONDAY = new Date("2026-12-28T07:15:00Z");

test("raport mówi to, co właściciel chce wiedzieć: odpowiedzi, rezerwacje po godzinach, pieniądze z Instagrama", () => {
  const { subject, body } = weeklyEmail(report(), { statsUrl: "https://app.example/statistics" });
  assert.equal(subject, "Twój tydzień: odpowiedź dostało 23 klientów, po godzinach wpadło 5 rezerwacji, Instagram: 840 zł");
  assert.equal(body.replace(/\u00a0/g, " "), `Dzień dobry! Tak wyglądał tydzień 21–27 grudnia w firmie Salon Ania.

Odpowiedź dostało 23 klientów. Asystent napisał 18 odpowiedzi, z tego 6 wysłał sam.

Po godzinach pracy wpadło 5 rezerwacji, a razem przez internet 12.

Instagram przyniósł Ci 840 zł (4 wizyty).

E-mail przyniósł Ci 300 zł (2 wizyty).

Odzyskane po odwołanych wizytach: 180 zł. Wolne miejsce zajęła inna osoba.

Razem 31 wizyt za 3 200 zł.

Więcej liczb: https://app.example/statistics

Ten raport przychodzi w poniedziałek rano. Możesz go wyłączyć w Statystykach.
Powiadomienie z aplikacji OgarniAI.`);
  assert.ok(isAppNotification(body), "raport nie wraca do Skrzynki jako wiadomość od klienta");
});

test("raport nie udaje: czego nie było, o tym nie pisze, a pusty tydzień mija bez maila", () => {
  const nothing = { replies: { people: 0, written: 0, automated: 0 }, visits: { online: 0, after_hours: 0, done: 0, revenue_gr: 0 }, channels: [], recovered: { count: 0, gr: 0 } };
  assert.equal(weeklyEmail(report(nothing)), null); assert.equal(weeklyEmail({ from: "2026-12-21" }), null);
  const one = weeklyEmail(report({ ...nothing, replies: { people: 1, written: 1, automated: 0 }, visits: { online: 3, after_hours: 3 }, has_hours: false }));
  assert.match(one.body, /Odpowiedź dostał 1 klient\. Asystent napisał 1 odpowiedź\./); assert.match(one.body, /Przez internet wpadły 3 rezerwacje\./); assert.doesNotMatch(one.body, /[Pp]o godzinach|Razem|Odzyskane|przyniósł/);
  assert.match(weeklyEmail(report({ ...nothing, visits: { done: 2 }, trade: null })).subject, /^Twój tydzień: 2 /);
  assert.match(weeklyEmail(report({ ...nothing, recovered: { count: 2, gr: 0 } })).body, /Odzyskane po odwołanych wizytach: 2 terminy\./);
});

test("pora raportu: tylko poniedziałek od 7 do 10 czasu polskiego", () => {
  for (const [at, expected] of [["2026-12-28T05:59:00Z", false], ["2026-12-28T06:00:00Z", true], ["2026-12-28T08:59:00Z", true], ["2026-12-28T09:00:00Z", false], ["2026-12-29T07:00:00Z", false], ["2026-07-06T05:00:00Z", true], ["2026-07-06T04:59:00Z", false]]) assert.equal(isReportTime(new Date(at)), expected, at);
});

test("raport trafia do kolejki raz, a błąd zapisu oddaje firmę do następnego taktu", async () => {
  const asked = [], world = (claimed, options = {}) => memoryDb({ scheduled_messages: [], business_profiles: [{ organization_id: "org-1", weekly_report: true, weekly_report_on: "2026-12-28" }, { organization_id: "org-2", weekly_report: true, weekly_report_on: "2026-12-28" }] }, { ...options, rpc: { claim_weekly_reports: args => { asked.push(args); return claimed; } } });
  const db = world([report(), report({ organization_id: "org-2", replies: null, visits: null, channels: null, recovered: null }), report({ organization_id: "org-3", channel: null }), report({ organization_id: "org-4", to: null })]);
  assert.deepEqual(await runWeeklyReports(db, new Date("2026-12-27T07:15:00Z")), { claimed: 0, queued: 0 }); assert.equal(asked.length, 0, "w niedzielę nie pytamy bazy");
  assert.deepEqual(await runWeeklyReports(db, MONDAY), { claimed: 4, queued: 1 });
  const [message] = db.tables.scheduled_messages;
  assert.deepEqual([message.organization_id, message.recipient, message.kind, message.visit_id, message.channel], ["org-1", "ania@example.com", "notice", null, "gmail"]); assert.match(message.body, /statistics\?okres=tydzien&dzien=2026-12-21/);
  const broken = world([report()], { broken: ({ table }) => table === "scheduled_messages" ? "57014" : null });
  assert.deepEqual(await runWeeklyReports(broken, MONDAY), { claimed: 1, queued: 0 }); assert.deepEqual(broken.tables.business_profiles.map(row => row.weekly_report_on), [null, "2026-12-28"]);
});

test("przełącznik zmienia tylko właściciel lub administrator, tylko w swojej firmie", async () => {
  const world = (role = "owner", user = { id: "u1" }) => {
    const db = memoryDb({ business_profiles: [{ organization_id: "org-1", weekly_report: false }, { organization_id: "org-2", weekly_report: false }] });
    globalThis.client = Object.assign(db, { auth: { getUser: async () => ({ data: { user } }) } }); globalThis.membership = { kind: "single", membership: { organization_id: "org-1", role } };
    return db;
  };
  const send = async (body, origin = "https://app.example") => { const response = await PATCH(new NextRequest("https://app.example/api/statistics/weekly", { method: "PATCH", headers: { origin, host: "app.example", "content-type": "application/json" }, body: JSON.stringify(body) })); return { ...(await response.json()), status: response.status }; };
  let db = world(); assert.deepEqual(await send({ enabled: true }), { enabled: true, status: 200 }); assert.deepEqual(db.tables.business_profiles.map(row => row.weekly_report), [true, false]);
  assert.equal((await send({ enabled: "tak" })).status, 400); assert.equal((await send({ enabled: true, organization_id: "org-2" })).status, 400); assert.equal((await send({ enabled: true }, "https://zly.example")).status, 403);
  db = world("member"); assert.equal((await send({ enabled: true })).status, 403); assert.equal(db.tables.business_profiles[0].weekly_report, false);
  world("owner", null); assert.equal((await send({ enabled: true })).status, 401);
});
