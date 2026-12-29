import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";

// Prawdziwe reguły, udawane wykonanie: sprawdzamy, kto może prosić o przegląd i co wraca do przeglądarki.
stub("@/lib/inbox/actor", "export const getInboxActor = async () => globalThis.actor;");
stub("@/lib/admin/feature-access", "export const hasCustomerFeatureAccess = async () => globalThis.allowed; export const isSystemAdministrator = async () => false; export const MAILBOX_FEATURES = [];");
stub("@/lib/supabase/service", "export const createServiceClient = () => globalThis.service;");
stub("@/lib/ai/provider", "export const providerErrorMessage = (code, { queued } = {}) => `${code}${queued ? ' (w kolejce)' : ''}`;");
stub("@/lib/inbox/processor", "export const runInboxQueue = async (service, options) => { globalThis.done.push(['ai', options.organizationId]); return globalThis.queue; };");
stub("@/lib/inbox/review-server", `const did = (...what) => globalThis.done.push(what);
  export const startReview = async (service, org, again) => { did('start', org, again); return globalThis.started; };
  export const stepReview = async (service, org, user) => { did('step', org, user); if (globalThis.step instanceof Error) throw globalThis.step; return globalThis.step; };
  export const askForDrafts = async (service, org) => { did('drafts', org); return true; };
  export const loadReview = async (client, service, org) => ({ firm: org });`);
const { NextRequest } = await import("next/server.js");
const route = await import("@/app/api/inbox/review/route");
process.env.NEXT_PUBLIC_APP_URL = "https://app.test";

function world(values = {}) {
  Object.assign(globalThis, { actor: { ok: true, actor: { client: {}, organizationId: "org-1", userId: "user-1" } }, allowed: true, service: {}, started: "started", step: null, queue: null, done: [], ...values });
  return globalThis.done;
}
const post = async (action, origin = "https://app.test") => {
  const response = await route.POST(new NextRequest("https://app.test/api/inbox/review", { method: "POST", body: JSON.stringify({ action }), headers: { "content-type": "application/json", origin } }));
  return { status: response.status, ...await response.json() };
};

test("only a manager whose plan has the inbox can start a review", async () => {
  let done = world({ actor: { ok: false, status: 403, message: "Brak dostępu." } });
  assert.deepEqual(await post("start"), { status: 403, error: "Brak dostępu." });
  done = world({ allowed: false });
  assert.equal((await post("start")).status, 403); assert.equal((await route.GET()).status, 403);
  done = world();
  assert.equal((await post("start", "https://obca.test")).status, 403, "another site cannot start it");
  assert.equal((await post("kasuj")).status, 400);
  assert.deepEqual(done, []);
});

test("starting, checking again and asking for drafts return the whole state of the screen", async () => {
  const done = world();
  assert.deepEqual([await post("start"), await post("again"), await post("drafts")], Array(3).fill({ status: 200, state: { firm: "org-1" } }));
  assert.deepEqual(done, [["start", "org-1", false], ["start", "org-1", true], ["drafts", "org-1"]]);
  world({ started: "no_mailbox" }); assert.match((await post("start")).error, /połącz skrzynkę/);
  world({ started: "unavailable" }); assert.equal((await post("start")).status, 503);
});

test("a step says whether anything moved, so two open pages do not spin", async () => {
  world({ step: { channel: "gmail", status: "reading" } }); assert.equal((await post("step")).moved, true);
  world(); assert.equal((await post("step")).moved, false);
  world({ step: new Error("baza") }); const lost = await post("step");
  assert.equal(lost.status, 503); assert.doesNotMatch(lost.error, /baza/, "technical details stay on the server");
});

test("drafts go one at a time and stop on a problem with the whole AI, not with one message", async () => {
  const ask = async queue => { const done = world({ queue }); const { more, problem } = await post("draft"); assert.deepEqual(done, [["ai", "org-1"]], "only this firm's messages"); return [more, problem]; };
  assert.deepEqual(await ask(null), [false, ""]);
  assert.deepEqual(await ask({ ok: true, outcome: "drafted" }), [true, ""]);
  assert.deepEqual(await ask({ ok: false, outcome: "invalid_ai_output" }), [true, "invalid_ai_output (w kolejce)"]);
  assert.deepEqual(await ask({ ok: false, outcome: "free_daily_limit" }), [false, "free_daily_limit (w kolejce)"]);
});
