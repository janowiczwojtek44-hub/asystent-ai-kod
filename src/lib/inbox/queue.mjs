// Kolejka AI skrzynki: odcisk wiadomości (bez drugiej analizy tego samego),
// plan ponowień po limicie lub błędzie i odczyt wyników segregowania.
import { createHash } from "node:crypto";
import { senderAddress } from "./automated.mjs";
import { baseSubject } from "./conversation.mjs";
import { nextQuotaReset } from "../ai/models.mjs";
import { OUTAGE_CODES } from "../ai/fallback.mjs";
import { BUDGET_CODES, PLAN_CODES, TRIAL_DAY_CODES, nextBudgetReset } from "../ai/budget.mjs";

export { baseSubject };

const normalize = (text) => String(text || "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 6000);

/** Ta sama osoba + ta sama treść = ten sam odcisk (SHA-256, hex). */
export function messageFingerprint(sender, body) {
  const who = senderAddress(sender) || normalize(sender);
  return createHash("sha256").update(`${who}\n${normalize(body)}`).digest("hex");
}

/** Brak połączenia lub dzienny limit: czekamy bez liczenia prób. */
export const WAIT_CODES = new Set([
  "ai_setup_pending", "provider_reconnect_required", "credentials_unreadable", "provider_credentials_rejected",
  "provider_no_credits", "ai_feature_disabled", "encryption_unavailable", "ai_reservation_failed",
]);
export const DAILY_LIMIT_CODES = new Set(["free_daily_limit", ...TRIAL_DAY_CODES]);
/** AI wróci dopiero pierwszego albo z nowym planem. Nowy plan i większy budżet budzą kolejkę od razu (wake_inbox_queue w bazie). */
export const LONG_WAIT_CODES = new Set([...BUDGET_CODES, ...PLAN_CODES]);
/** Awaria u dostawcy AI: czekamy kwadrans, bez liczenia prób (to nie błąd wiadomości, więc nie wolno jej porzucić). */
export const BUSY_CODES = OUTAGE_CODES;
export const MAX_AI_ATTEMPTS = 6;

/**
 * Kiedy ponowić. Budżet planu: pierwszego. Bez planu: za dobę. Dzienny limit: po północy UTC. Brak połączenia: za 30 minut. Awaria u dostawcy: za 15 minut.
 * Chwilowy błąd: 2, 4, 8… minut (maks. 2 godziny), najwyżej MAX_AI_ATTEMPTS razy.
 */
export function retryPlan(code, attempts, now = new Date()) {
  if (BUDGET_CODES.has(code)) return { retryAt: nextBudgetReset(now), attempts, giveUp: false };
  if (PLAN_CODES.has(code)) return { retryAt: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(), attempts, giveUp: false };
  if (DAILY_LIMIT_CODES.has(code)) return { retryAt: nextQuotaReset(now), attempts, giveUp: false };
  if (WAIT_CODES.has(code)) return { retryAt: new Date(now.getTime() + 30 * 60 * 1000).toISOString(), attempts, giveUp: false };
  if (BUSY_CODES.has(code)) return { retryAt: new Date(now.getTime() + 15 * 60 * 1000).toISOString(), attempts, giveUp: false };
  const next = attempts + 1;
  if (next >= MAX_AI_ATTEMPTS) return { retryAt: null, attempts: next, giveUp: true };
  const minutes = Math.min(120, 2 ** next);
  return { retryAt: new Date(now.getTime() + minutes * 60 * 1000).toISOString(), attempts: next, giveUp: false };
}

const text = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";
const keyList = (value) => Array.isArray(value)
  ? [...new Set(value.filter((item) => typeof item === "string" && /^[a-z0-9][a-z0-9_-]{0,59}$/.test(item)))].slice(0, 3)
  : [];

/** Wynik JSON z modelu (także w bloku ```json). */
export function parseJsonObject(raw) {
  try {
    const value = JSON.parse(String(raw || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch { return null; }
}

/** Wyniki segregowania wielu wiadomości: mapa id → klasyfikacja. Brakujące id po prostu nie występują. */
export function parseTriageResults(raw, ids) {
  const value = parseJsonObject(raw);
  const allowed = new Set(ids);
  const results = new Map();
  for (const item of Array.isArray(value?.results) ? value.results : []) {
    if (!item || typeof item !== "object") continue;
    const id = String(item.id || "").trim();
    if (!allowed.has(id) || results.has(id)) continue;
    results.set(id, {
      categories: keyList(item.categories),
      summary: text(item.summary, 1200),
      reason: text(item.important_reason, 800),
      action: text(item.suggested_action, 800),
      priority: Number.isInteger(item.priority) ? Math.max(0, Math.min(100, item.priority)) : 0,
      needsOwner: item.needs_owner === true,
      needsReply: item.needs_reply === true,
    });
  }
  return results;
}
