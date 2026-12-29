import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";
import { memoryDb } from "./helpers-db.mjs";
import { planLabel, usageLabel, usd } from "../src/lib/admin/ai-costs.mjs";

stub("@/lib/admin/system-admin", "export const getSystemAdminActor = async () => globalThis.admin;");
stub("@/lib/supabase/service", "export const createServiceClient = () => globalThis.admin.service;");
stub("@/lib/observability/error-log", "export const recordSafeApplicationError = async () => {}, reportSafeApplicationError = () => {};");
const costs = await import("@/app/api/admin/ai/route"), packages = await import("@/app/api/admin/packages/route");
const { NextRequest } = await import("next/server.js");

const plain = text => text.replace(/\u00a0/g, " ");
const firm = (extra = {}) => ({ id: "org-1", name: "Salon Ania", source: "platform", plan: "Asystent", budgetUsd: 3, spentUsd: 1.204, costUsd: 1.204, limit: 800, used: 321, endsAt: null, requests: 340, failed: 0, replies: 300, ...extra });
const PACKAGE = "11111111-1111-4111-8111-111111111111";
const request = (path, method, body) => new NextRequest(`https://app.example${path}`, { method, headers: { origin: "https://app.example", host: "app.example", "content-type": "application/json" }, body: JSON.stringify(body) });

test("koszt firmy w panelu: kwota z budżetu, odpowiedzi i błędy, a bez budżetu sama liczba zapytań", () => {
  assert.equal(plain(usageLabel(firm())), "1,20 USD z 3,00 USD, ok. 321 z 800 odpowiedzi");
  assert.equal(plain(usageLabel(firm({ failed: 2, used: 900 }))), "1,20 USD z 3,00 USD, ok. 800 z 800 odpowiedzi, 2 błędy");
  assert.equal(usageLabel(firm({ source: "manual", budgetUsd: null, requests: 5 })), "5 zapytań");
  assert.deepEqual([firm(), firm({ source: "trial", endsAt: "2027-01-10T11:00:00Z" }), firm({ source: "manual" }), firm({ source: "none", plan: null })].map(planLabel),
    ["Asystent", "Okres próbny do 10 stycznia", "Dostęp włączony ręcznie, na własnym kluczu firmy", "Bez planu"]);
  assert.equal(plain(usd(null)), "0,00 USD");
});

test("panel mówi, że brakuje klucza na serwerze, ale samego klucza nie wysyła", async () => {
  const db = memoryDb({ ai_provider_controls: [{ provider: "openrouter", enabled: true }] }, { rpc: { get_system_admin_ai_costs: { firms: [firm()], totalUsd: 1.2 } } });
  globalThis.admin = { status: "authorized", user: { id: "a1" }, service: db };
  const read = async () => { const response = await costs.GET(); return [response.status, await response.text()]; };
  delete process.env.OPENROUTER_API_KEY; assert.match((await read())[1], /"keyReady":false/);
  process.env.OPENROUTER_API_KEY = "sk-or-tajny"; const [status, body] = await read(); delete process.env.OPENROUTER_API_KEY;
  assert.equal(status, 200); assert.match(body, /"enabled":true,"keyReady":true/); assert.doesNotMatch(body, /tajny/);
  globalThis.admin = { status: "forbidden" }; assert.equal((await read())[0], 403);
});

test("budżet AI pakietu: zapisuje się razem z ceną, bez pisania przez AI jest zerem, a próby panel nie rusza", async () => {
  const save = async (extra, options) => {
    const db = memoryDb({}, { rpc: { update_system_admin_package: null, set_system_admin_package_offer: null, set_system_admin_package_ai: null }, ...options });
    globalThis.admin = { status: "authorized", user: { id: "a1" }, service: db };
    const response = await packages.PUT(request("/api/admin/packages", "PUT", { packageId: PACKAGE, name: "Asystent", features: ["gmail", "ai_generation"], price: "49 zł", ...extra }));
    return [response.status, db.calls.find(call => call.rpc === "set_system_admin_package_ai")?.args];
  };
  assert.deepEqual(await save({ aiBudgetUsd: 3, aiAnswers: 800 }), [200, { actor_user_id: "a1", target_package_id: PACKAGE, new_budget_usd: 3, new_answers: 800 }]);
  assert.deepEqual((await save({ features: ["google_calendar"], aiBudgetUsd: 3, aiAnswers: 800 }))[1], { actor_user_id: "a1", target_package_id: PACKAGE, new_budget_usd: 0, new_answers: 0 });
  assert.deepEqual(await save({}), [200, undefined], "okres próbny: panel nie wysyła budżetu");
  assert.equal((await save({ aiBudgetUsd: 101, aiAnswers: 800 }))[0], 400);
  const original = console.error; console.error = () => {};
  try { assert.equal((await save({ aiBudgetUsd: 3, aiAnswers: 800 }, { broken: call => call.rpc === "set_system_admin_package_ai" ? "57014" : null }))[0], 409); } finally { console.error = original; }
});
