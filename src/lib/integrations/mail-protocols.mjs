// Minimal IMAP (read) and SMTP (send) clients over TLS for mailboxes that
// have no OAuth API (Yahoo, WP, Onet, Interia, o2, iCloud, Zoho...). Only the
// handful of commands the inbox needs are implemented; every network step has
// a timeout and credentials never leave the server.
import tls from "node:tls";
import PostalMime, { addressParser } from "postal-mime";
import { clientSender, MAX_SENDER, senderAddress } from "../inbox/automated.mjs";
import { cleanText, htmlToText, mailDate } from "../inbox/mail-text.mjs";
import { readableText } from "../inbox/readable.mjs";
import { hostReach, isPublicName } from "../net/public-address.mjs";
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

/** Rejects hosts that could point the server at internal networks. */
export function validateMailHost(host, port) {
  return isPublicName(String(host || "").trim()) && [465, 587, 993].includes(Number(port));
}

const KNOWN_HOSTS = new Set(Object.values(MAIL_PRESETS).flatMap(preset => [preset.imapHost, preset.smtpHost]));
/** Adres serwera wpisany przez firmę może wyglądać zwyczajnie, a prowadzić do sieci wewnętrznej. Serwerów z naszej listy nie sprawdzamy. */
export async function requirePublicMailHost(host, reachOf = hostReach) {
  if (KNOWN_HOSTS.has(host)) return;
  const reach = await reachOf(host);
  if (reach === "private") throw new MailProtocolError("invalid_host", "Ten adres prowadzi do sieci wewnętrznej, a nie do serwera poczty w internecie.");
  if (reach !== "public") throw new MailProtocolError("connect_failed", "Nie udało się znaleźć serwera poczty. Sprawdź jego adres.", "retryable");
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

const openPublic = async (host, port, timeoutMs) => { await requirePublicMailHost(host); return openTls(host, port, timeoutMs); };

/** Tekst w poleceniu IMAP. Koniec linii zacząłby nowe polecenie, więc znika. */
const quote = value => `"${String(value).replace(/[\r\n\0]/g, "").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** Google czasem prosi, żeby najpierw potwierdzić logowanie w przeglądarce. */
const WEB_LOGIN = /WEBALERT|web login|web browser/i;
const BAD_LOGIN = /AUTHENTICATIONFAILED|LOGIN|invalid|credentials|password/i;
/** `login`: odpowiedź na logowanie. Odmowa innego polecenia („NO Invalid mailbox”) nie znaczy, że hasło jest złe. */
function rejected(line, login = true) {
  if (login && WEB_LOGIN.test(line)) return new MailProtocolError("web_login_required", "Google prosi o potwierdzenie logowania w przeglądarce.");
  return (login ? BAD_LOGIN : /AUTHENTICATIONFAILED/i).test(line) ? new MailProtocolError("auth_failed", "Serwer odrzucił login lub hasło. Użyj hasła aplikacji, jeśli dostawca go wymaga.")
    : new MailProtocolError("command_failed", "Serwer poczty odrzucił polecenie.");
}

/** Runs one IMAP session: login, then the callback with a command helper. `connect` podmienia połączenie w testach. */
async function withImap({ host, port = 993, user, password, timeoutMs = 15000, connect = openPublic }, work) {
  if (!validateMailHost(host, port)) throw new MailProtocolError("invalid_host", "Nieprawidłowy adres serwera IMAP.");
  const connection = new Connection(await connect(host, port, timeoutMs), timeoutMs);
  let counter = 0;
  async function command(text) {
    const tag = `a${++counter}`;
    connection.write(`${tag} ${text}\r\n`);
    const lines = [], literals = [], items = [];
    for (;;) {
      let line = await connection.readLine(), literal = null;
      const size = line.match(/\{(\d+)\}$/);
      if (size) { literal = await connection.readBytes(Number(size[1])); literals.push(literal); line += await connection.readLine(); }
      if (line.startsWith(`${tag} `)) {
        const status = line.slice(tag.length + 1, tag.length + 3);
        if (status !== "OK") throw rejected(line, text.startsWith("LOGIN "));
        return { lines, literals, items };
      }
      lines.push(line);
      items.push({ line, literal });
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

const named = person => person?.address ? (person.name ? `${person.name} <${person.address}>` : person.address) : "";
const isBulk = header => Boolean(header("list-unsubscribe") || header("list-id") || /bulk|list|junk/i.test(header("precedence")));
const isAutomatic = header => Boolean(header("auto-submitted")) && !/^no\b/i.test(header("auto-submitted").trim());

const sinceDate = days => { const since = new Date(Date.now() - days * 86400000); return `SINCE ${since.getUTCDate()}-${MONTHS[since.getUTCMonth()]}-${since.getUTCFullYear()}`; };
/** Numery maili w jednym poleceniu: „1:3,7”. Pełna lista kilkuset numerów nie zmieściłaby się na niektórych serwerach. */
function uidSet(uids) {
  const parts = [];
  for (const uid of [...uids].sort((a, b) => a - b)) {
    const last = parts.at(-1);
    if (last && last[1] === uid - 1) last[1] = uid; else parts.push([uid, uid]);
  }
  return parts.map(([from, to]) => from === to ? String(from) : `${from}:${to}`).join(",");
}

/** Otwiera skrzynkę odbiorczą i szuka maili z ostatnich dni, od najnowszego. W Gmailu bez ofert i społeczności. */
async function openInbox(command, { sinceDays, gmail }) {
  const selected = await command("SELECT INBOX");
  const validity = selected.lines.map(line => line.match(/UIDVALIDITY (\d+)/i)?.[1]).find(Boolean) || "0";
  const uids = foundUids(await command(gmail ? `UID SEARCH X-GM-RAW ${quote(`in:inbox -category:promotions -category:social newer_than:${sinceDays}d`)}` : `UID SEARCH ${sinceDate(sinceDays)}`));
  return { validity, uids };
}

/** Treść jednego maila jako zwykły tekst. null: nie da się go odczytać i nie może zatrzymać pozostałych. */
async function readMessage(command, { uid, id }, own) {
  const raw = (await command(`UID FETCH ${uid} (BODY.PEEK[]<0.200000>)`)).literals[0];
  if (!raw) return null;
  const parsed = await new IncomingMail().parse(raw).catch(() => { console.error("Unreadable mail skipped"); return null; });
  if (!parsed?.from?.address) return null;
  const header = key => (parsed.headers || []).find(item => item.key === key)?.value || "";
  const from = cleanText(clientSender({ from: named(parsed.from), replyTo: named(parsed.replyTo?.[0]), own, bulk: isBulk(header) }), MAX_SENDER);
  return {
    id,
    messageId: cleanText(parsed.messageId, 500),
    references: cleanText(parsed.references, 2000),
    from,
    fromAddress: senderAddress(from),
    subject: cleanText(parsed.subject || "(bez tematu)", 500),
    date: mailDate(parsed.date),
    body: cleanText(readableText(parsed.text), 20000),
    autoSubmitted: isAutomatic(header),
  };
}

const gmailHex = value => value ? BigInt(value).toString(16) : "";
/** Identyfikator, pod którym zapisujemy maila. W Gmailu jest ten sam co w Gmail API. */
const entryId = (validity, uid, gmailId) => gmailId ? `gm:${gmailId}` : `${validity}:${uid}`;

/** Kiedy serwer przyjął maila: „03-Dec-2026 10:15:00 +0100”. Data z nagłówka to zegar nadawcy, więc bywa zła. */
function arrivedAt(line) {
  const [, day, month, year, hour, minute, second, sign, zoneHour, zoneMinute] = line.match(/INTERNALDATE "\s*(\d+)-(\w{3})-(\d{4}) (\d+):(\d+):(\d+) ([+-])(\d{2})(\d{2})"/i) || [];
  const index = month ? MONTHS.findIndex(name => name.toLowerCase() === month.toLowerCase()) : -1;
  if (index < 0) return null;
  const shift = (Number(zoneHour) * 60 + Number(zoneMinute)) * (sign === "-" ? -1 : 1);
  const at = Date.UTC(Number(year), index, Number(day), Number(hour), Number(minute) - shift, Number(second));
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

/** Same nagłówki wielu maili jednym poleceniem, bez treści i bez tematów. Każdy ucinamy do `max` znaków: cudzy mail może mieć nagłówek na megabajt. */
async function readHeaders(command, uids, fields, gmail, max = 2000) {
  if (!uids.length) return [];
  const { items } = await command(`UID FETCH ${uidSet(uids)} (UID FLAGS INTERNALDATE${gmail ? " X-GM-MSGID X-GM-THRID" : ""} BODY.PEEK[HEADER.FIELDS (${fields})])`);
  return items.flatMap(({ line, literal }) => {
    const uid = Number(line.match(/\bUID (\d+)/)?.[1]);
    if (!literal || !uid) return [];
    const values = new Map();
    for (const row of literal.subarray(0, max * 8).toString("utf8").replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
      const colon = row.indexOf(":"), key = row.slice(0, colon).trim().toLowerCase();
      if (colon > 0 && !values.has(key)) values.set(key, row.slice(colon + 1, colon + 1 + max).trim());
    }
    return [{ uid, header: key => values.get(key) || "", at: arrivedAt(line), answered: /\\Answered\b/i.test(line),
      gmailId: gmailHex(line.match(/X-GM-MSGID (\d+)/)?.[1]), thread: gmailHex(line.match(/X-GM-THRID (\d+)/)?.[1]) }];
  });
}

/** Nazwa folderu w IMAP to zmodyfikowany UTF-7: „Wys&AUI-ane” to „Wysłane”. */
export function folderName(raw) {
  return String(raw || "").replace(/&([A-Za-z0-9+,]*)-/g, (_, code) => {
    if (!code) return "&";
    const bytes = Buffer.from(code.replace(/,/g, "/"), "base64");
    return Buffer.from(bytes.subarray(0, bytes.length - bytes.length % 2)).swap16().toString("utf16le");
  });
}
const SENT_NAME = /^(sent|sent (items|mail|messages)|wysłane|(elementy|wiadomości) wysłane|poczta wysłana)$/i;
/** Najwyżej tyle folderów z wysłanymi czytamy. Telefon, program pocztowy i strona poczty często mają osobne. */
const MAX_SENT_FOLDERS = 3;

/** Foldery z wysłanymi: te, które tak oznaczył serwer, a potem te o takiej nazwie. Gmail z ukrytymi „Wysłanymi” ma je we „Wszystkich”. */
async function sentFolders(command, gmail) {
  const { items } = await command('LIST "" "*"');
  const folders = items.flatMap(({ line, literal }) => {
    const found = line.match(/^\* LIST \(([^)]*)\) (?:"((?:[^"\\]|\\.)*)"|NIL) (.*)$/i);
    if (!found || /\\(noselect|nonexistent)/i.test(found[1])) return [];
    const separator = (found[2] || "").replace(/\\(.)/g, "$1");
    const raw = literal ? literal.toString("utf8") : found[3].startsWith('"') ? found[3].slice(1, -1).replace(/\\(.)/g, "$1") : found[3];
    return [{ raw, marked: /\\sent\b/i.test(found[1]), all: /\\all\b/i.test(found[1]), name: folderName(separator ? raw.split(separator).pop() : raw) }];
  });
  const marked = folders.filter(folder => folder.marked);
  if (gmail) return marked.length ? marked.slice(0, 1) : folders.filter(folder => folder.all).slice(0, 1);
  return [...marked, ...folders.filter(folder => !folder.marked && SENT_NAME.test(folder.name))].slice(0, MAX_SENT_FOLDERS);
}

/**
 * Do kogo i kiedy ktoś z firmy pisał, także z telefonu. Bez treści i tematów. Pomijamy to, co aplikacja wysłała sama (przypomnienia, automat).
 * null: na tej skrzynce nie ma folderu z wysłanymi, więc nie wiemy, komu odpisano.
 */
async function readSent(command, { sinceDays, limit, gmail, to = "" }) {
  const folders = await sentFolders(command, gmail);
  if (!folders.length) return null;
  const sent = [];
  let truncatedAt = null, opened = 0;
  for (const folder of folders) {
    let uids, rows;
    try {
      await command(`EXAMINE ${quote(folder.raw)}`);
      uids = foundUids(await command(gmail ? `UID SEARCH X-GM-RAW ${quote(`in:sent newer_than:${sinceDays}d${to ? ` to:${to}` : ""}`)}` : `UID SEARCH ${sinceDate(sinceDays)}${to ? ` TO ${quote(to)}` : ""}`));
      rows = await readHeaders(command, uids.slice(0, limit), "TO CC BCC IN-REPLY-TO REFERENCES AUTO-SUBMITTED", gmail, 20_000);
    } catch (error) {
      // Serwer nie chce pokazać tego folderu, ale mówi dalej: sprawdzamy pozostałe.
      if (error?.code === "command_failed") continue;
      throw error;
    }
    opened++;
    // Ucięta lista sięga krócej niż `sinceDays`: od tego dnia w tył nie wiemy, komu odpisano.
    if (uids.length > limit) { const oldest = rows.map(row => row.at).filter(Boolean).sort()[0]; if (oldest && (!truncatedAt || oldest > truncatedAt)) truncatedAt = oldest; }
    for (const row of rows) if (!isAutomatic(row.header)) sent.push({
      at: row.at, thread: row.thread,
      to: [...new Set(addressParser([row.header("to"), row.header("cc"), row.header("bcc")].filter(Boolean).join(", "), { flatten: true }).map(person => senderAddress(person.address)).filter(Boolean))],
      references: [...new Set(`${row.header("references")} ${row.header("in-reply-to")}`.match(/<[^<>\s]+>/g) || [])],
    });
  }
  return opened ? { sent, truncatedAt } : null;
}

const SENDER_FIELDS = "FROM REPLY-TO LIST-UNSUBSCRIBE LIST-ID PRECEDENCE";
const person = value => named(addressParser(value, { flatten: true })[0]);
/** Kto napisał, z samych nagłówków. Ta sama zasada co przy pełnym mailu: formularz ze strony ma adres klienta w Reply-To. */
const headerSender = (header, own) => cleanText(clientSender({ from: cleanText(person(header("from")), MAX_SENDER), replyTo: person(header("reply-to")), own, bulk: isBulk(header) }), MAX_SENDER);

/**
 * Nowe maile ze skrzynki odbiorczej, od najnowszego, jako zwykły tekst.
 * `pick` dostaje identyfikatory z ostatnich dni i zwraca te, których jeszcze nie mamy. Treść pobieramy tylko
 * dla nich (najwyżej `maxFetch`), więc reszta poczeka na następne sprawdzenie, a nie zginie.
 * W Gmailu pomijamy oferty i społeczności, a identyfikator jest ten sam co w Gmail API.
 * `last(nadawca)`: maile, które mogą poczekać. Gdy nowych jest więcej niż miejsca, idą na koniec, żeby nie zasłaniały maili od klientów.
 * `sentDays`: w tym samym połączeniu sprawdza też, komu w tylu ostatnich dniach ktoś odpisał poza aplikacją.
 */
export async function readImapMailbox(config, { sinceDays = 7, limit = 15, gmail = false, maxFetch = limit, pick, last, sentDays = 0 } = {}) {
  return withImap(config, async command => {
    const { validity, uids } = await openInbox(command, { sinceDays, gmail });
    let entries = uids.slice(0, limit).map(uid => ({ uid, id: entryId(validity, uid, ""), gmailId: "" }));
    if (gmail && entries.length) {
      const { lines } = await command(`UID FETCH ${entries.map(entry => entry.uid).join(",")} (UID X-GM-MSGID)`);
      const byUid = new Map(lines.map(line => [Number(line.match(/\bUID (\d+)/)?.[1]), gmailHex(line.match(/X-GM-MSGID (\d+)/)?.[1])]));
      entries = entries.map(entry => { const gmailId = byUid.get(entry.uid) || ""; return { ...entry, id: entryId(validity, entry.uid, gmailId), gmailId }; });
    }
    const messages = [];
    let waiting = pick ? await pick(entries) : entries;
    if (last && waiting.length > maxFetch) {
      const rows = await readHeaders(command, waiting.map(entry => entry.uid), SENDER_FIELDS, false);
      const later = new Set(rows.filter(row => last(headerSender(row.header, config.user))).map(row => row.uid));
      waiting = [...waiting.filter(entry => !later.has(entry.uid)), ...waiting.filter(entry => later.has(entry.uid))];
    }
    for (const entry of waiting.slice(0, maxFetch)) {
      const message = await readMessage(command, entry, config.user);
      if (message) messages.push(message);
    }
    // „Wysłane” to dodatek: gdy serwer ich odmówi albo się zatnie, nowe maile i tak zapisujemy.
    const sent = sentDays ? await readSent(command, { sinceDays: sentDays, limit: 200, gmail }).catch(() => null) : null;
    return { messages, sent: sent?.sent || null };
  });
}

export const listImapMessages = async (config, options) => (await readImapMailbox(config, { ...options, sentDays: 0 })).messages;

/**
 * Przegląd skrzynki z ostatnich dni: kto napisał i komu już odpisano. Tylko nagłówki, bez treści i tematów.
 * `since`: od kiedy przegląd jest pełny (przy bardzo dużej skrzynce krócej niż `sinceDays`), albo null, gdy objął wszystko.
 */
export async function scanImapMailbox(config, { sinceDays = 30, limit = 500, gmail = false } = {}) {
  return withImap(config, async command => {
    const { validity, uids } = await openInbox(command, { sinceDays, gmail });
    const rows = await readHeaders(command, uids.slice(0, limit), "FROM REPLY-TO MESSAGE-ID LIST-UNSUBSCRIBE LIST-ID PRECEDENCE AUTO-SUBMITTED", gmail);
    const inbox = rows.map(({ uid, header, at, answered, gmailId, thread }) => {
      const entry = { uid, id: entryId(validity, uid, gmailId), gmailId, thread, at, from: "", messageId: cleanText(header("message-id"), 500), machine: true, answered };
      if (isBulk(header)) return entry;
      const sender = cleanText(person(header("from")), MAX_SENDER), from = headerSender(header, config.user);
      // Formularz ze strony bywa oznaczony jako mail automatyczny, choć w środku pisze klient.
      return { ...entry, from, machine: isAutomatic(header) && from === sender };
    });
    const sent = await readSent(command, { sinceDays, limit, gmail });
    const oldest = uids.length > limit ? inbox.map(entry => entry.at).filter(Boolean).sort()[0] || null : null;
    return { inbox, sent: sent?.sent || null, since: [oldest, sent?.truncatedAt].filter(Boolean).sort().pop() || null };
  });
}

/** Treść wskazanych maili ze skrzynki odbiorczej. Czego już tam nie ma, tego nie zwraca. */
export async function fetchImapMessages(config, ids, { gmail = false } = {}) {
  return withImap(config, async command => {
    const selected = await command("SELECT INBOX");
    const validity = selected.lines.map(line => line.match(/UIDVALIDITY (\d+)/i)?.[1]).find(Boolean) || "0";
    const messages = [];
    for (const id of ids) {
      const [scope, key] = String(id).split(":");
      let uid = 0;
      if (gmail && scope === "gm" && /^[0-9a-f]{1,16}$/i.test(key || "")) [uid = 0] = foundUids(await command(`UID SEARCH X-GM-MSGID ${BigInt(`0x${key}`)}`));
      else if (scope === validity && /^\d{1,10}$/.test(key || "")) uid = Number(key);
      const message = uid ? await readMessage(command, { uid, id }, config.user) : null;
      if (message) messages.push(message);
    }
    return messages;
  });
}

/** Maile, które ktoś z firmy wysłał na ten adres w ostatnich dniach. null: nie da się tego sprawdzić. */
export async function findSentTo(config, address, { sinceDays = 3, gmail = false } = {}) {
  if (!senderAddress(address) || senderAddress(address) !== String(address).trim().toLowerCase()) return null;
  return withImap(config, async command => (await readSent(command, { sinceDays, limit: 30, gmail, to: address }))?.sent || null);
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

/** Jawna odmowa serwera: mail na pewno nie wyszedł. Kody 4xx to przeszkoda chwilowa, więc można spróbować ponownie. */
const refused = (code, reply, message) => new MailProtocolError(code, message, reply.code >= 400 && reply.code < 500 ? "retryable" : "permanent");

/** Zwykłe połączenie na porcie 587 przechodzi na szyfrowane. Nieudane zamykamy od razu. */
async function startTls(host, timeoutMs) {
  await requirePublicMailHost(host);
  const net = await import("node:net"), plain = net.connect({ host, port: 587 }), pre = new Connection(plain, timeoutMs);
  try {
    if ((await smtpReply(pre)).code !== 220) throw new MailProtocolError("bad_greeting", "Serwer SMTP nie przyjął połączenia.", "retryable");
    pre.write("EHLO asystent-ai\r\n"); await smtpReply(pre);
    pre.write("STARTTLS\r\n");
    if ((await smtpReply(pre)).code !== 220) throw new MailProtocolError("starttls_failed", "Serwer SMTP nie obsługuje szyfrowania STARTTLS.");
    plain.removeAllListeners("data");
    return await openTls(host, 587, timeoutMs, plain);
  } catch (error) { pre.close(); throw error; }
}

/** Łączy się z serwerem wychodzącym i loguje: TLS na 465, STARTTLS na 587. */
async function openSmtp({ host, port = 465, user, password, timeoutMs = 20000, connect = openPublic }) {
  if (!validateMailHost(host, port)) throw new MailProtocolError("invalid_host", "Nieprawidłowy adres serwera SMTP.");
  let connection;
  if (Number(port) === 587) {
    connection = new Connection(await startTls(host, timeoutMs), timeoutMs);
  } else {
    connection = new Connection(await connect(host, port, timeoutMs), timeoutMs);
    if ((await smtpReply(connection)).code !== 220) { connection.close(); throw new MailProtocolError("bad_greeting", "Serwer SMTP nie przyjął połączenia.", "retryable"); }
  }
  const step = async (text, expected, code = "command_failed", message = "Serwer SMTP odrzucił wysyłkę.") => {
    connection.write(`${text}\r\n`);
    const reply = await smtpReply(connection);
    if (!expected.includes(reply.code)) throw refused(code, reply, message);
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

/**
 * Wysyła treść maila. Od tej chwili brak odpowiedzi nie znaczy, że mail nie wyszedł: serwer mógł go przyjąć i zamilknąć.
 * Dlatego cisza i odpowiedź nie do odczytania dają "unknown", którego nikt nie ponawia, a tylko jawna odmowa mówi, że mail nie wyszedł.
 */
async function deliver(connection, content) {
  const reply = await (async () => { connection.write(`${content}\r\n`); return smtpReply(connection); })().catch(() => null);
  if (reply?.code === 250) return;
  if (reply?.code >= 400 && reply.code < 600) throw refused("message_refused", reply, "Serwer SMTP odrzucił wiadomość.");
  throw new MailProtocolError("send_not_confirmed", "Serwer SMTP nie potwierdził wysyłki.", "unknown");
}

/** Sends a plain-text reply through SMTP (implicit TLS on 465, STARTTLS on 587). */
export async function sendSmtpReply({ from, fromName = "", ...config }, { to, subject, inReplyTo, references, body, fresh = false, auto = "" }) {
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
      ...(auto ? [`Auto-Submitted: ${auto === "reply" ? "auto-replied" : "auto-generated"}`] : []),
      "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64",
    ];
    const encodedBody = Buffer.from(body, "utf8").toString("base64").replace(/.{1,76}/g, "$&\r\n");
    await deliver(connection, `${headers.join("\r\n")}\r\n\r\n${encodedBody}.`);
    try { connection.write("QUIT\r\n"); } catch { /* ignore */ }
    return { sent: true };
  } finally { connection.close(); }
}
