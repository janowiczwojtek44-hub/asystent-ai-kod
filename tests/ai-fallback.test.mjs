import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { FALLBACK_CODES, OUTAGE_CODES, OWNER_ACTION_CODES, askModels, mostHelpfulError, strayLetters } from "../src/lib/ai/fallback.mjs";
import { PLATFORM_MODELS } from "../src/lib/ai/models.mjs";
import { BUSY_CODES, retryPlan } from "../src/lib/inbox/queue.mjs";
import { getOrCreatePendingIdempotencyKey } from "../src/lib/integrations/pending-idempotency-key.mjs";

const fail = (code, status = 502) => Object.assign(new Error(code), { code, status });
/** Model odpowiada kolejnymi pozycjami z listy; błąd rzuca, resztę zwraca. */
const script = answers => { const asked = []; return { asked, ask: async model => { asked.push(model); const next = answers[model].shift(); if (next instanceof Error) throw next; return next; } }; };
const sleep = async () => {};

test("when the main model is busy, the fixed spare one answers and the client sees no error", async () => {
  const { asked, ask } = script({ a: [fail("provider_model_busy", 429)], b: ["post"] });
  assert.deepEqual(await askModels({ models: ["a", "b"], ask, sleep }), { ok: true, value: "post" });
  assert.deepEqual(asked, ["a", "b"]);
});

test("an answer nobody can read goes to the spare model; without a spare the caller decides", async () => {
  const accept = value => value.startsWith("{");
  assert.deepEqual(await askModels({ ...script({ a: ["ucięty"], b: ["{}"] }), models: ["a", "b"], accept, sleep }), { ok: true, value: "{}" });
  assert.deepEqual(await askModels({ ...script({ a: ["ucięty"], b: [fail("provider_model_busy")] }), models: ["a", "b"], accept, sleep }), { ok: true, value: "ucięty" });
});

test("both busy: a client at the screen gets a second try after a pause, a background job does not", async () => {
  const pauses = [], answers = () => ({ a: [fail("provider_model_busy"), "post"], b: [fail("provider_model_unavailable", 404)] });
  const live = script(answers());
  assert.deepEqual(await askModels({ models: ["a", "b"], ask: live.ask, rounds: 2, pauseMs: 700, sleep: async ms => { pauses.push(ms); } }), { ok: true, value: "post" });
  // Wycofanego modelu nie pytamy drugi raz.
  assert.deepEqual([live.asked, pauses], [["a", "b", "a"], [700]]);
  const background = script(answers());
  assert.deepEqual(await askModels({ models: ["a", "b"], ask: background.ask, sleep }), { ok: false, error: { code: "provider_model_busy", status: 502 } });
  assert.deepEqual(background.asked, ["a", "b"]);
});

test("a withdrawn spare model never hides that the main one is only busy", () => {
  const busy = { code: "provider_model_busy", status: 429 }, gone = { code: "provider_model_unavailable", status: 404 };
  assert.equal(mostHelpfulError([busy, gone]), busy);
  assert.equal(mostHelpfulError([gone, busy]), busy);
  // Blokada w ustawieniach prywatności: to może naprawić klient, więc o tym mówimy.
  assert.equal(mostHelpfulError([busy, { code: "provider_credentials_rejected", status: 401 }]).code, "provider_credentials_rejected");
  assert.equal(mostHelpfulError([]).code, "provider_unavailable");
});

test("the shared account limit and a rejected key stop at once: another model would not help", async () => {
  for (const code of ["free_daily_limit", "provider_rate_limited", "provider_credentials_rejected", "provider_no_credits"]) {
    assert.ok(!FALLBACK_CODES.has(code), code);
    const { asked, ask } = script({ a: [fail(code, 429)], b: ["nie powinno się zdarzyć"] });
    assert.deepEqual(await askModels({ models: ["a", "b"], ask, rounds: 2, sleep }), { ok: false, error: { code, status: 429 } });
    assert.deepEqual(asked, ["a"]);
  }
});

