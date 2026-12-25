import { SALES_CONTACT } from "@/lib/sales-contact";

/**
 * Dane usługodawcy wyświetlane w regulaminie, polityce prywatności i umowie
 * powierzenia.
 */
export const LEGAL = {
  serviceName: "Asystent AI",
  serviceUrl: "https://asystent-ai-app.asystent-ai.workers.dev",
  companyName: "Wojciech Janowicz",
  address: "Dziubielewo 2, 66-340 Przytoczna",
  /** Działalność nierejestrowana (art. 5 Prawa przedsiębiorców) — bez NIP. Po rejestracji firmy wpisz NIP tutaj. */
  nip: "",
  legalForm: "działalność nierejestrowana (art. 5 ustawy Prawo przedsiębiorców)",
  email: SALES_CONTACT.email,
  phone: SALES_CONTACT.phone,
  effectiveDate: "29 listopada 2026",
  /** Polityka prywatności i umowa powierzenia: doszły kalendarz wizyt, lista klientów, rezerwacje online, zaliczki i zdjęcia oferty. */
  dataEffectiveDate: "23 grudnia 2026",
};
