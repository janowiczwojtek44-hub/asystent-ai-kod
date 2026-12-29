// Szybki wpis po polsku, bez AI: „Anna Nowak jutro 14:00 strzyżenie 600100200”.
// Rozpoznane kawałki wymazujemy z tekstu; to, co zostaje, to nazwisko i opis.
import { addDays, isDay, weekdayOf } from "./time.mjs";
import { normalizePhone } from "./phone.mjs";
import { cardChoice } from "./rooms.mjs";
import { plain } from "./slug.mjs";

const MONTHS = [["stycznia", "styczen", "sty"], ["lutego", "luty", "lut"], ["marca", "marzec", "mar"], ["kwietnia", "kwiecien", "kwi"], ["maja", "maj"], ["czerwca", "czerwiec", "cze"], ["lipca", "lipiec", "lip"], ["sierpnia", "sierpien", "sie"], ["wrzesnia", "wrzesien", "wrz"], ["pazdziernika", "pazdziernik", "paz"], ["listopada", "listopad", "lis"], ["grudnia", "grudzien", "gru"]];
const WEEKDAYS = [["poniedzialek", "poniedzialku", "pon", "pn"], ["wtorek", "wtorku", "wto", "wt"], ["sroda", "srode", "sro", "sr"], ["czwartek", "czwartku", "czw"], ["piatek", "piatku", "pia", "pt"], ["sobota", "sobote", "sob"], ["niedziela", "niedziele", "niedz", "nie", "nd"]];
const BLOCKS = { urlop: "Urlop", wolne: "Wolne", przerwa: "Przerwa", blokada: "Zajęte", nieobecnosc: "Nieobecność", zajete: "Zajęte" };
/** Słowa, które nic nie wnoszą do nazwiska ani opisu. */
const FILLERS = new Set(["o", "na", "w", "we", "do", "od", "dla", "z", "ze", "i", "tel", "telefon", "nr", "numer", "godz", "godzina", "godzine", "pan", "pana", "pani", "panu", "umow", "zapisz", "dodaj", "wizyta", "wizyte", "klient", "klientka", "cena", "za", "termin"]);

const pad = value => String(value).padStart(2, "0");
/** Część imienia, która nie zmienia się w odmianie: Kasia → kasi, Marek → mark, Paweł → pawl. */
const nameStem = name => name.replace(/e([kl])$/, "$1").replace(/[aeiouy]$/, "");
const capital = word => word.charAt(0).toLocaleUpperCase("pl") + word.slice(1);

