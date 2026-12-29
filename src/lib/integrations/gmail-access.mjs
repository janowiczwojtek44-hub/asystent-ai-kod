// Gmail w trzech krokach. Dopóki aplikacja Google jest w trybie testowym, połączyć
// mogą się tylko konta dodane przez nas do listy testerów — stąd krok „Poczekaj”.

/**
 * Na którym etapie jest firma.
 * - "connected"      Gmail działa
 * - "expired"        Gmail był połączony, ale połączenie wygasło (konto już zweryfikowane)
 * - "verified"       konto zweryfikowane — można kliknąć „Połącz Gmail”
 * - "returning"      firma łączyła już konto Google i je rozłączyła: łączy ponownie jednym kliknięciem
 * - "waiting"        zgłoszenie wysłane, czekamy na weryfikację
 * - "not_requested"  trzeba nam wysłać adres Gmail
 */
export function gmailAccessStage({ openAccess = false, request = null, integrationStatus = null, connectedBefore = false } = {}) {
  if (integrationStatus === "connected") return "connected";
  if (integrationStatus) return "expired";
  if (connectedBefore) return "returning";
  if (openAccess) return "verified";
  if (request?.status === "approved") return "verified";
  if (request?.status === "pending") return "waiting";
  return "not_requested";
}

/** Zwykły adres e-mail (Gmail albo konto Google na własnej domenie). */
export function normalizeGoogleAddress(value) {
  const address = String(value || "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(address) && address.length <= 254 && address.length >= 6 ? address : "";
}

/** Kolor i napis statusu karty integracji: ok (zielony), off (szary), wait (żółty), error (czerwony). */
export function integrationTone(connectionStatus) {
  if (connectionStatus === "connected") return { tone: "ok", label: "Połączono" };
  if (connectionStatus === "reauthorization_required" || connectionStatus === "error") return { tone: "error", label: "Błąd" };
  return { tone: "off", label: "Niepołączono" };
}

/** Tyle dni działa połączenie z Google, dopóki aplikacja Google jest w trybie testowym. */
export const GOOGLE_RECONNECT_DAYS = 7;

/**
 * Czy Google co 7 dni wymaga ponownego połączenia (Gmail i Kalendarz).
 * Po opublikowaniu aplikacji Google ustaw GMAIL_OPEN_ACCESS=1 — wtedy połączenie już nie wygasa i znikają te komunikaty.
 */
export function googleReconnectsWeekly(env = {}) {
  return env?.GMAIL_OPEN_ACCESS !== "1";
}

/** Kiedy Google wyłączy połączenie: 7 dni od chwili połączenia. null, gdy nie znamy daty. */
export function googleReconnectDue(connectedAt) {
  if (!connectedAt) return null;
  const time = new Date(connectedAt).getTime();
  return Number.isFinite(time) ? new Date(time + GOOGLE_RECONNECT_DAYS * 86400000) : null;
}
