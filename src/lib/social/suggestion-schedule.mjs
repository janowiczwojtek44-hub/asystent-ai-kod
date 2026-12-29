function partsAt(date, timezone) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  return Object.fromEntries(parts.filter(p => p.type !== "literal").map(p => [p.type, Number(p.value)]));
}

/** Convert a local wall-clock time to a UTC instant, correcting for DST offsets. */
function localInstant(year, month, day, hour, minute, timezone) {
  let guess = Date.UTC(year, month - 1, day, hour, minute);
  for (let i = 0; i < 3; i++) {
    const p = partsAt(new Date(guess), timezone);
    const represented = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    guess += Date.UTC(year, month - 1, day, hour, minute) - represented;
  }
  return new Date(guess);
}

export function nextSuggestionRun({ intervalDays, localTime, timezone, now = new Date() }) {
  if (!Number.isInteger(intervalDays) || intervalDays < 1 || intervalDays > 30) throw new Error("invalid_interval");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(localTime)) throw new Error("invalid_time");
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }); } catch { throw new Error("invalid_timezone"); }
  const current = partsAt(now, timezone);
  const [hour, minute] = localTime.split(":").map(Number);
  const candidate = localInstant(current.year, current.month, current.day, hour, minute, timezone);
  const first = candidate > now ? candidate : localInstant(current.year, current.month, current.day + intervalDays, hour, minute, timezone);
  return first.toISOString();
}
