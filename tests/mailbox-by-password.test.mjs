import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import { gmailByPasswordWorks, googleAppPassword, mailPassword, isGmailByPassword, MAIL_CHECK_MINUTES } from "../src/lib/integrations/mailbox.mjs";
import { findGmailThread, listImapMessages, MAIL_PRESETS, MailProtocolError, sendSmtpReply, verifyImapLogin, verifySmtpLogin } from "../src/lib/integrations/mail-protocols.mjs";
import { clientSender, isAutomatedSender } from "../src/lib/inbox/automated.mjs";
import { nextScheduledStep } from "../src/lib/inbox/scheduled-status.mjs";
import { buildTodayPlan } from "../src/lib/today/plan.mjs";

const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");

/** Sztuczny serwer: dostaje każdą linię od aplikacji i zwraca odpowiedź (albo null). */
function server(greeting, answer) {
  const lines = [];
  const connect = async (host, port) => {
    const socket = new EventEmitter();
    let pending = "";
    const say = text => { if (text) queueMicrotask(() => socket.emit("data", Buffer.from(text, "utf8"))); };
    socket.write = chunk => {
      pending += chunk;
      for (let end = pending.indexOf("\r\n"); end >= 0; end = pending.indexOf("\r\n")) {
        const line = pending.slice(0, end); pending = pending.slice(end + 2);
        lines.push(line); say(answer(line, lines));
      }
    };
    socket.end = () => {}; socket.destroy = () => {};
    setImmediate(() => say(`${greeting}\r\n`));
    lines.push(`# ${host}:${port}`);
    return socket;
  };
  return { connect, lines };
}

const mail = (from, subject, body, extra = "") => `From: ${from}\r\nTo: salon@gmail.com\r\nSubject: ${subject}\r\nMessage-ID: <${subject}@poczta.test>\r\nDate: Mon, 21 Dec 2026 10:00:00 +0100\r\n${extra}Content-Type: text/plain; charset=utf-8\r\n\r\n${body}\r\n`;

/** Gmail z trzema mailami: 11, 12 i 13 (najnowszy). */
function gmailServer(messages, { login = "OK salon@gmail.com authenticated (Success)" } = {}) {
  return server("* OK Gimap ready", line => {
    const [tag, ...rest] = line.split(" "); const command = rest.join(" ");
    if (command.startsWith("LOGIN")) return `${tag} ${login}\r\n`;
    if (command.startsWith("SELECT")) return `* 3 EXISTS\r\n* OK [UIDVALIDITY 1] UIDs valid.\r\n${tag} OK [READ-WRITE] INBOX selected. (Success)\r\n`;
    if (command.startsWith("UID SEARCH X-GM-MSGID")) {
      const wanted = command.split(" ").pop();
      const found = Object.entries(messages).find(([, item]) => item.gmail === wanted);
      return `* SEARCH${found ? ` ${found[0]}` : ""}\r\n${tag} OK SEARCH completed (Success)\r\n`;
    }
    if (command.startsWith("UID SEARCH")) return `* SEARCH ${Object.keys(messages).join(" ")}\r\n${tag} OK SEARCH completed (Success)\r\n`;
    if (/^UID FETCH [\d,]+ \(UID X-GM-MSGID\)$/.test(command)) {
      return command.split(" ")[2].split(",").map((uid, index) => `* ${index + 1} FETCH (X-GM-MSGID ${messages[uid].gmail} UID ${uid})\r\n`).join("") + `${tag} OK Success\r\n`;
    }
    if (command.startsWith("UID FETCH")) {
      const raw = messages[command.split(" ")[2]].raw; const size = Buffer.byteLength(raw);
      return `* 1 FETCH (UID ${command.split(" ")[2]} BODY[] {${size}}\r\n${raw})\r\n${tag} OK Success\r\n`;
    }
    if (command === "LOGOUT") return `* BYE LOGOUT Requested\r\n${tag} OK 73 good day (Success)\r\n`;
    return `${tag} BAD Unknown command\r\n`;
  });
}
const inbox = {
  11: { gmail: "1278455344230334865", raw: mail("Ola <ola@wp.test>", "pierwszy", "Ile kosztuje koloryzacja?") },
  12: { gmail: "1278455344230334866", raw: mail("Jan <jan@wp.test>", "drugi", "Czy jest termin w piątek?") },
  13: { gmail: "1278455344230334867", raw: mail("Ewa <ewa@wp.test>", "trzeci", "Dzień dobry, poproszę o ofertę.") },
};
const access = { host: "imap.gmail.com", port: 993, user: "salon@gmail.com", password: "abcdefghijklmnop", timeoutMs: 1000 };

