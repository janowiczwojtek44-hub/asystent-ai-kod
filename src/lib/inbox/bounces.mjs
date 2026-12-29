// Zwrotki Gmaila („nie doręczono”) dla zaplanowanych wiadomości.
// Gmail przyjmuje wysyłkę od razu, a odrzucenie przychodzi później jako mail od mailer-daemon
// w tym samym wątku. Szukamy takich maili przez 2 godziny po wysyłce.

/** Jak długo po wysyłce sprawdzamy, czy nie wróciła zwrotka. */
export const BOUNCE_WINDOW_MS = 2 * 60 * 60 * 1000;
/** Najwyżej tyle firm sprawdzamy w jednym takcie (limit zapytań Workera). Zwrotka przychodzi raz na jakiś czas, a sprawdzenie to kilka zapytań. */
export const BOUNCE_ORGS_PER_TICK = 1;

/** Kolejne `count` pozycji w turze `turn`, po kolei i w kółko. Bez tego sprawdzalibyśmy zawsze te same, pierwsze z listy. */
export function takeTurns(items, count, turn) {
  if (items.length <= count) return items;
  const start = (turn * count) % items.length;
  return [...items.slice(start), ...items.slice(0, start)].slice(0, count);
}

/** Zapytanie Gmaila o zwrotki od chwili najstarszej sprawdzanej wysyłki (z zapasem 2 min). */
export function bounceSearchQuery(oldestSentAt) {
  const time = Date.parse(oldestSentAt);
  const after = Math.max(0, Math.floor(((Number.isFinite(time) ? time : Date.now()) - 2 * 60000) / 1000));
  return `from:mailer-daemon -subject:delay after:${after}`;
}

/**
 * Które wysłane wiadomości mają zwrotkę: wątek zwrotki = wątek wysłanej wiadomości
 * (dla nowej wiadomości Gmail nadaje wątkowi id pierwszej wiadomości, stąd zapas na messageId).
 * refs: [{ id, threadId }] z listy Gmaila; sent: [{ id, provider_message_id, provider_thread_id }].
 */
export function matchBounces(refs, sent) {
  const byThread = new Map();
  for (const ref of refs) if (ref?.threadId && !byThread.has(ref.threadId)) byThread.set(ref.threadId, ref.id);
  const matches = [];
  for (const row of sent) {
    const bounceId = byThread.get(row.provider_thread_id || "") || byThread.get(row.provider_message_id || "");
    if (bounceId) matches.push({ scheduledId: row.id, bounceId });
  }
  return matches;
}

const ADDRESS = /address not found|couldn't be found|could not be found|does not exist|no such user|user unknown|nie znaleziono|nie istnieje|unable to receive mail|550[ -]5\.1\.1/i;
const BLOCKED = /blocked|spam|policy|rejected|odrzucon|zablokowan|unsolicited|5\.7\.\d/i;

/** Kod błędu na podstawie treści zwrotki. */
export function bounceErrorCode(text) {
  const value = String(text || "");
  if (ADDRESS.test(value)) return "delivery_failed_address";
  if (BLOCKED.test(value)) return "delivery_blocked";
  return "delivery_failed";
}
