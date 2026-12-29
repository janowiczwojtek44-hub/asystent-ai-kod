// Rozmowa: wszystkie wiadomości jednej osoby w jednym wątku. Bez niej trzy krótkie wiadomości z Messengera
// były trzema osobnymi sprawami, każda z własnym szkicem i bez wiedzy o pozostałych.
import { isNoiseCase, senderAddress } from "./automated.mjs";

const CHATS = new Set(["whatsapp", "messenger", "instagram_dm"]);
const COMMENTS = new Set(["facebook_comments", "instagram_comments"]);
const MISSING_KNOWLEDGE = "ai_missing_knowledge";
const FAILED = new Set(["failed", "unknown"]);

/** Temat bez przedrostków odpowiedzi i przekazania (Re:, Fwd:, Odp:, PD:…), żeby ponowiona wiadomość miała ten sam odcisk. */
export function baseSubject(subject) {
  return String(subject || "").slice(0, 500).trim().replace(/^(?:(?:re|fwd?|odp|pd|aw|wg|tr)\s*(?:\[\d+\]\s*)?:\s*)+/i, "").trim();
}

/** Wątek, do którego należy wiadomość: czat z jedną osobą, mail od tej osoby na ten temat albo pojedynczy komentarz. */
export function threadKey(item) {
  const channel = String(item?.channel || "");
  if (COMMENTS.has(channel)) return `${channel}|${item.id}`;
  const sender = String(item?.sender || "").trim().toLowerCase();
  if (CHATS.has(channel)) return `${channel}|${item.source_thread_id || sender || item.id}`;
  // Ten sam Gmail bywa połączony na dwa sposoby, więc liczy się adres, a nie sposób połączenia.
  const who = senderAddress(sender) || sender;
  return who ? `mail|${who}|${baseSubject(item.subject).toLowerCase().replace(/\s+/g, " ")}` : `mail|${item?.id}`;
}

/** Reklamy i powiadomienia zbieramy według nadawcy: każdy newsletter ma inny temat. */
export function conversationKey(item) {
  return isNoiseCase(item) && !COMMENTS.has(item.channel) ? `noise|${senderAddress(item.sender) || String(item.sender || "").toLowerCase()}` : threadKey(item);
}

export const isDoneCase = item => item.status === "resolved" || item.reply_status === "sent";
const at = item => Date.parse(item.received_at || item.updated_at || "") || 0;
export const byTime = (left, right) => at(left) - at(right) || String(left.id).localeCompare(String(right.id));

/**
 * Lista rozmów, najnowsza na górze. Każda jest w jednym miejscu: `open` (czeka na Ciebie), `noise` (reklamy i powiadomienia) albo `done`.
 * `target` to wiadomość, na którą odpowiadamy: najnowsza otwarta. `draft` to wiadomość z najnowszym szkicem, czasem wcześniejsza.
 */
export function groupConversations(items) {
  const groups = new Map();
  for (const item of items || []) {
    const key = conversationKey(item), group = groups.get(key);
    if (group) group.push(item); else groups.set(key, [item]);
  }
  return [...groups].map(([key, list]) => {
    const messages = [...list].sort(byTime), latest = messages.at(-1), open = messages.filter(item => !isDoneCase(item));
    const state = !open.length ? "done" : open.every(item => isNoiseCase(item)) ? "noise" : "open";
    const target = open.at(-1) || latest;
    return { key, messages, latest, open, state, target, draft: open.findLast(item => item.reply_draft && !FAILED.has(item.reply_status)) || open.findLast(item => item.reply_draft) || null };
  }).sort((left, right) => byTime(right.latest, left.latest));
}

/** Czy AI jeszcze pracuje nad wiadomością: czyta ją („read”) albo pisze odpowiedź („write”). */
export function aiWork(item) {
  if (item.last_analyzed_at === undefined || item.reply_status !== "none" || item.ai_paused) return "";
  // Właściciel dopisał brakującą informację, więc asystent pisze jeszcze raz.
  if (item.last_error_code) return item.last_error_code === MISSING_KNOWLEDGE && item.needs_ai_reply ? "write" : "";
  return !item.last_analyzed_at ? "read" : item.needs_ai_reply ? "write" : "";
}

