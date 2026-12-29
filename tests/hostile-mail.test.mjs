import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { cleanText, htmlToText, mailDate } from "../src/lib/inbox/mail-text.mjs";
import { clientSender, isAutomatedSender, senderAddress } from "../src/lib/inbox/automated.mjs";
import { emailOf, guessExclusionKind, matchesExclusion } from "../src/lib/inbox/exclusions.mjs";
import { baseSubject } from "../src/lib/inbox/queue.mjs";
import { asksForPrice, asksForTime, readInquiry, senderContact } from "../src/lib/booking/inquiry.mjs";
import { redactPersonalData, senderDisplayName } from "../src/lib/privacy/redact.mjs";
import { getGmailMessage } from "../src/lib/integrations/gmail-api.mjs";
import { listImapMessages } from "../src/lib/integrations/mail-protocols.mjs";
import { listOutlookMessages } from "../src/lib/integrations/microsoft-graph.mjs";
import { extractEmails } from "../src/lib/company/web-page.mjs";
import { extractBasics, infoLinks, pageText } from "../src/lib/company/site-import.mjs";

// Maila może przysłać każdy. Tak zbudowana wiadomość nie może zająć serwera: na darmowym planie zatrzymałaby pobieranie całej poczty firmy.
const LIMIT_MS = 1000;
async function quickly(run) {
  const start = performance.now();
  await run();
  const took = performance.now() - start;
  assert.ok(took < LIMIT_MS, `trwało ${Math.round(took)} ms`);
}

/** Skrzynka IMAP, w której leży jeden mail. */
function readFromMailbox(raw) {
  const connect = async () => {
    const socket = new EventEmitter(), say = text => queueMicrotask(() => socket.emit("data", Buffer.from(text)));
    socket.write = chunk => {
      const [tag, ...rest] = chunk.trim().split(" "), command = rest.join(" ");
      say(command.startsWith("UID SEARCH") ? `* SEARCH 1\r\n${tag} OK\r\n` : command.startsWith("UID FETCH") ? `* 1 FETCH (UID 1 BODY[] {${Buffer.byteLength(raw)}}\r\n${raw})\r\n${tag} OK\r\n` : `${tag} OK\r\n`);
    };
    socket.end = socket.destroy = () => {};
    setImmediate(() => say("* OK gotowe\r\n"));
    return socket;
  };
  return listImapMessages({ host: "imap.example.com", user: "firma@example.com", password: "x", timeoutMs: 5000, connect });
}
const part = (type, body) => `--B\r\nContent-Type: ${type}; charset=utf-8\r\n\r\n${body}\r\n`;
const mixed = (...parts) => `From: Jan <jan@example.com>\r\nSubject: Pytanie\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=B\r\n\r\n${parts.join("")}--B--`;
const gmailMessage = (headers, body = "treść") => getGmailMessage("t".repeat(40), "abc", {
  fetchImpl: async () => new Response(JSON.stringify({ id: "abc", threadId: "abc", payload: { mimeType: "text/plain", body: { data: Buffer.from(body).toString("base64url") }, headers: Object.entries(headers).map(([name, value]) => ({ name, value })) } })),
});

test("a mail body built to stall the parser is read quickly", async () => {
  for (const piece of ["<", "<style ", "<script ", "</p ", "<br ", "<a", "&", "&#", "<!--", "\n", " ", "< / p"]) await quickly(() => htmlToText(piece.repeat(Math.ceil(300_000 / piece.length))));
});

test("a Gmail message made of opening brackets does not stall", async () => {
  const data = Buffer.from("<".repeat(200_000)).toString("base64url");
  const fetchImpl = async () => new Response(JSON.stringify({ id: "abc", threadId: "abc", payload: { mimeType: "text/html", body: { data }, headers: [] } }));
  await quickly(() => getGmailMessage("t".repeat(40), "abc", { fetchImpl }));
});

test("a mailbox message built to stall the mail library is read quickly", async () => {
  for (const piece of ["<", "<!--", "<style ", "<script>"]) await quickly(async () => {
    const [message] = await readFromMailbox(mixed(part("text/plain", "Czy jest wolny termin?"), part("text/html", piece.repeat(Math.floor(190_000 / piece.length)))));
    assert.match(message.body, /^Czy jest wolny termin\?/);
  });
  await quickly(async () => assert.equal((await readFromMailbox(`From: Jan <jan@example.com>\r\nTo: ${"a,".repeat(90_000)}\r\nSubject: Pytanie\r\n\r\nhej`))[0].body, "hej"));
  await quickly(() => readFromMailbox(`From: ${"a,".repeat(90_000)}\r\nSubject: Pytanie\r\n\r\nhej`));
  await quickly(async () => assert.match((await readFromMailbox(mixed(part("text/plain", "Pierwsza część"), "--B\r\n\r\n".repeat(25_000))))[0].body, /^Pierwsza część/));
  await quickly(() => readFromMailbox(`From: Jan <jan@example.com>\r\nContent-Type: text/plain; format=flowed\r\n\r\n${"\r\n".repeat(95_000)}`));
});

