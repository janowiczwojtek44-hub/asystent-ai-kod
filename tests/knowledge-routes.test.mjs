import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";
import { memoryDb } from "./helpers-db.mjs";

stub("@/lib/ai/knowledge-actor", `export const getAiKnowledgeActor = async () => globalThis.actor || { ok: true, supabase: globalThis.db, organizationId: "org-1", user: { id: "user-1" } };`);
stub("@/lib/supabase/service", "export const createServiceClient = () => globalThis.db;");
const { NextRequest } = await import("next/server.js");
const knowledge = await import("@/app/api/knowledge/route"), gapsRoute = await import("@/app/api/knowledge/gaps/route");
process.env.NEXT_PUBLIC_APP_URL = "https://app.test";

const id = number => `11111111-1111-4111-8111-${String(number).padStart(12, "0")}`, CASE = id(900);
const gap = (number, question, values = {}) => ({ id: id(number), organization_id: "org-1", case_id: null, channel: "whatsapp", question, status: "open", closed_at: null, created_at: "2026-12-20T10:00:00.000Z", ...values });
const world = (rows, options) => { globalThis.actor = null; globalThis.db = memoryDb({ knowledge_gaps: rows, organization_ai_knowledge: [] }, options); return globalThis.db.tables; };
const send = async (handler, body, { method = "POST", origin = "https://app.test" } = {}) => { const answer = await handler(new NextRequest("https://app.test/api/knowledge", { method, body: JSON.stringify(body), headers: { "Content-Type": "application/json", Origin: origin } })); return { status: answer.status, ...await answer.json() }; };
const statuses = tables => tables.knowledge_gaps.map(row => row.status);
const note = { title: "Parking", content: "Parking jest za budynkiem.", appliesTo: ["general"] };

test("odpowiedź na jedno pytanie zamyka też takie same od innych klientów, ale nie cudzej firmy", async () => {
  const tables = world([gap(1, "czy jest parking"), gap(2, "Czy macie parking?"), gap(3, "cena koloryzacji"), gap(4, "czy jest parking", { organization_id: "org-2" }), gap(5, "czy jest parking", { status: "dismissed" })]);
  const answer = await send(knowledge.POST, { ...note, gapIds: [id(1)] });
  assert.deepEqual([answer.status, answer.answered], [201, 2]); assert.deepEqual(statuses(tables), ["answered", "answered", "open", "open", "dismissed"]); assert.ok(tables.knowledge_gaps[0].closed_at);
  assert.deepEqual([tables.organization_ai_knowledge[0].organization_id, tables.organization_ai_knowledge[0].created_by], ["org-1", "user-1"]);
});

test("notatka dodana z rozmowy zamyka pytanie z tej rozmowy", async () => {
  const tables = world([gap(1, "czy jest parking", { case_id: CASE }), gap(2, "cena koloryzacji", { case_id: id(901) })]);
  assert.equal((await send(knowledge.POST, { ...note, caseId: CASE })).answered, 1); assert.deepEqual(statuses(tables), ["answered", "open"]);
});

test("zwykła notatka nie zamyka żadnego pytania, a nieudany zapis niczego nie udaje", async () => {
  let tables = world([gap(1, "czy jest parking")]);
  assert.equal((await send(knowledge.POST, note)).answered, 0); assert.deepEqual(statuses(tables), ["open"]);
  tables = world([gap(1, "czy jest parking")], { broken: ({ table, op }) => table === "organization_ai_knowledge" && op === "insert" ? "42501" : null });
  const errors = console.error; console.error = () => {};
  assert.equal((await send(knowledge.POST, { ...note, gapIds: [id(1)] })).status, 409); console.error = errors; assert.deepEqual(statuses(tables), ["open"], "bez odpowiedzi w bazie wiedzy pytanie nadal czeka");
});

test("„Pomiń” i cofnięcie zmieniają tylko pytania swojej firmy", async () => {
  const tables = world([gap(1, "czy jest parking"), gap(2, "czy jest parking", { organization_id: "org-2" })]), patch = body => send(gapsRoute.PATCH, body, { method: "PATCH" });
  assert.deepEqual([(await patch({ ids: [id(1), id(2)], status: "dismissed" })).updated, ...statuses(tables)], [1, "dismissed", "open"]); assert.ok(tables.knowledge_gaps[0].closed_at);
  assert.equal((await patch({ ids: [id(1)], status: "open" })).updated, 1); assert.equal(tables.knowledge_gaps[0].closed_at, null);
  assert.equal((await patch({ ids: [id(2)], status: "dismissed" })).status, 404);
  for (const body of [{ ids: [], status: "open" }, { ids: ["x"], status: "open" }, { ids: [id(1)], status: "answered" }]) assert.equal((await patch(body)).status, 400, JSON.stringify(body));
});

test("obca strona i pracownik bez uprawnień niczego nie zmienią", async () => {
  const tables = world([gap(1, "czy jest parking")]);
  assert.equal((await send(knowledge.POST, note, { origin: "https://zle.example" })).status, 403); assert.equal((await send(gapsRoute.PATCH, { ids: [id(1)], status: "dismissed" }, { method: "PATCH", origin: "https://zle.example" })).status, 403);
  globalThis.actor = { ok: false, status: 403, message: "Bazą wiedzy zarządza właściciel lub administrator firmy." };
  assert.equal((await send(knowledge.POST, note)).status, 403); assert.equal((await send(gapsRoute.PATCH, { ids: [id(1)], status: "dismissed" }, { method: "PATCH" })).status, 403);
  assert.deepEqual([statuses(tables), tables.organization_ai_knowledge.length], [["open"], 0]);
});

test("lista wiedzy działa także wtedy, gdy pytań nie da się odczytać", async () => {
  world([gap(1, "czy jest parking")]); assert.equal((await (await knowledge.GET()).json()).questions.length, 1);
  world([], { broken: ({ table }) => table === "knowledge_gaps" ? "network" : null });
  const answer = await knowledge.GET(); assert.equal(answer.status, 200); assert.deepEqual((await answer.json()).questions, []);
});

test("odpowiedź na pytanie dnia od razu zleca szkice tym, którzy czekają", async () => {
  const tables = world([gap(1, "czy jest parking", { case_id: CASE }), gap(2, "Czy macie parking?", { case_id: id(901) }), gap(3, "cena koloryzacji", { case_id: id(902) })]);
  const waiting = (number, values = {}) => ({ id: id(number), organization_id: "org-1", channel: "whatsapp", in_review: false, last_error_code: "ai_missing_knowledge", reply_status: "none", reply_draft: null, ai_draft: null, status: "owner_decision", ai_paused: false, needs_ai_reply: false, received_at: new Date().toISOString(), ...values });
  Object.assign(tables, { inbox_cases: [waiting(900), waiting(901), waiting(902)], inbox_channel_settings: [{ organization_id: "org-1", channel: "whatsapp", mode: "suggest" }], mailbox_reviews: [] });
  const answer = await send(knowledge.POST, { ...note, gapIds: [id(1)] });
  assert.deepEqual([answer.answered, answer.drafts], [2, 2]); assert.deepEqual(tables.inbox_cases.map(row => row.needs_ai_reply), [true, true, false]);
});
