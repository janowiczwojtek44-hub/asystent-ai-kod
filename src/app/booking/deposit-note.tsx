import { depositDueOn, depositWords, refundRules } from "@/lib/booking/deposit.mjs";
import { money } from "@/lib/booking/money.mjs";
import type { PublicPage } from "@/lib/booking/public-page";
import { atWarsaw, untilDay } from "@/lib/booking/time.mjs";
import { pluralPl } from "@/lib/plural-pl.mjs";

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** Zaliczka za wybrany termin: ile, do kiedy i ile zostanie do zapłaty (0 = nie wiadomo albo nic). */
export type DepositAsk = { gr: number; dueOn: string; restGr: number };

export function depositAsk(page: PublicPage, gr: number | null, startsAt: string | Date, today: string, totalGr: number | null): DepositAsk | null {
  return gr && page.deposit ? { gr, dueOn: depositDueOn({ days: page.deposit.days, startsAt, now: atWarsaw(today, 720) }), restGr: Math.max(0, (totalGr || 0) - gr) } : null;
}

/** Przed rezerwacją: ile trzeba wpłacić, do kiedy i co się stanie z pieniędzmi. Numeru konta jeszcze tu nie ma. */
export default function DepositNote({ page, ask, today }: { page: PublicPage; ask: DepositAsk; today: string }) {
  const rules = page.deposit!, w = depositWords(rules.kind);
  return <section className="book-deposit" aria-label={upper(w.nom)}>
    <p className="book-deposit-sum"><strong>{upper(w.nom)} {money(ask.gr)}</strong><span>{page.autoConfirm ? untilDay(ask.dueOn, today) : "po potwierdzeniu terminu"}</span></p>
    <p>{page.autoConfirm ? "Do tego dnia trzymamy termin dla Ciebie. Dane do przelewu zobaczysz od razu po rezerwacji." : "Najpierw potwierdzimy termin, potem wyślemy dane do wpłaty. Teraz nic nie płacisz."}{ask.restGr > 0 ? ` Zostanie do zapłaty ${money(ask.restGr)}.` : ""}</p>
    <p className="book-pre">{refundRules(rules.kind, rules.terms)}</p>
  </section>;
}

/** Zasada w skrócie obok formularza, zanim klient wybierze termin. */
export function DepositRules({ page }: { page: PublicPage }) {
  const rules = page.deposit;
  if (!rules || (!page.stays && !page.services.some(item => item.depositGr))) return null;
  const w = depositWords(rules.kind), days = rules.days ? `Na wpłatę masz ${rules.days} ${pluralPl(rules.days, ["dzień", "dni", "dni"])}.` : "Wpłacasz tego samego dnia.";
  return <section><h2>{upper(w.nom)}</h2><p>{rules.rule ? `Rezerwacja jest pewna po wpłacie: ${rules.rule}.` : `Przy niektórych rezerwacjach prosimy o ${w.acc}. Kwotę zobaczysz przed zapisaniem.`} {page.autoConfirm ? days : `O wpłatę poprosimy po potwierdzeniu terminu.`}</p></section>;
}
