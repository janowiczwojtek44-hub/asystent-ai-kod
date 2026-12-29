import test from "node:test";
import assert from "node:assert/strict";
import "./helpers-alias.mjs";
import { memoryDb } from "./helpers-db.mjs";
import { NO_RETRY, classifyScheduledFailure, nextScheduledStep } from "../src/lib/inbox/scheduled-status.mjs";

const { replyToCase } = await import("@/lib/inbox/send");
const { sendScheduledMessage } = await import("@/lib/inbox/scheduled");

const ORG = "org-1", USER = "user-1", ago = minutes => new Date(Date.now() - minutes * 60_000).toISOString();
const row = (extra = {}) => ({ id: "case-1", organization_id: ORG, channel: "whatsapp", source_message_id: "m1", source_thread_id: "48601234567", source_account_id: "1", sender: "Anna <+48601234567>", subject: "",
  received_at: ago(5), status: "new", reply_status: "suggested", reply_draft: "Szkic AI", ai_paused: false, send_lock_at: null, ...extra });
/** Dostawca, który odpowiada dopiero po chwili, i licznik tego, co naprawdę wyszło. */
const provider = (result = { ok: true, provider: "test" }) => {
  const sent = [];
  return { sent, send: async (_service, _organization, _actor, _item, body) => { await new Promise(resolve => setTimeout(resolve, 5)); sent.push(body); return result; } };
};

test("dwa kliknięcia naraz: klient dostaje jedną odpowiedź", async () => {
  const db = memoryDb({ inbox_cases: [row()] }), { sent, send } = provider();
  const results = await Promise.all(["Pierwsza", "Druga", "Trzecia"].map(body => replyToCase(db, ORG, USER, row(), body, { send })));
  assert.deepEqual(sent, ["Pierwsza"]);
  assert.deepEqual(results.map(result => result.ok), [true, false, false]);
  assert.ok(results.slice(1).every(result => result.status === 409 && result.outcome === "retryable" && result.code === "send_in_progress"));
  const [saved] = db.tables.inbox_cases;
  assert.equal(saved.reply_status, "sent"); assert.equal(saved.reply_draft, "Pierwsza"); assert.equal(saved.send_lock_at, null, "po wysyłce blokada znika");
  // Trzecie kliknięcie już po wszystkim: jasny komunikat, nadal nic nie wychodzi.
  const late = await replyToCase(db, ORG, USER, row(), "Czwarta", { send });
  assert.equal(late.code, "already_answered"); assert.equal(sent.length, 1);
});

test("blokada po przerwanym procesie puszcza po 10 minutach", async () => {
  for (const [minutes, goes] of [[1, false], [9, false], [11, true]]) {
    const { sent, send } = provider(), result = await replyToCase(memoryDb({ inbox_cases: [row({ send_lock_at: ago(minutes) })] }), ORG, USER, row(), "Dzień dobry", { send });
    assert.equal(result.ok, goes, `${minutes} min`); assert.equal(sent.length, goes ? 1 : 0);
  }
});

test("nieudana wysyłka zdejmuje blokadę, więc można spróbować jeszcze raz", async () => {
  for (const outcome of ["permanent", "unknown"]) {
    const db = memoryDb({ inbox_cases: [row()] });
    await replyToCase(db, ORG, USER, row(), "A", { send: provider({ ok: false, status: 502, message: "", code: "provider_error", outcome }).send });
    assert.equal(db.tables.inbox_cases[0].reply_status, outcome === "unknown" ? "unknown" : "failed"); assert.equal(db.tables.inbox_cases[0].send_lock_at, null);
    const { sent, send } = provider();
    assert.equal((await replyToCase(db, ORG, USER, row(), "B", { send })).ok, true); assert.deepEqual(sent, ["B"]);
  }
});

test("automat milknie, gdy człowiek zajął się sprawą po swojemu", async () => {
  for (const changed of [{ reply_status: "sent" }, { reply_status: "approved" }, { reply_status: "unknown" }, { ai_paused: true }]) {
    const { sent, send } = provider(), result = await replyToCase(memoryDb({ inbox_cases: [row(changed)] }), ORG, USER, row(), "Automat", { kind: "auto", send });
    assert.equal(result.ok, false, JSON.stringify(changed)); assert.equal(sent.length, 0);
  }
  const db = memoryDb({ inbox_cases: [row()] }), { sent, send } = provider();
  assert.equal((await replyToCase(db, ORG, USER, row(), "Automat", { kind: "auto", send })).ok, true); assert.equal(sent.length, 1);
  assert.deepEqual(db.tables.inbox_case_history.map(entry => [entry.event_type, entry.details.automated]), [["reply_sent", true]]);
});

