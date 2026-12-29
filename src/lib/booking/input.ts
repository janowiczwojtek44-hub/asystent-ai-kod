import { z } from "zod";
import { bankAccount } from "@/lib/booking/deposit.mjs";
import { addDays, atWarsaw, daysBetween, isDay, minutesInput, parseTime } from "@/lib/booking/time.mjs";
import { normalizePhone } from "@/lib/booking/phone.mjs";
import { isValidSlug } from "@/lib/booking/slug.mjs";
import { MAX_FEATURES } from "@/lib/booking/showcase.mjs";
import { stayTimes } from "@/lib/booking/slots.mjs";
import { TRADES } from "@/lib/trades/presets.mjs";

const day = z.string().refine(isDay, "Wybierz dzień.");
const text = (max: number) => z.string().trim().max(max, `Tekst może mieć najwyżej ${max} znaków.`);
const id = z.string().uuid("Odśwież stronę i spróbuj ponownie.");
const price = z.number().int().min(0).max(100_000_000).nullable();
const clock = z.string().refine(value => parseTime(value) !== null, "Podaj godzinę, np. 9:00.");
/** Godzina przyjazdu: „9:00” i „09:00” to to samo. */
export const arrivalField = clock.transform(value => minutesInput(parseTime(value)!));
/** Telefon w dowolnym zapisie -> +48600100200. Pusty = brak. */
export const phoneField = z.string().trim().max(40).transform((value, context) => {
  if (!value) return null;
  const phone = normalizePhone(value);
  if (!phone) { context.addIssue({ code: "custom", message: "Sprawdź numer telefonu. Powinien mieć 9 cyfr." }); return z.NEVER; }
  return phone;
});
export const emailField = z.string().trim().toLowerCase().max(320).refine(value => !value || /^[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}$/.test(value), "Sprawdź adres e-mail.").transform(value => value || null);
const details = z.record(z.string().regex(/^[a-z0-9_]{1,30}$/), text(300)).refine(value => Object.keys(value).length <= 12, "Za dużo pól.").transform(value => Object.fromEntries(Object.entries(value).filter(([, item]) => item)));

export const clientInput = z.object({
  name: text(120).min(1, "Podaj imię i nazwisko albo nazwę."), phone: phoneField.nullish().transform(value => value ?? null), email: emailField.nullish().transform(value => value ?? null), address: text(300).default(""), notes: text(2000).default(""),
  details: details.default({}), remindersOff: z.boolean().default(false), marketing: z.boolean().optional(),
});
export type ClientInput = z.infer<typeof clientInput>;

export const visitInput = z.object({
  kind: z.enum(["visit", "stay", "block"]).default("visit"),
  day, endDay: day.nullish(), minutes: z.number().int().min(0).max(1439).nullish(), durationMin: z.number().int().min(5, "Wizyta trwa co najmniej 5 minut.").max(1440, "Wizyta może trwać najwyżej dobę.").nullish(),
  clientId: id.nullish(), newClient: clientInput.nullish(), serviceId: id.nullish(), resourceId: z.union([id, z.literal("auto"), z.string().regex(/^card:[0-9a-f-]{36}$/i)]).nullish(),
  title: text(160).default(""), people: z.number().int().min(1).max(200).nullish(), priceGr: price.default(null), address: text(300).default(""), note: text(2000).default(""), caseId: id.nullish(), quoteId: id.nullish(),
  /** O której przyjedzie gość. Brak pola = bez zmiany, null = nie wiadomo. */
  arrival: arrivalField.nullable().optional(),
});
export type VisitInput = z.infer<typeof visitInput>;

/** Początek i koniec w czasie polskim: wizyta z godziną, pobyt od zameldowania, wolne na całe dni. */
export function visitTimes(input: Pick<VisitInput, "kind" | "day" | "endDay" | "minutes" | "durationMin">, settings: { checkin_time?: string; checkout_time?: string }): { from: Date; to: Date } | { error: string } {
  if (input.kind === "stay") {
    const nights = input.endDay ? daysBetween(input.day, input.endDay) : 1;
    if (nights < 1) return { error: "Wyjazd musi być po przyjeździe." };
    if (nights > 90) return { error: "Pobyt może trwać najwyżej 90 nocy." };
    const { checkin, checkout } = stayTimes(settings);
    return { from: atWarsaw(input.day, checkin), to: atWarsaw(addDays(input.day, nights), checkout) };
  }
  if (input.minutes === null || input.minutes === undefined) {
    if (input.kind !== "block") return { error: "Wybierz godzinę." };
    const days = input.endDay ? daysBetween(input.day, input.endDay) + 1 : 1;
    if (days < 1) return { error: "Koniec musi być po początku." };
    if (days > 90) return { error: "Wolne może trwać najwyżej 90 dni. Dodaj je w częściach." };
    return { from: atWarsaw(input.day), to: atWarsaw(addDays(input.day, days)) };
  }
  const from = atWarsaw(input.day, input.minutes);
  return { from, to: new Date(from.getTime() + (input.durationMin || 60) * 60000) };
}

