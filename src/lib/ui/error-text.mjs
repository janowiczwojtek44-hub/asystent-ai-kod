const OFFLINE = "Brak połączenia z internetem. Spróbuj ponownie.";

/** Odmowy logowania i zmiany danych konta, po kodach z Supabase. */
const ACCOUNT = {
  invalid_credentials: "Nieprawidłowy adres e-mail lub hasło.",
  email_not_confirmed: "Najpierw potwierdź adres e-mail: kliknij link z naszej wiadomości. Nowy link wyślesz w zakładce „Załóż konto”.",
  user_already_exists: "Konto z tym adresem może już istnieć. Zaloguj się albo wyślij ponownie e-mail potwierdzający.",
  email_exists: "Ten adres ma już konto. Użyj innego.",
  email_address_invalid: "Sprawdź adres e-mail.",
  over_email_send_rate_limit: "Przed chwilą wysłaliśmy już wiadomość. Odczekaj minutę i spróbuj ponownie.",
  over_request_rate_limit: "Za dużo prób naraz. Odczekaj chwilę i spróbuj ponownie.",
  weak_password: "To hasło łatwo odgadnąć. Wybierz inne.",
  same_password: "Nowe hasło musi być inne niż obecne.",
  signup_disabled: "Zakładanie kont jest chwilowo wyłączone. Spróbuj później.",
  session_not_found: "Zaloguj się ponownie.",
  session_expired: "Zaloguj się ponownie.",
  user_banned: "To konto jest zablokowane. Napisz do nas.",
};

/**
 * Opis błędu na ekran. Błędy, które zgłasza nasz kod, mają gotowy polski tekst. Przeglądarka i biblioteki piszą po angielsku,
 * więc rozpoznajemy brak sieci i odmowy konta, a przy pozostałych pokazujemy zdanie zapasowe.
 */
export function errorText(cause, fallback = "Coś poszło nie tak. Spróbuj ponownie.") {
  if (!(cause instanceof Error)) return fallback;
  if (cause.name === "Error") return cause.message || fallback;
  if (cause.name === "ChunkLoadError") return "Nie udało się wczytać części strony. Sprawdź internet, odśwież stronę i spróbuj ponownie.";
  if (/failed to fetch|fetch failed|load failed|networkerror|network connection/i.test(cause.message)) return OFFLINE;
  return ACCOUNT[cause.code] || fallback;
}
