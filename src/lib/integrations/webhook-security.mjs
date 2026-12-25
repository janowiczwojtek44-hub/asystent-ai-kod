import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyWebhookSignature(rawBody, signatureHeader, secret) {
  if (!(rawBody instanceof Uint8Array) || typeof secret !== "string" || secret.length < 16 || secret.length > 4096) return false;
  if (typeof signatureHeader !== "string" || !/^sha256=[a-f0-9]{64}$/i.test(signatureHeader)) return false;
  const supplied = Buffer.from(signatureHeader.slice(7), "hex");
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

const sameText = (left, right) => { const a = Buffer.from(left), b = Buffer.from(right); return a.length === b.length && timingSafeEqual(a, b); };

export function verifyWebhookChallenge(mode, suppliedToken, expectedToken, challenge) {
  return mode === "subscribe" && typeof expectedToken === "string" && expectedToken.length >= 16
    && typeof suppliedToken === "string" && sameText(suppliedToken, expectedToken)
    && typeof challenge === "string" && challenge.length <= 2048;
}
