import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";
import { memoryDb } from "./helpers-db.mjs";

// Pisanie wiadomości od zera według polecenia właściciela. Podstawione: odpowiedź AI, licznik zużycia i logowanie.
stub("@/lib/ai/provider", `
  export const getOrganizationAiProvider = async () => ({ ok: true, config: { source: "platform", provider: "openrouter", model: "test" } });
  export const reservedModel = config => config.source + ":" + config.provider + ":" + config.model;
  export const createAiTaskResponse = async (_organization, _task, request) => { globalThis.asked = request; return { ok: true, model: "test", payload: { text: JSON.stringify(globalThis.written) } }; };
  export const providerErrorMessage = code => code;
  export const taskText = payload => payload.text;`);
stub("@/lib/ai/usage", "export const recordAiUsage = async () => {};");
stub("@/lib/inbox/actor", `export const getInboxActor = async () => ({ ok: true, actor: { organizationId: "org-1", userId: "user-1" } });`);
stub("@/lib/supabase/service", "export const createServiceClient = () => globalThis.service;");
const { NextRequest } = await import("next/server.js");
const { POST } = await import("@/app/api/inbox/compose/route");

const ORG = "org-1", CASE = "11111111-1111-4111-8111-111111111111";
const edited = (channel, sender, ai_draft, reply_draft) => ({ organization_id: ORG, channel, sender, ai_draft, reply_draft, reply_edited: true, updated_at: "2026-12-01T10:00:00.000Z" });
const database = (cases = []) => { globalThis.service = memoryDb({ inbox_cases: cases, organization_ai_knowledge: [], business_profiles: [{ organization_id: ORG, business_name: "Salon Testowy", booking_info: "Kasia: wtorki i piątki" }] }, { rpc: { reserve_scheduled_ai_usage: "reservation-1" } }); return globalThis.service; };
const compose = async (body, written) => { globalThis.written = written; const answer = await POST(new NextRequest("https://app.test/api/inbox/compose", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", Origin: "https://app.test" } })); return { status: answer.status, ...await answer.json() }; };
process.env.NEXT_PUBLIC_APP_URL = "https://app.test";

test("wiadomość od zera powstaje w stylu właściciela, a AI nie widzi danych klientów", async () => {
  database([
    edited("whatsapp", "Anna Nowak <+48601234567>", "Dzień dobry Pani Anno, zapraszamy 15.07 o 15:30.", "Hej Aniu! Wpadaj 15.07 o 15:30 😊"),
    edited("facebook_comments", "Piotr Lis", "Dziękujemy za komentarz i zapraszamy.", "Dzięki wielkie za komentarz!!!"),
    { id: CASE, organization_id: ORG, channel: "whatsapp", sender: "Ewa Zielińska <+48502111222>", subject: "", message_body: "Czy jutro jest termin? Ewa Zielińska, 502 111 222" },
  ]);
  const answer = await compose({ brief: "Odpisz Ewie, że Kasia ma wolne w piątek, i podaj numer 502 111 222", channel: "whatsapp", caseId: CASE }, { subject: "", body: "Hej [OSOBA_1]! Kasia ma czas w piątek 😊" });
  assert.equal(answer.status, 200, JSON.stringify(answer));
  const { input, instructions } = globalThis.asked;
  assert.deepEqual(JSON.parse(input).styleExamples, [{ ai: "Dzień dobry Pani {imię}, zapraszamy {liczba} o {liczba}.", owner: "Hej {imię}! Wpadaj {liczba} o {liczba} 😊" }], "publiczny komentarz pisze się inaczej, więc go tu nie ma");
  assert.match(instructions, /WYŁĄCZNIE styl/);
  for (const secret of ["Anna", "Aniu", "Nowak", "Ewa", "Ewie", "Zielińska", "502 111 222", "601234567"]) assert.ok(!input.includes(secret), secret);
  assert.match(JSON.parse(input).ownerRequest, /^Odpisz \[OSOBA_\d\], że Kasia ma wolne/, "imię pracownicy z danych firmy zostaje");
  assert.equal(answer.body, "Hej Ewo! Kasia ma czas w piątek 😊", "samo imię w wołaczu, bez nazwiska");
});

test("bez poprawek właściciela AI pisze ogólnie", async () => {
  database();
  assert.equal((await compose({ brief: "Przypomnij o wizycie", channel: "gmail" }, { subject: "Wizyta", body: "Dzień dobry, przypominamy o wizycie." })).subject, "Wizyta");
  assert.ok(!("styleExamples" in JSON.parse(globalThis.asked.input))); assert.doesNotMatch(globalThis.asked.instructions, /styleExamples/);
});

test("przepisana zasłona z przykładu nie trafi do klienta", async () => {
  database();
  for (const written of [{ subject: "", body: "Hej, to {liczba} zł" }, { subject: "Termin {dane}", body: "Dzień dobry" }]) {
    assert.equal(globalThis.asked.readable(JSON.stringify(written)), false, "model próbuje jeszcze raz");
    assert.equal((await compose({ brief: "Podaj cenę", channel: "gmail" }, written)).status, 502);
  }
  assert.equal((await compose({ brief: "Zaproś", channel: "gmail" }, { subject: "Zaproszenie", body: "Hej {imię}, wpadaj!" })).body, "Hej, wpadaj!");
});
