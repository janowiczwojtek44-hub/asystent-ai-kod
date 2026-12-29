import test from "node:test";
import assert from "node:assert/strict";
import { mailbox } from "./helpers-mail.mjs";
import { fetchImapMessages, findSentTo, folderName, readImapMailbox, scanImapMailbox } from "../src/lib/integrations/mail-protocols.mjs";
import { scanGmailMailbox } from "../src/lib/integrations/gmail-api.mjs";
import { scanOutlookMailbox } from "../src/lib/integrations/microsoft-graph.mjs";
import { answeredOutside, isPerson, outsideContact, reviewMailbox } from "../src/lib/inbox/mail-review.mjs";

const own = "biuro@salon-ania.pl", access = { host: "imap.salon-ania.pl", port: 993, user: own, password: "haslo-testowe", timeoutMs: 1000 };
const day = (number, hour = 10) => `2026-12-${String(number).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00.000Z`;
const from = (who, id, extra = "") => `From: ${who}\nMessage-ID: <${id}@x>${extra ? `\n${extra}` : ""}`;
const to = (who, extra = "") => `To: ${who}${extra ? `\n${extra}` : ""}`;

const INBOX = { raw: "INBOX", mails: [
  { uid: 1, at: day(1), headers: from("Ola <ola@wp.pl>", "ola1") },
  { uid: 2, at: day(2), headers: from("=?UTF-8?B?xYF1Y2phIMW7YWs=?= <lucja@o2.pl>", "lucja1") },
  { uid: 3, at: day(3), headers: from("Jan <jan@onet.pl>", "jan1") },
  { uid: 4, at: day(5), headers: from("Jan <jan@onet.pl>", "jan2") },
  { uid: 5, at: day(6), headers: from("Newsletter <hurt@kosmetyki.pl>", "n1", "List-Unsubscribe: <https://x>") },
  { uid: 6, at: day(7), headers: from("Bank <no-reply@bank.pl>", "b1") },
  { uid: 7, at: day(8), headers: from("Kasia <kasia@salon-ania.pl>", "k1") },
  { uid: 8, at: day(9), headers: from(`Formularz <${own}>`, "f1", "Reply-To: Ewa <ewa@gmail.com>\nAuto-Submitted: auto-generated") },
  { uid: 9, at: day(10), headers: from("Autoresponder <piotr@wp.pl>", "p1", "Auto-Submitted: auto-replied") },
  { uid: 10, at: day(11), headers: from("Ula <ula@wp.pl>", "ula1"), answered: true },
  { uid: 11, at: day(12), headers: from("Iza <iza@wp.pl>", "iza1") },
] };
/** Strona poczty zapisuje w „Wysłane”, a telefon w „Sent”. */
const SENT = [
  { raw: "Wys&AUI-ane", mails: [
    { uid: 1, at: day(4), headers: to("Jan <jan@onet.pl>", "In-Reply-To: <jan1@x>\nReferences: <jan1@x>") },
    { uid: 2, at: day(13), headers: to("iza@wp.pl", "Auto-Submitted: auto-generated") },
  ] },
  { raw: "Sent", mails: [{ uid: 1, at: day(2, 12), headers: to("ktos@x.pl", "Cc: Łucja <lucja@o2.pl>") }] },
];
const other = { raw: "Faktury", mails: [{ uid: 1, at: day(20), headers: to("ola@wp.pl") }] };

test("nazwa folderu z serwera: polskie litery w zmodyfikowanym UTF-7", () => {
  assert.deepEqual(["Wys&AUI-ane", "Elementy wys&AUI-ane", "Q&-A", "Sent", "&AUI", "&AA-"].map(folderName), ["Wysłane", "Elementy wysłane", "Q&A", "Sent", "&AUI", ""]);
});

