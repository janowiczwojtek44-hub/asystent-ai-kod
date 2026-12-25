// Godziny otwarcia w kilku wierszach: dni z tymi samymi godzinami łączymy, np. "pn.–pt. 9:00–17:00".
import { minutesLabel, parseTime, WEEKDAY_SHORT } from "./time.mjs";

/** Wiersze od poniedziałku. Dni zamknięte łączymy tak samo; firma zamknięta cały tydzień = pusta lista. */
export function openingLines(hours) {
  const text = weekday => {
    const row = (hours || []).find(item => Number(item.weekday) === weekday), from = parseTime(row?.opens_at), to = parseTime(row?.closes_at);
    return row?.is_open && from !== null && to !== null && to > from ? `${minutesLabel(from)}–${minutesLabel(to)}` : "";
  };
  const groups = [];
  for (let weekday = 1; weekday <= 7; weekday += 1) {
    const time = text(weekday), last = groups.at(-1);
    if (last && last.time === time) last.to = weekday; else groups.push({ from: weekday, to: weekday, time });
  }
  if (groups.every(group => !group.time)) return [];
  const name = weekday => WEEKDAY_SHORT[weekday - 1];
  return groups.map(({ from, to, time }) => ({ days: from === to ? name(from) : `${name(from)}–${name(to)}`, time: time || "zamknięte" }));
}