test("hasło aplikacji Google: 16 znaków, spacje usuwamy, zwykłego hasła nie przepuszczamy", () => {
  assert.equal(googleAppPassword("abcd efgh ijkl mnop"), "abcdefghijklmnop");
  assert.equal(googleAppPassword("  ABCD\u00a0efgh ijkl mnop\n"), "abcdefghijklmnop");
  for (const wrong of ["", null, "MojeHaslo123!", "abcd efgh ijkl mno", "abcd efgh ijkl mnopq", "abcd-efgh-ijkl-mnop"]) assert.equal(googleAppPassword(wrong), "", String(wrong));
  assert.equal(mailPassword("gmail", "MojeHaslo123!"), "");
  assert.equal(mailPassword("yahoo", "abcd efgh ijkl mnop"), "abcdefghijklmnop");
  assert.equal(mailPassword("wp", "Moje hasło 1"), "Moje hasło 1");
  assert.deepEqual([MAIL_PRESETS.gmail.imapHost, MAIL_PRESETS.gmail.smtpHost, MAIL_PRESETS.gmail.label], ["imap.gmail.com", "smtp.gmail.com", "Gmail"]);
  assert.equal(isGmailByPassword({ provider: "imap_mail", provider_account_name: "Gmail" }), true);
  assert.equal(isGmailByPassword({ provider: "imap_mail", provider_account_name: "WP Poczta" }), false);
  assert.equal(isGmailByPassword(undefined), false);
});

test("Gmail: bez reklam i społeczności, treść pobieramy tylko dla nieznanych maili", async () => {
  const gmail = gmailServer(inbox);
  let offered;
  const messages = await listImapMessages({ ...access, connect: gmail.connect }, { gmail: true, sinceDays: 3, limit: 40, maxFetch: 5, pick: async entries => { offered = entries; return entries.filter(entry => entry.uid !== 12); } });
  assert.equal(gmail.lines[0], "# imap.gmail.com:993");
  assert.ok(gmail.lines.some(line => line.includes('UID SEARCH X-GM-RAW "in:inbox -category:promotions -category:social newer_than:3d"')), gmail.lines.join("\n"));
  // Identyfikator jest taki sam jak w Gmail API (szesnastkowo) — po nim poznajemy maile zapisane wcześniej przez Google.
  const hex = [1278455344230334867n, 1278455344230334866n, 1278455344230334865n].map(value => value.toString(16));
  assert.deepEqual(offered.map(entry => entry.gmailId), hex);
  assert.deepEqual(offered.map(entry => entry.id), hex.map(id => `gm:${id}`));
  assert.deepEqual(messages.map(message => message.subject), ["trzeci", "pierwszy"]);
  assert.equal(messages[0].fromAddress, "ewa@wp.test");
  assert.equal(messages[0].messageId, "<trzeci@poczta.test>");
});

test("maile ponad limit nie giną: następne sprawdzenie bierze pozostałe", async () => {
  const saved = new Set();
  const round = async () => {
    const list = await listImapMessages({ ...access, connect: gmailServer(inbox).connect }, { gmail: true, maxFetch: 1, pick: async entries => entries.filter(entry => !saved.has(entry.id)) });
    list.forEach(message => saved.add(message.id));
    return list.map(message => message.subject);
  };
  assert.deepEqual([await round(), await round(), await round(), await round()], [["trzeci"], ["drugi"], ["pierwszy"], []]);
});

test("zwykła skrzynka IMAP szuka po dacie i nadaje własne identyfikatory", async () => {
  const other = gmailServer(inbox);
  const messages = await listImapMessages({ ...access, host: "imap.wp.pl", connect: other.connect }, { sinceDays: 3, limit: 2 });
  assert.ok(other.lines.some(line => /UID SEARCH SINCE \d{1,2}-[A-Z][a-z]{2}-\d{4}$/.test(line)));
  assert.ok(!other.lines.some(line => line.includes("X-GM")));
  assert.deepEqual(messages.map(message => message.id), ["1:13", "1:12"]);
});

