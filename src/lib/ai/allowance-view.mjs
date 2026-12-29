// Co klient widzi o limicie AI. Liczby i daty daje baza (get_ai_allowance), bez kwot: w dolarach liczymy tylko my.
import { dayKey, formatDay } from "../booking/time.mjs";
import { pluralPl } from "../plural-pl.mjs";
import { POSTS_STOP_AT } from "./budget.mjs";

/** Próba: tyle dni i mniej więcej tyle odpowiedzi, czyli jeden dolar na całość. Bez podłączonego konta tylko TRIAL_START_ANSWERS. Te same liczby są w migracjach 0112 i 0113. */
export const TRIAL_DAYS = 14, TRIAL_ANSWERS = 300, TRIAL_START_ANSWERS = 30;
/** Zdanie pod liczbą odpowiedzi w cenniku. */
export const TRIAL_ANSWERS_NOTE = `${TRIAL_START_ANSWERS} od razu, reszta po podłączeniu skrzynki, Facebooka albo WhatsApp`;
const ANSWERS = ["odpowiedź", "odpowiedzi", "odpowiedzi"];
const number = value => Math.max(0, Math.round(Number(value) || 0)).toLocaleString("pl-PL");
const day = value => formatDay(dayKey(new Date(value)), "date");

/** „do 800 odpowiedzi AI miesięcznie”. Pusty tekst, gdy plan nie ma AI. */
export const answersLabel = count => count > 0 ? `Do ${number(count)} odpowiedzi AI miesięcznie` : "";

/** Czy AI jest w ogóle w tym, co firma ma: w planie, w próbie albo na własnym kluczu. */
export const aiIncluded = view => Boolean(view) && view.source !== "none" && (view.source === "manual" || Boolean(view.own) || view.limit > 0 || view.locked === "reused");
/** Czy asystent może teraz pisać. */
export const aiWrites = view => aiIncluded(view) && (view.source === "manual" || Boolean(view.own) || !view.out);

/** Licznik w Integracjach: zdanie, procent i to, co z niego wynika. null, gdy nie ma czego liczyć. */
export function allowanceMeter(view) {
  if (!aiIncluded(view) || view.source === "manual" || view.own || !(view.limit > 0)) return null;
  const trial = view.source === "trial", start = view.locked === "connect", used = Math.min(view.used, view.limit);
  return {
    percent: view.percent,
    text: `Wykorzystano ok. ${number(used)} z ${number(view.limit)} odpowiedzi ${start ? "na start" : trial ? "w okresie próbnym" : "w tym miesiącu"}.`,
    renews: trial ? view.endsAt ? `Okres próbny trwa do ${day(view.endsAt)}.` : "" : `Licznik rusza od nowa ${day(view.resetsAt)}.`,
    warning: view.out ? "" : start ? `Podłącz skrzynkę, Facebooka albo WhatsApp, a w całej próbie będziesz mieć ok. ${number(TRIAL_ANSWERS)} odpowiedzi.` : view.percent >= POSTS_STOP_AT * 100 ? "Limit jest prawie wykorzystany. Automatyczne pomysły na posty na razie się nie pojawią, a reszta zostaje na odpowiedzi klientom." : "",
  };
}

/** Komunikat na każdym ekranie, gdy asystent przestał pisać. null, gdy wszystko działa. */
export function allowanceNotice(view) {
  if (!aiIncluded(view) || aiWrites(view)) return null;
  if (view.locked === "reused") return { text: "Podłączone tu konto korzystało już z okresu próbnego w innej firmie, więc asystent nie pisze. Zamów plan albo odłącz je i podłącz inne.", cta: "Zamów plan", href: "/plans" };
  if (view.locked === "connect") return { text: `Odpowiedzi AI na start się skończyły. Podłącz skrzynkę, Facebooka albo WhatsApp, a asystent napisze jeszcze ok. ${number(TRIAL_ANSWERS - TRIAL_START_ANSWERS)}.`, cta: "Podłącz konto", href: "/integrations" };
  return view.source === "trial"
    ? { text: "Odpowiedzi AI z okresu próbnego się skończyły. Wiadomości przychodzą dalej, ale asystent nie pisze.", cta: "Zamów plan", href: "/plans" }
    : { text: `Limit odpowiedzi AI na ten miesiąc się skończył. Wiadomości przychodzą dalej, ale asystent nie pisze. Weź wyższy plan albo poczekaj do ${day(view.resetsAt)}.`, cta: "Zobacz plany", href: "/plans" };
}

const waitingText = waiting => `${pluralPl(waiting, ["czeka", "czekają", "czeka"])} ${number(waiting)} ${pluralPl(waiting, ["klient", "klienci", "klientów"])}`;
/** „asystent napisał 43 odpowiedzi, a teraz czeka 6 klientów”: to samo na ekranie i w e-mailu przed końcem próby. */
export function writtenSentence({ written = 0, waiting = 0, start = "W czasie próby" }) {
  const wrote = written > 0 ? `asystent napisał ${number(written)} ${pluralPl(written, ANSWERS)}` : "";
  if (wrote) return `${start} ${wrote}${waiting > 0 ? `, a teraz na odpowiedź ${waitingText(waiting)}` : ""}.`;
  return waiting > 0 ? `Na odpowiedź ${waitingText(waiting)}.` : "";
}

/** Ekran po końcu próby albo planu. null, gdy firma niczego jeszcze nie miała. */
export function endedNote(view, waiting = 0) {
  if (view?.source !== "none" || !view.ended) return null;
  const trial = view.ended === "trial";
  return {
    title: trial ? "Okres próbny się skończył" : "Twój plan się skończył",
    summary: writtenSentence({ written: view.written, waiting, start: trial ? "W czasie próby" : "W tym czasie" }),
    collecting: view.collectUntil ? `Niczego nie usunęliśmy. Wiadomości od klientów przychodzą dalej do ${day(view.collectUntil)}, tylko asystent nie odpisuje.` : "Niczego nie usunęliśmy. Twoje dane czekają.",
  };
}
