import test from "node:test";
import assert from "node:assert/strict";
import { FALLBACK_CODES } from "../src/lib/ai/fallback.mjs";
import { readFile } from "node:fs/promises";

const migration = await readFile(new URL("../supabase/migrations/0051_multivendor_byok.sql", import.meta.url), "utf8");
const scheduleRoute = await readFile(new URL("../src/app/api/social/suggestions/settings/route.ts", import.meta.url), "utf8");
const scheduleUi = await readFile(new URL("../src/app/social/suggestion-settings.tsx", import.meta.url), "utf8");
const providerService = await readFile(new URL("../src/lib/ai/provider.ts", import.meta.url), "utf8");
const contentGenerate = await readFile(new URL("../src/app/api/content/generate/route.ts", import.meta.url), "utf8");
const socialRevise = await readFile(new URL("../src/app/api/social/posts/revise/route.ts", import.meta.url), "utf8");

test("authenticated BYOK reservations can use the private feature guard only for their own identity", () => {
  assert.match(migration, /auth\.role\(\) is distinct from 'service_role'[\s\S]*auth\.role\(\) is distinct from 'authenticated' or auth\.uid\(\) is distinct from target_user_id/);
  assert.match(migration, /revoke all on function public\.byok_ai_feature_access\(uuid,uuid\) from public,anon,authenticated/);
});

