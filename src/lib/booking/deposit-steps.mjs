// Ruchy firmy w sprawie zaliczki: które kolumny się zmieniają i jaka wiadomość wychodzi do klienta.
// Bez dostępu do bazy. Wizyta ma kształt z aplikacji (`toVisit`), zmiana nazwy kolumn tabeli `visits`.
import { addDays, dayKey } from "./time.mjs";
import { depositDueOn, depositState, depositWords, isKeepable, waitsForDeposit } from "./deposit.mjs";

const OPEN = ["pending", "booked", "confirmed"];
const UNPAID = { deposit_paid_at: null, deposit_settled_at: null, deposit_kept: false };
const FRESH = { deposit_sent_at: null, deposit_remind_at: null, deposit_late_at: null };
const CLEARED = { deposit_gr: null, deposit_kind: null, deposit_asked_at: null, deposit_due_on: null, ...UNPAID, ...FRESH };
const fail = error => ({ error });

export const NO_ACCOUNT = "Najpierw wpisz numer konta albo telefon do BLIK-a. Znajdziesz to w kalendarzu, w zakładce Rezerwacje online.";
/** Czy klient dowie się, dokąd wpłacić. */
export const canTakeDeposits = settings => Boolean(settings?.pay_account || settings?.pay_blik);

/** Prośba o wpłatę: rezerwacja zajmuje termin i czeka na pieniądze. */
export const askedDeposit = ({ gr, kind, days, startsAt }, now = new Date()) => ({
  status: "pending", attention: null, confirmed_at: null, deposit_gr: gr, deposit_kind: kind, deposit_asked_at: now.toISOString(), deposit_due_on: depositDueOn({ days, startsAt, now }), ...UNPAID, ...FRESH,
});

/** „Potwierdź” przy prośbie o termin. Rezerwacja z zaliczką nie jest jeszcze pewna: najpierw prosimy o wpłatę. */
export function acceptVisit(visit, settings, now = new Date()) {
  if (visit.status !== "pending") return fail("Ta wizyta nie czeka już na potwierdzenie.");
  if (waitsForDeposit(visit)) return fail(`Ta rezerwacja czeka na ${depositWords(visit.deposit.kind).acc}. Zaznacz wpłatę albo potwierdź bez niej.`);
  if (depositState(visit, now) !== "planned") return { change: { status: "booked", attention: null }, message: "accepted" };
  if (!canTakeDeposits(settings)) return fail(NO_ACCOUNT);
  return { change: askedDeposit({ gr: visit.deposit.gr, kind: visit.deposit.kind, days: settings.deposit_days, startsAt: visit.startsAt }, now), message: "deposit" };
}

/** Nowy termin wpłaty po spóźnieniu: jeszcze od jednego do trzech dni, zależnie od ustawień. */
export const moreTime = (visit, settings, now = new Date()) => depositDueOn({ days: Math.min(3, Math.max(1, settings?.deposit_days ?? 3)), startsAt: visit.startsAt, now });

