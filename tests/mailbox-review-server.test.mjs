import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";
import { memoryDb } from "./helpers-db.mjs";

// Prawdziwy przegląd skrzynki na bazie w pamięci. Podstawiona jest tylko sama skrzynka pocztowa.
stub("@/lib/inbox/mailbox-server", "export const openMailbox = async (...args) => globalThis.openBox(...args); export const loadMailboxes = async () => globalThis.boxes;");
stub("@/lib/admin/feature-access", "export const hasCustomerFeatureAccess = async (client, user, org, feature) => globalThis.plan.includes(feature);");
const { abandonedReview, askForDrafts, dropReview, loadReview, queueReview, reviewNewMailbox, startReview, stepReview } = await import("@/lib/inbox/review-server");
const { closeAnsweredOutside } = await import("@/lib/inbox/outside-server");

const ORG = "org-1", USER = "user-1", ago = hours => new Date(Date.now() - hours * 3_600_000).toISOString();
const mail = (id, from, hours, extra = {}) => ({ uid: Number(id.split(":")[1]) || 1, id, gmailId: "", thread: "", at: ago(hours), from, messageId: `<${id}@x>`, machine: false, answered: false, ...extra });
const saved = (id, sender, hours, extra = {}) => ({ id: `case-${id}`, organization_id: ORG, channel: "imap_email", source_message_id: id, source_thread_id: `<${id}@x>`, sender, subject: "Pytanie", received_at: ago(hours),
  status: "new", reply_status: "none", category_keys: null, needs_reply: null, answered_elsewhere_at: null, in_review: false, ...extra });

/** Skrzynka i baza jednej firmy. \`state.fail\` udaje awarię serwera poczty, \`state.broken\` awarię bazy. */
function firm({ inbox = [], sent = [], cases = [], notices = [], exclusions = [] } = {}) {
  const state = { fail: null, broken: null, reads: [], connected: true, allowance: { source: "none" } };
  const db = memoryDb({
    inbox_cases: cases, scheduled_messages: notices, inbox_exclusions: exclusions, mailbox_reviews: [], inbox_case_history: [],
    organization_integrations: [{ organization_id: ORG, provider: "imap_mail", connection_status: "connected" }],
  }, {
    unique: { mailbox_reviews: ["organization_id", "channel"] }, defaults: { mailbox_reviews: { drafts: false } }, broken: ({ table, op }) => state.broken === `${op} ${table}` ? "network" : null,
    rpc: { get_ai_allowance: () => state.allowance, close_answered_outside: ({ answers }) => answers.map(({ id, at }) => { Object.assign(db.tables.inbox_cases.find(row => row.id === id), { status: "resolved", answered_elsewhere_at: at }); return id; }) },
  });
  globalThis.openBox = async () => state.connected ? { ok: true, mailbox: {
    channel: "imap_email", own: "salon@wp.pl", accountId: "salon@wp.pl",
    scan: async () => { if (state.fail) throw Object.assign(new Error("test"), state.fail); await state.during?.(); return { inbox, sent, since: null }; },
    read: async ids => { if (state.fail) throw Object.assign(new Error("test"), state.fail); state.reads.push(ids.length); return ids.map(id => { const entry = inbox.find(item => item.id === id); return { id, threadId: entry.messageId, from: entry.from, subject: "Pytanie", body: entry.body || "Czy jest wolny termin?", date: entry.at, autoSubmitted: false }; }); },
  } } : { ok: false, status: 409, message: "Połącz skrzynkę" };
  return { db, state, review: () => db.tables.mailbox_reviews[0], step: () => stepReview(db, ORG, USER), start: () => queueReview(db, ORG, ["imap_email"]) };
}
const people = count => Array.from({ length: count }, (_, index) => mail(`7:${index + 1}`, `Osoba ${index + 1} <osoba${index + 1}@wp.pl>`, index + 1));

