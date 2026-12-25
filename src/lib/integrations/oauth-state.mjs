import { createHash, timingSafeEqual } from "node:crypto";

export function matchesOAuthState(received, expected) {
  if (typeof received !== "string" || typeof expected !== "string") return false;
  const receivedBytes = Buffer.from(received, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  return receivedBytes.length === expectedBytes.length && timingSafeEqual(receivedBytes, expectedBytes);
}

export function createPkceChallenge(verifier) {
  return createHash("sha256").update(verifier, "utf8").digest("base64url");
}
