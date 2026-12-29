// Gmail w tle: od kiedy szukać nowych maili i co zrobić z wynikiem.
// Kursor to chwila ostatniego pełnego sprawdzenia — po przerwie (np. gdy połączenie
// wygasło) pobieramy wszystko od tego momentu, a nie tylko z ostatniego interwału.

/** Najdalej tyle wstecz sięgamy po maile (żeby po długiej przerwie nie zalać Skrzynki). */
export const GMAIL_MAX_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;
/** Zapas na opóźnienia zegara i dostarczenia po stronie Google. */
export const GMAIL_OVERLAP_MS = 2 * 60 * 1000;
/** Tyle maili najwyżej pobieramy w jednym takcie (limit zapytań Workera). */
export const GMAIL_FETCH_PER_RUN = 10;

/** Sekunda (epoch) dla zapytania Gmaila `after:`. */
export function gmailSearchAfter({ cursor = null, scheduledFor, intervalMinutes, now = Date.now() }) {
  const cursorTime = cursor ? Date.parse(cursor) : NaN;
  const fallback = Date.parse(scheduledFor) - intervalMinutes * 60000;
  const from = Number.isFinite(cursorTime) ? cursorTime : Number.isFinite(fallback) ? fallback : now - 60 * 60000;
  const bounded = Math.max(now - GMAIL_MAX_LOOKBACK_MS, Math.min(from, now)) - GMAIL_OVERLAP_MS;
  return Math.max(0, Math.floor(bounded / 1000));
}

/**
 * Które maile pobrać teraz: nowe (nieznane) id, od najstarszego, najwyżej `limit`.
 * `complete` = po tym takcie nic nie zostanie, więc można przesunąć kursor.
 */
export function planGmailFetch({ ids, known, truncated = false, limit = GMAIL_FETCH_PER_RUN }) {
  const knownSet = new Set(known);
  const fresh = ids.filter(id => !knownSet.has(id)).reverse();
  const batch = fresh.slice(0, limit);
  return { batch, complete: fresh.length <= limit && !truncated };
}

/**
 * Od kiedy szukać następnym razem. Po pełnym sprawdzeniu: od jego początku. Po niepełnym: od ostatniego przejrzanego maila (`lastAt`, ms),
 * bo wyjątków i powiadomień aplikacji nie zapisujemy. Bez tego te same dziesięć wracałoby w każdym takcie, a maile klientów za nimi nigdy by nie doszły.
 * null: kursor zostaje na miejscu.
 */
export function nextGmailCursor({ complete, startedAt, cursor = null, lastAt = 0 }) {
  if (complete) return startedAt;
  if (!(lastAt > 0)) return null;
  const current = Date.parse(cursor || "") || 0;
  // Zapytanie cofa się o zapas, więc dodajemy go tutaj. Gdy cała paczka jest z tej samej sekundy, idziemy choć o sekundę dalej.
  const next = Math.min(Math.max(lastAt + GMAIL_OVERLAP_MS, current + 1000), Date.parse(startedAt));
  return next > current ? new Date(next).toISOString() : null;
}

/** Połączenie wygasło albo go nie ma — pomijamy cicho, bez zapisywania błędu co takt. */
const DISCONNECTED = new Set(["gmail_reauthorization_required", "reauthorization_required", "gmail_not_connected", "gmail_read_scope_missing", "connectors_disabled"]);
export function isGmailDisconnected(code) {
  return DISCONNECTED.has(String(code || ""));
}
