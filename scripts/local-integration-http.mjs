import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";

const baseUrl = process.env.LOCAL_APP_URL || "http://localhost:3000";
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
assert.equal(new URL(supabaseUrl).hostname, "127.0.0.1", "Refusing non-local Supabase host.");
assert.ok(["http:", "https:"].includes(new URL(supabaseUrl).protocol) && anonKey && serviceKey, "Local Supabase credentials are required in the process environment.");
assert.ok(["localhost", "127.0.0.1"].includes(new URL(baseUrl).hostname), "Refusing non-local application host.");

const service = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const checks = [];
const ids = { admin: null, users: [], orgs: [], emails: [], packageKey: `it-${randomUUID().replaceAll("-", "").slice(0, 20)}`, model: `local-it-${randomUUID()}` };
let adminCookie = null;
let adminSettings = null;
let originalFeatures = new Map();
let originalBudget = null;
let originalBudgetRow = null;
let originalFeatureRows = new Map();
let createdPackageId = null;
let budgetWasChanged = false;
let originalAiProviderControl = null;
let originalAiModelControl = null;

const pass = name => checks.push({ name, status: "PASS" });
const fail = (name, error) => checks.push({ name, status: "FAIL", detail: error instanceof Error ? `${error.message.slice(0, 180)} · ${error.stack?.split("\n").slice(1, 3).join(" ").trim() || ""}` : "assertion failed" });
const idOk = value => { assert.match(value, /^[0-9a-f-]{36}$/i); return value; };

