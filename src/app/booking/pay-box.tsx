"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Glyph from "@/app/booking/glyph";
import { depositWords, refundRules, formatAccount, type DepositKind, type DepositState } from "@/lib/booking/deposit.mjs";
import { money } from "@/lib/booking/money.mjs";
import { formatPhone } from "@/lib/booking/phone.mjs";
import { onDay, untilDay } from "@/lib/booking/time.mjs";

/** Dane do wpłaty. Strona dostaje je tylko wtedy, gdy rezerwacja na nią czeka. */
export type PayData = { account: string; name: string; blik: string; title: string };
export type VisitDeposit = { gr: number; kind: DepositKind; state: DepositState; dueOn: string; sentOn: string };

function Row({ label, value, copy }: { label: string; value: string; copy: string }) {
  const [copied, setCopied] = useState(false), text = useRef<HTMLElement>(null), timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  async function onCopy() {
    try { await navigator.clipboard.writeText(copy); setCopied(true); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setCopied(false), 2500); }
    // Bez dostępu do schowka zaznaczamy wartość, żeby dało się ją skopiować palcem.
    catch { if (text.current) window.getSelection()?.selectAllChildren(text.current); }
  }
  return <div><dt>{label}</dt><dd ref={text}>{value}</dd><button type="button" className="text-button" onClick={() => void onCopy()}><span aria-live="polite">{copied ? "Skopiowano" : "Kopiuj"}</span><span className="sr-only"> ({label.toLowerCase()})</span></button></div>;
}

/** Trzy kroki do pewnej rezerwacji. Środkowy to wpłata, z danymi do skopiowania i kodem do aplikacji banku. */
export default function PayBox({ deposit, pay, qr, terms, today, phone, busy, onSent }: {
  deposit: VisitDeposit; pay: PayData | null; qr?: ReactNode; terms: string; today: string; phone: ReactNode; busy: boolean; onSent: (on: boolean) => void;
}) {
  const w = depositWords(deposit.kind), sent = deposit.state === "sent", late = deposit.state === "late", amount = (deposit.gr / 100).toFixed(2).replace(".", ",");
  return <section className="book-pay"><ol>
    <li className="is-done"><span aria-hidden="true"><Glyph name="check" size={16} /></span><div><h2>Termin zajęty dla Ciebie</h2></div></li>
    <li className={sent ? "is-done" : "is-now"} aria-current={sent ? undefined : "step"}><span aria-hidden="true">{sent ? <Glyph name="check" size={16} /> : 2}</span><div>
      <h2>{sent ? `Przelew zgłoszony ${onDay(deposit.sentOn)}` : `Wpłać ${w.acc} ${money(deposit.gr)} ${late ? "" : untilDay(deposit.dueOn, today)}`.trim()}</h2>
      {late && <p className="book-late">Termin wpłaty minął {onDay(deposit.dueOn)}, więc rezerwacja może się zwolnić. Jeśli przelew jest w drodze, zgłoś to niżej.</p>}
      {pay ? <details className="book-pay-data" open={!sent}><summary>Dane do wpłaty</summary><div>
        <dl>
          {pay.account && <Row label="Numer konta" value={formatAccount(pay.account)} copy={pay.account} />}
          <Row label="Kwota" value={money(deposit.gr)} copy={amount} />
          {pay.account && pay.name && <Row label="Odbiorca" value={pay.name} copy={pay.name} />}
          <Row label="Tytuł" value={pay.title} copy={pay.title} />
          {pay.blik && <Row label={pay.account ? "Albo BLIK na telefon" : "BLIK na telefon"} value={formatPhone(pay.blik)} copy={pay.blik.replace(/^\+48/, "")} />}
        </dl>
        {qr && <figure>{qr}<figcaption>Zeskanuj w aplikacji banku</figcaption></figure>}
      </div></details> : <p>Dane do wpłaty poda firma. {phone}</p>}
      {sent ? <button type="button" className="text-button" disabled={busy} onClick={() => onSent(false)}>Cofnij zgłoszenie</button>
        : <button type="button" className="primary-button" disabled={busy} onClick={() => onSent(true)}>Przelew wysłany</button>}
    </div></li>
    <li className={sent ? "is-now" : ""} aria-current={sent ? "step" : undefined}><span aria-hidden="true">3</span><div><h2>Rezerwacja pewna</h2><p>{sent ? `Firma potwierdzi ją, gdy ${w.nom} dotrze. Zwykły przelew idzie najczęściej do następnego dnia roboczego.` : `Firma potwierdzi ją, gdy ${w.nom} dotrze.`}</p></div></li>
  </ol><p className="book-pre">{refundRules(deposit.kind, terms)}</p></section>;
}
