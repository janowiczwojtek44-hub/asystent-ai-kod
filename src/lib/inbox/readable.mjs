// Treść wiadomości taka, jaką da się przeczytać: bez kodu HTML, obrazków zapisanych jako tekst i niewidocznych znaków,
// a cytowana korespondencja osobno. Używają tego ekran Skrzynki, AI i zapis nowej poczty.
import { cleanText, decodeEntities, htmlToText } from "./mail-text.mjs";

const MAX = 40_000;
/** Znacznik HTML w treści, która miała być zwykłym tekstem. Adres „<anna@example.com>” znacznikiem nie jest. */
const TAG = /<\/?(?:!doctype|html|head|body|style|table|tbody|tr|td|div|span|p|br|img|a|b|strong|em|i|u|ul|ol|li|h[1-6]|font|center)(?:\s[^<>]|\s*\/?>)/i;
const TAGS = new RegExp(TAG.source, "gi");
/** Znaki, których nie widać, a które psują odstępy i wyszukiwanie. Łącznik emoji zostaje tylko między emoji. */
const INVISIBLE = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFC]|(?<![\p{Extended_Pictographic}\uFE0F\u{1F3FB}-\u{1F3FF}])\u200D/gu;
const DATA_URI = /data:[a-z]{1,20}\/[a-z0-9.+-]{1,60};base64,[a-z0-9+/=]*/gi;
/** Ciąg bez spacji dłuższy niż najdłuższe adresy stron to dane, a nie słowo. */
const BLOB = /\S{1200,}/g;

