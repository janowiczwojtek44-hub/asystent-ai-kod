// To, co widzi klient na stronie rezerwacji. Wspólne dla strony publicznej i podglądu w Kalendarzu. Bez dostępu do bazy.
import { arrivalPhone, arrivalTimes, askedFields } from "@/lib/booking/arrival.mjs";
import { assistantAddress } from "@/lib/booking/client-terms";
import { depositFor, depositRule, type DepositKind } from "@/lib/booking/deposit.mjs";
import { openingLines } from "@/lib/booking/opening.mjs";
import { guestCard, type GuestUnit } from "@/lib/booking/rooms.mjs";
import { longestDay, stayTimes } from "@/lib/booking/slots.mjs";
import { minutesLabel } from "@/lib/booking/time.mjs";
import type { BookingConfig, OfferPhoto, VisitPlace } from "@/lib/booking/types";
import { tradeByKey, type ClientField, type TradeWords } from "@/lib/trades/presets.mjs";

export type PublicPerson = { id: string; name: string; description: string; photo: OfferPhoto | null };
/** Karta oferty: opis, krótkie cechy („Wi-Fi”) i zdjęcia, pierwsze jest główne. */
type Showcase = { description: string; features: string[]; photos: OfferPhoto[] };
export type PublicService = Showcase & {
  id: string; name: string; minutes: number; priceGr: number | null; priceFrom: boolean; place: VisitPlace;
  /** Miejsca w grupie (1 = wizyta indywidualna). */
  seats: number;
  /** Ile osób naraz może przyjść na jedną rezerwację; 1 = nie pytamy. */
  maxPeople: number; people: PublicPerson[];
  /** Zaliczka za tę usługę w groszach; null = bez zaliczki. */
  depositGr: number | null;
};
export type PublicRoom = Showcase & {
  id: string; name: string; capacity: number; priceGr: number | null;
  /** Takie same pokoje, które czymś się różnią („nr 4: widok na staw”). Pusto = gość widzi jeden pokój. pick: może wybrać konkretny. */
  units: GuestUnit[]; pick: boolean;
};
export type PublicPage = {
  slug: string; trade: string; stays: boolean; words: TradeWords; staffLabel: string; staffAcc: string;
  name: string; address: string; phone: string; logoUrl: string; intro: string; rules: string; opening: Array<{ days: string; time: string }>;
  services: PublicService[]; rooms: PublicRoom[]; fields: ClientField[]; maxGuests: number; minNights: number; checkin: string; checkout: string;
  autoConfirm: boolean; cancelWindowH: number; horizonDays: number; sendsEmail: boolean;
  /** Zasady zaliczki do pokazania przed rezerwacją. rule: „30% ceny” albo „200 zł”, puste = tylko przy niektórych pozycjach. Numeru konta tu nie ma: widzi go dopiero osoba z rezerwacją. */
  deposit: { kind: DepositKind; days: number; terms: string; rule: string } | null;
  /** Godziny przyjazdu do wyboru i telefon na zmiany w drodze; null = firma o godzinę nie pyta. */
  arrival: { times: string[]; phone: string } | null;
  /** Adres dla asystenta AI klienta. Pusty = firma nie przyjmuje takich rezerwacji. */
  assistantUrl: string;
};

export function publicPage(config: BookingConfig): PublicPage {
  const settings = config.settings!, trade = tradeByKey(settings.trade), stays = settings.mode === "stays";
  const active = config.resources.filter(item => item.is_active), staff = active.filter(item => item.kind !== "room"), rooms = active.filter(item => item.kind === "room" && item.online && !item.twin_of);
  const services = stays ? [] : config.services.filter(item => item.is_active && item.online).flatMap((service): PublicService[] => {
    const able = staff.filter(item => item.online && (!service.resource_ids.length || service.resource_ids.includes(item.id)));
    if ((staff.length && !able.length) || (!service.fixed_times.length && service.duration_min > longestDay({ hours: config.hours, resources: able }))) return [];
    const choice = settings.choose_resource && service.capacity === 1 && able.length > 1 ? able.filter(item => item.kind === "person") : [];
    return [{
      id: service.id, name: service.name, description: service.description, features: service.features, photos: service.photos, depositGr: depositFor(settings, service, service.price_gr), minutes: service.duration_min, priceGr: service.price_gr, priceFrom: service.price_from, place: service.place, seats: service.capacity,
      maxPeople: service.capacity > 1 ? service.capacity : Math.max(1, ...able.map(item => item.kind === "station" ? item.capacity : 1)), people: choice.map(({ id, name, description, photos }) => ({ id, name, description, photo: photos[0] || null })),
    }];
  });
  const { checkin, checkout } = stayTimes(settings);
  return {
    slug: settings.slug || "", trade: trade.key, stays, words: trade.words, staffLabel: trade.staff.one, staffAcc: trade.staff.acc,
    name: config.business.name || "Rezerwacja online", address: config.business.address, phone: config.business.phone, logoUrl: /^(https:\/\/|\/logo\/)/.test(config.business.logoUrl) ? config.business.logoUrl : "",
    intro: settings.intro, rules: settings.rules, opening: stays ? [] : openingLines(config.hours), services,
    rooms: stays ? rooms.map(room => ({ id: room.id, name: room.name, description: room.description, features: room.features, capacity: room.capacity, priceGr: room.price_gr, ...guestCard(room, config.resources) })) : [],
    fields: askedFields(settings.client_fields, stays && settings.ask_arrival).filter(field => field.ask_online && field.label.trim()), maxGuests: Math.max(1, ...rooms.map(room => room.capacity)), minNights: Math.max(1, settings.min_nights), checkin: minutesLabel(checkin), checkout: minutesLabel(checkout),
    autoConfirm: settings.auto_confirm, cancelWindowH: settings.cancel_window_h, horizonDays: settings.horizon_days, sendsEmail: settings.confirm_email && config.mailboxes.length > 0,
    deposit: settings.deposit_mode === "none" ? null : { kind: settings.deposit_kind, days: settings.deposit_days, terms: settings.deposit_terms, rule: depositRule(settings) },
    arrival: stays && settings.ask_arrival ? { times: arrivalTimes(settings), phone: arrivalPhone(settings, config.business) } : null, assistantUrl: settings.ai_booking ? assistantAddress(config.bookingUrl) : "",
  };
}

/** Wolna godzina, jaką dostaje klient. `left`: ile miejsc zostało w grupie. */
export type PublicSlot = { start: string; label: string; left: number };
export type PublicDay = { day: string; slots: PublicSlot[] };
export type PublicNight = { day: string; free: number; arrival: boolean };
/** free: które z pokoi karty są wolne przez cały pobyt; tylko gdy gość może wybrać. */
export type PublicOffer = PublicRoom & { nights: number; totalGr: number | null; depositGr: number | null; free?: string[] };

/** Skąd strona bierze terminy, gdy nie z serwera. Tak działa rezerwacja na próbę na stronie głównej: wszystko liczy przeglądarka. */
export type BookingSource<Request = unknown> = {
  days(query: { service: string; resource: string; people: number; from: string; days: number }): PublicDay[];
  nights(query: { from: string; days: number; people: number; room?: string }): PublicNight[];
  rooms(query: { arrival: string; departure: string; people: number; room?: string }): PublicOffer[];
  /** Dane, z którymi zaczyna formularz. */
  contact: { name: string; phone: string; email: string; marketing: boolean };
  book(request: Request): void;
};
