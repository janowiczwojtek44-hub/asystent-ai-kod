import { MAX_SENDER } from "./automated.mjs";

/**
 * Wyjątki skrzynki: rozmowy, w które asystent nie ingeruje. Wiadomości od
 * pasujących nadawców w ogóle nie trafiają do aplikacji (nie są zapisywane,
 * czytane przez AI ani odpisywane).
 */

export const EXCLUSION_KINDS = ["email", "domain", "phone", "contact", "messenger"];

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export function emailOf(sender) {
  const text = String(sender || "").slice(0, MAX_SENDER).trim().toLowerCase();
  const bracket = text.match(/<([^<>\s@]+@[^<>\s@]+)>/)?.[1];
  if (bracket) return bracket;
  const bare = text.match(/[^\s<>"'@,;]+@[^\s<>"'@,;]+\.[^\s<>"'@,;]+/)?.[0];
  return bare || "";
}

export function digitsOf(value) {
  return String(value || "").replace(/\D/g, "");
}

/** Normalizuje wpis podany przez użytkownika. Zwraca null, gdy wpis jest nieprawidłowy. */
export function normalizeExclusion(kind, rawValue) {
  const value = String(rawValue || "").trim();
  if (!value || value.length > 320) return null;
  if (kind === "email") {
    const email = emailOf(value) || value.toLowerCase();
    return EMAIL.test(email) ? email : null;
  }
  if (kind === "domain") {
    const domain = value.toLowerCase().replace(/^@/, "").replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) ? domain : null;
  }
  if (kind === "phone") {
    const digits = digitsOf(value);
    return digits.length >= 7 && digits.length <= 15 ? digits : null;
  }
  if (kind === "contact") return value.toLowerCase().slice(0, 320);
  // Messenger podaje tylko identyfikator osoby w obrębie strony (bez imienia).
  if (kind === "messenger") return /^\d{5,40}$/.test(value) ? value : null;
  return null;
}

/** Rozpoznaje rodzaj wpisu z tego, co użytkownik wpisał. */
export function guessExclusionKind(rawValue) {
  const value = String(rawValue || "").trim();
  if (emailOf(value) && EMAIL.test(emailOf(value))) return "email";
  if (/^@?[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(value)) return "domain";
  if (/^[+\d][\d\s()-]{6,}$/.test(value)) return "phone";
  return "contact";
}

/** Czy nadawca pasuje do któregoś wyjątku. */
export function matchesExclusion(sender, rules) {
  if (!Array.isArray(rules) || !rules.length) return false;
  const text = String(sender || "").slice(0, MAX_SENDER).trim().toLowerCase();
  if (!text) return false;
  const email = emailOf(text);
  const domain = email.split("@")[1] || "";
  const digits = digitsOf(text);
  return rules.some(rule => {
    const value = String(rule?.value || "").toLowerCase();
    if (!value) return false;
    if (rule.kind === "email") return Boolean(email) && email === value;
    if (rule.kind === "domain") return Boolean(domain) && (domain === value || domain.endsWith(`.${value}`));
    if (rule.kind === "phone") {
      if (email || digits.length < 7) return false;
      const tail = value.slice(-9);
      return digits === value || digits.endsWith(tail);
    }
    if (rule.kind === "messenger") return text === value;
    if (rule.kind === "contact") return text === value || text.replace(/\s*<[^>]*>\s*$/, "") === value;
    return false;
  });
}
