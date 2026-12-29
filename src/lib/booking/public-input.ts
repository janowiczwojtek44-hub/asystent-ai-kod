import { z } from "zod";
import { emailField, phoneField } from "@/lib/booking/input";
import { ORIGINS, type Origin } from "@/lib/booking/origin.mjs";
import { isDay } from "@/lib/booking/time.mjs";

const id = z.string().uuid("Odśwież stronę i spróbuj ponownie."), day = z.string().refine(isDay, "Wybierz dzień.");
const text = (max: number) => z.string().trim().max(max, `Tekst może mieć najwyżej ${max} znaków.`);
/** Adres i imię trafiają do e-maila, więc nie przyjmujemy w nich odnośników (nikt nie wyśle cudzą skrzynką reklamy). */
const plainText = (max: number, message: string) => text(max).refine(value => !/https?:|www\.|:\/\/|\.[a-z]{2,}\//i.test(value), message);
/** Godzina przyjazdu z listy na stronie: „18:30”. */
const hour = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Wybierz godzinę przyjazdu.");
const number = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

export const slotsQuery = z.object({ service: id, from: day, days: number(1, 31).default(28), people: number(1, 200).default(1), resource: id.optional() });
/** room: gość wybrał już konkretny pokój i pyta tylko o niego. */
export const nightsQuery = z.object({ from: day, days: number(1, 62).default(31), people: number(1, 200).default(1), room: id.optional() });
export const offersQuery = z.object({ arrival: day, departure: day, people: number(1, 200).default(1), room: id.optional() });

const guest = {
  name: plainText(120, "Podaj samo imię i nazwisko.").refine(value => value.length >= 2, "Podaj imię i nazwisko."),
  phone: phoneField.refine(value => value !== null, "Podaj numer telefonu."), email: emailField.default(null),
  note: text(500).default(""), address: plainText(300, "Podaj sam adres, bez linków.").default(""),
  details: z.record(z.string().regex(/^[a-z0-9_]{1,30}$/), text(120)).default({}),
  marketing: z.boolean().default(false), earlier: z.boolean().default(false), people: z.number().int().min(1).max(200).default(1),
  /** Zaliczka, którą klient widział przed zapisaniem. Serwer liczy ją jeszcze raz i nie przyjmie innej. */
  deposit: z.number().int().min(1).max(100_000_000).nullable().default(null),
  /** Skąd klient otworzył stronę. Nieznana wartość nie może zatrzymać rezerwacji. */
  origin: z.enum(ORIGINS as [Origin, ...Origin[]]).nullable().catch(null),
  /** Pole niewidoczne dla ludzi. Wypełniają je tylko automaty. */
  website: z.string().max(200).default(""),
};
export const bookingInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("visit"), serviceId: id, resourceId: id.nullable().default(null), start: z.string().datetime("Wybierz godzinę."), ...guest }),
  // unitId: gość wybrał konkretny pokój z karty, np. z widokiem na staw.
  z.object({ kind: z.literal("stay"), roomId: id, unitId: id.nullable().default(null), arrival: day, departure: day, time: hour.nullable().default(null), ...guest }),
]);
export type BookingInput = z.infer<typeof bookingInput>;

export const visitAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("confirm") }),
  z.object({ action: z.literal("cancel"), reason: text(300).default("") }),
  z.object({ action: z.literal("move"), start: z.string().datetime("Wybierz godzinę.") }),
  z.object({ action: z.literal("earlier"), on: z.boolean() }),
  z.object({ action: z.literal("reminders"), on: z.boolean() }),
  /** Wolny termin z e-maila: klient go bierze albo dziękuje. */
  z.object({ action: z.literal("take"), opening: id }),
  z.object({ action: z.literal("decline"), opening: id }),
  /** Klient zgłasza, że wysłał przelew z zaliczką (albo cofa zgłoszenie). */
  z.object({ action: z.literal("deposit"), on: z.boolean() }),
  /** Gość podaje albo zmienia godzinę przyjazdu. */
  z.object({ action: z.literal("arrival"), time: hour }),
]);
