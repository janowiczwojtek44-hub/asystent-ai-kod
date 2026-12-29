// Pytanie klienta o termin → fakty z kalendarza dla szkicu odpowiedzi i gotowe zdanie. Bez AI i bez danych klientów.
import { daysBetween, formatDay, minutesLabel, onDay } from "./time.mjs";
import { parseQuickEntry } from "./quick-entry.mjs";
import { plain } from "./slug.mjs";
import { money } from "./money.mjs";
import { normalizePhone } from "./phone.mjs";
import { spread } from "./share.mjs";
import { readableMessage } from "../inbox/readable.mjs";

const TIME_WORDS = /\b(?:termin\w*|wizyt\w*|umow\w*|umaw\w*|zapis\w*|zarezerw\w*|rezerw\w*|wolne|wolny\w*|wolna|dostepn\w*|kiedy|nocleg\w*|pobyt\w*|przyjechac|przyjsc|wpasc|grafik\w*|kalendarz\w*|appointment|booking|available|availability)\b/;
const PRICE_WORDS = /\b(?:ile (?:kosztuj\w*|zaplac\w*|bierze\w*|za|wynosi|wyjdzie)|koszt\w*|cen(?:a|e|y|nik\w*)|po ile|jaki koszt|price|how much)\b/;
const OFFER_WORDS = /\b(?:pok(?:oj|oje|oju|oi)|domek|domk\w*|apartament\w*|parking\w*|wi-?fi|internet|psem|psa|pies|psy|psami|kot\w?|kotem|zwierz\w*|kuchni\w*|aneks\w*|lazien\w*|prysznic\w*|klimatyz\w*|kominek|kominki\w*|taras\w*|balkon\w*|saun\w*|jacuzzi|basen\w*|grill\w*|ognisk\w*|lozeczk\w*|lozk\w*|dostawk\w*|sniadan\w*|wyzywien\w*|udogodnien\w*|wyposazen\w*|zdjeci\w*|w cenie|ile osob|materialy|karta platnicza|platnosc karta)\b/;
/** Pora dnia, gdy klient nie poda godziny. Granice w minutach od północy. */
const PARTS = [[/\b(?:z rana|rano|przed poludniem|do poludnia)\b/, 0, 720], [/\b(?:po poludniu|popoludniu|popoludnie)\b/, 720, 1080], [/\b(?:wieczorem|wieczor|po pracy|po 1[67])\b/, 960, 1440]];

/** Czy klient pyta o termin. */
export const asksForTime = text => TIME_WORDS.test(plain(text));
/** Czy klient pyta o cenę. Ceny usług z kalendarza wpisał właściciel, więc wolno je podać. */
export const asksForPrice = text => PRICE_WORDS.test(plain(text));

/** Czy klient pyta, co jest na miejscu albo w cenie: parking, pies, kuchnia, zdjęcia. Odpowiedź jest w opisie pokoju lub usługi. */
export const asksAboutOffer = text => OFFER_WORDS.test(plain(text));

const shorten = (text, max) => { const clean = String(text ?? "").replace(/\s+/g, " ").trim(); return clean.length <= max ? clean : max < 60 ? "" : `${clean.slice(0, max).replace(/\s+\S*$/, "")}…`; };
/** Oferta dla szkicu odpowiedzi: przy każdej pozycji liczby, cechy i początek opisu. Im dłuższa oferta, tym krótsze opisy, żeby zapytanie do AI było krótkie i tanie. focus: pozycja, o którą pyta klient. */
export function offerFacts(items, { focus = "", limit = 25, text = 1600 } = {}) {
  const shown = items.slice(0, limit), share = Math.min(300, Math.floor(text / Math.max(1, shown.length)));
  return shown.map(({ name, facts = [], features = [], description = "" }) => {
    const short = [name, [...facts, ...features].filter(Boolean).join(", ")].filter(Boolean).join(": "), about = shorten(description, name === focus ? 700 : share);
    return about ? `${short}${short.endsWith(".") ? "" : "."} ${about}` : short;
  });
}

/** Treść bez cytowanej korespondencji: daty ze starych maili nie są pytaniem o termin. */
const ownWords = text => readableMessage(String(text ?? "").slice(0, 20000)).text.split("\n").filter(line => !/^\s*>/.test(line)).join("\n").slice(0, 4000);

