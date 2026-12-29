import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";
import { memoryDb } from "./helpers-db.mjs";
import { allowanceBlocks, nextBudgetReset, reservationCode } from "../src/lib/ai/budget.mjs";
import { aiIncluded, aiWrites, allowanceMeter, allowanceNotice, answersLabel, endedNote, writtenSentence } from "../src/lib/ai/allowance-view.mjs";
import { retryPlan } from "../src/lib/inbox/queue.mjs";

// Kto płaci za AI i kiedy asystent przestaje pisać. Prawdziwy wybór klucza i modelu, podstawiona baza i dostawca.
stub("@/lib/supabase/service", "export const createServiceClient = () => globalThis.service;");
stub("@/lib/admin/feature-access", "export const isSystemAdministrator = async () => false;");
stub("@/lib/ai/provider-vault.mjs", "export const decryptAiProviderKey = value => { if (value === 'zepsuty') throw new Error(); return `klucz:${value}`; };");
stub("@/lib/observability/error-log", "export const recordSafeApplicationError = async entry => { globalThis.reported.push(entry.code); }, reportSafeApplicationError = recordSafeApplicationError;");
const { createAiTaskResponse, getOrganizationAiProvider, providerErrorMessage, reservedModel } = await import("@/lib/ai/provider");

const ORG = "org-1";
const plan = extra => ({ source: "platform", plan: "Asystent", budget: 3, spent: 0, limit: 800, used: 0, ...extra });
const trial = extra => ({ source: "trial", plan: "Okres próbny", budget: 1, spent: 0, limit: 300, used: 0, pool: 2, poolSpent: 0, ...extra });
const ownKey = extra => ({ organization_id: ORG, provider: "openai", encrypted_api_key: "abc", model: "gpt-6-luna", cost_consent_at: "2026-12-01", updated_at: "2026-12-01", ...extra });
const choose = async (allowance, { rows = [], key = "sk-serwer", ...options } = {}) => {
  globalThis.reported = [];
  if (key) process.env.OPENROUTER_API_KEY = key; else delete process.env.OPENROUTER_API_KEY;
  globalThis.service = memoryDb({ organization_ai_providers: rows }, { rpc: { byok_ai_feature_access: true, ai_allowance: allowance } });
  return getOrganizationAiProvider(ORG, "message_reply", "user-1", options);
};

test("plan i próba piszą na jednym kluczu serwera, a baza wie, z którego budżetu to policzyć", async () => {
  for (const allowance of [plan(), trial()]) {
    const access = await choose(allowance);
    assert.equal(access.ok, true);
    assert.equal(access.config.apiKey, "sk-serwer"); assert.equal(access.config.source, allowance.source);
    assert.equal(reservedModel(access.config), `${allowance.source}:openrouter:google/gemma-4-31b-it`);
    assert.equal(access.config.fallbackModels.length, 1);
  }
});

test("dawne darmowe konto OpenRouter firmy nie jest już używane, także gdy serwer nie ma klucza", async () => {
  const rows = [{ organization_id: ORG, provider: "openrouter", encrypted_api_key: "stare", model: "x:free", cost_consent_at: null, updated_at: "2026-12-01" }];
  assert.equal((await choose(plan(), { rows })).config.apiKey, "sk-serwer");
  const missing = await choose(plan(), { rows, key: "" });
  assert.deepEqual(missing, { ok: false, code: "ai_setup_pending" });
  assert.deepEqual(globalThis.reported, ["ai_key_missing"], "administrator dowiaduje się, że brakuje klucza");
  assert.match(providerErrorMessage("ai_setup_pending"), /po naszej stronie/);
});

test("własny płatny klucz firmy nie ma naszego limitu, ale bez planu też nie pisze", async () => {
  const access = await choose(plan({ spent: 99 }), { rows: [ownKey()] });
  assert.equal(access.config.source, "own"); assert.equal(access.config.apiKey, "klucz:abc");
  assert.equal((await choose({ source: "none" }, { rows: [ownKey()] })).code, "ai_plan_required");
  assert.equal((await choose(plan(), { rows: [ownKey({ encrypted_api_key: "zepsuty" })] })).code, "credentials_unreadable");
  assert.equal((await choose({ source: "manual" })).code, "ai_plan_required", "dostęp włączony ręcznie nie wydaje naszych pieniędzy");
  assert.equal((await choose({ source: "manual" }, { rows: [ownKey()] })).config.source, "own");
});

test("wyłącznik administratora zatrzymuje pisanie na kluczu serwera", async () => {
  assert.equal((await choose(plan({ paused: true }))).code, "ai_setup_pending");
  assert.equal((await choose(plan({ paused: true }), { rows: [ownKey()] })).ok, true, "firma z własnym kluczem pisze dalej");
});

