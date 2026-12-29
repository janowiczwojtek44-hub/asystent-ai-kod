// Salon i agroturystyka w pamięci: wspólne dla testów silnika rezerwacji i serwera MCP.
// Zegar stoi na poniedziałku 4 stycznia 2027, godz. 9:00 w Polsce.
import { mock } from "node:test";
import { stub } from "./helpers-alias.mjs";
import { memoryDb } from "./helpers-db.mjs";

process.env.OAUTH_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.NEXT_PUBLIC_APP_URL = "https://app.test";
stub("@/lib/booking/notify", "export const queueClientEmail = async (...args) => globalThis.mails.client(...args); export const queueOwnerEmail = async (...args) => globalThis.mails.owner(...args); export const withId = message => ({ ...message, visit: { ...message.visit, id: message.visit_id } });");
mock.timers.enable({ apis: ["Date"], now: new Date("2027-01-04T08:00:00Z") });

const id = number => `${String(number).repeat(8)}-1111-4111-8111-111111111111`;
export const SALON = id(1), FARM = id(2), CUT = id(3), COLOR = id(4), HOME = id(5), CLASS = id(6), KASIA = id(7), ANIA = id(8), VISIT = id(9);
export const ROOM_4 = "aaaaaaaa-1111-4111-8111-111111111111", ROOM_5 = "bbbbbbbb-1111-4111-8111-111111111111", COTTAGE = "cccccccc-1111-4111-8111-111111111111";

const settings = {
  trade: "fryzjer", mode: "visits", online_enabled: true, ai_booking: true, intro: "", rules: "Odwołaj najpóźniej dzień wcześniej.", slot_step_min: 30, lead_time_min: 60, horizon_days: 60, buffer_min: 0, break_start: null, break_end: null, closed_on_holidays: true,
  auto_confirm: true, choose_resource: true, cancel_window_h: 24, checkin_time: "15:00:00", checkout_time: "11:00:00", min_nights: 1, client_fields: [{ key: "dlugosc", label: "Długość włosów", placeholder: "", ask_online: true }, { key: "tajne", label: "Uwagi wewnętrzne", placeholder: "", ask_online: false }],
  mail_channel: "gmail", confirm_email: true, deposit_mode: "chosen", deposit_percent: 30, deposit_fixed_gr: null, deposit_kind: "zaliczka", deposit_days: 3, deposit_release: false, deposit_terms: "", pay_name: "Salon Ani", pay_account: "61109010140000071219812874", pay_blik: null,
  ask_arrival: false, arrival_until: "21:00:00", arrival_phone: "", feed_version: 1, signature: "",
};
const service = values => ({ organization_id: SALON, description: "", prep_note: "tajna notatka", duration_min: 60, price_gr: 12000, price_from: false, capacity: 1, place: "onsite", resource_ids: [], recall_days: null, fixed_times: [], online: true, tone: 0, is_active: true, position: 0, deposit_gr: null, features: [], ...values });
const resource = values => ({ organization_id: SALON, kind: "person", description: "", tone: 0, capacity: 1, price_gr: null, hours: null, online: true, is_active: true, position: 0, deposit_gr: null, features: [], room_number: "", room_note: "", pick_room: true, twin_of: null, ...values });
const week = organizationId => [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ organization_id: organizationId, weekday, is_open: weekday < 6, opens_at: "09:00:00", closes_at: "17:00:00" }));

/** Dwie firmy w bazie. change(tables) poprawia dane przed testem, saved: co odpowiada baza przy zapisie. */
export function bookingWorld(change = () => {}, { saved = {}, ...options } = {}) {
  const tables = {
    booking_settings: [
      { ...settings, organization_id: SALON, slug: "salon-ani" },
      { ...settings, organization_id: FARM, slug: "folwark", trade: "noclegi", mode: "stays", rules: "", min_nights: 2, ask_arrival: true, client_fields: [], deposit_mode: "percent" },
    ],
    booking_services: [
      service({ id: CUT, name: "Strzyżenie damskie" }), service({ id: COLOR, name: "Koloryzacja", duration_min: 120, price_gr: 25000, price_from: true, deposit_gr: 5000, position: 1 }),
      service({ id: HOME, name: "Wizyta domowa", place: "client", position: 2 }), service({ id: CLASS, name: "Warsztaty czesania", capacity: 8, fixed_times: [{ weekday: 4, time: "12:00" }], position: 3 }),
    ],
    booking_resources: [
      resource({ id: KASIA, name: "Kasia" }), resource({ id: ANIA, name: "Ania", position: 1 }),
      resource({ organization_id: FARM, id: ROOM_4, kind: "room", name: "Pokój dwuosobowy", capacity: 2, price_gr: 25000, room_number: "4", room_note: "widok na staw" }),
      resource({ organization_id: FARM, id: ROOM_5, kind: "room", name: "Pokój dwuosobowy", capacity: 2, price_gr: 25000, room_number: "5", twin_of: ROOM_4, position: 1 }),
      resource({ organization_id: FARM, id: COTTAGE, kind: "room", name: "Domek", capacity: 6, price_gr: 60000, position: 2 }),
    ],
    business_hours: [...week(SALON), ...week(FARM)],
    business_profiles: [{ organization_id: SALON, business_name: "Salon Ani", address: "ul. Długa 5, Kraków", phone: "+48 600-100-200", business_email: "prywatny@example.com" }, { organization_id: FARM, business_name: "Folwark Test", address: "", phone: "" }],
    organization_integrations: [{ organization_id: SALON, provider: "google_gmail", connection_status: "connected", provider_account_email: "salon@example.com" }],
    visits: [],
  };
  change(tables);
  const db = memoryDb(tables, { ...options, rpc: { visits_feature_enabled: true, book_visit_online: { ok: true, id: VISIT, status: "booked", resource_id: KASIA, deposit: false, ...saved } } });
  globalThis.mails = { sent: [], client: async (_db, visitId, type) => { globalThis.mails.sent.push(["client", visitId, type]); return "queued"; }, owner: async (_db, visitId, type) => { globalThis.mails.sent.push(["owner", visitId, type]); return "queued"; } };
  /** Dane, które trafiły do bazy przy zapisie rezerwacji. */
  return { db, tables, bookings: () => db.calls.filter(call => call.rpc === "book_visit_online").map(call => call.args) };
}
/** Zajęty termin w kalendarzu. */
export const busy = (from, to, values = {}) => ({ id: `busy-${from}`, organization_id: SALON, kind: "visit", status: "booked", service_id: CUT, resource_id: KASIA, people: 1, starts_at: from, ends_at: to, ...values });
