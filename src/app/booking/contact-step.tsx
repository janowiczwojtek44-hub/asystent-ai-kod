"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";
import DepositNote, { type DepositAsk } from "@/app/booking/deposit-note";
import type { PublicPage } from "@/lib/booking/public-page";
import { normalizePhone } from "@/lib/booking/phone.mjs";
import { errorText } from "@/lib/ui/error-text.mjs";

export type Contact = { name: string; phone: string; email: string; address: string; note: string; details: Record<string, string>; marketing: boolean; earlier: boolean; website: string };
/** Rezerwacja, którą składa klient. */
export type BookingRequest = Contact & { people: number; deposit: number | null } & ({ kind: "visit"; serviceId: string; resourceId: string | null; start: string } | { kind: "stay"; roomId: string; /** Konkretny pokój z karty; null = wybór zostaje po stronie firmy. */ unitId: string | null; arrival: string; departure: string; time: string | null });
/** Godzina przyjazdu: lista, wybór i telefon, gdy coś się zmieni. */
export type ArrivalAsk = { times: string[]; time: string; phone: string; onTime: (time: string) => void };
export const EMPTY_CONTACT: Contact = { name: "", phone: "", email: "", address: "", note: "", details: {}, marketing: false, earlier: false, website: "" };
type Problems = Partial<Record<"name" | "phone" | "email" | "address" | "time", string>>;

function check(form: Contact, askAddress: boolean, arrival: ArrivalAsk | null): Problems {
  const problems: Problems = {};
  if (form.name.trim().length < 2) problems.name = "Podaj imię i nazwisko.";
  if (!form.phone.trim()) problems.phone = "Podaj numer telefonu."; else if (!normalizePhone(form.phone)) problems.phone = "Sprawdź numer. Powinien mieć 9 cyfr.";
  if (form.email.trim() && !/^[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}$/i.test(form.email.trim())) problems.email = "Sprawdź adres e-mail.";
  if (askAddress && form.address.trim().length < 5) problems.address = "Podaj adres, pod który mamy przyjechać.";
  if (arrival && !arrival.time) problems.time = "Wybierz godzinę przyjazdu. Wystarczy przybliżona.";
  return problems;
}

