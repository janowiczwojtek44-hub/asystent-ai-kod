import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, dayKey, dayRange } from "@/lib/booking/time.mjs";
import { createSlotFinder, type SlotService, type SlotVisit } from "@/lib/booking/slots.mjs";
import type { BookingConfig, BookingSettings, FreeDay, Visit } from "@/lib/booking/types";
import { loadGoogleBusy } from "@/lib/integrations/google-calendar-server";
import { everyRow } from "@/lib/supabase/rows";

const SLOT_COLUMNS = "id,kind,status,service_id,resource_id,people,starts_at,ends_at";
/** Domyślne zasady, gdy firma jeszcze nie zapisała ustawień. */
export const BASE_SETTINGS: Pick<BookingSettings, "slot_step_min" | "lead_time_min" | "horizon_days" | "buffer_min" | "break_start" | "break_end" | "closed_on_holidays" | "checkin_time" | "checkout_time" | "min_nights"> = {
  slot_step_min: 30, lead_time_min: 0, horizon_days: 365, buffer_min: 0, break_start: null, break_end: null, closed_on_holidays: true, checkin_time: "15:00", checkout_time: "11:00", min_nights: 1,
};

/** Wizyty zajmujące czas w podanych dniach (z zapasem na przerwy i pobyty, które zaczęły się wcześniej). */
export async function loadBusyVisits(client: SupabaseClient, organizationId: string, from: string, days: number): Promise<SlotVisit[]> {
  const range = dayRange(addDays(from, -1), days + 2);
  const rows = await everyRow<SlotVisit>((first, last) => client.from("visits").select(SLOT_COLUMNS).eq("organization_id", organizationId).neq("status", "cancelled").neq("status", "no_show")
    .lt("starts_at", range.end).gt("ends_at", range.start).order("starts_at").order("id").range(first, last));
  if (!rows) throw new Error("visits_unavailable");
  return rows;
}

/** Część ustawień kalendarza potrzebna do liczenia wolnych godzin. */
export type SlotConfig = Pick<BookingConfig, "settings" | "services" | "resources" | "hours" | "googleConnected">;
type FinderOptions = { config: SlotConfig; service: SlotService; visits: SlotVisit[]; people?: number; resourceId?: string | null; ignoreVisitId?: string | null; now?: Date; busy?: Array<{ start: string; end: string }>; forClient: boolean };

/** forClient: zasady ze strony rezerwacji (wyprzedzenie, horyzont). Właściciel widzi wszystko od teraz. */
export function finderFor({ config, service, visits, people = 1, resourceId = null, ignoreVisitId = null, now = new Date(), busy = [], forClient }: FinderOptions) {
  const settings = { ...BASE_SETTINGS, ...config.settings, ...(forClient ? {} : { lead_time_min: 0, horizon_days: 365 }) };
  return createSlotFinder({ now, hours: config.hours, settings, service, resources: config.resources, visits, capacities: Object.fromEntries(config.services.map(item => [item.id, item.capacity])), busy, people, resourceId, ignoreVisitId, onlineOnly: forClient });
}

/** Na jakich zasadach klient może zmienić godzinę: ta sama usługa i osoba, a gdy jej już nie ma, ktokolwiek wolny. null = usługi już nie ma. */
export function movingOptions(config: SlotConfig, visit: Pick<Visit, "serviceId" | "resourceId">) {
  const service = config.services.find(entry => entry.id === visit.serviceId && entry.is_active);
  if (!service) return null;
  const keep = config.settings?.choose_resource && config.resources.some(entry => entry.id === visit.resourceId && entry.is_active && entry.online);
  return { service, resourceId: keep ? visit.resourceId : null };
}

export async function findFreeDays(client: SupabaseClient, organizationId: string, options: Omit<FinderOptions, "visits" | "busy"> & { from: string; days: number; operatorId?: string | null }) {
  const today = dayKey(options.now || new Date()), from = options.from < today ? today : options.from;
  const [visits, busy] = await Promise.all([
    loadBusyVisits(client, organizationId, from, options.days),
    options.config.googleConnected && options.operatorId ? loadGoogleBusy(organizationId, options.operatorId, dayRange(from, options.days)) : Promise.resolve([]),
  ]);
  const finder = finderFor({ ...options, visits, busy });
  const days: FreeDay[] = Array.from({ length: options.days }, (_, index) => addDays(from, index)).map(day => ({ day, slots: finder.day(day).map(({ start, end, label, left, resourceIds }) => ({ start, end, label, left, resourceIds })) }));
  return { days, finder };
}