/** Krótkie cechy na kartę oferty: „Wi-Fi”, „Kominek”. Powtórzenia i puste odpadają. */
const features = z.array(text(40)).max(60).default([]).transform(items => items.filter((item, index) => item && items.findIndex(other => other.toLowerCase() === item.toLowerCase()) === index)).refine(items => items.length <= MAX_FEATURES, `Najwyżej ${MAX_FEATURES} haseł.`);
/** Zaliczka przy pozycji: puste = zasada firmy, 0 = bez zaliczki, inaczej kwota za rezerwację. */
const ownDeposit = z.number().int().min(0).max(100_000_000).nullable().default(null);
const hours = z.record(z.string().regex(/^[1-7]$/), z.tuple([clock, clock]).refine(([from, to]) => (parseTime(from) ?? 0) < (parseTime(to) ?? 0), "Koniec pracy musi być po początku.").nullable());
export const serviceInput = z.object({
  name: text(120).min(1, "Podaj nazwę usługi."), description: text(1200).default(""), prep_note: text(500).default(""), duration_min: z.number().int().min(5).max(1440), price_gr: price.default(null), price_from: z.boolean().default(false),
  capacity: z.number().int().min(1).max(200).default(1), place: z.enum(["onsite", "client", "remote"]).default("onsite"), resource_ids: z.array(id).max(40).default([]), recall_days: z.number().int().min(7).max(730).nullable().default(null),
  fixed_times: z.array(z.object({ weekday: z.number().int().min(1).max(7), time: clock })).max(40).default([]), online: z.boolean().default(true), tone: z.number().int().min(0).max(7).default(0), is_active: z.boolean().default(true),
  deposit_gr: ownDeposit, features,
});
export const resourceInput = z.object({
  kind: z.enum(["person", "station", "room"]), name: text(80).min(1, "Podaj nazwę."), description: text(1200).default(""), tone: z.number().int().min(0).max(7).default(0), capacity: z.number().int().min(1).max(60).default(1),
  price_gr: price.default(null), hours: hours.nullable().default(null), online: z.boolean().default(true), is_active: z.boolean().default(true), deposit_gr: ownDeposit, features, pick_room: z.boolean().default(true),
});
export const hoursInput = z.array(z.object({ weekday: z.number().int().min(1).max(7), is_open: z.boolean(), opens_at: clock, closes_at: clock })
  .refine(item => !item.is_open || (parseTime(item.opens_at) ?? 0) < (parseTime(item.closes_at) ?? 0), "Godzina zamknięcia musi być po otwarciu.")).length(7).refine(rows => new Set(rows.map(row => row.weekday)).size === 7, "Podaj każdy dzień tygodnia raz.");
export const clientFieldsInput = z.array(z.object({ key: z.string().regex(/^[a-z0-9_]{1,30}$/), label: text(40).min(1, "Podaj nazwę pola."), placeholder: text(60).default(""), ask_online: z.boolean().default(false) })).max(6, "Najwyżej 6 pól.");
const nullableClock = clock.nullable();
export const settingsInput = z.object({
  trade: z.enum(TRADES.map(trade => trade.key) as [string, ...string[]]), mode: z.enum(["visits", "stays"]), slug: z.string().trim().toLowerCase().refine(isValidSlug, "Adres może mieć małe litery, cyfry i myślniki (3–48 znaków)."), online_enabled: z.boolean(),
  intro: text(600), rules: text(1500), slot_step_min: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(20), z.literal(30), z.literal(60)]), lead_time_min: z.number().int().min(0).max(20160), horizon_days: z.number().int().min(1).max(365),
  buffer_min: z.number().int().min(0).max(180), break_start: nullableClock, break_end: nullableClock, closed_on_holidays: z.boolean(), auto_confirm: z.boolean(), choose_resource: z.boolean(), cancel_window_h: z.number().int().min(0).max(336),
  checkin_time: clock, checkout_time: clock, min_nights: z.number().int().min(1).max(60), client_fields: clientFieldsInput, mail_channel: z.enum(["gmail", "imap_email", "other_email"]).nullable(), confirm_email: z.boolean(),
  remind_day: z.boolean(), remind_day_hour: z.number().int().min(7).max(20), remind_soon: z.boolean(), remind_soon_min: z.number().int().min(30).max(720), ask_review: z.boolean(), recall: z.boolean(),
  notify_owner: z.boolean(), notify_email: emailField.transform(value => value || ""), brief: z.boolean(), brief_hour: z.number().int().min(5).max(11), signature: text(300),
  deposit_mode: z.enum(["none", "percent", "fixed", "chosen"]), deposit_percent: z.number().int().min(1, "Zaliczka to co najmniej 1% ceny.").max(100, "Zaliczka to najwyżej 100% ceny."), deposit_fixed_gr: z.number().int().min(100, "Zaliczka to co najmniej 1 zł.").max(100_000_000).nullable(),
  deposit_kind: z.enum(["zaliczka", "zadatek", "zadatek_1x"]), deposit_days: z.number().int().min(0).max(30), deposit_release: z.boolean(), deposit_terms: text(600), pay_name: text(70),
  pay_account: z.string().trim().max(60).nullable().transform((value, context) => {
    if (!value) return null;
    const account = bankAccount(value);
    if (!account) { context.addIssue({ code: "custom", message: "Sprawdź numer konta. Powinien mieć 26 cyfr, a w tym jest literówka albo brakuje cyfr." }); return z.NEVER; }
    return account;
  }),
  pay_blik: phoneField.nullable().refine(value => !value || /^\+48\d{9}$/.test(value), "BLIK na telefon działa z polskim numerem: 9 cyfr."),
  ask_arrival: z.boolean(), arrival_until: arrivalField, arrival_phone: phoneField.transform(value => value || ""), ai_booking: z.boolean(), share_stats: z.boolean(), fill_gaps: z.boolean(),
}).partial();
