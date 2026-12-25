import { addDays, dayKey, daysBetween, minutesInput, minutesOfDay } from "@/lib/booking/time.mjs";
import { readInquiry } from "@/lib/booking/inquiry.mjs";
import { formatPhone } from "@/lib/booking/phone.mjs";
import type { QuickEntry } from "@/lib/booking/quick-entry.mjs";
import { cardChoice, chosenItem } from "@/lib/booking/rooms.mjs";
import type { BookingConfig, Visit, VisitKind } from "@/lib/booking/types";

const PREFILL_KEY = "asystent-nowa-wizyta";
/** Dane nowej wizyty z innego ekranu. question: wiadomość klienta, z której formularz wyczyta dzień, godzinę i usługę. */
export type Prefill = Partial<Draft> & { question?: string; serviceName?: string };
/** Przez sessionStorage, nigdy w adresie strony. */
export function rememberDraft(preset: Prefill) { try { sessionStorage.setItem(PREFILL_KEY, JSON.stringify(preset)); } catch { /* formularz otworzy się pusty */ } }
export function takeDraft(): Prefill { try { const preset = JSON.parse(sessionStorage.getItem(PREFILL_KEY) || "{}"); sessionStorage.removeItem(PREFILL_KEY); return preset && typeof preset === "object" ? preset : {}; } catch { return {}; } }

/** Stan formularza wizyty. resourceId: "auto" = kto wolny, "card:…" = pierwszy wolny z takich samych pokoi, "" = bez osoby. arrival: godzina przyjazdu gościa „18:30”. */
export type Draft = {
  id: string | null; kind: VisitKind; day: string; endDay: string; minutes: number | null; durationMin: number; clientId: string | null; clientName: string; name: string; phone: string; email: string; details: Record<string, string>;
  serviceId: string; resourceId: string; title: string; people: number; priceGr: number | null; address: string; note: string; caseId: string | null; quoteId: string | null; arrival: string | null;
};

export function emptyDraft(config: BookingConfig, today: string, preset: Partial<Draft> = {}): Draft {
  const stays = config.settings?.mode === "stays", day = preset.day || today, service = config.services.find(item => item.id === preset.serviceId);
  const kind = preset.kind || (stays ? "stay" : "visit"), staff = config.resources.filter(item => item.is_active && (stays ? item.kind === "room" : item.kind !== "room"));
  return {
    id: null, kind, day, endDay: kind === "stay" ? addDays(day, Math.max(1, config.settings?.min_nights || 1)) : day, minutes: null, durationMin: service?.duration_min || 60, clientId: null, clientName: "", name: "", phone: "", email: "", details: {},
    serviceId: "", resourceId: staff.length ? "auto" : "", title: "", people: kind === "stay" ? 2 : 1, priceGr: service?.price_gr ?? null, address: "", note: "", caseId: null, quoteId: null, arrival: null, ...preset,
  };
}

export function draftFromVisit(visit: Visit): Draft {
  const day = dayKey(visit.startsAt), minutes = Math.round((Date.parse(visit.endsAt) - Date.parse(visit.startsAt)) / 60000), wholeDay = visit.kind === "block" && minutesOfDay(visit.startsAt) === 0 && minutes >= 1380;
  return {
    id: visit.id, kind: visit.kind, day, endDay: wholeDay ? dayKey(Date.parse(visit.endsAt) - 1) : dayKey(visit.endsAt), minutes: wholeDay || visit.kind === "stay" ? null : minutesOfDay(visit.startsAt), durationMin: visit.kind === "stay" || wholeDay ? 60 : Math.min(1440, minutes),
    clientId: visit.client?.id || null, clientName: visit.who || visit.client?.name || "", name: visit.client ? "" : visit.who, phone: visit.client ? "" : visit.phone || "", email: visit.client ? "" : visit.email || "", details: {},
    serviceId: visit.serviceId || "", resourceId: visit.resourceId || "", title: visit.kind === "stay" ? "" : visit.title, people: visit.people || 1, priceGr: visit.priceGr, address: visit.address, note: visit.note, caseId: null, quoteId: null, arrival: visit.arrival,
  };
}

/** Cena pobytu równa stawce za noce dalej liczy się sama: zmiana pokoju albo dni zmieni też kwotę. */
export function withAutoPrice(draft: Draft, config: BookingConfig): Draft {
  const rate = draft.kind === "stay" ? chosenItem(config.resources, draft.resourceId)?.price_gr : null;
  return rate && draft.priceGr === rate * nightsOf(draft) ? { ...draft, priceGr: null } : draft;
}

