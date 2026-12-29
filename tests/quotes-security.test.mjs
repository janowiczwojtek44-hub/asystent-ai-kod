import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { priceListForAi, normalizeService } from "../src/lib/quotes/engine.mjs";

const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("the AI never sees prices from the price list", () => {
  const service = normalizeService({ id: "s", name: "Mycie okien", unit: "m2", basePriceGr: 1200, vatBp: 2300, quantityParam: "m", parameters: [{ key: "m", label: "Metry", type: "number", required: true }],
    modifiers: [{ type: "surcharge", label: "Dojazd", amountGr: 5000 }] });
  const json = JSON.stringify(priceListForAi([service]));
  assert.doesNotMatch(json, /1200|5000|basePrice|amountGr|percentBp|modifiers|vat/i);
});

test("inbox reply for priced quotes is built by the server, not the AI", async () => {
  const processor = await read("src/lib/inbox/processor.ts");
  assert.match(await read("src/lib/inbox/reply-prompt.mjs"), /NIGDY nie podawaj kwot ani cen/);
  assert.match(processor, /parsed\.reply = inquiry\.reply/);
  const server = await read("src/lib/quotes/server.ts");
  assert.match(server, /calculateQuote\(matched, merged, settings\)/);
  assert.match(server, /MONEY_IN_TEXT\.test\(hint\.question\)/);
  assert.match(server, /automaticMode && !settings\.approvalRequired/);
});

test("public offer links store only a hash and anon has no table access", async () => {
  const migration = await read("supabase/migrations/0074_quotes.sql");
  assert.match(migration, /public_token_hash text unique check \(public_token_hash is null or public_token_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/);
  assert.match(migration, /revoke all on public\.quote_settings, public\.quote_services, public\.quotes, public\.quote_events from public, anon, authenticated/);
  for (const table of ["quote_settings", "quote_services", "quotes", "quote_events"]) assert.match(migration, new RegExp(`alter table public\\.${table} force row level security`));
  const publicLib = await read("src/lib/quotes/public.ts");
  assert.match(publicLib, /eq\("public_token_hash", hashQuoteToken\(token\)\)/);
  assert.match(publicLib, /PUBLIC_STATUSES\.includes/);
  const page = await read("src/app/oferta/[token]/page.tsx");
  assert.match(page, /robots: \{ index: false, follow: false \}/);
  const route = await read("src/app/api/public/quotes/[token]/route.ts");
  assert.match(route, /hasSameOrigin\(request\)/);
});

test("approval mode is on by default", async () => {
  const migration = await read("supabase/migrations/0074_quotes.sql");
  assert.match(migration, /approval_required boolean not null default true/);
});