/** Dzień, godzina, liczba osób i usługa wyczytane ze zdań klienta. Czego nie napisał, tego nie zgadujemy. */
export function readInquiry(text, { today, services = [], resources = [] }) {
  const own = ownWords(text), found = { day: null, endDay: null, minutes: null, people: null, phone: "", email: "", serviceId: null, resourceId: null, part: null };
  const sentences = own.split(/[\n!?;]+|\.(?=\s|$)/).map(item => item.trim()).filter(Boolean).slice(0, 40);
  for (const sentence of sentences) {
    const entry = parseQuickEntry(sentence, { today, services, resources });
    if (!found.day && entry.day) { found.day = entry.day; found.endDay = entry.endDay; if (entry.minutes !== null) found.minutes = entry.minutes; }
    if (found.minutes === null && entry.minutes !== null) found.minutes = entry.minutes;
    for (const key of ["people", "phone", "email", "serviceId", "resourceId"]) if (!found[key] && entry[key]) found[key] = entry[key];
  }
  const flat = plain(own), part = PARTS.find(([pattern]) => pattern.test(flat));
  if (part && found.minutes === null) found.part = { from: part[1], to: part[2] };
  return found;
}

/**
 * To samo dla wiadomości sprzed kilku dni: „jutro” liczy się od dnia, w którym klient napisał, a nie od dziś.
 * Dzień, który już minął, znika, bo o wolne miejsca nie ma wtedy co pytać. Godzina i liczba osób zostają.
 */
export function readLateInquiry(text, { written, today, ...options }) {
  const found = readInquiry(text, { ...options, today: written && written < today ? written : today });
  return found.day && found.day < today ? { ...found, day: null, endDay: null } : found;
}

const closest = (slots, minutes, count) => [...slots].sort((left, right) => Math.abs(left.minutes - minutes) - Math.abs(right.minutes - minutes)).slice(0, count).sort((left, right) => left.minutes - right.minutes);

/** Fakty o wolnych godzinach. days: dni z wyliczonymi wolnymi miejscami, od najbliższego. */
/** service: usługa, o którą pyta klient, razem z czasem i ceną. Słabszy model nie szuka ich wtedy na liście i nie pisze, że ceny nie zna. */
/** lastDay: ostatni dzień, na który firma przyjmuje zapisy. O dalszym nie mówimy „zajęte”, bo tego nie wiemy. */
export function visitFacts({ services = [], service = null, inquiry, days, bookingUrl = "", perDay = 4, limit = 3, lastDay = "", deposit = "" }) {
  const minutesOf = slot => { const [hour, minute] = slot.label.split(":"); return +hour * 60 + +minute; };
  const list = days.map(item => ({ day: item.day, slots: item.slots.map(slot => ({ label: slot.label, minutes: minutesOf(slot) })) }));
  const fits = slots => { const some = inquiry.part ? slots.filter(slot => slot.minutes >= inquiry.part.from && slot.minutes < inquiry.part.to) : slots; return some.length ? some : slots; };
  const pick = slots => (inquiry.minutes === null ? spread(fits(slots), perDay) : closest(slots, inquiry.minutes, perDay)).map(slot => slot.label);
  const notOpenYet = Boolean(lastDay && inquiry.day && inquiry.day > lastDay);
  const wanted = inquiry.day ? list.find(item => item.day === inquiry.day) || { day: inquiry.day, slots: [] } : null;
  const near = notOpenYet ? [] : list.filter(item => item.slots.length && item.day !== inquiry.day);
  if (inquiry.day) near.sort((left, right) => Math.abs(daysBetween(inquiry.day, left.day)) - Math.abs(daysBetween(inquiry.day, right.day)) || left.day.localeCompare(right.day));
  return {
    kind: "visits", services: services.slice(0, 25), askedService: service ? [service.name, (service.facts || []).filter(Boolean).join(", ")].filter(Boolean).join(": ") : null,
    asked: notOpenYet ? { day: onDay(wanted.day), time: null, timeIsFree: null, freeTimes: [], notOpenYet } : wanted ? { day: onDay(wanted.day), time: inquiry.minutes === null ? null : minutesLabel(inquiry.minutes), timeIsFree: inquiry.minutes === null ? null : wanted.slots.some(slot => slot.minutes === inquiry.minutes), freeTimes: pick(wanted.slots) } : null,
    nearestFree: near.slice(0, limit).sort((left, right) => left.day.localeCompare(right.day)).map(item => ({ day: onDay(item.day), times: pick(item.slots) })),
    bookingLink: bookingUrl || null, deposit: deposit || null,
  };
}