test("budżet: koniec ma własną nazwę, a pomysły na posty znikają przy 80%", () => {
  assert.equal(allowanceBlocks(plan({ spent: 2.99 })), null);
  assert.equal(allowanceBlocks(plan({ spent: 3 })), "ai_budget_reached");
  assert.equal(allowanceBlocks(plan({ spent: 2.39 }), { posts: true }), null);
  assert.equal(allowanceBlocks(plan({ spent: 2.41 }), { posts: true }), "ai_budget_reserve");
  assert.equal(allowanceBlocks(plan({ spent: 2.41 })), null, "odpowiedzi klientom idą dalej");
  assert.equal(allowanceBlocks(plan({ budget: 0 })), "ai_not_in_plan", "Kalendarz za 29 zł nie ma AI");
  // Próba: jeden dolar na całe 14 dni i osobny dzienny bezpiecznik na wszystkie próby razem.
  assert.equal(allowanceBlocks(trial({ spent: 0.99, poolSpent: 1.99 })), null);
  assert.equal(allowanceBlocks(trial({ spent: 1 })), "ai_trial_limit");
  assert.equal(allowanceBlocks(trial({ poolSpent: 2 })), "ai_trial_pool");
  // Bez podłączonego konta próba ma 30 odpowiedzi, a konto użyte już w innej próbie nie daje żadnej.
  assert.equal(allowanceBlocks(trial({ locked: "connect", budget: 0.1, spent: 0.09 })), null);
  assert.equal(allowanceBlocks(trial({ locked: "connect", budget: 0.1, spent: 0.1 })), "ai_trial_connect");
  assert.equal(allowanceBlocks(trial({ locked: "reused", budget: 0 })), "ai_trial_reused");
  for (const code of ["ai_trial_connect", "ai_trial_reused"]) assert.equal(reservationCode({ code: "P0001", message: code }), code);
  assert.match(providerErrorMessage("ai_trial_connect", { queued: true }), /[Pp]odłącz skrzynkę, Facebooka albo WhatsApp/);
  assert.match(providerErrorMessage("ai_trial_reused"), /w innej firmie/);
  assert.equal(reservationCode({ code: "54000" }), "ai_concurrency_guard", "„25 naraz” to coś innego niż koniec budżetu");
  assert.equal(reservationCode({ code: "P0001", message: "ai_budget_reached" }), "ai_budget_reached");
  assert.equal(reservationCode({ code: "P0001", message: "cokolwiek" }), "ai_reservation_failed");
});

test("wiadomości nie przepadają: po końcu budżetu czekają do pierwszego, po limicie prób do jutra", () => {
  const now = new Date("2026-12-27T12:00:00Z"), next = code => retryPlan(code, 2, now);
  assert.equal(nextBudgetReset(now), "2026-12-31T23:05:00.000Z", "pierwszy stycznia w Polsce");
  assert.equal(nextBudgetReset(new Date("2026-07-31T21:30:00Z")), "2026-07-31T22:05:00.000Z", "czas letni");
  assert.deepEqual(next("ai_budget_reached"), { retryAt: "2026-12-31T23:05:00.000Z", attempts: 2, giveUp: false });
  assert.deepEqual(next("ai_trial_pool"), { retryAt: "2026-12-28T00:05:00.000Z", attempts: 2, giveUp: false });
  assert.deepEqual(next("ai_trial_limit"), { retryAt: "2026-12-28T12:00:00.000Z", attempts: 2, giveUp: false });
  for (const code of ["ai_trial_connect", "ai_trial_reused"]) assert.equal(next(code).giveUp, false, "podłączenie konta budzi kolejkę w bazie");
  assert.deepEqual(next("ai_setup_pending"), { retryAt: "2026-12-27T12:30:00.000Z", attempts: 2, giveUp: false });
});

test("koszt liczy się z każdej próby, a kłopot z naszym kluczem nie obwinia klienta", async () => {
  const access = await choose(plan()), real = globalThis.fetch, asked = [];
  try {
    globalThis.fetch = async (_url, init) => { const body = JSON.parse(init.body); asked.push(body.model); return Response.json({ choices: [{ message: { content: asked.length === 1 ? "" : "Dzień dobry" } }], usage: { cost: asked.length === 1 ? 0.0004 : 0.0011 } }); };
    const answer = await createAiTaskResponse(ORG, "message_reply", { instructions: "x", input: "y" }, access.config);
    assert.equal(answer.ok, true); assert.deepEqual(asked, ["google/gemma-4-31b-it", "nvidia/nemotron-3.5-super-vl"]);
    assert.equal(access.config.spentUsd.toFixed(4), "0.0015", "pusta odpowiedź głównego modelu też kosztowała");
    globalThis.fetch = async () => Response.json({ error: { message: "Insufficient credits" } }, { status: 402 });
    globalThis.reported = [];
    const failed = await createAiTaskResponse(ORG, "message_reply", { instructions: "x", input: "y" }, (await choose(plan())).config);
    assert.equal(failed.code, "ai_setup_pending"); assert.deepEqual(globalThis.reported, ["ai_key_provider_no_credits"]);
  } finally { globalThis.fetch = real; }
});

