// Planowane wiadomości: co znaczy dany błąd i co zrobić dalej.
// Jedno miejsce, z którego korzysta wysyłka w tle (czy ponawiać) i ekran
// Skrzynki (jaki komunikat i jaki przycisk pokazać).

/** Połączenie kanału wygasło lub zostało odłączone — pomoże tylko ponowne połączenie. */
const DISCONNECTED = new Set([
  "reauthorization_required", "gmail_reauthorization_required", "gmail_not_connected", "gmail_read_scope_missing",
  "gmail_token_unavailable", "gmail_token_decrypt_failed", "outlook_unavailable", "imap_not_connected",
  "whatsapp_not_connected", "meta_not_connected", "scope_missing", "page_token_missing", "permission_denied",
]);
/** Chwilowe problemy — wysyłka w tle spróbuje sama jeszcze raz. */
const TEMPORARY = new Set([
  "gmail_token_refresh_failed", "gmail_token_refresh_store_failed", "exclusions_unavailable", "provider_retryable_error",
  "provider_unavailable", "provider_rate_limited", "database_unavailable",
]);

/** Czy to chwilowy kłopot z bazą lub dostawcą, a nie brak połączenia. */
export const isTemporary = code => TEMPORARY.has(String(code || ""));

export const MAX_AUTO_ATTEMPTS = 3;

const MESSAGES = {
  disconnected: "Połączenie z kontem wygasło. Połącz je ponownie w Integracjach, a potem kliknij „Spróbuj ponownie”.",
  messaging_window_closed: "Klient nie pisał od ponad 24 godzin. WhatsApp i Messenger nie pozwalają wtedy wysłać zwykłej wiadomości. Odpisz klientowi z telefonu.",
  excluded_contact: "Ten odbiorca jest na liście wyjątków, więc asystent do niego nie pisze.",
  send_outcome_unknown: "Nie wiemy, czy wiadomość doszła — dostawca nie odpowiedział. Sprawdź w skrzynce „Wysłane”, zanim spróbujesz ponownie.",
  author_not_allowed: "Osoba, która zaplanowała wiadomość, nie ma już dostępu do firmy.",
  case_not_found: "Rozmowa została usunięta.",
  already_answered: "Ktoś z firmy odpisał na tę wiadomość wcześniej, więc nie wysłaliśmy drugiej odpowiedzi.",
  invalid_recipient: "Adres odbiorcy jest niepoprawny. Zaplanuj wiadomość jeszcze raz z poprawnym adresem.",
  channel_not_supported: "W tym kanale można zaplanować tylko odpowiedź w rozmowie.",
  delivery_failed_address: "Gmail wysłał wiadomość, ale wróciła: adres odbiorcy nie istnieje. Sprawdź adres i zaplanuj ją jeszcze raz.",
  delivery_blocked: "Gmail wysłał wiadomość, ale serwer odbiorcy ją odrzucił (uznał za podejrzaną). Zmień treść na dłuższą i bardziej konkretną, a potem spróbuj ponownie.",
  delivery_failed: "Gmail wysłał wiadomość, ale nie udało się jej doręczyć. Szczegóły są w mailu zwrotnym w skrzynce nadawcy. Spróbuj ponownie.",
  temporary: "Nie udało się wysłać mimo kilku prób. Kliknij „Spróbuj ponownie”.",
  other: "Nie udało się wysłać. Kliknij „Spróbuj ponownie”. Jeśli to się powtórzy, napisz do nas.",
};

/** Błędy, których ponowienie nie naprawi: przycisk „Spróbuj ponownie” tylko by mylił. */
export const NO_RETRY = new Set(["delivery_failed_address", "already_answered"]);

/**
 * Jak potraktować błąd wysyłki.
 * kind: "disconnected" | "temporary" | "unknown" | "permanent"
 */
export function classifyScheduledFailure(code, outcome) {
  const value = String(code || "");
  if (DISCONNECTED.has(value)) return { kind: "disconnected", retry: false, reconnect: true, message: MESSAGES.disconnected };
  if (value === "send_outcome_unknown" || outcome === "unknown") return { kind: "unknown", retry: false, reconnect: false, message: MESSAGES.send_outcome_unknown };
  if (TEMPORARY.has(value) || outcome === "retryable") return { kind: "temporary", retry: true, reconnect: false, message: MESSAGES.temporary };
  const message = MESSAGES[value] || MESSAGES.other;
  return { kind: "permanent", retry: false, reconnect: false, message };
}

/**
 * Co zrobić z wiadomością po nieudanej próbie: zaplanować kolejną (za 2, potem 5 minut)
 * albo oznaczyć jako nieudaną. `attempts` to liczba wykonanych już prób.
 */
export function nextScheduledStep(code, outcome, attempts, now = Date.now()) {
  const info = classifyScheduledFailure(code, outcome);
  if (info.retry && attempts < MAX_AUTO_ATTEMPTS) {
    const delayMinutes = attempts <= 1 ? 2 : 5;
    return { status: "scheduled", sendAt: new Date(now + delayMinutes * 60000).toISOString(), errorCode: String(code || "").slice(0, 80) };
  }
  return { status: "failed", sendAt: null, errorCode: (outcome === "unknown" ? "send_outcome_unknown" : String(code || "provider_error")).slice(0, 80) };
}

/** Kanał planowanej wiadomości -> dostawca w tabeli połączeń. */
export const CHANNEL_PROVIDER = {
  gmail: "google_gmail",
  other_email: "microsoft_outlook",
  imap_email: "imap_mail",
  whatsapp: "whatsapp",
  messenger: "meta",
  instagram_dm: "meta",
};

/** Komunikat, gdy kanał nie jest połączony w chwili planowania. */
export function disconnectedChannelMessage(channel, status) {
  const name = { gmail: "Gmail", other_email: "Outlook", imap_email: "Skrzynka pocztowa", whatsapp: "WhatsApp", messenger: "Messenger", instagram_dm: "Instagram" }[channel] || "Ten kanał";
  return status === "reauthorization_required"
    ? `${name}: połączenie wygasło. Wejdź w Integracje, kliknij „Połącz ponownie”, a potem zaplanuj wiadomość.`
    : `${name} nie jest połączony. Wejdź w Integracje i połącz konto, a potem zaplanuj wiadomość.`;
}
