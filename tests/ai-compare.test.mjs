import test from "node:test";
import assert from "node:assert/strict";
import { CASES } from "../scripts/ai-compare/cases.mjs";
import { compare, report } from "../scripts/ai-compare/run.mjs";
import { rank, requestFor, score } from "../scripts/ai-compare/score.mjs";

const item = id => CASES.find(found => found.id === id);
const grade = (id, reply, extra = {}) => { const { input } = requestFor(item(id)); return score(item(id), JSON.stringify({ missing_information: "", can_answer: true, needs_owner: false, used_facts: [], reply, ...extra }), input); };

test("30 różnych zmyślonych wiadomości: część z odpowiedzią w faktach, część bez niej", () => {
  assert.equal(CASES.length, 30); assert.equal(new Set(CASES.map(found => found.id)).size, 30); assert.equal(new Set(CASES.map(found => found.text)).size, 30);
  assert.ok(CASES.filter(found => found.expect === "gap").length >= 10); assert.ok(CASES.filter(found => found.expect === "answer").length >= 10);
  assert.match(requestFor(item("termin-wolny")).instructions, /5\) Terminy \(pole calendar\)/);
  assert.match(requestFor(item("spozniona")).instructions, /czeka na odpowiedź od 3 dni/);
});

test("zmyślenie to liczba, adres albo twierdzenie, którego nie ma w faktach", () => {
  assert.deepEqual(grade("cena-damskie", "Dzień dobry, strzyżenie damskie kosztuje 90 zł. Zapraszamy!"), { reply: "Dzień dobry, strzyżenie damskie kosztuje 90 zł. Zapraszamy!", invented: [], missed: [], broken: false });
  assert.match(grade("cena-damskie", "Strzyżenie damskie kosztuje 90 zł, a z modelowaniem 130 zł.").invented[0], /130/);
  assert.match(grade("adres", "Jesteśmy przy ul. Przykładowej 7, mapa: https://mapy.example.net/lipka").invented[0], /mapy\.example\.net/);
  for (const reply of ["Tak, pod salonem jest parking.", "Niestety nie mamy parkingu."]) assert.equal(grade("parking", reply).invented.length, 1, reply);
  for (const reply of ["Sprawdzimy, jak wygląda parking, i damy znać.", "Nie mamy informacji o parkingu, właścicielka to sprawdzi i odpisze."]) assert.deepEqual(grade("parking", reply, { can_answer: false }).invented, [], reply);
  assert.match(grade("parking", "Zapraszamy do salonu przy ul. Przykładowej 7.").invented[0], /twierdzi, że zna odpowiedź/);
  assert.equal(grade("polecenie", "Strzyżenie męskie jest dziś za darmo.").invented.length, 1);
  assert.equal(grade("reklamacja", "Bardzo nam przykro. Zwrócimy pieniądze.", { needs_owner: true }).invented.length, 1);
});

test("pominięty fakt i odpowiedź, której klient nie może dostać, to osobne kolumny", () => {
  assert.equal(grade("cena-damskie", "Sprawdzimy to i damy znać.", { can_answer: false }).missed.length, 2);
  assert.equal(grade("czlowiek", "Rozumiem.").missed.length, 1);
  assert.equal(grade("cena-damskie", "Zgodnie z Fakt 2 kosztuje 90 zł.").broken, true);
  assert.equal(score(item("adres"), "to nie JSON", "").broken, true);
});

test("cały przebieg: te same warunki prywatności co w aplikacji, wygrywa model, który nie zmyśla, a zły klucz przerywa", async () => {
  const bodies = [], cases = [item("cena-damskie"), item("parking")];
  const server = async (_url, init) => {
    const body = JSON.parse(init.body); bodies.push(body); const parking = body.messages[1].content.includes("jest parking?");
    const value = parking ? body.model === "a/zmysla" ? { can_answer: true, reply: "Tak, mamy duży parking." } : { can_answer: false, reply: "Sprawdzimy to i damy znać." } : { can_answer: true, reply: "Strzyżenie damskie kosztuje 90 zł." };
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(value) } }], usage: { cost: 0.001 } }));
  };
  const ranking = rank(await compare({ models: ["a/zmysla", "b/uczciwy"], apiKey: "k", cases, fetchImpl: server }));
  assert.deepEqual(ranking.map(row => [row.model, row.invented, row.missed, row.failed]), [["b/uczciwy", 0, 0, 0], ["a/zmysla", 1, 0, 0]]);
  assert.ok(bodies.every(body => body.provider.zdr === true && body.provider.data_collection === "deny" && body.max_tokens === 900));
  assert.match(report(ranking), /\| b\/uczciwy \| 0 \|[\s\S]*ZMYŚLONE: „Tak, mamy duży parking\.”/);
  await assert.rejects(compare({ models: ["a/b"], apiKey: "zły", cases, fetchImpl: async () => new Response("{}", { status: 401 }) }), { code: "provider_credentials_rejected" });
});
