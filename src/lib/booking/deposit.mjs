// Zaliczka przy rezerwacji: kwota, termin wpłaty, stan i dane do przelewu.
// Bez dostępu do bazy: tak samo liczy serwer, strona klienta i podgląd właściciela.
import { money } from "./money.mjs";
import { addDays, dayKey } from "./time.mjs";

const WORDS = {
  zaliczka: { nom: "zaliczka", gen: "zaliczki", acc: "zaliczkę", it: "ją", paid: "wpłacona", returned: "zwrócona", kept: "zatrzymana", arrived: "dotarła", came: "Wpłynęła", note: "Zaliczka wlicza się do ceny. Jeśli rezerwacja nie dojdzie do skutku, jest do zwrotu." },
  zadatek: { nom: "zadatek", gen: "zadatku", acc: "zadatek", it: "go", paid: "wpłacony", returned: "zwrócony", kept: "zatrzymany", arrived: "dotarł", came: "Wpłynął", note: "Zadatek wlicza się do ceny. Jeśli odwołasz rezerwację, firma może go zatrzymać. Jeśli odwoła ją firma, oddaje podwójną kwotę." },
};
// Zadatek bez podwajania: strony mogą umówić się inaczej, niż mówi ustawa, więc klient czyta to, zanim wpłaci.
WORDS.zadatek_1x = { ...WORDS.zadatek, note: "Zadatek wlicza się do ceny. Jeśli odwołasz rezerwację, firma może go zatrzymać. Jeśli odwoła ją firma, oddaje całą wpłaconą kwotę." };
export const depositWords = kind => WORDS[kind] || WORDS.zaliczka;
const SAME_BACK = "Jeśli rezerwację odwoła firma, oddaje całą wpłaconą kwotę.";
/** Zasady zwrotu dla klienta. Własny opis firmy nie może przemilczeć, że umówiła się inaczej, niż mówi ustawa. */
export const refundRules = (kind, own) => !own ? depositWords(kind).note : kind === "zadatek_1x" ? `${own}\n${SAME_BACK}` : own;
/** Zadatek, w obu odmianach: gdy odwoła klient, firma może go zatrzymać. */
export const isKeepable = kind => kind === "zadatek" || kind === "zadatek_1x";

/** Kwota w groszach albo null. Własna kwota pozycji ma pierwszeństwo: puste = zasada firmy, 0 = bez zaliczki. */
export function depositFor(settings, item, priceGr) {
  if (!settings || settings.deposit_mode === "none") return null;
  const own = item?.deposit_gr ?? null, cap = priceGr > 0 ? priceGr : null;
  if (own === null && priceGr === 0) return null;
  const amount = own !== null ? own : settings.deposit_mode === "fixed" ? settings.deposit_fixed_gr || 0
    : settings.deposit_mode === "percent" && cap ? Math.max(100, Math.round(cap * settings.deposit_percent / 10000) * 100) : 0;
  return (cap ? Math.min(amount, cap) : amount) || null;
}

/** Zasada całej firmy: „30% ceny”, „200 zł” albo nic, gdy dotyczy tylko wybranych pozycji. */
export const depositRule = settings => settings.deposit_mode === "percent" ? `${settings.deposit_percent}% ceny` : settings.deposit_mode === "fixed" ? money(settings.deposit_fixed_gr || 0) : "";

/** Zdanie do odpowiedzi na pytanie o termin. gr: kwota przy konkretnej usłudze (null = bez zaliczki); bez niej mówi sama zasada. */
export function depositSentence(settings, gr) {
  if (!settings || settings.deposit_mode === "none" || gr === null) return "";
  const { nom, acc } = depositWords(settings.deposit_kind), amount = gr ? money(gr) : depositRule(settings);
  return amount ? `Rezerwację potwierdza ${nom}: ${amount}.` : `Przy części rezerwacji prosimy o ${acc}.`;
}

