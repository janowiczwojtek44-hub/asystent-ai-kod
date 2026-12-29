"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AppIcon from "@/app/app-icon";
import { Button, ConfirmDialog, Field, MoneyInput, Skeleton, TextField, useToast } from "@/app/ui";
import { MoreMenu, PaneHead, PersonIcon } from "@/app/ui/workspace";
import { formatPln } from "@/lib/quotes/engine.mjs";
import { rememberDraft } from "@/app/calendar/draft";
import { CHANNEL_LABELS, STATUS_LABELS, STATUS_TONE } from "@/app/quotes/labels";
import { senderContact } from "@/lib/booking/inquiry.mjs";
import { formatPhone, normalizePhone } from "@/lib/booking/phone.mjs";
import { dayKey, formatDay, formatTime } from "@/lib/booking/time.mjs";
import { api, errorText } from "@/app/calendar/api";
import type { QuoteRow } from "@/lib/quotes/server";

const EVENT_LABELS: Record<string, string> = {
  created: "Utworzono", params_requested: "AI dopytało klienta o dane", priced: "Policzono kwotę z cennika", manual_required: "Potrzebna ręczna wycena",
  manual_price: "Ustalono cenę ręcznie", sent: "Wysłano klientowi", opened: "Klient otworzył ofertę", accepted_by_customer: "Klient zaakceptował",
  accepted_by_owner: "Oznaczono jako zaakceptowaną", acceptance_undone: "Cofnięto razem z terminem", customer_question: "Klient zadał pytanie", rejected_by_owner: "Odrzucono", restored: "Przywrócono",
  expired: "Oferta wygasła", followup_sent: "Wysłano przypomnienie", followup_failed: "Przypomnienie nie zostało wysłane", edited: "Zmieniono dane klienta",
};
const fmtDate = (value: string) => new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
type Full = { quote: QuoteRow; events: Array<{ event_type: string; created_at: string }>; /** Terminy umówione z tej oferty. */ visits: Array<{ id: string; starts_at: string }>; /** Puste, gdy firma nie korzysta z kalendarza. */ bookLabel: string };

