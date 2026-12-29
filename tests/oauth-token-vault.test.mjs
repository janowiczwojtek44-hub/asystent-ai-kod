import test from "node:test";
import assert from "node:assert/strict";
import { decryptOAuthTokens, encryptOAuthTokens, isValidEncryptionKey } from "../src/lib/integrations/token-vault.mjs";

const key = Buffer.alloc(32, 7).toString("base64");
const context = "org-1:google_calendar";
const tokens = { access_token: "private-access", refresh_token: "private-refresh", token_type: "Bearer", scope: "calendar.events" };

test("OAuth token bundle encrypts and decrypts with an authenticated cipher", () => {
  const encrypted = encryptOAuthTokens(tokens, key, context);
  assert.notEqual(encrypted, JSON.stringify(tokens));
  assert.deepEqual(decryptOAuthTokens(encrypted, key, context), tokens);
});

test("OAuth token bundle rejects a missing or invalid encryption key", () => {
  assert.throws(() => encryptOAuthTokens(tokens, "", context), /OAUTH_TOKEN_ENCRYPTION_KEY/);
  assert.throws(() => encryptOAuthTokens(tokens, Buffer.alloc(16).toString("base64"), context), /32 bajtów/);
});

test("server readiness can validate an encryption key without exposing its value", () => {
  assert.equal(isValidEncryptionKey(key), true);
  assert.equal(isValidEncryptionKey("not-a-key"), false);
});

test("OAuth token bundle detects ciphertext tampering and a wrong key", () => {
  const encrypted = encryptOAuthTokens(tokens, key, context);
  const [version, iv, tag, ciphertext] = encrypted.split(".");
  const changedFirstCharacter = ciphertext[0] === "A" ? "B" : "A";
  const changed = `${version}.${iv}.${tag}.${changedFirstCharacter}${ciphertext.slice(1)}`;
  assert.throws(() => decryptOAuthTokens(changed, key, context));
  assert.throws(() => decryptOAuthTokens(encrypted, Buffer.alloc(32, 8).toString("base64"), context));
  assert.throws(() => decryptOAuthTokens(encrypted, key, "another-org:google_calendar"));
});

test("OAuth token bundle rejects a shortened signature", () => {
  const [version, iv, tag, ciphertext] = encryptOAuthTokens(tokens, key, context).split(".");
  for (const bytes of [4, 8, 12, 15]) {
    const shorter = Buffer.from(tag, "base64url").subarray(0, bytes).toString("base64url");
    assert.throws(() => decryptOAuthTokens(`${version}.${iv}.${shorter}.${ciphertext}`, key, context), `podpis ${bytes} B`);
  }
});
