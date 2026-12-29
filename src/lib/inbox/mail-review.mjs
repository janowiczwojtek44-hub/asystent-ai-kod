// Kto napisał do firmy i nie dostał odpowiedzi. Z samych nagłówków: kto, kiedy i do kogo. Bez treści i bez AI.
import { isAutomatedSender, senderAddress } from "./automated.mjs";
import { answeredWith } from "./conversation.mjs";
import { matchesExclusion } from "./exclusions.mjs";

/** Tyle dni wstecz sięga przegląd skrzynki i tyle wiadomości bez odpowiedzi najwyżej czytamy. */
export const REVIEW_DAYS = 30, REVIEW_LIMIT = 60;
/** Tyle ostatnich wiadomości jednej osoby bierzemy: ktoś często dopisuje coś w drugim mailu. */
const PER_PERSON = 3;

/** Poczta dla każdego. Na własnej domenie firmy ten sam adres po @ ma współpracownik, a nie klient. */
const PUBLIC_MAIL = new Set(["gmail.com", "googlemail.com", "wp.pl", "o2.pl", "go2.pl", "tlen.pl", "onet.pl", "onet.eu", "op.pl", "vp.pl", "poczta.onet.pl", "poczta.onet.eu", "autograf.pl", "buziaczek.pl", "amorki.pl", "spoko.pl",
  "interia.pl", "interia.eu", "interia.com", "poczta.fm", "intmail.pl", "gazeta.pl", "int.pl", "poczta.pl", "neostrada.pl", "yahoo.com", "yahoo.pl", "outlook.com", "outlook.pl", "hotmail.com", "live.com", "msn.com",
  "icloud.com", "me.com", "mac.com", "proton.me", "protonmail.com", "gmx.com", "gmx.net", "gmx.de", "zoho.com", "zohomail.eu"]);
const domainOf = address => address.split("@")[1] || "";

/** Człowiek spoza firmy, któremu ktoś mógł nie odpisać: nie newsletter, nie powiadomienie, nie współpracownik i nie wyjątek. */
export function isPerson(entry, { own, rules = [] }) {
  const address = senderAddress(entry.from), mine = senderAddress(own);
  if (!address || address === mine || entry.machine || isAutomatedSender(entry.from)) return false;
  if (domainOf(address) === domainOf(mine) && !PUBLIC_MAIL.has(domainOf(mine))) return false;
  return !matchesExclusion(entry.from, rules);
}

/** Kiedy ostatnio ktoś z firmy pisał: na dany adres, w danym wątku Gmaila i w odpowiedzi na daną wiadomość. */
function answerIndex(sent) {
  const last = new Map();
  for (const mail of sent || []) {
    if (!mail.at) continue;
    for (const key of [...mail.to.map(address => `do ${address}`), ...(mail.thread ? [`wątek ${mail.thread}`] : []), ...mail.references.map(id => `na ${id}`)]) {
      if (!(last.get(key) >= mail.at)) last.set(key, mail.at);
    }
  }
  return last;
}
const since = (moment, at) => Boolean(moment && at && moment >= at);

/** Potwierdzenia wizyt i przypomnienia, które wysłała sama aplikacja, to nie odpowiedź człowieka. `notices`: do kogo i kiedy wyszły. */
export function withoutNotices(sent, notices) {
  const times = new Map();
  for (const { recipient, sent_at: at } of notices || []) {
    const address = senderAddress(recipient);
    if (address && at) times.set(address, [...(times.get(address) || []), Date.parse(at)]);
  }
  return sent && sent.filter(mail => !mail.at || !mail.to.some(address => times.get(address)?.some(at => Math.abs(at - Date.parse(mail.at)) < 120_000)));
}

/** Ten sam numer wiadomości bez względu na sposób połączenia Gmaila („gm:18c2…” i „18c2…”). */
export const messageKey = id => String(id || "").replace(/^gm:/, "");

