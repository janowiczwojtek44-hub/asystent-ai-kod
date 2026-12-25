// Kalendarz liczymy zawsze w czasie polskim, niezależnie od strefy telefonu czy serwera.
// Dzień to tekst "RRRR-MM-DD", godzina to minuty od północy, chwila to Date albo ISO.

const ZONE = "Europe/Warsaw";
const DAY_MS = 86400000;
const WALL = new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

const WEEKDAYS = ["poniedziałek", "wtorek", "środa", "czwartek", "piątek", "sobota", "niedziela"];
const WEEKDAYS_ON = ["w poniedziałek", "we wtorek", "w środę", "w czwartek", "w piątek", "w sobotę", "w niedzielę"];
const WEEKDAYS_OF = ["poniedziałku", "wtorku", "środy", "czwartku", "piątku", "soboty", "niedzieli"];
const WEEKDAYS_SHORT = ["pn.", "wt.", "śr.", "czw.", "pt.", "sob.", "niedz."];
const MONTHS = ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"];
export const WEEKDAY_NAMES = WEEKDAYS;
export const WEEKDAY_SHORT = WEEKDAYS_SHORT;

const ms = value => value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value);
const dayMs = day => Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10));
const pad = number => String(number).padStart(2, "0");

/** Zegar ścienny w Polsce dla danej chwili, zapisany jako milisekundy „udające” UTC. */
function wallMs(instant) {
  const part = {};
  for (const item of WALL.formatToParts(instant)) part[item.type] = item.value;
  return Date.UTC(+part.year, +part.month - 1, +part.day, +part.hour, +part.minute, +part.second);
}
const offsetAt = instant => wallMs(instant) - Math.floor(instant / 1000) * 1000;

export const isDay = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(dayMs(value)).toISOString().slice(0, 10) === value;

/** Godzina na polskim zegarze danego dnia -> chwila. Minuty mogą wyjść poza dobę. */
export function atWarsaw(day, minutes = 0) {
  const wall = dayMs(day) + minutes * 60000;
  let guess = wall - offsetAt(wall);
  guess = wall - offsetAt(guess);
  return new Date(guess);
}

/** Szybka wersja atWarsaw dla wielu godzin jednego dnia (bez liczenia strefy za każdym razem). */
export function dayClock(day) {
  const morning = offsetAt(dayMs(day)), noon = offsetAt(dayMs(day) + 12 * 3600000), evening = offsetAt(dayMs(day) + 23 * 3600000);
  if (morning === noon && noon === evening) return minutes => minutes >= 0 && minutes < 1440 ? dayMs(day) + minutes * 60000 - noon : atWarsaw(day, minutes).getTime();
  return minutes => minutes >= 240 && minutes < 1440 ? dayMs(day) + minutes * 60000 - noon : atWarsaw(day, minutes).getTime();
}

export const dayKey = instant => new Date(wallMs(ms(instant))).toISOString().slice(0, 10);
export function minutesOfDay(instant) {
  const wall = new Date(wallMs(ms(instant)));
  return wall.getUTCHours() * 60 + wall.getUTCMinutes();
}
export const addDays = (day, count) => new Date(dayMs(day) + count * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (from, to) => Math.round((dayMs(to) - dayMs(from)) / DAY_MS);
/** 1 = poniedziałek … 7 = niedziela. */
export const weekdayOf = day => new Date(dayMs(day)).getUTCDay() || 7;
export const weekStart = day => addDays(day, 1 - weekdayOf(day));
export const dayRange = (day, days = 1) => ({ start: atWarsaw(day).toISOString(), end: atWarsaw(addDays(day, days)).toISOString() });

/** "9:05" albo "09:00:00" -> minuty; null, gdy to nie godzina. "24:00" = koniec dnia. */
export function parseTime(value) {
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(String(value ?? "").trim());
  if (!match) return null;
  const minutes = +match[1] * 60 + +match[2];
  return +match[2] > 59 || minutes > 1440 ? null : minutes;
}
export const minutesLabel = minutes => `${Math.floor(minutes / 60)}:${pad(minutes % 60)}`;
/** Wartość dla pola <input type="time">. */
export const minutesInput = minutes => `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;
export const formatTime = instant => minutesLabel(minutesOfDay(instant));

export function durationLabel(minutes) {
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return [hours ? `${hours} godz.` : "", rest || !hours ? `${rest} min` : ""].filter(Boolean).join(" ");
}

const dayMonth = day => `${+day.slice(8, 10)} ${MONTHS[+day.slice(5, 7) - 1]}`;
/** "środa, 23 grudnia" · short: "śr. 23.12" · full: z rokiem. */
export function formatDay(day, style = "long") {
  const weekday = weekdayOf(day) - 1;
  if (style === "short") return `${WEEKDAYS_SHORT[weekday]} ${+day.slice(8, 10)}.${day.slice(5, 7)}`;
  if (style === "date") return dayMonth(day);
  return `${WEEKDAYS[weekday]}, ${dayMonth(day)}${style === "full" ? ` ${day.slice(0, 4)}` : ""}`;
}
/** "we wtorek, 22 grudnia" — do wstawienia w zdanie. */
export const onDay = day => `${WEEKDAYS_ON[weekdayOf(day) - 1]}, ${dayMonth(day)}`;
/** "soboty, 26 grudnia" — po „do” i „od”. */
export const ofDay = day => `${WEEKDAYS_OF[weekdayOf(day) - 1]}, ${dayMonth(day)}`;
/** "do dziś", "do jutra" albo "do soboty, 26 grudnia". */
export function untilDay(day, today) {
  const distance = daysBetween(today, day);
  return `do ${distance === 0 ? "dziś" : distance === 1 ? "jutra" : ofDay(day)}`;
}
export function relativeDay(day, today) {
  const distance = daysBetween(today, day);
  return distance === 0 ? "dziś" : distance === 1 ? "jutro" : distance === 2 ? "pojutrze" : distance === -1 ? "wczoraj" : onDay(day);
}
