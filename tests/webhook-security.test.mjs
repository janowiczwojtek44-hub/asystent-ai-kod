import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyWebhookChallenge, verifyWebhookSignature } from "../src/lib/integrations/webhook-security.mjs";

test("Meta-style webhook signatures match only the raw body and secret", () => {
  const raw = Buffer.from('{"object":"page"}');
  const secret = "an-example-app-secret-long-enough";
  const signature = `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
  assert.equal(verifyWebhookSignature(raw, signature, secret), true);
  assert.equal(verifyWebhookSignature(Buffer.from('{"object":"ig"}'), signature, secret), false);
  assert.equal(verifyWebhookSignature(raw, signature, "another-long-secret-value"), false);
  assert.equal(verifyWebhookSignature(raw, "sha256=not-hex", secret), false);
});

test("provider webhook challenge requires exact configured token and subscription mode", () => {
  assert.equal(verifyWebhookChallenge("subscribe", "expected-token-123456", "expected-token-123456", "challenge"), true);
  assert.equal(verifyWebhookChallenge("subscribe", "wrong-token", "expected-token-123456", "challenge"), false);
  assert.equal(verifyWebhookChallenge("unsubscribe", "expected-token-123456", "expected-token-123456", "challenge"), false);
  assert.equal(verifyWebhookChallenge("subscribe", "expected-token-123456", undefined, "challenge"), false);
});