test("odrzucone logowanie: zwykłe hasło, złe hasło i prośba o potwierdzenie w przeglądarce", async () => {
  const code = async login => { try { await verifyImapLogin({ ...access, connect: gmailServer({}, { login }).connect }); return "ok"; } catch (error) { assert.ok(error instanceof MailProtocolError); return error.code; } };
  assert.equal(await code("OK authenticated"), "ok");
  assert.equal(await code("NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)"), "auth_failed");
  assert.equal(await code("NO [ALERT] Application-specific password required: https://support.google.com/accounts/answer/185833 (Failure)"), "auth_failed");
  assert.equal(await code("NO [WEBALERT https://accounts.google.com/signin/continue] Web login required. (Failure)"), "web_login_required");
});

test("odpowiedź na maila zapisanego przez Google trafia do tego samego wątku", async () => {
  const gmail = gmailServer({ 12: { gmail: "1278455344230334866", raw: "Message-ID: <drugi@poczta.test>\r\nReferences: <start@poczta.test>\r\n\r\n" } });
  const hex = 1278455344230334866n.toString(16);
  assert.deepEqual(await findGmailThread({ ...access, connect: gmail.connect }, hex), { messageId: "<drugi@poczta.test>", references: "<start@poczta.test>" });
  assert.equal(await findGmailThread({ ...access, connect: gmailServer({}).connect }, hex), null);
  assert.equal(await findGmailThread({ ...access, connect: gmailServer({}).connect }, "nie-id"), null);
});

function smtpServer({ auth = "235 2.7.0 Accepted", from = "250 2.1.0 OK", /** Odpowiedź na treść maila; null to cisza. */ content = "250 2.0.0 OK" } = {}) {
  let data = false;
  return server("220 smtp.gmail.com ESMTP", line => {
    if (data) { if (line === ".") { data = false; return content && `${content}\r\n`; } return null; }
    if (line.startsWith("MAIL FROM")) return `${from}\r\n`;
    if (line.startsWith("EHLO")) return "250-smtp.gmail.com at your service\r\n250-AUTH LOGIN PLAIN\r\n250 SMTPUTF8\r\n";
    if (line.startsWith("AUTH PLAIN")) return `${auth}\r\n`;
    if (line === "DATA") { data = true; return "354 Go ahead\r\n"; }
    if (line === "QUIT") return "221 2.0.0 closing connection\r\n";
    return "250 2.1.0 OK\r\n";
  });
}

test("wysyłka: nazwa firmy przy adresie, długie nagłówki po polsku złożone zgodnie z normą", async () => {
  const smtp = smtpServer();
  const subject = "Przypomnienie: jutro o 10:00 koloryzacja i strzyżenie, prosimy o potwierdzenie przybycia";
  await sendSmtpReply({ host: "smtp.gmail.com", port: 465, user: access.user, password: access.password, from: access.user, fromName: "Salon „Złota Nożyczka” Żaneta", connect: smtp.connect },
    { to: "ola@wp.test", subject, body: "Do zobaczenia!", fresh: true });
  const start = smtp.lines.indexOf("DATA") + 1, end = smtp.lines.indexOf("", start);
  const headers = smtp.lines.slice(start, end);
  assert.ok(headers.every(line => line.length <= 78), headers.filter(line => line.length > 78).join("\n"));
  const decode = name => {
    const at = headers.findIndex(line => line.startsWith(`${name}: `)); let text = headers[at].slice(name.length + 2);
    for (let i = at + 1; headers[i]?.startsWith(" "); i++) text += headers[i];
    return text.replace(/\?=\s+=\?/g, "?==?").replace(/=\?UTF-8\?B\?([^?]*)\?=/g, (_, value) => Buffer.from(value, "base64").toString("utf8"));
  };
  assert.equal(decode("Subject"), subject);
  assert.equal(decode("From"), "Salon „Złota Nożyczka” Żaneta <salon@gmail.com>");
  assert.equal(Buffer.from(smtp.lines.slice(end + 1, smtp.lines.indexOf(".")).join(""), "base64").toString("utf8"), "Do zobaczenia!");
  // Zwykła nazwa bez polskich liter idzie w cudzysłowie, a znaki sterujące nie tworzą nowych nagłówków.
  const plain = smtpServer();
  await sendSmtpReply({ host: "smtp.gmail.com", user: access.user, password: access.password, from: access.user, fromName: 'Firma "Ala"\r\nBcc: x@y.test', connect: plain.connect }, { to: "ola@wp.test", subject: "Oferta", inReplyTo: "<a@b.test>", body: "Test" });
  const text = plain.lines.join("\n");
  assert.match(text, /^From: "Firma \\"Ala\\" Bcc: x@y\.test" <salon@gmail\.com>$/m);
  assert.match(text, /^Subject: Re: Oferta$/m);
  assert.match(text, /^In-Reply-To: <a@b\.test>$/m);
  assert.doesNotMatch(text, /^Bcc:/m);
});

