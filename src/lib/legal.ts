import { SALES_CONTACT } from "@/lib/sales-contact";
import { BRAND } from "@/lib/brand.mjs";

/**
 * Dane usługodawcy wyświetlane w regulaminie, polityce prywatności i umowie
 * powierzenia.
 */
export const LEGAL = {
  serviceName: BRAND,
  /** Pod tą nazwą usługa działała do końca grudnia 2026 i pod nią zawarto pierwsze umowy. */
  formerName: "Asystent AI",
  serviceUrl: "https://asystent-ai-app.asystent-ai.workers.dev",
  companyName: "Wojciech Janowicz",
  address: "Dziubielewo 2, 66-340 Przytoczna",
  /** Działalność nierejestrowana (art. 5 Prawa przedsiębiorców) — bez NIP. Po rejestracji firmy wpisz NIP tutaj. */
  nip: "",
  legalForm: "działalność nierejestrowana (art. 5 ustawy Prawo przedsiębiorców)",
  email: SALES_CONTACT.email,
  phone: SALES_CONTACT.phone,
  /** Regulamin: AI w cenie planu i na koncie Usługodawcy, 14 dni próby, 30 dni odbierania wiadomości po końcu planu. */
  effectiveDate: "27 grudnia 2026",
  /** Polityka prywatności, umowa powierzenia i bezpieczeństwo: modele AI tylko u operatorów, którzy nie zapisują treści i nie uczą na niej modeli, oraz odbieranie wiadomości przez 30 dni po końcu planu. */
  dataEffectiveDate: "27 grudnia 2026",
};
