import { NextRequest, NextResponse } from "next/server";
import { appUrl } from "@/lib/app-url.mjs";
import { createServiceClient } from "@/lib/supabase/service";
import { arrivalPhone, arrivesAt } from "@/lib/booking/arrival.mjs";
import { visitsCalendar } from "@/lib/booking/ics.mjs";
import { findPublicVisit } from "@/lib/booking/public";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Plik „Dodaj do kalendarza” dla klienta: tylko ta jedna wizyta. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const service = createServiceClient(), { token } = await params, found = service ? await findPublicVisit(service, token).catch(() => null) : null;
  if (!found) return new NextResponse(null, { status: 303, headers: { Location: `/wizyta/${token}` } });
  const { visit, config } = found, { business } = config, service_ = config.services.find(item => item.id === visit.serviceId);
  // Ten sam link, z którym ktoś tu przyszedł. Pełny z visit.url dałby osobie z ekranu rezerwacji dostęp do cudzej kartoteki.
  const url = `${appUrl()}/wizyta/${token}`;
  const phone = visit.kind === "stay" ? arrivalPhone(config.settings, business) : business.phone;
  const location = visit.address || (service_?.place === "remote" ? "" : business.address);
  const text = visitsCalendar({ name: business.name || "Rezerwacja", visits: [{
    id: visit.id, title: [visit.title, business.name].filter(Boolean).join(", "), startsAt: arrivesAt(visit), endsAt: visit.endsAt, location, url, cancelled: visit.status === "cancelled", tentative: visit.status === "pending",
    description: [phone && `Telefon: ${phone}`, service_?.prep_note, `Zmiana lub odwołanie: ${url}`].filter(Boolean).join("\n"),
  }] });
  return new NextResponse(text, { headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'attachment; filename="rezerwacja.ics"', "Cache-Control": "no-store" } });
}
