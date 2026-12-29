import test from "node:test";
import assert from "node:assert/strict";
import { asQuestion, askedText, dailyMark, dailyQuestion, promiseText, savedText } from "../src/lib/knowledge/daily.mjs";
import { buildTodayPlan, isActionableCase } from "../src/lib/today/plan.mjs";

const group = (question, count, caseIds = []) => ({ ids: [question], question, count, lastAt: "2026-12-20T10:00:00Z", caseId: caseIds[0] || null, caseIds, status: "open" });

test("jedno pytanie dziennie: najpierw to, na co ktoś dalej czeka, potem najczęstsze", () => {
  const groups = [group("Parking", 5, ["p1", "p2"]), group("Keratyna", 3, ["k1", "k2", "k3"]), group("Bon", 2, ["b1"])];
  assert.deepEqual(dailyQuestion(groups, new Set(["k1", "k3", "b1"])), { ids: ["Keratyna"], question: "Keratyna", count: 3, waiting: 2 });
  assert.equal(dailyQuestion(groups).question, "Parking"); assert.equal(dailyQuestion([]), null);
  assert.deepEqual(groups.map(item => item.question), ["Parking", "Keratyna", "Bon"], "nie przestawia listy, którą dostało");
});

test("„dziś już pytaliśmy” dotyczy jednej firmy i jednego dnia", () => {
  const mark = dailyMark("1e8660af-4e69-4229-80cb-b3d6ab2ebe85", "2026-12-26");
  assert.equal(mark, "1e8660af.2026-12-26"); assert.notEqual(mark, dailyMark("1e8660af-4e69-4229-80cb-b3d6ab2ebe85", "2026-12-27")); assert.match(mark, /^[\w.-]+$/, "bez znaków, które psują ciasteczko");
});

test("zdania pasują do liczby osób", () => {
  assert.deepEqual(["Czy jest parking", "Ile kosztuje bon?", "Cena koloryzacji", "Jakość farb", "Czy długie pytanie…"].map(asQuestion), ["Czy jest parking?", "Ile kosztuje bon?", "Cena koloryzacji", "Jakość farb", "Czy długie pytanie…"]);
  assert.match(askedText(1), /^Klient o to pytał/); assert.match(askedText(3), /^3 osoby pytały o to samo/); assert.match(askedText(5), /^5 osób pytało/);
  assert.match(promiseText(3), /przygotuje 3 odpowiedzi/); assert.match(promiseText(1), /przygotuje 1 odpowiedź/); assert.match(promiseText(0), /następnej osobie/);
  assert.match(savedText(1), /pisze 1 odpowiedź, za chwilę znajdziesz ją/); assert.match(savedText(2), /pisze 2 odpowiedzi, za chwilę znajdziesz je/); assert.match(savedText(0), /Następnej osobie/);
});

test("sprawa, do której asystent już pisze, znika z listy „Na dziś”", () => {
  const row = { id: "a", channel: "whatsapp", sender: "Ola <+48600100200>", status: "owner_decision", reply_status: "none", last_error_code: "ai_missing_knowledge", received_at: "2026-12-25T10:00:00Z", needs_ai_reply: false }, now = new Date("2026-12-26T10:00:00Z");
  assert.equal(buildTodayPlan({ now, cases: [row] }).items[0].kind, "missing_knowledge");
  assert.equal(isActionableCase({ ...row, needs_ai_reply: true }), false); assert.equal(buildTodayPlan({ now, cases: [{ ...row, needs_ai_reply: true }] }).items.length, 0);
});