test("ofertę i przypomnienie można wysłać do sprawy, na którą firma już odpisała, ale nie dwa razy naraz", async () => {
  const db = memoryDb({ inbox_cases: [row({ reply_status: "sent", reply_draft: "Wcześniejsza odpowiedź" })] }), { sent, send } = provider();
  const results = await Promise.all([1, 2].map(() => replyToCase(db, ORG, null, row(), "Przypominamy o ofercie", { kind: "again", record: false, send })));
  assert.deepEqual(results.map(result => result.ok), [true, false]); assert.equal(sent.length, 1);
  assert.equal(db.tables.inbox_cases[0].reply_draft, "Wcześniejsza odpowiedź", "przypomnienie nie nadpisuje odpowiedzi");
  assert.equal(db.tables.inbox_cases[0].send_lock_at, null);
});

test("nieudana ponowna wysyłka oferty nie cofa „wysłane”: automat ani nikt z firmy nie odpisze drugi raz", async () => {
  for (const outcome of ["permanent", "retryable", "unknown"]) {
    const db = memoryDb({ inbox_cases: [row({ reply_status: "sent", status: "resolved", reply_draft: "Oferta 1/2026", last_error_code: null })] }), [saved] = db.tables.inbox_cases;
    await replyToCase(db, ORG, USER, row(), "Oferta 1/2026 jeszcze raz", { kind: "again", send: provider({ ok: false, status: 502, message: "", code: "provider_error", outcome }).send });
    assert.deepEqual([saved.reply_status, saved.status, saved.reply_draft, saved.last_error_code, saved.send_lock_at], ["sent", "resolved", "Oferta 1/2026", null, null], outcome);
    assert.deepEqual(db.tables.inbox_case_history.map(entry => [entry.event_type, entry.details.outcome]), [["reply_failed", outcome]], "ślad zostaje w historii");
    const { sent, send } = provider();
    for (const kind of ["reply", "auto"]) assert.equal((await replyToCase(db, ORG, USER, row(), "Druga odpowiedź", { kind, send })).code, "already_answered", kind);
    assert.equal(sent.length, 0); assert.equal((await replyToCase(db, ORG, USER, row(), "Oferta 1/2026", { kind: "again", send })).ok, true, "ofertę można wysłać ponownie");
  }
});

test("gdy baza nie odpowiada, nic nie wychodzi, a wysłana wiadomość jest zapisywana do skutku", async () => {
  const { sent, send } = provider();
  const down = await replyToCase(memoryDb({ inbox_cases: [row()] }, { broken: ({ op }) => op === "update" ? "network" : null }), ORG, USER, row(), "A", { send });
  assert.equal(down.status, 503); assert.equal(down.outcome, "retryable"); assert.equal(sent.length, 0);
  // Baza znika zaraz po wysyłce i wraca po chwili.
  let failures = 1;
  const db = memoryDb({ inbox_cases: [row()] }, { broken: ({ op, values }) => op === "update" && values.reply_status === "sent" && failures-- > 0 ? "network" : null });
  assert.equal((await replyToCase(db, ORG, USER, row(), "B", { send })).ok, true);
  assert.equal(db.tables.inbox_cases[0].reply_status, "sent"); assert.deepEqual(sent, ["B"]);
});

test("zaplanowana odpowiedź nie wychodzi, gdy ktoś odpisał wcześniej, i mówi dlaczego", async () => {
  const db = memoryDb({ inbox_cases: [row({ reply_status: "sent" })], organization_members: [{ organization_id: ORG, user_id: USER, role: "owner" }], inbox_exclusions: [] });
  const result = await sendScheduledMessage(db, { id: "s1", organization_id: ORG, created_by: USER, channel: "whatsapp", case_id: "case-1", recipient: "", subject: "", body: "Jutro o 9", send_at: ago(0), status: "sending", attempts: 1 });
  assert.equal(result.ok, false); assert.equal(result.code, "already_answered");
  assert.equal(nextScheduledStep(result.code, result.outcome, 1).status, "failed");
  assert.match(classifyScheduledFailure("already_answered").message, /odpisał/); assert.ok(NO_RETRY.has("already_answered"));
  // Ktoś właśnie wysyła: próbujemy za dwie minuty, zamiast zgłaszać błąd.
  assert.equal(nextScheduledStep("send_in_progress", "retryable", 1).status, "scheduled");
});