/** Jeden ruch firmy. step: paid, unpaid, waive, ask, remind, returned, kept, unsettled. Zwraca { change, message } albo { error }. */
export function depositStep(step, visit, { settings, amountGr = null, now = new Date() }) {
  const { deposit } = visit, stamp = now.toISOString(), upcoming = Date.parse(visit.startsAt) > now.getTime(), open = OPEN.includes(visit.status), waiting = waitsForDeposit(visit);
  if (step === "paid") {
    if (!deposit) return fail("Ta rezerwacja nie ma zaliczki.");
    if (deposit.paidAt) return fail("Ta wpłata jest już zaznaczona.");
    return { change: { deposit_paid_at: stamp, ...(visit.status === "pending" ? { status: "booked", attention: null } : {}) }, message: open && upcoming ? "paid" : null };
  }
  if (step === "unpaid") {
    if (!deposit?.paidAt) return fail("Ta wpłata nie jest zaznaczona.");
    if (deposit.settledAt) return fail("Najpierw cofnij rozliczenie po odwołaniu.");
    const again = upcoming && ["booked", "confirmed"].includes(visit.status);
    return { change: { deposit_paid_at: null, ...(again ? { status: "pending", confirmed_at: null, deposit_asked_at: deposit.askedAt || stamp, deposit_due_on: deposit.dueOn || depositDueOn({ days: settings?.deposit_days ?? 3, startsAt: visit.startsAt, now }) } : {}) }, message: null };
  }
  if (step === "waive") {
    if (!deposit || deposit.paidAt || !open) return fail("Tej rezerwacji nie trzeba już potwierdzać. Odśwież stronę.");
    return { change: { ...CLEARED, ...(visit.status === "pending" ? { status: "booked", attention: null } : {}) }, message: visit.status === "pending" && upcoming ? "accepted" : null };
  }
  if (step === "ask") {
    if (!open || !upcoming) return fail("O wpłatę można poprosić tylko przed terminem.");
    if (deposit?.paidAt) return fail("Wpłata jest już zaznaczona. Żeby zmienić kwotę, najpierw ją cofnij.");
    if (!canTakeDeposits(settings)) return fail(NO_ACCOUNT);
    if (!(amountGr >= 100)) return fail("Wpisz kwotę wpłaty, co najmniej 1 zł.");
    if (visit.priceGr > 0 && amountGr > visit.priceGr) return fail("Ta kwota jest większa niż cena.");
    return { change: askedDeposit({ gr: amountGr, kind: deposit?.kind || settings.deposit_kind, days: settings.deposit_days, startsAt: visit.startsAt }, now), message: "deposit" };
  }
  if (step === "remind") {
    if (!waiting || !upcoming) return fail("Ta rezerwacja nie czeka już na wpłatę.");
    return { change: { deposit_remind_at: stamp, ...(deposit.dueOn < dayKey(now) ? { deposit_due_on: moreTime(visit, settings, now), deposit_late_at: null } : {}) }, message: "deposit_remind" };
  }
  if (step === "unsettled") return deposit?.settledAt ? { change: { deposit_settled_at: null, deposit_kept: false }, message: null } : fail("Ta wpłata nie jest jeszcze rozliczona.");
  if (depositState(visit, now) !== "refund") return fail("Tej wpłaty nie trzeba już rozliczać.");
  if (step === "kept" && !isKeepable(deposit.kind)) return fail("Zaliczkę trzeba oddać. Zatrzymać można tylko zadatek.");
  return { change: { deposit_settled_at: stamp, deposit_kept: step === "kept" }, message: null };
}

/** Przywrócenie odwołanej wizyty. Wpłacone i nieoddane pieniądze zostają; w innym razie rezerwacja znowu na nie czeka. */
export function restoreVisit(visit, status, settings, now = new Date()) {
  const { deposit } = visit, back = { status, attention: null, cancelled_at: null, cancelled_by: null };
  if (!deposit || status !== "booked") return back;
  if (deposit.paidAt && (!deposit.settledAt || deposit.kept)) return { ...back, deposit_settled_at: null, deposit_kept: false };
  // Odrzucona prośba o termin wraca do potwierdzenia, dopiero potem prosimy o pieniądze.
  if (!deposit.askedAt && !deposit.paidAt) return { ...back, status: "pending" };
  return { ...back, ...askedDeposit({ gr: deposit.gr, kind: deposit.kind, days: settings?.deposit_days ?? 3, startsAt: visit.startsAt }, now) };
}

/** Termin wpłaty po przesunięciu wizyty: najpóźniej dzień przed nowym terminem i nie wcześniej niż dziś. null: nie ma na co czekać. */
export function movedDueOn(visit, startsAt, now = new Date()) {
  if (!waitsForDeposit(visit)) return null;
  const last = addDays(dayKey(startsAt), -1), today = dayKey(now), due = visit.deposit.dueOn < last ? visit.deposit.dueOn : last;
  return due < today ? today : due;
}
