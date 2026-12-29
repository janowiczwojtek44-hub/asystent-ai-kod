import test from "node:test";
import assert from "node:assert/strict";
import { copiesMask, dropNameMask, styleExamples, styleRule } from "../src/lib/inbox/style-examples.mjs";

const row = (sender, ai_draft, reply_draft) => ({ sender, ai_draft, reply_draft });

test("pary idą do AI bez danych klientów, liczb i linków", () => {
  const [pair] = styleExamples([row("Anna Nowak <anna@example.pl>",
    "Dzień dobry Pani Anno, wizyta kosztuje 120 zł. Zapraszamy 15.07 o 15:30. Szczegóły: https://app.pl/oferta/tajny-token",
    "Hej Aniu! 120 zł, wpadaj 15.07 o 15:30 😊 https://app.pl/oferta/tajny-token\nJakby co: 601 234 567, anna@example.pl")]);
  assert.deepEqual(pair, {
    ai: "Dzień dobry Pani {imię}, wizyta kosztuje {liczba} zł. Zapraszamy {liczba} o {liczba}. Szczegóły: {dane}",
    owner: "Hej {imię}! {liczba} zł, wpadaj {liczba} o {liczba} 😊 {dane}\nJakby co: {dane}, {dane}",
  });
});

test("podpis właściciela zostaje, bo należy do stylu, a imię klientki nie", () => {
  const rows = [
    row("Anna Nowak <a@example.pl>", "Dzień dobry, zapraszamy w piątek.", "Hej Aniu, pewnie!\nPozdrawiam, Monika"),
    row("Piotr Lis <p@example.pl>", "Dzień dobry, mamy wolne terminy.", "Hej Piotrek, jasne!\nPozdrawiam, Monika"),
    row("Ewa <e@example.pl>", "Dzień dobry, prosimy o kontakt.", "Zapraszam, do zobaczenia Ewa"),
  ];
  assert.deepEqual(styleExamples(rows).map(pair => pair.owner), ["Hej {imię}, pewnie!\nPozdrawiam, Monika", "Hej {imię}, jasne!\nPozdrawiam, Monika", "Zapraszam, do zobaczenia {imię}"]);
  // Jedna odpowiedź to za mało, żeby uznać imię za podpis.
  assert.match(styleExamples(rows.slice(0, 1))[0].owner, /Pozdrawiam, \{imię\}/);
});

test("imię z danych firmy nie jest tajemnicą", () => {
  const rows = [row("Jan <j@example.pl>", "Dzień dobry, prosimy o telefon do salonu.", "Zadzwoń do Kasi, ona wszystko ustawi")];
  assert.match(styleExamples(rows, { keep: ["Kasia: strzyżenie i koloryzacja"] })[0].owner, /Zadzwoń do Kasi/);
  assert.match(styleExamples(rows)[0].owner, /Zadzwoń do \{imię\}/);
});

test("najwyżej cztery różne pary, a sama zmiana ceny to nie styl", () => {
  const same = row("A", "Strzyżenie męskie kosztuje 60 zł.", "Strzyżenie męskie kosztuje 70 zł.");
  assert.deepEqual(styleExamples([same]), []);
  assert.deepEqual(styleExamples([row("A", "krótko", "Hej, jasne, wpadaj!"), row("A", "Dzień dobry, zapraszamy serdecznie.", "ok")]), []);
  const many = ["Jasne!", "Pewnie, wpadaj", "Pewnie, wpadaj", "Zapraszam :)", "No pewka!", "Do zobaczenia"].map((reply, index) => row(`Klient ${index}`, "Dzień dobry, zapraszamy serdecznie.", `${reply} Czekam`));
  assert.deepEqual(styleExamples(many).map(pair => pair.owner), ["Jasne! Czekam", "Pewnie, wpadaj Czekam", "Zapraszam :) Czekam", "No pewka! Czekam"]);
  const long = styleExamples([row("A", "Dzień dobry, zapraszamy. ".repeat(60), "Hej, wpadaj kiedy chcesz. ".repeat(60))])[0];
  assert.ok(long.ai.length <= 501 && long.owner.length <= 501);
});

test("reguła dla AI jest tylko wtedy, gdy są przykłady, a przepisana zasłona nie dotrze do klienta", () => {
  assert.equal(styleRule([]), "");
  assert.match(styleRule([{ ai: "a", owner: "b" }]), /WYŁĄCZNIE styl/);
  assert.equal(copiesMask("Hej, to {liczba} zł"), true);
  assert.equal(copiesMask("Kontakt: {dane}"), true);
  assert.equal(copiesMask("Hej, zapraszam!"), false);
  assert.equal(dropNameMask("Hej {imię}, zapraszam! Do zobaczenia, {imię}"), "Hej, zapraszam! Do zobaczenia");
});
