import test from "node:test";
import assert from "node:assert/strict";
import { answeredWith, conversationKey, conversationStatus, groupConversations, draftTurn, learnedSenders, onePerConversation, pausedThreads, threadKey } from "../src/lib/inbox/conversation.mjs";

let next = 0;
const at = hour => `2026-12-25T${String(hour).padStart(2, "0")}:00:00Z`;
const row = fields => ({ id: `m${++next}`, channel: "imap_email", sender: '"Anna" <anna@example.com>', subject: "Wizyta", received_at: at(10), updated_at: at(10), status: "new", reply_status: "none", reply_draft: null, last_error_code: null,
  category_keys: [], ai_paused: false, last_analyzed_at: at(10), needs_ai_reply: false, source_thread_id: null, ...fields });

test("wiadomości jednej osoby są jedną rozmową", () => {
  const mail = [row({ received_at: at(8) }), row({ subject: "Re: Odp: wizyta", received_at: at(12), channel: "gmail" }), row({ subject: "Faktura" }), row({ sender: "anna@example.com", subject: "RE: Wizyta", received_at: at(9) })];
  const chat = [7, 8, 9].map(hour => row({ channel: "messenger", sender: "123456789", source_thread_id: "123456789_55", received_at: at(hour) }));
  const comments = [1, 2].map(hour => row({ channel: "facebook_comments", source_thread_id: "post", sender: "Ola", received_at: at(hour) }));
  const groups = groupConversations([...mail, ...chat, ...comments]);
  assert.deepEqual(groups.map(group => group.messages.length), [3, 1, 3, 1, 1]);
  assert.deepEqual(groups[0].messages.map(item => item.received_at), [at(8), at(9), at(12)], "od najstarszej");
  assert.equal(groups[0].target.received_at, at(12), "odpowiadamy na najnowszą");
  assert.notEqual(threadKey(row({ channel: "whatsapp", source_thread_id: "48600100200" })), threadKey(row({ channel: "messenger", source_thread_id: "48600100200" })));
});

test("newslettery jednego nadawcy są razem i nie mieszają się z klientami", () => {
  const letters = ["Oferta 1", "Oferta 2"].map(subject => row({ sender: "Portal <biuro@portal.example>", subject, category_keys: ["spam"] }));
  const notice = row({ sender: "Facebook <notification@facebookmail.com>" });
  const groups = groupConversations([...letters, notice, row({})]);
  assert.deepEqual(groups.map(group => [group.state, group.messages.length]).sort(), [["noise", 1], ["noise", 2], ["open", 1]]);
  assert.equal(conversationKey(letters[0]), "noise|biuro@portal.example");
});

test("rozmowa jest w jednym miejscu: otwarta, dopóki klient czeka na choć jedną odpowiedź", () => {
  const sent = row({ received_at: at(8), reply_status: "sent", status: "resolved", reply_draft: "Zapraszamy" });
  assert.equal(groupConversations([sent])[0].state, "done");
  const [group] = groupConversations([sent, row({ received_at: at(9) })]);
  assert.equal(group.state, "open");
  assert.equal(group.open.length, 1);
  assert.equal(group.draft, null, "wysłana odpowiedź nie jest szkicem");
});

test("na liście widać jedną, najważniejszą rzecz", () => {
  const status = (fields, options) => conversationStatus(groupConversations([].concat(fields).map(row))[0], options);
  assert.equal(status({ reply_status: "failed", reply_draft: "x" }), "failed");
  assert.equal(status({ reply_status: "suggested", reply_draft: "x", last_error_code: "ai_missing_knowledge", status: "owner_decision" }), "missing");
  assert.equal(status({ reply_status: "suggested", reply_draft: "x", status: "owner_decision" }), "decision");
  assert.equal(status({ reply_status: "suggested", reply_draft: "x" }), "ready");
  assert.equal(status({ last_analyzed_at: null }), "ai");
  assert.equal(status({ last_analyzed_at: null }, { reading: false }), "waiting", "AI w tym kanale jest wyłączone");
  assert.equal(status({ needs_ai_reply: true }), "ai");
  assert.equal(status({ ai_paused: true }), "paused");
  assert.equal(status({}), "waiting");
  assert.equal(status({ category_keys: ["spam"] }), "noise");
  assert.equal(status({ status: "resolved" }), "closed");
  assert.equal(status({ status: "resolved", reply_status: "sent" }), "answered");
  const planned = row({ reply_status: "approved", reply_draft: "x" });
  assert.equal(conversationStatus(groupConversations([planned])[0], { planned: new Set([planned.id]) }), "planned");
  assert.equal(status({ status: "resolved", answered_elsewhere_at: "2026-12-20T10:00:00Z" }), "elsewhere", "somebody answered from a phone");
  assert.equal(status({ status: "resolved", answered_elsewhere_at: "2026-12-20T10:00:00Z", reply_status: "sent" }), "answered");
});

