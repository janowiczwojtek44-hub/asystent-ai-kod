import test from "node:test";
import assert from "node:assert/strict";
import { knowledgeTemplate, cleanTemplateContent } from "../src/lib/knowledge/template.mjs";

test("builds a fill-in template scoped to the case channel", () => {
  const draft = knowledgeTemplate({ topic: "  Cena   strzyżenia męskiego ", channel: "gmail" });
  assert.equal(draft.title, "Cena strzyżenia męskiego");
  assert.deepEqual(draft.appliesTo, ["general", "gmail"]);
  assert.equal(draft.appliesWhen, "gdy klient pyta: Cena strzyżenia męskiego");
  assert.match(draft.content, /^Odpowiedź dla klienta: \nCena \(jeśli dotyczy\): /);
  assert.deepEqual(knowledgeTemplate({ channel: "x" }).appliesTo, ["general"]);
});

test("drops template lines left empty but keeps the owner's text", () => {
  const filled = "Odpowiedź dla klienta: Strzyżemy w 30 minut.\nCena (jeśli dotyczy): 60 zł\nCzas lub termin: \nWarunki i wyjątki: …\nCo klient ma zrobić dalej: \nDodatkowo: kawa gratis";
  assert.equal(cleanTemplateContent(filled), "Odpowiedź dla klienta: Strzyżemy w 30 minut.\nCena (jeśli dotyczy): 60 zł\nDodatkowo: kawa gratis");
  assert.equal(cleanTemplateContent("Zwykły tekst bez szablonu"), "Zwykły tekst bez szablonu");
});
