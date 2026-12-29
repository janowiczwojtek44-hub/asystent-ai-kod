import { finderFor } from "@/lib/booking/availability";
import { chosenCard, chosenItem, sameCard } from "@/lib/booking/rooms.mjs";
import { stayRooms, type SlotVisit } from "@/lib/booking/slots.mjs";
import { dayKey, formatTime } from "@/lib/booking/time.mjs";
import type { BookingConfig, VisitKind } from "@/lib/booking/types";

export type Placement = { resourceId: string | null; conflict: string | null };
type Options = { config: BookingConfig; visits: SlotVisit[]; kind: VisitKind; serviceId: string | null; /** „auto”: kto wolny, „card:…”: pierwszy wolny z takich samych pokoi. */
  resourceId: string | null; from: Date; to: Date; people: number; ignoreVisitId?: string | null };

/**
 * Kogo przypisać do wizyty i czy termin z czymś koliduje. Właściciel może zapisać mimo kolizji,
 * dlatego opisujemy ją słowami zamiast tylko odmówić.
 */
export function placeVisit({ config, visits, kind, serviceId, resourceId, from, to, people, ignoreVisitId = null }: Options): Placement {
  // „card:…”: którykolwiek wolny z takich samych pokoi. Poza pobytem taki wybór nie ma sensu, więc znaczy po prostu ten pokój.
  const card = chosenCard(resourceId), chosen = resourceId === "auto" || (card && kind === "stay") ? null : card || resourceId, others = visits.filter(item => item.id !== ignoreVisitId);
  const overlapping = others.filter(item => Date.parse(item.starts_at) < to.getTime() && Date.parse(item.ends_at) > from.getTime());
  if (kind === "block") return { resourceId: chosen, conflict: null };
  if (kind === "stay") {
    const settings = config.settings!, free = stayRooms({ arrival: dayKey(from), departure: dayKey(to), people, rooms: card ? sameCard(config.resources, card) : config.resources, visits: others, settings });
    if (chosen) return { resourceId: chosen, conflict: free.some(room => room.id === chosen) ? null : "Ten nocleg jest zajęty w wybranych dniach albo ma za mało miejsc." };
    return { resourceId: resourceId ? free[0]?.id || null : null, conflict: free.length || !config.resources.length ? null : card ? `${chosenItem(config.resources, card)?.name || "Ten nocleg"}: w wybranych dniach wszystkie są zajęte albo mają za mało miejsc.` : "Brak wolnych noclegów w wybranych dniach." };
  }
  const known = config.services.find(item => item.id === serviceId), duration = Math.round((to.getTime() - from.getTime()) / 60000);
  // Właściciel wybrał osobę sam: nie sprawdzamy, czy usługa jest do niej przypisana.
  const service = { id: known?.id || "", duration_min: duration, capacity: known?.capacity || 1, resource_ids: chosen ? [] : known?.resource_ids || [] };
  const free = finderFor({ config, service, visits, people, resourceId: chosen, ignoreVisitId, forClient: false }).check(from.getTime(), to.getTime());
  if (free) return { resourceId: chosen || (resourceId === "auto" ? free.resourceIds[0] || null : null), conflict: null };
  const blocked = overlapping.find(item => item.kind === "block" && (!item.resource_id || item.resource_id === chosen));
  if (blocked) return { resourceId: chosen, conflict: "W tym czasie masz zaznaczone wolne." };
  if (service.capacity > 1 && overlapping.some(item => item.service_id === service.id && Date.parse(item.starts_at) === from.getTime())) return { resourceId: chosen, conflict: "Ta grupa jest już pełna." };
  const clash = overlapping.find(item => !chosen || item.resource_id === chosen);
  if (clash && (chosen || !config.resources.some(item => item.is_active && item.kind !== "room"))) return { resourceId: chosen, conflict: `O tej porze jest już wizyta (${formatTime(clash.starts_at)}–${formatTime(clash.ends_at)}).` };
  return { resourceId: chosen, conflict: clash ? "Nikt nie jest wolny o tej porze." : "Za mało czasu między wizytami." };
}
