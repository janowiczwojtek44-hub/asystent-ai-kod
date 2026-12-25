// Czas polski w planowaniu wiadomości. W bazie trzymamy UTC, a w interfejsie
// pokazujemy i przyjmujemy godziny „czasu polskiego” — niezależnie od tego,
// jaką strefę ma ustawioną telefon czy komputer użytkownika.

export const WARSAW = "Europe/Warsaw";

function wallParts(date) {
  const values = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: WARSAW, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(date).map(part => [part.type, part.value]));
  return { year: +values.year, month: +values.month, day: +values.day, hour: +values.hour, minute: +values.minute, second: +values.second };
}

function offsetMs(date) {
  const p = wallParts(date);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(date.getTime() / 1000) * 1000;
}

/** "2026-12-06T14:30" (godzina w Polsce) -> ISO w UTC. Zwraca "" dla złej wartości. */
export function warsawInputToIso(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(value || ""));
  if (!match) return "";
  const wall = Date.UTC(+match[1], +match[2] - 1, +match[3], +match[4], +match[5]);
  let guess = wall - offsetMs(new Date(wall));
  guess = wall - offsetMs(new Date(guess));
  const date = new Date(guess);
  return Number.isFinite(date.getTime()) ? date.toISOString() : "";
}

/** Chwila -> wartość pola datetime-local w czasie polskim, np. "2026-12-06T14:30". */
export function isoToWarsawInput(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const p = wallParts(date);
  const pad = number => String(number).padStart(2, "0");
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** Następna pełna godzina (plus `hours - 1`) jako wartość pola, w czasie polskim. */
export function nextHourWarsawInput(hours = 1, now = new Date()) {
  const date = new Date(now.getTime() + hours * 3600000);
  const value = isoToWarsawInput(date);
  return value ? `${value.slice(0, 14)}00` : "";
}

/** "dziś o 14:30", "jutro o 9:00" albo "8 grudnia o 14:30" — zawsze w czasie polskim. */
export function formatWarsaw(value, now = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const time = new Intl.DateTimeFormat("pl-PL", { timeZone: WARSAW, hour: "2-digit", minute: "2-digit" }).format(date);
  const dayKey = instant => isoToWarsawInput(instant).slice(0, 10);
  const day = dayKey(date);
  if (day === dayKey(now)) return `dziś o ${time}`;
  if (day === dayKey(new Date(now.getTime() + 86400000))) return `jutro o ${time}`;
  if (day === dayKey(new Date(now.getTime() - 86400000))) return `wczoraj o ${time}`;
  const sameYear = wallParts(date).year === wallParts(now).year;
  const dateText = new Intl.DateTimeFormat("pl-PL", { timeZone: WARSAW, day: "numeric", month: "long", ...(sameYear ? {} : { year: "numeric" }) }).format(date);
  return `${dateText} o ${time}`;
}
