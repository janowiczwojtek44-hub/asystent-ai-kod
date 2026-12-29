import test from "node:test";
import assert from "node:assert/strict";
import { admitsGap, gapQuestion, groupGaps, namesSomething, sameQuestion } from "../src/lib/knowledge/gaps.mjs";

test("to samo pytanie innymi słowami to jedno pytanie, a inne pytanie o cenę to nie to samo", () => {
  for (const [left, right] of [["cena strzyżenia męskiego", "ile kosztuje męskie strzyżenie"], ["cennik strzyżenia", "ceny za strzyżenie"], ["parking", "Brak informacji, czy jest parking dla gości"],
    ["cena noclegu ze śniadaniem", "Koszt noclegu ze śniadaniem"], ["godziny otwarcia", "czy jest otwarte w niedzielę"], ["cennik", "ceny usług"],
    ["cena bukietu ślubnego", "cena bukietu ślubnego z białych róż"], ["voucher", "vouchery"], ["dojazd do klienta", "możliwość dojazdu"],
    ["Czy można płacić kartą?", "Czy przyjmujecie płatność kartą lub BLIK-iem?"], ["płatność przelewem", "czy mogę zapłacić gotówką"], ["bon podarunkowy", "vouchery"], ["Ile zapłacę za strzyżenie?", "cena strzyżenia"], ["Ile zapłacę?", "cennik"]]) assert.ok(sameQuestion(left, right), `${left} = ${right}`);
  for (const [left, right] of [["cena strzyżenia męskiego", "cena strzyżenia damskiego"], ["cena strzyżenia", "cena koloryzacji"], ["cena strzyżenia psa", "czy strzyżecie psy"], ["parking", "cena parkingu"], ["cennik", "godziny otwarcia"],
    ["termin remontu łazienki", "cena remontu łazienki"], ["cena noclegu dla 2 osób", "cena noclegu ze śniadaniem"], ["parking", "płatność kartą"], ["Ile zapłacę?", "płatność kartą"], ["czy vouchery są w sprzedaży i czy przyjmujesz BLIK", "płatność kartą"], ["karta dań", "płatność kartą"], ["czy przyjmujecie dzieci", "czy przyjmujecie psy"], ["", "parking"]]) assert.ok(!sameQuestion(left, right), `${left} ≠ ${right}`);
});

test("licznik liczy wiadomości, a nazwą jest najkrótsze sformułowanie", () => {
  const row = (id, case_id, question, day, status = "open") => ({ id, case_id, question, status, created_at: `2026-12-${day}T10:00:00.000Z` });
  const groups = groupGaps([
    row("1", "a", "czy jest parking dla gości", "01", "answered"), row("2", "b", "parking", "05"), row("3", "b", "parking przed budynkiem", "06"), row("4", "c", "cena strzyżenia męskiego", "20"), row("5", null, "parking", "10", "dismissed"),
  ]);
  assert.deepEqual(groups, [
    { ids: ["5", "3", "2", "1"], question: "Parking", count: 3, lastAt: "2026-12-10T10:00:00.000Z", caseId: "b", caseIds: ["b", "a"], status: "open" },
    { ids: ["4"], question: "Cena strzyżenia męskiego", count: 1, lastAt: "2026-12-20T10:00:00.000Z", caseId: "c", caseIds: ["c"], status: "open" },
  ]);
  assert.deepEqual(groupGaps([]), []);
  assert.deepEqual(groupGaps([row("1", "a", "parking", "01", "dismissed"), row("2", "b", "parking", "02", "answered"), row("3", "c", "płatność kartą", "03", "dismissed")]).map(group => group.status), ["answered", "dismissed"]);
});

test("nazwa pytania mieści się w bazie", () => {
  assert.equal(gapQuestion("  cena\n strzyżenia  męskiego. "), "cena strzyżenia męskiego");
  const long = gapQuestion("bardzo długie pytanie ".repeat(30));
  assert.ok(long.length <= 200 && long.endsWith("pytanie…"), long);
  assert.equal(gapQuestion(null), "");
});

test("„brak” od AI niczego nie nazywa", () => {
  for (const text of ["brak", "Brak informacji", "niepotrzebne", "nie dotyczy", "N/A", "—", "", null, "nic nie brakuje"]) assert.equal(namesSomething(text), false, String(text));
  for (const text of ["czy jest parking", "cena strzyżenia", "WC", "termin", "warunki zwrotu"]) assert.equal(namesSomething(text), true, text);
});

test("odpowiedź, która obiecuje sprawdzenie albo przyznaje, że nie wie, nie jest pełną odpowiedzią", () => {
  for (const reply of ["Co do psa, sprawdzimy to i damy znać.", "Sprawdzę i dam Pani znać 😊", "Nie mamy informacji, czy można przyjść z psem.", "Salon jest czynny, ale w bazie nie ma informacji o psach.", "Nie mamy jeszcze takiej informacji.",
    "Dopytam szefową i odpiszę.", "Damy znać, gdy tylko ustalimy szczegóły.", "Potwierdzimy termin i odezwiemy się jutro.", "Właściciel zajmie się tą sprawą i odpowie.", "Sprawą zajmie się właściciel salonu.", "Nie wiemy, czy będzie miejsce.", "Zajmiemy się tą sprawą i damy znać.", "Właściciel pokoju nie podał informacji, czy można przyjechać z psem.", "W dostępnych informacjach nie ma wspomnienia o psie, więc nie mogę tego potwierdzić.", "Dziękujemy, oddzwonimy po 16.", "Skontaktujemy się z Panią jutro.", "Wkrótce się z Panią odezwiemy.", "Sprawdzę, czy jest miejsce.", "We'll check and let you know.", "I don't have that information."]) assert.equal(admitsGap(reply), true, reply);
  for (const reply of ["Strzyżenie kosztuje 60 zł, zapraszamy!", "W niedzielę nieczynne, zapraszamy od wtorku.", "Proszę sprawdzić wolne terminy pod adresem https://a.pl/r/salon.", "Ta maska sprawdzi się przy odpowiedniej pielęgnacji.", "Potwierdzamy wizytę w piątek o 10:00.", "Damy radę, zapraszamy!", "W razie pytań chętnie odpowiemy!", "Proszę dać znać, czy ten termin pasuje.", "Daj znać, czy pasuje 😊", "Na miejscu sprawdzimy usterkę i podamy koszt.", "Szczegóły ustalimy na miejscu.", "Chętnie zajmiemy się Pani ogrodem.", "Właściciel strzyże osobiście w piątki.", "Podczas przeglądu sprawdzimy instalację i wystawimy protokół.",
    "Nie ma problemu, do zobaczenia!", "Więcej informacji jest na stronie.", "Czy może Pani podać wymiary?", "", null]) assert.equal(admitsGap(reply), false, String(reply));
});

test("długa odpowiedź nie zajmuje serwera", () => {
  for (const part of ["sprawdzimy ", "właściciel ", "nie mamy ", "się ", "damy ", "a", " "]) {
    const start = performance.now(); admitsGap(part.repeat(8000 / part.length));
    assert.ok(performance.now() - start < 500, `„${part}”: ${Math.round(performance.now() - start)} ms`);
  }
});
