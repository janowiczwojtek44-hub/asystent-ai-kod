// Wyjątków i własnych powiadomień nie zapisujemy, więc wracają przy każdym sprawdzeniu. Nie mogą zasłaniać maili od klientów.
import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";
import { memoryDb } from "./helpers-db.mjs";
import { mailbox } from "./helpers-mail.mjs";
import { readImapMailbox } from "../src/lib/integrations/mail-protocols.mjs";
import { GMAIL_FETCH_PER_RUN, GMAIL_OVERLAP_MS, nextGmailCursor } from "../src/lib/automation/gmail-cursor.mjs";

stub("@/lib/supabase/service", "export const createServiceClient = () => globalThis.mailDb;");
stub("@/lib/admin/feature-access", "export const isSystemAdministrator = async () => false; export const collectsInbox = async () => true;");
stub("@/lib/inbox/actor", `export const getInboxActor = async () => ({ ok: true, actor: { organizationId: "org-1", userId: "user-1" } });`);
stub("@/lib/integrations/gmail-server", `export const getGmailAutomationAccess = async () => globalThis.gmailAccess || ({ ok: true, email: "firma@example.com", accessToken: "test" });`);
stub("@/lib/integrations/gmail-api.mjs", `
  export class GmailApiError extends Error { constructor(code) { super(code); this.code = code; } }
  export const sendGmailReply = async () => {};
  export const getGmailMessage = async (_token, id) => { const mail = globalThis.mails.find(item => item.id === id); globalThis.fetched.push(id);
    if (mail.gone) throw new GmailApiError("provider_rejected"); return { id, threadId: id, from: mail.from, subject: "Temat", body: "Treść", date: new Date(mail.at).toUTCString(), arrivedAt: mail.at }; };
  export const listGmailMessageIds = async (_token, { query, pageSize = 50, maxPages = 5 }) => { globalThis.queries.push(query);
    const after = Number(/after:(\\d+)/.exec(query)[1]) * 1000, before = Number(/before:(\\d+)/.exec(query)?.[1] || Infinity) * 1000;
    const found = globalThis.mails.filter(mail => mail.at >= after && mail.at < before).sort((a, b) => b.at - a.at).map(mail => mail.id);
    return { ids: found.slice(0, pageSize * maxPages), truncated: found.length > pageSize * maxPages }; };
  export const listGmailMessages = async () => [...globalThis.mails].sort((a, b) => b.at - a.at).slice(0, 20).map(({ id, from }) => ({ id, from }));
  export const scanGmailMailbox = async () => ({ inbox: [], sent: [], since: null });
  export const listGmailSent = async () => [];`);
const { processGmailAutomation } = await import("@/lib/automation/gmail");
const { POST } = await import("@/app/api/inbox/sync/route");
const { NextRequest } = await import("next/server");

const MINUTE = 60_000, start = Date.now() - 6 * 3_600_000;
const mail = (id, minute, from) => ({ id, at: start + minute * MINUTE, from });
const firm = (mails, lastSync = start - MINUTE) => {
  Object.assign(globalThis, { mails, fetched: [], queries: [], gmailAccess: null });
  globalThis.mailDb = memoryDb({ organization_members: [{ organization_id: "org-1", user_id: "user-1", role: "owner" }], inbox_exclusions: [{ organization_id: "org-1", kind: "email", value: "mama@wp.pl" }], inbox_cases: [],
    organization_integrations: [{ organization_id: "org-1", provider: "google_gmail", last_synced_at: new Date(lastSync).toISOString() }] }, { defaults: { inbox_cases: { reply_status: "none" } } });
  return globalThis.mailDb.tables;
};
const job = () => ({ organization_id: "org-1", automation_key: "gmail_monitor", interval_minutes: 5, scheduled_for: new Date().toISOString() });
const stored = tables => tables.inbox_cases.map(row => row.source_message_id);

test("Gmail w tle: dwadzieścia prywatnych maili przed klientem nie zatrzymuje pobierania", async () => {
  const tables = firm([...Array.from({ length: 20 }, (_, index) => mail(`mama-${index}`, index, "Mama <mama@wp.pl>")), mail("klient", 30, "Ola <ola@wp.pl>")]);
  for (let run = 0; run < 3; run += 1) assert.equal((await processGmailAutomation(job())).status, "succeeded");
  assert.deepEqual(stored(tables), ["klient"], "prywatnych nie zapisujemy, a klient dochodzi");
  assert.ok(Date.parse(tables.organization_integrations[0].last_synced_at) > start + 30 * MINUTE, "po sprawdzeniu wszystkiego kursor jest na teraz");
  // Ponad 6 godzin poczty bez nowych maili: kolejne sprawdzenie niczego nie pobiera drugi raz.
  const before = globalThis.fetched.length; await processGmailAutomation(job()); assert.equal(globalThis.fetched.length, before);
});

test("Gmail w tle: mail, którego Google nie wydaje, nie zatrzymuje pozostałych", async () => {
  const tables = firm([{ ...mail("skasowany", 1, "x@x.pl"), gone: true }, mail("klient", 2, "Ola <ola@wp.pl>")]);
  assert.equal((await processGmailAutomation(job())).status, "succeeded");
  assert.deepEqual(stored(tables), ["klient"]);
});

