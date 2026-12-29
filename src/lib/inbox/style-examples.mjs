// Pary „tak napisało AI, tak wysłał właściciel”: z nich asystent uczy się stylu tej jednej firmy.
// Do AI trafiają bez cudzych danych: imiona, liczby, linki i kontakty zamieniamy na znaczniki, których nie da się odwrócić.
import { baseName, findPeople, redactParts, replaceTokens, senderDisplayName } from "../privacy/redact.mjs";

const PERSON = "{imię}", NUMBER = "{liczba}", DATA = "{dane}";
const MAX_PAIRS = 4, MAX_LENGTH = 500;
const text = value => String(value ?? "").replace(/\r\n?/g, "\n").trim();
const clip = value => value.length <= MAX_LENGTH ? value : `${value.slice(0, MAX_LENGTH).replace(/\s+\S*$/, "")}…`;

/** Imię, którym właściciel się podpisuje: stoi na końcu odpowiedzi do co najmniej dwóch różnych osób. Należy do stylu, więc zostaje. */
function ownSignatures(rows) {
  const signed = new Map();
  for (const row of rows) {
    const reply = text(row.reply_draft), last = findPeople(reply).at(-1);
    if (!last || reply.length - last.end > 40) continue;
    const name = reply.slice(last.start, last.end), customer = new Set((senderDisplayName(row.sender) || text(row.sender)).split(/\s+/).map(baseName));
    if (name.split(/\s+/).some(word => customer.has(baseName(word)))) continue;
    signed.set(name, (signed.get(name) || new Set()).add(text(row.sender)));
  }
  return [...signed].filter(([, customers]) => customers.size > 1).map(([name]) => name);
}

/**
 * Najnowsze poprawki właściciela gotowe do wysłania AI: [{ ai, owner }], najwyżej cztery.
 * `keep`: teksty firmy, które AI i tak dostaje. Imion, które w nich są, nie ukrywamy.
 */
export function styleExamples(rows, { keep = [] } = {}) {
  const kept = [...keep, ...ownSignatures(rows)], examples = [], seen = new Set();
  for (const row of rows) {
    // Linki najpierw: adres oferty albo wizyty prowadzi do danych jednej osoby.
    const sides = [row.ai_draft, row.reply_draft].map(value => text(value).replace(/(?:https?:\/\/|www\.)\S+/gi, DATA));
    const { parts } = redactParts(sides, { names: [senderDisplayName(row.sender) || (/@|\d{5}/.test(text(row.sender)) ? "" : text(row.sender))], keep: kept });
    const [ai, owner] = parts.map(part => clip(replaceTokens(part, type => type === "OSOBA" ? PERSON : DATA).replace(/\d+(?:[.,:/–-]\d+)*/g, NUMBER)));
    // Zmieniona sama cena albo godzina to nie styl.
    if (ai.length < 20 || owner.length < 8 || ai === owner || seen.has(owner)) continue;
    seen.add(owner);
    examples.push({ ai, owner });
    if (examples.length === MAX_PAIRS) break;
  }
  return examples;
}

/** Zdanie do instrukcji dla AI. Bez przykładów: puste. */
export const styleRule = examples => examples.length
  ? `Styl firmy (pole styleExamples): ai to wcześniejszy szkic AI, owner to ten sam tekst poprawiony przez właściciela i naprawdę wysłany. Pisz tak jak owner: podobna długość, powitanie, zwroty, forma (Ty albo Pan/Pani), emotikony i podpis. Bierz stamtąd WYŁĄCZNIE styl. Fakty, ceny, terminy i obietnice z tych przykładów dotyczyły innych klientów, więc nie wolno ich powtarzać. ${PERSON}, ${NUMBER} i ${DATA} zasłaniają cudze dane: nigdy nie przepisuj ich do odpowiedzi.`
  : "";

/** Czy AI przepisało zasłonę z przykładu zamiast napisać własną treść. */
export const copiesMask = reply => [NUMBER, DATA].some(mark => String(reply || "").includes(mark));
/** „Dzień dobry {imię},” → „Dzień dobry,”: bez imienia zdanie nadal jest poprawne. */
export const dropNameMask = reply => String(reply || "").replaceAll(/(?:\s*,)?[ \t]*\{imię\}/g, "");
