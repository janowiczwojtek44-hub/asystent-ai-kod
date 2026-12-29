// Układ wizyt na siatce dnia: zakres godzin i podział nakładających się wizyt na pasy.
import { addDays, atWarsaw, minutesOfDay, dayKey } from "./time.mjs";

/** Część wizyty przypadająca na dany dzień, w minutach. null = ten dzień jej nie dotyczy. */
export function daySpan(visit, day) {
  const start = Date.parse(visit.startsAt), end = Date.parse(visit.endsAt), from = atWarsaw(day).getTime(), to = atWarsaw(addDays(day, 1)).getTime();
  if (end <= from || start >= to) return null;
  return { from: start <= from ? 0 : minutesOfDay(start), to: end >= to ? 1440 : minutesOfDay(end), startsBefore: start < from, endsAfter: end > to };
}

/** Zakres osi godzin: godziny pracy rozciągnięte o wizyty poza nimi, wyrównany do pełnych godzin. */
export function boardRange(windows, spans, { from = 480, to = 1080 } = {}) {
  const open = windows.filter(Boolean), timed = spans.filter(span => span && !(span.from === 0 && span.to === 1440));
  const low = Math.min(...(open.length ? open.map(item => item.from) : [from]), ...timed.map(span => span.from)), high = Math.max(...(open.length ? open.map(item => item.to) : [to]), ...timed.map(span => span.to));
  return { from: Math.max(0, Math.floor(low / 60) * 60), to: Math.min(1440, Math.max(Math.ceil(high / 60) * 60, Math.floor(low / 60) * 60 + 240)) };
}

/** Wizyty z jednej kolumny dostają pas (lane) i liczbę pasów w swojej grupie (lanes), żeby się nie zasłaniały. */
export function layoutColumn(items) {
  const sorted = [...items].sort((left, right) => left.from - right.from || right.to - left.to), placed = [];
  let group = [], groupEnd = -1;
  const close = () => { const lanes = Math.max(0, ...group.map(item => item.lane + 1)); for (const item of group) placed.push({ ...item, lanes }); group = []; };
  for (const item of sorted) {
    if (group.length && item.from >= groupEnd) { close(); groupEnd = -1; }
    const taken = new Set(group.filter(other => other.to > item.from).map(other => other.lane));
    let lane = 0;
    while (taken.has(lane)) lane++;
    group.push({ ...item, lane });
    groupEnd = Math.max(groupEnd, item.to);
  }
  if (group.length) close();
  return placed;
}

/** Najmniejsza szerokość dnia w tygodniu, w pikselach: każda z wizyt o tej samej godzinie dostaje miejsce na imię. 0 = wystarczy zwykła szerokość. */
export function columnMin(items) {
  const lanes = Math.max(1, ...items.map(item => item.lanes));
  return lanes > 1 ? lanes * 62 : 0;
}

/** Pobyt na siatce dni: numer pierwszej kolumny i liczba kolumn, od popołudnia przyjazdu do rana wyjazdu. */
export function staySpan(visit, firstDay, days) {
  const arrival = dayKey(visit.startsAt), departure = dayKey(Date.parse(visit.endsAt) - (minutesOfDay(visit.endsAt) === 0 ? 1 : 0));
  const index = day => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${firstDay}T00:00:00Z`)) / 86400000);
  const from = index(arrival), to = index(departure);
  if (to < 0 || from >= days || (to === 0 && from < 0 && minutesOfDay(visit.endsAt) === 0)) return null;
  return { from: Math.max(-0.5, from), to: Math.min(days - 0.5, to), startsBefore: from < 0, endsAfter: to > days - 1 };
}