test("softly wrapped lines are joined and the signature stays apart", async () => {
  const flowed = delsp => `From: Jan <jan@example.com>\r\nContent-Type: text/plain; charset=utf-8; format=flowed${delsp}\r\n\r\nDzień dobry, czy jest \r\nwolny termin?\r\n  Wcięcie\r\n-- \r\nJan`;
  assert.equal((await readFromMailbox(flowed("")))[0].body, "Dzień dobry, czy jest wolny termin?\n Wcięcie\n-- \nJan");
  assert.equal((await readFromMailbox(flowed("; delsp=yes")))[0].body, "Dzień dobry, czy jestwolny termin?\n Wcięcie\n-- \nJan");
});

test("a forwarded mail and a mail with only HTML keep their text", async () => {
  const inner = "From: Ola <ola@example.com>\r\nSubject: Stare\r\nContent-Type: text/plain\r\n\r\nStara treść";
  const [forwarded] = await readFromMailbox(mixed(part("text/html", "<p>Zobacz poniżej</p>"), `--B\r\nContent-Type: message/rfc822\r\n\r\n${inner}\r\n`));
  assert.match(forwarded.body, /^Zobacz poniżej/);
  const [html] = await readFromMailbox("From: Jan <jan@example.com>\r\nSubject: Pytanie\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<style>p{}</style><p>Dzień dobry</p><p>Ile to kosztuje?</p>");
  assert.equal(html.body, "Dzień dobry\n\nIle to kosztuje?");
  const [both] = await readFromMailbox(`From: Jan <jan@example.com>\r\nSubject: Pytanie\r\nMIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary=B\r\n\r\n${part("text/plain", "Wersja tekstowa")}${part("text/html", "<p>Wersja HTML</p>")}--B--`);
  assert.equal(both.body, "Wersja tekstowa");
});

test("text the database would refuse is repaired before saving", async () => {
  // Jeden taki mail blokował zapis całej paczki, czyli pocztę firmy.
  assert.equal(cleanText("a\u0000b", 10), "ab");
  assert.equal(cleanText("abc", 2), "ab");
  assert.equal(cleanText(null, 5), "");
  assert.ok(cleanText("ab😀", 3).isWellFormed());
  assert.ok(htmlToText("&#xD83D; &#0; &constructor;").isWellFormed());
  assert.match(htmlToText("&constructor;"), /^&constructor;$/);
  const [message] = await readFromMailbox(`From: Jan\u0000 <jan@example.com>\r\nSubject: ${"x".repeat(499)}😀\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${"a".repeat(19_999)}😀 dalej\u0000`);
  for (const key of ["from", "subject", "body"]) { assert.ok(message[key].isWellFormed(), key); assert.ok(!message[key].includes("\u0000"), key); }
  const gmail = await gmailMessage({ From: `${"J".repeat(499)}😀 <jan@example.com>`, Subject: "y".repeat(1500) }, `${"a".repeat(11_999)}😀 dalej`);
  assert.ok(gmail.from.length <= 500 && gmail.from.isWellFormed());
  assert.ok(gmail.subject.length <= 500);
  assert.ok(gmail.body.isWellFormed());
  const [outlook] = await listOutlookMessages("t".repeat(40), { fetchImpl: async () => new Response(JSON.stringify({ value: [{ id: "1", from: { emailAddress: { name: "Jan" } }, subject: "x", body: { contentType: "text", content: `${"a".repeat(19_999)}😀 dalej` } }] })) });
  assert.ok(outlook.body.isWellFormed());
});

test("a made-up date does not stop the mailbox or keep a mail on top", () => {
  const now = Date.parse("2026-12-23T12:00:00Z");
  assert.equal(mailDate("Mon, 21 Dec 2026 10:00:00 +0100", now), "2026-12-21T09:00:00.000Z");
  for (const wrong of ["Sat, 1 Jan 99999 00:00:00 +0000", "Fri, 1 Jan 2100 00:00:00 +0000", "wczoraj", "", null, undefined, "x".repeat(100_000)]) assert.equal(mailDate(wrong, now), null, String(wrong).slice(0, 40));
});