/** Fakty o noclegach: wolne pokoje w podanych dniach albo same zasady i link. */
export function stayFacts({ rooms = [], inquiry, offers = null, minNights = 1, bookingUrl = "", lastDay = "", deposit = "" }) {
  const range = inquiry.day && inquiry.endDay ? { from: formatDay(inquiry.day, "date"), to: formatDay(inquiry.endDay, "date"), nights: daysBetween(inquiry.day, inquiry.endDay), people: inquiry.people } : null;
  return {
    kind: "stays", rooms: rooms.slice(0, 25), minNights,
    asked: range ? { ...range, ...(lastDay && inquiry.day > lastDay ? { notOpenYet: true } : {}), freeRooms: (offers || []).map(offer => ({ name: offer.name, totalPrice: offer.totalGr === null ? null : money(offer.totalGr), deposit: offer.depositGr ? money(offer.depositGr) : null })) } : null,
    bookingLink: bookingUrl || null, deposit: deposit || null,
  };
}

const list = items => items.length > 1 ? `${items.slice(0, -1).join(", ")} lub ${items[items.length - 1]}` : items[0] || "";
const upper = text => text.charAt(0).toLocaleUpperCase("pl") + text.slice(1);
const nightsWord = count => count === 1 ? "1 noc" : count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14) ? `${count} noce` : `${count} nocy`;

/** Gotowe zdania do odpowiedzi, gdy właściciel nie używa AI. */
export function factsText(facts) {
  const lines = [];
  if (facts.kind === "stays") {
    if (facts.asked) {
      const { from, to, nights, freeRooms } = facts.asked;
      if (facts.asked.notOpenYet) return `Na ${from} nie otworzyliśmy jeszcze rezerwacji. Sprawdzę ten termin i dam znać.`;
      if (freeRooms.length) lines.push(`W terminie od ${from} do ${to} mamy wolne: ${freeRooms.map(room => `${room.name}${room.totalPrice ? ` (${room.totalPrice} za ${nightsWord(nights)})` : ""}`).join(", ")}.`);
      else lines.push(nights < facts.minNights ? `Przyjmujemy na co najmniej ${nightsWord(facts.minNights)}.` : `Od ${from} do ${to} nie mamy już wolnych miejsc.`);
    } else lines.push("Proszę podać dzień przyjazdu i wyjazdu oraz liczbę osób, a sprawdzę wolne miejsca.");
    if (facts.deposit && facts.asked?.freeRooms.length) lines.push(facts.deposit);
    if (facts.bookingLink) lines.push(`Wolne terminy i ceny są tutaj: ${facts.bookingLink}`);
    return lines.join("\n");
  }
  const { asked, nearestFree } = facts, nearest = nearestFree.map(item => `${item.day}: ${item.times.join(", ")}`);
  if (asked?.notOpenYet) return `${upper(asked.day)}: tak daleko nie otworzyliśmy jeszcze zapisów. Sprawdzę ten dzień i dam znać.`;
  if (asked?.timeIsFree) lines.push(`${upper(asked.day)} o ${asked.time} jest wolne.`);
  else if (asked?.freeTimes.length) lines.push(asked.time ? `${upper(asked.day)} o ${asked.time} jest już zajęte. Tego dnia wolne jest o ${list(asked.freeTimes)}.` : `${upper(asked.day)} wolne jest o ${list(asked.freeTimes)}.`);
  else {
    if (asked) lines.push(`${upper(asked.day)} nie mamy już wolnych godzin.`);
    lines.push(nearest.length ? `Najbliższe wolne terminy:\n${nearest.join("\n")}` : "W najbliższych dniach nie mamy wolnych terminów.");
  }
  if (facts.deposit && (asked?.timeIsFree || asked?.freeTimes.length || nearest.length)) lines.push(facts.deposit);
  if (facts.bookingLink) lines.push(`Termin można zarezerwować od razu tutaj: ${facts.bookingLink}`);
  return lines.join("\n");
}

/** Kto napisał: imię, e-mail i telefon z pola nadawcy. Techniczne numery z Messengera pomijamy. */
export function senderContact(sender, channel = "") {
  const text = String(sender ?? "").slice(0, 500).trim(), inside = /<([^>]+)>/.exec(text)?.[1]?.trim() || "", bare = text.replace(/\s*<[^>]*>\s*$/, "").replace(/^"|"$/g, "").trim();
  const email = [inside, bare].find(value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) || "";
  const digits = [inside, bare].find(value => /^\+?\d[\d\s-]{7,}$/.test(value)) || "";
  const phone = channel === "whatsapp" && digits ? normalizePhone(digits.startsWith("+") ? digits : `+${digits.replace(/\D/g, "")}`) : "";
  return { name: /\p{L}/u.test(bare) && !bare.includes("@") ? bare.slice(0, 120) : "", email: email.toLowerCase().slice(0, 320), phone };
}
