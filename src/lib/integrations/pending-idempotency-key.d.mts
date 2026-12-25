export function getOrCreatePendingIdempotencyKey(
  storage: Storage,
  fingerprint: string,
  options?: { now?: number; createKey?: () => string; maxAgeMs?: number },
): string;
export function clearPendingIdempotencyKey(storage: Storage, fingerprint: string): void;
