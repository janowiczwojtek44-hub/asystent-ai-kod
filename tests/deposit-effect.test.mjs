import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";
import { agreedLabel, effectNote, effectRow, effectSentence } from "../src/lib/booking/deposit-effect.mjs";

stub("@/lib/booking/server", "export const getVisitsActor = async options => globalThis.visitsActor(options);");
const { GET } = await import("../src/app/api/booking/deposit-effect/route.ts");
const RESULT = { firms_with: 6, percent_with: 3, firms_without: 8, percent_without: 12, verdict: "lower" };

test("wynik branży jednym zdaniem: lepiej, gorzej albo bez wyraźnej różnicy", () => {
  assert.equal(effectSentence(RESULT), "W Twojej branży z zaliczką jest mniej nieobecności: 3%, a bez niej 12%.");
  assert.equal(effectSentence({ ...RESULT, percent_with: 12, percent_without: 3, verdict: "higher" }), "W Twojej branży z zaliczką jest więcej nieobecności: 12%, a bez niej 3%.");
  assert.equal(effectSentence({ ...RESULT, percent_with: 5, percent_without: 6, verdict: "unclear" }), "W Twojej branży nie widać wyraźnej różnicy: z zaliczką 5% nieobecności, a bez niej 6%.");
});

test("pod wynikiem widać, ile firm za nim stoi i że to nie gwarancja", () => {
  assert.equal(effectNote(RESULT), "Ostatnie 12 miesięcy, z zaliczką 6 firm, bez niej 8 firm. Te firmy mogą różnić się także czymś innym, więc to wskazówka, a nie gwarancja.");
  assert.match(effectNote({ firms_with: 22, firms_without: 25 }), /z zaliczką 22 firmy, bez niej 25 firm\./);
});

test("panel administratora: branża bez wyniku mówi, że firm jest za mało", () => {
  const none = { firms_with: null, percent_with: null, firms_without: null, percent_without: null, verdict: null };
  assert.equal(effectRow(none), "za mało firm, żeby pokazać wynik");
  assert.equal(effectRow(RESULT), "mniej nieobecności z zaliczką: 3% z zaliczką (6 firm), 12% bez niej (8 firm)");
  assert.match(effectRow({ ...RESULT, verdict: "higher" }), /^więcej nieobecności/); assert.match(effectRow({ ...RESULT, verdict: "unclear" }), /^brak wyraźnej różnicy/);
  assert.deepEqual([1, 3, 5, 22].map(agreedLabel), ["1 firma bierze udział", "3 firmy biorą udział", "5 firm bierze udział", "22 firmy biorą udział"]);
});

const actor = answer => { const calls = []; globalThis.visitsActor = async options => { calls.push(options); return { ok: true, organizationId: "org-1", supabase: { rpc: async (name, args) => { calls.push([name, args]); return answer; } } }; }; return calls; };

test("trasa pyta bazę o branżę tej jednej firmy i oddaje wynik bez zapisywania go w przeglądarce", async () => {
  const calls = actor({ data: [RESULT], error: null }), response = await GET();
  assert.equal(response.status, 200); assert.deepEqual(await response.json(), { effect: RESULT }); assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(calls, [undefined, ["deposit_effect", { target_organization_id: "org-1" }]]);
});

test("za mało firm to nie błąd, a awaria bazy to nie „za mało firm”", async context => {
  actor({ data: [], error: null });
  assert.deepEqual(await (await GET()).json(), { effect: null });
  const logged = context.mock.method(console, "error", () => {});
  actor({ data: null, error: { code: "57014" } });
  const failed = await GET();
  assert.equal(failed.status, 503); assert.match((await failed.json()).error, /Spróbuj ponownie/); assert.equal(logged.mock.callCount(), 1);
});

test("bez prawa do kalendarza nie pytamy bazy", async () => {
  globalThis.visitsActor = async () => ({ ok: false, status: 403, message: "Kalendarzem zarządza właściciel lub administrator firmy." });
  const response = await GET();
  assert.equal(response.status, 403); assert.match((await response.json()).error, /właściciel/);
});

test("każde ustawienie, które można zapisać, wraca też na ekran", async () => {
  const [{ settingsInput }, { SETTINGS_COLUMNS }] = await Promise.all([import("@/lib/booking/input"), import("../src/lib/booking/server.ts")]);
  assert.deepEqual(Object.keys(settingsInput.shape).filter(key => !SETTINGS_COLUMNS.split(",").includes(key)), []);
  assert.deepEqual(settingsInput.parse({ share_stats: true }), { share_stats: true });
  assert.equal(settingsInput.safeParse({ share_stats: "tak" }).success, false);
  // Datę i osobę wpisuje baza, więc z przeglądarki nie da się ich nawet wysłać.
  assert.deepEqual(settingsInput.parse({ share_stats: true, share_stats_changed_at: "2020-01-01", share_stats_changed_by: "ktoś" }), { share_stats: true });
});