test("serwer przyjął treść i zamilkł: wynik jest nieznany, więc nikt nie wysyła tego samego maila drugi raz", async () => {
  const send = options => sendSmtpReply({ host: "smtp.gmail.com", port: 465, user: access.user, password: access.password, from: access.user, timeoutMs: 40, connect: smtpServer(options).connect }, { to: "ola@wp.test", subject: "Oferta", body: "Test" })
    .then(() => "sent", error => error.outcome);
  assert.equal(await send(), "sent");
  assert.equal(await send({ content: null }), "unknown", "cisza po wysłaniu treści");
  assert.equal(await send({ content: "co to za odpowiedź" }), "unknown", "odpowiedź nie do odczytania");
  // Jawna odmowa znaczy, że mail na pewno nie wyszedł.
  assert.equal(await send({ content: "554 5.7.1 Message rejected" }), "permanent");
  assert.equal(await send({ content: "451 4.3.0 Try again later" }), "retryable");
  // Przed treścią nic jeszcze nie wyszło, więc cisza i chwilowa odmowa pozwalają spróbować ponownie.
  assert.equal(await send({ from: "450 4.2.0 Greylisted" }), "retryable");
  assert.equal(await send({ from: "553 5.1.8 Sender rejected" }), "permanent");
  // Kolejka zaplanowanych wiadomości: jedna próba i komunikat, żeby zajrzeć do „Wysłanych”.
  assert.deepEqual(nextScheduledStep("send_not_confirmed", "unknown", 1), { status: "failed", sendAt: null, errorCode: "send_outcome_unknown" });
});

test("przy łączeniu sprawdzamy też wysyłanie, żeby przypomnienia nie przepadały po cichu", async () => {
  const good = smtpServer();
  assert.equal(await verifySmtpLogin({ host: "smtp.gmail.com", port: 465, user: access.user, password: access.password, connect: good.connect }), true);
  assert.ok(!good.lines.some(line => line.startsWith("MAIL FROM")), "samo sprawdzenie niczego nie wysyła");
  await assert.rejects(() => verifySmtpLogin({ host: "smtp.gmail.com", port: 465, user: access.user, password: access.password, connect: smtpServer({ auth: "535 5.7.8 Username and Password not accepted" }).connect }), error => error.code === "auth_failed");
  const route = await read("src/app/api/integrations/imap/route.ts");
  assert.match(route, /verifyImapLogin/);
  assert.match(route, /verifySmtpLogin/);
});

test("wiadomość z formularza na stronie ma adres klienta, a newsletter zostaje automatem", () => {
  const own = "biuro@salon.test";
  const form = { from: "Strona <biuro@salon.test>", replyTo: "Ola Nowak <ola@gmail.com>", own };
  assert.equal(clientSender(form), "Ola Nowak <ola@gmail.com>");
  assert.equal(clientSender({ ...form, from: "WordPress <no-reply@hosting.test>" }), "Ola Nowak <ola@gmail.com>");
  assert.equal(isAutomatedSender(clientSender({ ...form, from: "WordPress <no-reply@hosting.test>" })), false);
  // Zwykły mail, brak Reply-To, własny adres w Reply-To i list masowy: nadawca bez zmian.
  assert.equal(clientSender({ from: "Jan <jan@wp.test>", replyTo: "inny@wp.test", own }), "Jan <jan@wp.test>");
  assert.equal(clientSender({ from: "Strona <biuro@salon.test>", replyTo: "", own }), "Strona <biuro@salon.test>");
  assert.equal(clientSender({ from: "Strona <biuro@salon.test>", replyTo: "biuro@salon.test", own }), "Strona <biuro@salon.test>");
  assert.equal(clientSender({ from: "Sklep <newsletter@sklep.test>", replyTo: "Sklep <kontakt@biuro-sklepu.test>", own, bulk: true }), "Sklep <newsletter@sklep.test>");
  assert.equal(clientSender({ from: "Sklep <no-reply@sklep.test>", replyTo: "kontakt@sklep.test", own }), "Sklep <no-reply@sklep.test>");
  assert.equal(clientSender({ from: "Serwis <no-reply@a.test>", replyTo: "no-reply@b.test", own }), "Serwis <no-reply@a.test>");
});

