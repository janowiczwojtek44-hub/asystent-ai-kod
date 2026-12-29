import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { acceptanceByService, type OfferForAcceptance } from "@/lib/quotes/acceptance.mjs";

/** Starsze ceny nic już nie mówią, a tyle najnowszych ofert w zupełności wystarcza. */
const YEARS = 2, MOST = 1000;

/** Jak klienci odpowiadali na kwoty każdej usługi z cennika. Null, gdy nie udało się wczytać: lepiej nic nie pokazać niż „0 ofert”. */
export async function loadAcceptance(db: SupabaseClient, organizationId: string, services: Array<Record<string, unknown>>, now = new Date()) {
  const since = new Date(now);
  since.setFullYear(since.getFullYear() - YEARS);
  const [quotes, visits] = await Promise.all([
    db.from("quotes").select("id,service_id,status,gross_gr,range_min_gross_gr,params,inbox_case_id,sent_at,opened_at").eq("organization_id", organizationId)
      .in("status", ["zaakceptowana", "odrzucona", "wygasla"]).not("service_id", "is", null).gte("sent_at", since.toISOString()).order("sent_at", { ascending: false }).limit(MOST),
    // Klient mógł się zgodzić już po terminie ważności: poznajemy to po wizycie umówionej z oferty.
    db.from("visits").select("quote_id").eq("organization_id", organizationId).not("quote_id", "is", null).neq("status", "cancelled").order("starts_at", { ascending: false }).limit(MOST),
  ]);
  if (quotes.error || visits.error) return null;
  return acceptanceByService(quotes.data as OfferForAcceptance[], services.map(service => ({ id: String(service.id), /* Przy dobach i osobnych cenach grup kwota podzielona przez samą liczbę dorosłych nic nie znaczy. */ quantity_param: service.quantity_param && !service.times_param && !(service.rates as unknown[] | null)?.length ? String(service.quantity_param) : null })), new Set((visits.data || []).map(visit => String(visit.quote_id))));
}
