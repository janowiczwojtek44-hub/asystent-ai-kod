import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { linkKey } from "@/lib/booking/server";
import { shownVisitToken } from "@/lib/booking/links.mjs";
import { dayKey, formatDay, formatTime } from "@/lib/booking/time.mjs";
import { mustRead } from "@/lib/outage";
import { createServiceClient } from "@/lib/supabase/service";
import { addQuoteEvent, hashQuoteToken, isWellFormedToken, PUBLIC_STATUSES, QUOTE_COLUMNS, type QuoteRow } from "@/lib/quotes/server";

/**
 * Resolves a public offer link. Only the token hash is compared; offers that
 * were never sent (no hash, or a non-public status) are indistinguishable from
 * a wrong link. Opening moves „wysłana” → „otwarta”; past validity → „wygasła”.
 */
export async function findPublicQuote(service: SupabaseClient, token: string, { markOpened = false } = {}) {
  if (!isWellFormedToken(token)) return null;
  const { data: quote, error } = await service.from("quotes").select(QUOTE_COLUMNS).eq("public_token_hash", hashQuoteToken(token)).maybeSingle<QuoteRow>();
  mustRead({ error });
  if (!quote || !PUBLIC_STATUSES.includes(quote.status)) return null;
  const now = new Date();
  if (["wyslana", "otwarta"].includes(quote.status) && quote.valid_until && new Date(quote.valid_until) < now) {
    await service.from("quotes").update({ status: "wygasla", updated_at: now.toISOString() }).eq("id", quote.id).in("status", ["wyslana", "otwarta"]);
    await addQuoteEvent(service, quote.organization_id, quote.id, "expired");
    quote.status = "wygasla";
  } else if (markOpened && quote.status === "wyslana") {
    const { data: opened } = await service.from("quotes").update({ status: "otwarta", opened_at: now.toISOString(), updated_at: now.toISOString() }).eq("id", quote.id).eq("status", "wyslana").select("id");
    if (opened?.length) { await addQuoteEvent(service, quote.organization_id, quote.id, "opened"); quote.status = "otwarta"; quote.opened_at = now.toISOString(); }
  }
  const [profile, settings] = await Promise.all([
    service.from("business_profiles").select("business_name,address,phone,business_email,website_url,logo_path").eq("organization_id", quote.organization_id).maybeSingle(),
    service.from("quote_settings").select("payment_terms,offer_notes,tax_id,logo_url").eq("organization_id", quote.organization_id).maybeSingle(),
  ]);
  mustRead(profile, settings);
  return { quote, profile: profile.data || null, settings: settings.data || null };
}

/** Najbliższy termin umówiony z tej oferty. Klient widzi go po powrocie na stronę oferty. */
export async function offerVisit(quote: Pick<QuoteRow, "id" | "organization_id">) {
  const service = createServiceClient();
  if (!service) return null;
  const { data } = await service.from("visits").select("id,kind,starts_at").eq("organization_id", quote.organization_id).eq("quote_id", quote.id).in("status", ["pending", "booked", "confirmed"]).gte("ends_at", new Date().toISOString()).order("starts_at").limit(1).maybeSingle();
  if (!data) return null;
  try { return { when: data.kind === "stay" ? formatDay(dayKey(data.starts_at)) : `${formatDay(dayKey(data.starts_at))}, ${formatTime(data.starts_at)}`, href: `/wizyta/${shownVisitToken(data.id, linkKey())}` }; } catch { return null; }
}
