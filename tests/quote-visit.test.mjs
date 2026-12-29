import "./helpers-alias.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { memoryDb } from "./helpers-db.mjs";
const { acceptQuoteForVisit, reopenQuoteAfterVisit } = await import("../src/lib/quotes/server.ts");

const NOW = new Date("2026-12-25T10:00:00Z");
const offer = (id, status, organization_id = "firma") => ({ id, organization_id, status, responded_at: null });

test("umówiony termin przyjmuje ofertę raz i zostawia ślad w historii", async () => {
  const db = memoryDb({ quotes: [offer("a", "wyslana"), offer("b", "otwarta"), offer("c", "do_zatwierdzenia")], quote_events: [] });
  for (const id of ["a", "b", "c"]) assert.equal(await acceptQuoteForVisit(db, "firma", id, "wizyta", "wlasciciel", NOW), true);
  assert.equal(await acceptQuoteForVisit(db, "firma", "a", "wizyta-2", "wlasciciel", NOW), false);
  assert.deepEqual(db.tables.quotes.map(row => [row.status, row.responded_at]), Array(3).fill(["zaakceptowana", NOW.toISOString()]));
  assert.deepEqual(db.tables.quote_events.map(row => [row.quote_id, row.event_type, row.details.visit_id, row.actor_user_id]), ["a", "b", "c"].map(id => [id, "accepted_by_owner", "wizyta", "wlasciciel"]));
});

test("odrzuconej, wygasłej i cudzej oferty termin nie rusza", async () => {
  const db = memoryDb({ quotes: [offer("a", "odrzucona"), offer("b", "wygasla"), offer("c", "wyslana", "inna-firma")], quote_events: [] });
  for (const id of ["a", "b", "c", "nie-ma"]) assert.equal(await acceptQuoteForVisit(db, "firma", id, "wizyta", "wlasciciel", NOW), false);
  assert.deepEqual(db.tables.quotes.map(row => row.status), ["odrzucona", "wygasla", "wyslana"]);
  assert.equal(db.tables.quote_events.length, 0);
});

test("cofnięty zapis wizyty oddaje ofercie poprzedni stan", async () => {
  const db = memoryDb({ quotes: [offer("a", "wyslana"), offer("b", "otwarta"), offer("c", "do_zatwierdzenia")], quote_events: [], visits: [] });
  for (const id of ["a", "b", "c"]) {
    await acceptQuoteForVisit(db, "firma", id, `wizyta-${id}`, "wlasciciel", NOW);
    assert.equal(await reopenQuoteAfterVisit(db, "firma", id, `wizyta-${id}`, "wlasciciel", NOW), true);
    assert.equal(await reopenQuoteAfterVisit(db, "firma", id, `wizyta-${id}`, "wlasciciel", NOW), false);
  }
  assert.deepEqual(db.tables.quotes.map(row => [row.status, row.responded_at]), [["wyslana", null], ["otwarta", null], ["do_zatwierdzenia", null]]);
  assert.deepEqual(db.tables.quote_events.filter(row => row.event_type === "acceptance_undone").map(row => [row.quote_id, row.details.visit_id]), [["a", "wizyta-a"], ["b", "wizyta-b"], ["c", "wizyta-c"]]);
});

test("cofnięcie nie rusza oferty, którą przyjęto inaczej albo która ma jeszcze termin", async () => {
  const accepted = async (extra = {}) => {
    const db = memoryDb({ quotes: [offer("a", "wyslana")], quote_events: [], visits: [], ...extra });
    await acceptQuoteForVisit(db, "firma", "a", "wizyta", "wlasciciel", NOW);
    return db;
  };
  const stays = async (db, visit = "wizyta", company = "firma", status = "zaakceptowana") => {
    assert.equal(await reopenQuoteAfterVisit(db, company, "a", visit, "wlasciciel", NOW), false);
    assert.equal(db.tables.quotes[0].status, status);
  };
  await stays(await accepted(), "inna-wizyta");
  await stays(await accepted(), "wizyta", "inna-firma");
  await stays(await accepted({ visits: [{ id: "druga", organization_id: "firma", quote_id: "a" }] }));
  const rejected = await accepted();
  rejected.tables.quotes[0].status = "odrzucona";
  await stays(rejected, "wizyta", "firma", "odrzucona");
  // Klient zgodził się sam, a termin umówiono później: wpis o przyjęciu nie ma numeru wizyty.
  await stays(memoryDb({ quotes: [offer("a", "zaakceptowana")], quote_events: [{ organization_id: "firma", quote_id: "a", event_type: "accepted_by_customer", details: {} }], visits: [] }));
  await stays(memoryDb({ quotes: [offer("a", "zaakceptowana")], quote_events: [{ organization_id: "firma", quote_id: "a", event_type: "accepted_by_owner", details: {} }], visits: [] }));
});
