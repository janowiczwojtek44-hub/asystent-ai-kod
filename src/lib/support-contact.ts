import { SALES_CONTACT } from "@/lib/sales-contact";
import { BRAND } from "@/lib/brand.mjs";

/**
 * Adres, na który klienci piszą po pomoc i po dodanie konta Gmail.
 * Jedno miejsce: zmień NEXT_PUBLIC_SUPPORT_EMAIL (przy budowaniu) albo wartość zapasową poniżej.
 */
export const SUPPORT_EMAIL = process.env.NEXT_PUBLIC_SUPPORT_EMAIL?.trim() || SALES_CONTACT.email;

export function supportMailto(subject: string, body: string) {
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/** Gotowy mail z prośbą o dodanie konta Gmail (krok 1 w Integracjach). */
export function gmailRequestMailto(address = "") {
  return supportMailto(
    `${BRAND}: dodanie konta Gmail`,
    `Dzień dobry, proszę o dodanie mojego konta Gmail: ${address || "___"} do ${BRAND}.`,
  );
}

/** Prośba o pomoc w konfiguracji: kto pisze i z czym, żeby nie trzeba było dopytywać. */
export function setupHelpMailto() {
  return supportMailto(`${BRAND}: pomoc w konfiguracji`, "Dzień dobry,\n\nproszę o pomoc w konfiguracji.\n\nNazwa firmy: \nCo chcę ustawić: \nTelefon do kontaktu: \n");
}

/** Ogólny mail do pomocy (zakładka Pomoc). */
export function helpMailto() {
  return supportMailto(`${BRAND}: pytanie`, "Dzień dobry,\n\nmam pytanie: ");
}
