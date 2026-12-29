export type ModelError = { code: string; status: number; /** Dostawca policzył za nieużytą odpowiedź. */ costUsd?: number };
export const OUTAGE_CODES: ReadonlySet<string>;
export const OWNER_ACTION_CODES: ReadonlySet<string>;
export const FALLBACK_CODES: ReadonlySet<string>;
export function mostHelpfulError(errors: ModelError[]): ModelError;
/** Czy odpowiedź ma litery obcego alfabetu, których nie było w niczym, co model dostał (`source`). */
export function strayLetters(answer: string | null | undefined, source?: string | null): boolean;
export function askModels<T>(options: {
  models: string[];
  ask: (model: string) => Promise<T>;
  accept?: (value: T) => boolean;
  rounds?: number;
  pauseMs?: number;
  signal?: AbortSignal;
  onError?: (model: string, error: ModelError) => void;
  sleep?: (ms: number) => Promise<unknown>;
}): Promise<{ ok: true; value: T } | { ok: false; error: ModelError }>;
