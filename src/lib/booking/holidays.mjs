// Dni ustawowo wolne od pracy w Polsce. Wigilia jest wolna od 2025 roku, więc razem jest ich 14.
import { easterSunday } from "../content/occasions.mjs";

const DAY_MS = 86400000;
const iso = time => new Date(time).toISOString().slice(0, 10);
const cache = new Map();

export function polishHolidays(year) {
  const known = cache.get(year);
  if (known) return known;
  const easter = easterSunday(year);
  const list = [
    [`${year}-01-01`, "Nowy Rok"], [`${year}-01-06`, "Trzech Króli"],
    [iso(easter), "Wielkanoc"], [iso(easter + DAY_MS), "Poniedziałek Wielkanocny"],
    [`${year}-05-01`, "Święto Pracy"], [`${year}-05-03`, "Święto Konstytucji 3 Maja"],
    [iso(easter + 49 * DAY_MS), "Zielone Świątki"], [iso(easter + 60 * DAY_MS), "Boże Ciało"],
    [`${year}-08-15`, "Wniebowzięcie NMP"], [`${year}-11-01`, "Wszystkich Świętych"], [`${year}-11-11`, "Święto Niepodległości"],
    [`${year}-12-24`, "Wigilia"], [`${year}-12-25`, "Boże Narodzenie"], [`${year}-12-26`, "Drugi dzień świąt"],
  ].map(([day, name]) => ({ day, name }));
  cache.set(year, list);
  return list;
}

export const holidayName = day => polishHolidays(+day.slice(0, 4)).find(item => item.day === day)?.name || "";
