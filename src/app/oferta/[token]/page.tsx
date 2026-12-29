import { cache } from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { Identity, PublicFooter } from "@/app/booking/identity";
import ShortBreak from "@/app/booking/short-break";
import OfferActions from "@/app/oferta/[token]/offer-actions";
import { dayKey, formatDay, minutesOfDay } from "@/lib/booking/time.mjs";
import { logoHref } from "@/lib/company/logo.mjs";
import { isLinkPreview } from "@/lib/link-preview.mjs";
import { formatPln } from "@/lib/quotes/engine.mjs";
import { findPublicQuote, offerVisit } from "@/lib/quotes/public";
import { offerTotal } from "@/lib/quotes/server";
import { createServiceClient } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ token: string }> };
const load = cache(async (token: string) => {
  const service = createServiceClient(), options = { markOpened: !isLinkPreview((await headers()).get("user-agent")) };
  if (!service) return "down";
  try { return await findPublicQuote(service, token, options); } catch { return "down"; }
});

/** Klient widzi w podglądzie linku nazwę firmy, od której dostał ofertę. Kwoty i szczegóły są dopiero na stronie. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const loaded = await load((await params).token), found = loaded === "down" ? null : loaded, title = found?.profile?.business_name ? `Oferta od ${found.profile.business_name}` : "Oferta", description = found ? "Zakres prac, cena i termin ważności. Ofertę przyjmiesz jednym kliknięciem." : "";
  return { title: { absolute: title }, description, manifest: null, appleWebApp: null, robots: { index: false, follow: false }, openGraph: { title, description }, twitter: { card: "summary", title, description } };
}

/** Oferta w oczach klienta: ta sama wizytówka firmy co na stronie rezerwacji, cena na wierzchu i jeden przycisk. */
export default async function PublicOfferPage({ params }: Props) {
  const { token } = await params, found = await load(token);
  if (found === "down") return <ShortBreak />;
  if (!found) return <main className="book-shell"><div className="book-closed"><h1>Nie znaleziono oferty</h1><p>Link jest nieaktualny albo niepełny. Skopiuj go jeszcze raz z wiadomości od firmy lub napisz do niej bezpośrednio.</p></div></main>;
  const { quote, profile, settings } = found, now = new Date(), visit = quote.status === "zaakceptowana" ? await offerVisit(quote) : null;
  const isRange = quote.range_min_gross_gr != null && quote.range_min_gross_gr !== quote.gross_gr, waiting = ["wyslana", "otwarta"].includes(quote.status);
  const until = quote.valid_until ? dayKey(quote.valid_until) : "", logoUrl = logoHref(profile?.logo_path, settings?.logo_url);
  const facts = [
    ["Oferta", quote.number], ["Ważna do", until && `${formatDay(until, "date")} ${until.slice(0, 4)}`], ["Płatność", settings?.payment_terms], ["Uwagi", [quote.notes, settings?.offer_notes].filter(Boolean).join("\n")],
    ["E-mail", profile?.business_email], ["NIP", settings?.tax_id],
  ].filter((fact): fact is [string, string] => Boolean(fact[1]));
  return <main className="book-shell">
    <div className="book book-visit">
      <Identity company={{ name: profile?.business_name || "Oferta", address: profile?.address || "", phone: profile?.phone || "", logoUrl }} day={dayKey(now)} minutes={minutesOfDay(now)} heading={false} label={waiting && until ? `ważna do ${formatDay(until, "date")}` : undefined} />
      <div className="book-ticket">
        <h1>{quote.service_name}</h1>
        <div className="book-time book-price"><strong>{isRange ? `${formatPln(quote.range_min_gross_gr!)} – ${formatPln(quote.gross_gr ?? 0)}` : formatPln(quote.gross_gr ?? 0)}</strong><span>{isRange ? "brutto, dokładną kwotę podamy po oględzinach" : "do zapłaty, brutto"}</span></div>
        <table className="quote-lines" aria-label="Szczegóły wyceny"><tbody>
          {(quote.lines || []).map((line, index) => <tr key={index}><td>{line.label}</td><td>{formatPln(line.amountGr)}</td></tr>)}
          <tr className="is-sum"><td>Razem netto</td><td>{formatPln(quote.net_gr ?? 0)}</td></tr>
          <tr className="is-sum"><td>VAT {(quote.vat_bp ?? 0) / 100}%</td><td>{formatPln(quote.vat_gr ?? 0)}</td></tr>
        </tbody></table>
        {quote.manual_price && <p className="ui-hint">Cena ustalona indywidualnie.</p>}
        <OfferActions token={token} status={quote.status} total={offerTotal(quote)} pdfHref={`/oferta/${token}/pdf`} visit={visit} />
        <dl className="book-facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </div>
    </div>
    <PublicFooter what="Oferty" />
  </main>;
}
