// Raport w poniedziałek rano: te same liczby co w Statystykach, ułożone w kilka zdań. Szablon, bez AI.
import { money } from "../booking/money.mjs";
import { addDays, dayKey, minutesOfDay, weekdayOf } from "../booking/time.mjs";
import { APP_NOTICE } from "../inbox/automated.mjs";
import { pluralPl } from "../plural-pl.mjs";
import { wordsFor } from "../trades/presets.mjs";
import { moneyByChannel } from "./channels.mjs";
import { daysLabel } from "./period.mjs";

const number = value => { const parsed = Number(value); return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0; };
const some = (count, forms) => `${count} ${pluralPl(count, forms)}`;
/** „wpadła 1 rezerwacja”, „wpadły 3 rezerwacje”, „wpadło 5 rezerwacji”. */
const came = count => `${pluralPl(count, ["wpadła", "wpadły", "wpadło"])} ${some(count, ["rezerwacja", "rezerwacje", "rezerwacji"])}`;

/** Poniedziałek od 7 do 10 czasu polskiego. Baza sprawdza to samo, ale w pozostałe dni nie ma po co jej pytać. */
export const isReportTime = now => { const minutes = minutesOfDay(now); return weekdayOf(dayKey(now)) === 1 && minutes >= 420 && minutes < 600; };

/** Treść raportu albo null, gdy w tym tygodniu nie wydarzyło się nic, o czym warto pisać. */
export function weeklyEmail(data, { statsUrl = "" } = {}) {
  const words = wordsFor(data.trade || ""), visits = data.visits || {}, from = String(data.from), to = addDays(from, 6);
  const people = number(data.replies?.people), written = number(data.replies?.written), automated = Math.min(written, number(data.replies?.automated));
  const online = number(visits.online), late = data.has_hours ? Math.min(online, number(visits.after_hours)) : 0, done = number(visits.done), revenue = number(visits.revenue_gr);
  const recovered = number(data.recovered?.gr), refilled = number(data.recovered?.count);
  const channels = moneyByChannel(data.channels).filter(item => item.known && item.revenueGr > 0).slice(0, 3), best = channels[0];
  const answered = `${people === 1 ? "dostał" : "dostało"} ${some(people, ["klient", "klientów", "klientów"])}`;
  const lines = [
    people && `Odpowiedź ${answered}.${written ? ` Asystent napisał ${some(written, ["odpowiedź", "odpowiedzi", "odpowiedzi"])}${automated ? `, z tego ${automated} wysłał sam` : ""}.` : ""}`,
    late ? `Po godzinach pracy ${came(late)}, a razem przez internet ${online}.` : online && `Przez internet ${came(online)}.`,
    ...channels.map(item => `${item.label} ${item.brought} ${money(item.revenueGr)} (${some(item.visits, [words.nom, words.few, words.many])}).`),
    refilled && `Odzyskane po odwołanych wizytach: ${recovered ? money(recovered) : some(refilled, ["termin", "terminy", "terminów"])}. Wolne miejsce zajęła inna osoba.`,
    done && `Razem ${some(done, [words.nom, words.few, words.many])}${revenue ? ` za ${money(revenue)}` : ""}.`,
  ].filter(Boolean);
  if (!lines.length) return null;
  const headline = [
    people && `odpowiedź ${answered}`, late ? `po godzinach ${came(late)}` : online && `przez internet ${came(online)}`,
    best ? `${best.label}: ${money(best.revenueGr)}` : recovered ? `odzyskane ${money(recovered)}` : revenue && money(revenue),
  ].filter(Boolean).slice(0, 3).join(", ");
  const name = String(data.business || "").trim();
  return {
    subject: `Twój tydzień: ${headline || `${some(refilled || done, [words.nom, words.few, words.many])}`}`,
    body: [`Dzień dobry! Tak wyglądał tydzień ${daysLabel(from, to)}${name ? ` w firmie ${name}` : ""}.`, lines.join("\n\n"), statsUrl && `Więcej liczb: ${statsUrl}`, `Ten raport przychodzi w poniedziałek rano. Możesz go wyłączyć w Statystykach.\n${APP_NOTICE}`].filter(Boolean).join("\n\n"),
  };
}