test("harmonogram i ekrany mówią o tym samym odstępie sprawdzania", async () => {
  const [scheduler, page, inboxScreen] = await Promise.all(["src/app/api/internal/social-scheduler/route.ts", "src/app/integrations/page.tsx", "src/app/inbox/settings.tsx"].map(read));
  assert.equal(MAIL_CHECK_MINUTES, 5);
  for (const source of [scheduler, page, inboxScreen]) assert.match(source, /MAIL_CHECK_MINUTES/);
  for (const source of [page, inboxScreen]) assert.doesNotMatch(source, /co 15 min/);
});

test("starsze rozmowy z Gmaila działają dalej tylko z tego samego konta", () => {
  const rows = [{ provider: "imap_mail", provider_account_name: "Gmail", provider_account_email: "salon@gmail.com", connection_status: "connected" }];
  assert.equal(gmailByPasswordWorks(rows, "Salon@gmail.com"), true);
  assert.equal(gmailByPasswordWorks(rows), true);
  assert.equal(gmailByPasswordWorks(rows, "inny@gmail.com"), false, "odpowiedź nie może wyjść z innego adresu niż ten, na który ktoś napisał");
  assert.equal(gmailByPasswordWorks([{ ...rows[0], connection_status: "reauthorization_required" }]), false);
  assert.equal(gmailByPasswordWorks([{ ...rows[0], provider_account_name: "WP" }]), false);
  assert.equal(gmailByPasswordWorks(null), false);
});

test("plan dnia nazywa Gmaila Gmailem i nie prosi o odnowienie, gdy działa już hasło aplikacji", () => {
  const now = new Date("2026-12-23T10:00:00Z");
  const old = { provider: "google_gmail", connection_status: "reauthorization_required", connected_at: "2026-12-01T10:00:00Z" };
  const steady = { provider: "imap_mail", provider_account_name: "Gmail", provider_account_email: "salon@gmail.com", connection_status: "connected" };
  assert.equal(buildTodayPlan({ now, integrations: [old], weeklyGoogle: true }).items.length, 1);
  assert.equal(buildTodayPlan({ now, integrations: [old, steady], weeklyGoogle: true }).items.length, 0);
  const rejected = buildTodayPlan({ now, integrations: [old, { ...steady, connection_status: "reauthorization_required" }] }).items, [item] = rejected;
  assert.equal(rejected.length, 1, "jedna skrzynka, jedna sprawa");
  assert.equal(item.title, "Połącz ponownie Gmail"); assert.equal(item.href, "/integrations#gmail"); assert.match(item.detail, /hasła aplikacji/);
  const [other] = buildTodayPlan({ now, integrations: [{ ...steady, provider_account_name: "WP", connection_status: "reauthorization_required" }] }).items;
  assert.equal(other.title, "Połącz ponownie pocztę"); assert.equal(other.href, "/integrations#inna-poczta");
});

test("połączenie na stałe zastępuje logowanie Google i przenosi ustawienia AI", async () => {
  const [route, google, gmail] = await Promise.all(["src/app/api/integrations/imap/route.ts", "src/app/api/integrations/google/disconnect/route.ts", "src/lib/integrations/gmail-server.ts"].map(read));
  assert.match(route, /if \(gmail\) await replaceGoogleConnection\(service, context\.actor\);/);
  assert.match(route, /inbox_channel_settings/);
  // Gmail i Kalendarz mają w Google jedną zgodę: rozłączenie jednego nie może wyłączyć drugiego.
  assert.match(google, /"google_gmail"\)\.eq\("connection_status", "connected"\)/);
  assert.match(gmail, /"google_calendar"\)\.eq\("connection_status", "connected"\)/);
});
