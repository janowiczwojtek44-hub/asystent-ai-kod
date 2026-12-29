import test from "node:test";
import assert from "node:assert/strict";
import { redactPersonalData, redactParts, restoreReply } from "../index.mjs";

const map = { "[OSOBA_1]": "Anna Nowak", "[OSOBA_2]": "Piotr Lis", "[OSOBA_3]": "Kwiaciarnia Stokrotka", "[OSOBA_4]": "Kasia", "[TELEFON_1]": "601 234 567" };
/** Odpowiedź AI → to, co zobaczy klient. */
const REPLIES = `
Hej [OSOBA_1]! 60 zł, zapraszam 😊 → Hej Anno! 60 zł, zapraszam 😊
hej [OSOBA_4], jasne → hej Kasiu, jasne
Cześć, [OSOBA_2]! Jasne. → Cześć, Piotrze! Jasne.
Hej [OSOBA_3]! Jasne. → Hej! Jasne.
Dzień dobry [OSOBA_1], strzyżenie kosztuje 60 zł. → Dzień dobry, strzyżenie kosztuje 60 zł.
Dzień dobry, [OSOBA_1]. Tak, w sobotę pracujemy. → Dzień dobry. Tak, w sobotę pracujemy.
Dzień dobry Pani [OSOBA_1], zapraszamy. → Dzień dobry Pani Anno, zapraszamy.
Dzień dobry, Panie [OSOBA_2]! → Dzień dobry, Panie Piotrze!
Dzień dobry Panie [OSOBA_1], zapraszamy. → Dzień dobry Pani Anno, zapraszamy.
Dzień dobry Panie [OSOBA_3], zapraszamy. → Dzień dobry, zapraszamy.
Szanowna Pani [OSOBA_1], → Szanowna Pani Anno,
Szanowny Panie [OSOBA_1], → Szanowna Pani Anno,
Szanowny Panie [OSOBA_3], → Szanowny Panie,
Szanowni Państwo, → Szanowni Państwo,
Droga [OSOBA_2], → Drogi Piotrze,
Pani [OSOBA_4], oddzwonimy pod numer [TELEFON_1]. → Pani Kasiu, oddzwonimy pod numer 601 234 567.
[OSOBA_1], dziękujemy za wiadomość! → Anno, dziękujemy za wiadomość!
Zapraszamy. [OSOBA_3], dziękujemy. → Zapraszamy. Kwiaciarnia Stokrotka, dziękujemy.
Dziękujemy, [OSOBA_1]! → Dziękujemy, Anno!
Do zobaczenia, [OSOBA_3]! → Do zobaczenia!
Dzięki [OSOBA_1]! Do piątku. → Dzięki Anno! Do piątku.
Dziękujemy, [OSOBA_3]. → Dziękujemy.
Do zobaczenia, [OSOBA_4] 😊 → Do zobaczenia, Kasiu 😊
Witamy [OSOBA_1]! Zapraszamy. → Witamy! Zapraszamy.
Tak, Pani [OSOBA_1], mamy wolny termin. → Tak, Pani Anno, mamy wolny termin.
Potwierdzam wizytę, Panie [OSOBA_2]. → Potwierdzam wizytę, Panie Piotrze.
Piątek, 10:00, [OSOBA_1] → Piątek, 10:00, Anna Nowak
Rezerwacja na nazwisko [OSOBA_1], piątek 10:00. → Rezerwacja na nazwisko Anna Nowak, piątek 10:00.
Termin: piątek, 10:00, [OSOBA_1]. → Termin: piątek, 10:00, Anna Nowak.
Pani [OSOBA_1] ma wizytę w piątek. → Pani Anna Nowak ma wizytę w piątek.
Wizytę dla [OSOBA_2] potwierdza [OSOBA_1]. → Wizytę dla Piotr Lis potwierdza Anna Nowak.
Hej [OSOBA_9]! → Hej!
Zostaje [OSOBA_9] i [toString_1]. → Zostaje [OSOBA_9] i [toString_1].
`.trim().split("\n").map(line => line.split(" → "));

test("odpowiedź zwraca się do osoby po imieniu, a poza zwrotami wraca to, co było", () => {
  for (const [reply, expected] of REPLIES) assert.equal(restoreReply(reply, map), expected);
  assert.equal(restoreReply("Dzień dobry Pani [OSOBA_1],\n\nzapraszamy.\n\nDo zobaczenia,\nSalon", map), "Dzień dobry Pani Anno,\n\nzapraszamy.\n\nDo zobaczenia,\nSalon");
  assert.equal(restoreReply(null, map), "");
});

test("imię z treści wraca w wołaczu także wtedy, gdy ktoś podał je w innym przypadku", () => {
  const greet = person => restoreReply("Hej [OSOBA_1]!", { "[OSOBA_1]": person });
  for (const [person, expected] of [["Kasi", "Hej Kasiu!"], ["Anny Nowak", "Hej Anno!"], ["Marka", "Hej Marku!"], ["ANNA NOWAK", "Hej Anno!"], ["piotr lis", "Hej Piotrze!"], ["Wawrzyniec", "Hej Wawrzyńcu!"], ["Jerzy Duda", "Hej Jerzy!"],
    // To samo słowo bywa imieniem kobiety albo odmienionym imieniem mężczyzny: rozstrzyga nazwisko, a bez niego lepiej pominąć.
    ["Kamila Nowak", "Hej Kamilo!"], ["Kamila Nowaka", "Hej Kamilu!"], ["Jana Kowalskiego", "Hej Janie!"], ["Aleksandra Kowalska", "Hej Aleksandro!"], ["Kamila", "Hej!"], ["Nowak Anna", "Hej!"], ["", "Hej!"], ["John Smith", "Hej!"]])
    assert.equal(greet(person), expected, person);
});

test("długa, złośliwie zbudowana odpowiedź nie zajmuje serwera", () => {
  for (const part of ["Hej ", "Hej Pani ", "Dziękujemy, ", ", ", "[OSOBA_1], ", "Panie [OSOBA_2] ", "\n", " ", "[OSOBA_1"]) {
    const start = performance.now();
    restoreReply(part.repeat(60_000 / part.length), map); restoreReply(`Hej${part.repeat(60_000 / part.length)}`, map);
    assert.ok(performance.now() - start < 1500, `„${part}”: ${Math.round(performance.now() - start)} ms`);
  }
});

test("cała droga: wiadomość, znaczniki, odpowiedź", () => {
  const { map: hidden } = redactPersonalData("Dzień dobry, ile kosztuje strzyżenie? Pozdrawiam, Anna Nowak");
  assert.equal(restoreReply("Hej [OSOBA_1]! 60 zł.", hidden), "Hej Anno! 60 zł.");
  assert.deepEqual(redactParts(["Dam znać Wawrzyńcowi."]).parts, ["Dam znać [OSOBA_1]."]);
});