test("przegląd skrzynki: czekają tylko ludzie, do których nikt nie napisał po ich ostatniej wiadomości", async () => {
  const server = mailbox({ folders: [INBOX, ...SENT, other] });
  const scan = await scanImapMailbox({ ...access, connect: server.connect });
  assert.ok(server.lines.some(line => /UID SEARCH SINCE \d{1,2}-[A-Z][a-z]{2}-\d{4}$/.test(line)));
  // Do przeglądu nie pobieramy treści ani tematów, a folderów innych niż „Wysłane” nie otwieramy.
  assert.ok(!server.lines.some(line => line.includes("BODY.PEEK[]") || line.includes("SUBJECT") || line.includes("Faktury")), server.lines.join("\n"));
  assert.ok(server.lines.some(line => line.startsWith("a4 UID FETCH 1:11 ") || line.includes("UID FETCH 1:11 ")));
  assert.equal(scan.inbox.length, 11);
  assert.equal(scan.inbox.find(entry => entry.uid === 2).from, "Łucja Żak <lucja@o2.pl>");
  assert.equal(scan.since, null);
  const review = reviewMailbox({ ...scan, own });
  // Ludzie: Ola, Łucja, Jan, Ewa z formularza, Ula, Iza. Odpowiedź dostały Łucja (z telefonu) i Ula (oznaczona w poczcie).
  // Jan dopisał coś po odpowiedzi, a do Izy wyszło tylko automatyczne przypomnienie.
  assert.deepEqual(review, { people: 6, answered: 2, waiting: 4, listed: 4, ids: ["7:11", "7:8", "7:4", "7:1"] });
});

test("bez folderu „Wysłane” wiemy tylko o wiadomościach oznaczonych w poczcie", async () => {
  const scan = await scanImapMailbox({ ...access, connect: mailbox({ folders: [INBOX, other] }).connect });
  assert.equal(scan.sent, null);
  assert.deepEqual([reviewMailbox({ ...scan, own }).answered, reviewMailbox({ ...scan, own }).waiting], [1, 5]);
});

test("bardzo duża skrzynka: przegląd sięga tylko tak daleko, jak lista wysłanych", async () => {
  const many = { raw: "Sent", flags: "\\HasNoChildren \\Sent", mails: Array.from({ length: 12 }, (_, index) => ({ uid: index + 1, at: day(index + 3), headers: to(`klient${index}@x.pl`) })) };
  const scan = await scanImapMailbox({ ...access, connect: mailbox({ folders: [INBOX, many] }).connect }, { limit: 11 });
  assert.equal(scan.since, day(4));
  // Ola i Łucja pisały wcześniej, więc nie wiemy, czy ktoś im odpisał: nie twierdzimy, że czekają.
  const review = reviewMailbox({ ...scan, from: scan.since, own });
  assert.deepEqual([review.people, review.ids.includes("7:1")], [4, false]);
});

test("limit przeglądu nie rozcina wiadomości jednej osoby", () => {
  const inbox = [["a@x.pl", 1, 9], ["a@x.pl", 2, 8], ["b@x.pl", 3, 7], ["b@x.pl", 4, 6], ["b@x.pl", 5, 5], ["b@x.pl", 6, 4], ["c@x.pl", 7, 3]].map(([who, uid, number]) => ({ uid, id: `7:${uid}`, at: day(number), from: who, messageId: `<${uid}@x>`, thread: "", gmailId: "", machine: false, answered: false }));
  assert.deepEqual(reviewMailbox({ inbox, sent: [], own }), { people: 3, answered: 0, waiting: 3, listed: 3, ids: ["7:1", "7:2", "7:3", "7:4", "7:5", "7:7"] });
  assert.deepEqual(reviewMailbox({ inbox, sent: [], own, limit: 4 }), { people: 3, answered: 0, waiting: 3, listed: 1, ids: ["7:1", "7:2"] });
});

test("kto jest klientem: współpracownik z domeny firmy i wyjątki nie, sąsiad z tej samej darmowej poczty tak", () => {
  const person = (sender, context) => isPerson({ from: sender, machine: false }, context);
  assert.equal(person("Kasia <kasia@salon-ania.pl>", { own }), false);
  assert.equal(person("ola@wp.pl", { own: "salon@wp.pl" }), true);
  assert.equal(person("salon@wp.pl", { own: "Salon@wp.pl" }), false);
  assert.equal(person("Mama <mama@wp.pl>", { own, rules: [{ kind: "email", value: "mama@wp.pl" }] }), false);
  assert.equal(person("", { own }), false);
});

