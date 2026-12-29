import { BRAND } from "../brand.mjs";

/**
 * Wiadomości, na które nikt nie czeka na odpowiedź: powiadomienia systemowe,
 * kody weryfikacyjne, newslettery i spam. Nie liczą się jako sprawy do
 * obsłużenia, AI nie pisze do nich szkiców, a odpowiedzi nie da się wysłać.
 */
const AUTOMATED_LOCAL = /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|donotreply|mailer[-_.]?daemon|postmaster|bounces?|notifications?|notify|alerts?|newsletters?|news|updates?|security|accounts?|billing|invoice|receipts?|marketing|welcome|digest|promo(tions)?|mailing|mailer|campaigns?|community|onboarding|info[-_.]?noreply)([-_.+].*)?$/i;
const AUTOMATED_ANYWHERE = /(no-?reply|do-?not-?reply|mailer-daemon|bounce)/i;
const AUTOMATED_DOMAINS = /(^|\.)((facebookmail|mail\.instagram|accounts\.google|linkedin|mail\.notion|github|amazonses)\.com|bounces?\.[a-z0-9.-]+)$/i;

/** Tyle znaków nadawcy czytamy i zapisujemy. Nagłówek maila może mieć ich dowolnie dużo, a dłuższy tylko zajmowałby serwer. */
export const MAX_SENDER = 500;

/** Adres e-mail z nagłówka „Imię <adres>” albo samego adresu. */
export function senderAddress(sender) {
  const text = String(sender || "").slice(0, MAX_SENDER).trim();
  const bracketed = text.match(/<([^<>\s@]+@[^<>\s@]+)>/);
  if (bracketed) return bracketed[1].toLowerCase();
  const bare = text.match(/[^\s<>"'@,;]+@[^\s<>"'@,;]+/);
  return bare ? bare[0].toLowerCase() : "";
}

export function isAutomatedSender(sender) {
  const address = senderAddress(sender);
  if (!address) return false;
  const [local = "", domain = ""] = address.split("@");
  return AUTOMATED_LOCAL.test(local) || AUTOMATED_ANYWHERE.test(local) || AUTOMATED_DOMAINS.test(domain);
}

/** Sprawa, która nie wymaga reakcji: tylko spam albo automatyczny nadawca. */
export function isNoiseCase(item) {
  const keys = Array.isArray(item?.category_keys) ? item.category_keys : [];
  const spamOnly = keys.length > 0 && keys.every(key => key === "spam");
  return spamOnly || isAutomatedSender(item?.sender);
}

/** Ostatnia linia powiadomień, które aplikacja wysyła właścicielowi z jego własnej skrzynki. */
export const APP_NOTICE = `Powiadomienie z aplikacji ${BRAND}.`;
/** Ta sama linia sprzed zmiany nazwy. Takie powiadomienia dalej leżą w skrzynkach firm. */
const FORMER_NOTICE = "Powiadomienie z aplikacji Asystent AI.";

/** Własne powiadomienie, które wróciło do skrzynki firmy. Nie jest sprawą od klienta. */
export function isAppNotification(body) {
  return String(body || "").split(/\r?\n/).some(line => [APP_NOTICE, FORMER_NOTICE].includes(line.trim()));
}

/**
 * Kto naprawdę napisał. Formularz na stronie firmy wysyła maila „od siebie do siebie” albo z adresu no-reply,
 * a adres klienta jest w Reply-To. Bez tego odpowiedź trafiłaby z powrotem do firmy, a nie do klienta.
 * Listy masowe (bulk) i adresy z tej samej domeny zostawiamy bez zmian.
 */
export function clientSender({ from, replyTo, own, bulk = false }) {
  const sent = senderAddress(from), reply = senderAddress(replyTo), mine = String(own || "").trim().toLowerCase();
  if (bulk || !reply || reply === sent || reply === mine || isAutomatedSender(replyTo)) return from;
  if (sent === mine) return replyTo;
  return isAutomatedSender(from) && sent.split("@")[1] !== reply.split("@")[1] ? replyTo : from;
}