/** Szybki wpis zamieniony na formularz: brakujące rzeczy uzupełnia usługa. Reszta zdania to opis, a przy znanej usłudze notatka. */
export function draftFromEntry(entry: QuickEntry, config: BookingConfig, today: string): Draft {
  const service = config.services.find(item => item.id === entry.serviceId), base = emptyDraft(config, today, { day: entry.day || today, ...(entry.kind === "block" ? { kind: "block" as const } : {}) });
  return {
    ...base, day: entry.day || today, endDay: entry.endDay || (base.kind === "stay" ? addDays(entry.day || today, Math.max(1, config.settings?.min_nights || 1)) : entry.day || today), minutes: base.kind === "stay" ? null : entry.minutes, arrival: base.kind === "stay" && entry.minutes !== null ? minutesInput(entry.minutes) : null, durationMin: entry.durationMin || service?.duration_min || 60,
    name: entry.kind === "block" ? "" : entry.name, phone: formatPhone(entry.phone), email: entry.email, serviceId: service?.id || "", title: entry.kind === "block" ? entry.title || "Wolne" : base.kind === "visit" && !service ? entry.title.replace(/^./, letter => letter.toLocaleUpperCase("pl")) : "", priceGr: entry.priceGr ?? service?.price_gr ?? null,
    note: entry.kind === "block" || (base.kind === "visit" && !service) ? "" : entry.title, people: entry.people || base.people, resourceId: entry.resourceId || (entry.kind === "block" ? "" : base.resourceId),
  };
}

/** Wiadomość klienta → pola formularza. Uzupełnia tylko to, czego nie przekazał ekran, z którego przychodzimy. */
export function draftFromQuestion({ question = "", serviceName = "", ...given }: Prefill, config: BookingConfig, today: string): Partial<Draft> {
  // Z oferty przychodzi dokładna nazwa. Tu nie zgadujemy: inna usługa miałaby inny czas trwania.
  const exact = serviceName && config.settings?.mode !== "stays" ? config.services.find(item => item.is_active && item.name.trim().toLowerCase() === serviceName.trim().toLowerCase()) : null;
  const preset: Partial<Draft> = exact ? { serviceId: exact.id, durationMin: exact.duration_min, ...given } : given;
  if (!question) return preset;
  const read = readInquiry(question, { today, services: config.services.filter(item => item.is_active), resources: config.resources.filter(item => !item.twin_of) }), service = config.services.find(item => item.id === read.serviceId), stays = config.settings?.mode === "stays";
  const day = read.day && read.day >= today ? read.day : null;
  return {
    ...(day ? { day, endDay: stays ? read.endDay || addDays(day, Math.max(1, config.settings?.min_nights || 1)) : day } : {}), ...(read.minutes !== null && !stays ? { minutes: read.minutes } : {}),
    ...(service && !stays ? { serviceId: service.id, durationMin: service.duration_min, priceGr: service.price_gr } : {}), ...(read.people ? { people: read.people } : {}), ...(read.resourceId ? { resourceId: config.resources.some(item => item.twin_of === read.resourceId) ? cardChoice(read.resourceId) : read.resourceId } : {}),
    ...(read.phone ? { phone: formatPhone(read.phone) } : {}), ...(read.email ? { email: read.email } : {}), ...preset,
  };
}

/** Dane do API. */
export function draftPayload(draft: Draft) {
  const block = draft.kind === "block", stay = draft.kind === "stay";
  return {
    kind: draft.kind, day: draft.day, endDay: stay || (block && draft.minutes === null) ? draft.endDay : null, minutes: stay ? null : draft.minutes, durationMin: stay ? null : draft.durationMin,
    clientId: block ? null : draft.clientId, newClient: !block && !draft.clientId && draft.name.trim() ? { name: draft.name, phone: draft.phone, email: draft.email, address: draft.address, details: draft.details } : null,
    serviceId: draft.kind === "visit" ? draft.serviceId || null : null, resourceId: draft.resourceId || null, title: draft.title, people: draft.people > 1 || stay ? draft.people : null, priceGr: block ? null : draft.priceGr, address: draft.address, note: draft.note, caseId: draft.caseId, quoteId: draft.quoteId, ...(stay ? { arrival: draft.arrival } : {}),
  };
}
export const nightsOf = (draft: Draft) => Math.max(0, daysBetween(draft.day, draft.endDay));
