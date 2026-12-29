// Przypomnienia w tle na atrapie bazy: co trafia do kolejki, co przy błędzie i ile zapytań kosztuje wysyłka.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "./helpers-alias.mjs";

process.env.OAUTH_TOKEN_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString("base64");
const { runVisitMessages } = await import("@/lib/booking/reminders");
const { sendScheduledMessage } = await import("@/lib/inbox/scheduled");
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const org = "11111111-1111-4111-8111-111111111111", visitId = "22222222-2222-4222-8222-222222222222", now = new Date("2027-03-09T16:00:00Z");
const reminder = {
  type: "remind_day", organization_id: org, visit_id: visitId, actor: "33333333-3333-4333-8333-333333333333", channel: "gmail", to: "anna@example.com",
  visit: { kind: "visit", status: "booked", title: "Strzyżenie", startsAt: "2027-03-10T09:00:00Z", endsAt: "2027-03-10T10:00:00Z", people: null, priceGr: 12000, priceFrom: false, address: "", clientName: "Anna Nowak", place: "onsite", prepNote: "", resource: "Kasia", resourceKind: "person" },
  settings: { trade: "fryzjer", slug: "salon", cancelWindowH: 12, signature: "", rules: "" }, business: { name: "Salon", address: "ul. Kwiatowa 5", phone: "", reviewUrl: "" },
};
const brief = { type: "brief", organization_id: org, actor: reminder.actor, channel: "gmail", to: null, business: { name: "Salon", email: "salon@example.com" }, visits: [{ startsAt: "2027-03-10T09:00:00Z", endsAt: "2027-03-10T10:00:00Z", title: "Strzyżenie", kind: "visit", status: "booked", clientName: "Anna", clientPhone: null, address: "" }] };

/** Atrapa klienta bazy: zapisuje każde zapytanie i odpowiada tym, co podano. */
function fakeService(claimed, { insertError = null, tables = {} } = {}) {
  const calls = [];
  const query = table => {
    const call = { table, action: "select", filters: [] };
    const chain = new Proxy({}, { get: (_, key) => {
      if (key === "then") return (resolve, reject) => { calls.push(call); return Promise.resolve(call.action === "insert" ? { error: insertError } : { data: tables[table] ?? null, error: null }).then(resolve, reject); };
      return (...args) => { if (["insert", "update"].includes(String(key))) { call.action = String(key); call.values = args[0]; } else call.filters.push([key, ...args]); return chain; };
    } });
    return chain;
  };
  return { calls, from: query, rpc: async (name, args) => { calls.push({ rpc: name, args }); return { data: claimed, error: null }; } };
}

test("należne przypomnienia trafiają do kolejki jednym zapisem i wychodzą od razu", async () => {
  const service = fakeService([reminder, brief]);
  assert.deepEqual(await runVisitMessages(service, 4, now), { claimed: 2, queued: 2 });
  const inserts = service.calls.filter(call => call.action === "insert");
  assert.equal(inserts.length, 1, "jeden zapis na całą paczkę"); assert.equal(service.calls.length, 2);
  const [client, owner] = inserts[0].values;
  assert.equal(client.recipient, "anna@example.com"); assert.equal(client.kind, "visit"); assert.equal(client.visit_id, visitId); assert.equal(client.send_at, now.toISOString());
  assert.match(client.body, /jutro o 10:00/); assert.match(client.body, /\/wizyta\/[A-Za-z0-9_-]{30,}/); assert.ok(!client.body.includes(visitId), "link nie zdradza numeru wizyty");
  assert.equal(owner.recipient, "salon@example.com", "bez adresu w ustawieniach plan dnia idzie na adres firmy"); assert.equal(owner.visit_id, null);
  assert.equal(owner.kind, "notice", "wiadomość do właściciela nie liczy się jako wysłana do klienta");
});

const stay = {
  ...reminder, owner: "wlasciciel@example.com",
  visit: { ...reminder.visit, kind: "stay", status: "pending", title: "Domek", startsAt: "2027-03-20T14:00:00Z", endsAt: "2027-03-22T10:00:00Z", priceGr: 100000 }, settings: { ...reminder.settings, trade: "noclegi", slug: "domek", depositTerms: "" },
  deposit: { gr: 30000, kind: "zaliczka", askedAt: "2027-03-05T10:00:00Z", dueOn: "2027-03-08", sentAt: null, paidAt: null, settledAt: null, kept: false }, pay: { account: "61109010140000071219812874", name: "Domek", blik: null },
};

