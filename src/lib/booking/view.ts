// Wspólne dla widoków kalendarza: opisy statusów i dane do wiadomości. Bez dostępu do bazy.
import type { BookingConfig, BookingResource, Visit, VisitKind, VisitStatus } from "@/lib/booking/types";
import { depositState, depositWords, waitsForDeposit } from "@/lib/booking/deposit.mjs";
import { clientSms, type VisitMessageData } from "@/lib/booking/messages.mjs";
import { roomLabel } from "@/lib/booking/rooms.mjs";
import type { TradeWords } from "@/lib/trades/presets.mjs";

/** Końcówka przymiotnika zgodna z rodzajem słowa z branży: wizyta umówiona, termin umówiony, spotkanie umówione. */
const ending = (words: TradeWords) => words.booked.slice(-1);
/** "pierwsz" + rodzaj: pierwsza wizyta, pierwszy termin, pierwsze spotkanie. */
export const agree = (words: TradeWords, stem: string) => stem + ending(words);
export const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function statusLabel(status: VisitStatus, words: TradeWords, kind: VisitKind = "visit") {
  const end = kind === "stay" ? "y" : ending(words);
  return {
    pending: "do potwierdzenia", booked: kind === "stay" ? "zarezerwowany" : words.booked, confirmed: `potwierdzon${end} przez klienta`,
    done: kind === "stay" ? "zakończony" : end === "a" ? "odbyła się" : end === "e" ? "odbyło się" : "odbył się",
    no_show: kind === "stay" ? "nie przyjechał" : "klient nie przyszedł", cancelled: `odwołan${end}`,
  }[status];
}

/** Stan wizyty słowami. Rezerwacja, która czeka na wpłatę, nie czeka już na decyzję właściciela. */
export const visitLabel = (visit: Visit, words: TradeWords) => waitsForDeposit(visit) ? `czeka na ${depositWords(visit.deposit!.kind).acc}` : statusLabel(visit.status, words, visit.kind);
/** Klasa etykiety stanu: czekanie na wpłatę jest spokojne, decyzja właściciela rzuca się w oczy. */
export const visitMark = (visit: Visit) => `cal-state is-${waitsForDeposit(visit) ? "deposit" : visit.status}`;

/** Czy rezerwacja ma leżeć na liście spraw obok kalendarza. */
export const needsLook = (visit: Visit, now: Date) => visit.kind !== "block" && (Boolean(visit.attention) || visit.status === "pending" || depositState(visit, now) === "refund");
const DEPOSIT_ORDER = ["sent", "late", "refund", "waiting"];
/**
 * Lista spraw podzielona na rezerwacje do sprawdzenia i zaliczki. `urgent`: ile z nich czeka na ruch właściciela.
 * Rezerwacja, która czeka na wpłatę, jest tylko wśród zaliczek, chyba że klient przełożył termin.
 */
export function inboxGroups(inbox: Visit[], now: Date) {
  const state = (visit: Visit) => depositState(visit, now), order = (visit: Visit) => DEPOSIT_ORDER.indexOf(state(visit));
  const check = inbox.filter(visit => waitsForDeposit(visit) ? visit.attention === "moved" || visit.attention === "arrival" : visit.status === "pending" || (Boolean(visit.attention) && Date.parse(visit.endsAt) > now.getTime()))
    .sort((left, right) => Number(right.status === "pending") - Number(left.status === "pending"));
  const deposits = inbox.filter(visit => order(visit) >= 0).sort((left, right) => order(left) - order(right) || (state(left) === "waiting" ? String(left.deposit!.dueOn).localeCompare(String(right.deposit!.dueOn)) : left.startsAt.localeCompare(right.startsAt)));
  return { check, deposits, urgent: check.length + deposits.filter(visit => state(visit) !== "waiting" || visit.attention === "new").length };
}

/** Osoby i stanowiska, do których można przypisać wizytę (bez pokoi). */
/** Kto chciałby przyjść na zwolniony termin: wizyty późniejsze niż on, w kolejności zapisania na liście. */
export const waitingFor = (queue: Visit[], freed: Visit) => queue.filter(visit => visit.id !== freed.id && visit.startsAt > freed.startsAt);
/** Czy możemy wysłać tej osobie propozycję e-mailem. */
export const canOffer = (visit: Visit) => Boolean(visit.email) && !isMuted(visit);
/** Klient nie chce wiadomości: żadnych albo o tej jednej rezerwacji. */
export const isMuted = (visit: Visit) => Boolean(visit.remindersOff || visit.client?.remindersOff);