test("Gmail: numery jak w Gmail API, wątek zamiast adresu i „Wszystkie”, gdy „Wysłane” są ukryte", async () => {
  const inbox = { raw: "INBOX", mails: [{ uid: 5, at: day(3), gmail: 1278455344230334865n, thread: 1278455344230334000n, headers: from("Ola <ola@wp.pl>", "o1") }, { uid: 6, at: day(5), gmail: 1278455344230334999n, headers: from("Ewa <ewa@wp.pl>", "e1") }] };
  const all = { raw: "[Gmail]/Wszystkie", flags: "\\HasNoChildren \\All", mails: [{ uid: 9, at: day(4), gmail: 1278455344230334900n, thread: 1278455344230334000n, headers: to("asystentka@wp.pl") }] };
  const server = mailbox({ gmail: true, folders: [inbox, { raw: "[Gmail]", flags: "\\Noselect \\HasChildren", mails: [] }, all] });
  const scan = await scanImapMailbox({ ...access, connect: server.connect }, { gmail: true });
  assert.ok(server.lines.some(line => line.includes('X-GM-RAW "in:inbox -category:promotions -category:social newer_than:30d"')));
  assert.ok(server.lines.some(line => line.includes('X-GM-RAW "in:sent newer_than:30d"')));
  const hex = 1278455344230334999n.toString(16);
  assert.deepEqual(reviewMailbox({ ...scan, own }), { people: 2, answered: 1, waiting: 1, listed: 1, ids: [`gm:${hex}`] });
  // Treść pobieramy po tym samym numerze. Maila, którego już nie ma, pomijamy.
  const messages = await fetchImapMessages({ ...access, connect: mailbox({ gmail: true, folders: [inbox] }).connect }, [`gm:${hex}`, "gm:1", "8:5", "gm:zz"], { gmail: true });
  assert.deepEqual(messages.map(message => [message.id, message.fromAddress]), [[`gm:${hex}`, "ewa@wp.pl"]]);
});

test("treść pobieramy tylko dla maili z tej samej wersji skrzynki", async () => {
  const messages = await fetchImapMessages({ ...access, connect: mailbox({ folders: [INBOX] }).connect }, ["7:1", "8:2", "7:99", "7:x", ""]);
  assert.deepEqual(messages.map(message => message.id), ["7:1"]);
});

test("zwykłe sprawdzanie poczty czyta też „Wysłane”, a ich odmowa nie zatrzymuje nowych maili", async () => {
  const read = await readImapMailbox({ ...access, connect: mailbox({ folders: [INBOX, ...SENT] }).connect }, { limit: 2, sentDays: 3 });
  assert.deepEqual(read.messages.map(message => message.id), ["7:11", "7:10"]);
  assert.deepEqual(read.sent.map(mail => [mail.to, mail.references]), [[["jan@onet.pl"], ["<jan1@x>"]], [["ktos@x.pl", "lucja@o2.pl"], []]]);
  const refused = await readImapMailbox({ ...access, connect: mailbox({ folders: [INBOX, ...SENT], refuse: command => command.startsWith("LIST") }).connect }, { limit: 2, sentDays: 3 });
  assert.deepEqual([refused.messages.length, refused.sent], [2, null]);
});

test("odpowiedź z telefonu zamyka rozmowę, a potwierdzenie wizyty nie", () => {
  const item = (id, sender, subject, thread, at, extra = {}) => ({ id, channel: "imap_email", sender, subject, source_thread_id: thread, received_at: at, status: "new", reply_status: "none", ...extra });
  const cases = [
    item("pytanie", "Ola <ola@wp.pl>", "Cena", "<ola2@x>", day(5)), item("wcześniejsze", "ola@wp.pl", "Re: Cena", "<ola1@x>", day(4)), item("późniejsze", "ola@wp.pl", "Cena", "<ola3@x>", day(9)),
    item("inna sprawa", "ola@wp.pl", "Parking", "<ola0@x>", day(3)), item("potwierdzona", "jan@o2.pl", "Pytanie", "<jan@x>", day(2)), item("zaplanowana", "ola@wp.pl", "Cena", "<ola9@x>", day(1), { reply_status: "approved" }),
  ];
  const sent = [{ at: day(6), thread: "", to: ["ola@wp.pl"], references: ["<ola2@x>"] }, { at: day(7), thread: "", to: ["jan@o2.pl"], references: [] }];
  const closed = answeredOutside(cases, sent);
  assert.deepEqual(closed.map(({ item: { id }, at }) => [id, at]), [["pytanie", day(6)], ["wcześniejsze", day(6)]]);
  // Właściciel przywrócił rozmowę: ta sama odpowiedź nie zamyka jej drugi raz, dopiero następna.
  const back = [{ ...cases[0], answered_elsewhere_at: "2026-12-06T10:00:00+00:00" }];
  assert.equal(answeredOutside(back, sent).length, 0);
  assert.equal(answeredOutside(back, [...sent, { at: day(8), thread: "", to: [], references: ["<ola2@x>"] }]).length, 1);
  assert.equal(answeredOutside(cases, null).length, 0);
});

