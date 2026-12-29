import { z } from "zod";
import { normalizeService } from "@/lib/quotes/engine.mjs";
import { firstIssue } from "@/lib/validation";

const condition = z.object({ param: z.string(), equals: z.union([z.string(), z.number(), z.boolean()]).optional(), gte: z.number().optional(), lte: z.number().optional() }).nullable().optional();
export const serviceSchema = z.object({
  name: z.string().trim().min(1, "Podaj nazwę usługi.").max(120),
  description: z.string().trim().max(600).default(""),
  unit: z.enum(["szt", "m2", "mb", "godz", "km", "kg", "dzien", "projekt", "usluga", "osoba", "doba", "osobodoba"]),
  pricingMode: z.enum(["fixed", "range"]),
  basePriceGr: z.number().int().min(0).max(10_000_000_000).default(0),
  rangeMinGr: z.number().int().min(0).nullable().default(null),
  rangeMaxGr: z.number().int().min(0).nullable().default(null),
  vatBp: z.union([z.literal(0), z.literal(500), z.literal(800), z.literal(2300)]),
  quantityParam: z.string().nullable().default(null),
  timesParam: z.string().nullable().default(null),
  rates: z.array(z.object({ param: z.string(), amountGr: z.number().int().min(0).max(10_000_000_000) })).max(5).default([]),
  parameters: z.array(z.object({ key: z.string(), label: z.string(), type: z.enum(["number", "text", "choice", "boolean"]), required: z.boolean(), min: z.number().optional(), max: z.number().optional(), options: z.array(z.string()).optional() })).max(12).default([]),
  modifiers: z.array(z.object({ type: z.enum(["multiplier", "surcharge", "per_unit_over", "discount"]), label: z.string(), percentBp: z.number().int().optional(), amountGr: z.number().int().optional(), param: z.string().optional(), threshold: z.number().optional(), when: condition })).max(20).default([]),
  active: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(10000).default(0),
});

/** zod shape check, then the engine's own semantic validation; returns a DB row or an error message. */
export function serviceRowFromInput(input: unknown): { ok: true; row: Record<string, unknown> } | { ok: false; error: string } {
  const parsed = serviceSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error, "Sprawdź dane usługi.") };
  try {
    const service = normalizeService({ ...parsed.data, id: "draft" });
    return { ok: true, row: {
      name: service.name, description: service.description, unit: service.unit, pricing_mode: service.pricingMode, base_price_gr: service.basePriceGr,
      range_min_gr: service.rangeMinGr, range_max_gr: service.rangeMaxGr, vat_bp: service.vatBp, quantity_param: service.quantityParam, times_param: service.timesParam, rates: service.rates,
      parameters: service.parameters, modifiers: service.modifiers, active: parsed.data.active, sort_order: parsed.data.sortOrder,
    } };
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : "Nieprawidłowa definicja usługi." }; }
}