test("Gmail w tle: po długiej przerwie najstarsze maile też dochodzą, choć lista ich nie mieści", async () => {
  // Co minutę jeden mail, razem 300: jedna lista ma najwyżej 250, i to od najnowszych.
  const tables = firm(Array.from({ length: 300 }, (_, index) => mail(`k${index}`, index, `klient${index}@wp.pl`)));
  for (let run = 0; run < 31; run += 1) await processGmailAutomation(job());
  assert.equal(new Set(stored(tables)).size, 300);
  assert.equal(stored(tables)[0], "k0", "od najstarszego");
});

test("Gmail w tle: harmonogram może poprosić o mniejszą paczkę", async () => {
  const tables = firm(Array.from({ length: 8 }, (_, index) => mail(`k${index}`, index, `klient${index}@wp.pl`)));
  const result = await processGmailAutomation(job(), { maxMails: 5 });
  assert.deepEqual([result.read, stored(tables).length], [5, 5]);
  await processGmailAutomation(job(), { maxMails: 50 }); assert.equal(stored(tables).length, 8);
  assert.equal(GMAIL_FETCH_PER_RUN, 10);
});

test("kursor: do przodu tylko o to, co przejrzane", () => {
  const startedAt = "2027-01-05T12:00:00.000Z", cursor = "2027-01-05T10:00:00.000Z", at = text => Date.parse(text);
  assert.equal(nextGmailCursor({ complete: true, startedAt, cursor, lastAt: 0 }), startedAt);
  assert.equal(nextGmailCursor({ complete: false, startedAt, cursor, lastAt: 0 }), null, "nic nie wiadomo, więc stoi");
  assert.equal(nextGmailCursor({ complete: false, startedAt, cursor, lastAt: at("2027-01-05T10:30:00Z") }), new Date(at("2027-01-05T10:30:00Z") + GMAIL_OVERLAP_MS).toISOString());
  assert.equal(nextGmailCursor({ complete: false, startedAt, cursor, lastAt: at("2027-01-05T09:58:00Z") }), "2027-01-05T10:00:01.000Z", "cała paczka z zapasu: choć o sekundę");
  assert.equal(nextGmailCursor({ complete: false, startedAt, cursor, lastAt: at("2027-01-05T13:00:00Z") }), startedAt, "nigdy w przyszłość");
});

const sync = () => POST(new NextRequest("https://example.test/api/inbox/sync", { method: "POST", body: JSON.stringify({ channel: "gmail" }), headers: { origin: "https://example.test", host: "example.test" } }));
test("„Sprawdź teraz”: osiem najnowszych prywatnych maili nie zasłania klienta", async () => {
  const tables = firm([mail("klient", 1, "Ola <ola@wp.pl>"), ...Array.from({ length: 9 }, (_, index) => mail(`mama-${index}`, index + 5, "Mama <mama@wp.pl>"))]);
  assert.equal((await (await sync()).json()).added, 1); assert.deepEqual(stored(tables), ["klient"]);
  globalThis.gmailAccess = { ok: false, code: "database_unavailable" };
  const down = await sync(); assert.equal(down.status, 503); assert.match((await down.json()).error, /chwilowo/, "awaria bazy to nie wygasłe połączenie");
});

test("skrzynka z hasłem: wyjątki idą na koniec, a gdy jest miejsce, nic się nie zmienia", async () => {
  const at = "2026-12-20T10:00:00Z", own = "biuro@salon.pl", from = (uid, who, extra = "") => ({ uid, at, headers: `From: ${who}\nMessage-ID: <${uid}@x>${extra}` });
  const folder = { raw: "INBOX", mails: [from(1, "Ola <ola@wp.pl>"), from(2, "Jan <jan@wp.pl>"), from(3, "Mama <mama@wp.pl>"), from(4, `Formularz <${own}>`, "\nReply-To: Ewa <ewa@wp.pl>"), from(5, `Salon <${own}>`), from(6, "mama@wp.pl"), from(7, "mama@wp.pl")] };
  const last = sender => /mama@wp\.pl|biuro@salon\.pl/.test(sender);
  const read = async options => { const server = mailbox({ folders: [folder] }), { messages } = await readImapMailbox({ host: "imap.salon.pl", port: 993, user: own, password: "haslo-testowe", timeoutMs: 1000, connect: server.connect }, { limit: 60, ...options }); return { ids: messages.map(message => message.id), lines: server.lines }; };
  assert.deepEqual((await read({ maxFetch: 3 })).ids, ["7:7", "7:6", "7:5"], "bez tej zasady klientów nie widać");
  assert.deepEqual((await read({ maxFetch: 3, last })).ids, ["7:4", "7:2", "7:1"], "formularz ze strony ma adres klienta w Reply-To, więc nie czeka");
  assert.deepEqual((await read({ maxFetch: 5, last })).ids, ["7:4", "7:2", "7:1", "7:7", "7:6"]);
  const roomy = await read({ maxFetch: 7, last });
  assert.deepEqual(roomy.ids, ["7:7", "7:6", "7:5", "7:4", "7:3", "7:2", "7:1"]); assert.ok(!roomy.lines.some(line => line.includes("HEADER.FIELDS (FROM REPLY-TO LIST")), "bez kolejki nie pytamy o nagłówki");
});