test("zaliczka: przypomnienie idzie do gościa, brak wpłaty do właściciela, zwolniony termin do obu", async () => {
  const service = fakeService([{ ...stay, type: "deposit_remind" }, { ...stay, type: "deposit_late" }, { ...stay, type: "released", visit: { ...stay.visit, status: "cancelled" }, pay: null }]);
  assert.deepEqual(await runVisitMessages(service, 4, now), { claimed: 3, queued: 4 });
  const rows = service.calls.find(call => call.action === "insert").values;
  assert.deepEqual(rows.map(row => [row.recipient, row.kind]), [["anna@example.com", "visit"], ["wlasciciel@example.com", "notice"], ["anna@example.com", "visit"], ["wlasciciel@example.com", "notice"]]);
  assert.match(rows[0].body, /Tytuł: Zaliczka [2-9A-Z]{6} 20\.03\.2027/, "tytuł przelewu zna numer wizyty"); assert.match(rows[2].subject, /zwolniliśmy termin/); assert.match(rows[3].subject, /^Termin zwolniony/);
  // Klient bez e-maila albo właściciel bez powiadomień: termin i tak się zwalnia, tylko bez jednej z wiadomości.
  const quiet = fakeService([{ ...stay, type: "released", to: null, owner: null, visit: { ...stay.visit, status: "cancelled" } }]);
  assert.deepEqual(await runVisitMessages(quiet, 4, now), { claimed: 1, queued: 0 });
});

test("gdy kolejka nie przyjmie wiadomości o zwolnionym terminie, rezerwacja wraca", async () => {
  const service = fakeService([{ ...stay, type: "released", visit: { ...stay.visit, status: "cancelled" } }, { ...stay, type: "deposit_late" }], { insertError: { code: "57014" } });
  await runVisitMessages(service, 4, now);
  const updates = service.calls.filter(call => call.action === "update");
  assert.deepEqual(updates.map(call => call.values), [{ deposit_late_at: null }, { status: "pending", cancelled_by: null, cancelled_at: null, attention: null }]);
  assert.deepEqual(updates[1].filters, [["in", "id", [visitId]], ["eq", "cancelled_by", "deadline"]], "tylko to, co zwolnił automat");
});

test("gdy kolejka nie przyjmie zapisu, następny takt spróbuje jeszcze raz", async () => {
  const service = fakeService([reminder, brief], { insertError: { code: "57014" } });
  assert.deepEqual(await runVisitMessages(service, 4, now), { claimed: 2, queued: 0 });
  const updates = service.calls.filter(call => call.action === "update");
  assert.deepEqual(updates.map(call => [call.table, call.values]), [["visits", { remind_day_at: null }], ["booking_settings", { brief_sent_on: null }]]);
  assert.deepEqual(updates[0].filters, [["in", "id", [visitId]]]);
});

test("zepsuta wiadomość nie zatrzymuje pozostałych, a pusty dzień nie wysyła planu", async () => {
  const logged = [], original = console.error; console.error = (...args) => logged.push(args);
  try {
    const service = fakeService([{ ...reminder, visit: null }, reminder, { ...brief, visits: [] }]);
    assert.deepEqual(await runVisitMessages(service, 4, now), { claimed: 3, queued: 1 });
  } finally { console.error = original; }
  assert.equal(logged.length, 1); assert.ok(!JSON.stringify(logged).includes("anna@example.com"), "w logach nie ma danych klienta");
});

test("w jednym takcie uprawnienia i wyjątki firmy sprawdzamy raz", async () => {
  const service = fakeService([], { tables: { organization_members: { role: "owner" }, inbox_exclusions: [] } }), memo = new Map();
  const row = { id: "a", organization_id: org, created_by: reminder.actor, channel: "messenger", case_id: null, recipient: "x", subject: "", body: "b", send_at: "", status: "sending", attempts: 1 };
  for (const id of ["a", "b", "c"]) await sendScheduledMessage(service, { ...row, id }, memo);
  assert.equal(service.calls.length, 2, "dwa odczyty na trzy wiadomości");
});

test("takt: przypomnienia przed wysyłką, a po dużej paczce koniec, żeby nie przekroczyć limitu zapytań", () => {
  const route = read("src/app/api/internal/social-scheduler/route.ts");
  assert.ok(route.indexOf("runVisitMessages(service") < route.indexOf("runScheduledMessages(service"));
  assert.match(route, /getUTCMinutes\(\) % 2 \? 2 : 4/);
  assert.match(route, /scheduledMessages\?\.claimed \|\| 0\) > 2\) return/);
  assert.match(read("src/app/api/inbox/scheduled/route.ts"), /kind\.eq\.message,status\.eq\.failed/);
});
