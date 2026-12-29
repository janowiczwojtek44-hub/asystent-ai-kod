"use client";

import { useState, type ReactNode } from "react";
import { MoneyInput } from "@/app/ui";
import { CopyButton } from "@/app/calendar/composer";
import { depositCode, depositDueOn, depositFor, depositState, depositWords, isKeepable, transferTitle, waitsForDeposit } from "@/lib/booking/deposit.mjs";
import { canTakeDeposits, moreTime, type DepositStep } from "@/lib/booking/deposit-steps.mjs";
import { money } from "@/lib/booking/money.mjs";
import { dayKey, onDay, untilDay } from "@/lib/booking/time.mjs";
import { upper } from "@/lib/booking/view";
import type { BookingConfig, Visit } from "@/lib/booking/types";

/** Kwota, o którą firma zwykle prosi przy tej rezerwacji. Przy zwykłej cenie i zasadzie „tylko wybrane” zostaje puste. */
export function usualDeposit(visit: Pick<Visit, "kind" | "serviceId" | "resourceId" | "priceGr">, config: BookingConfig) {
  const item = visit.kind === "stay" ? config.resources.find(resource => resource.id === visit.resourceId) : config.services.find(service => service.id === visit.serviceId);
  return depositFor(config.settings, item, visit.priceGr);
}

