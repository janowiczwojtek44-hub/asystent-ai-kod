import type { Deposit, DepositKind, DepositMode } from "@/lib/booking/deposit.mjs";
import type { ClientField } from "@/lib/trades/presets.mjs";
import type { FixedTime, HoursRow } from "@/lib/booking/slots.mjs";

export type VisitStatus = "pending" | "booked" | "confirmed" | "done" | "no_show" | "cancelled";
export type VisitKind = "visit" | "stay" | "block";
export type VisitPlace = "onsite" | "client" | "remote";
export type MailChannel = "gmail" | "imap_email" | "other_email";

export type BookingSettings = {
  trade: string; mode: "visits" | "stays"; slug: string | null; online_enabled: boolean; intro: string; rules: string;
  slot_step_min: number; lead_time_min: number; horizon_days: number; buffer_min: number; break_start: string | null; break_end: string | null;
  closed_on_holidays: boolean; auto_confirm: boolean; choose_resource: boolean; cancel_window_h: number; checkin_time: string; checkout_time: string; min_nights: number;
  client_fields: ClientField[]; mail_channel: MailChannel | null; confirm_email: boolean; remind_day: boolean; remind_day_hour: number; remind_soon: boolean; remind_soon_min: number;
  ask_review: boolean; recall: boolean; notify_owner: boolean; notify_email: string; brief: boolean; brief_hour: number; signature: string; feed_version: number;
  /** Zaliczka przy rezerwacji online i dane do wpłaty. pay_account: 26 cyfr, pay_blik: telefon. */
  deposit_mode: DepositMode; deposit_percent: number; deposit_fixed_gr: number | null; deposit_kind: DepositKind; deposit_days: number; deposit_release: boolean; deposit_terms: string;
  pay_name: string; pay_account: string | null; pay_blik: string | null;
  /** Godzina przyjazdu przy noclegach: gość musi ją podać. arrival_until: najpóźniejsza do wyboru, arrival_phone: numer na zmiany w drodze (pusty = numer firmy). */
  ask_arrival: boolean; arrival_until: string; arrival_phone: string;
  /** Czy asystent AI klienta może sprawdzać terminy i rezerwować przez serwer MCP. */
  ai_booking: boolean;
  /** Zgoda na zbiorczą statystykę branży (umowa powierzenia, §4). Kto i kiedy ją włączył, zapisuje baza. */
  share_stats: boolean;
  /** Zwolniony termin od razu proponujemy e-mailem osobom, które chcą przyjść wcześniej. */
  fill_gaps: boolean;
};
/** url mają tylko rysunki z przykładu na stronie głównej. */
export type OfferPhoto = {
  id: string; width: number; height: number; url?: string;
  /** Który z takich samych pokoi jest na zdjęciu; puste = cała karta. Tylko dla właściciela. */
  room_id?: string | null;
  /** To samo dla gościa: numer pokoju z listy `units` i gotowy podpis „nr 4: widok na staw”. */
  unit?: string; caption?: string;
};
/** To, co usługa, osoba i pokój mają wspólnego dla klienta. deposit_gr: puste = zasada firmy, 0 = bez zaliczki. */
type OfferExtras = { deposit_gr: number | null; features: string[]; photos: OfferPhoto[] };
export type BookingResource = OfferExtras & {
  id: string; kind: "person" | "station" | "room"; name: string; description: string; tone: number; capacity: number; price_gr: number | null;
  hours: Record<string, [string, string] | null> | null; online: boolean; is_active: boolean; position: number;
  /** Prawdziwy numer pokoju. Gość widzi go dopiero, gdy właściciel opisze, czym pokoje się różnią. */
  room_number: string;
  /** Czym ten pokój różni się od takich samych: „widok na staw”. */
  room_note: string;
  /** Czy gość może wybrać konkretny pokój z karty. Liczy się przy głównym pokoju. */
  pick_room: boolean;
  /** Główny pokój karty, na której goście widzą ten i takie same pokoje. */
  twin_of: string | null;
};
export type BookingService = OfferExtras & {
  id: string; name: string; description: string; prep_note: string; duration_min: number; price_gr: number | null; price_from: boolean; capacity: number; place: VisitPlace;
  resource_ids: string[]; recall_days: number | null; fixed_times: FixedTime[]; online: boolean; tone: number; is_active: boolean; position: number;
};
export type Business = { name: string; address: string; phone: string; email: string; industry: string; reviewUrl: string; logoUrl: string };
export type Mailbox = { channel: MailChannel; account: string };

/** Wszystko, co kalendarz musi wiedzieć o firmie. settings=null: kalendarz nie był jeszcze ustawiany. */
export type BookingConfig = {
  settings: BookingSettings | null; services: BookingService[]; resources: BookingResource[]; hours: HoursRow[]; business: Business;
  mailboxes: Mailbox[]; googleConnected: boolean; bookingUrl: string; feedUrl: string;
  /** Konto z ustawień wycen jako podpowiedź przy włączaniu zaliczek. Tylko dla właściciela. */
  accountHint: string;
};

/** Termin po odwołanej wizycie i to, co z nim zrobiliśmy. offered: ilu osobom go zaproponowano. */
export type VisitOpening = { status: "new" | "offered" | "taken" | "closed"; offered: number; takenBy: string | null };
export type VisitClient = { id: string; name: string; phone: string | null; email: string | null; remindersOff: boolean };
export type Visit = {
  id: string; kind: VisitKind; status: VisitStatus; title: string; startsAt: string; endsAt: string; people: number | null; priceGr: number | null;
  address: string; note: string; clientNote: string; source: "manual" | "online" | "inbox" | "series"; seriesId: string | null; attention: "new" | "cancelled" | "moved" | "arrival" | null;
  wantsEarlier: boolean; confirmedAt: string | null; cancelledBy: "owner" | "client" | "deadline" | null; remindedAt: string | null; serviceId: string | null; resourceId: string | null;
  /** Kto przyjdzie: dane z tej rezerwacji, a gdy ich nie ma — z kartoteki. */
  who: string; phone: string | null; email: string | null;
  client: VisitClient | null; url: string; deposit: Deposit | null;
  /** O której gość przyjedzie („18:30”). Tylko przy pobycie. */
  arrival: string | null;
  /** Gość sam wybrał ten pokój spośród takich samych. */
  roomChosen: boolean;
  /** Klient wyłączył wiadomości o tej jednej rezerwacji. Całą kartotekę wyłącza client.remindersOff. */
  remindersOff: boolean;
  /** Tylko przy odwołanej wizycie na liście „Do sprawdzenia”. */
  opening?: VisitOpening | null;
};
export type ClientRow = {
  id: string; name: string; phone: string | null; email: string | null; address: string; notes: string; details: Record<string, string>;
  source: string; reminders_off: boolean; marketing_consent_at: string | null; created_at: string;
};
export type ClientOverview = {
  id: string; name: string; phone: string | null; email: string | null; source: string; reminders_off: boolean; marketing_consent_at: string | null; created_at: string;
  visits_count: number; no_shows: number; last_at: string | null; next_at: string | null; revenue_gr: number;
};
export type FreeDay = { day: string; slots: Array<{ start: string; end: string; label: string; left: number; resourceIds: string[] }> };
