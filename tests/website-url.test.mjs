import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWebsiteUrl } from "../src/lib/company/website-url.mjs";

test("normalizes business website URLs with optional scheme, www and trailing slash", () => {
  for (const [input, expected] of [
    ["firma.pl", "https://firma.pl/"],
    ["www.firma.pl", "https://www.firma.pl/"],
    ["https://firma.pl", "https://firma.pl/"],
    ["https://www.firma.pl/", "https://www.firma.pl/"],
  ]) assert.equal(normalizeWebsiteUrl(input), expected);
});

test("keeps valid paths and rejects unsafe or malformed website URLs", () => {
  assert.equal(normalizeWebsiteUrl("firma.pl/kontakt"), "https://firma.pl/kontakt");
  for (const input of ["javascript:alert(1)", "https://user:pass@firma.pl", "nie adres", "https://"]) {
    assert.throws(() => normalizeWebsiteUrl(input), /WEBSITE_URL_INVALID/);
  }
  assert.equal(normalizeWebsiteUrl(""), "");
});