test("licznik i lista na dziś liczą rozmowy, a nie wiadomości", () => {
  const rows = [7, 8, 9].map(hour => row({ channel: "messenger", sender: "1", source_thread_id: "t", received_at: at(hour) }));
  assert.deepEqual(onePerConversation([...rows, row({})]).map(item => item.received_at), [at(10), at(9)]);
});

test("po wysłaniu odpowiedzi wcześniejsze pytania z tej rozmowy też są załatwione, a późniejsze nie", () => {
  const first = row({ received_at: at(8) }), second = row({ subject: "Re: Wizyta", received_at: at(9) }), later = row({ received_at: at(12) }), other = row({ subject: "Faktura", received_at: at(7) }), planned = row({ received_at: at(6), reply_status: "approved" });
  assert.deepEqual(answeredWith(second, [first, second, later, other, planned]).map(item => item.id), [first.id]);
});

test("na kilka wiadomości pod rząd powstaje jeden szkic, do ostatniej", () => {
  const chat = fields => row({ channel: "messenger", sender: "1", source_thread_id: "t", ...fields });
  const first = chat({ received_at: at(7), needs_ai_reply: true });
  assert.equal(draftTurn(first, []), "now");
  assert.equal(draftTurn(first, [first, chat({ received_at: at(8), needs_ai_reply: true })]), "later");
  assert.equal(draftTurn(first, [chat({ received_at: at(8), reply_status: "suggested", reply_draft: "x" })]), "later");
  assert.equal(draftTurn(first, [chat({ received_at: at(8), last_analyzed_at: null })]), "wait", "nowszej wiadomości AI jeszcze nie przeczytało");
  assert.equal(draftTurn(first, [chat({ received_at: at(8) })]), "now", "nowsza to samo „dziękuję”, więc odpowiadamy na pytanie");
  assert.equal(draftTurn(first, [chat({ received_at: at(6), needs_ai_reply: true })]), "now");
});

test("wstrzymanie AI działa też przy następnych wiadomościach z tej rozmowy, aż do włączenia", () => {
  const item = row({}), other = row({ sender: "jan@example.com" });
  const paused = pausedThreads([{ item: other, after: false }, { item, after: true }, { item: other, after: true }, { item, after: false }]);
  assert.ok(paused.has(threadKey(row({ subject: "Re: Wizyta" }))));
  assert.equal(paused.size, 1);
});

test("nadawca oznaczony ręcznie jako reklama jest zapamiętany, dopóki właściciel tego nie cofnie", () => {
  const events = [
    { sender: "Portal <biuro@portal.example>", before: ["lead"], after: ["spam"] },
    { sender: "Klub <klub@example.com>", before: ["spam"], after: [] }, { sender: "klub@example.com", before: ["lead"], after: ["spam"] },
    { sender: "Anna <anna@example.com>", before: ["lead"], after: ["booking"] },
    { sender: "123456789", before: [], after: ["spam"] },
  ];
  const { spam, trusted } = learnedSenders(events);
  assert.deepEqual([...spam], ["biuro@portal.example"]);
  assert.deepEqual([...trusted], ["klub@example.com"]);
  assert.equal(learnedSenders(null).spam.size, 0);
});

test("gdy właściciel dopisał brakującą informację, sprawa nie prosi już o uzupełnienie: asystent pisze", () => {
  const missing = { last_error_code: "ai_missing_knowledge", status: "owner_decision", reply_status: "none", last_analyzed_at: "2026-12-20T10:00:00Z" };
  const status = fields => conversationStatus(groupConversations([row({ ...missing, ...fields })])[0]);
  assert.equal(status({}), "missing"); assert.equal(status({ needs_ai_reply: true }), "ai"); assert.equal(status({ needs_ai_reply: true, ai_paused: true }), "missing");
});