test("klient widzi liczbę odpowiedzi, a nie dolary", () => {
  assert.equal(answersLabel(800), "Do 800 odpowiedzi AI miesięcznie");
  assert.equal(answersLabel(1200).replace(/\s/g, " "), "Do 1200 odpowiedzi AI miesięcznie");
  assert.equal(answersLabel(0), "");
  const view = { source: "platform", limit: 800, used: 640, percent: 80, out: false, own: false, resetsAt: "2026-12-31T23:00:00Z", endsAt: null };
  const meter = allowanceMeter(view);
  assert.equal(meter.text, "Wykorzystano ok. 640 z 800 odpowiedzi w tym miesiącu."); assert.match(meter.renews, /1 stycznia/); assert.match(meter.warning, /pomysły na posty/);
  assert.equal(allowanceMeter({ ...view, own: true }), null);
  assert.equal(allowanceNotice(view), null);
  const notice = allowanceNotice({ ...view, used: 800, percent: 100, out: true });
  assert.match(notice.text, /Wiadomości przychodzą dalej, ale asystent nie pisze\. Weź wyższy plan albo poczekaj do 1 stycznia/);
  assert.equal(allowanceNotice({ ...view, source: "trial", out: true, limit: 300 }).cta, "Zamów plan");
  assert.equal(aiIncluded({ source: "platform", limit: 0 }), false); assert.equal(aiWrites({ ...view, out: true }), false); assert.equal(aiWrites({ ...view, out: true, own: true }), true);
  for (const text of [meter.text, meter.renews, notice.text]) assert.doesNotMatch(text, /\$|USD|dolar|token|OpenRouter|Gemma/i);
});

test("próba bez podłączonego konta mówi, co zrobić, a użyte już konto mówi, dlaczego asystent nie pisze", () => {
  const view = { source: "trial", plan: "Okres próbny", limit: 30, used: 10, percent: 33, out: false, own: false, locked: "connect", resetsAt: null, startsAt: "2026-12-27T10:00:00Z", endsAt: "2027-01-10T10:00:00Z" };
  const meter = allowanceMeter(view);
  assert.equal(meter.text, "Wykorzystano ok. 10 z 30 odpowiedzi na start."); assert.match(meter.warning, /Podłącz skrzynkę, Facebooka albo WhatsApp.*300/);
  assert.equal(allowanceNotice(view), null, "dopóki pisze, baner nie przeszkadza");
  const connect = allowanceNotice({ ...view, used: 30, percent: 100, out: true });
  assert.equal(connect.href, "/integrations"); assert.equal(connect.cta, "Podłącz konto");
  const reused = { ...view, locked: "reused", limit: 0, used: 0, percent: 100, out: true };
  assert.equal(aiIncluded(reused), true, "to nie jest plan bez AI"); assert.equal(aiWrites(reused), false); assert.equal(allowanceMeter(reused), null);
  const notice = allowanceNotice(reused);
  assert.match(notice.text, /w innej firmie/); assert.equal(notice.href, "/plans");
  assert.equal(aiWrites({ ...reused, own: true }), true, "własny płatny klucz działa dalej");
  assert.equal(allowanceNotice({ ...view, locked: null, limit: 300, out: true }).href, "/plans");
});

test("po próbie: ile odpowiedzi napisał asystent i ilu klientów czeka", () => {
  assert.equal(writtenSentence({ written: 43, waiting: 6 }), "W czasie próby asystent napisał 43 odpowiedzi, a teraz na odpowiedź czeka 6 klientów.");
  assert.equal(writtenSentence({ written: 1, waiting: 2 }), "W czasie próby asystent napisał 1 odpowiedź, a teraz na odpowiedź czekają 2 klienci.");
  assert.equal(writtenSentence({ written: 5 }), "W czasie próby asystent napisał 5 odpowiedzi.");
  assert.equal(writtenSentence({ waiting: 1 }), "Na odpowiedź czeka 1 klient.");
  assert.equal(writtenSentence({}), "");
  const note = endedNote({ source: "none", ended: "trial", endedAt: "2026-12-20T10:00:00Z", collectUntil: "2027-01-19T10:00:00Z", written: 43 }, 6);
  assert.equal(note.title, "Okres próbny się skończył"); assert.match(note.summary, /43 odpowiedzi/); assert.match(note.collecting, /Niczego nie usunęliśmy\. Wiadomości od klientów przychodzą dalej do 19 stycznia/);
  assert.equal(endedNote({ source: "none" }), null); assert.equal(endedNote({ source: "trial" }), null);
});