/** Dane klienta. Tyle, ile trzeba do umówienia terminu: imię, telefon, e-mail do potwierdzenia i pytania firmy. */
export default function ContactStep({ page, today, form, setForm, askAddress, askEarlier, arrival = null, deposit, button, preview, demo = false, onSubmit }: {
  page: PublicPage; today: string; form: Contact; setForm: (form: Contact) => void; askAddress: boolean; askEarlier: boolean; arrival?: ArrivalAsk | null; deposit: DepositAsk | null; button: string; preview: boolean; demo?: boolean; onSubmit: () => Promise<void>;
}) {
  const id = useId(), [problems, setProblems] = useState<Problems>({}), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const put = (values: Partial<Contact>) => { setForm({ ...form, ...values }); setProblems(current => Object.fromEntries(Object.entries(current).filter(([key]) => !(key in values)))); };
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (preview && !demo) { setError("To podgląd. Klient zapisałby teraz rezerwację."); return; }
    const found = check(form, askAddress, arrival), firstKey = Object.keys(found)[0];
    setProblems(found); setError("");
    if (firstKey) { document.getElementById(`${id}-${firstKey}`)?.focus(); return; }
    setBusy(true);
    try { await onSubmit(); } catch (problem) { setError(errorText(problem, "Nie udało się zapisać. Spróbuj ponownie.")); setBusy(false); }
  }
  const field = (key: Exclude<keyof Problems, "time">, label: string, props: Record<string, unknown>, hint?: ReactNode) => <div className={`ui-field ${problems[key] ? "has-error" : ""}`}>
    <label className="ui-label" htmlFor={`${id}-${key}`}>{label}</label>
    <input id={`${id}-${key}`} value={form[key]} aria-invalid={problems[key] ? true : undefined} aria-describedby={problems[key] || hint ? `${id}-${key}-info` : undefined} onChange={event => put({ [key]: event.target.value })} {...props} />
    {problems[key] ? <p className="ui-error" id={`${id}-${key}-info`}>{problems[key]}</p> : hint && <p className="ui-hint" id={`${id}-${key}-info`}>{hint}</p>}
  </div>;
  return <form className="book-form" onSubmit={submit} noValidate>
    {field("name", "Imię i nazwisko", { autoComplete: "name", maxLength: 120 })}
    <div className="book-pair">
      {field("phone", "Telefon", { type: "tel", inputMode: "tel", autoComplete: "tel", maxLength: 30, placeholder: "np. 600 100 200" })}
      {field("email", "E-mail (nieobowiązkowo)", { type: "email", inputMode: "email", autoComplete: "email", maxLength: 320 }, page.sendsEmail ? deposit && page.autoConfirm ? "Wyślemy na niego dane do wpłaty i potwierdzenie." : "Wyślemy na niego potwierdzenie i przypomnienie." : undefined)}
    </div>
    {arrival && <div className={`ui-field ${problems.time ? "has-error" : ""}`}>
      <label className="ui-label" htmlFor={`${id}-time`}>O której przyjedziesz?</label>
      <select id={`${id}-time`} value={arrival.time} aria-invalid={problems.time ? true : undefined} aria-describedby={`${id}-time-info`} onChange={event => { arrival.onTime(event.target.value); setProblems(current => ({ ...current, time: undefined })); }}>
        <option value="">Wybierz godzinę</option>{arrival.times.map(time => <option key={time} value={time}>około {time}</option>)}</select>
      {problems.time ? <p className="ui-error" id={`${id}-time-info`}>{problems.time}</p> : <p className="ui-hint" id={`${id}-time-info`}>{`Coś się zmieni? Poprawisz godzinę na stronie swojej rezerwacji${arrival.phone ? ` albo zadzwoń: ${arrival.phone}` : ""}.`}</p>}
    </div>}
    {askAddress && field("address", "Adres, pod który mamy przyjechać", { autoComplete: "street-address", maxLength: 300, placeholder: "ulica, numer, miejscowość" })}
    {page.fields.map(item => <div className="ui-field" key={item.key}><label className="ui-label" htmlFor={`${id}-pole-${item.key}`}>{item.label} (nieobowiązkowo)</label><input id={`${id}-pole-${item.key}`} maxLength={120} placeholder={item.placeholder} value={form.details[item.key] || ""} onChange={event => put({ details: { ...form.details, [item.key]: event.target.value } })} /></div>)}
    <div className="ui-field"><label className="ui-label" htmlFor={`${id}-note`}>Wiadomość (nieobowiązkowo)</label><textarea id={`${id}-note`} rows={2} maxLength={500} value={form.note} onChange={event => put({ note: event.target.value })} /></div>
    <div className="book-trap" aria-hidden="true"><label>Strona internetowa<input tabIndex={-1} autoComplete="off" value={form.website} onChange={event => put({ website: event.target.value })} /></label></div>
    <div className="book-checks">
      {askEarlier && <label><input type="checkbox" checked={form.earlier} onChange={event => put({ earlier: event.target.checked })} /><span>Dajcie znać, gdy zwolni się wcześniejszy termin.</span></label>}
      <label><input type="checkbox" checked={form.marketing} onChange={event => put({ marketing: event.target.checked })} /><span>Możecie mnie zaprosić na {page.words.next} i poprosić o opinię. Zgodę mogę wycofać w każdej chwili.</span></label>
    </div>
    {page.rules && <details className="book-rules"><summary>Zasady rezerwacji</summary><p>{page.rules}</p></details>}
    {deposit && <DepositNote page={page} ask={deposit} today={today} />}
    {error && <p className={`form-message ${preview && !demo ? "" : "error"}`} role="alert">{error}</p>}
    <button type="submit" className="primary-button book-submit" disabled={busy}>{busy ? "Zapisuję…" : deposit && page.autoConfirm ? "Rezerwuję z obowiązkiem zapłaty" : button}</button>
    {!page.autoConfirm && <p className="ui-hint">To prośba o termin. {page.name} potwierdzi ją osobno.</p>}
    {demo ? <p className="ui-hint">To firma przykładowa. Nic nie wysyłamy i nie zapisujemy.</p> : <details className="book-privacy"><summary>Co dzieje się z moimi danymi?</summary><p>Administratorem danych jest {page.name}{page.address ? `, ${page.address}` : ""}. Użyje ich do umówienia i przypomnienia terminu oraz kontaktu w jego sprawie. Możesz poprosić o wgląd, poprawienie albo usunięcie danych i złożyć skargę do Prezesa UODO. Rezerwacje obsługuje technicznie aplikacja Asystent AI, która przetwarza dane na zlecenie firmy.</p></details>}
  </form>;
}
