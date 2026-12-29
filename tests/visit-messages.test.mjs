import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";
import { memoryDb } from "./helpers-db.mjs";

// Kto z linkiem do rezerwacji może wyłączyć wiadomości całej kartotece, a kto tylko tej jednej rezerwacji.
stub("@/lib/supabase/service", "export const createServiceClient = () => globalThis.visitDb;");
process.env.OAUTH_TOKEN_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString("base64");
process.env.NEXT_PUBLIC_APP_URL ||= "https://example.test";
const { linkKey, toVisit } = await import("@/lib/booking/server");
const { findPublicVisit } = await import("@/lib/booking/public");
const { canOffer, isMuted } = await import("@/lib/booking/view");
const { shownVisitToken, visitToken } = await import("../src/lib/booking/links.mjs");
const { POST } = await import("@/app/api/public/visits/[token]/route");
const { GET: calendar } = await import("@/app/wizyta/[token]/kalendarz/route");
const { NextRequest } = await import("next/server");

const ID = "0b8f3c1e-1111-4222-8333-444455556666", ORG = "0b8f3c1e-aaaa-4bbb-8ccc-444455556666", DAY = 86400000;
const card = { id: "client-1", name: "Anna Nowak", phone: "+48600100200", email: "anna@example.test", reminders_off: false };
const visit = (extra = {}) => ({ id: ID, organization_id: ORG, kind: "visit", status: "booked", title: "Strzyżenie", starts_at: new Date(Date.now() + 5 * DAY).toISOString(), ends_at: new Date(Date.now() + 5 * DAY + 3600000).toISOString(),
  people: null, price_gr: null, address: "", note: "", client_note: "", source: "online", contact_name: null, contact_phone: null, contact_email: null, reminders_off: false, client: card, ...extra });
const database = row => {
  const changes = [];
  globalThis.visitDb = memoryDb({ visits: [{ ...row, clients: row.client }], clients: [{ ...card, organization_id: ORG, marketing_consent_at: "2026-01-01" }], booking_settings: [{ organization_id: ORG, slug: "salon", online_enabled: true, feed_version: 1, cancel_window_h: 12 }], business_profiles: [{ organization_id: ORG, business_name: "Salon" }] },
    { rpc: { visits_feature_enabled: true, set_visit_messages: args => { changes.push(args); return "visit"; } } });
  return { changes, tables: globalThis.visitDb.tables };
};
const press = async (token, on) => (await POST(new NextRequest(`https://example.test/api/public/visits/${token}`, { method: "POST", body: JSON.stringify({ action: "reminders", on }), headers: { origin: "https://example.test", host: "example.test", "content-type": "application/json" } }), { params: Promise.resolve({ token }) })).status;

test("kartotekę zmienia tylko link, który dostała osoba z kartoteki", async () => {
  const sent = visitToken(ID, linkKey()), shown = shownVisitToken(ID, linkKey());
  for (const [what, row, token, owns] of [
    ["ekran po rezerwacji na cudzy telefon i e-mail", visit(), shown, false], ["wiadomość na adres z kartoteki", visit(), sent, true],
    ["cudzy telefon, własny e-mail", visit({ contact_email: "obcy@example.test" }), sent, false], ["kartoteka bez e-maila", visit({ client: { ...card, email: null } }), sent, false],
    ["wizyta wpisana przez firmę", visit({ source: "manual", contact_email: "maz@example.test" }), sent, true], ["bez kartoteki", visit({ client: null, source: "manual" }), sent, false]]) {
    database(row); const found = await findPublicVisit(globalThis.visitDb, token);
    assert.deepEqual([found.ownsCard, found.fromMessage], [owns, token === sent], what);
  }
});

test("wyłączenie wiadomości idzie przez bazę i mówi jej, skąd jest link", async () => {
  for (const [token, from_message] of [[shownVisitToken(ID, linkKey()), false], [visitToken(ID, linkKey()), true]]) for (const on of [false, true]) {
    const { changes, tables } = database(visit());
    assert.equal(await press(token, on), 200); assert.deepEqual(changes, [{ target_visit_id: ID, turn_on: on, from_message }]);
    assert.deepEqual([tables.clients[0].reminders_off, tables.clients[0].marketing_consent_at], [false, "2026-01-01"], "aplikacja sama nie rusza kartoteki");
  }
});

test("plik kalendarza nie zamienia linku z ekranu w pełny link", async () => {
  database(visit()); const token = shownVisitToken(ID, linkKey());
  const file = (await (await calendar(new Request("https://example.test/"), { params: Promise.resolve({ token }) })).text()).replace(/\r\n /g, "");
  assert.ok(file.includes(`/wizyta/${token}`)); assert.ok(!file.includes(visitToken(ID, linkKey())));
});

test("rezerwacja z wyłączonymi wiadomościami nie dostaje propozycji ani podpowiedzi SMS", () => {
  assert.equal(isMuted(toVisit(visit())), false); assert.equal(canOffer(toVisit(visit())), true);
  for (const row of [visit({ reminders_off: true }), visit({ client: { ...card, reminders_off: true } })]) { assert.equal(isMuted(toVisit(row)), true); assert.equal(canOffer(toVisit(row)), false); }
});
