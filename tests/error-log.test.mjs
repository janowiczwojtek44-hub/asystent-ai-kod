// Alarm, którego baza nie przyjmie, przepada po cichu. Sprawdzamy adres tą samą regułą, co funkcja record_application_error.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { stub } from "./helpers-alias.mjs";

stub("@/lib/supabase/service", "export const createServiceClient = () => ({ rpc: async (name, args) => { globalThis.saved.push(args); return { error: null }; } });");
const { recordSafeApplicationError } = await import("@/lib/observability/error-log");
const { reportServerKey } = await import("@/lib/ai/server-key");

const folder = new URL("../supabase/migrations/", import.meta.url);
const sql = readdirSync(folder).sort().map(name => readFileSync(new URL(name, folder), "utf8")).filter(text => /function public\.record_application_error\(/i.test(text)).at(-1);
const rule = new RegExp(/request_route\s*!~\s*'([^']+)'/.exec(sql)[1]), codeRule = new RegExp(/error_code\s*!~\s*'([^']+)'/.exec(sql)[1]);

test("każdy adres i kod przechodzi przez regułę bazy", async () => {
  globalThis.saved = [];
  for (const route of ["ai/server-key", "ai/google/gemini:free", "/api/content/generate?token=x", "/api/quotes/[quoteId]", "//api//x", "", "?", "ą".repeat(300)]) await recordSafeApplicationError({ category: "ai", code: "Kod z odstępem!", route });
  for (const row of globalThis.saved) { assert.match(row.request_route, rule); assert.match(row.error_code, codeRule); }
  assert.equal(globalThis.saved.length, 8); assert.equal(globalThis.saved[0].request_route, "/ai/server-key"); assert.equal(globalThis.saved[2].request_route, "/api/content/generate", "bez parametrów");
});

test("niedziałający klucz AI trafia do „Błędów”, raz na godzinę", async t => {
  globalThis.saved = []; t.mock.method(console, "error", () => {});
  reportServerKey("missing", "firma"); reportServerKey("missing", "firma"); await new Promise(resolve => setImmediate(resolve));
  assert.equal(globalThis.saved.length, 1);
  assert.match(globalThis.saved[0].request_route, rule); assert.deepEqual([globalThis.saved[0].error_code, globalThis.saved[0].error_severity], ["ai_key_missing", "critical"]);
});
