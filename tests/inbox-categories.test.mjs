import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_INBOX_CATEGORIES, parseInboxClassification } from "../src/lib/inbox/categories.mjs";

test("default inbox categories cover supported triage cases", () => {
  assert.deepEqual(DEFAULT_INBOX_CATEGORIES.map(category => category.key), [
    "important", "lead", "booking", "booking_deposit", "unknown_answer", "complaint", "collaboration", "spam",
  ]);
});

test("classification parsing bounds values and routes deposit cases to payment review", () => {
  const result = parseInboxClassification(JSON.stringify({ categories: ["booking", "booking_deposit", "invented"], priority: 110, summary: "  Prosi o termin  ", needs_owner: false }));
  assert.deepEqual(result.categories, ["booking", "booking_deposit", "invented"]);
  assert.equal(result.priority, 100);
  assert.equal(result.summary, "Prosi o termin");
  assert.equal(result.needsOwner, true);
  assert.equal(result.status, "waiting_payment");
});

test("invalid or malformed classifications fail closed", () => {
  assert.equal(parseInboxClassification("not JSON"), null);
  assert.deepEqual(parseInboxClassification("{}"), {
    categories: ["unknown_answer"], summary: "", reason: "", action: "", priority: 80, needsOwner: true, status: "owner_decision",
  });
});
