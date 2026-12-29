// Okresy w Statystykach: tydzień, miesiąc albo rok, zawsze w pełnych polskich dniach.
import { addDays, atWarsaw, daysBetween, formatDay, isDay, weekStart } from "../booking/time.mjs";

export const PERIODS = [["tydzien", "Tydzień"], ["miesiac", "Miesiąc"], ["rok", "Rok"]];
const MONTHS = ["styczeń", "luty", "marzec", "kwiecień", "maj", "czerwiec", "lipiec", "sierpień", "wrzesień", "październik", "listopad", "grudzień"];
const IN_MONTH = ["W styczniu", "W lutym", "W marcu", "W kwietniu", "W maju", "W czerwcu", "W lipcu", "W sierpniu", "We wrześniu", "W październiku", "W listopadzie", "W grudniu"];
const pad = value => String(value).padStart(2, "0");

function bounds(kind, day) {
  const year = +day.slice(0, 4), month = +day.slice(5, 7);
  if (kind === "tydzien") { const from = weekStart(day); return { from, to: addDays(from, 7) }; }
  if (kind === "rok") return { from: `${year}-01-01`, to: `${year + 1}-01-01` };
  return { from: `${year}-${pad(month)}-01`, to: month === 12 ? `${year + 1}-01-01` : `${year}-${pad(month + 1)}-01` };
}

/** „1–22 listopada”, „30 listopada – 6 grudnia”; rok tylko wtedy, gdy nie jest bieżący. */
export function daysLabel(from, last, today = last) {
  const right = formatDay(last, "date"), year = last.slice(0, 4) === today.slice(0, 4) ? "" : ` ${last.slice(0, 4)}`;
  if (from === last) return `${right}${year}`;
  return from.slice(0, 7) === last.slice(0, 7) ? `${+from.slice(8)}–${right}${year}` : `${formatDay(from, "date")} – ${right}${year}`;
}

/**
 * Wybrany okres i ten, z którym go porównujemy. Trwający okres porównujemy z taką samą częścią poprzedniego
 * (do tej samej chwili), bo cały poprzedni miesiąc zawsze wyglądałby lepiej niż trzy tygodnie bieżącego.
 */
export function statsPeriod({ kind, day, now, today }) {
  const type = PERIODS.some(([key]) => key === kind) ? kind : "miesiac";
  const { from, to } = bounds(type, isDay(day) && day <= today ? day : today);
  const current = today < to, before = bounds(type, addDays(from, -1));
  const start = atWarsaw(from), end = atWarsaw(to), compareStart = atWarsaw(before.from), compareEnd = atWarsaw(before.to);
  const until = current ? new Date(Math.min(compareStart.getTime() + (new Date(now).getTime() - start.getTime()), compareEnd.getTime())) : compareEnd;
  const lastCompared = current ? [addDays(before.from, daysBetween(from, today)), addDays(before.to, -1)].sort()[0] : addDays(before.to, -1);
  const year = from.slice(0, 4), thisYear = year === today.slice(0, 4), last = type === "tydzien" && !current && addDays(to, 7) > today;
  return {
    kind: type, from, to, current, start: start.toISOString(), end: end.toISOString(),
    compare: { from: before.from, start: compareStart.toISOString(), end: until.toISOString(), label: type === "rok" && !current ? `${before.from.slice(0, 4)}` : daysLabel(before.from, lastCompared, today) },
    previousDay: before.from, nextDay: current ? null : to,
    label: type === "rok" ? year : type === "miesiac" ? `${MONTHS[+from.slice(5, 7) - 1]} ${year}` : daysLabel(from, addDays(to, -1), today),
    sentence: type === "rok" ? (current ? "W tym roku" : `W ${year} roku`)
      : type === "miesiac" ? `${IN_MONTH[+from.slice(5, 7) - 1]}${thisYear ? "" : ` ${year}`}`
      : current ? "W tym tygodniu" : last ? "W zeszłym tygodniu" : `W tygodniu ${daysLabel(from, addDays(to, -1), today)}`,
  };
}

/** Zmiana słowami: „o 12 więcej”, „o 3 mniej”, „tyle samo”. Sam znak plus lub minus bywa mylony z kwotą. */
export function change(value, before, format = String) {
  const difference = value - before;
  return difference ? `o ${format(Math.abs(difference))} ${difference > 0 ? "więcej" : "mniej"}` : "tyle samo";
}

/** Okrągła górna granica osi, której połowa też jest liczbą całkowitą. */
export function axisTop(max) {
  const base = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, max))) - 0);
  return [2, 4, 6, 8, 10, 20, 30, 40, 50, 60, 80, 100].map(step => (base >= 10 ? step * base / 10 : step)).find(top => top >= max && top % 2 === 0) || max;
}