test("a hostile sender is read quickly everywhere", async () => {
  const rules = [{ kind: "email", value: "a@b.pl" }, { kind: "contact", value: "jan" }];
  for (const sender of ["a@".repeat(50_000), "a".repeat(100_000), `a${" ".repeat(100_000)}`, "<".repeat(100_000), `<${"@".repeat(100_000)}`, "a.".repeat(50_000), `"${" <".repeat(50_000)}`]) {
    await quickly(() => {
      senderAddress(sender); isAutomatedSender(sender); clientSender({ from: sender, replyTo: sender, own: "firma@example.com" });
      emailOf(sender); guessExclusionKind(sender); matchesExclusion(sender, rules); senderContact(sender, "gmail"); senderDisplayName(sender);
    });
  }
});

test("a hostile subject and message text are read quickly", async () => {
  await quickly(() => { baseSubject(`re${" ".repeat(20_000)}`); baseSubject("re: ".repeat(10_000)); });
  for (const piece of ["w dniu ", "1 ", "12.", "jutro ", "godz ", "a@", "a.b@c.", "PL ", "+48 ", "ul. A", "-", "a", "\n", "600 "]) {
    const text = piece.repeat(Math.ceil(20_000 / piece.length));
    await quickly(() => { asksForTime(text); asksForPrice(text); readInquiry(text, { today: "2026-12-23" }); redactPersonalData(text, { names: ["Jan Kowalski"] }); });
  }
});

test("a page with a stray percent sign does not break the import", () => {
  const html = `<title>D'Or</title><meta name="description" content="Salon d'Or &amp; spa"> rabat 100%@firma-testowa.pl <a href="tel:%zz600100200">x</a><a href='/oferta#ceny'>Oferta</a>`;
  const result = extractBasics([{ url: "https://firma-testowa.pl/", html }], "https://firma-testowa.pl/");
  assert.equal(result.description, "Salon d'Or & spa");
  assert.deepEqual(infoLinks(html, "https://firma-testowa.pl/"), ["https://firma-testowa.pl/oferta"]);
});

test("a web page built to stall the import is read quickly", async () => {
  await quickly(() => extractEmails(" ".repeat(400_000)));
  for (const piece of ["<", "<a ", "<a href='", "<meta ", "<script ", "<script type='application/ld+json'>", "<title>", "<nav>", "<svg "]) {
    const html = piece.repeat(Math.floor(400_000 / piece.length));
    await quickly(() => { pageText(html); infoLinks(html, "https://firma-testowa.pl/"); extractBasics([{ url: "https://firma-testowa.pl/", html }], "https://firma-testowa.pl/"); });
  }
  assert.deepEqual(extractEmails("biuro [at] firma-testowa.pl"), ["biuro@firma-testowa.pl"]);
});

test("ordinary mail still reads well", () => {
  assert.equal(htmlToText("<style>p{color:red}</style><p>Dzień dobry,</p><p>czy jest <b>wolny</b>&nbsp;termin?<br>Pozdrawiam</p><script>x()</script>"), "Dzień dobry,\n\nczy jest wolny termin?\nPozdrawiam");
  assert.equal(htmlToText("<div>Cena &lt; 100&nbsp;z&#322; &amp;lt; 200 &quot;ok&quot;</div><div>Druga linia</div>"), 'Cena < 100 zł &lt; 200 "ok"\nDruga linia');
  assert.equal(htmlToText("Ucięty mail <style>p{"), "Ucięty mail");
  assert.equal(htmlToText("<span>Strzyżenie</span><span>120 zł</span> <a href='/x'>w <b>regulaminie</b></a>."), "Strzyżenie 120 zł w regulaminie .");
  assert.equal(htmlToText("Zobacz <a href='/x'>cennik</a>, wol<b>ny</b> termin"), "Zobacz cennik, wolny termin");
  assert.equal(htmlToText("2 < 3 i dalej"), "2 < 3 i dalej");
  assert.equal(htmlToText(null), "");
  assert.equal(senderAddress("Jan Kowalski <Jan.Kowalski@Example.com>"), "jan.kowalski@example.com");
  assert.equal(emailOf("Jan <jan@example.com>"), "jan@example.com");
  assert.equal(emailOf("kontakt: jan@example.com, dziękuję"), "jan@example.com");
  assert.equal(senderDisplayName('"Jan Kowalski" <jan@example.com>'), "Jan Kowalski");
  assert.deepEqual(senderContact("Jan Kowalski <jan@example.com>", "gmail"), { name: "Jan Kowalski", email: "jan@example.com", phone: "" });
  assert.equal(redactPersonalData("Piszcie na jan.kowalski@example.com").text, "Piszcie na [EMAIL_1]");
});