/** Oferta w wysuwanym panelu: kwota, dane klienta, historia i jeden następny krok na dole. */
export default function QuotePane({ id, name = "", canManage, onBack }: { id: string; /** Znane z listy, żeby nagłówek był od razu. */ name?: string; canManage: boolean; onBack: () => void }) {
  const router = useRouter(), toast = useToast();
  const [data, setData] = useState<Full | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(""), [confirmSend, setConfirmSend] = useState(false), [editing, setEditing] = useState(false);
  const [netGr, setNetGr] = useState<number | null>(null), [vatBp, setVatBp] = useState(2300), [serviceName, setServiceName] = useState("");

  const load = useCallback(async (first = false) => {
    const next = await api<Full>("GET", `/api/quotes/${id}`);
    setData(next);
    if (first) { setEditing(next.quote.status === "wymaga_recznej_wyceny"); setNetGr(next.quote.net_gr); setVatBp(next.quote.vat_bp ?? 2300); setServiceName(next.quote.service_name); }
  }, [id]);
  useEffect(() => { load(true).catch(caught => setError(errorText(caught))); }, [load]);

  const quote = data?.quote;
  async function act(body: Record<string, unknown>, label: string) {
    setBusy(label);
    try {
      const result = await api<{ quote?: QuoteRow; via?: string; link?: string }>("PATCH", `/api/quotes/${id}`, body);
      await load().catch(() => undefined);
      router.refresh();
      return result;
    } catch (caught) { toast({ message: errorText(caught), tone: "error" }); return null; }
    finally { setBusy(""); }
  }
  async function send() {
    setConfirmSend(false);
    const result = await act({ action: "send" }, "send");
    if (!result) return;
    if (result.via === "link") { await navigator.clipboard?.writeText(result.link || "").catch(() => undefined); toast({ message: "Oferta oznaczona jako wysłana. Link jest skopiowany, wklej go klientowi." }); }
    else toast({ message: `Wysłano ofertę ${quote?.number} (${CHANNEL_LABELS[result.via || ""] || result.via}).` });
  }
  async function reject() {
    const result = await act({ action: "reject" }, "reject");
    if (result) toast({ message: `Odrzucono ofertę ${quote?.number}.`, actionLabel: "Cofnij", onAction: () => { void act({ action: "restore" }, "restore"); } });
  }
  async function copyLink() {
    try {
      const { link } = await api<{ link: string }>("POST", `/api/quotes/${id}`);
      await navigator.clipboard?.writeText(link).catch(() => undefined);
      toast({ message: "Skopiowano link do oferty." });
    } catch (caught) { toast({ message: errorText(caught), tone: "error" }); }
  }
  /** Oferta → formularz wizyty z klientem, usługą i kwotą. Dane idą przez sessionStorage, nie przez adres. */
  function bookVisit() {
    if (!quote) return;
    const contact = senderContact(quote.customer_contact || quote.customer_name, quote.channel), phone = contact.phone || (quote.channel === "manual" ? normalizePhone(quote.customer_contact) : "");
    rememberDraft({
      quoteId: quote.id, caseId: quote.inbox_case_id, name: contact.name || (quote.customer_name.includes("@") ? "" : quote.customer_name), ...(contact.email ? { email: contact.email } : {}), ...(phone ? { phone: formatPhone(phone) } : {}),
      title: quote.service_name, ...(quote.gross_gr !== null ? { priceGr: quote.gross_gr } : {}), note: `Oferta ${quote.number}`, serviceName: quote.service_name,
    });
    router.push("/calendar?nowa=1");
  }

  const title = quote?.customer_name || name || "Klient";
  if (!quote || !data) return <article className="ws-pane" aria-label={title}>
    <PaneHead onBack={onBack} icon={<PersonIcon label={title} size={42} />} title={title} sub="Wczytuję ofertę" />
    {error ? <p className="ws-problem" role="alert">{error}</p> : <div className="ws-body"><Skeleton lines={6} /></div>}
  </article>;

  const closed = ["zaakceptowana", "odrzucona", "wygasla"].includes(quote.status), sent = ["wyslana", "otwarta"].includes(quote.status);
  const sendable = quote.gross_gr != null && (sent || quote.status === "do_zatwierdzenia"), missing = quote.missing_params || [];
  const total = quote.gross_gr == null ? "" : quote.range_min_gross_gr != null && quote.range_min_gross_gr !== quote.gross_gr ? `${formatPln(quote.range_min_gross_gr)} – ${formatPln(quote.gross_gr)}` : formatPln(quote.gross_gr);
  const canBook = quote.status === "zaakceptowana" && canManage && Boolean(data.bookLabel), bookNow = sent && Boolean(data.bookLabel), linkable = Boolean(quote.sent_at) && (sent || closed);

  return <article className="ws-pane" aria-label={title}>
    <PaneHead onBack={onBack} icon={<PersonIcon label={title} size={42} />} title={title} sub={`Oferta ${quote.number}, ${CHANNEL_LABELS[quote.channel] || quote.channel}`} actions={<>
      {quote.gross_gr != null && <a className="secondary-button is-wide-only" href={`/api/quotes/${quote.id}/pdf`} target="_blank" rel="noopener"><AppIcon name="document-text" size={17} />PDF</a>}
      {(canManage || quote.gross_gr != null || linkable) && <MoreMenu label="Więcej opcji oferty">
        {quote.gross_gr != null && <a href={`/api/quotes/${quote.id}/pdf`} target="_blank" rel="noopener"><AppIcon name="document-text" size={17} />Otwórz PDF oferty</a>}
        {linkable && <button type="button" onClick={() => void copyLink()}><AppIcon name="link-2" size={17} />Kopiuj link dla klienta</button>}
        {canManage && bookNow && <button type="button" onClick={() => setEditing(true)}><AppIcon name="edit-2" size={17} />Zmień kwotę</button>}
        {canManage && sent && <button type="button" disabled={Boolean(busy)} onClick={async () => { if (await act({ action: "mark_accepted" }, "accept")) toast({ message: "Oznaczono ofertę jako zaakceptowaną." }); }}><AppIcon name="tick-circle" size={17} />Klient przyjął ofertę telefonicznie</button>}
        {canManage && !closed && <button type="button" className="danger-text" disabled={Boolean(busy)} onClick={() => void reject()}><AppIcon name="close-circle" size={17} />Odrzuć ofertę</button>}
      </MoreMenu>}
    </>} />
    <div className="ws-body">
      {(quote.customer_message || quote.status === "szkic") && <div className="ws-brief">
        {quote.customer_message && <p><strong>Pytanie klienta</strong>{quote.customer_message} {quote.inbox_case_id ? <Link className="text-link" href={`/inbox?case=${quote.inbox_case_id}`}>Odpowiedz w Skrzynce</Link> : "Odpowiedz telefonicznie lub mailem."}</p>}
        {quote.status === "szkic" && <p><strong>AI zbiera dane</strong>Brakuje jeszcze: {missing.join(", ") || "danych od klienta"}. Kiedy klient odpowie, kwota policzy się sama.</p>}
      </div>}
      <section className="ws-block">
        <header><h3>{quote.service_name || "Zapytanie o wycenę"}</h3><span className={`ws-state is-${STATUS_TONE[quote.status] || "idle"}`}>{STATUS_LABELS[quote.status]}</span></header>
        {quote.request_summary && <p className="ws-text">{quote.request_summary}</p>}
        {quote.gross_gr != null && <>
          <table className="quote-lines"><tbody>
            {(quote.lines || []).map((line, index) => <tr key={index}><td>{line.label}</td><td>{formatPln(line.amountGr)}</td></tr>)}
            <tr><td className="muted">Razem netto</td><td>{formatPln(quote.net_gr ?? 0)}</td></tr>
            <tr><td className="muted">VAT {(quote.vat_bp ?? 0) / 100}%</td><td>{formatPln(quote.vat_gr ?? 0)}</td></tr>
            <tr className="total"><td>Do zapłaty brutto</td><td><span className="price price-lg">{total}</span></td></tr>
          </tbody></table>
          <p className="ui-hint">{quote.manual_price ? "Cena ustalona ręcznie. W PDF jest oznaczona jako indywidualna." : "Kwoty policzone z cennika. AI nie zmienia cen."}{quote.valid_until && ` Oferta ważna do ${new Intl.DateTimeFormat("pl-PL", { dateStyle: "long" }).format(new Date(quote.valid_until))}.`}</p>
        </>}
      </section>
      {canManage && !closed && editing && <section className="ws-block">
        <header><h3>Cena ręczna</h3><p>Wpisz kwotę netto. VAT i brutto policzą się same.</p></header>
        <TextField label="Nazwa usługi w ofercie" value={serviceName} onChange={setServiceName} />
        <div className="two-col">
          <MoneyInput label="Kwota netto" valueGr={netGr} onChange={setNetGr} required />
          <Field label="Stawka VAT" htmlFor="manual-vat"><select id="manual-vat" value={vatBp} onChange={event => setVatBp(Number(event.target.value))}>{[2300, 800, 500, 0].map(bp => <option key={bp} value={bp}>{bp / 100}%</option>)}</select></Field>
        </div>
      </section>}
      {data.visits.length > 0 && <section className="ws-block"><h3>Umówiony termin</h3><ul className="quote-visits">{data.visits.slice(0, 4).map(visit => <li key={visit.id}><Link className="text-link" href={`/calendar?wizyta=${visit.id}`}>{formatDay(dayKey(visit.starts_at))}, {formatTime(visit.starts_at)}</Link></li>)}</ul></section>}
      {data.events.length > 0 && <section className="ws-block"><h3>Historia</h3><ol className="quote-timeline">{data.events.map((event, index) => <li key={index}><span>{EVENT_LABELS[event.event_type] || event.event_type}</span><time dateTime={event.created_at}>{fmtDate(event.created_at)}</time></li>)}</ol></section>}
    </div>
    {canManage && !closed && (editing ? <div className="ws-dock is-save">
      <p>{netGr ? "Po zapisaniu sprawdzisz ofertę i wyślesz ją klientowi." : "Podaj kwotę netto."}</p>
      <div>{quote.gross_gr != null && <Button onClick={() => setEditing(false)}>Anuluj</Button>}<Button variant="primary" loading={busy === "price"} disabled={!netGr} onClick={async () => { const result = await act({ action: "set_price", netGr, vatBp, serviceName: serviceName || undefined }, "price"); if (result) { setEditing(false); toast({ message: "Zapisano cenę ręczną." }); } }}>Zapisz cenę</Button></div>
    </div> : <div className="ws-dock is-save">
      <p>{quote.status === "do_zatwierdzenia" ? "Klient dostanie wiadomość z linkiem do oferty i PDF." : bookNow ? "Oferta jest u klienta. Zgodził się przez telefon? Umów termin, a oferta sama oznaczy się jako przyjęta." : sent ? "Oferta jest u klienta." : "Możesz też od razu podać cenę samodzielnie."}</p>
      <div>{!bookNow && <Button onClick={() => setEditing(true)}>{quote.gross_gr == null ? "Podaj kwotę" : "Zmień kwotę"}</Button>}{sendable && <Button variant={sent ? "secondary" : "primary"} loading={busy === "send"} onClick={() => setConfirmSend(true)}>{sent ? "Wyślij ponownie" : "Wyślij klientowi"}</Button>}{bookNow && <Button variant="primary" onClick={bookVisit}>{data.bookLabel}</Button>}</div>
    </div>)}
    {canBook && <div className="ws-dock is-save"><p>{data.visits.length ? "Termin jest już w kalendarzu." : "Klient przyjął ofertę. Dane i kwota przejdą do kalendarza same."}</p><div><Button variant={data.visits.length ? "secondary" : "primary"} onClick={bookVisit}>{data.visits.length ? "Dodaj kolejny termin" : data.bookLabel}</Button></div></div>}

    <ConfirmDialog open={confirmSend} title={`Wysłać ofertę ${quote.number}?`} confirmLabel="Wyślij ofertę"
      body={<p style={{ margin: 0 }}>Klient dostanie wiadomość z kwotą <strong className="price">{total || "—"}</strong> i linkiem do oferty{quote.inbox_case_id ? ` przez ${CHANNEL_LABELS[quote.channel] || quote.channel}` : ""}. Wysłanej wiadomości nie da się cofnąć.</p>}
      onConfirm={send} onCancel={() => setConfirmSend(false)} />
  </article>;
}
