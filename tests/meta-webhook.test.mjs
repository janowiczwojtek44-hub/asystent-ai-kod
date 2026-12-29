import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { stub } from "./helpers-alias.mjs";
import { memoryDb } from "./helpers-db.mjs";

// Prawdziwy webhook Mety na bazie w pamięci, którą można na chwilę „wyłączyć”.
stub("@/lib/supabase/service", "export const createServiceClient = () => globalThis.webhookDb;");
process.env.META_APP_SECRET = "test-app-secret-0123456789";
const { POST } = await import("@/app/api/webhooks/meta/route");
const { NextRequest } = await import("next/server");

const NOW = Date.now(), PAGE = "111", INSTAGRAM = "222", NUMBER = "333";
const deliver = async (payload, secret = "test-app-secret-0123456789") => {
  const body = JSON.stringify(payload);
  return (await POST(new NextRequest("https://example.test/api/webhooks/meta", { method: "POST", body, headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}` } }))).status;
};
const chat = (id, text = "Ile kosztuje strzyżenie?", page = PAGE, sender = "900") => ({ id: page, messaging: [{ sender: { id: sender }, recipient: { id: page }, timestamp: NOW, message: { mid: id, text } }] });
const DELIVERIES = {
  messenger: { object: "page", entry: [chat("m-1")] },
  facebook_comments: { object: "page", entry: [{ id: PAGE, changes: [{ field: "feed", value: { item: "comment", comment_id: "c-1", post_id: "p-1", from: { id: "901", name: "Ola" }, message: "Wolne w sobotę?", created_time: Math.floor(NOW / 1000) } }] }] },
  instagram_dm: { object: "instagram", entry: [chat("i-1", "Hej, ile za pokój?", INSTAGRAM)] },
  whatsapp: { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: NUMBER }, contacts: [{ wa_id: "48601234567", profile: { name: "Anna" } }], messages: [{ id: "w-1", from: "48601234567", timestamp: String(Math.floor(NOW / 1000)), type: "text", text: { body: "Dzień dobry" } }] } }] }] },
};
const firm = (organization_id, status = "connected", link = {}) => ({ pages: { organization_id, page_id: PAGE, instagram_account_id: INSTAGRAM, is_available: true }, integrations: [{ organization_id, provider: "meta", connection_status: status, ...link }, { organization_id, provider: "whatsapp", connection_status: status }] });
let broken = () => null;
/** Firmy, które nie mają już Skrzynki: bez planu i po 30 dniach od końca próby. */
let closed = new Set();
const database = (...firms) => {
  broken = () => null;
  globalThis.webhookDb = memoryDb({ organization_meta_pages: firms.map(item => item.pages), organization_integrations: firms.flatMap(item => item.integrations), organization_whatsapp_numbers: [{ organization_id: firms[0].pages.organization_id, phone_number_id: NUMBER }], inbox_exclusions: [] }, { broken: query => broken(query), rpc: { collects_inbox: ({ target_organization_id }) => !closed.has(target_organization_id) } });
  return globalThis.webhookDb.tables;
};
const quietly = async action => { const original = console.error; console.error = () => {}; try { return await action(); } finally { console.error = original; } };

test("wiadomość z każdego kanału trafia do skrzynki raz, także gdy Meta dostarczy ją ponownie", async () => {
  for (const [channel, payload] of Object.entries(DELIVERIES)) {
    const tables = database(firm("org-1"));
    assert.equal(await deliver(payload), 200, channel); assert.equal(await deliver(payload), 200, channel);
    assert.deepEqual(tables.inbox_cases.map(row => [row.organization_id, row.channel, row.status]), [["org-1", channel, "new"]]);
    assert.ok(Math.abs(Date.parse(tables.inbox_cases[0].received_at) - NOW) < 1000, `${channel}: data z wiadomości`);
    assert.deepEqual(tables.inbox_case_history.map(row => [row.event_type, row.case_id]), [["received", tables.inbox_cases[0].id]]);
  }
});

test("awaria bazy na dowolnym etapie: odpowiadamy 503, a po ponownym dostarczeniu wiadomość jest w skrzynce", async () => {
  for (const [channel, payload] of Object.entries(DELIVERIES)) for (const table of [channel === "whatsapp" ? "organization_whatsapp_numbers" : "organization_meta_pages", "organization_integrations", "inbox_exclusions", "inbox_cases"]) {
    const tables = database(firm("org-1"));
    broken = query => query.table === table ? "network" : null;
    assert.equal(await quietly(() => deliver(payload)), 503, `${channel}: ${table}`);
    assert.equal(tables.inbox_cases?.length || 0, 0);
    broken = () => null;
    assert.equal(await deliver(payload), 200); assert.equal(tables.inbox_cases.length, 1, `${channel}: ${table} po powrocie bazy`);
  }
});

test("firma bez planu i po 30 dniach od próby: niczego nie zapisujemy, a awaria sprawdzenia nie gubi wiadomości", async () => {
  for (const [channel, payload] of Object.entries(DELIVERIES)) {
    const tables = database(firm("org-1"));
    closed = new Set(["org-1"]); assert.equal(await deliver(payload), 200, channel); assert.equal(tables.inbox_cases?.length || 0, 0, channel);
    closed = new Set(); broken = query => query.rpc === "collects_inbox" ? "57014" : null;
    assert.equal(await quietly(() => deliver(payload)), 503, `${channel}: Meta dostarczy jeszcze raz`);
    broken = () => null; assert.equal(await deliver(payload), 200); assert.equal(tables.inbox_cases.length, 1, channel);
  }
});

test("jedna zepsuta wiadomość nie zatrzymuje pozostałych i nie wraca w kółko", async () => {
  const tables = database(firm("org-1"));
  broken = query => query.table === "inbox_cases" && query.op === "upsert" && [query.values].flat().some(row => row.message_body === "zepsuta") ? "23514" : null;
  assert.equal(await quietly(() => deliver({ object: "page", entry: [chat("m-1", "pierwsza"), chat("m-2", "zepsuta"), chat("m-3", "trzecia")] })), 200);
  assert.deepEqual(tables.inbox_cases.map(row => row.message_body), ["pierwsza", "trzecia"]);
  // Brak wpisu w historii to nie powód, żeby prosić o wiadomość, która już jest zapisana.
  database(firm("org-1")); broken = query => query.table === "inbox_case_history" ? "network" : null;
  assert.equal(await quietly(() => deliver(DELIVERIES.messenger)), 200); assert.equal(globalThis.webhookDb.tables.inbox_cases.length, 1);
});

test("duża paczka zapisuje się cała, w kilku zapytaniach", async () => {
  const tables = database(firm("org-1"));
  assert.equal(await deliver({ object: "page", entry: Array.from({ length: 250 }, (_, index) => chat(`m-${index}`)) }), 200);
  assert.equal(tables.inbox_cases.length, 250); assert.ok(globalThis.webhookDb.calls.length <= 6, `${globalThis.webhookDb.calls.length} zapytań`);
});

test("wiadomość dostaje jedna firma: ta z działającym połączeniem", async () => {
  const both = database(firm("stara", "disconnected"), firm("nowa"));
  assert.equal(await deliver(DELIVERIES.messenger), 200); assert.deepEqual(both.inbox_cases.map(row => row.organization_id), ["nowa"]);
});

test("gdy dwie firmy mają tę samą stronę, wiadomość dostaje zawsze ta sama", async () => {
  const early = { connected_at: "2026-10-01T10:00:00+00:00" }, late = { connected_at: "2026-12-01T10:00:00+00:00" }, chosen = { selected_meta_page_id: PAGE }, other = { selected_meta_page_id: "999" };
  for (const [what, a, b, owner, without = []] of [
    ["stronę wybrała tylko druga", { ...early, ...other }, { ...late, ...chosen }, "b"], ["obie wybrały: wcześniejsza", { ...late, ...chosen }, { ...early, ...chosen }, "b"],
    ["żadna nie wybrała: wcześniejsza", early, late, "a"], ["wybrana przez firmę bez planu", { ...early, ...chosen }, late, "b", ["a"]], ["obie bez planu", early, late, null, ["a", "b"]]]) {
    for (const flip of [false, true]) for (const channel of ["messenger", "facebook_comments", "instagram_dm"]) {
      const firms = [firm("a", "connected", a), firm("b", "connected", b)], tables = database(...(flip ? firms.reverse() : firms));
      closed = new Set(without); assert.equal(await deliver(DELIVERIES[channel]), 200); closed = new Set();
      assert.deepEqual((tables.inbox_cases || []).map(row => row.organization_id), owner ? [owner] : [], `${what}, ${channel}, kolejność ${flip}`);
    }
  }
});

test("prywatne kontakty, odłączone konto i zły podpis: nic nie zapisujemy", async () => {
  const tables = database(firm("org-1")); tables.inbox_exclusions.push({ organization_id: "org-1", kind: "messenger", value: "900" });
  assert.equal(await deliver(DELIVERIES.messenger), 200); assert.equal(tables.inbox_cases?.length || 0, 0);
  const off = database(firm("org-1", "disconnected"));
  assert.equal(await deliver(DELIVERIES.messenger), 200); assert.equal(off.inbox_cases?.length || 0, 0);
  const forged = database(firm("org-1"));
  assert.equal(await deliver(DELIVERIES.messenger, "inny-sekret"), 401); assert.equal(forged.inbox_cases?.length || 0, 0);
});
