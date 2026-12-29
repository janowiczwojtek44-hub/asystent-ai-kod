import test from "node:test";
import assert from "node:assert/strict";
import { parseQuickEntry } from "../src/lib/booking/quick-entry.mjs";
import { parseClients } from "../src/lib/booking/clients-import.mjs";

const TODAY = "2026-12-22"; // wtorek
const SERVICES = [{ id: "dam", name: "Strzyżenie damskie", duration_min: 60 }, { id: "mes", name: "Strzyżenie męskie", duration_min: 30 }, { id: "hyb", name: "Manicure hybrydowy", duration_min: 75 }];
const read = text => { const { rest, ...found } = parseQuickEntry(text, { today: TODAY, services: SERVICES }); void rest; return Object.fromEntries(Object.entries(found).filter(([, value]) => value !== null && value !== "" && value !== undefined)); };

test("one sentence becomes a visit", () => {
  assert.deepEqual(read("Anna Nowak jutro 14:00 strzyżenie damskie 600100200"), { kind: "visit", name: "Anna Nowak", phone: "+48600100200", day: "2026-12-23", minutes: 840, serviceId: "dam" });
  assert.deepEqual(read("23.12 8:30-10:00 Jan Kowalski"), { kind: "visit", name: "Jan Kowalski", day: "2026-12-23", minutes: 510, durationMin: 90 });
  assert.deepEqual(read("jutro o 9 Kasia balejaż 2,5 h 350 zł"), { kind: "visit", name: "Kasia", title: "balejaż", day: "2026-12-23", minutes: 540, durationMin: 150, priceGr: 35000 });
  assert.deepEqual(read("pani Ewa Lis, hybryda w piątek na 16.30, +48 600-100-200"), { kind: "visit", name: "Ewa Lis", phone: "+48600100200", day: "2026-12-25", minutes: 990, serviceId: "hyb" });
});

test("dates are understood the way people write them", () => {
  const day = text => parseQuickEntry(text, { today: TODAY, services: [] }).day;
  assert.equal(day("dziś 10:00 Ola"), "2026-12-22");
  assert.equal(day("dzisiaj 10:00 Ola"), "2026-12-22");
  assert.equal(day("pojutrze Ola 10:00"), "2026-12-24");
  assert.equal(day("wtorek 10:00 Ola"), "2026-12-29", "ten sam dzień tygodnia = za tydzień");
  assert.equal(day("czw 10:00 Ola"), "2026-12-24");
  assert.equal(day("w sobotę 10:00 Ola"), "2026-12-26");
  assert.equal(day("za tydzień 10:00 Ola"), "2026-12-29");
  assert.equal(day("za 3 dni 10:00 Ola"), "2026-12-25");
  assert.equal(day("za 2 tygodnie 10:00 Ola"), "2027-01-05");
  assert.equal(day("3 stycznia 12:00 Maria"), "2027-01-03");
  assert.equal(day("5.01 12:00 Maria"), "2027-01-05", "data, która w tym roku minęła, jest w przyszłym");
  assert.equal(day("5.01.2027 12:00 Maria"), "2027-01-05");
  assert.equal(day("piątek 8.01 12:00 Maria"), "2027-01-08", "data wygrywa z dniem tygodnia");
  assert.equal(day("jutro 14 Maja Lis"), "2026-12-23", "Maja to imię, nie miesiąc");
  assert.equal(parseQuickEntry("jutro 14 Maja Lis", { today: TODAY, services: [] }).name, "Maja Lis");
  assert.equal(day("Maria 12:00"), null);
  assert.equal(day("31.02 12:00 Maria"), null);
});

