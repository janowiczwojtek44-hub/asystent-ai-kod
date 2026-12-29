// Zadania w tle (planowane wiadomości, Gmail co minutę, status integracji) — wyłącznie na atrapach:
// żadna prawdziwa wiadomość nie wychodzi, nic nie łączy się z Google ani z bazą.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { processScheduledBatch } from "../src/lib/inbox/scheduled-runner.mjs";
import { MAX_AUTO_ATTEMPTS } from "../src/lib/inbox/scheduled-status.mjs";
import { gmailSearchAfter, planGmailFetch, isGmailDisconnected, GMAIL_MAX_LOOKBACK_MS, GMAIL_OVERLAP_MS, GMAIL_FETCH_PER_RUN } from "../src/lib/automation/gmail-cursor.mjs";
import { listGmailMessageIds } from "../src/lib/integrations/gmail-api.mjs";
import { timeAgo } from "../src/lib/time-ago.mjs";
import { warsawInputToIso, isoToWarsawInput } from "../src/lib/warsaw-time.mjs";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/** Atrapa tabeli scheduled_messages z tą samą regułą przejęcia co claim_due_scheduled_messages. */
function fakeQueue(rows, clock) {
  const table = rows.map(row => ({ attempts: 0, status: "scheduled", ...row }));
  return {
    table,
    claim: async limit => {
      const due = table.filter(r => r.status === "scheduled" && Date.parse(r.send_at) <= clock.now).sort((a, b) => Date.parse(a.send_at) - Date.parse(b.send_at)).slice(0, limit);
      for (const r of due) { r.status = "sending"; r.attempts++; }
      return due.map(r => ({ ...r }));
    },
    finish: async (row, data) => {
      const target = table.find(r => r.id === row.id && r.status === "sending");
      if (!target) return;
      const { account, messageId, ...fields } = data;
      Object.assign(target, fields, data.status === "sent" ? { sender_account: account, provider_message_id: messageId } : {});
    },
  };
}

test("wiadomość zaplanowana za minutę nie wychodzi wcześniej, a po minucie ma status sent", async () => {
  const clock = { now: Date.parse("2026-12-07T10:00:00Z") };
  const queue = fakeQueue([{ id: "a", send_at: "2026-12-07T10:01:00Z" }], clock);
  const sent = [];
  const send = async row => { sent.push(row.id); return { ok: true, account: "firma@example.com", messageId: "m-1" }; };
  const tick = () => processScheduledBatch({ claim: queue.claim, send, finish: queue.finish, now: () => clock.now });

  assert.deepEqual(await tick(), { claimed: 0, sent: 0 });
  assert.equal(queue.table[0].status, "scheduled");

  clock.now += 60_000;
  assert.deepEqual(await tick(), { claimed: 1, sent: 1 });
  assert.equal(queue.table[0].status, "sent");
  assert.equal(queue.table[0].sender_account, "firma@example.com");
  assert.equal(queue.table[0].provider_message_id, "m-1");
  assert.deepEqual(sent, ["a"]);

  clock.now += 60_000;
  await tick();
  assert.deepEqual(sent, ["a"], "wysłana wiadomość nie wychodzi drugi raz");
});

test("dwa równoległe takty nie wysyłają tej samej wiadomości dwa razy", async () => {
  const clock = { now: Date.parse("2026-12-07T10:00:00Z") };
  const queue = fakeQueue([{ id: "a", send_at: "2026-12-07T09:59:00Z" }, { id: "b", send_at: "2026-12-07T09:59:30Z" }], clock);
  const sent = [];
  const send = async row => { sent.push(row.id); return { ok: true }; };
  await Promise.all([1, 2].map(() => processScheduledBatch({ claim: queue.claim, send, finish: queue.finish, now: () => clock.now })));
  assert.deepEqual(sent.sort(), ["a", "b"]);
});

