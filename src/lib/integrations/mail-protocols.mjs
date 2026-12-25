// Minimal IMAP (read) and SMTP (send) clients over TLS for mailboxes that
// have no OAuth API (Yahoo, WP, Onet, Interia, o2, iCloud, Zoho...). Only the
// handful of commands the inbox needs are implemented; every network step has
// a timeout and credentials never leave the server.
import tls from "node:tls";
import PostalMime from "postal-mime";
import { clientSender, MAX_SENDER, senderAddress } from "../inbox/automated.mjs";
import { cleanText, htmlToText, mailDate } from "../inbox/mail-text.mjs";
import { readableText } from "../inbox/readable.mjs";
import { GMAIL_LABEL } from "./mailbox.mjs";

export class MailProtocolError extends Error {
  constructor(code, message, outcome = "permanent") {
    super(message);
    this.name = "MailProtocolError";
    this.code = code;
    this.outcome = outcome;
    this.status = code === "auth_failed" ? 401 : 502;
  }
}

export const MAIL_PRESETS = Object.freeze({
  gmail: { label: GMAIL_LABEL, imapHost: "imap.gmail.com", imapPort: 993, smtpHost: "smtp.gmail.com", smtpPort: 465 },
  yahoo: { label: "Yahoo Mail", imapHost: "imap.mail.yahoo.com", imapPort: 993, smtpHost: "smtp.mail.yahoo.com", smtpPort: 465 },
  wp: { label: "WP Poczta", imapHost: "imap.wp.pl", imapPort: 993, smtpHost: "smtp.wp.pl", smtpPort: 465 },
  onet: { label: "Onet Poczta", imapHost: "imap.poczta.onet.pl", imapPort: 993, smtpHost: "smtp.poczta.onet.pl", smtpPort: 465 },
  interia: { label: "Interia", imapHost: "poczta.interia.pl", imapPort: 993, smtpHost: "poczta.interia.pl", smtpPort: 465 },
  o2: { label: "o2", imapHost: "poczta.o2.pl", imapPort: 993, smtpHost: "poczta.o2.pl", smtpPort: 465 },
  icloud: { label: "iCloud Mail", imapHost: "imap.mail.me.com", imapPort: 993, smtpHost: "smtp.mail.me.com", smtpPort: 587 },
  zoho: { label: "Zoho Mail", imapHost: "imap.zoho.eu", imapPort: 993, smtpHost: "smtp.zoho.eu", smtpPort: 465 },
  gmx: { label: "GMX", imapHost: "imap.gmx.com", imapPort: 993, smtpHost: "mail.gmx.com", smtpPort: 465 },
  custom: { label: "Inny serwer poczty", imapHost: "", imapPort: 993, smtpHost: "", smtpPort: 465 },
});

const HOST = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?:\.(?!-)[a-z0-9-]{1,63})+$/i;
const PRIVATE_HOST = /^(localhost|.*\.local|.*\.internal|\d+\.\d+\.\d+\.\d+|\[.*\])$/i;

/** Rejects hosts that could point the server at internal networks. */
export function validateMailHost(host, port) {
  const value = String(host || "").trim().toLowerCase();
  if (!HOST.test(value) || PRIVATE_HOST.test(value)) return false;
  return [465, 587, 993].includes(Number(port));
}

class Connection {
  constructor(socket, timeoutMs) {
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.waiters = [];
    this.error = null;
    this.timeoutMs = timeoutMs;
    socket.on("data", chunk => { this.buffer = Buffer.concat([this.buffer, chunk]); this.flush(); });
    socket.on("error", error => { this.error = error; this.flush(); });
    socket.on("close", () => { this.error ||= new Error("closed"); this.flush(); });
  }
  flush() { const waiters = this.waiters.splice(0); waiters.forEach(resolve => resolve()); }
  async wait() {
    if (this.error) throw new MailProtocolError("connection_lost", "Serwer poczty przerwał połączenie.", "retryable");
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new MailProtocolError("timeout", "Serwer poczty nie odpowiedział na czas.", "retryable")), this.timeoutMs);
      this.waiters.push(() => { clearTimeout(timer); resolve(); });
    });
  }
  async readLine() {
    for (;;) {
      const index = this.buffer.indexOf("\r\n");
      if (index >= 0) { const line = this.buffer.subarray(0, index).toString("utf8"); this.buffer = this.buffer.subarray(index + 2); return line; }
      await this.wait();
    }
  }
  async readBytes(count) {
    while (this.buffer.length < count) await this.wait();
    const bytes = this.buffer.subarray(0, count); this.buffer = this.buffer.subarray(count); return Buffer.from(bytes);
  }
  write(text) { this.socket.write(text); }
  close() { try { this.socket.end(); this.socket.destroy(); } catch { /* already closed */ } }
}

