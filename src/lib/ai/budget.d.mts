/** Kto płaci za zapytanie: firma swoim kluczem, plan albo okres próbny (oba ostatnie na kluczu serwera). */
export type AiSource = "own" | "platform" | "trial";
/** Co wstrzymuje pełną próbę: connect (nie ma podłączonego konta) albo reused (konto miało już próbę w innej firmie). */
export type TrialLock = "connect" | "reused" | null;
/** Odpowiedź funkcji ai_allowance z bazy (tylko dla serwera, z kwotami w dolarach). `paused`: administrator zatrzymał pisanie na kluczu serwera. */
export type AiAllowance = { paused?: boolean; locked?: TrialLock } & (
  | { source: "none" | "manual" }
  | { source: "platform"; plan: string; budget: number; spent: number; limit: number; used: number; resetsAt: string; startsAt: string; endsAt: string | null }
  | { source: "trial"; plan: string; budget: number; spent: number; limit: number; used: number; resetsAt: null; startsAt: string; endsAt: string | null; pool: number; poolSpent: number });
export const POSTS_STOP_AT: number;
export const BUDGET_CODES: ReadonlySet<string>;
export const PLAN_CODES: ReadonlySet<string>;
export const TRIAL_DAY_CODES: ReadonlySet<string>;
export function reservationCode(error: { code?: string; message?: string } | null | undefined): string;
export function allowanceBlocks(allowance: AiAllowance, options?: { posts?: boolean }): string | null;
export function nextBudgetReset(now?: Date): string;
