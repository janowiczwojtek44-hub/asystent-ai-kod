import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import "./helpers-alias.mjs";

process.env.OAUTH_TOKEN_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString("base64");
const { loadBookingConfig, linkKey } = await import("@/lib/booking/server");
const { findPublicPage, findPublicVisit } = await import("@/lib/booking/public");
const { findPublicQuote } = await import("@/lib/quotes/public");
const { visitToken } = await import("../src/lib/booking/links.mjs");

const ID = "0b8f3c1e-1111-4222-8333-444455556666", ORG = "0b8f3c1e-aaaa-4bbb-8ccc-444455556666";
/** Atrapa bazy: `rows` to odpowiedzi tabel, `broken` to tabele, które nie odpowiadają. */
const database = (rows = {}, broken = []) => {
  const answer = name => broken.includes(name) || broken.includes("*") ? { data: null, error: { message: "fetch failed" } } : { data: rows[name] ?? null, error: null };
  const query = name => { const result = Promise.resolve(answer(name)), chain = new Proxy(() => chain, { get: (_, key) => ["then", "catch", "finally"].includes(key) ? result[key].bind(result) : chain, apply: () => chain }); return chain; };
  return { from: query, rpc: query };
};
const settings = { slug: "salon", online_enabled: true, feed_version: 1, organization_id: ORG };

test("brak strony i awaria bazy to dwie różne odpowiedzi", async () => {
  assert.equal(await findPublicPage(database(), "salon"), null, "nie ma takiego adresu");
  await assert.rejects(findPublicPage(database({}, ["*"]), "salon"));
  await assert.rejects(findPublicPage(database({ booking_settings: settings, visits_feature_enabled: true }, ["booking_services"]), "salon"));
  await assert.rejects(findPublicPage(database({ booking_settings: settings }, ["visits_feature_enabled"]), "salon"), "nie wiemy, czy plan jest aktywny");
  assert.equal((await findPublicPage(database({ booking_settings: settings, visits_feature_enabled: true }), "salon")).organizationId, ORG);

  const link = visitToken(ID, linkKey());
  assert.equal(await findPublicVisit(database(), link), null);
  await assert.rejects(findPublicVisit(database({}, ["*"]), link));

  assert.equal(await findPublicQuote(database(), "a".repeat(43)), null);
  await assert.rejects(findPublicQuote(database({}, ["*"]), "a".repeat(43)));
});

test("chwilowa awaria nie pokazuje właścicielowi kreatora pierwszego uruchomienia", async () => {
  assert.equal((await loadBookingConfig(database(), ORG)).settings, null, "nowa firma naprawdę nie ma ustawień");
  for (const table of ["booking_settings", "booking_services", "booking_resources", "business_hours", "business_profiles"]) await assert.rejects(loadBookingConfig(database({ booking_settings: settings }, [table]), ORG), table);
  // Bez tych danych kalendarz działa dalej: brakuje tylko znaku Google i starego linku do logo.
  assert.equal((await loadBookingConfig(database({ booking_settings: settings }, ["organization_integrations", "quote_settings"]), ORG)).settings.slug, "salon");
});

test("nieprzewidziany błąd ma polski ekran, a strony klienta mówią, że to chwilowe", async () => {
  for (const file of ["error.tsx", "global-error.tsx"]) assert.ok(existsSync(new URL(`../src/app/${file}`, import.meta.url)), file);
  for (const page of ["r/[slug]", "wizyta/[token]", "oferta/[token]"]) assert.match(await readFile(new URL(`../src/app/${page}/page.tsx`, import.meta.url), "utf8"), /<ShortBreak \/>/, page);
});

test("pliki dla klienta przy złym linku wracają na stronę z wyjaśnieniem, a kalendarz w telefonie nie znika przy awarii", async () => {
  const source = path => readFile(new URL(`../src/app/${path}/route.ts`, import.meta.url), "utf8");
  assert.match(await source("oferta/[token]/pdf"), /Location: `\/oferta\/\$\{token\}`/);
  assert.match(await source("wizyta/[token]/kalendarz"), /Location: `\/wizyta\/\$\{token\}`/);
  assert.match(await source("api/public/kalendarz/[token]"), /if \(settings\.error \|\| enabled\.error\) return down;/);
});