test("chwilowy błąd: ponowienie po 2 i 5 minutach, po 3 próbach status failed z kodem błędu", async () => {
  const clock = { now: Date.parse("2026-12-07T10:00:00Z") };
  const queue = fakeQueue([{ id: "a", send_at: "2026-12-07T10:00:00Z" }], clock);
  const send = async () => ({ ok: false, code: "provider_unavailable", outcome: "retryable" });
  const tick = () => processScheduledBatch({ claim: queue.claim, send, finish: queue.finish, now: () => clock.now });
  const row = queue.table[0];

  await tick();
  assert.equal(row.status, "scheduled");
  assert.equal(Date.parse(row.send_at) - clock.now, 2 * 60_000);
  assert.equal(row.error_code, "provider_unavailable");

  clock.now = Date.parse(row.send_at);
  await tick();
  assert.equal(row.status, "scheduled");
  assert.equal(Date.parse(row.send_at) - clock.now, 5 * 60_000);

  clock.now = Date.parse(row.send_at);
  await tick();
  assert.equal(row.attempts, MAX_AUTO_ATTEMPTS);
  assert.equal(row.status, "failed");
  assert.equal(row.error_code, "provider_unavailable");
});

test("wygasłe połączenie i niepewny wynik nie są ponawiane automatycznie", async () => {
  const clock = { now: Date.parse("2026-12-07T10:00:00Z") };
  const queue = fakeQueue([{ id: "a", send_at: "2026-12-07T10:00:00Z" }, { id: "b", send_at: "2026-12-07T10:00:00Z" }], clock);
  const send = async row => row.id === "a" ? { ok: false, code: "gmail_reauthorization_required", outcome: "permanent" } : (() => { throw new Error("timeout"); })();
  await processScheduledBatch({ claim: queue.claim, send, finish: queue.finish, now: () => clock.now });
  assert.deepEqual(queue.table.map(r => [r.status, r.error_code]), [["failed", "gmail_reauthorization_required"], ["failed", "send_outcome_unknown"]]);
});

test("czas planowania: Europa/Warszawa -> UTC (zima i lato) i z powrotem", () => {
  assert.equal(warsawInputToIso("2026-12-07T20:30"), "2026-12-07T19:30:00.000Z");
  assert.equal(warsawInputToIso("2026-07-01T20:30"), "2026-07-01T18:30:00.000Z");
  assert.equal(isoToWarsawInput("2026-12-07T19:30:00.000Z"), "2026-12-07T20:30");
});

test("baza przejmuje tylko wiadomości zaplanowane i już należne, a zawieszone nie są wysyłane ponownie", () => {
  const sql = read("supabase/migrations/0076_whatsapp_exclusions_scheduled_messages.sql");
  assert.match(sql, /where status = 'scheduled' and send_at <= now\(\)/);
  assert.match(sql, /for update skip locked/);
  assert.match(sql, /set status = 'failed', error_code = 'send_outcome_unknown'/);
});

test("Gmail: kursor obejmuje przerwę, ale nie dalej niż 7 dni wstecz", () => {
  const now = Date.parse("2026-12-07T10:00:00Z");
  const cursor = "2026-12-07T08:00:00Z";
  assert.equal(gmailSearchAfter({ cursor, scheduledFor: "2026-12-07T10:00:00Z", intervalMinutes: 1, now }), (Date.parse(cursor) - GMAIL_OVERLAP_MS) / 1000);
  const noCursor = gmailSearchAfter({ scheduledFor: "2026-12-07T10:00:00Z", intervalMinutes: 5, now });
  assert.equal(noCursor, (now - 5 * 60_000 - GMAIL_OVERLAP_MS) / 1000);
  const old = gmailSearchAfter({ cursor: "2026-10-01T00:00:00Z", scheduledFor: "2026-12-07T10:00:00Z", intervalMinutes: 1, now });
  assert.equal(old, (now - GMAIL_MAX_LOOKBACK_MS - GMAIL_OVERLAP_MS) / 1000);
});

