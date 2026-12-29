// Kto płaci za AI i kiedy trzeba przestać. Bez sieci i bazy, więc łatwo to sprawdzić testem.
// Kwoty liczy baza (ai_allowance), a ten plik mówi, co z nich wynika.
import { atWarsaw, dayKey } from "../booking/time.mjs";

/** Po tylu procentach budżetu znikają same pomysły na posty. Reszta zostaje na odpowiedzi klientom. */
export const POSTS_STOP_AT = 0.8;

/** Budżet planu się skończył: czekamy do pierwszego (albo do wyższego planu). */
export const BUDGET_CODES = new Set(["ai_budget_reached"]);
/**
 * Firma nie ma teraz AI: skończyła się próba, plan albo budżet próby. Pomoże tylko nowy plan.
 * W próbie jeszcze dwa powody: ai_trial_connect (trzeba podłączyć konto) i ai_trial_reused (to konto miało już próbę w innej firmie).
 */
export const PLAN_CODES = new Set(["ai_plan_required", "ai_not_in_plan", "ai_trial_limit", "ai_trial_connect", "ai_trial_reused"]);
/** Wszystkie próby razem wydały dzienny limit: jutro ruszy samo. */
export const TRIAL_DAY_CODES = new Set(["ai_trial_pool"]);

/** Nazwy błędów z funkcji require_ai_budget w bazie. */
const RAISED = new Set([...BUDGET_CODES, ...PLAN_CODES, ...TRIAL_DAY_CODES]);

/**
 * Dlaczego baza nie zarezerwowała zapytania. „25 naraz” mija po chwili, więc kolejka je ponawia;
 * skończony budżet nie minie do pierwszego, dlatego ma osobną nazwę.
 */
export function reservationCode(error) {
  if (error?.code === "54000") return "ai_concurrency_guard";
  if (error?.code === "42501") return "ai_feature_disabled";
  const raised = String(error?.message || "").trim();
  return error?.code === "P0001" && RAISED.has(raised) ? raised : "ai_reservation_failed";
}

/**
 * Czy zadanie zmieści się w tym, co firmie zostało. Zwraca kod błędu albo null.
 * `posts`: automatyczny pomysł na post, czyli pierwsze, z czego rezygnujemy.
 */
export function allowanceBlocks(allowance, { posts = false } = {}) {
  const trial = allowance.source === "trial";
  if (!trial && allowance.source !== "platform") return "ai_plan_required";
  if (allowance.locked === "reused") return "ai_trial_reused";
  if (!(allowance.budget > 0)) return "ai_not_in_plan";
  if (allowance.spent >= allowance.budget) return allowance.locked === "connect" ? "ai_trial_connect" : trial ? "ai_trial_limit" : "ai_budget_reached";
  if (trial && allowance.poolSpent >= allowance.pool) return "ai_trial_pool";
  return posts && allowance.spent >= allowance.budget * POSTS_STOP_AT ? "ai_budget_reserve" : null;
}

/** Pierwszy dzień następnego miesiąca, kilka minut po północy w Polsce. */
export function nextBudgetReset(now = new Date()) {
  const [year, month] = dayKey(now).split("-").map(Number);
  const first = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`;
  return atWarsaw(first, 5).toISOString();
}