/**
 * Jedna rzecz, którą trzeba wiedzieć o rozmowie na liście, od najważniejszej.
 * `planned`: identyfikatory wiadomości z zaplanowaną odpowiedzią. `reading`: czy AI w tym kanale w ogóle czyta wiadomości.
 */
export function conversationStatus(group, { planned = new Set(), reading = true } = {}) {
  const { open } = group;
  if (group.state === "done") return group.messages.some(item => item.reply_status === "sent") ? "answered" : group.messages.some(item => item.answered_elsewhere_at) ? "elsewhere" : "closed";
  if (group.state === "noise") return "noise";
  if (open.some(item => FAILED.has(item.reply_status))) return "failed";
  if (open.some(item => planned.has(item.id))) return "planned";
  if (group.target.last_error_code === MISSING_KNOWLEDGE && aiWork(group.target) !== "write") return "missing";
  if (open.some(item => item.status === "owner_decision" && item.last_error_code !== MISSING_KNOWLEDGE)) return "decision";
  if (open.some(item => item.reply_status === "suggested")) return "ready";
  if (open.some(item => item.ai_paused)) return "paused";
  if (reading && open.some(item => aiWork(item))) return "ai";
  return "waiting";
}

/** Po jednej, najnowszej wiadomości z każdej rozmowy: licznik i lista „Na dziś” liczą rozmowy, a nie wiadomości. */
export function onePerConversation(rows) {
  return groupConversations(rows).map(group => group.open.at(-1) || group.latest);
}

/**
 * Czego nauczyły nas ręczne zmiany kategorii: `spam` to adresy, które właściciel oznaczył jako reklamę,
 * a `trusted` to te, przy których tę decyzję cofnął. Liczy się ostatnia zmiana. `events` od najnowszej.
 */
export function learnedSenders(events) {
  const spam = new Set(), trusted = new Set();
  for (const event of events || []) {
    const address = senderAddress(event.sender);
    if (!address || spam.has(address) || trusted.has(address) || !Array.isArray(event.after)) continue;
    if (event.after.length && event.after.every(key => key === "spam")) spam.add(address);
    else if (Array.isArray(event.before) && event.before.includes("spam")) trusted.add(address);
  }
  return { spam, trusted };
}

/** Rozmowy, w których właściciel odpisuje sam. Bez tego wstrzymanie AI działało tylko do następnej wiadomości klienta. `events` od najnowszej. */
export function pausedThreads(events) {
  const latest = new Map();
  for (const event of events || []) {
    const key = event.item ? threadKey(event.item) : "";
    if (key && !latest.has(key)) latest.set(key, event.after === true);
  }
  return new Set([...latest].filter(([, paused]) => paused).map(([key]) => key));
}

/** Wiadomości, które przestają czekać, gdy odpowiedź na `item` wyszła: wcześniejsze z tej samej rozmowy. */
export function answeredWith(item, rows) {
  const key = threadKey(item);
  return (rows || []).filter(row => row.id !== item.id && !isDoneCase(row) && row.reply_status !== "approved" && threadKey(row) === key && at(row) <= at(item));
}

/**
 * Czy pisać teraz szkic do tej wiadomości. Klient często wysyła kilka krótkich pod rząd, a odpowiedź ma być jedna, do ostatniej.
 * „later”: szkic powstanie do nowszej wiadomości. „wait”: nowszej AI jeszcze nie przeczytało, więc wracamy do tego za chwilę.
 */
export function draftTurn(item, rows) {
  const newer = (rows || []).filter(row => row.id !== item.id && !isDoneCase(row) && !row.ai_paused && byTime(row, item) > 0);
  if (newer.some(row => row.needs_ai_reply || row.reply_status === "suggested")) return "later";
  return newer.some(row => aiWork(row) === "read") ? "wait" : "now";
}
