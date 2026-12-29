export type QuoteUnit = "szt" | "m2" | "mb" | "godz" | "km" | "kg" | "dzien" | "projekt" | "usluga" | "osoba" | "doba" | "osobodoba";
export type QuoteCondition = { param: string; equals?: string | number | boolean; gte?: number; lte?: number } | null;
export type QuoteParameter = { key: string; label: string; type: "number" | "text" | "choice" | "boolean"; required: boolean; min?: number; max?: number; options?: string[] };
export type QuoteModifier =
  | { type: "multiplier" | "discount"; label: string; percentBp: number; when: QuoteCondition }
  | { type: "surcharge"; label: string; amountGr: number; when: QuoteCondition }
  | { type: "per_unit_over"; label: string; amountGr: number; param: string; threshold: number; when: QuoteCondition };
export type QuoteService = {
  id: string; name: string; description: string; unit: QuoteUnit; vatBp: number; pricingMode: "fixed" | "range";
  basePriceGr: number; rangeMinGr: number | null; rangeMaxGr: number | null; quantityParam: string | null;
  /** Mnożnik ceny obok ilości, np. liczba dób. */ timesParam: string | null;
  /** Inne ceny dla kolejnych grup, np. dzieci. */ rates: Array<{ param: string; amountGr: number }>;
  parameters: QuoteParameter[]; modifiers: QuoteModifier[];
};
export type QuoteLine = { kind: string; label: string; amountGr: number };
export type QuoteAmounts = { netGr: number; vatGr: number; grossGr: number; lines: QuoteLine[] };
export type QuoteResult =
  | ({ ok: true; values: Record<string, string | number | boolean>; vatBp: number; minApplied: boolean; quantity: number; range: { min: QuoteAmounts; max: QuoteAmounts } | null } & QuoteAmounts)
  | { ok: false; missing: string[]; errors: Record<string, string> };

export const QUOTE_UNITS: QuoteUnit[];
export const VAT_RATES_BP: number[];
export const MODIFIER_TYPES: string[];
export const PARAM_TYPES: string[];
export function percentOf(amountGr: number, bp: number): number;
export function formatNumberPl(value: number): string;
export function formatPln(amountGr: number): string;
export function parsePlnToGr(input: unknown): number | null;
export function normalizeService(input: unknown): QuoteService;
export function validateQuoteParams(service: QuoteService, params?: Record<string, unknown>): { ok: boolean; values: Record<string, string | number | boolean>; missing: string[]; errors: Record<string, string> };
export function calculateQuote(service: QuoteService, params: Record<string, unknown>, settings?: { minOrderGr?: number }): QuoteResult;
export function priceListForAi(services: QuoteService[]): unknown[];
export function serviceFromRow(row: Record<string, unknown>): QuoteService;
export function describeTotal(result: Extract<QuoteResult, { ok: true }>): string;
