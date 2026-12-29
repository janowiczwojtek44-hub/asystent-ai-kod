// Oferta, na którą w tej samej chwili patrzy klient, właściciel i harmonogram. Nikt nie może nadpisać decyzji drugiego.
import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";
import { memoryDb } from "./helpers-db.mjs";

process.env.OAUTH_TOKEN_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString("base64");
stub("@/lib/supabase/service", "export const createServiceClient = () => globalThis.db;");
stub("@/lib/quotes/actor", `export const getQuotesActor = async () => ({ ok: true, organizationId: "firma", user: { id: "wlasciciel" }, supabase: globalThis.db });`);
stub("@/lib/inbox/send", "export const replyToCase = async (...args) => { globalThis.sent.push(args); await globalThis.during?.(); return globalThis.answer; };");
const { hashQuoteToken, markCaseQuotesSent, offerTotal, quoteLinkToken, runQuoteMaintenance, sendQuote } = await import("@/lib/quotes/server");
const publicRoute = await import("@/app/api/public/quotes/[token]/route"), ownerRoute = await import("@/app/api/quotes/[quoteId]/route");
const { NextRequest } = await import("next/server");

const DAY = 86_400_000, ago = days => new Date(Date.now() - days * DAY).toISOString(), ID = "11111111-1111-4111-8111-111111111111";
const offer = (extra = {}) => ({ id: ID, organization_id: "firma", number: "OF/1", status: "wyslana", service_name: "Malowanie", gross_gr: 100000, range_min_gross_gr: null, inbox_case_id: null, public_token_hash: hashQuoteToken(quoteLinkToken(extra.id || ID)),
  valid_until: new Date(Date.now() + 5 * DAY).toISOString(), sent_at: ago(4), responded_at: null, followup_sent_at: null, lines: [], missing_params: [], params: {}, ...extra });
const world = (quotes, broken) => { Object.assign(globalThis, { sent: [], during: null, answer: { ok: true } });
  return globalThis.db = memoryDb({ quotes, quote_events: [], quote_settings: [{ organization_id: "firma", followup_days: 3, validity_days: 14 }], business_profiles: [], inbox_cases: [{ id: "sprawa", organization_id: "firma", channel: "gmail", sender: "ola@wp.pl", subject: "Pytanie" }] }, { broken }); };
const ask = (route, method, body, params) => route[method](new NextRequest("https://example.test/api", { method, body: JSON.stringify(body), headers: { origin: "https://example.test", host: "example.test" } }), { params: Promise.resolve(params) });
const accept = (total, id = ID) => ask(publicRoute, "POST", { action: "accept", ...(total === undefined ? {} : { total }) }, { token: quoteLinkToken(id) });

test("klient przyjmuje tylko tę cenę, którą widział", async () => {
  const db = world([offer()]), seen = offerTotal(db.tables.quotes[0]);
  db.tables.quotes[0].gross_gr = 150000;
  const refused = await accept(seen); assert.equal(refused.status, 409); assert.match((await refused.json()).error, /zmieniła cenę/);
  assert.equal(db.tables.quotes[0].status, "wyslana");
  assert.equal((await accept(offerTotal(db.tables.quotes[0]))).status, 200); assert.equal(db.tables.quotes[0].status, "zaakceptowana");
  // Dolna granica widełek też jest częścią ceny. Karta otwarta przed zmianą aplikacji nie wysyła kwoty i dalej działa.
  assert.notEqual(offerTotal({ gross_gr: 100, range_min_gross_gr: 50 }), offerTotal({ gross_gr: 100, range_min_gross_gr: null }));
  world([offer()]); assert.equal((await accept()).status, 200);
});

test("cena zmieniona dokładnie w chwili kliknięcia nie przechodzi, a awaria nie wygląda jak zamknięta oferta", async () => {
  const changing = world([offer()], ({ table, op, values }) => { if (table === "quotes" && op === "update" && values.status === "zaakceptowana") changing.tables.quotes[0].gross_gr = 1; return null; });
  assert.equal((await accept(offerTotal(changing.tables.quotes[0]))).status, 409); assert.equal(changing.tables.quotes[0].status, "wyslana");
  world([offer()], ({ table, op }) => table === "quotes" && op === "update" ? "network" : null); assert.equal((await accept()).status, 503);
});

test("właściciel nie cofa zgody, której jeszcze nie widzi na ekranie", async () => {
  const db = world([offer()], ({ table, op, values }) => { if (table === "quotes" && op === "update" && values.customer_name) db.tables.quotes[0].status = "zaakceptowana"; return null; });
  const response = await ask(ownerRoute, "PATCH", { action: "update", customerName: "Ola", customerContact: "", notes: "" }, { quoteId: ID });
  assert.equal(response.status, 409); assert.match((await response.json()).error, /Odśwież/); assert.equal(db.tables.quotes[0].status, "zaakceptowana");
  world([offer()], ({ op }) => op === "select" ? "network" : null);
  assert.equal((await ask(ownerRoute, "PATCH", { action: "mark_accepted" }, { quoteId: ID })).status, 503, "awaria to nie „nie znaleziono”");
});

