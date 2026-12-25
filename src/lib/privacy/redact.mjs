// Pseudonymisation of customer messages before they are sent to an AI provider.
// Personal data is replaced with tokens like [EMAIL_1]; the mapping never leaves
// the server and is used to restore the data in the AI's reply draft.

const luhn = (digits) => {
  let sum = 0; let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (double) { d *= 2; if (d > 9) d -= 9; }
    sum += d; double = !double;
  }
  return sum % 10 === 0;
};

const PATTERNS = [
  // Order matters: longer / more specific identifiers first.
  // Lookbehind: szukamy raz na słowo, a nie od każdej litery. Bez niego długi ciąg liter w złośliwym mailu zajmowałby serwer.
  { type: "EMAIL", re: /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  { type: "IBAN", re: /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,4})?\b/g },
  { type: "KONTO", re: /\b\d{2}(?:[ ]?\d{4}){6}\b/g },
  { type: "KARTA", re: /\b(?:\d[ -]?){13,19}\b/g, check: (value) => luhn(value.replace(/\D/g, "")) },
  { type: "PESEL", re: /\b\d{11}\b/g },
  { type: "DOWOD", re: /\b[A-Z]{3}[ ]?\d{6}\b/g },
  { type: "TELEFON", re: /(?:\+|00)?(?:48[ -]?)?\(?\d{2,3}\)?[ -]?\d{3}[ -]?\d{2,3}[ -]?\d{0,3}\b/g, check: (value) => { const n = value.replace(/\D/g, "").length; return n >= 9 && n <= 13; } },
  { type: "ADRES", re: /\b(?:ul\.|ulica|al\.|aleja|os\.|osiedle|pl\.|plac)\s{1,5}[A-ZŁŚŻŹĆŃÓĘĄ][\p{L}.-]{0,40}(?:\s{1,5}[A-ZŁŚŻŹĆŃÓĘĄ][\p{L}.-]{0,40}){0,6}\s{1,5}\d+[A-Za-z]?(?:\s{0,5}\/\s{0,5}\d+[A-Za-z]?)?/gu },
  { type: "KOD", re: /\b\d{2}-\d{3}\b/g },
];

/** Extracts the display name from a "Name <email>" header. */
export function senderDisplayName(sender) {
  const text = String(sender || "").slice(0, 500), open = text.indexOf("<");
  if (open < 1 || !text.includes(">", open)) return "";
  const name = text.slice(0, open).trim().replace(/^"|"$/g, "").trim();
  return name.length >= 3 && /\p{L}/u.test(name) && !name.includes("@") ? name : "";
}

/**
 * Replaces personal data in `text` with tokens. `names` are extra literal
 * strings (e.g. the sender's name) to hide. Returns { text, map } where
 * map is token → original value.
 */
export function redactPersonalData(text, options = {}) {
  const map = {};
  const counters = {};
  const byValue = new Map();
  const tokenFor = (type, value) => {
    const key = `${type}:${value}`;
    if (byValue.has(key)) return byValue.get(key);
    counters[type] = (counters[type] || 0) + 1;
    const token = `[${type}_${counters[type]}]`;
    byValue.set(key, token); map[token] = value;
    return token;
  };
  let output = String(text || "");
  const names = (options.names || []).flatMap((name) => {
    const full = String(name || "").trim();
    if (full.length < 3) return [];
    const parts = full.split(/\s+/).filter((part) => part.length >= 3);
    return [full, ...(parts.length > 1 ? parts : [])];
  }).sort((a, b) => b.length - a.length);
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    output = output.replace(new RegExp(`(?<![\\p{L}])${escaped}(?![\\p{L}])`, "gu"), (value) => tokenFor("OSOBA", value));
  }
  for (const pattern of PATTERNS) {
    output = output.replace(pattern.re, (value) => {
      if (/^\[[A-Z]+_\d+\]$/.test(value)) return value;
      if (pattern.check && !pattern.check(value)) return value;
      return tokenFor(pattern.type, value);
    });
  }
  return { text: output, map };
}

/** Puts the original values back into AI output (only for tokens we issued). */
export function restorePersonalData(text, map) {
  return String(text || "").replace(/\[([A-Z]+)_(\d+)\]/g, (token) => Object.prototype.hasOwnProperty.call(map, token) ? map[token] : token);
}
