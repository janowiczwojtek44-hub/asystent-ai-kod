// Zwolnione terminy: którą godzinę zaproponować komu i co powiedzieć właścicielowi. Bez bazy i bez AI.
import { money } from "./money.mjs";
import { dayKey } from "./time.mjs";
import { pluralPl } from "../plural-pl.mjs";

/**
 * Godzina dla jednej osoby: wolna, zahaczająca o zwolniony termin i jak najbliższa jego początku.
 * Krótsza usługa zmieści się w środku, a dłuższa tylko wtedy, gdy obok też jest wolne; to już policzył kalendarz.
 */
export function pickSlot(slots, { startsAt, endsAt }) {
  const from = Date.parse(startsAt), to = Date.parse(endsAt), away = slot => Math.abs(Date.parse(slot.start) - from);
  return slots.filter(slot => Date.parse(slot.start) < to && Date.parse(slot.end) > from).sort((left, right) => away(left) - away(right) || Date.parse(left.start) - Date.parse(right.start))[0] || null;
}

const people = count => `${count} ${pluralPl(count, ["osobie", "osobom", "osobom"])}`;

/** Co się dzieje ze zwolnionym terminem, jednym zdaniem. Puste, gdy nie ma o czym mówić. */
export function openingWords(opening) {
  if (!opening) return "";
  if (opening.status === "new") return "Za chwilę zaproponujemy ten termin osobom, które chcą przyjść wcześniej.";
  if (opening.status === "offered") return `Zaproponowaliśmy ten termin ${people(opening.offered)}. Kto pierwszy kliknie, ten ma.`;
  if (opening.status === "taken") return `Ten termin wzięła już inna osoba${opening.takenBy ? `: ${opening.takenBy}` : ""}.`;
  return opening.offered ? "Nikt nie wziął tego terminu." : "Tej godziny nie było komu zaproponować.";
}

/** Zapełnione dziś luki: ile i za ile. Liczymy tylko miejsca po odwołanych wizytach, a nie każde przełożenie po drodze. */
export function recovered(openings, day) {
  const filled = openings.filter(item => item.status === "taken" && item.cause === "cancelled" && item.takenAt && dayKey(item.takenAt) === day);
  return { count: filled.length, gr: filled.reduce((sum, item) => sum + (item.recoveredGr || 0), 0) };
}

/** „Odzyskane dziś: 180 zł. Miejsce po odwołanej wizycie zajęła inna osoba.” */
export function recoveredText({ count, gr }) {
  if (!count) return "";
  const what = count === 1 ? "Miejsce po odwołanej wizycie zajęła inna osoba." : `${pluralPl(count, ["", "Zapełniły", "Zapełniło"])} się ${count} ${pluralPl(count, ["", "miejsca", "miejsc"])} po odwołanych wizytach.`;
  return gr ? `Odzyskane dziś: ${money(gr)}. ${what}` : `${what} Dziś, bez Twojej pracy.`;
}
