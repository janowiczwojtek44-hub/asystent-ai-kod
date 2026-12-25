/**
 * Kontekst „co się dzieje” dla propozycji postów: pora roku, nadchodzące okazje
 * w Polsce i tematy, których Polacy właśnie szukają (Google Trends).
 */

const DAY = 86400000;
const WEEKDAYS = ["niedziela", "poniedziałek", "wtorek", "środa", "czwartek", "piątek", "sobota"];
const MONTHS = ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"];
const QUIET = "Dzień zadumy: tylko z szacunkiem, bez sprzedaży i promocji.";

/** Niedziela Wielkanocna (algorytm Meeusa/Jonesa/Butchera), jako dzień UTC. */
export function easterSunday(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return Date.UTC(year, month - 1, day);
}

const utc = (year, month, day) => Date.UTC(year, month - 1, day);
const iso = time => new Date(time).toISOString().slice(0, 10);

function blackFriday(year) {
  const first = new Date(utc(year, 11, 1)).getUTCDay();
  const firstThursday = 1 + ((4 - first + 7) % 7);
  return utc(year, 11, firstThursday + 21 + 1);
}
function schoolEnd(year) {
  let time = utc(year, 6, 21);
  while (new Date(time).getUTCDay() !== 5) time += DAY;
  return time;
}
function schoolStart(year) {
  let time = utc(year, 9, 1);
  const weekday = new Date(time).getUTCDay();
  if (weekday === 5 || weekday === 6 || weekday === 0) while (new Date(time).getUTCDay() !== 1) time += DAY;
  return time;
}

/** Okazje w danym roku: święta, dni handlowe i zwyczajowe okazje do posta. */
export function polishOccasions(year) {
  const easter = easterSunday(year);
  const list = [
    [utc(year, 1, 1), "Nowy Rok"],
    [utc(year, 1, 6), "Trzech Króli"],
    [utc(year, 1, 21), "Dzień Babci"],
    [utc(year, 1, 22), "Dzień Dziadka"],
    [easter - 52 * DAY, "Tłusty Czwartek"],
    [utc(year, 2, 14), "Walentynki"],
    [utc(year, 3, 8), "Dzień Kobiet"],
    [utc(year, 3, 21), "Pierwszy dzień wiosny"],
    [utc(year, 4, 1), "Prima aprilis"],
    [easter, "Wielkanoc"],
    [utc(year, 4, 22), "Dzień Ziemi"],
    [utc(year, 5, 1), "Majówka"],
    [utc(year, 5, 26), "Dzień Matki"],
    [utc(year, 6, 1), "Dzień Dziecka"],
    [easter + 60 * DAY, "Boże Ciało"],
    [utc(year, 6, 21), "Pierwszy dzień lata"],
    [utc(year, 6, 23), "Dzień Ojca"],
    [schoolEnd(year), "Koniec roku szkolnego i początek wakacji"],
    [utc(year, 8, 15), "Święto Wojska Polskiego"],
    [schoolStart(year), "Początek roku szkolnego"],
    [utc(year, 9, 23), "Pierwszy dzień jesieni"],
    [utc(year, 9, 30), "Dzień Chłopaka"],
    [utc(year, 10, 14), "Dzień Nauczyciela"],
    [utc(year, 10, 31), "Halloween"],
    [utc(year, 11, 1), "Wszystkich Świętych", QUIET],
    [utc(year, 11, 11), "Święto Niepodległości"],
    [blackFriday(year), "Black Friday"],
    [blackFriday(year) + 3 * DAY, "Cyber Monday"],
    [utc(year, 11, 29), "Andrzejki"],
    [utc(year, 12, 6), "Mikołajki"],
    [utc(year, 12, 21), "Pierwszy dzień zimy"],
    [utc(year, 12, 24), "Wigilia"],
    [utc(year, 12, 25), "Boże Narodzenie"],
    [utc(year, 12, 31), "Sylwester"],
  ];
  return list.map(([time, name, note]) => ({ date: iso(time), time, name, ...(note ? { note } : {}) })).sort((left, right) => left.time - right.time);
}

/** Lokalna data (rok, miesiąc, dzień, dzień tygodnia) w podanej strefie. */
export function localDate(now, timeZone = "Europe/Warsaw") {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now).map(part => [part.type, part.value]));
  const time = utc(Number(parts.year), Number(parts.month), Number(parts.day));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), time };
}

export function seasonOf(month) {
  return month === 12 || month <= 2 ? "zima" : month <= 5 ? "wiosna" : month <= 8 ? "lato" : "jesień";
}

/** Okazje od dziś do `days` dni naprzód (włącznie z dzisiejszą). */
export function upcomingOccasions(now, { timeZone = "Europe/Warsaw", days = 21 } = {}) {
  const today = localDate(now, timeZone);
  const all = [...polishOccasions(today.year), ...polishOccasions(today.year + 1)];
  return all.filter(item => item.time >= today.time && item.time <= today.time + days * DAY)
    .map(({ time, ...item }) => ({ ...item, inDays: Math.round((time - today.time) / DAY) }));
}

function decode(value) {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&quot;/g, "\"").replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

/** Tematy z kanału RSS Google Trends: hasło i pierwszy nagłówek newsa. */
export function parseTrendsRss(xml, limit = 12) {
  if (typeof xml !== "string") return [];
  const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
  const out = [];
  for (const item of items) {
    const topic = decode(item.match(/<title>([\s\S]*?)<\/title>/)?.[1] || "").slice(0, 100);
    const headline = decode(item.match(/<ht:news_item_title>([\s\S]*?)<\/ht:news_item_title>/)?.[1] || "").slice(0, 160);
    if (topic && !out.some(existing => existing.topic === topic)) out.push(headline ? { topic, headline } : { topic });
    if (out.length >= limit) break;
  }
  return out;
}

export const TRENDS_URL = "https://trends.google.com/trending/rss?geo=PL";

/** Pobiera trendy z Polski; przy błędzie lub braku odpowiedzi zwraca pustą listę. */
export async function fetchPolishTrends(fetchImpl = fetch, timeoutMs = 4000) {
  try {
    const response = await fetchImpl(TRENDS_URL, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: "application/rss+xml, application/xml", "user-agent": "Mozilla/5.0 (compatible; AsystentAI/1.0)" } });
    if (!response.ok) return [];
    return parseTrendsRss((await response.text()).slice(0, 400000));
  } catch {
    return [];
  }
}

/** Kontekst dołączany do briefu propozycji. */
export function buildContentContext(now, { timeZone = "Europe/Warsaw", trends = [] } = {}) {
  const today = localDate(now, timeZone);
  const weekday = WEEKDAYS[new Date(today.time).getUTCDay()];
  return {
    today: `${weekday}, ${today.day} ${MONTHS[today.month - 1]} ${today.year}`,
    season: seasonOf(today.month),
    upcomingOccasions: upcomingOccasions(now, { timeZone }),
    trendingInPoland: trends,
  };
}