test("przegląd najpierw podaje liczby, a treść dociąga po kilka wiadomości", async () => {
  const f = firm({ inbox: [...people(12), mail("7:50", "Ola <ola@wp.pl>", 40)], sent: [{ at: ago(30), thread: "", to: ["ola@wp.pl"], references: ["<7:50@x>"] }] });
  await f.start();
  assert.deepEqual(await f.step(), { channel: "imap_email", status: "reading" });
  const { people: wrote, answered, waiting, listed, sent_known, pending_ids, finished_at } = f.review();
  assert.deepEqual({ wrote, answered, waiting, listed, sent_known, pending: pending_ids.length, finished_at }, { wrote: 13, answered: 1, waiting: 12, listed: 12, sent_known: true, pending: 12, finished_at: null });
  assert.equal(f.db.tables.inbox_cases.length, 0);
  await f.step();
  assert.deepEqual(await f.step(), { channel: "imap_email", status: "done" });
  assert.ok(f.review().finished_at);
  assert.deepEqual(f.state.reads, [8, 4]);
  assert.equal(f.db.tables.inbox_cases.filter(row => row.in_review && row.status === "new").length, 12);
  assert.ok(!f.db.tables.inbox_cases.some(row => row.sender.includes("ola@")), "treści załatwionej rozmowy nie pobieramy");
  assert.equal(f.db.tables.inbox_case_history.length, 12);
  assert.equal(await f.step(), null, "nie ma już nic do zrobienia");
});

test("przegląd korzysta z tego, co Skrzynka już wie", async () => {
  const cases = [saved("7:1", "Ewa <ewa@wp.pl>", 5), saved("7:2", "Jan <jan@wp.pl>", 6, { reply_status: "sent", status: "resolved" }), saved("7:3", "Reklama <oferta@agencja.pl>", 7, { category_keys: ["spam"] }),
    saved("7:4", "Iza <iza@wp.pl>", 8, { needs_reply: false }), saved("7:5", "Ola <ola@wp.pl>", 9), saved("7:6", "Kuba <kuba@wp.pl>", 10, { reply_status: "approved" }), saved("stara", "Dawna <dawna@wp.pl>", 300, { in_review: true })];
  const f = firm({ cases, inbox: [...cases.slice(0, 6).map(row => mail(row.source_message_id, row.sender, (Date.now() - Date.parse(row.received_at)) / 3_600_000)), mail("7:9", "Nowa <nowa@wp.pl>", 3)],
    sent: [{ at: ago(2), thread: "", to: ["ola@wp.pl"], references: ["<7:5@x>"] }] });
  await f.start(); await f.step();
  // Ewa i Nowa czekają. Jan dostał odpowiedź z aplikacji, Ola z telefonu, Iza podziękowała, Kubie odpowiedź jest zaplanowana, a reklama to nie osoba.
  assert.equal(f.review().waiting, 2);
  assert.equal(f.review().people, 6);
  assert.deepEqual(f.review().pending_ids, ["7:9"]);
  assert.deepEqual(cases.filter(row => row.in_review).map(row => row.id), ["case-7:1"]);
  assert.equal(cases[4].status, "resolved", "rozmowa z Olą zamyka się sama");
  await f.step();
  assert.deepEqual(f.db.tables.inbox_cases.filter(row => row.in_review).map(row => row.sender).sort(), ["Ewa <ewa@wp.pl>", "Nowa <nowa@wp.pl>"]);
});

test("potwierdzenie wizyty z aplikacji to nie odpowiedź na pytanie", async () => {
  const inbox = [mail("7:1", "Ewa <ewa@wp.pl>", 20)], sent = [{ at: ago(10), thread: "", to: ["ewa@wp.pl"], references: [] }];
  const plain = firm({ inbox, sent }); await plain.start(); await plain.step();
  assert.equal(plain.review().waiting, 0);
  const notice = firm({ inbox, sent, notices: [{ organization_id: ORG, kind: "visit", status: "sent", recipient: "Ewa@wp.pl", sent_at: ago(10) }] }); await notice.start(); await notice.step();
  assert.equal(notice.review().waiting, 1);
});

test("dwie karty naraz robią jeden krok, a przegląd zamówiony od nowa nie dostaje starego wyniku", async () => {
  const f = firm({ inbox: people(3) }); await f.start();
  const [one, two] = await Promise.all([f.step(), f.step()]);
  assert.deepEqual([one, two].filter(Boolean).length, 1);
  await f.start();
  f.state.during = async () => { f.state.during = null; await new Promise(resolve => setTimeout(resolve, 5)); await f.start(); };
  await f.step();
  assert.equal(f.review().status, "queued"); assert.equal(f.review().people, 0);
});