test("lower case names are capitalised and small words disappear", () => {
  assert.equal(parseQuickEntry("anna nowak jutro o 14", { today: TODAY, services: [] }).name, "Anna Nowak");
  assert.equal(parseQuickEntry("umów pana Jana Kowalskiego jutro na 14", { today: TODAY, services: [] }).name, "Jana Kowalskiego");
  assert.equal(parseQuickEntry("anna.nowak@example.com Anna jutro 9:00", { today: TODAY, services: [] }).email, "anna.nowak@example.com");
  assert.equal(parseQuickEntry("", { today: TODAY, services: [] }).name, "");
  assert.equal(parseQuickEntry("Nowak jutro 14 przyjdzie z psem, tel. 600100200", { today: TODAY, services: [] }).title, "przyjdzie z psem", "małe słowa w środku zdania mają znaczenie");
  assert.equal(parseQuickEntry("na jutro o 14 dla Anny na balejaż, cena 350 zł", { today: TODAY, services: [] }).title, "balejaż");
  assert.deepEqual((({ name, title }) => [name, title])(parseQuickEntry("anna nowak jutro 14 prosi o krótko", { today: TODAY, services: [] })), ["Anna Nowak", "prosi o krótko"]);
});

test("time off can be typed too", () => {
  assert.deepEqual(read("urlop 27.12-31.12"), { kind: "block", title: "Urlop", day: "2026-12-27", endDay: "2026-12-31" });
  assert.deepEqual(read("wolne jutro 12:00-14:00"), { kind: "block", title: "Wolne", day: "2026-12-23", minutes: 720, durationMin: 120 });
  assert.deepEqual(read("przerwa jutro 12:00 30 min"), { kind: "block", title: "Przerwa", day: "2026-12-23", minutes: 720, durationMin: 30 });
});

test("stays: a range of days, nights, guests and the room", () => {
  const rooms = [{ id: "d1", name: "Domek 1", kind: "room" }, { id: "d2", name: "Domek 2", kind: "room" }, { id: "p", name: "Pokój nad stawem", kind: "room" }];
  const stay = text => { const { day, endDay, name, people, resourceId, title } = parseQuickEntry(text, { today: TODAY, services: [], resources: rooms }); return [day, endDay, name, people, resourceId, title]; };
  assert.deepEqual(stay("Nowakowie 2-5.01 600 100 200"), ["2027-01-02", "2027-01-05", "Nowakowie", null, null, ""]);
  assert.deepEqual(stay("Kowalscy 3–5.07 Domek 2 4 os."), ["2027-07-03", "2027-07-05", "Kowalscy", 4, "d2", ""]);
  assert.deepEqual(stay("Kowalscy 3-5 lipca, 2 osoby"), ["2027-07-03", "2027-07-05", "Kowalscy", 2, null, ""]);
  assert.deepEqual(stay("Kowalscy od 28 grudnia do 2 stycznia domek 1"), ["2026-12-28", "2027-01-02", "Kowalscy", null, "d1", ""]);
  assert.deepEqual(stay("Anna Lis od 28.12 do 2.01 pokój nad stawem"), ["2026-12-28", "2027-01-02", "Anna Lis", null, "p", ""]);
  assert.deepEqual(stay("Kowalscy od 3 do 5 lipca"), ["2027-07-03", "2027-07-05", "Kowalscy", null, null, ""]);
  assert.deepEqual(stay("Kowalscy 20-27.12"), ["2026-12-20", "2026-12-27", "Kowalscy", null, null, ""], "pobyt, który już trwa, zostaje w tym roku");
  assert.deepEqual(stay("Kowalscy jutro 3 noce"), ["2026-12-23", "2026-12-26", "Kowalscy", null, null, ""]);
  assert.deepEqual(stay("Kowalscy 30.12 na 2 doby dla 6 osób"), ["2026-12-30", "2027-01-01", "Kowalscy", 6, null, ""]);
  assert.deepEqual(read("urlop 3-5.01"), { kind: "block", title: "Urlop", day: "2027-01-03", endDay: "2027-01-05" });
  assert.deepEqual(read("jutro 9:00-10:30 Jan Kowalski"), { kind: "visit", name: "Jan Kowalski", day: "2026-12-23", minutes: 540, durationMin: 90 }, "zakres godzin to nie zakres dni");
});

