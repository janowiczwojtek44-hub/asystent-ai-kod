/** Input masks used by <MaskedInput>. Each takes raw typed text and returns the formatted value. */

const digits = value => String(value ?? "").replace(/\D/g, "");

/** dd.mm.rrrr */
export function maskDate(value) {
  const d = digits(value).slice(0, 8);
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4, 8)].filter(Boolean).join(".");
}

/** +48 600 700 800 (Polish mobile/landline, 9 digits). */
export function maskPhone(value) {
  let d = digits(value);
  if (d.startsWith("48") && d.length > 9) d = d.slice(2);
  d = d.slice(0, 9);
  const groups = [d.slice(0, 3), d.slice(3, 6), d.slice(6, 9)].filter(Boolean).join(" ");
  return groups ? `+48 ${groups}` : "";
}

/** 66-340 */
export function maskPostalCode(value) {
  const d = digits(value).slice(0, 5);
  return d.length > 2 ? `${d.slice(0, 2)}-${d.slice(2)}` : d;
}

/** 123-456-32-18 */
export function maskNip(value) {
  const d = digits(value).slice(0, 10);
  return [d.slice(0, 3), d.slice(3, 6), d.slice(6, 8), d.slice(8, 10)].filter(Boolean).join("-");
}

/** "1250,5" → "1 250,5"; keeps at most two decimals. Display-only grouping. */
export function maskMoney(value) {
  const text = String(value ?? "").replace(/[^\d,.]/g, "").replace(".", ",");
  const [whole = "", ...rest] = text.split(",");
  const decimals = rest.join("").slice(0, 2);
  const grouped = whole.replace(/^0+(?=\d)/, "").replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return text.includes(",") ? `${grouped || "0"},${decimals}` : grouped;
}

export function isValidDate(value) {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(String(value));
  if (!match) return false;
  const [, dd, mm, yyyy] = match.map(Number);
  const date = new Date(Date.UTC(yyyy, mm - 1, dd));
  return date.getUTCFullYear() === yyyy && date.getUTCMonth() === mm - 1 && date.getUTCDate() === dd;
}

export function isValidPhone(value) { return digits(value).replace(/^48(?=\d{9}$)/, "").length === 9; }
export function isValidPostalCode(value) { return /^\d{2}-\d{3}$/.test(String(value)); }

/** NIP checksum (weights 6,5,7,2,3,4,5,6,7). */
export function isValidNip(value) {
  const d = digits(value);
  if (d.length !== 10) return false;
  const weights = [6, 5, 7, 2, 3, 4, 5, 6, 7];
  const sum = weights.reduce((total, weight, index) => total + weight * Number(d[index]), 0);
  return sum % 11 === Number(d[9]);
}

export const MASKS = { date: maskDate, phone: maskPhone, postal: maskPostalCode, nip: maskNip, money: maskMoney };
export const VALIDATORS = { date: isValidDate, phone: isValidPhone, postal: isValidPostalCode, nip: isValidNip, money: value => /^\d[\d ]*(,\d{1,2})?$/.test(String(value)) };
export const PLACEHOLDERS = { date: "dd.mm.rrrr", phone: "+48 600 700 800", postal: "00-000", nip: "000-000-00-00", money: "0,00" };
export const ERRORS = { date: "Wpisz datę w formacie dd.mm.rrrr.", phone: "Numer telefonu ma 9 cyfr.", postal: "Kod pocztowy ma format 00-000.", nip: "Ten NIP ma błędną sumę kontrolną.", money: "Wpisz kwotę, np. 1 250,00." };