/** Zaliczka na karcie wizyty: na czym stoi i co można z nią zrobić. Główny ruch („Wpłynęła”) jest w stopce karty. */
export default function DepositPanel({ visit, config, now, canManage, saving, onStep, onWrite }: {
  visit: Visit; config: BookingConfig; now: Date; canManage: boolean; saving: string; onStep: (step: DepositStep, amountGr?: number) => void; onWrite: () => void;
}) {
  const [asking, setAsking] = useState(false), [amount, setAmount] = useState<number | null>(null), settings = config.settings, today = dayKey(now), { deposit } = visit, state = depositState(visit, now), upcoming = Date.parse(visit.startsAt) > now.getTime();
  const open = ["pending", "booked", "confirmed"].includes(visit.status), kind = deposit?.kind || settings?.deposit_kind, w = depositWords(kind), busy = saving !== "", mails = Boolean(visit.email) && config.mailboxes.length > 0;
  const start = () => { setAmount(deposit?.gr ?? usualDeposit(visit, config)); setAsking(true); };

  if (asking) return <section className="cal-deposit" aria-label={upper(w.nom)}>
    <h3>{deposit ? "Nowa kwota" : `Prośba o ${w.acc}`}</h3>
    <MoneyInput label="Kwota" hint={visit.priceGr ? `Cena: ${money(visit.priceGr)}.` : ""} valueGr={amount} onChange={setAmount} />
    <p>Termin zostaje zajęty i czeka na wpłatę {untilDay(depositDueOn({ days: settings?.deposit_days ?? 3, startsAt: visit.startsAt, now }), today)}. {mails ? "Klient dostanie e-mail z danymi do wpłaty." : "Klient nie dostanie e-maila, więc dane wyślesz SMS-em."}</p>
    <div className="cal-deposit-actions"><button type="button" className="primary-button" disabled={busy || !amount} onClick={() => { setAsking(false); onStep("ask", amount!); }}>Wyślij prośbę</button><button type="button" className="secondary-button" onClick={() => setAsking(false)}>Wróć</button></div>
  </section>;

  if (!deposit) return canManage && settings && settings.deposit_mode !== "none" && canTakeDeposits(settings) && open && upcoming && visit.kind !== "block" ? <button type="button" className="text-button cal-more" onClick={start}>Poproś o {w.acc}</button> : null;
  const lost = state === "none" && visit.status === "cancelled" && Boolean(deposit.askedAt);
  if (state === "none" && !lost) return null;

  const sum = money(deposit.gr), rest = visit.priceGr && visit.priceGr > deposit.gr ? visit.priceGr - deposit.gr : 0, waiting = waitsForDeposit(visit), late = state === "late" || (state === "sent" && deposit.dueOn! < today), day = (stamp: string) => onDay(dayKey(stamp));
  const text: Record<typeof state, ReactNode> = {
    planned: `Po potwierdzeniu klient dostanie prośbę o ${w.acc}, a termin poczeka na wpłatę.`,
    waiting: `Czekamy na wpłatę ${untilDay(deposit.dueOn || today, today)}.`,
    sent: `Klient zgłosił przelew ${deposit.sentAt ? day(deposit.sentAt) : ""}. Sprawdź konto i zaznacz wpłatę.`,
    late: `Termin wpłaty minął ${onDay(deposit.dueOn || today)}. Możesz dać klientowi jeszcze czas albo odwołać rezerwację.`,
    paid: `${upper(w.paid)} ${deposit.paidAt ? day(deposit.paidAt) : ""}.${rest ? ` Zostaje do zapłaty ${money(rest)}.` : ""}`,
    refund: isKeepable(kind) ? `Rezerwacja jest odwołana, a zadatek jest u Ciebie. ${visit.cancelledBy === "client" ? "Odwołał klient, więc możesz go zatrzymać albo oddać." : `Jeśli odwołuje firma, klientowi ${kind === "zadatek" ? "należy się podwójna kwota" : `oddajesz całą wpłaconą kwotę, czyli ${money(deposit.gr)}`}. Jeśli poprosił o to klient, możesz go zatrzymać.`}` : "Rezerwacja jest odwołana, a pieniądze są u Ciebie. Zaliczka wraca do klienta w całości, bez względu na to, kto odwołał.",
    returned: `${upper(w.returned)} ${deposit.settledAt ? day(deposit.settledAt) : ""}.`, kept: `${upper(w.kept)} ${deposit.settledAt ? day(deposit.settledAt) : ""}.`,
    none: "Nie było wpłaty. Jeśli pieniądze jednak dotarły, zaznacz to i rozlicz je z klientem.",
  };
  const button = (step: DepositStep, label: string, className = "text-button") => <button type="button" className={className} disabled={busy} onClick={() => onStep(step)}>{saving === step ? "Zapisuję…" : label}</button>;
  return <section className={`cal-deposit is-${state}${late ? " is-late" : ""}`} aria-label={upper(w.nom)}>
    <h3>{upper(w.nom)} <strong>{sum}</strong></h3>
    <p>{text[state]}</p>
    {waiting && <p className="cal-deposit-title"><span>Tytuł przelewu: <strong>{transferTitle({ id: visit.id, kind: deposit.kind, startsAt: visit.startsAt })}</strong></span><CopyButton text={depositCode(visit.id)} label="Kopiuj kod" className="text-button" /></p>}
    {canManage && <div className="cal-deposit-actions">
      {waiting && upcoming && mails && button("remind", late ? `Przypomnij i daj czas ${untilDay(moreTime(visit, settings, now), today)}` : "Przypomnij e-mailem", "secondary-button")}
      {waiting && !mails && visit.phone && <button type="button" className="secondary-button" onClick={onWrite}>Wyślij dane SMS-em</button>}
      {state === "refund" && <>{button("returned", upper(w.returned), "primary-button")}{isKeepable(kind) && button("kept", upper(w.kept), "secondary-button")}</>}
      {lost && button("paid", w.came, "secondary-button")}
      {(waiting || state === "planned") && <>{button("waive", `Potwierdź bez ${w.gen}`)}{upcoming && <button type="button" className="text-button" disabled={busy} onClick={start}>Zmień kwotę</button>}</>}
      {state === "paid" && button("unpaid", "Cofnij wpłatę")}
      {(state === "returned" || state === "kept") && button("unsettled", "Cofnij rozliczenie")}
    </div>}
  </section>;
}
