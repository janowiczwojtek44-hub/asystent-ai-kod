import test from "node:test";
import assert from "node:assert/strict";
import { clearPendingIdempotencyKey, getOrCreatePendingIdempotencyKey } from "../src/lib/integrations/pending-idempotency-key.mjs";

function memoryStorage() {
  const values = new Map();
  return {
    get length() { return values.size; },
    key(index) { return [...values.keys()][index] ?? null; },
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, value); },
    removeItem(key) { values.delete(key); },
  };
}

test("pending idempotency key survives a page reload through browser storage", () => {
  const storage = memoryStorage();
  const first = getOrCreatePendingIdempotencyKey(storage, "fingerprint", { now: 1000, createKey: () => "123e4567-e89b-42d3-a456-426614174000" });
  const afterReload = getOrCreatePendingIdempotencyKey(storage, "fingerprint", { now: 2000, createKey: () => "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
  assert.equal(first, afterReload);
});

test("changed event data uses a distinct pending key", () => {
  const storage = memoryStorage();
  const first = getOrCreatePendingIdempotencyKey(storage, "event-a", { createKey: () => "123e4567-e89b-42d3-a456-426614174000" });
  const changed = getOrCreatePendingIdempotencyKey(storage, "event-b", { createKey: () => "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
  assert.notEqual(first, changed);
});

test("expired pending keys are replaced", () => {
  const storage = memoryStorage();
  const first = getOrCreatePendingIdempotencyKey(storage, "fingerprint", { now: 1000, createKey: () => "123e4567-e89b-42d3-a456-426614174000" });
  const refreshed = getOrCreatePendingIdempotencyKey(storage, "fingerprint", { now: 86_401_001, createKey: () => "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
  assert.notEqual(first, refreshed);
});

test("a confirmed request can clear its pending key", () => {
  const storage = memoryStorage();
  const first = getOrCreatePendingIdempotencyKey(storage, "fingerprint", { now: 1000, createKey: () => "123e4567-e89b-42d3-a456-426614174000" });
  clearPendingIdempotencyKey(storage, "fingerprint");
  const next = getOrCreatePendingIdempotencyKey(storage, "fingerprint", { now: 2000, createKey: () => "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
  assert.notEqual(first, next);
});
