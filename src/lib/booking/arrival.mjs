// Godzina przyjazdu gościa: co można wybrać, kiedy można to jeszcze zmienić i pod jaki numer zadzwonić.
import { atWarsaw, dayKey, formatTime, minutesInput, parseTime } from "./time.mjs";
import { formatPhone, normalizePhone } from "./phone.mjs";

const STEP = 30;
const DEFAULT = { checkin: 900, until: 1260 };
/** Co pół godziny od zameldowania do najpóźniejszej godziny, którą ustawił właściciel. `after`: minuty, wcześniejsze odpadają. */
export function arrivalTimes(settings, after = -1) {
  const checkin = parseTime(settings.checkin_time) ?? DEFAULT.checkin, until = Math.max(checkin, parseTime(settings.arrival_until) ?? DEFAULT.until), times = [];
  for (let minutes = checkin; minutes <= until; minutes += STEP) if (minutes > after) times.push(minutesInput(minutes));
  return times;
}
/** Telefon na dzień przyjazdu: osobny z ustawień albo numer firmy. */
export const arrivalPhone = (settings, business) => { const phone = settings?.arrival_phone || business?.phone || ""; return phone && formatPhone(normalizePhone(phone) || phone); };
/** Zapis z bazy „18:30:00” -> „18:30”. */
export const clockText = value => value ? String(value).slice(0, 5) : null;

const OPEN = ["pending", "booked", "confirmed"];
/** Gość zmienia godzinę sam do końca dnia przyjazdu, także po godzinie zameldowania: wtedy spóźnienia zdarzają się najczęściej. */
export const canChangeArrival = (visit, settings, now = new Date()) => visit.kind === "stay" && Boolean(settings?.ask_arrival) && OPEN.includes(visit.status) && dayKey(visit.startsAt) >= dayKey(now);
/** Godziny do wyboru teraz: w dniu przyjazdu tylko te, które jeszcze przed nami. */
export const arrivalChoices = (visit, settings, now = new Date()) => arrivalTimes(settings, dayKey(visit.startsAt) === dayKey(now) ? parseTime(formatTime(now)) ?? -1 : -1);
const turn = visit => `${dayKey(visit.startsAt)} ${visit.kind === "stay" ? visit.arrival || "99" : formatTime(visit.startsAt)}`;
/** Goście w kolejności przyjazdu; ci bez godziny na końcu dnia. */
export const byArrival = (left, right) => turn(left).localeCompare(turn(right)) || left.startsAt.localeCompare(right.startsAt);
/** Początek pobytu w kalendarzu: godzina przyjazdu, a gdy jej nie znamy, godzina zameldowania. */
export const arrivesAt = visit => visit.kind === "stay" && visit.arrival ? atWarsaw(dayKey(visit.startsAt), parseTime(visit.arrival)).toISOString() : visit.startsAt;
/** Branża „Noclegi” ma zwykłe pole z godziną przyjazdu. Gdy firma pyta o godzinę przy każdym pobycie, drugiego pytania nie ma. */
export const ARRIVAL_FIELD = "przyjazd";
export const askedFields = (fields, askArrival) => askArrival ? fields.filter(field => field.key !== ARRIVAL_FIELD) : fields;
/** Godziny do wyboru przy rezerwacji. Rezerwacja na dziś wieczorem: tylko te przed nami, a po ostatniej z listy najbliższe pół godziny. */
export function openTimes(times, day, now = new Date()) {
  if (day !== dayKey(now)) return times;
  const at = parseTime(formatTime(now)) ?? 0, left = times.filter(time => (parseTime(time) ?? 0) > at);
  return left.length ? left : [minutesInput(Math.min(1410, (Math.floor(at / STEP) + 1) * STEP))];
}
