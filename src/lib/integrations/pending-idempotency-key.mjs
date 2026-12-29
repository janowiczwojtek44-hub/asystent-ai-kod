const STORAGE_PREFIX = "asystent-ai.calendar-pending.v1:";
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function getOrCreatePendingIdempotencyKey(storage, fingerprint, {
  now = Date.now(),
  createKey = () => globalThis.crypto.randomUUID(),
  // Po tylu milisekundach stary klucz już niczego nie chroni, a tylko blokuje ponowienie.
  maxAgeMs = MAX_AGE_MS,
} = {}) {
  const storageKey = `${STORAGE_PREFIX}${fingerprint}`;
  try {
    for (let index = storage.length - 1; index >= 0; index--) {
      const candidate = storage.key(index);
      if (!candidate?.startsWith(STORAGE_PREFIX)) continue;
      const value = JSON.parse(storage.getItem(candidate) || "null");
      if (!value || !Number.isFinite(value.createdAt) || now - value.createdAt > MAX_AGE_MS || now < value.createdAt) {
        storage.removeItem(candidate);
      }
    }
    const existing = JSON.parse(storage.getItem(storageKey) || "null");
    if (existing && UUID_V4.test(existing.key) && Number.isFinite(existing.createdAt)
      && now >= existing.createdAt && now - existing.createdAt <= maxAgeMs) return existing.key;

    const key = createKey();
    storage.setItem(storageKey, JSON.stringify({ key, createdAt: now }));
    return key;
  } catch {
    return createKey();
  }
}

export function clearPendingIdempotencyKey(storage, fingerprint) {
  try { storage.removeItem(`${STORAGE_PREFIX}${fingerprint}`); } catch { /* Storage may be unavailable in hardened browser contexts. */ }
}