/**
 * Przegląd: ile osób napisało, ile dostało odpowiedź i które wiadomości dalej czekają (od najnowszej osoby).
 * Osoba czeka, gdy po jej ostatniej wiadomości nikt do niej nie napisał. `from`: od kiedy przegląd jest pełny.
 * Co aplikacja już wie (numery z messageKey): `done` odpisane z aplikacji, `closed` zamknięte ręcznie albo bez potrzeby odpowiedzi, `noise` reklamy i powiadomienia.
 */
export function reviewMailbox({ inbox, sent, from = null, own, rules = [], done = new Set(), closed = new Set(), noise = new Set(), limit = REVIEW_LIMIT }) {
  const index = answerIndex(sent), people = new Map();
  for (const entry of inbox) {
    if (!entry.at || (from && entry.at < from) || noise.has(messageKey(entry.id)) || !isPerson(entry, { own, rules })) continue;
    const address = senderAddress(entry.from);
    if (people.has(address)) people.get(address).push(entry); else people.set(address, [entry]);
  }
  const waiting = [];
  for (const [address, entries] of people) {
    entries.sort((a, b) => b.at.localeCompare(a.at));
    const answered = entries.findIndex(entry => entry.answered || done.has(messageKey(entry.id)) || index.has(`na ${entry.messageId}`) || since(index.get(`do ${address}`), entry.at) || since(entry.thread && index.get(`wątek ${entry.thread}`), entry.at));
    const open = (answered < 0 ? entries : entries.slice(0, answered)).filter(entry => !closed.has(messageKey(entry.id)));
    if (open.length) waiting.push({ at: open[0].at, ids: open.slice(0, PER_PERSON).map(entry => entry.id) });
  }
  waiting.sort((a, b) => b.at.localeCompare(a.at));
  const ids = [];
  let listed = 0;
  for (const person of waiting) {
    if (ids.length + person.ids.length > limit) break;
    ids.push(...person.ids);
    listed++;
  }
  return { people: people.size, answered: people.size - waiting.length, waiting: waiting.length, listed, ids };
}

/**
 * Otwarte wiadomości, na które ktoś odpisał poza aplikacją, z chwilą odpowiedzi. Liczy się odpowiedź na tę wiadomość albo w tym wątku,
 * a nie każdy mail do tej osoby: potwierdzenie wizyty nie odpowiada na pytanie o cenę. Wcześniejsze wiadomości z tej samej rozmowy też już nie czekają.
 */
export function answeredOutside(cases, sent) {
  const index = answerIndex(sent), found = new Map();
  for (const item of cases || []) {
    const thread = String(item.source_thread_id || ""), at = item.received_at ? new Date(item.received_at).toISOString() : "";
    const moment = !thread ? null : index.get(`na ${thread}`) || (since(index.get(`wątek ${thread}`), at) ? index.get(`wątek ${thread}`) : null);
    if (moment) found.set(item.id, moment);
  }
  for (const item of cases || []) if (found.has(item.id)) {
    for (const earlier of answeredWith(item, cases)) if (!found.has(earlier.id)) found.set(earlier.id, found.get(item.id));
  }
  // Ktoś przywrócił taką rozmowę do obsłużenia: tej samej odpowiedzi nie liczymy drugi raz.
  return (cases || []).filter(item => found.has(item.id) && !(item.answered_elsewhere_at && new Date(item.answered_elsewhere_at).toISOString() >= found.get(item.id))).map(item => ({ item, at: found.get(item.id) }));
}

/**
 * Czy automat może odpisać. „answered”: ktoś już odpowiedział na tę wiadomość. „contacted”: ktoś napisał do tej osoby po jej wiadomości,
 * może w innej sprawie, więc decyduje człowiek. „free”: nikt jeszcze nie pisał.
 */
export function outsideContact(item, sent) {
  if (answeredOutside([{ ...item, answered_elsewhere_at: null }], sent).length) return "answered";
  const at = item.received_at ? new Date(item.received_at).toISOString() : "";
  return since(answerIndex(sent).get(`do ${senderAddress(item.sender)}`), at) ? "contacted" : "free";
}
