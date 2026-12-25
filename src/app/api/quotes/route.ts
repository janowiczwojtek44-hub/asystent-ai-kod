import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getQuotesActor } from "@/lib/quotes/actor";
import { hasSameOrigin } from "@/lib/http";
import { createServiceClient } from "@/lib/supabase/service";
import { calculateQuote } from "@/lib/quotes/engine.mjs";
import { createQuote, loadPricing, pricedFields } from "@/lib/quotes/server";
import { firstIssue } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  serviceId: z.string().uuid("Wybierz usługę z cennika."),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  customerName: z.string().trim().min(1, "Podaj nazwę klienta.").max(200),
  customerContact: z.string().trim().max(300).default(""),
  notes: z.string().trim().max(2000).default(""),
});

/** Creates an offer by hand from the price list (status „do zatwierdzenia”). */
export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const actor = await getQuotesActor();
  if (!actor.ok) return NextResponse.json({ error: actor.message }, { status: actor.status });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error, "Sprawdź dane oferty.") }, { status: 400 });
  const service = createServiceClient();
  if (!service) return NextResponse.json({ error: "Usługa ofert jest niedostępna." }, { status: 503 });
  const { services, settings } = await loadPricing(service, actor.organizationId);
  const definition = services.find(item => item.id === parsed.data.serviceId);
  if (!definition) return NextResponse.json({ error: "Tej usługi nie ma w aktywnym cenniku." }, { status: 404 });
  const result = calculateQuote(definition, parsed.data.params, settings);
  if (!result.ok) return NextResponse.json({ error: "Uzupełnij parametry wyceny.", missing: result.missing, errors: result.errors }, { status: 400 });
  const quote = await createQuote(service, actor.organizationId, {
    status: "do_zatwierdzenia", service_id: definition.id, service_name: definition.name, channel: "manual",
    customer_name: parsed.data.customerName, customer_contact: parsed.data.customerContact, notes: parsed.data.notes, ...pricedFields(result),
  }, actor.user.id);
  if (!quote) return NextResponse.json({ error: "Nie udało się utworzyć oferty." }, { status: 503 });
  return NextResponse.json({ quote }, { status: 201 });
}
