import test from "node:test";
import assert from "node:assert/strict";
import { messageParts, messagePreview, messageSnippet, readableMessage, readableText, shortLink } from "../src/lib/inbox/readable.mjs";
import { readInquiry } from "../src/lib/booking/inquiry.mjs";
import { listOutlookMessages } from "../src/lib/integrations/microsoft-graph.mjs";

test("kod HTML i obrazek zapisany w treści znikają, a zdania zostają", () => {
  const base64 = "iVBORw0KGgoAAAANSUhEUg".repeat(900);
  const raw = `Szanowni Państwo!\n\n<p data-ke-size="0 0 []">Mamy dla Państwa ofertę<br>promocji obiektu.</p><p><strong>Zapraszamy</strong> na www.portal.example</p><p><img src="data:image/png;base64,${base64}`.slice(0, 20000);
  assert.equal(readableText(raw), "Szanowni Państwo!\n\nMamy dla Państwa ofertę\npromocji obiektu.\n\nZapraszamy na www.portal.example");
  assert.equal(readableText(`Logo: data:image/png;base64,${base64} koniec`), "Logo:  koniec");
});

test("zwykły tekst zostaje taki, jak go napisano", () => {
  const plain = "Dzień dobry,\nczy cena < 100 zł jest aktualna? Mój adres: <anna@example.com>\n\n  1) strzyżenie\n  2) kolor\n\nPozdrawiam 👨‍👩‍👧 ❤️\nAnna";
  assert.equal(readableText(plain), plain);
  assert.equal(readableText("a\u200B\u200Cb\u00ADc\n\n\n\n\nd\u00A0e"), "abc\n\nd e");
  assert.equal(readableText("Cena&nbsp;50&nbsp;z&#322; &amp; dojazd"), "Cena 50 zł & dojazd");
  assert.equal(readableText(null), "");
});

test("cytat z wcześniejszych maili jest osobno, niezależnie od programu pocztowego", () => {
  const own = "Pasuje mi piątek po 15:00.\n\nAnna";
  const headers = ["W dniu wt., 22 gru 2026 o 13:05 Studio <studio@example.com> napisał(a):", "wt., 22 gru 2026 o 13:05 Studio <studio@example.com> napisał(a):",
    "W dniu 22.12.2026 o 13:05, Studio pisze:", "On Tue, Dec 22, 2026 at 1:05 PM Studio <studio@example.com> wrote:", "W dniu 22 gru 2026 o 13:05 Bardzo Długa Nazwa Studia Fryzjerskiego\n<studio@example.com> napisał(a):"];
  for (const header of headers) assert.deepEqual(readableMessage(`${own}\n\n${header}\n\n> Dzień dobry,\n> kiedy Pani pasuje?`), { text: own, quoted: `${header}\nDzień dobry,\nkiedy Pani pasuje?` }, header);
  const outlook = readableMessage(`${own}\n\n________________________________\nOd: Studio <studio@example.com>\nWysłano: wtorek, 22 grudnia 2026 13:05\nDo: Anna\nTemat: Wizyta\n\nKiedy Pani pasuje?`);
  assert.equal(outlook.text, own);
  assert.match(outlook.quoted, /Kiedy Pani pasuje\?$/);
  assert.equal(readableMessage(`${own}\n\n-----Original Message-----\nFrom: Studio\nSent: Tuesday\n\nKiedy?`).text, own);
});

test("niczego ważnego nie chowamy: odpowiedzi pod cytatem, wplecione w cytat i przekazane maile", () => {
  assert.equal(readableMessage("W dniu 22 gru 2026 Studio napisał(a):\n> Kiedy Pani pasuje?\n\nW piątek po 15:00.").text, "W piątek po 15:00.");
  const woven = "> Jaki dzień?\nPiątek.\n> Jaka godzina?\n15:00";
  assert.deepEqual(readableMessage(woven), { text: woven, quoted: "" });
  const forwarded = "Od: Jan <jan@example.com>\nTemat: Zapytanie\n\nIle kosztuje strzyżenie?";
  assert.deepEqual(readableMessage(forwarded), { text: forwarded, quoted: "" });
  const plain = "Od: poniedziałku mam wolne.\nCzy 3 stycznia jest termin?";
  assert.equal(readableMessage(plain).text, plain);
});

test("długie linki śledzące skracają się do domeny, a adres zostaje cały", () => {
  const href = "https://www.sklep.example/oferta/zima?utm_source=newsletter&uid=8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c";
  assert.deepEqual(messageParts(`Zobacz: ${href}. Do jutra!`), [{ text: "Zobacz: " }, { text: "sklep.example/oferta/zima", href }, { text: ". Do jutra!" }]);
  assert.equal(shortLink("https://www.example.com/"), "example.com");
  assert.equal(shortLink(`https://example.com/${"a".repeat(80)}`), "example.com/…");
  assert.deepEqual(messageParts("bez linku"), [{ text: "bez linku" }]);
});

test("lista pokazuje początek wiadomości, a długą wiadomość najpierw w skrócie", () => {
  assert.equal(messageSnippet("Dzień dobry,\n\nile kosztuje strzyżenie?\n\nW dniu 1 gru 2026 Studio napisał(a):\n> hej"), "Dzień dobry, ile kosztuje strzyżenie?");
  assert.ok(messageSnippet("słowo ".repeat(100)).length <= 161);
  assert.equal(messagePreview("Krótka wiadomość."), "");
  const long = Array.from({ length: 60 }, (_, index) => `Linia ${index + 1}`).join("\n");
  assert.equal(messagePreview(long).split("\n").length, 14);
  assert.match(messagePreview("słowo ".repeat(400)), /słowo…$/);
});

test("wiadomość zbudowana po to, żeby zatrzymać serwer, czyta się szybko", () => {
  for (const piece of ["<p ", "<", ">", "> a\nb\n", "Od: a\n", "On a\n", "W dniu a\n", "https://", "&#1", "\u200B", "a\n", "-- \n", "__\n", "<img src=data:image/png;base64,"]) {
    const start = performance.now();
    const text = piece.repeat(Math.ceil(300_000 / piece.length));
    readableMessage(text); messageParts(text.slice(0, 40000)); messageSnippet(text);
    const took = performance.now() - start;
    assert.ok(took < 1000, `${JSON.stringify(piece)}: ${Math.round(took)} ms`);
  }
});

test("data z cytowanego maila nie jest pytaniem o termin", () => {
  const found = readInquiry("Dziękuję, do zobaczenia!\n\nwt., 22 gru 2026 o 13:05 Studio <studio@example.com> napisał(a):\n> Zapraszamy 8 stycznia o 15:00", { today: "2026-12-25" });
  assert.equal(found.day, null);
});

test("mail z Outlooka ma nadawcę z adresem, jak w innych skrzynkach", async () => {
  const value = [{ id: "1", from: { emailAddress: { name: "Anna Lisowska", address: "anna@example.com" } }, subject: "Wizyta", body: { contentType: "text", content: "<p>Czy jest termin?</p><br>" } }, { id: "2", from: { emailAddress: { address: "jan@example.com" } }, body: { contentType: "html", content: "<p>Hej</p>" } }];
  const list = await listOutlookMessages("t".repeat(40), { fetchImpl: async () => new Response(JSON.stringify({ value })) });
  assert.deepEqual(list.map(item => [item.from, item.body]), [["Anna Lisowska <anna@example.com>", "Czy jest termin?"], ["jan@example.com", "Hej"]]);
});