test("Gmail: pobieramy tylko nowe maile, od najstarszego, a kursor rusza dopiero po pobraniu wszystkich", () => {
  const ids = ["m5", "m4", "m3", "m2", "m1"];
  assert.deepEqual(planGmailFetch({ ids, known: ["m4", "m2"] }), { batch: ["m1", "m3", "m5"], complete: true });
  assert.deepEqual(planGmailFetch({ ids, known: [], limit: 2 }), { batch: ["m1", "m2"], complete: false });
  assert.equal(planGmailFetch({ ids, known: [], truncated: true }).complete, false);
  assert.equal(GMAIL_FETCH_PER_RUN, 10);
});

test("Gmail: lista id czyta kolejne strony i mówi, czy coś zostało", async () => {
  const pages = [{ messages: [{ id: "a1" }, { id: "a2" }], nextPageToken: "p2" }, { messages: [{ id: "a3" }], nextPageToken: "p3" }];
  const urls = [];
  const fetchImpl = async url => { urls.push(String(url)); return new Response(JSON.stringify(pages[urls.length - 1])); };
  const result = await listGmailMessageIds("x".repeat(40), { query: "in:inbox after:1", maxPages: 2, fetchImpl });
  assert.deepEqual(result, { ids: ["a1", "a2", "a3"], truncated: true });
  assert.match(urls[1], /pageToken=p2/);
});

test("Gmail: wygasłe połączenie jest pomijane cicho, a nie zapisywane jako błąd co minutę", () => {
  assert.equal(isGmailDisconnected("gmail_reauthorization_required"), true);
  assert.equal(isGmailDisconnected("gmail_not_connected"), true);
  assert.equal(isGmailDisconnected("provider_unavailable"), false);
  const automation = read("src/lib/automation/gmail.ts");
  assert.match(automation, /isGmailDisconnected/);
  assert.match(automation, /"skipped"/);
  assert.match(automation, /last_synced_at/);
});

test("sprawdzanie Gmaila można ustawić co 1 minutę", () => {
  assert.match(read("supabase/migrations/0079_scheduled_sender_and_minute_gmail.sql"), /between 1 and 1440/);
  assert.match(read("src/app/api/automations/route.ts"), /intervalMinutes: z\.number\(\)\.int\(\)\.min\(1\)/);
  assert.match(read("src/app/inbox/settings.tsx"), /\[1, 5, 15, 30, 60, 120, 240\]/);
});

test("„Ostatnie sprawdzenie” pokazuje czas po polsku", () => {
  const now = Date.parse("2026-12-07T10:00:00Z");
  assert.equal(timeAgo("2026-12-07T09:59:40Z", now), "przed chwilą");
  assert.equal(timeAgo("2026-12-07T09:58:00Z", now), "2 min temu");
  assert.equal(timeAgo("2026-12-07T07:00:00Z", now), "3 godz. temu");
  assert.equal(timeAgo("", now), "");
  assert.match(read("src/app/integrations/page.tsx"), /Ostatnie sprawdzenie/);
});

test("Skrzynka pokazuje konto nadawcy, link do Gmaila i przycisk Edytuj", () => {
  const ui = read("src/app/inbox/scheduled.tsx");
  assert.match(read("src/app/inbox/conversation-view.tsx"), /Wyślemy z konta/);
  assert.match(read("src/app/inbox/composer.tsx"), /Wyślemy z konta/);
  assert.match(ui, /Zobacz w Gmailu/);
  assert.match(ui, />Edytuj</);
  assert.match(ui, /authuser=\$\{encodeURIComponent\(account\)\}/);
  const route = read("src/app/api/inbox/scheduled/route.ts");
  assert.match(route, /sender_account,provider_message_id/);
});

// --- Zwrotki Gmaila (wiadomość wysłana, ale nie doręczona) ---
import { bounceSearchQuery, matchBounces, bounceErrorCode, BOUNCE_WINDOW_MS } from "../src/lib/inbox/bounces.mjs";
import { classifyScheduledFailure } from "../src/lib/inbox/scheduled-status.mjs";
import { listGmailMessageRefs, sendGmailMessage } from "../src/lib/integrations/gmail-api.mjs";

