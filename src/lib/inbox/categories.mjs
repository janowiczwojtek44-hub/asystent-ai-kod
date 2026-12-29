export const DEFAULT_INBOX_CATEGORIES = [
  { key: "important", name: "Ważne", description: "Pilna sprawa wymagająca szybkiej reakcji.", priority: 90, notify: true, color: "#E5484D" },
  { key: "lead", name: "Potencjalny klient", description: "Pytanie o usługę, cenę, ofertę lub zakup.", priority: 75, notify: false, color: "#30A46C" },
  { key: "booking", name: "Rezerwacja", description: "Pytanie o termin lub chęć umówienia usługi.", priority: 80, notify: false, color: "#3E63DD" },
  { key: "booking_deposit", name: "Rezerwacja — wymagana zaliczka", description: "Wymaga potwierdzenia zaliczki przez człowieka.", priority: 95, notify: true, color: "#F76B15" },
  { key: "unknown_answer", name: "AI nie zna odpowiedzi", description: "Brakuje potwierdzonych danych, aby odpowiedzieć.", priority: 90, notify: true, color: "#8E4EC6" },
  { key: "complaint", name: "Reklamacje i problemy", description: "Niezadowolenie, reklamacja lub problem z usługą.", priority: 100, notify: true, color: "#CE2C31" },
  { key: "collaboration", name: "Współpraca", description: "Propozycje współpracy lub sprawy biznesowe.", priority: 55, notify: false, color: "#12A594" },
  { key: "spam", name: "Spam i nieistotne", description: "Wiadomość niezwiązana z działalnością firmy.", priority: 10, notify: false, color: "#8B8D98" },
];

/** Sprawa wymagająca uwagi właściciela zawsze czeka na jego zatwierdzenie — także w trybie automatycznym. */
export function categoryAutoReply(notifyOwner, allowAutoReply) {
  return allowAutoReply === true && notifyOwner !== true;
}

export function parseInboxClassification(value) {
  let parsed;
  try { parsed = JSON.parse(String(value).trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")); }
  catch { return null; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const categories = Array.isArray(parsed.categories)
    ? [...new Set(parsed.categories.filter(item => typeof item === "string" && /^[a-z0-9][a-z0-9_-]{0,59}$/.test(item)))].slice(0, 5)
    : [];
  const bounded = (text, max) => typeof text === "string" ? text.trim().slice(0, max) : "";
  const priority = Number.isInteger(parsed.priority) ? Math.max(0, Math.min(100, parsed.priority)) : 0;
  if (!categories.length) categories.push("unknown_answer");
  const needsOwner = parsed.needs_owner === true || categories.some(key => ["important", "booking_deposit", "unknown_answer", "complaint"].includes(key));
  return {
    categories,
    summary: bounded(parsed.summary, 1200),
    reason: bounded(parsed.important_reason, 800),
    action: bounded(parsed.suggested_action, 800),
    priority: Math.max(priority, needsOwner ? 80 : 0),
    needsOwner,
    status: categories.includes("booking_deposit") ? "waiting_payment" : needsOwner ? "owner_decision" : "new",
  };
}