function openTls(host, port, timeoutMs, socket) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { reject(new MailProtocolError("timeout", "Nie udało się połączyć z serwerem poczty.", "retryable")); }, timeoutMs);
    const secure = tls.connect({ host, port, servername: host, socket, rejectUnauthorized: true }, () => { clearTimeout(timer); resolve(secure); });
    secure.once("error", () => { clearTimeout(timer); reject(new MailProtocolError("connect_failed", "Nie udało się bezpiecznie połączyć z serwerem poczty. Sprawdź adres serwera.", "retryable")); });
  });
}

/** Tekst w poleceniu IMAP. Koniec linii zacząłby nowe polecenie, więc znika. */
const quote = value => `"${String(value).replace(/[\r\n\0]/g, "").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** Google czasem prosi, żeby najpierw potwierdzić logowanie w przeglądarce. */
const WEB_LOGIN = /WEBALERT|web login|web browser/i;
const BAD_LOGIN = /AUTHENTICATIONFAILED|LOGIN|invalid|credentials|password/i;
function rejected(line) {
  if (WEB_LOGIN.test(line)) return new MailProtocolError("web_login_required", "Google prosi o potwierdzenie logowania w przeglądarce.");
  return BAD_LOGIN.test(line) ? new MailProtocolError("auth_failed", "Serwer odrzucił login lub hasło. Użyj hasła aplikacji, jeśli dostawca go wymaga.")
    : new MailProtocolError("command_failed", "Serwer poczty odrzucił polecenie.");
}

/** Runs one IMAP session: login, then the callback with a command helper. `connect` podmienia połączenie w testach. */
async function withImap({ host, port = 993, user, password, timeoutMs = 15000, connect = openTls }, work) {
  if (!validateMailHost(host, port)) throw new MailProtocolError("invalid_host", "Nieprawidłowy adres serwera IMAP.");
  const connection = new Connection(await connect(host, port, timeoutMs), timeoutMs);
  let counter = 0;
  async function command(text) {
    const tag = `a${++counter}`;
    connection.write(`${tag} ${text}\r\n`);
    const lines = []; const literals = [];
    for (;;) {
      let line = await connection.readLine();
      const literal = line.match(/\{(\d+)\}$/);
      if (literal) { literals.push(await connection.readBytes(Number(literal[1]))); line += await connection.readLine(); }
      if (line.startsWith(`${tag} `)) {
        const status = line.slice(tag.length + 1, tag.length + 3);
        if (status !== "OK") throw rejected(line);
        return { lines, literals };
      }
      lines.push(line);
    }
  }
  try {
    const greeting = await connection.readLine();
    if (!/^\* (OK|PREAUTH)/i.test(greeting)) throw new MailProtocolError("bad_greeting", "To nie wygląda na serwer IMAP.");
    if (!/^\* PREAUTH/i.test(greeting)) await command(`LOGIN ${quote(user)} ${quote(password)}`);
    const result = await work(command);
    try { await command("LOGOUT"); } catch { /* server may close first */ }
    return result;
  } finally { connection.close(); }
}

/** Verifies the credentials (used when the client connects a mailbox). */
export async function verifyImapLogin(config) {
  return withImap(config, async command => { await command("SELECT INBOX"); return true; });
}

/** Zwykły mail ma kilka części i najwyżej kilka tysięcy wierszy. Po tylu kończymy czytanie, bo z każdym następnym biblioteka zwalnia. */
const MAX_PARTS = 100, MAX_LINES = 10_000;

/** Tekst z miękkim łamaniem (format=flowed): wiersz zakończony spacją łączy się z następnym, oprócz kreski przed podpisem. */
const unfold = (text, delsp) => text.replace(/(?<!^--) \r?\n/gm, /^yes$/i.test(delsp) ? "" : " ").replace(/^ /gm, "");

/**
 * Biblioteka sama zamienia HTML na tekst i czyta wszystkich adresatów, ale przy złośliwym mailu trwa to kilkanaście sekund
 * i zatrzymuje pocztę firmy. Bierzemy więc same części tekstowe i zamieniamy je po swojemu, a nagłówki skracamy.
 * Załączników i maili załączonych do maila nie czytamy.
 */
class IncomingMail extends PostalMime {
  parts = 0;
  lines = 0;
  async processLine(line, isFinal) {
    const current = this.currentNode;
    await super.processLine(line, isFinal);
    this.lines++;
    if (this.currentNode !== current) this.parts++;
    if (isFinal || (this.lines < MAX_LINES && this.parts < MAX_PARTS)) return;
    this.readPos = this.av.length;
    await this.finalize();
  }
  async processNodeTree() {
    const texts = [];
    const walk = (node, group) => {
      if (this.isInlineTextNode(node)) {
        const { value, params } = node.contentType.parsed, type = value === "text/html" ? "html" : "plain", flowed = /^flowed$/i.test(params.format);
        const entry = group || {};
        if (!group) texts.push(entry);
        params.format = "";
        const text = node.getTextContent();
        entry[type] = [entry[type], flowed ? unfold(text, params.delsp) : text].filter(Boolean).join("\n");
      }
      if (node.contentType.multipart === "alternative" && !group) { group = {}; texts.push(group); }
      for (const child of node.childNodes) walk(child, group);
    };
    walk(this.root, null);
    this.textContent = { plain: texts.map(({ plain, html }) => plain || htmlToText(html)).filter(Boolean).join("\n") };
    for (const header of this.root.headers) header.value = String(header.value || "").slice(0, 2000);
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const foundUids = search => search.lines.flatMap(line => line.startsWith("* SEARCH") ? line.slice(8).trim().split(/\s+/).filter(Boolean) : []).map(Number).filter(Number.isFinite).sort((a, b) => b - a);

/**
 * Nowe maile ze skrzynki odbiorczej, od najnowszego, jako zwykły tekst.
 * `pick` dostaje identyfikatory z ostatnich dni i zwraca te, których jeszcze nie mamy. Treść pobieramy tylko
 * dla nich (najwyżej `maxFetch`), więc reszta poczeka na następne sprawdzenie, a nie zginie.
 * W Gmailu pomijamy oferty i społeczności, a identyfikator jest ten sam co w Gmail API.
 */
export async function listImapMessages(config, { sinceDays = 7, limit = 15, gmail = false, maxFetch = limit, pick } = {}) {
  return withImap(config, async command => {
    const selected = await command("SELECT INBOX");
    const validity = selected.lines.map(line => line.match(/UIDVALIDITY (\d+)/i)?.[1]).find(Boolean) || "0";
    const since = new Date(Date.now() - sinceDays * 86400000);
    const search = await command(gmail ? `UID SEARCH X-GM-RAW ${quote(`in:inbox -category:promotions -category:social newer_than:${sinceDays}d`)}`
      : `UID SEARCH SINCE ${since.getUTCDate()}-${MONTHS[since.getUTCMonth()]}-${since.getUTCFullYear()}`);
    let entries = foundUids(search).slice(0, limit).map(uid => ({ uid, id: `${validity}:${uid}`, gmailId: "" }));
    if (gmail && entries.length) {
      const { lines } = await command(`UID FETCH ${entries.map(entry => entry.uid).join(",")} (UID X-GM-MSGID)`);
      const byUid = new Map(lines.map(line => [Number(line.match(/\bUID (\d+)/)?.[1]), line.match(/X-GM-MSGID (\d+)/)?.[1]]));
      entries = entries.map(entry => { const gmailId = byUid.get(entry.uid) ? BigInt(byUid.get(entry.uid)).toString(16) : ""; return gmailId ? { ...entry, id: `gm:${gmailId}`, gmailId } : entry; });
    }
    const messages = [];
    for (const { uid, id } of (pick ? await pick(entries) : entries).slice(0, maxFetch)) {
      const fetched = await command(`UID FETCH ${uid} (BODY.PEEK[]<0.200000>)`);
      const raw = fetched.literals[0];
      if (!raw) continue;
      // Jeden mail, którego nie da się odczytać, nie może zatrzymać pozostałych.
      const parsed = await new IncomingMail().parse(raw).catch(() => { console.error("Unreadable mail skipped"); return null; });
      if (!parsed?.from?.address) continue;
      const named = person => person?.address ? (person.name ? `${person.name} <${person.address}>` : person.address) : "";
      const header = key => (parsed.headers || []).find(item => item.key === key)?.value || "";
      const from = cleanText(clientSender({ from: named(parsed.from), replyTo: named(parsed.replyTo?.[0]), own: config.user,
        bulk: Boolean(header("list-unsubscribe") || header("list-id") || /bulk|list|junk/i.test(header("precedence"))) }), MAX_SENDER);
      messages.push({
        id,
        messageId: cleanText(parsed.messageId, 500),
        references: cleanText(parsed.references, 2000),
        from,
        fromAddress: senderAddress(from),
        subject: cleanText(parsed.subject || "(bez tematu)", 500),
        date: mailDate(parsed.date),
        body: cleanText(readableText(parsed.text), 20000),
        autoSubmitted: Boolean(header("auto-submitted")) && !/^no$/i.test(header("auto-submitted")),
      });
    }
    return messages;
  });
}

/** Nagłówki maila z Gmaila potrzebne, żeby odpowiedź trafiła do tego samego wątku. null = nie ma go już w skrzynce odbiorczej. */
export async function findGmailThread(config, gmailId) {
  if (!/^[0-9a-f]{1,16}$/i.test(String(gmailId || ""))) return null;
  return withImap(config, async command => {
    await command("SELECT INBOX");
    const [uid] = foundUids(await command(`UID SEARCH X-GM-MSGID ${BigInt(`0x${gmailId}`)}`));
    if (!uid) return null;
    const { literals } = await command(`UID FETCH ${uid} (BODY.PEEK[HEADER.FIELDS (MESSAGE-ID REFERENCES)])`);
    if (!literals[0]) return null;
    const parsed = await PostalMime.parse(literals[0]);
    return parsed.messageId ? { messageId: String(parsed.messageId).slice(0, 500), references: String(parsed.references || "").slice(0, 2000) } : null;
  });
}

async function smtpReply(connection) {
  let line; const lines = [];
  do { line = await connection.readLine(); lines.push(line); } while (/^\d{3}-/.test(line));
  return { code: Number(line.slice(0, 3)), lines };
}

const PLAIN = /^[\x20-\x7e]*$/;
const safeHeader = value => String(value || "").replace(/[\r\n]+/g, " ").trim();
/** Tekst nagłówka: polskie litery kodujemy kawałkami po najwyżej 75 znaków, każdy w osobnej linii (RFC 2047). */
function encodeHeader(value) {
  if (PLAIN.test(value)) return value;
  const words = []; let part = "";
  for (const letter of value) {
    if (Buffer.byteLength(part + letter, "utf8") > 42) { words.push(part); part = ""; }
    part += letter;
  }
  return [...words, part].map(word => `=?UTF-8?B?${Buffer.from(word, "utf8").toString("base64")}?=`).join("\r\n ");
}
/** Nadawca z nazwą firmy: klient widzi „Salon Ania”, a nie sam adres. */
function senderHeader(name, address) {
  const label = safeHeader(name).slice(0, 120);
  if (!label) return address;
  return PLAIN.test(label) ? `${quote(label)} <${address}>` : `${encodeHeader(label)}\r\n <${address}>`;
}

/** Łączy się z serwerem wychodzącym i loguje: TLS na 465, STARTTLS na 587. */
async function openSmtp({ host, port = 465, user, password, timeoutMs = 20000, connect = openTls }) {
  if (!validateMailHost(host, port)) throw new MailProtocolError("invalid_host", "Nieprawidłowy adres serwera SMTP.");
  let connection;
  if (Number(port) === 587) {
    const net = await import("node:net");
    const plain = net.connect({ host, port: 587 });
    const pre = new Connection(plain, timeoutMs);
    if ((await smtpReply(pre)).code !== 220) throw new MailProtocolError("bad_greeting", "Serwer SMTP nie przyjął połączenia.", "retryable");
    pre.write("EHLO asystent-ai\r\n"); await smtpReply(pre);
    pre.write("STARTTLS\r\n");
    if ((await smtpReply(pre)).code !== 220) throw new MailProtocolError("starttls_failed", "Serwer SMTP nie obsługuje szyfrowania STARTTLS.");
    plain.removeAllListeners("data");
    connection = new Connection(await openTls(host, 587, timeoutMs, plain), timeoutMs);
  } else {
    connection = new Connection(await connect(host, port, timeoutMs), timeoutMs);
    if ((await smtpReply(connection)).code !== 220) { connection.close(); throw new MailProtocolError("bad_greeting", "Serwer SMTP nie przyjął połączenia.", "retryable"); }
  }
  const step = async (text, expected, code = "command_failed", message = "Serwer SMTP odrzucił wysyłkę.") => {
    connection.write(`${text}\r\n`);
    const reply = await smtpReply(connection);
    if (!expected.includes(reply.code)) throw new MailProtocolError(code, message, code === "data_unknown" ? "unknown" : "permanent");
    return reply;
  };
  try {
    await step("EHLO asystent-ai", [250]);
    await step(`AUTH PLAIN ${Buffer.from(`\u0000${user}\u0000${password}`, "utf8").toString("base64")}`, [235], "auth_failed", "Serwer SMTP odrzucił login lub hasło.");
    return { connection, step };
  } catch (error) { connection.close(); throw error; }
}

/** Sprawdza wysyłanie bez wysyłania: samo logowanie do serwera wychodzącego. */
export async function verifySmtpLogin(config) {
  const { connection } = await openSmtp(config);
  try { connection.write("QUIT\r\n"); } catch { /* ignore */ } finally { connection.close(); }
  return true;
}

/** Sends a plain-text reply through SMTP (implicit TLS on 465, STARTTLS on 587). */
export async function sendSmtpReply({ from, fromName = "", ...config }, { to, subject, inReplyTo, references, body, fresh = false }) {
  if (!/^[^\s@<>]+@[^\s@<>]+$/.test(to || "")) throw new MailProtocolError("invalid_recipient", "Nieprawidłowy adres odbiorcy.");
  const { connection, step } = await openSmtp(config);
  try {
    await step(`MAIL FROM:<${from}>`, [250]);
    await step(`RCPT TO:<${to}>`, [250, 251]);
    await step("DATA", [354]);
    const domain = String(from).split("@")[1] || "asystent.local";
    const headers = [
      `From: ${senderHeader(fromName, safeHeader(from))}`, `To: ${safeHeader(to)}`, `Subject: ${encodeHeader(safeHeader(fresh || /^re:/i.test(subject || "") ? subject || "" : `Re: ${subject || ""}`))}`,
      `Date: ${new Date().toUTCString()}`, `Message-ID: <${crypto.randomUUID()}@${domain}>`,
      ...(inReplyTo ? [`In-Reply-To: ${safeHeader(inReplyTo)}`, `References: ${safeHeader(`${references || ""} ${inReplyTo}`).split(/\s+/).join("\r\n ")}`] : []),
      "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64",
    ];
    const encodedBody = Buffer.from(body, "utf8").toString("base64").replace(/.{1,76}/g, "$&\r\n");
    await step(`${headers.join("\r\n")}\r\n\r\n${encodedBody}.`, [250], "data_unknown", "Serwer SMTP nie potwierdził wysyłki.");
    try { connection.write("QUIT\r\n"); } catch { /* ignore */ }
    return { sent: true };
  } finally { connection.close(); }
}
