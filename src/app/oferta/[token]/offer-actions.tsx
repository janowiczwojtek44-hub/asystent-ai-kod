"use client";

import { useState, type FormEvent } from "react";
import Glyph from "@/app/booking/glyph";

type Props = { token: string; status: string; total: string; pdfHref: string; visit: { when: string; href: string } | null };

/** Odpowiedź klienta: przyjmuje ofertę, pyta o szczegóły albo pobiera PDF. */
export default function OfferActions({ token, status: initialStatus, total, pdfHref, visit }: Props) {
  const [status, setStatus] = useState(initialStatus), [asking, setAsking] = useState(false), [question, setQuestion] = useState(""), [busy, setBusy] = useState("");
  const [sent, setSent] = useState(""), [error, setError] = useState(""), short = question.trim().length < 3;
  const pdf = <a className="secondary-button" href={pdfHref} target="_blank" rel="noopener">Pobierz PDF</a>;

  async function respond(body: Record<string, unknown>, label: string) {
    setBusy(label); setSent(""); setError("");
    try {
      const response = await fetch(`/api/public/quotes/${token}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), result = await response.json().catch(() => ({}));
      if (!response.ok) { setError(result.error || "Nie udało się wysłać odpowiedzi. Spróbuj ponownie."); return false; }
      if (result.status) setStatus(result.status);
      return true;
    } catch { setError("Brak połączenia. Sprawdź internet i spróbuj ponownie."); return false; }
    finally { setBusy(""); }
  }
  async function ask(event: FormEvent) {
    event.preventDefault();
    if (short) { setError("Napisz pytanie (min. 3 znaki)."); return; }
    if (await respond({ action: "question", message: question }, "question")) { setAsking(false); setQuestion(""); setSent("Pytanie wysłane. Firma odpowie najszybciej, jak to możliwe."); }
  }

  if (status === "zaakceptowana") return <>
    <p className="book-note" role="status"><strong>Oferta zaakceptowana.</strong> {visit ? <>Termin: {visit.when}. <a href={visit.href}>Szczegóły terminu</a></> : "Firma ma już potwierdzenie i skontaktuje się, aby ustalić termin."}</p>
    <div className="book-actions">{pdf}</div>
  </>;
  if (status === "wygasla" || status === "odrzucona") return <p className="book-note"><strong>{status === "wygasla" ? "Oferta wygasła." : "Oferta jest już nieaktualna."}</strong> Napisz do firmy, a przygotuje nową wycenę.</p>;

  return <>
    <div className="book-actions">
      <button type="button" className={asking ? "secondary-button" : "primary-button"} disabled={Boolean(busy)} onClick={() => void respond({ action: "accept", total }, "accept")}><Glyph name="check" />{busy === "accept" ? "Wysyłam…" : "Akceptuję ofertę"}</button>
      <button type="button" className="secondary-button" aria-expanded={asking} onClick={() => { setAsking(!asking); setSent(""); setError(""); }}>Mam pytanie</button>
      {pdf}
    </div>
    {asking && <form className="offer-question" noValidate onSubmit={event => void ask(event)}>
      <label className="ui-field"><span>Twoje pytanie</span><textarea rows={4} maxLength={2000} value={question} aria-invalid={(Boolean(error) && short) || undefined} onChange={event => { setQuestion(event.target.value); setError(""); }} /></label>
      <button type="submit" className="primary-button" disabled={Boolean(busy)}>{busy === "question" ? "Wysyłam…" : "Wyślij pytanie"}</button>
    </form>}
    {error ? <p className="form-message error" role="alert">{error}</p> : sent && <p className="book-note" role="status">{sent}</p>}
  </>;
}
