export type Answers = { agreed: number; total: number };
/** from, to: okrągłe granice (to należy już do następnego przedziału); low, high: najniższa i najwyższa cena w środku. Kwoty w groszach. */
export type PriceBand = Answers & { from: number | null; to: number | null; low: number; high: number };
export type PriceSplit = { bands: PriceBand[]; /** Kwota, od której klienci wyraźnie częściej rezygnują. */ turn: { from: number; below: Answers; above: Answers } | null };
export type ServiceAcceptance = { /** Oferty, o których wiemy, czy klient się zgodził. */ known: number; agreed: number; total: PriceSplit; /** Stawka za jednostkę, np. za m². */ unit: PriceSplit | null };
export type OfferForAcceptance = {
  id: string; service_id: string | null; status: string; gross_gr: number | null; range_min_gross_gr: number | null; params: Record<string, unknown> | null;
  inbox_case_id: string | null; sent_at: string | null; opened_at: string | null;
};
export const ENOUGH: number;
export function quoteOutcome(quote: Omit<OfferForAcceptance, "params" | "service_id">, booked?: Set<string>): boolean | null;
export function roundBetween(low: number, high: number): { value: number; rough: number };
export function splitByPrice(offers: Array<{ price: number; agreed: boolean }>): PriceSplit;
export function acceptanceByService(quotes: OfferForAcceptance[] | null | undefined, services: Array<{ id: string; quantity_param: string | null }>, booked?: Set<string>): Record<string, ServiceAcceptance>;
