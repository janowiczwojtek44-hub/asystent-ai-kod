import { SALES_CONTACT } from "@/lib/sales-contact";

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
    "Asystent AI: dodanie konta Gmail",
    `Dzień dobry, proszę o dodanie mojego konta Gmail: ${address || "___"} do Asystenta AI.`,
  );
}

/** Prośba o pomoc w konfiguracji: kto pisze i z czym, żeby nie trzeba było dopytywać. */
export function setupHelpMailto() {
  return supportMailto("Asystent AI: pomoc w konfiguracji", "Dzień dobry,\n\nproszę o pomoc w konfiguracji.\n\nNazwa firmy: \nCo chcę ustawić: \nTelefon do kontaktu: \n");
}

/** Ogólny mail do pomocy (zakładka Pomoc). */
export function helpMailto() {
  return supportMailto("Asystent AI: pytanie", "Dzień dobry,\n\nmam pytanie: ");
}
