import test from "node:test";
import assert from "node:assert/strict";
import { longestWaiting, mailMatter, onePerPerson, reviewConversations, reviewNumbers, waitingWords, wroteSentence } from "../src/lib/inbox/waiting.mjs";
import { buildTodayPlan } from "../src/lib/today/plan.mjs";

let last = 0;
const mail = (who, fields = {}) => ({ id: `w${++last}`, channel: "imap_email", sender: `${who} <${who.toLowerCase()}@wp.pl>`, subject: `Pytanie ${who}`, status: "new", reply_status: "none", category_keys: [], in_review: true, needs_reply: null, received_at: "2026-12-10T09:00:00Z", ...fields });
const review = fields => ({ status: "done", people: 41, waiting: 6, listed: 6, ...fields });
const names = talks => talks.map(talk => talk.latest.sender.split(" ")[0]).sort();

test("each reviewed conversation is in one place", () => {
  const groups = reviewConversations([
    mail("Ala"), mail("Basia", { needs_reply: true, reply_status: "suggested", reply_draft: "Dzień dobry" }), mail("Celina", { needs_reply: false }), mail("Drukarnia", { category_keys: ["spam"], needs_reply: false }),
    mail("Ewa", { reply_status: "sent", status: "resolved" }), mail("Filip", { reply_status: "approved" }), mail("Gosia", { status: "resolved" }), mail("Nowy", { in_review: false }),
  ]);
  assert.deepEqual([names(groups.waiting), names(groups.quiet), names(groups.ads), names(groups.handled)], [["Ala", "Basia"], ["Celina"], ["Drukarnia"], ["Ewa", "Filip", "Gosia"]], "planned replies do not wait, a usual new mail is not on this list");
});

test("a person who wrote again is still one waiting conversation with the newer message", () => {
  const { waiting } = reviewConversations([mail("Ala", { subject: "Cena" }), mail("Ala", { subject: "Re: Cena", in_review: false, received_at: "2026-12-20T09:00:00Z" })]);
  assert.equal(waiting.length, 1);
  assert.deepEqual([waiting[0].messages.length, waiting[0].target.received_at], [2, "2026-12-20T09:00:00Z"]);
});

test("a thank-you stays quiet until the person asks something again", () => {
  const thanks = mail("Ala", { subject: "Cena", needs_reply: false });
  assert.equal(reviewConversations([thanks]).quiet.length, 1);
  assert.equal(reviewConversations([thanks, mail("Ala", { subject: "Re: Cena", in_review: false, received_at: "2026-12-20T09:00:00Z" })]).waiting.length, 1);
});

test("the number counts people, not messages, and leaves out adverts", () => {
  const rows = [mail("Ala"), mail("Ala", { subject: "Inna sprawa" }), mail("Basia"), mail("Celina", { needs_reply: false }), mail("Drukarnia", { category_keys: ["spam"] }), mail("Ewa", { reply_status: "sent", status: "resolved" })];
  const groups = reviewConversations(rows);
  assert.deepEqual(reviewNumbers([review({ people: 41, waiting: 5, listed: 5 })], groups), { waiting: 2, people: 40, beyond: 0 });
  assert.equal(reviewNumbers([review({ people: 90, waiting: 70, listed: 5 })], groups).waiting, 2 + 65, "people beyond the list still wait");
});

test("while messages are being read the number comes from the headers", () => {
  const none = reviewConversations([]);
  assert.deepEqual(reviewNumbers([review({ status: "reading" })], none), { waiting: 6, people: 41, beyond: 0 });
  assert.equal(reviewNumbers([review({ status: "done" })], none).waiting, 0, "and once they are read, from what really waits");
  const partly = reviewConversations([mail("Ala"), mail("Drukarnia", { category_keys: ["spam"] }), mail("Ewa", { reply_status: "sent", status: "resolved" })]);
  assert.deepEqual(reviewNumbers([review({ status: "reading" })], partly), { waiting: 4, people: 40, beyond: 0 }, "one advert and one answer less");
  assert.equal(reviewNumbers([review({ status: "queued", people: 0, waiting: 0, listed: 0 })], none).waiting, 0);
});

