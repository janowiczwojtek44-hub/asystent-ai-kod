import { NextRequest, NextResponse } from "next/server";
import { appUrl } from "@/lib/app-url.mjs";
import { createServiceClient } from "@/lib/supabase/service";
import { arrivesAt } from "@/lib/booking/arrival.mjs";
import { visitsCalendar } from "@/lib/booking/ics.mjs";
import { depositWords, waitsForDeposit } from "@/lib/booking/deposit.mjs";
import { readFeedToken } from "@/lib/booking/links.mjs";
import { money } from "@/lib/booking/money.mjs";
import { formatPhone } from "@/lib/booking/phone.mjs";
import { roomLabel } from "@/lib/booking/rooms.mjs";
import { linkKey, loadVisits } from "@/lib/booking/server";
import type { Visit } from "@/lib/booking/types";
import { BRAND } from "@/lib/brand.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const DAY = 86400000;

/** Wizyty firmy w kalendarzu telefonu właściciela. Link jest podpisany, a „Utwórz nowy” unieważnia stary. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const missing = new NextResponse("Nie znaleziono kalendarza.", { status: 404 }), down = new NextResponse("Kalendarz jest chwilowo niedostępny.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } }), service = createServiceClient();
  let feed: ReturnType<typeof readFeedToken> = null;
  try { feed = readFeedToken((await params).token, linkKey()); } catch { return missing; }
  if (!feed) return missing;
  if (!service) return down;
  const [settings, enabled, { data: profile }, { data: rooms }] = await Promise.all([
    service.from("booking_settings").select("feed_version").eq("organization_id", feed.organizationId).maybeSingle<{ feed_version: number }>(),
    service.rpc("visits_feature_enabled", { target_organization_id: feed.organizationId }),
    service.from("business_profiles").select("business_name").eq("organization_id", feed.organizationId).maybeSingle<{ business_name: string | null }>(),
    service.from("booking_resources").select("id,name,room_number").eq("organization_id", feed.organizationId).eq("kind", "room").neq("room_number", "").limit(200),
  ]);
  if (settings.error || enabled.error) return down;
  if (settings.data?.feed_version !== feed.version || enabled.data !== true) return missing;
  const now = Date.now(), numbered = new Map((rooms || []).map(room => [room.id as string, room as { name: string; room_number: string }]));
  // Numer pokoju i godzina, o której gość naprawdę przyjedzie, od razu w tytule i na osi dnia.
  const titleOf = (visit: Visit) => { const room = visit.resourceId ? numbered.get(visit.resourceId) : undefined; return room ? roomLabel(visit.title || room.name, room.room_number) : visit.title; };
  try {
    const visits = await loadVisits(service, feed.organizationId, { from: new Date(now - 30 * DAY).toISOString(), to: new Date(now + 365 * DAY).toISOString() });
    const text = visitsCalendar({ name: `Wizyty: ${profile?.business_name || BRAND}`, visits: visits.filter(visit => visit.status !== "no_show").map(visit => ({
      id: visit.id, title: visit.kind === "block" ? visit.title || "Przerwa" : [visit.who, titleOf(visit)].filter(Boolean).join(", ") || "Wizyta", startsAt: arrivesAt(visit), endsAt: visit.endsAt,
      location: visit.address, cancelled: visit.status === "cancelled", tentative: visit.status === "pending", url: `${appUrl()}/calendar?wizyta=${visit.id}`,
      description: [visit.status === "pending" && (waitsForDeposit(visit) ? `Czeka na ${depositWords(visit.deposit?.kind).acc} ${money(visit.deposit!.gr)}` : "Do potwierdzenia"), visit.arrival && `Przyjazd około ${visit.arrival}`, visit.phone && `Telefon: ${formatPhone(visit.phone)}`, visit.note, visit.clientNote && `Od klienta: ${visit.clientNote}`].filter(Boolean).join("\n"),
    })) });
    return new NextResponse(text, { headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "private, max-age=300" } });
  } catch { return down; }
}