test("wyjątki i własne powiadomienia nie wchodzą do Skrzynki, a gdy nie da się ich sprawdzić, nie wchodzi nic", async () => {
  const inbox = [mail("7:1", "Mama <mama@wp.pl>", 2), mail("7:2", "Ewa <ewa@wp.pl>", 3)], f = firm({ inbox, exclusions: [{ organization_id: ORG, kind: "email", value: "mama@wp.pl" }] });
  await f.start(); await f.step();
  assert.equal(f.review().people, 1, "prywatnej osoby nie liczymy");
  f.state.broken = "select inbox_exclusions"; await f.step();
  assert.equal(f.db.tables.inbox_cases.length, 0); assert.equal(f.review().attempts, 1);
  f.state.broken = null; await f.step();
  assert.deepEqual(f.db.tables.inbox_cases.map(row => row.sender), ["Ewa <ewa@wp.pl>"]);
});

test("chwilowy błąd ponawiamy, po pięciu mówimy o tym wprost, a odrzucone hasło kończy od razu", async () => {
  const f = firm({ inbox: people(2) }); await f.start();
  f.state.fail = { code: "network_error" };
  for (let attempt = 1; attempt < 5; attempt++) { assert.equal((await f.step()).status, "queued"); assert.equal(f.review().attempts, attempt); }
  assert.equal((await f.step()).status, "failed"); assert.equal(f.review().error_code, "mailbox_unavailable"); assert.ok(f.review().finished_at);
  await f.start(); f.state.fail = { code: "auth_failed" };
  assert.equal((await f.step()).status, "failed"); assert.equal(f.review().error_code, "mailbox_disconnected");
  assert.equal(f.db.tables.organization_integrations[0].connection_status, "reauthorization_required");
  const gone = firm({ inbox: people(2) }); await gone.start(); gone.state.connected = false; gone.db.tables.organization_integrations = [];
  assert.equal((await gone.step()).status, "failed");
});

test("zwykłe sprawdzenie poczty zamyka rozmowy, na które ktoś odpisał z telefonu, i nie pyta bazy bez potrzeby", async () => {
  const f = firm({ cases: [saved("7:1", "Ewa <ewa@wp.pl>", 5), saved("7:2", "Ewa <ewa@wp.pl>", 4, { subject: "Inna sprawa" })] });
  assert.deepEqual(await closeAnsweredOutside(f.db, ORG, []), []); assert.equal(f.db.calls.length, 0);
  assert.deepEqual(await closeAnsweredOutside(f.db, ORG, [{ at: ago(1), thread: "", to: ["ewa@wp.pl"], references: ["<7:1@x>"] }]), ["case-7:1"]);
  assert.equal(f.db.tables.inbox_cases[1].status, "new", "mail w innej sprawie nie odpowiada na to pytanie");
});

test("przegląd zaczyna się tylko tam, gdzie jest po co", async () => {
  const f = firm({ inbox: people(1) }), status = () => f.db.tables.mailbox_reviews.map(row => `${row.channel} ${row.status}`);
  globalThis.boxes = { connected: [], expired: ["imap_email"] };
  assert.equal(await startReview(f.db, ORG), "no_mailbox");
  globalThis.boxes = { connected: ["imap_email", "gmail"], expired: [] };
  assert.equal(await startReview(f.db, ORG), "started"); assert.deepEqual(status(), ["imap_email queued", "gmail queued"]);
  await f.step(); await f.step(); await f.step();
  const [mailbox] = f.db.tables.mailbox_reviews; assert.equal(mailbox.status, "done");
  await startReview(f.db, ORG); assert.equal(mailbox.status, "done", "sprawdzonej skrzynki nie zaczynamy od nowa bez prośby");
  await startReview(f.db, ORG, true); assert.equal(mailbox.status, "done", "chwilę po przeglądzie drugi nic nie zmieni");
  mailbox.finished_at = ago(1); await startReview(f.db, ORG, true); assert.equal(mailbox.status, "queued");
  Object.assign(mailbox, { status: "failed", finished_at: ago(0) }); await startReview(f.db, ORG); assert.equal(mailbox.status, "queued", "po błędzie można spróbować od razu");
  f.state.broken = "select mailbox_reviews"; assert.equal(await startReview(f.db, ORG), "unavailable");
});