test("two mailboxes add up", () => {
  const groups = reviewConversations([mail("Ala"), mail("Basia", { channel: "gmail" })]);
  assert.deepEqual(reviewNumbers([review({ people: 10, waiting: 1, listed: 1 }), review({ people: 5, waiting: 1, listed: 1 })], groups), { waiting: 2, people: 15, beyond: 0 });
});

test("each person has one place in the crowd", () => {
  const { waiting } = reviewConversations([mail("Ala"), mail("Basia", { received_at: "2026-12-11T09:00:00Z" }), mail("Ala", { subject: "Inna sprawa", received_at: "2026-12-12T09:00:00Z" })]);
  assert.deepEqual(onePerPerson(waiting).map(talk => `${talk.latest.sender.split(" ")[0]} ${talk.latest.subject}`), ["Ala Inna sprawa", "Basia Pytanie Basia"], "newest first, no matter how many matters");
});

test("the longest waiting person is measured from the first unanswered message", () => {
  const { waiting } = reviewConversations([mail("Ala", { received_at: "2026-12-01T09:00:00Z", subject: "Cena" }), mail("Ala", { received_at: "2026-12-22T09:00:00Z", subject: "Re: Cena" }), mail("Basia", { received_at: "2026-12-05T09:00:00Z" })]);
  assert.equal(names([longestWaiting(waiting)])[0], "Ala");
  assert.equal(longestWaiting([]), null);
});

test("sentences use correct Polish forms", () => {
  assert.deepEqual([1, 3, 6, 12, 22].map(waitingWords), ["osoba dalej czeka na odpowiedź", "osoby dalej czekają na odpowiedź", "osób dalej czeka na odpowiedź", "osób dalej czeka na odpowiedź", "osoby dalej czekają na odpowiedź"]);
  assert.equal(wroteSentence(41, 30), "W ostatnich 30 dniach napisało do Ciebie 41 osób.");
  assert.equal(wroteSentence(1, 30), "W ostatnich 30 dniach napisała do Ciebie 1 osoba.");
  assert.equal(wroteSentence(3, 30), "W ostatnich 30 dniach napisały do Ciebie 3 osoby.");
  assert.equal(wroteSentence(0, 30), "W ostatnich 30 dniach nikt do Ciebie nie napisał.");
});

test("Start invites to the first check and later shows one matter instead of twenty", () => {
  assert.equal(mailMatter({ mailboxes: 0 }), null);
  assert.equal(mailMatter({ mailboxes: 1 }).kind, "mail_check");
  const rows = [mail("Ala", { reply_status: "suggested" }), mail("Basia", { reply_status: "suggested", received_at: "2026-12-02T09:00:00Z" })];
  const matter = mailMatter({ mailboxes: 1, reviews: [review({ waiting: 2, listed: 2 })], rows });
  assert.deepEqual([matter.title, matter.count, matter.since], ["2 osoby dalej czekają na odpowiedź", 2, "2026-12-02T09:00:00Z"]);
  assert.equal(mailMatter({ mailboxes: 1, reviews: [review({ waiting: 2, listed: 2 })], rows: [] }), null, "everybody has an answer");
  assert.equal(mailMatter({ mailboxes: 1, reviews: [review({ status: "failed" })], rows }), null);

  const fresh = { ...mail("Nowy", { reply_status: "suggested" }), in_review: false }, now = new Date("2026-12-10T10:00:00Z");
  const plan = buildTodayPlan({ now, cases: [...rows, fresh], waiting: [...rows, fresh], mail: matter });
  assert.deepEqual(plan.items.map(item => item.kind), ["mail_waiting", "approve_reply"]);
  assert.equal(plan.openMessages, 0, "reviewed mail is not counted a second time");
  const failed = buildTodayPlan({ now, cases: [{ ...rows[0], reply_status: "failed" }], waiting: [], mail: matter });
  assert.deepEqual(failed.items.map(item => item.kind).sort(), ["mail_waiting", "reply_failed"], "a reply that did not go out is always shown by itself");
});