/** Dzień, do którego trzeba wpłacić: po tylu dniach, ile ustawiła firma, ale najpóźniej dzień przed terminem i nie wcześniej niż dziś. */
export function depositDueOn({ days, startsAt, now = new Date() }) {
  const today = dayKey(now), wanted = addDays(today, days), last = addDays(dayKey(startsAt), -1), due = wanted < last ? wanted : last;
  return due < today ? today : due;
}

/**
 * Na czym stoi zaliczka. planned: poprosimy po potwierdzeniu terminu, waiting: czekamy na wpłatę, sent: klient zgłosił przelew,
 * late: minął termin wpłaty, paid: wpłacona, refund: do rozliczenia po odwołaniu, returned/kept: rozliczona, none: nie ma czego pilnować.
 */
export function depositState({ status, deposit }, now = new Date()) {
  if (!deposit) return "none";
  if (deposit.paidAt) return status !== "cancelled" ? "paid" : !deposit.settledAt ? "refund" : deposit.kept ? "kept" : "returned";
  if (status !== "pending") return "none";
  return !deposit.askedAt ? "planned" : deposit.sentAt ? "sent" : deposit.dueOn < dayKey(now) ? "late" : "waiting";
}
/** Rezerwacja zajmuje termin, ale nie jest jeszcze pewna, bo czeka na wpłatę. */
export const waitsForDeposit = visit => Boolean(visit.deposit?.askedAt) && !visit.deposit.paidAt && visit.status === "pending";

/** 26 cyfr polskiego konta. Zwraca "", gdy numer jest niepełny albo ma literówkę. */
export function bankAccount(value) {
  const digits = String(value ?? "").toUpperCase().replace(/[\s-]/g, "").replace(/^PL/, "");
  return /^\d{26}$/.test(digits) && BigInt(`${digits.slice(2)}2521${digits.slice(0, 2)}`) % 97n === 1n ? digits : "";
}
export const formatAccount = digits => String(digits || "").replace(/^(\d{2})/, "$1 ").replace(/(\d{4})(?=\d)/g, "$1 ").trim();

// Bez liter i cyfr, które łatwo pomylić przy przepisywaniu (0/O, 1/I).
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
/** Krótki kod rezerwacji. Zawsze ten sam dla danej wizyty, więc właściciel znajdzie po nim wpłatę. */
export function depositCode(visitId) {
  let bits = parseInt(String(visitId).replace(/-/g, "").slice(0, 8), 16), code = "";
  for (let index = 0; index < 6; index++) { code += ALPHABET[bits % 32]; bits = Math.floor(bits / 32); }
  return code;
}
/** "Zaliczka K7M2P9 10.01.2027": najwyżej 32 znaki, bo tyle mieści kod QR do przelewu. */
export function transferTitle({ id, kind, startsAt }) {
  const [year, month, day] = dayKey(startsAt).split("-"), word = depositWords(kind).nom;
  return `${word[0].toUpperCase()}${word.slice(1)} ${depositCode(id)} ${day}.${month}.${year}`;
}

const ALLOWED = /[^A-Za-z0-9ąćęłńóśźżĄĆĘŁŃÓŚŹŻ ,./\\\-@#&*_]/g;
/** Tylko znaki dozwolone w kodzie: obce litery tracą kropki i kreski, reszta zamienia się w odstęp. */
const plain = (value, max) => String(value ?? "").replace(ALLOWED, letter => letter.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(ALLOWED, " ")).replace(/\s+/g, " ").trim().slice(0, max).trim();

/**
 * Treść kodu QR do przelewu w układzie z rekomendacji Związku Banków Polskich (Standard 2D):
 * NIP | kraj | konto | kwota w groszach | odbiorca | tytuł | trzy pola zapasowe.
 * Kwota ma sześć cyfr, więc powyżej 9 999,99 zł kodu nie ma i zostają dane do przepisania.
 */
export function transferQr({ account, amountGr, name, title }) {
  if (!bankAccount(account) || !(amountGr > 0) || amountGr > 999999) return "";
  return ["", "PL", account, String(amountGr).padStart(6, "0"), plain(name, 20), plain(title, 32), "", "", ""].join("|");
}
