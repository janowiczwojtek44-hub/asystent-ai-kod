import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function loadRing(env = process.env) {
  const activeId = env.AI_PROVIDER_ENCRYPTION_ACTIVE_KEY_ID?.trim();
  let encoded;
  try { encoded = JSON.parse(env.AI_PROVIDER_ENCRYPTION_KEYS || "{}"); } catch { throw new Error("AI_PROVIDER_ENCRYPTION_KEYS_INVALID"); }
  if (!activeId || !/^[a-zA-Z0-9_-]{1,32}$/.test(activeId) || !encoded || typeof encoded !== "object" || Array.isArray(encoded)) {
    throw new Error("AI_PROVIDER_ENCRYPTION_KEYRING_MISSING");
  }
  const keys = new Map();
  for (const [id, value] of Object.entries(encoded)) {
    if (!/^[a-zA-Z0-9_-]{1,32}$/.test(id) || typeof value !== "string") throw new Error("AI_PROVIDER_ENCRYPTION_KEYRING_INVALID");
    const key = Buffer.from(value, "base64");
    if (key.length !== 32 || key.toString("base64").replace(/=+$/, "") !== value.replace(/=+$/, "")) throw new Error("AI_PROVIDER_ENCRYPTION_KEY_INVALID");
    keys.set(id, key);
  }
  if (!keys.has(activeId)) throw new Error("AI_PROVIDER_ENCRYPTION_ACTIVE_KEY_MISSING");
  return { activeId, keys };
}

/** Pełny podpis GCM to 16 bajtów. Bez tego warunku Node przyjmuje też skrócony, czyli dużo łatwiejszy do podrobienia. */
const TAG_BYTES = 16;

export function isAiProviderKeyringReady(env = process.env) {
  try { loadRing(env); return true; } catch { return false; }
}

export function encryptAiProviderKey(plaintext, context, env = process.env) {
  if (typeof plaintext !== "string" || plaintext.length < 1 || plaintext.length > 512 || /[\r\n\0]/.test(plaintext)) throw new Error("AI_PROVIDER_KEY_INVALID");
  if (typeof context !== "string" || context.length < 1 || context.length > 200) throw new Error("AI_PROVIDER_CONTEXT_INVALID");
  const { activeId, keys } = loadRing(env);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keys.get(activeId), iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return `aiv1.${activeId}.${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${ciphertext.toString("base64url")}`;
}

export function decryptAiProviderKey(envelope, context, env = process.env) {
  if (typeof envelope !== "string" || typeof context !== "string" || context.length < 1 || context.length > 200) throw new Error("AI_PROVIDER_ENVELOPE_INVALID");
  const [version, keyId, ivValue, tagValue, ciphertextValue, extra] = envelope.split(".");
  if (version !== "aiv1" || !keyId || !ivValue || !tagValue || !ciphertextValue || extra) throw new Error("AI_PROVIDER_ENVELOPE_INVALID");
  const { keys } = loadRing(env);
  const key = keys.get(keyId);
  if (!key) throw new Error("AI_PROVIDER_DECRYPTION_KEY_MISSING");
  const signature = Buffer.from(tagValue, "base64url");
  if (signature.length !== TAG_BYTES) throw new Error("AI_PROVIDER_ENVELOPE_INVALID");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivValue, "base64url"), { authTagLength: TAG_BYTES });
  decipher.setAAD(Buffer.from(context, "utf8"));
  decipher.setAuthTag(signature);
  return Buffer.concat([decipher.update(Buffer.from(ciphertextValue, "base64url")), decipher.final()]).toString("utf8");
}

export function getActiveAiProviderKeyId(env = process.env) {
  return loadRing(env).activeId;
}
