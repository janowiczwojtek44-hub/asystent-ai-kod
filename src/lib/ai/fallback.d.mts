export type ModelError = { code: string; status: number };
export const OUTAGE_CODES: ReadonlySet<string>;
export const OWNER_ACTION_CODES: ReadonlySet<string>;
export const FALLBACK_CODES: ReadonlySet<string>;
export function mostHelpfulError(errors: ModelError[]): ModelError;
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
