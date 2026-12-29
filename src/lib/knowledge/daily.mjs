// Jedno pytanie dziennie: asystent sam dopytuje właściciela o to, na co klientom nie umiał odpowiedzieć.
import { pluralPl } from "../plural-pl.mjs";

export const DAILY_COOKIE = "pytanie-dnia";
/** Znacznik „dziś już pytaliśmy”: osobny dla każdej firmy, bo jedna osoba może prowadzić dwie. */
export const dailyMark = (organizationId, day) => `${String(organizationId).slice(0, 8)}.${day}`;

/** Najpierw to, na co ktoś dalej czeka, potem to, o co pytało najwięcej osób. */
export function dailyQuestion(groups, waitingCases = new Set()) {
  const ranked = groups.map(({ ids, question, count, caseIds }) => ({ ids, question, count, waiting: caseIds.filter(id => waitingCases.has(id)).length }));
  return ranked.sort((left, right) => Number(right.waiting > 0) - Number(left.waiting > 0) || right.count - left.count)[0] || null;
}

/** „Czy jest parking” bez znaku na końcu wygląda na urwane zdanie. */
export const asQuestion = text => /^(?:czy|ile|jak|jaki|jaka|jakie|kiedy|gdzie|co|kto|od kiedy|do kiedy|na ile|za ile)(?!\p{L})/iu.test(text) && !/[?…]$/.test(text) ? `${text}?` : text;

export const askedText = count => count > 1 ? `${count} ${pluralPl(count, ["osoba pytała", "osoby pytały", "osób pytało"])} o to samo, a asystent nie zna odpowiedzi` : "Klient o to pytał, a asystent nie zna odpowiedzi";
/** Co się stanie po zapisaniu. */
export const promiseText = waiting => waiting ? `Asystent zapamięta to i od razu przygotuje ${waiting} ${pluralPl(waiting, ["odpowiedź", "odpowiedzi", "odpowiedzi"])}.` : "Asystent zapamięta to i następnej osobie odpowie sam.";
export const savedText = drafts => drafts ? `Zapisane. Asystent pisze ${drafts} ${pluralPl(drafts, ["odpowiedź", "odpowiedzi", "odpowiedzi"])}, za chwilę ${drafts > 1 ? "znajdziesz je" : "znajdziesz ją"} w Skrzynce.` : "Zapisane. Następnej osobie asystent odpowie sam.";