test("Gmail przez Google: odpowiedź w wątku liczy się tylko, gdy przyszła po wiadomości", () => {
  const item = { id: "1", channel: "gmail", sender: "ola@wp.pl", subject: "Cena", source_thread_id: "18c2", received_at: "2026-12-05T11:00:00+01:00", status: "new", reply_status: "suggested" };
  assert.equal(answeredOutside([item], [{ at: day(5, 9), thread: "18c2", to: [], references: [] }]).length, 0);
  assert.equal(answeredOutside([item], [{ at: day(5, 10), thread: "18c2", to: [], references: [] }]).length, 1);
});

test("zanim automat odpisze: odpowiedź, inny kontakt albo cisza", async () => {
  const item = { id: "1", channel: "imap_email", sender: "Jan <jan@onet.pl>", subject: "Cena", source_thread_id: "<jan1@x>", received_at: day(3), status: "new", reply_status: "suggested" };
  const server = mailbox({ folders: [INBOX, ...SENT] });
  const sent = await findSentTo({ ...access, connect: server.connect }, "jan@onet.pl");
  assert.ok(server.lines.some(line => line.endsWith('TO "jan@onet.pl"')));
  assert.equal(outsideContact(item, sent), "answered");
  assert.equal(outsideContact({ ...item, source_thread_id: "<inny@x>" }, sent), "contacted");
  assert.equal(outsideContact({ ...item, source_thread_id: "<jan2@x>", received_at: day(5) }, sent), "free");
  assert.equal(outsideContact(item, null), "free");
  assert.equal(await findSentTo({ ...access, connect: mailbox({ folders: [INBOX] }).connect }, "jan@onet.pl"), null);
  // Adres trafia do polecenia, więc nic poza adresem nie przejdzie.
  assert.equal(await findSentTo(access, 'jan@onet.pl" OR ALL'), null);
});

/** Udawane Gmail API: listy numerów i nagłówki wielu wiadomości w jednym zapytaniu. */
function gmail({ inbox, sent, fail = () => 0 }) {
  const all = new Map([...inbox, ...sent].map(message => [message.id, message])), calls = [];
  const fetchImpl = async (url, { body } = {}) => {
    calls.push(url);
    if (!url.includes("/batch/")) {
      const params = new URL(url).searchParams, list = params.get("q").startsWith("in:sent") ? sent : inbox;
      return Response.json({ messages: list.slice(0, Number(params.get("maxResults"))).map(({ id, threadId }) => ({ id, threadId })) });
    }
    const parts = [...body.matchAll(/Content-ID: <(m\d+)>\r\n\r\nGET \/gmail\/v1\/users\/me\/messages\/(\w+)\?/g)].map(([, part, id]) => {
      const message = all.get(id), status = fail(id, calls.length) || (message.gone ? 404 : 200);
      const json = status === 200 ? { id, threadId: message.threadId, internalDate: String(Date.parse(message.at)), payload: { headers: Object.entries(message.headers).map(([name, value]) => ({ name, value })) } } : { error: { code: status } };
      return `--batch_odp\r\nContent-Type: application/http\r\nContent-ID: <response-${part}>\r\n\r\nHTTP/1.1 ${status} X\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(json, null, 2)}\r\n`;
    });
    return new Response(`${parts.join("")}--batch_odp--\r\n`);
  };
  return { fetchImpl, calls };
}
const token = "token-tylko-do-testu-0123456789";
const gmailInbox = [
  { id: "a3", threadId: "t3", at: day(9), headers: { From: "Ewa <ewa@wp.pl>", "Message-ID": "<e@x>" } },
  { id: "a2", threadId: "t2", at: day(8), headers: { From: "Sklep <sklep@x.pl>", "List-Unsubscribe": "<https://x>" } },
  { id: "a1", threadId: "t1", at: day(3), headers: { From: "Ola <ola@wp.pl>", "Message-ID": "<o@x>" } },
  { id: "a0", threadId: "t0", at: day(2), gone: true, headers: {} },
];
const gmailSent = [
  { id: "b2", threadId: "t3", at: day(10), headers: { To: "ewa@wp.pl", "Auto-Submitted": "auto-generated" } },
  { id: "b1", threadId: "t1", at: day(4), headers: { To: "Ola <ola@wp.pl>", Cc: "biuro@x.pl" } },
];

