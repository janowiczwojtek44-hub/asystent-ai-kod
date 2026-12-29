// Gmail połączony hasłem aplikacji: 16 znaków, które Google tworzy dla jednej aplikacji.
// Takie połączenie nie wygasa co 7 dni i nie wymaga czekania na naszą weryfikację.
// Plik bez zależności od serwera — używa go też formularz w przeglądarce.

/** Google otwiera swoje ustawienia na koncie, które akurat jest pierwsze w przeglądarce. Dlatego najpierw pokazujemy wybór konta. */
const onChosenAccount = page => `https://accounts.google.com/AccountChooser?continue=${encodeURIComponent(page)}`;
/** Strona Google, na której powstaje hasło aplikacji. */
export const GOOGLE_APP_PASSWORDS_URL = onChosenAccount("https://myaccount.google.com/apppasswords");
/** Strona Google z weryfikacją dwuetapową. Bez niej zamiast haseł aplikacji jest „Ustawienie, którego szukasz, nie jest dostępne na Twoim koncie”. */
export const GOOGLE_TWO_STEP_URL = onChosenAccount("https://myaccount.google.com/signinoptions/two-step-verification");
/** Nazwa skrzynki zapisana przy połączeniu. Po niej poznajemy Gmaila połączonego hasłem aplikacji. */
export const GMAIL_LABEL = "Gmail";
/** Co ile minut sprawdzamy skrzynki połączone hasłem. */
export const MAIL_CHECK_MINUTES = 5;

/**
 * Hasło aplikacji Google bez spacji (Google pokazuje je jako „abcd efgh ijkl mnop”) albo "",
 * gdy to nie jest hasło aplikacji. Dzięki temu zwykłe hasło do konta nie opuszcza przeglądarki.
 */
export function googleAppPassword(value) {
  const text = String(value || "").replace(/\s+/g, "");
  return /^[a-z0-9]{16}$/i.test(text) ? text.toLowerCase() : "";
}

/** Hasło w postaci, jakiej oczekuje serwer poczty: Yahoo też pokazuje hasła aplikacji ze spacjami. */
export function mailPassword(preset, value) {
  if (preset === "gmail") return googleAppPassword(value);
  if (preset === "yahoo") return googleAppPassword(value) || String(value || "");
  return String(value || "");
}

/** Czy to połączenie IMAP jest Gmailem połączonym hasłem aplikacji. */
export function isGmailByPassword(row) {
  return row?.provider === "imap_mail" && row?.provider_account_name === GMAIL_LABEL;
}

/**
 * Rozmowy zapisane wcześniej przez Google (kanał „gmail”) działają dalej, gdy to samo konto
 * połączono później hasłem aplikacji. `account` to adres, na który przyszła wiadomość.
 */
export function gmailByPasswordWorks(rows, account) {
  const row = (rows || []).find(item => isGmailByPassword(item) && item.connection_status === "connected");
  return Boolean(row) && (!account || String(row.provider_account_email || "").toLowerCase() === String(account).trim().toLowerCase());
}
