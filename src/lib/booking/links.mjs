// Podpisane linki do wizyty i do kalendarza. Nic nie zapisujemy w bazie: link zawiera identyfikator
// i podpis HMAC z klucza serwera (osobna etykieta na każdy rodzaj linku). Tylko serwer.
import { createHmac, timingSafeEqual } from "node:crypto";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const toBytes = id => Buffer.from(id.replace(/-/g, ""), "hex");
const toUuid = bytes => bytes.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");

function sign(label, payload, key) {
  if (typeof key !== "string" || Buffer.from(key, "base64").length < 32) throw new Error("Brak klucza serwera do podpisywania linków.");
  const derived = createHmac("sha256", Buffer.from(key, "base64")).update(`asystent-ai/${label}/v1`).digest();
  return createHmac("sha256", derived).update(payload).digest().subarray(0, 16);
}
function open(label, token, size, key) {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{20,80}$/.test(token)) return null;
  const bytes = Buffer.from(token, "base64url");
  if (bytes.length !== size + 16 || bytes.toString("base64url") !== token) return null;
  const payload = bytes.subarray(0, size);
  return timingSafeEqual(bytes.subarray(size), sign(label, payload, key)) ? payload : null;
}

export function visitToken(visitId, key) {
  if (!UUID.test(visitId)) throw new Error("Nieprawidłowa wizyta.");
  const payload = toBytes(visitId);
  return Buffer.concat([payload, sign("wizyta", payload, key)]).toString("base64url");
}
/**
 * Link pokazywany na ekranie zaraz po rezerwacji. Telefonu i e-maila z formularza nikt nie sprawdził, więc ten link pozwala zmienić tę jedną rezerwację,
 * ale nie kartotekę klienta. Pełny link (visitToken) dostaje tylko ten, do kogo wysłaliśmy wiadomość.
 */
export function shownVisitToken(visitId, key) {
  if (!UUID.test(visitId)) throw new Error("Nieprawidłowa wizyta.");
  const payload = toBytes(visitId);
  return Buffer.concat([payload, sign("wizyta-ekran", payload, key)]).toString("base64url");
}
/** Której wizyty dotyczy link i czy przyszedł w wiadomości, a nie z ekranu po rezerwacji. */
export function readVisitLink(token, key) {
  const sent = open("wizyta", token, 16, key);
  if (sent) return { visitId: toUuid(sent), fromMessage: true };
  const shown = open("wizyta-ekran", token, 16, key);
  return shown ? { visitId: toUuid(shown), fromMessage: false } : null;
}

export function feedToken(organizationId, version, key) {
  if (!UUID.test(organizationId)) throw new Error("Nieprawidłowa firma.");
  const payload = Buffer.concat([toBytes(organizationId), Buffer.from([version >> 8, version & 255])]);
  return Buffer.concat([payload, sign("kalendarz", payload, key)]).toString("base64url");
}
export function readFeedToken(token, key) {
  const payload = open("kalendarz", token, 18, key);
  return payload ? { organizationId: toUuid(payload.subarray(0, 16)), version: payload[16] * 256 + payload[17] } : null;
}

/** Skrót adresu sieciowego do limitu nadużyć. Codziennie inny, więc nie da się po nim śledzić ludzi. */
export const requestHash = (address, day, organizationId, key) => sign("limit", Buffer.from(`${day}|${organizationId}|${address}`, "utf8"), key).toString("base64url");
