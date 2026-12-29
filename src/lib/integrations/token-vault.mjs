import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function getKey(encodedKey) {
  if (!encodedKey) throw new Error("Brak OAUTH_TOKEN_ENCRYPTION_KEY.");
  const key = Buffer.from(encodedKey, "base64");
  if (key.length !== 32 || key.toString("base64").replace(/=+$/, "") !== encodedKey.replace(/=+$/, "")) {
    throw new Error("OAUTH_TOKEN_ENCRYPTION_KEY musi być kluczem base64 o długości 32 bajtów.");
  }
  return key;
}

/** Pełny podpis GCM to 16 bajtów. Bez tego warunku Node przyjmuje też skrócony, czyli dużo łatwiejszy do podrobienia. */
const TAG_BYTES = 16;

export function isValidEncryptionKey(encodedKey) {
  try {
    getKey(encodedKey);
    return true;
  } catch {
    return false;
  }
}

export function encryptOAuthTokens(tokens, encodedKey, context) {
  if (typeof context !== "string" || context.length < 1 || context.length > 200) throw new Error("Wymagany kontekst integracji.");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getKey(encodedKey), iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(tokens), "utf8"), cipher.final()]);
  const toUrlSafe = (value) => value.toString("base64url");
  return `v2.${toUrlSafe(iv)}.${toUrlSafe(cipher.getAuthTag())}.${toUrlSafe(encrypted)}`;
}

export function decryptOAuthTokens(value, encodedKey, context) {
  const [version, iv, tag, encrypted, extra] = value.split(".");
  if (version !== "v2" || !iv || !tag || !encrypted || extra || typeof context !== "string" || context.length < 1 || context.length > 200) throw new Error("Nieprawidłowy zaszyfrowany token OAuth.");
  const signature = Buffer.from(tag, "base64url");
  if (signature.length !== TAG_BYTES) throw new Error("Nieprawidłowy zaszyfrowany token OAuth.");
  const decipher = createDecipheriv("aes-256-gcm", getKey(encodedKey), Buffer.from(iv, "base64url"), { authTagLength: TAG_BYTES });
  decipher.setAAD(Buffer.from(context, "utf8"));
  decipher.setAuthTag(signature);
  const plaintext = Buffer.concat([decipher.update(Buffer.from(encrypted, "base64url")), decipher.final()]).toString("utf8");
  const tokens = JSON.parse(plaintext);
  if (typeof tokens.access_token !== "string") throw new Error("Zaszyfrowany pakiet nie zawiera tokenu dostępu.");
  return tokens;
}