export function parseQuickEntry(input, { today, services = [], resources = [] }) {
  let text = String(input ?? "").normalize("NFC").replace(/\s+/g, " ").trim().slice(0, 300), flat = plain(text);
  const found = { kind: "visit", name: "", phone: "", email: "", day: null, endDay: null, minutes: null, durationMin: null, priceGr: null, serviceId: null, resourceId: null, people: null, title: "", rest: "" };
  /** Szuka wzorca w tekście bez polskich znaków i wymazuje trafienie w obu wersjach (mają tę samą długość). */
  const take = (pattern, apply) => {
    const match = pattern.exec(flat);
    if (!match || apply(match) === false) return false;
    const blank = " ".repeat(match[0].length);
    text = text.slice(0, match.index) + blank + text.slice(match.index + match[0].length);
    flat = flat.slice(0, match.index) + blank + flat.slice(match.index + match[0].length);
    return true;
  };
  const date = (dayNumber, month, year) => {
    let value = `${year || today.slice(0, 4)}-${pad(month)}-${pad(dayNumber)}`;
    if (!year && isDay(value) && value < today) value = `${+today.slice(0, 4) + 1}-${pad(month)}-${pad(dayNumber)}`;
    return isDay(value) ? value : null;
  };

  /** Zakres dni. Początek jest zawsze przed końcem, więc rok liczymy od końca („28.12-2.01”). */
  const range = (from, to) => {
    if (+from.month > 12 || +to.month > 12) return false;
    const end = date(+to.day, +to.month, to.year);
    if (!end) return false;
    const same = `${from.year || end.slice(0, 4)}-${pad(from.month)}-${pad(from.day)}`, start = from.year || same <= end ? same : `${+end.slice(0, 4) - 1}-${pad(from.month)}-${pad(from.day)}`;
    if (!isDay(start) || start > end) return false;
    found.day = start; found.endDay = end;
  };
  const monthNumber = word => MONTHS.findIndex(names => names.includes(word)) + 1;

  take(/[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}/, match => { found.email = match[0]; });
  take(/(?:\+\d{1,3}[\s-]?|00\d{2}[\s-]?|\b48[\s-]?)?\b\d{3}[\s-]?\d{3}[\s-]?\d{3}\b/, match => { const phone = normalizePhone(match[0]); if (!phone) return false; found.phone = phone; });
  take(/\b(\d{1,6})(?:[.,](\d{2}))?\s*(?:zl|pln)\b/, match => { found.priceGr = +match[1] * 100 + +(match[2] || 0); });
  take(/(?:\bdla\s+)?\b(\d{1,3})\s*(?:osoby|osob|osoba|os)\b\.?/, match => { if (+match[1] < 1 || +match[1] > 200) return false; found.people = +match[1]; });

  // Miejsce lub osoba: pokój i stanowisko po nazwie, człowiek tylko po „u”, bo klient może mieć to samo imię.
  const places = resources.filter(resource => resource.kind !== "person"), safe = value => plain(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  // Prawdziwy numer pokoju: „pokój 4”, „nr 4”, „pokój dwuosobowy nr 4”, a gdy zamiast numeru jest nazwa: „poddasze”.
  for (const item of places.filter(resource => resource.room_number)) {
    const number = safe(item.room_number), before = `(?:${safe(item.name)},?\\s*(?:nr\\.?\\s*)?|(?:pokoj|pokoju|pok\\.?|domek|domku)\\s+(?:nr\\.?\\s*)?|nr\\.?\\s*)`;
    if (take(new RegExp(`(?<![a-z0-9])${before}${/^\d/.test(item.room_number) ? "" : "?"}${number}(?![a-z0-9]|[.:]\\d|\\s*-?\\s*os)`), () => { found.resourceId = item.id; })) break;
  }
  if (!found.resourceId) for (const item of places.filter(resource => !resource.twin_of).sort((left, right) => right.name.length - left.name.length)) {
    if (take(new RegExp(`(?<![a-z0-9])${safe(item.name)}(?![a-z0-9])`), () => { found.resourceId = places.some(other => other.twin_of === item.id) ? cardChoice(item.id) : item.id; })) break;
  }
  if (!found.resourceId) take(/\bu\s+([a-z]{3,})\b/, match => {
    const stemIn = name => Math.max(0, ...plain(name).split(/[^a-z]+/).filter(part => part.length >= 3).map(nameStem).filter(stem => match[1].startsWith(stem) && match[1].length <= stem.length + 3).map(stem => stem.length));
    const fits = resources.filter(resource => resource.kind === "person").map(resource => ({ id: resource.id, length: stemIn(resource.name) })).filter(item => item.length), longest = Math.max(0, ...fits.map(item => item.length)), best = fits.filter(item => item.length === longest);
    if (best.length !== 1) return false;
    found.resourceId = best[0].id;
  });
  take(/\b(urlop|wolne|przerwa|blokada|nieobecnosc|zajete)\b/, match => { found.kind = "block"; found.title = BLOCKS[match[1]]; });

  // Data
  const M = MONTHS.flat().sort((left, right) => right.length - left.length).join("|"), TO = "\\s*(?:[-–]|do)\\s*", FROM = "(?<![.:\\d])(?:od\\s+)?";
  void (take(new RegExp(`${FROM}(\\d{1,2})[.](\\d{1,2})(?:[.](\\d{4}))?${TO}(\\d{1,2})[.](\\d{1,2})(?:[.](\\d{4}))?(?![\\d:])`), match => range({ day: match[1], month: match[2], year: match[3] }, { day: match[4], month: match[5], year: match[6] }))
    || take(new RegExp(`${FROM}(\\d{1,2})\\s+(${M})\\b\\.?${TO}(\\d{1,2})\\s+(${M})\\b\\.?(?:\\s+(\\d{4}))?`), match => range({ day: match[1], month: monthNumber(match[2]) }, { day: match[3], month: monthNumber(match[4]), year: match[5] }))
    || take(new RegExp(`${FROM}(\\d{1,2})${TO}(\\d{1,2})[.](0?[1-9]|1[0-2])(?:[.](\\d{4}))?(?![\\d:])`), match => range({ day: match[1], month: match[3], year: match[4] }, { day: match[2], month: match[3], year: match[4] }))
    || take(new RegExp(`${FROM}(\\d{1,2})${TO}(\\d{1,2})\\s+(${M})\\b\\.?(?:\\s+(\\d{4}))?`), match => range({ day: match[1], month: monthNumber(match[3]), year: match[4] }, { day: match[2], month: monthNumber(match[3]), year: match[4] }))
    || take(/\b(\d{1,2})[.](0?[1-9]|1[0-2])[.](\d{4})\b/, match => { found.day = date(+match[1], +match[2], match[3]); })
    || take(/(?<![.:\d])(\d{1,2})[.](0[1-9]|1[0-2])\b(?!\s*[-–:])/, match => { found.day = date(+match[1], +match[2]); })
    || take(/\b(?:dzis|dzisiaj)\b/, () => { found.day = today; })
    || take(/\bpojutrze\b/, () => { found.day = addDays(today, 2); })
    || take(/\bjutro\b/, () => { found.day = addDays(today, 1); })
    || take(/\bza\s+(?:(\d{1,2})\s+)?(dzien|dni|tydzien|tygodnie|tygodni|miesiac)\b/, match => { found.day = addDays(today, (+match[1] || 1) * (match[2].startsWith("ty") ? 7 : match[2].startsWith("m") ? 28 : 1)); })
    || take(new RegExp(`(?<![.:\\d])(\\d{1,2})\\s+(${MONTHS.flat().join("|")})\\b\\.?(?:\\s+(\\d{4}))?`), match => { found.day = date(+match[1], MONTHS.findIndex(names => names.includes(match[2])) + 1, match[3]); }));
  // Dzień tygodnia obok daty („piątek 8.01”) tylko usuwamy, sam — wyznacza najbliższy taki dzień.
  take(new RegExp(`\\b(?:(?:w|we)\\s+)?(?:(?:przyszly|przyszla|nastepny|nastepna|najblizszy|najblizsza)\\s+)?(${WEEKDAYS.flat().sort((left, right) => right.length - left.length).join("|")})\\b\\.?`), match => {
    if (found.day) return;
    const weekday = WEEKDAYS.findIndex(names => names.includes(match[1])) + 1;
    found.day = addDays(today, ((weekday - weekdayOf(today) + 6) % 7) + 1);
  });

  // Liczba nocy zamiast dnia wyjazdu
  take(/(?:\bna\s+)?\b(\d{1,2})\s*(?:noce|nocy|noc|doby|dob|doba)\b/, match => { if (!found.day || found.endDay || +match[1] < 1) return false; found.endDay = addDays(found.day, +match[1]); });

  // Czas trwania
  void (take(/\bpoltorej\s+godziny\b/, () => { found.durationMin = 90; })
    || take(/\bpol\s+godziny\b/, () => { found.durationMin = 30; })
    || take(/\b(\d{1,2})(?:[.,](5))?\s*(?:h|godz|godzina|godziny|godzin)\b\.?/, match => { found.durationMin = +match[1] * 60 + (match[2] ? 30 : 0); })
    || take(/\b(\d{1,3})\s*(?:min|minut|minuty|minute)\b\.?/, match => { found.durationMin = +match[1]; }));

  // Godzina: 14:00, 16.30, 14:00-15:30, „o 9”, „na 14” albo sama liczba po dacie
  const clock = (hour, minute) => +hour > 23 || +(minute || 0) > 59 ? null : +hour * 60 + +(minute || 0);
  void (take(/\b(\d{1,2})[:.](\d{2})\s*[-–]\s*(\d{1,2})[:.](\d{2})\b/, match => {
    const from = clock(match[1], match[2]), to = clock(match[3], match[4]);
    if (from === null || to === null || to <= from) return false;
    found.minutes = from; found.durationMin = to - from;
  })
    || take(/\b(\d{1,2})[:.](\d{2})\b/, match => { const at = clock(match[1], match[2]); if (at === null) return false; found.minutes = at; })
    || take(/\b(?:o|na|godz\.?|godzina|godzine)\s+(\d{1,2})\b(?![.:]?\d)/, match => { const at = clock(match[1]); if (at === null) return false; found.minutes = at; })
    || (found.day !== null && take(/(?:^|\s)(\d{1,2})(?=\s|$)/, match => { if (+match[1] < 6 || +match[1] > 22) return false; found.minutes = +match[1] * 60; })));

  // Usługa: najwięcej pasujących słów (po początku słowa, żeby złapać odmianę)
  let best = null;
  const typed = [...flat.matchAll(/[a-z]{3,}/g)].map(match => ({ word: match[0], at: match.index }));
  for (const service of services) {
    const parts = plain(service.name).split(/[^a-z0-9]+/).filter(part => part.length >= 3);
    const hits = parts.map(part => typed.find(item => item.word === part || (part.length >= 5 && item.word.length >= 5 && item.word.slice(0, 5) === part.slice(0, 5)))).filter(Boolean);
    const score = hits.length + (parts.length ? hits.length / parts.length : 0);
    if (hits.length && (!best || score > best.score)) best = { score, hits, id: service.id };
  }
  if (best) {
    found.serviceId = best.id;
    for (const hit of best.hits) text = text.slice(0, hit.at) + " ".repeat(hit.word.length) + text.slice(hit.at + hit.word.length);
  }

  // Reszta: nazwisko (słowa wielką literą), dalej opis. Małe słowa giną na brzegach, a w środku zdania zostają („przyjadą z psem”).
  const filler = word => FILLERS.has(plain(word).replace(/\.$/, "")), all = text.split(/[\s,;()]+/).map(word => word.replace(/^[^\p{L}\d]+|[^\p{L}\d.]+$/gu, "")).filter(Boolean);
  const phrase = list => { let from = 0, to = list.length; while (from < to && filler(list[from])) from++; while (to > from && filler(list[to - 1])) to--; return list.slice(from, to).join(" "); };
  const words = found.kind === "block" ? all : all.slice(all.findIndex(word => !filler(word)));
  found.rest = phrase(all);
  if (found.kind === "block") { if (found.rest) found.title = `${found.title}: ${found.rest}`; return found; }
  const start = words.findIndex(word => /^\p{Lu}/u.test(word));
  if (start >= 0) {
    let end = start;
    while (end < words.length && end - start < 3 && /^\p{Lu}/u.test(words[end])) end++;
    found.name = words.slice(start, end).join(" ");
    found.title = [phrase(words.slice(0, start)), phrase(words.slice(end))].filter(Boolean).join(" ");
  } else {
    const named = words.filter(word => !filler(word)).slice(0, 2), last = named.length ? words.indexOf(named[named.length - 1]) + 1 : 0;
    found.name = named.map(capital).join(" ");
    found.title = phrase(words.slice(last));
  }
  return found;
}