test("ekran dostaje listę czekających i to, co te osoby dopisały później, ale nie numery wiadomości", async () => {
  const f = firm({ inbox: people(12) });
  globalThis.boxes = { connected: ["imap_email"], expired: [] };
  Object.assign(f.db.tables, { inbox_channel_settings: [{ organization_id: ORG, channel: "imap_email", mode: "triage" }] });
  assert.deepEqual(await loadReview(f.db, f.db, ORG), { mailboxes: ["imap_email"], expired: [], cases: [], ai: false, modes: { imap_email: "triage" }, reviews: [] });
  await startReview(f.db, ORG); await f.step(); await f.step();
  f.db.tables.inbox_cases.push(saved("9:1", "Osoba 1 <osoba1@wp.pl>", -1, { message_body: "x".repeat(20000) }), saved("9:2", "Dawny <dawny@wp.pl>", 200));
  f.state.allowance = { source: "platform", limit: 800, used: 10, percent: 1, out: false, own: false };
  const state = await loadReview(f.db, f.db, ORG), [review] = state.reviews;
  assert.deepEqual([review.status, review.left, review.waiting, review.drafts, "pending_ids" in review, state.ai], ["reading", 4, 12, false, false, true]);
  assert.deepEqual([state.cases.length, state.cases.filter(row => !row.in_review).map(row => row.sender)], [9, ["Osoba 1 <osoba1@wp.pl>"]], "starszych spraw spoza przeglądu tu nie ma");
  assert.equal(Math.max(...state.cases.map(row => row.message_body.length)), 6000);
  assert.ok(await askForDrafts(f.db, ORG)); assert.equal((await loadReview(f.db, f.db, ORG)).reviews[0].drafts, true);
  globalThis.boxes = { connected: ["gmail"], expired: [] };
  assert.deepEqual((await loadReview(f.db, f.db, ORG)).reviews, [], "odłączonej skrzynki nie pokazujemy");
  globalThis.boxes = { connected: [], expired: ["imap_email"] };
  assert.equal((await loadReview(f.db, f.db, ORG)).reviews.length, 1);
});

test("świeżo połączona skrzynka od razu idzie do sprawdzenia, ale tylko gdy plan ma Skrzynkę", async () => {
  const f = firm({ inbox: people(1) });
  globalThis.plan = ["google_calendar"]; // sam kalendarz: poczta służy do wysyłania potwierdzeń
  assert.equal(await reviewNewMailbox(f.db, f.db, ORG, USER, "imap_email"), false); assert.equal(f.review(), undefined);
  globalThis.plan = ["gmail"];
  assert.equal(await reviewNewMailbox(f.db, f.db, ORG, USER, "imap_email"), true); assert.equal(f.review().status, "queued");
  f.state.broken = "upsert mailbox_reviews"; const errors = console.error; console.error = () => {};
  assert.equal(await reviewNewMailbox(f.db, f.db, ORG, USER, "imap_email"), false, "połączenie poczty się udało, więc strona wraca do Integracji"); console.error = errors;
});

test("przegląd porzucony przez zamkniętą stronę kończy serwer", async () => {
  const f = firm({ inbox: people(2) }), later = new Date(Date.now() + 3 * 60_000);
  assert.equal(await abandonedReview(f.db), null);
  await f.start();
  assert.equal(await abandonedReview(f.db), null, "przez pierwsze minuty prowadzi go strona");
  assert.equal(await abandonedReview(f.db, later), ORG);
  f.review().lease_until = new Date(later.getTime() + 30_000).toISOString();
  assert.equal(await abandonedReview(f.db, later), null, "ktoś właśnie robi krok");
  f.review().lease_until = null; await f.step(); await f.step();
  assert.equal(f.review().status, "done"); assert.equal(await abandonedReview(f.db, later), null);
});

test("firma bez dostępu do Skrzynki nie blokuje przeglądów innych firm", async () => {
  const f = firm({ inbox: people(2) }), later = new Date(Date.now() + 3 * 60_000);
  await f.start(); await dropReview(f.db, ORG);
  assert.deepEqual([f.review().status, f.review().error_code], ["failed", "inbox_not_in_plan"]); assert.ok(f.review().finished_at);
  assert.equal(await abandonedReview(f.db, later), null);
});
