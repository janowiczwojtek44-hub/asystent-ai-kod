import "server-only";
import type { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { linkKey, loadBookingConfig, toVisit, VISIT_COLUMNS, type VisitRow } from "@/lib/booking/server";
import { readVisitLink, requestHash } from "@/lib/booking/links.mjs";
import { isValidSlug } from "@/lib/booking/slug.mjs";
import { dayKey } from "@/lib/booking/time.mjs";
import type { BookingConfig, Visit } from "@/lib/booking/types";
import { mustRead } from "@/lib/outage";

const isEnabled = async (service: SupabaseClient, organizationId: string) => {
  const answer = await service.rpc("visits_feature_enabled", { target_organization_id: organizationId });
  mustRead(answer);
  return answer.data === true;
};

/** Strona rezerwacji po adresie. Wyłączona, nieznana i bez planu wyglądają z zewnątrz tak samo; awaria bazy rzuca OutageError. */
export async function findPublicPage(service: SupabaseClient, slug: string): Promise<{ organizationId: string; config: BookingConfig } | null> {
  if (!isValidSlug(slug)) return null;
  const { data, error } = await service.from("booking_settings").select("organization_id").eq("slug", slug).eq("online_enabled", true).maybeSingle<{ organization_id: string }>();
  mustRead({ error });
  if (!data) return null;
  const [config, enabled] = await Promise.all([loadBookingConfig(service, data.organization_id), isEnabled(service, data.organization_id)]);
  return enabled && config.settings?.online_enabled ? { organizationId: data.organization_id, config } : null;
}

export type PublicVisit = {
  organizationId: string; visit: Visit; config: BookingConfig; enabled: boolean;
  /** Link przyszedł w wiadomości, a nie z ekranu po rezerwacji. */ fromMessage: boolean;
  /** Ten link dostała osoba z kartoteki, więc wolno jej zrezygnować ze wszystkich wiadomości. Tę samą zasadę sprawdza baza (set_visit_messages). */ ownsCard: boolean;
};
/** Wizyta po podpisanym linku z wiadomości. Zły podpis i nieistniejąca wizyta wyglądają tak samo. */
export async function findPublicVisit(service: SupabaseClient, token: string): Promise<PublicVisit | null> {
  let link: ReturnType<typeof readVisitLink> = null;
  try { link = readVisitLink(token, linkKey()); } catch { return null; }
  if (!link) return null;
  const { data, error } = await service.from("visits").select(`organization_id,${VISIT_COLUMNS}`).eq("id", link.visitId).maybeSingle();
  mustRead({ error });
  const row = data as unknown as (VisitRow & { organization_id: string }) | null;
  if (!row || row.kind === "block") return null;
  const [config, enabled] = await Promise.all([loadBookingConfig(service, row.organization_id), isEnabled(service, row.organization_id)]);
  if (!config.settings) return null;
  const visit = toVisit(row), { fromMessage } = link;
  return { organizationId: row.organization_id, visit, config, enabled, fromMessage, ownsCard: Boolean(visit.client) && (row.source !== "online" || (fromMessage && !row.contact_email && Boolean(visit.client?.email))) };
}

/** Osoba, w której imieniu czytamy zajęte godziny z Kalendarza Google. */
export async function calendarOperator(service: SupabaseClient, organizationId: string, config: BookingConfig) {
  if (!config.googleConnected) return null;
  const { data } = await service.from("organization_members").select("user_id").eq("organization_id", organizationId).in("role", ["owner", "admin"]).order("created_at").limit(1).maybeSingle<{ user_id: string }>();
  return data?.user_id || null;
}

/** Skrót adresu sieciowego do limitu rezerwacji. Bez adresu (np. lokalnie) limit działa tylko na firmę i telefon. */
export function networkHash(request: NextRequest, organizationId: string) {
  const address = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (!address) return "";
  try { return requestHash(address, dayKey(new Date()), organizationId, linkKey()); } catch { return ""; }
}

/** Ile czasu przed terminem klient może jeszcze sam go zmienić. */
export const canChangeAlone = (visit: Pick<Visit, "startsAt">, config: BookingConfig, now = new Date()) =>
  Date.parse(visit.startsAt) - now.getTime() > Math.max(0, config.settings?.cancel_window_h ?? 12) * 3600000;
export const isOpenVisit = (visit: Pick<Visit, "startsAt" | "status">, now = new Date()) =>
  ["pending", "booked", "confirmed"].includes(visit.status) && Date.parse(visit.startsAt) > now.getTime();
