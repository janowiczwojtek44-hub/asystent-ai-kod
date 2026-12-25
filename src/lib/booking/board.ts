// Co pokazać w kolumnie kalendarza: pojedyncze wizyty, grupy zajęć i puste zajęcia o stałych godzinach.
import { daySpan, layoutColumn } from "@/lib/booking/layout.mjs";
import { workingWindow, type HoursRow } from "@/lib/booking/slots.mjs";
import { atWarsaw, parseTime, weekdayOf } from "@/lib/booking/time.mjs";
import type { BookingConfig, BookingService, Visit } from "@/lib/booking/types";

/** resourceId: undefined = wszyscy razem, null = wizyty bez przypisanej osoby. */
export type BoardColumn = { key: string; day: string; resourceId?: string | null; title: string; sub?: string };
export type BoardItem = { key: string; from: number; to: number; visit: Visit | null; group: { service: BookingService; visits: Visit[]; taken: number } | null; wholeDay: boolean };

const isActive = (visit: Visit) => visit.status !== "cancelled";
const inColumn = (visit: Visit, resourceId: string | null | undefined) => resourceId === undefined ? true : visit.kind === "block" ? !visit.resourceId || visit.resourceId === resourceId : visit.resourceId === resourceId;

export function columnItems(column: BoardColumn, visits: Visit[], config: BookingConfig) {
  const items: BoardItem[] = [], groups = new Map<string, BoardItem>(), services = new Map(config.services.map(service => [service.id, service]));
  for (const visit of visits) {
    if (visit.kind === "stay" || !isActive(visit) || !inColumn(visit, column.resourceId)) continue;
    const span = daySpan(visit, column.day), service = visit.serviceId ? services.get(visit.serviceId) : undefined;
    if (!span) continue;
    if (visit.kind === "visit" && service && service.capacity > 1) {
      const key = `${service.id}|${visit.startsAt}|${visit.resourceId || ""}`, known = groups.get(key);
      if (known) { known.group!.visits.push(visit); known.group!.taken += visit.people || 1; }
      else groups.set(key, { key, from: span.from, to: span.to, visit: null, group: { service, visits: [visit], taken: visit.people || 1 }, wholeDay: false });
      continue;
    }
    items.push({ key: visit.id, from: span.from, to: span.to, visit, group: null, wholeDay: span.from === 0 && span.to === 1440 });
  }
  // Zajęcia o stałych godzinach widać także wtedy, gdy nikt się jeszcze nie zapisał.
  if (column.resourceId === undefined || column.resourceId === null) for (const service of config.services) {
    if (!service.is_active || service.capacity < 2) continue;
    for (const fixed of service.fixed_times || []) {
      const from = fixed.weekday === weekdayOf(column.day) ? parseTime(fixed.time) : null;
      if (from === null || !workingWindow(column.day, { hours: config.hours, settings: { closed_on_holidays: config.settings?.closed_on_holidays ?? true } })) continue;
      const start = atWarsaw(column.day, from).toISOString();
      if (![...groups.values()].some(item => item.group!.service.id === service.id && item.group!.visits[0]?.startsAt === start)) groups.set(`${service.id}|${start}|`, { key: `${service.id}|${start}`, from, to: Math.min(1440, from + service.duration_min), visit: null, group: { service, visits: [], taken: 0 }, wholeDay: false });
    }
  }
  const all = [...items, ...groups.values()];
  return { wholeDay: all.filter(item => item.wholeDay), timed: layoutColumn(all.filter(item => !item.wholeDay)) };
}

/** Godziny pracy kolumny: osoby, a dla widoku wszystkich — godziny firmy. */
export function columnWindow(column: BoardColumn, config: BookingConfig) {
  const resource = column.resourceId ? config.resources.find(item => item.id === column.resourceId) : null;
  return workingWindow(column.day, { hours: config.hours as HoursRow[], settings: { closed_on_holidays: config.settings?.closed_on_holidays ?? true }, resource });
}

/** Obłożenie dnia od 0 do 1: zajęte minuty do minut pracy wszystkich osób. */
export function dayLoad(day: string, visits: Visit[], config: BookingConfig) {
  const staff = config.resources.filter(item => item.is_active && item.kind !== "room"), windows = staff.length ? staff.map(item => columnWindow({ key: "", day, resourceId: item.id, title: "" }, config)) : [columnWindow({ key: "", day, title: "" }, config)];
  const open = windows.reduce((sum, item) => sum + (item ? item.to - item.from : 0), 0);
  let used = 0, count = 0;
  for (const visit of visits) {
    const span = visit.kind === "visit" && isActive(visit) && visit.status !== "no_show" ? daySpan(visit, day) : null;
    if (span) { used += span.to - span.from; count++; }
  }
  return { count, load: open ? Math.min(1, used / open) : count ? 1 : 0, open: open > 0 };
}
