// Ekran „kto dalej czeka na odpowiedź”: liczby z przeglądu skrzynki i to, co zmieniło się od tamtej pory.
import { senderAddress } from "./automated.mjs";
import { groupConversations } from "./conversation.mjs";
import { pluralPl } from "../plural-pl.mjs";

const person = talk => senderAddress(talk.latest.sender) || String(talk.latest.sender || "").trim().toLowerCase();
const people = talks => new Set(talks.map(person));
export const isUnfinished = review => review.status === "queued" || review.status === "reading";

/**
 * Rozmowy z przeglądu, od najnowszej, każda w jednym miejscu: `waiting` (ktoś czeka na odpowiedź), `quiet` (nikt na nic nie czeka,
 * na przykład podziękowanie), `ads` (reklamy i powiadomienia) i `handled` (odpisane, zaplanowane albo załatwione).
 * `rows`: wiadomości z przeglądu razem z późniejszymi od tych samych osób.
 */
export function reviewConversations(rows) {
  const waiting = [], quiet = [], ads = [], handled = [];
  for (const talk of groupConversations(rows)) {
    if (!talk.messages.some(item => item.in_review)) continue;
    (talk.state === "done" || talk.open.some(item => item.reply_status === "approved") ? handled
      : talk.state === "noise" ? ads : talk.open.every(item => item.needs_reply === false) ? quiet : waiting).push(talk);
  }
  return { waiting, quiet, ads, handled };
}

/**
 * Liczby na górę ekranu. Osoba liczy się raz, choćby napisała w kilku sprawach. Kto okazał się reklamą, tego nie liczymy wcale.
 * Dopóki treść się wczytuje, wynik pochodzi z nagłówków, a potem z tego, co naprawdę jeszcze czeka.
 */
export function reviewNumbers(reviews, { waiting, quiet, ads, handled }) {
  const sum = field => reviews.reduce((total, review) => total + (review[field] || 0), 0);
  const open = people(waiting), beyond = Math.max(0, sum("waiting") - sum("listed"));
  const without = talks => [...people(talks)].filter(who => !open.has(who)).length;
  const count = reviews.some(isUnfinished) ? Math.max(open.size, sum("waiting") - without([...quiet, ...ads, ...handled])) : open.size + beyond;
  const kept = people([...waiting, ...quiet, ...handled]), adverts = [...people(ads)].filter(who => !kept.has(who)).length;
  return { waiting: count, /** Ile osób napisało. */ people: Math.max(count, sum("people") - adverts), /** Czeka, ale nie zmieściło się na liście. */ beyond };
}

/** Po jednej, najnowszej rozmowie każdej osoby. */
export function onePerPerson(talks) {
  const seen = new Set();
  return talks.filter(talk => { const who = person(talk); return !seen.has(who) && Boolean(seen.add(who)); });
}

/** Rozmowa, w której ktoś czeka najdłużej, liczona od pierwszej wiadomości bez odpowiedzi. */
export function longestWaiting(talks) {
  const since = talk => talk.open[0]?.received_at || talk.open[0]?.updated_at || "";
  return talks.reduce((oldest, talk) => !oldest || (since(talk) && since(talk) < since(oldest)) ? talk : oldest, null);
}
export const waitsSince = talk => talk?.open[0]?.received_at || talk?.open[0]?.updated_at || null;

/** „osób dalej czeka na odpowiedź”, bez samej liczby. */
export const waitingWords = count => pluralPl(count, ["osoba dalej czeka na odpowiedź", "osoby dalej czekają na odpowiedź", "osób dalej czeka na odpowiedź"]);
/** „W ostatnich 30 dniach napisało do Ciebie 41 osób.” */
export function wroteSentence(count, days) {
  const when = `W ostatnich ${days} dniach`;
  return count ? `${when} ${pluralPl(count, ["napisała", "napisały", "napisało"])} do Ciebie ${count} ${pluralPl(count, ["osoba", "osoby", "osób"])}.` : `${when} nikt do Ciebie nie napisał.`;
}

/**
 * Sprawa na ekran Start: ile osób z przeglądu dalej czeka albo zachęta, żeby sprawdzić skrzynkę pierwszy raz.
 * `mailboxes`: ile skrzynek jest połączonych. `rows`: otwarte wiadomości. null, gdy nie ma o czym mówić.
 */
export function mailMatter({ reviews = [], mailboxes = 0, rows = [] }) {
  if (!mailboxes) return null;
  const base = { href: "/inbox/waiting", since: null };
  if (!reviews.length) return { ...base, rank: 2, key: "mail:check", kind: "mail_check", tone: "normal", title: "Sprawdź, ilu klientów czeka na odpowiedź",
    detail: "Przejrzymy maile z ostatnich 30 dni razem z folderem Wysłane. Nic nie wyślemy.", action: "Sprawdź" };
  const groups = reviewConversations(rows), count = reviewNumbers(reviews, groups).waiting;
  if (!count || reviews.every(review => review.status === "failed")) return null;
  return { ...base, rank: 1, key: "mail:waiting", kind: "mail_waiting", tone: "urgent", count, since: waitsSince(longestWaiting(groups.waiting)), title: `${count} ${waitingWords(count)}`,
    detail: "To maile z ostatnich 30 dni. Odpiszesz wszystkim z jednej listy.", action: "Odpisz" };
}