export const workResources = (config: BookingConfig) => config.resources.filter(item => item.is_active && item.kind !== "room");
export const rooms = (config: BookingConfig) => config.resources.filter(item => item.is_active && item.kind === "room");
/** Nazwa dla właściciela, przy takich samych pokojach z numerem: „Pokój dwuosobowy, nr 4”. */
export const ownerName = (resource: Pick<BookingResource, "name" | "room_number">) => roomLabel(resource.name, resource.room_number);
export const resourceName = (resources: BookingResource[], id: string | null) => { const known = resources.find(item => item.id === id); return known ? ownerName(known) : ""; };
/** Co jest zarezerwowane, dla właściciela: przy pobycie w jednym z takich samych pokoi z numerem. */
export function visitTitle(visit: Visit, resources: BookingResource[]) {
  const room = visit.kind === "stay" ? resources.find(item => item.id === visit.resourceId) : undefined;
  return room?.room_number ? roomLabel(visit.title || room.name, room.room_number) : visit.title;
}

/** Kolor wpisu: od usługi, pobyt od pokoju, reszta neutralna. */
export function visitTone(visit: Visit, config: BookingConfig): number | null {
  if (visit.kind === "block") return null;
  const source = visit.kind === "stay" ? config.resources.find(item => item.id === visit.resourceId) : config.services.find(item => item.id === visit.serviceId);
  return source ? source.tone : null;
}

export function messageData(visit: Visit, config: BookingConfig): VisitMessageData {
  const service = config.services.find(item => item.id === visit.serviceId), resource = config.resources.find(item => item.id === visit.resourceId), settings = config.settings;
  return {
    visit: {
      id: visit.id, kind: visit.kind, status: visit.status, title: visit.title, startsAt: visit.startsAt, endsAt: visit.endsAt, people: visit.people, priceGr: visit.priceGr, priceFrom: Boolean(service?.price_from && service.price_gr === visit.priceGr), address: visit.address, clientName: visit.who || null,
      place: visit.kind === "visit" ? service?.place || (visit.address ? "client" : "onsite") : null, prepNote: service?.prep_note || "", resource: resource?.name || null, resourceKind: resource?.kind || null, roomNumber: resource?.room_number || "", roomNote: resource?.room_note || "", roomChosen: visit.roomChosen, arrival: visit.arrival,
    },
    deposit: visit.deposit, pay: waitsForDeposit(visit) ? { account: settings?.pay_account ?? null, name: settings?.pay_name || config.business.name, blik: settings?.pay_blik ?? null } : null,
    settings: { trade: settings?.trade || "inna", slug: settings?.online_enabled ? settings.slug : null, cancelWindowH: settings?.cancel_window_h ?? 12, signature: settings?.signature || "", rules: settings?.rules || "", depositTerms: settings?.deposit_terms || "", askArrival: Boolean(settings?.ask_arrival), arrivalPhone: settings?.arrival_phone || "" },
    business: { name: config.business.name, address: config.business.address, phone: config.business.phone, reviewUrl: config.business.reviewUrl },
  };
}

/** Zaproszenie na kolejną wizytę: wiadomość do klienta, który dawno nie był. */
export function inviteText(config: BookingConfig, now: Date) {
  const settings = config.settings, { name, address, phone, reviewUrl } = config.business;
  return clientSms("invite", {
    visit: { kind: "visit", status: "done", title: "", startsAt: now.toISOString(), endsAt: now.toISOString(), people: null, priceGr: null, address: "", clientName: null, place: null, prepNote: "", resource: null, resourceKind: null },
    settings: { trade: settings?.trade || "inna", slug: settings?.online_enabled ? settings.slug : null, cancelWindowH: settings?.cancel_window_h ?? 12, signature: settings?.signature || "", rules: settings?.rules || "" }, business: { name, address, phone, reviewUrl },
  }, { now, bookingUrl: settings?.online_enabled ? config.bookingUrl : "" });
}

/** Wizyta bez e-maila albo firma bez skrzynki: przypomnienie nie wyjdzie samo, więc podpowiadamy SMS. */
export function needsSms(visit: Visit, config: BookingConfig) {
  if (visit.kind === "block" || !visit.phone || visit.remindedAt || isMuted(visit) || !["booked", "confirmed"].includes(visit.status)) return false;
  return !visit.email || !config.mailboxes.length || !(config.settings?.remind_day || config.settings?.remind_soon);
}

/** Trasa dnia w Mapach Google: start z miejsca, w którym jesteś, dalej adresy po kolei. */
export function routeUrl(addresses: string[]) {
  const stops = addresses.map(item => item.trim()).filter((item, index, all) => item && item !== all[index - 1]).slice(0, 10);
  if (!stops.length) return "";
  const query = new URLSearchParams({ api: "1", destination: stops[stops.length - 1] });
  if (stops.length > 1) query.set("waypoints", stops.slice(0, -1).join("|"));
  return `https://www.google.com/maps/dir/?${query}`;
}