test("BYOK checks tenant feature entitlement before contacting a provider", async () => {
  assert.match(providerService, /rpc\("byok_ai_feature_access"[\s\S]*?if \(!error && data === true\) return true;\s*return isSystemAdministrator\(userId, service\)/);
  const saveRoute = await readFile(new URL("../src/app/api/ai/providers/route.ts", import.meta.url), "utf8");
  const putHandler = saveRoute.slice(saveRoute.indexOf("export async function PUT"), saveRoute.indexOf("export async function DELETE"));
  assert.ok(putHandler.indexOf("hasByokAiFeatureAccess(") >= 0 && putHandler.indexOf("hasByokAiFeatureAccess(") < putHandler.indexOf("listModels("));
  assert.ok(putHandler.indexOf("listModels(") < putHandler.indexOf("encryptAiProviderKey("));
  for (const route of ["../src/app/api/ai/openrouter/start/route.ts", "../src/app/api/ai/openrouter/callback/route.ts"]) {
    const source = await readFile(new URL(route, import.meta.url), "utf8");
    const guard = source.indexOf("hasByokAiFeatureAccess(");
    const external = Math.max(source.indexOf("buildAuthorizeUrl("), source.indexOf("exchangeOpenRouterCode({"));
    assert.ok(guard >= 0 && external > guard, `${route} must check feature access before contacting OpenRouter`);
  }
});

test("interactive generation validates role and tenant resources before provider access", () => {
  for (const [source, earlier, provider] of [
    [contentGenerate, 'if (membershipError || !membership', 'getOrganizationAiProvider('],
    [socialRevise, 'wymagane są uprawnienia właściciela', 'getOrganizationAiProvider('],
  ]) assert.ok(source.indexOf(earlier) >= 0 && source.indexOf(earlier) < source.indexOf(provider));
});

test("scheduled generation requires separate, explicit automation and cost consent and has no paid retry after provider start", async () => {
  assert.match(scheduleRoute, /acknowledgeScheduledCosts: z\.boolean\(\)/);
  assert.match(scheduleRoute, /parsed\.data\.enabled && !parsed\.data\.acknowledgeScheduledCosts/);
  assert.match(scheduleUi, /harmonogram może generować opłaty/);
  // Włączenie przełącznikiem jest możliwe dopiero po zaznaczeniu zgody na koszty.
  assert.match(scheduleUi, /disabled=\{busy \|\| settings\.suggestions_platforms\.length === 0 \|\| !enabled && !costAcknowledged\}/);
  assert.match(scheduleUi, /acknowledgeScheduledCosts: next\.suggestions_enabled && costAcknowledged/);
  const worker = await readFile(new URL("../src/app/api/internal/social-scheduler/route.ts", import.meta.url), "utf8");
  // Po starcie zapytania płatny model nie jest ponawiany; darmowy (bez kosztu) może być.
  assert.match(worker, /providerRequestStarted && !isFreeModel\(model\) \? "failed" : "retryable"/);
  assert.match(worker, /const isFreeModel = \(model: string\) => model === "openrouter\/free" \|\| model\.endsWith\(":free"\)/);
});

test("saving a paid key needs explicit cost consent, checks only the model catalog and is encrypted", async () => {
  const saveRoute = await readFile(new URL("../src/app/api/ai/providers/route.ts", import.meta.url), "utf8");
  const settingsUi = await readFile(new URL("../src/app/settings/ai-provider-settings.tsx", import.meta.url), "utf8");
  const putHandler = saveRoute.slice(saveRoute.indexOf("export async function PUT"), saveRoute.indexOf("export async function DELETE"));
  assert.ok(saveRoute.includes('provider: z.enum(["openai", "gemini", "anthropic"])'));
  assert.ok(saveRoute.includes("costConsent: z.literal(true)"));
  assert.ok(putHandler.includes("encryptAiProviderKey("));
  assert.ok(putHandler.includes("cost_consent_at: now"));
  assert.ok(!putHandler.includes("createAiTaskResponse") && !putHandler.includes(".complete("));
  // Klient potwierdza koszty przed zapisem i widzi, że abonament czatu to co innego.
  assert.ok(settingsUi.includes("Koszty nalicza ${item.company}"));
  assert.ok(settingsUi.includes("Wymaga płatnego konta API"));
});

test("AI requests with a paid model are refused without explicit cost consent", () => {
  const resolver = providerService.slice(providerService.indexOf("export async function getOrganizationAiProvider"), providerService.indexOf("export async function createAiTaskResponse"));
  assert.ok(resolver.includes("row.cost_consent_at"));
  // Bez płatnego klucza tylko modele OpenRouter z jednego pliku (wszystkie :free).
  assert.ok(resolver.includes("OPENROUTER_MODELS.writing"));
  assert.ok(resolver.includes("OPENROUTER_MODELS.helper"));
});

test("resolving the provider for a task does not call a provider catalog", () => {
  const resolver = providerService.slice(providerService.indexOf("export async function getOrganizationAiProvider"), providerService.indexOf("export async function createAiTaskResponse"));
  assert.doesNotMatch(resolver, /listModels|createProviderAdapter/);
  assert.match(resolver, /organization_ai_providers/);
  assert.doesNotMatch(providerService, /organization_ai_task_models|ai_eu_only/);
});

test("interactive content generation is idempotent and only runs on its POST action", () => {
  assert.match(contentGenerate, /request\.headers\.get\("idempotency-key"\)/);
  assert.match(contentGenerate, /begin_ai_request/);
  assert.match(contentGenerate, /idempotencyStatus !== "new"/);
  assert.match(contentGenerate, /createAiTaskResponse\(/);
});

test("disabling scheduled suggestions cancels existing work and workers recheck enablement", async () => {
  const disableMigration = await readFile(new URL("../supabase/migrations/0057_pause_disabled_ai_suggestion_jobs.sql", import.meta.url), "utf8");
  const worker = await readFile(new URL("../src/app/api/internal/social-scheduler/route.ts", import.meta.url), "utf8");
  assert.match(disableMigration, /join public\.organization_social_settings s[\s\S]*s\.suggestions_enabled/);
  assert.match(disableMigration, /cancel_disabled_ai_suggestion_jobs/);
  assert.match(disableMigration, /j\.status in \('queued','leased'\)/);
  assert.match(scheduleRoute, /cancel_disabled_ai_suggestion_jobs/);
  assert.equal((worker.match(/select\("suggestions_enabled[^"]*"\)/g) || []).length, 2);
});

test("dashboard and AI settings reads cannot execute a generation", async () => {
  const dashboard = await readFile(new URL("../src/app/page.tsx", import.meta.url), "utf8");
  const providersRoute = await readFile(new URL("../src/app/api/ai/providers/route.ts", import.meta.url), "utf8");
  for (const source of [dashboard, providersRoute]) {
    for (const forbidden of ["createAiTaskResponse", ".complete(", "content/generate"]) assert.ok(!source.includes(forbidden), forbidden);
  }
});

test("provider calls are tenant-bound; models switch only to one fixed fallback", () => {
  const guard = providerService.slice(providerService.indexOf("export async function getOrganizationAiProvider"), providerService.indexOf("export async function createAiTaskResponse"));
  assert.ok(guard.includes('.eq("organization_id", organizationId)'));
  assert.ok(!guard.includes("createProviderAdapter") && !guard.includes("listModels"));
  // Pisanie: Gemma, a po niej tylko jeden stały zapasowy model (bez losowania).
  assert.ok(guard.includes('role === "writing" ? [OPENROUTER_MODELS.writing, OPENROUTER_MODELS.writingFallback]'));
  // Po limicie (429) nie przełączamy modelu — limit jest wspólny.
  for (const code of ["provider_rate_limited", "free_daily_limit", "free_daily_reserve"]) assert.ok(!FALLBACK_CODES.has(code), code);
  assert.ok(providerService.includes("askModels<TaskResult>("));
  // Płatnych modeli nie ponawiamy sami.
  assert.ok(providerService.includes("rounds: config.free && !config.background && !request.once ? 2 : 1"));
});

test("provider timeout tests confirm one attempt and no automatic paid retry", async () => {
  const adapters = await readFile(new URL("../tests/ai-provider-adapters.test.mjs", import.meta.url), "utf8");
  assert.match(adapters, /provider failures are surfaced once without automatic retries/);
  assert.match(adapters, /provider_timeout|timeout/);
  assert.match(adapters, /assert\.equal\(calls, 1\)/);
});

test("migration's scheduled usage insert contains one valid INSERT followed by SELECT", () => {
  const section = migration.slice(migration.indexOf("insert into public.ai_usage(organization_id,user_id,operation,feature,model,input_tokens,output_tokens,"));
  assert.match(section, /^insert into public\.ai_usage[\s\S]*?\n  select job_row\.organization_id/);
  assert.doesNotMatch(section.slice(0, section.indexOf("\n  select job_row.organization_id")), /\n  insert into public\.ai_usage/);
});

test("migration PL/pgSQL functions use one DECLARE section per function", () => {
  assert.doesNotMatch(migration, /^\s+declare\s+[^\n]+;\s+declare\s+/gim);
});

test("a photo that AI cannot look at never blocks a post that has a topic", async () => {
  const route = await readFile(new URL("../src/app/api/content/generate/route.ts", import.meta.url), "utf8");
  assert.match(route, /!providerResult\.ok && image && topic\.length >= 3 && \(OUTAGE_CODES\.has\(providerResult\.code\)/);
  assert.match(route, /withoutPhoto = true;\s+providerResult = await write\(\);/);
  assert.match(route, /napisało posty na podstawie tematu\. Sprawdź, czy pasują do zdjęcia\./, "właściciel wie, że zdjęcie nie zostało obejrzane");
});
