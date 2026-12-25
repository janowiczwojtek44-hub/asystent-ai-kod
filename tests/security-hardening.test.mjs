// Zabezpieczenia, które łatwo zgubić przy zmianach: każde z nich zamyka konkretną drogę do cudzych danych.
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { listImapMessages } from "../src/lib/integrations/mail-protocols.mjs";
import { fetchPublic, fetchPage } from "../src/lib/company/web-page.mjs";
import { createProviderAdapter } from "../src/lib/ai/provider-adapters.mjs";
import { verifyWebhookChallenge } from "../src/lib/integrations/webhook-security.mjs";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/** Konfiguracja taka jak na produkcji. */
async function productionConfig() {
  const before = { ...process.env };
  Object.assign(process.env, { NODE_ENV: "production", NEXT_PUBLIC_SUPABASE_URL: "https://moj-projekt.supabase.co", NEXT_PUBLIC_APP_URL: "https://aplikacja.example.com" });
  try {
    const { default: config } = await import("../next.config.ts?produkcja");
    return { redirects: await config.redirects(), headers: await config.headers() };
  } finally { process.env = before; }
}

test("a page opened without encryption is sent to https and never loops", async () => {
  const [rule, ...rest] = (await productionConfig()).redirects;
  assert.equal(rest.length, 0);
  assert.equal(rule.destination, "https://aplikacja.example.com/:path*");
  assert.equal(rule.permanent, true);
  const [{ type, key, value }] = rule.has, matches = header => new RegExp(`^${value}$`).test(header);
  assert.deepEqual([type, key], ["header", "cf-visitor"]);
  assert.equal(matches('{"scheme":"http"}'), true);
  assert.equal(matches('{"scheme":"https"}'), false);
});

test("the browser may send data only to the application and its own database", async () => {
  const csp = (await productionConfig()).headers[0].headers.find(header => header.key === "Content-Security-Policy").value;
  assert.match(csp, /connect-src 'self' https:\/\/moj-projekt\.supabase\.co;/);
  assert.ok(!csp.includes("*.supabase.co"));
  assert.ok(!csp.includes("unsafe-eval"));
});

test("the session cookie travels only over an encrypted connection", () => {
  for (const file of ["src/lib/supabase/server.ts", "src/lib/supabase/client.ts"]) assert.match(read(file), /cookieOptions: \{ secure: process\.env\.NODE_ENV === "production" \}/, file);
});

test("a redirect cannot lead the server to an address inside a network", async () => {
  const asked = [], jump = location => async url => { asked.push(String(url)); return asked.length === 1 ? new Response(null, { status: 302, headers: { location } }) : new Response("tajne", { status: 200, headers: { "content-type": "text/html" } }); };
  for (const inside of ["http://169.254.169.254/latest/meta-data", "http://localhost:3000/", "https://baza.internal/", "file:///etc/passwd"]) {
    asked.length = 0;
    assert.equal(await fetchPublic("https://firma.pl/logo.png", {}, jump(inside)), null, inside);
    asked.length = 0;
    assert.equal(await fetchPage("https://firma.pl/", jump(inside)), null, inside);
    assert.deepEqual(asked, ["https://firma.pl/"]);
  }
  asked.length = 0;
  assert.equal((await fetchPublic("https://firma.pl/logo.png", {}, jump("/nowe/logo.png"))).url, "https://firma.pl/nowe/logo.png");
  assert.match(read("src/lib/quotes/pdf-server.ts"), /fetchPublic\(url/, "logo z linku też idzie tą drogą");
});

test("a mailbox password with a line break cannot start another command", async () => {
  const lines = [];
  const connect = async () => {
    const socket = new EventEmitter(), say = text => queueMicrotask(() => socket.emit("data", Buffer.from(text)));
    socket.write = chunk => { lines.push(...chunk.split("\r\n").filter(Boolean)); say(`${chunk.split(" ")[0]} OK\r\n`); };
    socket.end = socket.destroy = () => {};
    setImmediate(() => say("* OK\r\n"));
    return socket;
  };
  await listImapMessages({ host: "imap.example.com", user: "firma@example.com", password: 'a"\r\nA9 DELETE INBOX\r\n', timeoutMs: 1000, connect });
  assert.match(lines[0], /LOGIN "firma@example\.com" "a\\"A9 DELETE INBOX"$/);
  assert.ok(!lines.some(line => /^A9 DELETE/.test(line)));
});

test("an AI provider's error text is logged without anything that looks like a key", async t => {
  const logged = [];
  t.mock.method(console, "error", (...args) => logged.push(JSON.stringify(args)));
  const key = "sk-or-v1-abcdef0123456789abcdef0123456789", adapter = createProviderAdapter("openrouter", async () => Response.json({ error: { message: `Bad key ${key} for user` } }));
  await assert.rejects(adapter.complete({ apiKey: key, model: "test/model", instructions: "", input: "hej", maxOutputTokens: 10 }), { code: "provider_empty_response" });
  assert.equal(logged.length, 1);
  assert.ok(!logged[0].includes("abcdef0123456789"), logged[0]);
  assert.match(logged[0], /Bad key … for user/);
});

test("the webhook challenge needs the exact secret", () => {
  const secret = "s".repeat(32);
  assert.equal(verifyWebhookChallenge("subscribe", secret, secret, "123"), true);
  for (const wrong of ["", null, "s".repeat(31), "s".repeat(33), "S".repeat(32), "ś".repeat(16)]) assert.equal(verifyWebhookChallenge("subscribe", wrong, secret, "123"), false);
});

test("server code with full access checks the company of what it reads", () => {
  assert.match(read("src/lib/booking/notify.ts"), /\.eq\("organization_id", message\.organization_id\)\.eq\("visit_id", message\.visit_id\)/);
  assert.match(read("src/app/api/internal/social-scheduler/route.ts"), /storage_path\.startsWith\(`\$\{job\.organization_id\}\/`\)/);
});

test("a login request that is not a form gets an answer instead of a crash", () => {
  for (const file of ["src/app/auth/signin/route.ts", "src/app/auth/signup/route.ts"]) assert.match(read(file), /await request\.formData\(\)\.catch\(\(\) => new FormData\(\)\)/, file);
});