test("zwrotka: szukamy maili od mailer-daemon (bez powiadomień o opóźnieniu) od chwili wysyłki", () => {
  const sentAt = "2026-12-07T21:02:42Z";
  assert.equal(bounceSearchQuery(sentAt), `from:mailer-daemon -subject:delay after:${(Date.parse(sentAt) - 120000) / 1000}`);
  assert.equal(BOUNCE_WINDOW_MS, 2 * 60 * 60 * 1000);
});

test("zwrotka jest przypisana do wiadomości z tego samego wątku, a obce zwrotki są pomijane", () => {
  const refs = [{ id: "b1", threadId: "t-sent" }, { id: "b2", threadId: "t-other" }, { id: "b3", threadId: "m-legacy" }];
  const sent = [
    { id: "s1", provider_message_id: "m1", provider_thread_id: "t-sent" },
    { id: "s2", provider_message_id: "m2", provider_thread_id: "t-ok" },
    { id: "s3", provider_message_id: "m-legacy", provider_thread_id: null },
  ];
  assert.deepEqual(matchBounces(refs, sent), [{ scheduledId: "s1", bounceId: "b1" }, { scheduledId: "s3", bounceId: "b3" }]);
});

test("powód zwrotki: zły adres, blokada albo inny błąd — z komunikatem po polsku", () => {
  assert.equal(bounceErrorCode("Address not found\nYour message wasn't delivered to x@gmail.com because the address couldn't be found"), "delivery_failed_address");
  assert.equal(bounceErrorCode("Nie znaleziono adresu"), "delivery_failed_address");
  assert.equal(bounceErrorCode("Message blocked\n550 5.7.1 This message has been blocked because it looks like spam"), "delivery_blocked");
  assert.equal(bounceErrorCode("Delivery Status Notification (Failure)"), "delivery_failed");
  for (const code of ["delivery_failed_address", "delivery_blocked", "delivery_failed"]) {
    const info = classifyScheduledFailure(code);
    assert.equal(info.kind, "permanent");
    assert.match(info.message, /Gmail wysłał wiadomość/);
  }
});

test("wysyłka zapisuje id wątku, a lista zwrotek zwraca pary id/wątek", async () => {
  const token = "x".repeat(40);
  const sent = await sendGmailMessage(token, { to: "klient@example.com", subject: "Temat", body: "Treść" }, { fetchImpl: async () => new Response(JSON.stringify({ id: "m1", threadId: "t1" })) });
  assert.deepEqual(sent, { id: "m1", threadId: "t1" });
  let url = "";
  const refs = await listGmailMessageRefs(token, { query: "from:mailer-daemon", fetchImpl: async u => { url = String(u); return new Response(JSON.stringify({ messages: [{ id: "b1", threadId: "t1" }, { id: "bad id", threadId: "x" }] })); } });
  assert.deepEqual(refs, [{ id: "b1", threadId: "t1" }]);
  assert.match(url, /q=from%3Amailer-daemon/);
});

test("takt schedulera sprawdza zwrotki i zamienia tylko wiadomości w stanie sent na nieudane", () => {
  const scheduler = read("src/app/api/internal/social-scheduler/route.ts");
  assert.match(scheduler, /checkScheduledBounces\(service\)/);
  const runner = read("src/lib/inbox/scheduled.ts");
  assert.match(runner, /provider_thread_id: threadId/);
  assert.match(runner, /status: "failed", error_code: code/);
  assert.match(runner, /\.eq\("id", match\.scheduledId\)\.eq\("status", "sent"\)/);
  assert.match(read("supabase/migrations/0080_scheduled_bounce_check.sql"), /provider_thread_id text/);
  assert.match(read("src/app/inbox/scheduled.tsx"), /ale nie doszła/);
});