test("Gmail przez Google: przegląd kilkoma zapytaniami, a nie jednym na każdego maila", async () => {
  const api = gmail({ inbox: gmailInbox, sent: gmailSent });
  const scan = await scanGmailMailbox(token, { own, fetchImpl: api.fetchImpl });
  assert.equal(api.calls.length, 4);
  // Przypomnienie wysłane przez aplikację nie jest odpowiedzią, skasowanego maila nie ma, a sklep to newsletter.
  assert.deepEqual(reviewMailbox({ ...scan, own }), { people: 2, answered: 1, waiting: 1, listed: 1, ids: ["a3"] });
  assert.equal(scan.since, null);
  assert.equal((await scanGmailMailbox(token, { own, limit: 2, fetchImpl: api.fetchImpl })).since, day(8));
});

test("Gmail przez Google: chwilowa odmowa jednej wiadomości nie psuje przeglądu, a trwała go odkłada", async () => {
  const once = gmail({ inbox: gmailInbox, sent: gmailSent, fail: (id, call) => id === "a1" && call === 2 ? 429 : 0 });
  assert.equal((await scanGmailMailbox(token, { own, fetchImpl: once.fetchImpl, pauseMs: 1 })).inbox.length, 3);
  // Bez tej jednej wiadomości moglibyśmy powiedzieć, że ktoś czeka, choć dostał odpowiedź.
  const always = gmail({ inbox: gmailInbox, sent: gmailSent, fail: id => id === "b1" ? 429 : 0 });
  await assert.rejects(scanGmailMailbox(token, { own, fetchImpl: always.fetchImpl, pauseMs: 1 }), { outcome: "retryable" });
  const expired = gmail({ inbox: gmailInbox, sent: gmailSent, fail: () => 401 });
  await assert.rejects(scanGmailMailbox(token, { own, fetchImpl: expired.fetchImpl, pauseMs: 1 }), { code: "reauthorization_required" });
});

test("Outlook: przegląd dwoma zapytaniami, newsletter poznajemy po nagłówku rezygnacji", async () => {
  const calls = [];
  const fetchImpl = async url => {
    calls.push(decodeURIComponent(url).replaceAll("+", " "));
    return Response.json({ value: url.includes("sentitems") ? [{ conversationId: "c1", sentDateTime: day(4), toRecipients: [{ emailAddress: { address: "Ola@wp.pl" } }], ccRecipients: [], bccRecipients: [] }] : [
      { id: "m1", conversationId: "c1", receivedDateTime: day(3), from: { emailAddress: { name: "Ola", address: "ola@wp.pl" } } },
      { id: "m2", conversationId: "c2", receivedDateTime: day(5), from: { emailAddress: { name: "Ewa", address: "ewa@wp.pl" } } },
      { id: "m3", conversationId: "c3", receivedDateTime: day(6), from: { emailAddress: { address: "hurt@x.pl" } }, singleValueExtendedProperties: [{ id: "String 0x1045", value: "<https://x>" }] },
    ] });
  };
  const scan = await scanOutlookMailbox(token, { fetchImpl });
  assert.equal(calls.length, 2);
  assert.ok(calls[0].includes("$filter=receivedDateTime ge 20") && calls[1].includes("$filter=sentDateTime ge 20"));
  assert.ok(!calls.join().includes("subject") && !calls.join().includes("body"));
  assert.deepEqual(reviewMailbox({ ...scan, own }), { people: 2, answered: 1, waiting: 1, listed: 1, ids: ["m2"] });
});
