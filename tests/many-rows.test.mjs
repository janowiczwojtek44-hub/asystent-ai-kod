import test from "node:test";
import assert from "node:assert/strict";
import "./helpers-alias.mjs";

process.env.OAUTH_TOKEN_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString("base64");
const { loadVisits } = await import("@/lib/booking/server");
const { loadBusyVisits } = await import("@/lib/booking/availability");
const { knownContacts } = await import("@/lib/booking/clients");

const ORG = "0b8f3c1e-aaaa-4bbb-8ccc-444455556666", CAP = 1000;
/** Atrapa bazy, która jak prawdziwa oddaje najwyżej 1000 wierszy na zapytanie, także gdy ktoś prosi o więcej. */
const database = rows => {
  let calls = 0;
  const from = () => {
    let first = 0, last = CAP - 1; const orders = []; calls++;
    const answer = () => ({ data: rows.slice(first, Math.min(last, first + CAP - 1) + 1), error: null });
    const chain = new Proxy({}, { get: (_, key) => key === "then" ? (done, fail) => Promise.resolve(answer()).then(done, fail)
      : key === "range" ? (start, end) => { assert.ok(orders.includes("id"), "strony muszą mieć stałą kolejność"); first = start; last = end; return chain; }
      : key === "limit" ? count => { last = count - 1; return chain; } : key === "order" ? column => { orders.push(column); return chain; } : () => chain });
    return chain;
  };
  return { client: { from }, calls: () => calls };
};
const visit = index => ({ id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, kind: "visit", status: "booked", title: "Strzyżenie", starts_at: "2027-01-04T09:00:00Z", ends_at: "2027-01-04T10:00:00Z", client: null, contact_name: `Klient ${index}` });

test("duży salon widzi wszystkie wizyty, a zajęte godziny nie wyglądają na wolne", async () => {
  const many = Array.from({ length: 2300 }, (_, index) => visit(index)), base = database(many);
  assert.equal((await loadVisits(base.client, ORG, { from: "2027-01-04T00:00:00Z", to: "2027-02-04T00:00:00Z" })).length, 2300);
  assert.equal((await loadBusyVisits(database(many).client, ORG, "2027-01-04", 30)).length, 2300);
  assert.equal(base.calls(), 3);
});

test("mała firma nie płaci za to dodatkowym zapytaniem", async () => {
  const base = database([visit(1), visit(2)]);
  assert.equal((await loadVisits(base.client, ORG, { from: "2027-01-04T00:00:00Z", to: "2027-02-04T00:00:00Z" })).length, 2);
  assert.equal(base.calls(), 1);
});

test("ponownie wklejona lista nie dubluje klientów, nawet gdy jest ich ponad tysiąc", async () => {
  const people = Array.from({ length: 1500 }, (_, index) => ({ id: `${index}`, phone: `+48500${String(index).padStart(6, "0")}`, email: index % 2 ? null : `Klient${index}@Example.com` }));
  const known = await knownContacts(database(people).client, ORG);
  assert.equal(known.phones.size, 1500);
  assert.ok(known.phones.has("+48500001499"));
  assert.ok(known.emails.has("klient1498@example.com"), "e-mail porównujemy bez względu na wielkość liter");
});