test("the person who does the job, also declined", () => {
  const people = [{ id: "ania", name: "Ania", kind: "person" }, { id: "kasia", name: "Kasia", kind: "person" }, { id: "marek", name: "Marek", kind: "person" }, { id: "marta", name: "Marta", kind: "person" }, { id: "box", name: "Boks 1", kind: "station" }];
  const who = text => { const { resourceId, name } = parseQuickEntry(text, { today: TODAY, services: SERVICES, resources: people }); return [resourceId, name]; };
  assert.deepEqual(who("Ewa Lis jutro 14 u Kasi"), ["kasia", "Ewa Lis"]);
  assert.deepEqual(who("Ania jutro 14"), [null, "Ania"], "klientka o tym samym imieniu");
  assert.deepEqual(who("Ania jutro 14 u Ani"), ["ania", "Ania"]);
  assert.deepEqual(who("Ewa jutro 14 u Mar"), [null, "Ewa"], "urwane imię, więc nie zgadujemy");
  assert.deepEqual(who("Ewa jutro 14 u Marka"), ["marek", "Ewa"]);
  assert.deepEqual(who("Ewa jutro 14 u Marty"), ["marta", "Ewa"]);
  assert.deepEqual(who("Ewa jutro 14 u lekarza"), [null, "Ewa"]);
  assert.deepEqual(who("Ewa jutro 14 boks 1"), ["box", "Ewa"]);
});

test("clients pasted from a spreadsheet, with and without headers", () => {
  const csv = parseClients("Imię;Nazwisko;Telefon;E-mail;Uwagi\nAnna;Nowak;600 100 200;anna@example.com;woli popołudnia\nJan;Kowalski;601-100-200;;\n;;;;\n");
  assert.deepEqual(csv.rows, [{ name: "Anna Nowak", phone: "+48600100200", email: "anna@example.com", notes: "woli popołudnia" }, { name: "Jan Kowalski", phone: "+48601100200", email: "", notes: "" }]);
  const pasted = parseClients("Anna Nowak\t600100200\nJan Kowalski\t+48 601 100 200\tjan@example.com\n");
  assert.deepEqual(pasted.rows.map(row => [row.name, row.phone, row.email]), [["Anna Nowak", "+48600100200", ""], ["Jan Kowalski", "+48601100200", "jan@example.com"]]);
  const comma = parseClients('name,phone\n"Nowak, Anna",600100200\n');
  assert.equal(comma.rows[0].name, "Nowak, Anna");
});

test("plain list: name and number in one line", () => {
  assert.deepEqual(parseClients("Anna Nowak 600 100 200\nZdzisław 601100200\n").rows.map(row => [row.name, row.phone]), [["Anna Nowak", "+48600100200"], ["Zdzisław", "+48601100200"]]);
});

test("contacts exported from a phone (vCard)", () => {
  const card = "BEGIN:VCARD\r\nVERSION:3.0\r\nN:Nowak;Anna;;;\r\nFN:Anna Nowak\r\nTEL;TYPE=CELL:+48 600 100 200\r\nEMAIL;TYPE=INTERNET:Anna@Example.com\r\nNOTE:woli\\, gdy dzwonię\r\n rano\r\nEND:VCARD\r\nBEGIN:VCARD\r\nVERSION:2.1\r\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Kowalski;Micha=C5=82;;;\r\nitem1.TEL:601100200\r\nEND:VCARD\r\n";
  assert.deepEqual(parseClients(card).rows, [{ name: "Anna Nowak", phone: "+48600100200", email: "anna@example.com", notes: "woli, gdy dzwonięrano" }, { name: "Michał Kowalski", phone: "+48601100200", email: "", notes: "" }]);
});

test("duplicates and rows without a name or number are reported, not imported", () => {
  const result = parseClients("Imię i nazwisko;Telefon\nAnna Nowak;600100200\nAnna Nowak;600 100 200\nBez Numeru;\n;602100200\n");
  assert.deepEqual(result.rows.map(row => row.name), ["Anna Nowak", "Bez Numeru", "602 100 200"]);
  assert.equal(result.duplicates, 1);
  assert.equal(parseClients("").rows.length, 0);
  assert.equal(parseClients(Array.from({ length: 2600 }, (_, n) => `Klient ${n};${600000000 + n}`).join("\n")).rows.length, 2000);
});