test("zgoda klienta w trakcie ponownej wysyłki zostaje", async () => {
  const db = world([offer({ inbox_case_id: "sprawa" })]);
  globalThis.during = () => { db.tables.quotes[0].status = "zaakceptowana"; };
  assert.equal((await sendQuote(db, "firma", "wlasciciel", ID)).ok, true); assert.equal(db.tables.quotes[0].status, "zaakceptowana");
  const waiting = world([offer({ status: "do_zatwierdzenia", public_token_hash: null })]);
  assert.equal((await sendQuote(waiting, "firma", "wlasciciel", ID)).ok, true); assert.equal(waiting.tables.quotes[0].status, "wyslana"); assert.ok(waiting.tables.quotes[0].public_token_hash);
});

test("gdy oferta wyszła, a zapis się nie udał, próbujemy jeszcze raz i mówimy prawdę", async t => {
  t.mock.method(console, "error", () => {}); t.mock.method(globalThis, "setTimeout", done => { done(); return 0; });
  let failures = 2; const flaky = ({ table, op }) => table === "quotes" && op === "update" && failures-- > 0 ? "network" : null;
  const db = world([offer({ status: "do_zatwierdzenia", inbox_case_id: "sprawa" })], flaky);
  assert.equal((await sendQuote(db, "firma", "wlasciciel", ID)).ok, true); assert.equal(db.tables.quotes[0].status, "wyslana"); assert.equal(globalThis.sent.length, 1, "wiadomość wyszła raz");
  failures = Infinity; world([offer({ status: "do_zatwierdzenia", inbox_case_id: "sprawa" })], flaky);
  const lost = await sendQuote(globalThis.db, "firma", "wlasciciel", ID); assert.equal(lost.ok, false); assert.match(lost.message, /wyszła do klienta/);
});

test("bez odczytu rozmowy oferta nie jest zapisana jako wysłana", async () => {
  const db = world([offer({ status: "do_zatwierdzenia", inbox_case_id: "sprawa" })], ({ table }) => table === "inbox_cases" ? "network" : null);
  const result = await sendQuote(db, "firma", "wlasciciel", ID);
  assert.deepEqual([result.ok, result.status, result.outcome], [false, 503, "retryable"]); assert.equal(db.tables.quotes[0].status, "do_zatwierdzenia");
});

test("zatwierdzona odpowiedź z ofertą nie cofa oferty, na którą klient już odpowiedział", async () => {
  const db = world([offer({ status: "do_zatwierdzenia", inbox_case_id: "sprawa" }), offer({ id: "22222222-2222-4222-8222-222222222222", status: "zaakceptowana", inbox_case_id: "sprawa" })]);
  await markCaseQuotesSent(db, "firma", "sprawa", "wlasciciel");
  assert.deepEqual(db.tables.quotes.map(row => row.status), ["wyslana", "zaakceptowana"]);
});

test("przypomnienie: jedno na ofertę, przy chwilowej przerwie wraca, a po dobie prób odpuszcza", async () => {
  const id = number => `${number}${ID.slice(1)}`;
  const due = (number, extra = {}) => offer({ id: id(number), inbox_case_id: "sprawa", ...extra });
  const db = world([due(2, { sent_at: ago(3.5) }), due(3, { status: "zaakceptowana" }), due(4, { responded_at: ago(1) }), due(5, { sent_at: ago(1) }), due(6, { followup_sent_at: ago(1) }), due(7, { inbox_case_id: null })]);
  assert.equal((await runQuoteMaintenance(db, 0)).followups, 0, "gdy w takcie nie ma miejsca, nic nie wychodzi");
  assert.equal((await runQuoteMaintenance(db, 2)).followups, 1); assert.equal((await runQuoteMaintenance(db, 2)).followups, 0); assert.equal(globalThis.sent.length, 1);

  world([due(2, { sent_at: ago(3.5) })]); globalThis.answer = { ok: false, status: 503, outcome: "retryable", code: "database_unavailable", message: "chwila" };
  await runQuoteMaintenance(globalThis.db); assert.equal(globalThis.db.tables.quotes[0].followup_sent_at, null, "spróbuje za minutę");
  world([due(2, { sent_at: ago(4.5) })]); globalThis.answer = { ok: false, status: 503, outcome: "retryable", code: "database_unavailable", message: "chwila" };
  await runQuoteMaintenance(globalThis.db); assert.ok(globalThis.db.tables.quotes[0].followup_sent_at); assert.deepEqual(globalThis.db.tables.quote_events.map(row => row.event_type), ["followup_failed"]);
  world([due(2, { sent_at: ago(3.5) })]); globalThis.answer = { ok: false, status: 502, outcome: "unknown", code: "x", message: "nie wiadomo" };
  await runQuoteMaintenance(globalThis.db); assert.ok(globalThis.db.tables.quotes[0].followup_sent_at, "niepewnej wysyłki nie powtarzamy");
});