/** Treść maila do zapisania i pokazania. Zwykły tekst zostaje bez zmian, poza pustymi liniami ponad jedną. */
export function readableText(value, max = MAX) {
  let text = cleanText(value, max).replace(/\r\n?/g, "\n");
  const tags = text.match(TAGS);
  if (tags && (tags.length > 1 || /^<(?:img|br|html|!doctype|table|div|p)/i.test(tags[0]))) {
    // To, co stoi przed pierwszym znacznikiem, jest już zwykłym tekstem i ma swoje linie.
    const first = text.search(TAG);
    text = `${text.slice(0, first).trimEnd()}\n\n${htmlToText(text.slice(first))}`;
  } else if (/&(?:nbsp|zwnj|shy|amp|quot|#\d{2,6}|#x[0-9a-f]{2,5});/i.test(text)) text = decodeEntities(text);
  return text.replace(DATA_URI, "").replace(BLOB, "").replace(INVISIBLE, "").replace(/\u00A0/g, " ")
    .split("\n").map(line => line === "-- " ? line : line.trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

const DAY = "(?:pon|wt|śr|czw|pt|sob|niedz|ndz|nd)";
const QUOTE_START = new RegExp(`^\\s*(?:W dniu\\s|Dnia\\s|On\\s|${DAY}\\.?,\\s+\\d|\\d{1,2}[./ ]|[^<>]{1,80}<[^<>\\s]+@)`, "iu");
const QUOTE_END = /(?:napisał(?:\(a\)|a|\/a)?|pisze|wrote)\s*:\s*$/iu;
const ORIGINAL = /^\s*(?:-{2,}|_{5,})\s*(?:Original Message|Oryginalna wiadomość|Wiadomość oryginalna|Ursprüngliche Nachricht)?\s*(?:-{2,})?\s*$/iu;
const HEADER = /^\s*\*?(?:Od|From|Nadawca)\*?:\s/iu;
const NEXT_HEADER = /^\s*\*?(?:Do|To|Wysłano|Sent|Data|Date|Temat|Subject|DW|Cc)\*?:\s/iu;
const QUOTED = /^\s*>/;
const blank = line => !line.trim();

/** Ile linii zajmuje nagłówek cytatu, który zaczyna się w tym miejscu. 0: to nie cytat. */
function quoteHeader(lines, at) {
  const line = lines[at].slice(0, 400);
  if (QUOTE_START.test(line)) {
    // Programy pocztowe łamią ten nagłówek nawet na trzy linie.
    let joined = "";
    for (let size = 1; size <= 3 && at + size <= lines.length; size++) {
      joined += ` ${lines[at + size - 1].slice(0, 400).trim()}`;
      if (QUOTE_END.test(joined)) return size;
      if (blank(lines[at + size - 1])) break;
    }
  }
  const ahead = lines.slice(at + 1, at + 6);
  if (HEADER.test(line) && ahead.filter(next => NEXT_HEADER.test(next)).length >= 1) return 1;
  if (ORIGINAL.test(line) && /[-_]/.test(line) && (/\p{L}/u.test(line) || ahead.some(next => HEADER.test(next)))) return 1;
  return 0;
}

/**
 * Dzieli wiadomość na to, co ktoś teraz napisał (`text`), i cytat z wcześniejszych maili (`quoted`).
 * Gdy wiadomość to sam cytat (np. przekazany mail), niczego nie chowamy.
 */
export function readableMessage(value) {
  const text = readableText(value), lines = text.split("\n"), all = { text, quoted: "" };
  const lastOwn = lines.findLastIndex(line => !blank(line) && !QUOTED.test(line));
  for (let at = 0; at < lines.length; at++) {
    const header = quoteHeader(lines, at);
    if (!header && !QUOTED.test(lines[at])) continue;
    if (!header && lastOwn > at) continue; // Odpowiedzi wplecione między cytaty czytamy w całości.
    const before = lines.slice(0, at), rest = lines.slice(at), firstMark = rest.findIndex((line, index) => index >= header && QUOTED.test(line)), marked = firstMark >= 0;
    // Dopisek pod cytatem też jest nowy.
    const after = marked ? rest.filter((line, index) => index > firstMark && !QUOTED.test(line)) : [];
    const own = [before.join("\n").trim(), after.join("\n").trim()].filter(Boolean).join("\n\n");
    if (!own) return all;
    const quoted = marked ? rest.filter((line, index) => index < header || QUOTED.test(line)) : rest;
    return { text: own, quoted: quoted.map(line => line.replace(/^\s*(?:>\s?)+/, "")).join("\n").replace(/\n{3,}/g, "\n\n").trim() };
  }
  return all;
}

const LINK = /https?:\/\/[^\s<>"„”()[\]{}]{3,2000}/gi;

/** Adres strony w krótkiej postaci: sama domena i początek ścieżki. Długie linki śledzące zajmowały po kilka linii. */
export function shortLink(href, max = 44) {
  let url;
  try { url = new URL(href); } catch { return String(href).slice(0, max); }
  const host = url.hostname.replace(/^www\./, ""), path = url.pathname === "/" ? "" : url.pathname;
  const full = host + path;
  return full.length <= max && !url.search ? full : host + (path && host.length + path.length < max ? path : "/…");
}

/** Treść podzielona na zwykły tekst i linki. Kropka czy przecinek na końcu nie należą do adresu. */
export function messageParts(text) {
  const parts = [], source = String(text || "");
  let from = 0;
  for (const match of source.matchAll(LINK)) {
    if (parts.length > 400) break;
    const href = match[0].replace(/[.,;:!?'*]+$/, "");
    if (match.index > from) parts.push({ text: source.slice(from, match.index) });
    parts.push({ text: shortLink(href), href });
    from = match.index + href.length;
  }
  if (from < source.length) parts.push({ text: source.slice(from) });
  return parts;
}

/** Początek wiadomości w jednej linii, do listy rozmów. */
export function messageSnippet(value, max = 160) {
  const flat = messageParts(readableMessage(String(value || "").slice(0, 6000)).text).map(part => part.text).join("").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max).replace(/\s+\S*$/, "").toWellFormed()}…` : flat;
}

/** Skrót długiej wiadomości do pokazania od razu; "" oznacza, że wiadomość jest krótka i widać ją całą. */
export function messagePreview(text, { chars = 900, lines = 14 } = {}) {
  const source = String(text || ""), rows = source.split("\n");
  if (source.length <= chars * 1.3 && rows.length <= lines * 1.3) return "";
  const cut = rows.slice(0, lines).join("\n").slice(0, chars);
  return `${(cut.length === chars ? cut.replace(/\s+\S*$/, "") : cut).trimEnd().toWellFormed()}…`;
}