function psql(sql, tuple = false) {
  const args = ["exec", "supabase_db_asystent_ai", "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"];
  if (tuple) args.push("-At");
  args.push("-c", sql);
  return execFileSync("docker.exe", args, { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();
}

class CookieJar {
  values = new Map();
  absorb(headers) {
    for (const item of headers.getSetCookie?.() || []) {
      const [pair, ...attributes] = item.split(";");
      const index = pair.indexOf("=");
      if (index < 0) continue;
      const name = pair.slice(0, index).trim(); const value = pair.slice(index + 1).trim();
      const expired = attributes.some(attribute => /^\s*max-age=0/i.test(attribute));
      if (expired || !value) this.values.delete(name); else this.values.set(name, value);
    }
  }
  header() { return [...this.values].map(([name, value]) => `${name}=${value}`).join("; "); }
  all() { return [...this.values].map(([name, value]) => ({ name, value })); }
  setAll(values) { for (const { name, value, options } of values) { if (!value || options?.maxAge === 0) this.values.delete(name); else this.values.set(name, value); } }
}

async function app(path, { jar, method = "GET", body, form, redirect = "manual", idempotencyKey } = {}) {
  const headers = new Headers();
  if (jar?.header()) headers.set("cookie", jar.header());
  if (method !== "GET" && method !== "HEAD") headers.set("origin", baseUrl);
  if (method === "POST" && path === "/api/content/generate") headers.set("idempotency-key", idempotencyKey || randomUUID());
  let payload;
  if (form) { headers.set("content-type", "application/x-www-form-urlencoded"); payload = new URLSearchParams(form); }
  else if (body !== undefined) { headers.set("content-type", "application/json"); payload = JSON.stringify(body); }
  const response = await fetch(new URL(path, baseUrl), { method, headers, body: payload, redirect });
  jar?.absorb(response.headers);
  return response;
}

async function registeredUser(label) {
  const email = `${label}-${randomUUID()}@example.test`;
  ids.emails.push(email);
  const password = `Local-${randomUUID()}-Aa9!`;
  const jar = new CookieJar();
  const signup = await app("/auth/signup", { jar, method: "POST", form: { email, password } });
  assert.equal(signup.status, 303, "signup route should redirect after accepting registration");
  const login = await app("/auth/signin", { jar, method: "POST", form: { email, password } });
  assert.equal(login.status, 303, "sign-in route should redirect after successful login");
  const { data, error } = await service.auth.admin.listUsers({ page: 1, perPage: 1000 });
  assert.ifError(error);
  const user = data.users.find(item => item.email === email);
  assert.ok(user, "local Auth should create the registered account");
  const result = { email, password, userId: user.id, organizationId: "", jar };
  ids.users.push(result);
  const orgId = psql(`select organization_id from public.organization_members where user_id='${idOk(user.id)}' order by created_at limit 1`, true);
  assert.match(orgId, /^[0-9a-f-]{36}$/i, "signup trigger should create the initial organization membership");
  result.organizationId = orgId; ids.orgs.push(orgId);
  return result;
}

async function json(response) { return response.json().catch(() => ({})); }
async function admin(path, options = {}) { return app(path, { ...options, jar: adminCookie }); }
async function changeFeature(body) {
  const response = await admin("/api/admin/features", { method: "PUT", body });
  assert.equal(response.status, 200, "admin feature update should succeed");
}
async function featureAccess(user, organizationId, feature) {
  const client = createClient(supabaseUrl, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { error } = await client.auth.signInWithPassword({ email: user.email, password: user.password });
  assert.ifError(error);
  return client.rpc("system_admin_feature_access", { actor_user_id: user.userId, target_organization_id: organizationId, target_user_id: user.userId, feature });
}

async function run(name, fn) {
  try { await fn(); pass(name); }
  catch (error) { fail(name, error); }
}

async function removePriorLocalHarnessFixtures() {
  const { data, error } = await service.auth.admin.listUsers({ page: 1, perPage: 1000 });
  assert.ifError(error);
  const stale = data.users.filter(user => /^local-(admin|user-a|user-b|delete)-[0-9a-f-]{36}@example\.test$/i.test(user.email || ""));
  for (const user of stale) {
    const orgs = psql(`select organization_id from public.organization_members where user_id='${idOk(user.id)}'`, true).split(/\r?\n/).filter(Boolean).map(idOk);
    const orgList = orgs.map(id => `'${id}'`).join(",") || "null";
    const userId = idOk(user.id);
    if (orgs.length) {
      psql(`delete from public.system_admin_audit where organization_id in (${orgList}) or actor_user_id='${userId}'`);
      for (const [table, column] of [["automation_runs", "organization_id"], ["organization_automation_settings", "organization_id"], ["ai_request_idempotency", "organization_id"], ["organization_ai_task_models", "organization_id"], ["ai_provider_audit", "organization_id"], ["organization_ai_knowledge_history", "organization_id"], ["organization_ai_knowledge", "organization_id"], ["organization_feature_entitlements", "organization_id"], ["organization_integrations", "organization_id"], ["organization_social_settings", "organization_id"], ["organization_meta_pages", "organization_id"], ["organization_access", "organization_id"], ["system_admin_audit", "organization_id"], ["system_error_logs", "organization_id"], ["organization_ai_providers", "organization_id"], ["social_suggestion_jobs", "organization_id"], ["inbox_categories", "organization_id"], ["inbox_channel_settings", "organization_id"], ["inbox_cases", "organization_id"], ["organization_whatsapp_accounts", "organization_id"], ["user_feature_overrides", "organization_id"], ["user_ai_limits", "organization_id"], ["organization_ai_limits", "organization_id"], ["ai_usage_reservations", "organization_id"], ["ai_usage", "organization_id"], ["system_admin_package_assignments", "organization_id"], ["system_admin_payments", "organization_id"]]) {
        psql(`delete from public.${table} where ${column} in (${orgList})`);
      }
      psql(`delete from public.organizations where id in (${orgList})`);
    }
    psql(`update public.system_feature_flags set updated_by=null where updated_by='${userId}'`);
    psql(`delete from public.system_admin_customer_notes where user_id='${userId}'`);
    psql(`delete from public.ai_provider_admin_audit where actor_user_id='${userId}'`);
    psql(`delete from public.system_admins where user_id='${userId}'`);
    psql(`delete from public.system_admin_packages where name='Local Integration Package' and created_by='${userId}'`);
    await service.auth.admin.deleteUser(user.id);
  }
}

try {
  // Targeting guard: both the configured API and the Postgres container must be local.
  assert.equal(new URL(supabaseUrl).port, "54321");
  const container = JSON.parse(execFileSync("docker.exe", ["inspect", "--format", "{{json .State}}", "supabase_db_asystent_ai"], { encoding: "utf8", windowsHide: true }));
  assert.equal(container.Running, true);
  assert.equal(container.Health?.Status, "healthy");
  const authConfigResponse = await fetch(`${supabaseUrl}/auth/v1/settings`, { headers: { apikey: anonKey } });
  assert.equal(authConfigResponse.status, 200);
  const authConfig = await authConfigResponse.json();
  assert.equal(authConfig.disable_signup, false);
  pass("local Supabase/Auth readiness and local-only target");

  await removePriorLocalHarnessFixtures();

  const adminUser = await registeredUser("local-admin");
  ids.admin = adminUser.userId;
  psql(`insert into public.system_admins(user_id,note) values('${idOk(ids.admin)}','temporary local integration test administrator')`);
  adminCookie = adminUser.jar;
  const a = await registeredUser("local-user-a");
  const b = await registeredUser("local-user-b");
  pass("registration, email confirmation policy (disabled locally), login, and per-user organizations");

  await run("protected routes allow login and sign-out invalidates session", async () => {
    const company = await app("/company", { jar: a.jar }); assert.equal(company.status, 200);
    const signedOut = await app("/auth/signout", { jar: a.jar, method: "POST" }); assert.equal(signedOut.status, 303);
    const afterward = await app("/api/social/posts", { jar: a.jar }); assert.equal(afterward.status, 401);
    const signedIn = await app("/auth/signin", { jar: a.jar, method: "POST", form: { email: a.email, password: a.password } }); assert.equal(signedIn.status, 303);
  });

  await run("organization data isolation: reads, direct RLS reads, and cross-tenant writes", async () => {
    const createA = await app("/api/social/posts", { jar: a.jar, method: "POST", body: { body: "Local integration draft A", platform: "facebook", source: "manual", mediaIds: [] } });
    const createB = await app("/api/social/posts", { jar: b.jar, method: "POST", body: { body: "Local integration draft B", platform: "facebook", source: "manual", mediaIds: [] } });
    assert.equal(createA.status, 201); assert.equal(createB.status, 201);
    const postA = await json(createA); const postB = await json(createB);
    assert.equal(postA.ids?.length, 1); assert.equal(postB.ids?.length, 1);
    const listA = await json(await app("/api/social/posts", { jar: a.jar }));
    const listB = await json(await app("/api/social/posts", { jar: b.jar }));
    assert.ok(listA.posts.some(item => item.id === postA.ids[0]) && !listA.posts.some(item => item.id === postB.ids[0]));
    assert.ok(listB.posts.some(item => item.id === postB.ids[0]) && !listB.posts.some(item => item.id === postA.ids[0]));
    const clientA = createClient(supabaseUrl, anonKey); const clientB = createClient(supabaseUrl, anonKey);
    assert.ifError((await clientA.auth.signInWithPassword({ email: a.email, password: a.password })).error);
    assert.ifError((await clientB.auth.signInWithPassword({ email: b.email, password: b.password })).error);
    const readAcross = await clientA.from("social_posts").select("id").eq("id", postB.ids[0]);
    assert.ifError(readAcross.error); assert.equal(readAcross.data.length, 0);
    const writeAcross = await clientA.from("social_posts").update({ body: "unauthorized modification" }).eq("id", postB.ids[0]).select("id");
    assert.ifError(writeAcross.error); assert.equal(writeAcross.data.length, 0);
    const writeViaApi = await app(`/api/social/posts/${postB.ids[0]}`, { jar: a.jar, method: "PATCH", body: { body: "unauthorized modification", platform: "facebook", source: "manual", mediaIds: [] } });
    assert.equal(writeViaApi.status, 409);
    const reverse = await app(`/api/social/posts/${postA.ids[0]}`, { jar: b.jar, method: "PATCH", body: { body: "unauthorized modification", platform: "facebook", source: "manual", mediaIds: [] } });
    assert.equal(reverse.status, 409);
  });

  await run("automation settings HTTP and RLS isolate tenant schedules", async () => {
    const getA = await app("/api/automations", { jar: a.jar }); assert.equal(getA.status, 200);
    const initialA = await json(getA); assert.equal(initialA.settings.enabled, false);
    const saveA = await app("/api/automations", { jar: a.jar, method: "PUT", body: {
      enabled: false, mode: "off", intervalMinutes: 120, timezone: "Europe/Warsaw", weekdays: [1,2,3,4,5,6,7],
      activeStart: "08:00", activeEnd: "20:00", quietHoursEnabled: true, quietStart: "20:00", quietEnd: "08:00",
      aiProviderConsent: false, aiCostConsent: false, automationConsent: false,
    } }); assert.equal(saveA.status, 200, (await json(saveA)).error || "schedule save failed");
    const getB = await app("/api/automations", { jar: b.jar }); assert.equal(getB.status, 200);
    const initialB = await json(getB); assert.equal(initialB.settings.enabled, false);
    const clientA = createClient(supabaseUrl, anonKey); const clientB = createClient(supabaseUrl, anonKey);
    assert.ifError((await clientA.auth.signInWithPassword({ email: a.email, password: a.password })).error);
    assert.ifError((await clientB.auth.signInWithPassword({ email: b.email, password: b.password })).error);
    const rowsA = await clientA.from("organization_automation_settings").select("organization_id,automation_key");
    const rowsB = await clientB.from("organization_automation_settings").select("organization_id,automation_key");
    assert.ifError(rowsA.error); assert.ifError(rowsB.error);
    assert.equal(rowsA.data.length, 1); assert.equal(rowsA.data[0].organization_id, a.organizationId);
    assert.equal(rowsB.data.length, 0, "a different tenant cannot read the saved schedule");
    const directWrite = await clientA.from("organization_automation_settings").insert({ organization_id: a.organizationId, automation_key: "gmail_monitor" });
    assert.ok(directWrite.error, "browser roles cannot bypass the guarded schedule RPC");
  });

  await run("admin UI/API authorization, customer/org management, and audit", async () => {
    assert.equal((await app("/api/admin/users")).status, 401);
    assert.equal((await app("/api/admin/users", { jar: a.jar })).status, 403);
    assert.equal((await app("/api/admin/users", { jar: b.jar })).status, 403);
    assert.equal((await admin("/admin")).status, 200);
    const usersResponse = await admin("/api/admin/users"); assert.equal(usersResponse.status, 200);
    const users = await json(usersResponse); assert.ok(users.users.some(item => item.user_id === a.userId));
    const orgResponse = await admin("/api/admin/organizations"); assert.equal(orgResponse.status, 200);
    const orgs = await json(orgResponse); assert.ok(orgs.organizations.some(item => item.organization_id === a.organizationId));
    const detail = await admin(`/api/admin/users/${a.userId}/profile`); assert.equal(detail.status, 200);
    adminSettings = await json(await admin("/api/admin/features"));
    for (const feature of adminSettings.features) originalFeatures.set(feature.key, feature.enabled);
    originalBudget = (await json(await admin("/api/admin/system"))).platformBudget;
    for (const feature of ["social_publish", "ai_generation"]) {
      const saved = psql(`select coalesce(jsonb_agg(to_jsonb(f)), '[]'::jsonb)::text from public.system_feature_flags f where feature_key='${feature}'`, true);
      originalFeatureRows.set(feature, JSON.parse(saved)[0] || null);
    }
    originalBudgetRow = JSON.parse(psql("select coalesce(jsonb_agg(to_jsonb(b)), '[]'::jsonb)::text from public.system_ai_platform_budget b where singleton", true))[0] || null;
    originalBudget = originalBudgetRow?.monthly_budget_usd ?? null;
    const note = await admin("/api/admin/customer-notes", { method: "PUT", body: { userId: a.userId, note: "local integration audit note" } }); assert.equal(note.status, 200);
    const updatedDetail = await json(await admin(`/api/admin/users/${a.userId}/profile`)); assert.equal(updatedDetail.note, "local integration audit note");
    assert.ok(updatedDetail.auditHistory?.some(item => item.action === "customer_note_updated"), "customer changes should be visible in audit history");
    const audit = await admin("/api/admin/users"); assert.equal(audit.status, 200);
  });

  await run("feature precedence, expiration, system and organization flags", async () => {
    await changeFeature({ scope: "system", feature: "social_publish", enabled: true });
    const startsAt = new Date(Date.now() - 60000).toISOString();
    const endsAt = new Date(Date.now() + 60000).toISOString();
    await changeFeature({ scope: "organization", organizationId: a.organizationId, feature: "social_publish", enabled: true, startsAt, endsAt, note: "local test" });
    let result = await featureAccess(a, a.organizationId, "social_publish"); assert.ifError(result.error); assert.equal(result.data, true);
    await changeFeature({ scope: "user", organizationId: a.organizationId, userId: a.userId, feature: "social_publish", enabled: false, startsAt, endsAt, note: "local user deny" });
    result = await featureAccess(a, a.organizationId, "social_publish"); assert.ifError(result.error); assert.equal(result.data, false);
    const expiredStart = new Date(Date.now() - 120000).toISOString(); const expiredEnd = new Date(Date.now() - 60000).toISOString();
    await changeFeature({ scope: "user", organizationId: a.organizationId, userId: a.userId, feature: "social_publish", enabled: false, startsAt: expiredStart, endsAt: expiredEnd, note: "expired test" });
    result = await featureAccess(a, a.organizationId, "social_publish"); assert.ifError(result.error); assert.equal(result.data, true);
    await changeFeature({ scope: "system", feature: "social_publish", enabled: false });
    result = await featureAccess(a, a.organizationId, "social_publish"); assert.ifError(result.error); assert.equal(result.data, false);
    const targetPost = (await json(await app("/api/social/posts", { jar: a.jar }))).posts[0];
    const scheduled = await app(`/api/social/posts/${targetPost.id}/schedule`, { jar: a.jar, method: "POST", body: { scheduledAt: new Date(Date.now() + 3600000).toISOString(), idempotencyKey: randomUUID() } });
    assert.ok([403, 503].includes(scheduled.status), "feature denial or the public-MVP global kill switch must reject scheduling");
  });

  await run("account ban, unban, reset link request, and password update", async () => {
    const ban = await admin(`/api/admin/users/${b.userId}`, { method: "POST", body: { action: "ban" } }); assert.equal(ban.status, 200);
    const blockedRequest = await app("/api/social/posts", { jar: b.jar }); assert.ok([401, 403].includes(blockedRequest.status), "a banned session must lose API access");
    const unban = await admin(`/api/admin/users/${b.userId}`, { method: "POST", body: { action: "unban" } }); assert.equal(unban.status, 200);
    const reset = await admin(`/api/admin/users/${b.userId}`, { method: "POST", body: { action: "reset-password" } });
    assert.equal(reset.status, 200);
    const inboxResponse = await fetch("http://127.0.0.1:54324/api/v1/messages?start=0&limit=100"); assert.equal(inboxResponse.status, 200);
    const inbox = await inboxResponse.json();
    const resetEmail = inbox.messages?.find(message => (message.To || []).some(recipient => String(recipient.Address).toLowerCase() === b.email.toLowerCase()));
    assert.ok(resetEmail, "Auth reset request must reach the local Inbucket mailbox");
    const messageResponse = await fetch(`http://127.0.0.1:54324/api/v1/message/${encodeURIComponent(resetEmail.ID)}`); assert.equal(messageResponse.status, 200);
    const message = await messageResponse.json();
    const candidates = [...`${message.Text || ""}\n${message.HTML || ""}`.matchAll(/https?:\/\/[^\s"'<>]+/g)].map(match => match[0].replaceAll("&amp;", "&"));
    const actionLink = candidates.find(value => value.includes("/auth/v1/verify") && value.includes("type=recovery"));
    assert.ok(actionLink, "local reset email should contain its recovery link");
    const verification = await fetch(actionLink, { redirect: "manual" });
    assert.ok([301, 302, 303, 307, 308].includes(verification.status));
    const callback = new URL(verification.headers.get("location"));
    assert.ok(["localhost", "127.0.0.1"].includes(callback.hostname), "reset link must redirect to localhost");
    const callbackResponse = await app(`${callback.pathname}${callback.search}`, { jar: b.jar }); assert.ok([307, 303].includes(callbackResponse.status));
    const passwordPage = await app("/auth/update-password", { jar: b.jar }); assert.equal(passwordPage.status, 200);
    const recoveryClient = createServerClient(supabaseUrl, anonKey, { cookies: { getAll: () => b.jar.all(), setAll: values => b.jar.setAll(values) } });
    const nextPassword = `Reset-${randomUUID()}-Aa9!`;
    const updated = await recoveryClient.auth.updateUser({ password: nextPassword }); assert.ifError(updated.error);
    b.password = nextPassword;
    const relogin = await app("/auth/signin", { jar: b.jar, method: "POST", form: { email: b.email, password: b.password } }); assert.equal(relogin.status, 303);
  });

  await run("account deletion blocks dependencies and permits a detached disposable account", async () => {
    const denied = await admin(`/api/admin/users/${a.userId}`, { method: "POST", body: { action: "delete", confirmation: a.email } }); assert.equal(denied.status, 409);
    const detached = await registeredUser("local-delete");
    psql(`delete from public.organizations where id='${idOk(detached.organizationId)}'`);
    const deleted = await admin(`/api/admin/users/${detached.userId}`, { method: "POST", body: { action: "delete", confirmation: detached.email } }); assert.equal(deleted.status, 200, (await json(deleted)).error || "detached test account was not deleted");
    ids.users = ids.users.filter(user => user.userId !== detached.userId); ids.orgs = ids.orgs.filter(org => org !== detached.organizationId); ids.emails = ids.emails.filter(email => email !== detached.email);
  });

  await run("AI mock generation, quota, concurrent reservation, reset/history, and budget guard", async () => {
    const onboarding = name => ({ business_name: name, industry: "Testing", description: "Test only", offerings: "Test", prices: "", additional_info: "", address: "", phone: "", business_email: "", website_url: "", hours: Array.from({ length: 7 }, (_, i) => ({ weekday: i + 1, is_open: i < 5, opens_at: "09:00", closes_at: "17:00" })) });
    const onboard = await app("/onboarding/complete", { jar: a.jar, method: "POST", body: onboarding("Local Test Company A") }); assert.equal(onboard.status, 200, (await json(onboard)).error || "A onboarding failed");
    const onboardB = await app("/onboarding/complete", { jar: b.jar, method: "POST", body: onboarding("Local Test Company B") }); assert.equal(onboardB.status, 200, (await json(onboardB)).error || "B onboarding failed");
    const aiFeature = await admin("/api/admin/features"); assert.equal(aiFeature.status, 200);
    if (!originalFeatures.has("ai_generation")) {
      const settings = await json(aiFeature);
      originalFeatures.set("ai_generation", settings.features.find(item => item.key === "ai_generation")?.enabled ?? false);
    }
    const controlSnapshot = psql("select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb)::text from public.ai_provider_controls c where provider='openrouter'", true);
    originalAiProviderControl = JSON.parse(controlSnapshot)[0] || null;
    originalAiModelControl = JSON.parse(psql("select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb)::text from public.ai_provider_model_controls c where provider='openrouter' and model='openrouter/free'", true))[0] || null;
    const fixtureKeyA = "local-fixture-key-a-not-a-real-secret";
    const fixtureKeyB = "local-fixture-key-b-not-a-real-secret";
    for (const [user, fixtureKey] of [[a, fixtureKeyA], [b, fixtureKeyB]]) {
      const saved = await app("/api/ai/providers", { jar: user.jar, method: "PUT", body: { provider: "openrouter", apiKey: fixtureKey, acknowledgeProviderBilling: true } }); const savedPayload = await json(saved); assert.equal(saved.status, 200, `${savedPayload.error || "provider credential save failed"} (${savedPayload.code || "no_code"})`);
      const config = await json(await app("/api/ai/providers" , { jar: user.jar })); assert.equal(config.providers.find(item => item.provider === "openrouter")?.configured, true); assert.equal("apiKey" in config, false);
      const tested = await app("/api/ai/providers/models?provider=openrouter", { jar: user.jar }); const testedPayload = await json(tested); assert.equal(tested.status, 200, testedPayload.error || "provider model catalog request failed");
      assert.ok(testedPayload.models.some(item => item.id === "test/free-fixture:free"));
      assert.ok(testedPayload.models.some(item => item.id === "test/paid-fixture"), "BYOK model catalog may expose paid models after explicit billing acknowledgement");
      const storedCiphertext = psql(`select encrypted_api_key from public.organization_ai_providers where organization_id='${idOk(user.organizationId)}' and provider='openrouter'`, true);
      assert.ok(storedCiphertext.startsWith("aiv1.")); assert.ok(!storedCiphertext.includes(fixtureKey));
    }
    const originalCipherA = psql(`select encrypted_api_key from public.organization_ai_providers where organization_id='${idOk(a.organizationId)}' and provider='openrouter'`, true);
    const changedKey = await app("/api/ai/providers", { jar: a.jar, method: "PUT", body: { provider: "openrouter", apiKey: "local-fixture-key-a-rotated-not-real", acknowledgeProviderBilling: true } }); assert.equal(changedKey.status, 200);
    const rotatedCipherA = psql(`select encrypted_api_key from public.organization_ai_providers where organization_id='${idOk(a.organizationId)}' and provider='openrouter'`, true);
    assert.notEqual(rotatedCipherA, originalCipherA, "changing a customer key must replace its encrypted envelope");
    // Credential rejection is covered by provider-adapter tests; keep this HTTP
    // flow focused on organization-scoped persistence and key rotation.
    const restoreKey = await app("/api/ai/providers", { jar: a.jar, method: "PUT", body: { provider: "openrouter", apiKey: fixtureKeyA, acknowledgeProviderBilling: true } }); assert.equal(restoreKey.status, 200);
    const selectedFreeModel = await app("/api/ai/task-models", { jar: a.jar, method: "PUT", body: { task: "post_generation", provider: "openrouter", model: "openrouter/free" } }); assert.equal(selectedFreeModel.status, 200, `free task model selection: ${(await json(selectedFreeModel)).error || "task model selection failed"}`);
    const disabledTest = await app("/api/ai/providers/models?provider=openrouter", { jar: a.jar }); assert.equal(disabledTest.status, 200, "customer BYOK model catalog remains separate from platform feature controls");
    const ciphertextA = psql(`select encrypted_api_key from public.organization_ai_providers where organization_id='${idOk(a.organizationId)}' and provider='openrouter'`, true);
    const ciphertextB = psql(`select encrypted_api_key from public.organization_ai_providers where organization_id='${idOk(b.organizationId)}' and provider='openrouter'`, true);
    assert.notEqual(ciphertextA, ciphertextB, "organization credentials must be separately randomized and scoped");
    const clientA = createClient(supabaseUrl, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
    assert.ifError((await clientA.auth.signInWithPassword({ email: a.email, password: a.password })).error);
    const directCredentialRead = await clientA.from("organization_ai_providers").select("organization_id");
    assert.ok(directCredentialRead.error, "browser roles must have no access to provider credentials");
    const request = (topic, idempotencyKey = randomUUID(), jar = a.jar) => app("/api/content/generate", { jar, method: "POST", idempotencyKey, body: { topic, platform: "Facebook", goal: "Edukacja klientów", tone: "Profesjonalny", callToAction: "", includeEmoji: false } });
    const successfulKey = randomUUID();
    const generated = await request("integration-mock-success", successfulKey); const generatedPayload = await json(generated); assert.equal(generated.status, 200, generatedPayload.error || `AI generation returned HTTP ${generated.status}`); assert.equal(generatedPayload.variants.length, 3);
    const replayed = await request("integration-mock-success", successfulKey); const replayPayload = await json(replayed);
    assert.equal(replayed.status, 409, "a repeated paid request must not call the provider again"); assert.equal(replayPayload.outcome, "succeeded");
    const concurrent = await Promise.all([request("integration-concurrent-one"), request("integration-concurrent-two")]);
    assert.equal(concurrent.filter(response => response.status === 200).length, 1);
    assert.equal(concurrent.filter(response => response.status === 429).length, 1);
    const beforeReset = await json(await app("/api/usage", { jar: a.jar })); assert.ok(beforeReset.summary.event_count >= 1);
    const afterRepeatedRequest = await json(await app("/api/usage", { jar: a.jar })); assert.ok(afterRepeatedRequest.summary.event_count >= beforeReset.summary.event_count, "usage ledger retains events without deleting history");
    const posts = await json(await app("/api/social/posts", { jar: a.jar }));
    const revisedPost = await app("/api/social/posts/revise", { jar: a.jar, method: "POST", body: { body: posts.posts[0].body, instruction: "Skróć tekst i zachowaj sens.", platform: "facebook" } });
    assert.equal(revisedPost.status, 200, (await json(revisedPost)).error || "social post revision failed");
    const selectedModelB = await app("/api/ai/task-models", { jar: b.jar, method: "PUT", body: { task: "post_generation", provider: "openrouter", model: "openrouter/free" } }); assert.equal(selectedModelB.status, 200, `organization B task model: ${(await json(selectedModelB)).error || "selection failed"}`);
    const selectedAdModelB = await app("/api/ai/task-models", { jar: b.jar, method: "PUT", body: { task: "ad_copy", provider: "openrouter", model: "openrouter/free" } }); assert.equal(selectedAdModelB.status, 200, `organization B ad model: ${(await json(selectedAdModelB)).error || "selection failed"}`);
    const budgetIndependent = await app("/api/content/generate", { jar: b.jar, method: "POST", body: { topic: "budget-guard", platform: "Facebook", goal: "Edukacja klientów", tone: "Profesjonalny", callToAction: "", includeEmoji: false } });
    assert.equal(budgetIndependent.status, 200, "BYOK requests must not consume or require a platform provider budget");
    const failedProvider = await app("/api/content/generate", { jar: b.jar, method: "POST", body: { topic: "integration-provider-failure", platform: "Facebook", goal: "Edukacja klientów", tone: "Profesjonalny", callToAction: "", includeEmoji: false } }); assert.equal(failedProvider.status, 502);
    const unknownKey = randomUUID();
    const unknownProvider = await request("integration-provider-timeout", unknownKey, b.jar); assert.equal(unknownProvider.status, 502);
    const unknownReplay = await request("integration-provider-timeout", unknownKey, b.jar); const unknownReplayPayload = await json(unknownReplay);
    assert.equal(unknownReplay.status, 409); assert.equal(unknownReplayPayload.outcome, "unknown", "ambiguous provider results must stay blocked from automatic retry");
    const rateLimited = await app("/api/content/generate", { jar: b.jar, method: "POST", body: { topic: "integration-provider-rate-limit", platform: "Facebook", goal: "Edukacja klientów", tone: "Profesjonalny", callToAction: "", includeEmoji: false } }); assert.equal(rateLimited.status, 429);
    const reservationState = psql(`select count(*) from public.ai_usage_reservations where organization_id in ('${idOk(a.organizationId)}','${idOk(b.organizationId)}') and status='pending' and expires_at>now()`, true);
    assert.equal(Number(reservationState), 0, "all recorded calls must finalize reservations");
    const failedUsage = await json(await app("/api/usage", { jar: b.jar })); assert.ok(failedUsage.summary.failed_count >= 1, "provider failure remains visible in usage history");
    const disconnected = await app("/api/ai/providers?provider=openrouter", { jar: a.jar, method: "DELETE" }); assert.equal(disconnected.status, 200);
    const afterDisconnect = await json(await app("/api/ai/providers", { jar: a.jar })); assert.equal(afterDisconnect.providers.find(item => item.provider === "openrouter")?.configured, false);
    const auditCount = psql(`select count(*) from public.ai_provider_audit where organization_id='${idOk(a.organizationId)}' and action in ('connected','key_changed','tested','disconnected')`, true);
    assert.ok(Number(auditCount) >= 3, "provider connect, change and disconnect actions are audited");
  });

  await run("manual payment/package assignment and audit", async () => {
    await changeFeature({ scope: "system", feature: "social_publish", enabled: true });
    const createPackage = await admin("/api/admin/packages", { method: "POST", body: { packageKey: ids.packageKey, name: "Local Integration Package", features: ["social_publish"], dailyRequests: 5, monthlyRequests: 100, dailyTokens: 100000, monthlyTokens: 1000000, monthlyCostUsd: null } });
    assert.equal(createPackage.status, 201); createdPackageId = (await json(createPackage)).packageId;
    const now = new Date(Date.now() - 1000).toISOString(); const until = new Date(Date.now() + 86400000).toISOString();
    const payment = await admin("/api/admin/payments", { method: "POST", body: { organizationId: b.organizationId, userId: null, packageId: createdPackageId, amount: 1, currency: "PLN", reference: "local-no-charge-test", startsAt: now, endsAt: until } });
    assert.equal(payment.status, 200);
    const access = await featureAccess(b, b.organizationId, "social_publish"); assert.ifError(access.error); assert.equal(access.data, true);
    const profile = await json(await admin(`/api/admin/users/${b.userId}/profile`)); assert.ok(JSON.stringify(profile).includes(ids.packageKey) || JSON.stringify(profile).includes("Local Integration Package"));
    assert.ok(profile.auditHistory?.some(item => item.action === "payment_received"), "payment and package change should appear in audit history");
    const organization = await json(await admin("/api/admin/organizations")); assert.ok(organization.organizations.some(item => item.organization_id === b.organizationId));
  });

} catch (error) {
  fail("integration setup / prerequisite", error);
} finally {
  // Restore administrator-controlled globals before tearing down the temporary admin.
  if (adminCookie) {
    try {
      for (const feature of ["social_publish"]) if (originalFeatures.has(feature)) await changeFeature({ scope: "system", feature, enabled: originalFeatures.get(feature) });
      if (budgetWasChanged) await admin("/api/admin/system", { method: "PUT", body: { action: "platform-budget", monthlyBudgetUsd: originalBudget } });
    } catch { /* exact SQL cleanup below still removes the test fixtures */ }
  }
  try {
    const orgList = ids.orgs.map(idOk).map(id => `'${id}'`).join(",") || "null";
    const userList = ids.users.map(user => idOk(user.userId)).map(id => `'${id}'`).join(",") || "null";
    if (ids.admin) {
      if (originalAiProviderControl) psql(`update public.ai_provider_controls set enabled=${originalAiProviderControl.enabled},experimental=${originalAiProviderControl.experimental},updated_at='${originalAiProviderControl.updated_at}',updated_by=${originalAiProviderControl.updated_by ? `'${idOk(originalAiProviderControl.updated_by)}'` : "null"} where provider='openrouter'`);
      else psql("update public.ai_provider_controls set enabled=false,experimental=true,updated_by=null where provider='openrouter'");
      const modelControl = originalAiModelControl;
      if (modelControl) psql(`update public.ai_provider_model_controls set enabled=${modelControl.enabled},updated_at='${modelControl.updated_at}',updated_by=${modelControl.updated_by ? `'${idOk(modelControl.updated_by)}'` : "null"} where provider='openrouter' and model='openrouter/free'`);
      else psql("delete from public.ai_provider_model_controls where provider='openrouter' and model='openrouter/free'");
      for (const [feature, row] of originalFeatureRows) {
        if (row) psql(`update public.system_feature_flags set enabled=${row.enabled},updated_at='${row.updated_at}',updated_by=${row.updated_by ? `'${idOk(row.updated_by)}'` : "null"} where feature_key='${feature}'`);
      }
      if (originalBudgetRow) psql(`update public.system_ai_platform_budget set monthly_budget_usd=${originalBudgetRow.monthly_budget_usd ?? "null"},updated_at='${originalBudgetRow.updated_at}',updated_by=${originalBudgetRow.updated_by ? `'${idOk(originalBudgetRow.updated_by)}'` : "null"} where singleton`);
      else psql("delete from public.system_ai_platform_budget where singleton");
      psql(`delete from public.system_admin_customer_notes where user_id in (${userList})`);
      psql(`delete from public.user_feature_overrides where organization_id in (${orgList})`);
      psql(`delete from public.organization_feature_entitlements where organization_id in (${orgList})`);
      psql(`delete from public.user_ai_limits where organization_id in (${orgList})`);
      psql(`delete from public.organization_ai_limits where organization_id in (${orgList})`);
      psql(`delete from public.ai_usage_reservations where organization_id in (${orgList})`);
      psql(`delete from public.ai_request_idempotency where organization_id in (${orgList})`);
      psql(`delete from public.automation_runs where organization_id in (${orgList})`);
      psql(`delete from public.organization_automation_settings where organization_id in (${orgList})`);
      psql(`delete from public.ai_usage where organization_id in (${orgList})`);
      psql(`delete from public.system_error_logs where organization_id in (${orgList})`);
      psql(`delete from public.system_admin_package_assignments where organization_id in (${orgList})`);
      psql(`delete from public.system_admin_payments where organization_id in (${orgList})`);
      psql(`delete from public.system_admin_audit where actor_user_id='${idOk(ids.admin)}'`);
      psql(`delete from public.ai_provider_admin_audit where actor_user_id='${idOk(ids.admin)}'`);
    }
    psql(`delete from public.organization_ai_knowledge_history where organization_id in (${orgList})`);
    psql(`delete from public.organization_ai_knowledge where organization_id in (${orgList})`);
    for (const organizationId of ids.orgs) psql(`delete from public.organizations where id='${idOk(organizationId)}'`);
    psql(`delete from public.system_admin_packages where package_key='${ids.packageKey.replaceAll("'", "''")}'`);
    if (ids.admin) psql(`delete from public.system_admins where user_id='${idOk(ids.admin)}'`);
    for (const user of ids.users) await service.auth.admin.deleteUser(user.userId);
  } catch (error) {
    console.error("CLEANUP_FAIL\tLocal-only fixture cleanup needs review; no pre-existing user or organization was targeted.", error instanceof Error ? error.message.slice(0, 180) : "unknown");
    checks.push({ name: "temporary fixture cleanup", status: "FAIL" });
  }
}

for (const item of checks) console.log(`${item.status}\t${item.name}${item.detail ? `\t${item.detail}` : ""}`);
if (checks.some(item => item.status === "FAIL")) process.exitCode = 1;
