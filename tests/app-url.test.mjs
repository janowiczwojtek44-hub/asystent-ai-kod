import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_APP_URL, resolveAppUrl } from "../src/lib/app-url.mjs";

test("accepts full http(s) addresses and drops path and trailing slash", () => {
  assert.equal(resolveAppUrl("https://asystent.example.pl/"), "https://asystent.example.pl");
  assert.equal(resolveAppUrl(" https://asystent.example.pl/app "), "https://asystent.example.pl");
  assert.equal(resolveAppUrl("http://localhost:3100"), "http://localhost:3100");
});

test("falls back for empty, bare or non-web values", () => {
  for (const value of [undefined, "", "   ", "abcdefghijklmnopqrst", "javascript:alert(1)", "ftp://example.com"]) {
    assert.equal(resolveAppUrl(value), DEFAULT_APP_URL);
  }
});
