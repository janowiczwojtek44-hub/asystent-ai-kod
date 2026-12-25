// Pierwsze kroki nowej firmy: z branży robimy typowe godziny, a z listy usług opis oferty i cennik dla asystenta.
import { money } from "../booking/money.mjs";
import { openingLines } from "../booking/opening.mjs";
import { durationLabel, minutesLabel, parseTime, WEEKDAY_NAMES } from "../booking/time.mjs";

/** Typowe godziny branży: [poniedziałek–piątek, sobota, niedziela]. To punkt wyjścia, właściciel zawsze widzi je i poprawia. */
const WEEK = {
  fryzjer: ["09:00-18:00", "09:00-14:00"], barber: ["10:00-19:00", "10:00-15:00"], kosmetyka: ["09:00-18:00", "09:00-14:00"], masaz: ["09:00-18:00"], trener: ["07:00-20:00", "09:00-13:00"],
  mechanik: ["08:00-17:00"], detailing: ["08:00-18:00", "08:00-14:00"], remonty: ["07:00-16:00"], instalator: ["07:00-16:00"], sprzatanie: ["08:00-16:00"], ogrody: ["07:00-16:00"],
  fotograf: ["10:00-18:00", "10:00-16:00"], groomer: ["09:00-17:00", "09:00-14:00"], korepetycje: ["14:00-20:00"], "nauka-jazdy": ["08:00-18:00", "08:00-14:00"],
  noclegi: ["08:00-20:00", "08:00-20:00", "08:00-20:00"], gastronomia: ["12:00-21:00", "12:00-22:00", "12:00-20:00"], catering: ["08:00-16:00", "08:00-14:00"], tatuaz: ["11:00-19:00", "11:00-17:00"],
  biuro: ["09:00-17:00"], inna: ["09:00-17:00"],
};
export function typicalHours(trade) {
  const week = (Object.hasOwn(WEEK, trade) && WEEK[trade]) || WEEK.inna;
  return [1, 2, 3, 4, 5, 6, 7].map(weekday => {
    const range = week[Math.max(0, weekday - 5)], [opens_at, closes_at] = (range || week[0]).split("-");
    return { weekday, is_open: Boolean(range), opens_at, closes_at };
  });
}

/** Godziny, które obowiązują przez najwięcej dni, do narysowania na osi doby. Dni podajemy tylko, gdy są po kolei. Firma bez otwartych dni: null. */
export function mainHours(rows) {
  const count = new Map(), groups = openingLines(rows).filter(line => line.time !== "zamknięte");
  for (const row of rows || []) if (row.is_open) { const time = `${minutesLabel(parseTime(row.opens_at) ?? 0)}–${minutesLabel(parseTime(row.closes_at) ?? 0)}`; count.set(time, (count.get(time) || 0) + 1); }
  const time = groups.reduce((top, line) => !top || count.get(line.time) > count.get(top) ? line.time : top, "");
  if (!time) return null;
  const same = groups.filter(line => line.time === time), [from, to] = time.split("–").map(parseTime);
  return { from, to, days: same.length === 1 ? same[0].days : "", time };
}

const ON_DAY = ["w poniedziałek", "we wtorek", "w środę", "w czwartek", "w piątek", "w sobotę", "w niedzielę"];
/** Pierwszy dzień, w którym zamknięcie jest przed otwarciem. Pusty tekst = wszystko w porządku. */
export function hoursProblem(rows) {
  const wrong = (rows || []).find(row => row.is_open && (parseTime(row.opens_at) ?? 0) >= (parseTime(row.closes_at) ?? 0));
  return wrong ? `Sprawdź godziny: ${ON_DAY[wrong.weekday - 1]} zamykasz przed otwarciem.` : "";
}

const clock = value => String(value || "").slice(0, 5);
/** Tekst, z którego asystent odpowiada na pytanie „do której jest otwarte”. */
export const hoursText = rows => [...(rows || [])].filter(row => row.is_open).sort((left, right) => left.weekday - right.weekday)
  .map(row => `${WEEKDAY_NAMES[row.weekday - 1].replace(/^./, letter => letter.toUpperCase())} ${clock(row.opens_at)}–${clock(row.closes_at)}`).join("; ");

const named = items => (items || []).map(item => ({ ...item, name: item.name.trim() })).filter(item => item.name);
const guests = count => count === 1 ? "dla 1 osoby" : `do ${count} osób`;
export const offerText = ({ services = [], rooms = [] }) => [...named(services).map(item => `- ${item.name} (${durationLabel(item.minutes)})`), ...named(rooms).map(item => `- ${item.name}, ${guests(item.capacity)}`)].join("\n");
export const priceText = ({ services = [], rooms = [] }) => [...named(services).filter(item => item.priceGr !== null).map(item => `${item.name}: ${money(item.priceGr)}`), ...named(rooms).filter(item => item.priceGr !== null).map(item => `${item.name}: ${money(item.priceGr)} za noc`)].join("\n");