test("a cancelled request asks nobody else", async () => {
  const controller = new AbortController(), asked = [];
  const result = await askModels({ models: ["a", "b"], signal: controller.signal, sleep, ask: async model => { asked.push(model); controller.abort(); throw fail("provider_network_error"); } });
  assert.deepEqual([result.error.code, asked], ["request_cancelled", ["a"]]);
});

test("an outage at the provider never drops a message from the queue, however long it lasts", () => {
  const now = new Date("2026-12-25T10:00:00Z");
  for (const code of OUTAGE_CODES) assert.deepEqual(retryPlan(code, 5, now), { retryAt: "2026-12-25T10:15:00.000Z", attempts: 5, giveUp: false }, code);
  assert.equal(BUSY_CODES, OUTAGE_CODES);
  // Stan „problem z połączeniem” zostaje dla spraw, które klient może naprawić.
  for (const code of OUTAGE_CODES) assert.ok(!OWNER_ACTION_CODES.has(code), code);
});

test("the withdrawn model is gone from the code, and each task has a spare at another provider", async () => {
  const maker = model => model.split("/")[0];
  assert.equal(PLATFORM_MODELS.length, 2);
  assert.notEqual(maker(PLATFORM_MODELS[0]), maker(PLATFORM_MODELS[1]));
  for (const file of await readdir(new URL("../src/lib/ai/", import.meta.url))) {
    const code = (await readFile(new URL(`../src/lib/ai/${file}`, import.meta.url), "utf8")).split("\n").filter(line => !/^\s*(\/\/|\*)/.test(line)).join("\n");
    assert.ok(!code.includes("muse-ember"), file);
  }
});

test("after a failed attempt the same brief can be generated again", async () => {
  const composer = await readFile(new URL("../src/app/content/composer.tsx", import.meta.url), "utf8");
  // Klucz trzyma tylko trwająca próba: każda inna odpowiedź serwera go zwalnia.
  assert.match(composer, /\["reserved", "provider_started"\]\.includes\(data\.outcome\)/);
  assert.match(composer, /if \(!running\) clearPendingIdempotencyKey/);
  const values = new Map(), storage = { get length() { return values.size; }, key: index => [...values.keys()][index] ?? null, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  const first = getOrCreatePendingIdempotencyKey(storage, "brief", { now: 0, maxAgeMs: 180000 });
  assert.equal(getOrCreatePendingIdempotencyKey(storage, "brief", { now: 170000, maxAgeMs: 180000 }), first);
  assert.notEqual(getOrCreatePendingIdempotencyKey(storage, "brief", { now: 190000, maxAgeMs: 180000 }), first);
});

test("obcy alfabet wtrącony przez model to odpowiedź do poprawki, a alfabet klienta nie", () => {
  const polish = "Dzień dobry, czy można przyjechać z psem?";
  for (const answer of ["ale nie mamy informacji o 수용 psów", "Zapraszamy 欢迎!", "Добрий день", '{"reply":"o \\uc218\\uc6a9 psów"}']) assert.equal(strayLetters(answer, polish), true, answer);
  for (const answer of ["Zażółć gęślą jaźń, 25 °C, 5 µm, 12 m², №3", "Zapraszamy 😊 ❤️ ✅ → ℹ️", "𝗣𝗥𝗢𝗠𝗢𝗖𝗝𝗔 tylko dziś", "Grüße aus Kraków, señor", ""]) assert.equal(strayLetters(answer, polish), false, answer);
  assert.equal(strayLetters("Добрий день! Так, можна.", "Добрий день, чи можна з собакою?"), false, "klient sam tak pisze");
  assert.equal(strayLetters("Добрий день!", "Odpisz po ukraińsku, że termin jest wolny"), false, "właściciel prosi o taki język");
});
