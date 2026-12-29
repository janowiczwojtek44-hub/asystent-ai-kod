// Jeden takt harmonogramu może wykonać 50 zapytań na zewnątrz. Po przekroczeniu każde następne kończy się
// błędem, który wygląda jak awaria bazy, więc zadania by przepadały. Dlatego liczymy z góry, ile co kosztuje, i bierzemy tyle, ile się zmieści.

/** Na tyle zadań starcza taktu: z 50 odejmujemy samo zaglądanie do pustych kolejek. */
export const TICK_REQUESTS = 38;
/** Ile zapytań zużywa jedno zadanie, z zapasem. Gmail i przegląd skrzynki rosną z liczbą pobieranych maili. */
export const COST = { message: 10, bounce: 8, inbox: 18, post: 16, suggestion: 18, gmail: 14, mail: 1, review: 18, imap: 9, followup: 14 };

/** Ile zadań o takim koszcie zmieści się w tym, co zostało. */
export const fits = (left, cost, max) => Math.max(0, Math.min(max, Math.floor(left / cost)));

/**
 * Kolejność kolejek w tym takcie. Odpowiedzi klientom co drugi raz idą pierwsze, a pozostałe zmieniają się miejscami, żeby przy dużym
 * ruchu żadna nie czekała bez końca na resztki po poprzednich. Dwie sąsiednie minuty mają tę samą kolejność, bo parzysta bywa zajęta wysyłką.
 */
export function queueOrder(others, minute) {
  const turn = Math.floor(minute / 2), start = Math.floor(turn / 2) % others.length;
  const rotated = [...others.slice(start), ...others.slice(0, start)];
  return turn % 2 ? [...rotated, "inbox"] : ["inbox", ...rotated];
}
