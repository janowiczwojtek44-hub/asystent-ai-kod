import test from "node:test";
import assert from "node:assert/strict";
import { decryptAiProviderKey, encryptAiProviderKey, getActiveAiProviderKeyId, isAiProviderKeyringReady } from "../src/lib/ai/provider-vault.mjs";

const oldKey = Buffer.alloc(32, 0x11).toString("base64");
const nextKey = Buffer.alloc(32, 0x22).toString("base64");
const oldRing = { AI_PROVIDER_ENCRYPTION_ACTIVE_KEY_ID: "old", AI_PROVIDER_ENCRYPTION_KEYS: JSON.stringify({ old: oldKey }) };
const rotatedRing = { AI_PROVIDER_ENCRYPTION_ACTIVE_KEY_ID: "next", AI_PROVIDER_ENCRYPTION_KEYS: JSON.stringify({ next: nextKey, old: oldKey }) };

test("customer API key encryption is authenticated and scoped to the organization", () => {
  const secret = "local-fixture-not-a-real-provider-key";
  const encrypted = encryptAiProviderKey(secret, "ai-provider:org-a:openrouter", oldRing);
  assert.match(encrypted, /^aiv1\.old\./);
  assert.equal(encrypted.includes(secret), false);
  assert.equal(decryptAiProviderKey(encrypted, "ai-provider:org-a:openrouter", oldRing), secret);
  assert.throws(() => decryptAiProviderKey(encrypted, "ai-provider:org-b:openrouter", oldRing));
  const chunks = encrypted.split(".");
  chunks[3] = `${chunks[3][0] === "A" ? "B" : "A"}${chunks[3].slice(1)}`;
  const changed = chunks.join(".");
  assert.throws(() => decryptAiProviderKey(changed, "ai-provider:org-a:openrouter", oldRing));
});

test("rotation can decrypt an old envelope and encrypt under the new active key", () => {
  const oldEnvelope = encryptAiProviderKey("rotatable-fixture", "ai-provider:org-c:openrouter", oldRing);
  assert.equal(getActiveAiProviderKeyId(rotatedRing), "next");
  const plaintext = decryptAiProviderKey(oldEnvelope, "ai-provider:org-c:openrouter", rotatedRing);
  const newEnvelope = encryptAiProviderKey(plaintext, "ai-provider:org-c:openrouter", rotatedRing);
  assert.match(newEnvelope, /^aiv1\.next\./);
  assert.equal(decryptAiProviderKey(newEnvelope, "ai-provider:org-c:openrouter", rotatedRing), "rotatable-fixture");
  assert.throws(() => decryptAiProviderKey(oldEnvelope, "ai-provider:org-c:openrouter", { AI_PROVIDER_ENCRYPTION_ACTIVE_KEY_ID: "next", AI_PROVIDER_ENCRYPTION_KEYS: JSON.stringify({ next: nextKey }) }));
});

test("keyring readiness rejects missing or invalid environment keys without exposing them", () => {
  assert.equal(isAiProviderKeyringReady(oldRing), true);
  assert.equal(isAiProviderKeyringReady({}), false);
  assert.equal(isAiProviderKeyringReady({ AI_PROVIDER_ENCRYPTION_ACTIVE_KEY_ID: "broken", AI_PROVIDER_ENCRYPTION_KEYS: JSON.stringify({ broken: "not-base64-32-bytes" }) }), false);
});

test("customer API key encryption rejects a shortened signature", () => {
  const [version, id, iv, tag, ciphertext] = encryptAiProviderKey("local-fixture-not-a-real-provider-key", "ai-provider:org-a:openrouter", oldRing).split(".");
  for (const bytes of [4, 8, 12, 15]) {
    const shorter = Buffer.from(tag, "base64url").subarray(0, bytes).toString("base64url");
    assert.throws(() => decryptAiProviderKey([version, id, iv, shorter, ciphertext].join("."), "ai-provider:org-a:openrouter", oldRing), `podpis ${bytes} B`);
  }
});
