import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isLeakedPassword, LEAKED_PASSWORD } from "../src/lib/auth/leaked-password.mjs";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const sha1 = text => createHash("sha1").update(text).digest("hex").toUpperCase();
const PADDING = `${"0".repeat(35)}:0`;

test("only the first five characters of the hash leave the browser", async () => {
  const sent = [];
  const answer = async (url, init) => { sent.push([url, init.body]); return new Response(`${PADDING}\r\n${sha1("haslo123").slice(5)}:4321\r\n`); };
  assert.equal(await isLeakedPassword("haslo123", answer), true);
  assert.deepEqual(sent, [["/api/public/leaked-password", JSON.stringify({ prefix: sha1("haslo123").slice(0, 5) })]]);
});

test("a password that is not on the list passes, and padding lines do not count", async () => {
  assert.equal(await isLeakedPassword("zażółć gęślą jaźń", async () => new Response(`${PADDING}\r\n${sha1("inne").slice(5)}:9`)), false);
  assert.equal(await isLeakedPassword("zażółć", async () => new Response(`${sha1("zażółć").slice(5)}:0`)), false);
});

test("when the list is unavailable nobody is locked out of the account", async () => {
  assert.equal(await isLeakedPassword("haslo123", async () => { throw new Error("offline"); }), false);
  assert.equal(await isLeakedPassword("haslo123", async () => new Response("{}", { status: 502 })), false);
});

test("the check runs in all three places where a password is set", () => {
  for (const file of ["src/app/auth-panel.tsx", "src/app/auth/update-password/form.tsx", "src/app/settings/security-form.tsx"]) assert.match(read(file), /if \((mode === "signup" && )?await isLeakedPassword\(password\)\)/, file);
  assert.match(LEAKED_PASSWORD, /Ustaw inne/);
  const route = read("src/app/api/public/leaked-password/route.ts");
  assert.match(route, /hasSameOrigin\(request\)/);
  assert.match(route, /\^\[0-9A-F\]\{5\}\$/);
});
