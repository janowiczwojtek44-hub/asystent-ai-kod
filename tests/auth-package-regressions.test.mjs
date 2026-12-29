import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(new URL("../supabase/migrations/0059_auth_and_package_defaults.sql", import.meta.url), "utf8");
const callback = await readFile(new URL("../src/app/auth/callback/route.ts", import.meta.url), "utf8");
const authPanel = await readFile(new URL("../src/app/auth-panel.tsx", import.meta.url), "utf8");
const shell = await readFile(new URL("../src/app/app-shell.tsx", import.meta.url), "utf8");
const adminPackages = await readFile(new URL("../src/app/admin/system-settings.tsx", import.meta.url), "utf8");
const adminUsers = await readFile(new URL("../src/app/admin/users.tsx", import.meta.url), "utf8");
const packageApi = await readFile(new URL("../src/app/api/admin/packages/route.ts", import.meta.url), "utf8");
const packageMigration = await readFile(new URL("../supabase/migrations/0060_admin_package_management.sql", import.meta.url), "utf8");
const adminOverview = await readFile(new URL("../src/app/admin/organizations.tsx", import.meta.url), "utf8");
const assignmentRoute = await readFile(new URL("../src/app/api/admin/package-assignments/route.ts", import.meta.url), "utf8");
const packageRemovalMigration = await readFile(new URL("../supabase/migrations/0061_remove_admin_user_package.sql", import.meta.url), "utf8");

test("signup creates an organization, owner membership and profile atomically", () => {
  assert.match(migration, /after insert on auth\.users[\s\S]*?execute procedure public\.create_initial_organization/);
  assert.match(migration, /insert into public\.organization_members\(organization_id, user_id, role\)[\s\S]*?values \(new_org, new\.id, 'owner'\)/);
  assert.match(migration, /insert into public\.business_profiles\(organization_id\) values \(new_org\)/);
});

test("missing feature entitlement denies paid access and system admin feature checks remain server protected", () => {
  assert.match(migration, /return coalesce\(has_org_entitlement,false\) and coalesce\(org_enabled,false\)/);
  assert.match(migration, /return coalesce\(has_org_entitlement,false\) and coalesce\(org_enabled,false\)/g);
  assert.match(migration, /auth\.role\(\) is distinct from 'service_role'/);
});

test("auth links use current origin and callback returns to the current application host", () => {
  assert.match(authPanel, /emailRedirectTo: `\$\{window\.location\.origin\}\/auth\/callback`/);
  assert.match(callback, /new URL\([^\n]*request\.url\)/);
  assert.doesNotMatch(callback, /localhost/);
});

const contact = await readFile(new URL("../src/lib/sales-contact.ts", import.meta.url), "utf8");

test("app navigation shows package locks and replaces inaccessible module content with contact details", () => {
  assert.match(shell, /nav-locked/);
  assert.match(shell, /package-locked-message/);
  assert.match(shell, /SALES_CONTACT\.phoneHref/);
  assert.match(shell, /href="\/plans"/);
  assert.match(contact, /tel:\+48667015186/);
  assert.match(contact, /kontakt\.asystent\.ai@gmail\.com/);
});

test("admin packages support name and feature selection with edit and safe delete actions", () => {
  assert.match(adminPackages, /Utwórz pakiet/);
  assert.match(adminPackages, /Co obejmuje/);
  assert.match(adminPackages, /Włącz wszystkie/);
  assert.match(adminPackages, /role="switch"/);
  assert.match(adminPackages, /Edytuj/);
  assert.match(adminPackages, /Usuń/);
  assert.match(packageApi, /export async function POST/);
  assert.match(packageApi, /export async function PUT/);
  assert.match(packageApi, /export async function DELETE/);
  assert.match(packageMigration, /delete_system_admin_package/);
  assert.match(packageMigration, /package has assignment or payment history and cannot be deleted/i);
});

test("admin user rows can assign a time-limited package and overview hides organization cards", () => {
  assert.match(adminUsers, /Nadaj pakiet/);
  assert.match(adminUsers, /Ważny do/);
  assert.match(adminUsers, /\/api\/admin\/package-assignments/);
  assert.doesNotMatch(adminOverview, /admin-org-stats|admin-access-form|row\.organization_name/);
});

test("signup asks for first and last name and the admin list shows them", async () => {
  const signupRoute = await readFile(new URL("../src/app/auth/signup/route.ts", import.meta.url), "utf8");
  const nameMigration = await readFile(new URL("../supabase/migrations/0077_admin_users_full_name.sql", import.meta.url), "utf8");
  assert.match(authPanel, /autoComplete="given-name"/);
  assert.match(authPanel, /data: \{ first_name:/);
  assert.match(signupRoute, /first_name: firstName/);
  assert.match(adminUsers, /full_name/);
  assert.match(adminUsers, /aria-expanded=\{open\}/);
  assert.match(nameMigration, /not exists\(select 1 from public\.system_admins/);
  assert.match(nameMigration, /from public, anon, authenticated/);
});

test("removing a user package expires access and limits while preserving assignment history", () => {
  assert.match(assignmentRoute, /export async function DELETE/);
  assert.match(assignmentRoute, /remove_system_admin_user_package/);
  assert.match(packageRemovalMigration, /update public\.system_admin_package_assignments[\s\S]*?set ends_at=ended_at/);
  assert.match(packageRemovalMigration, /update public\.user_ai_limits[\s\S]*?set ends_at=/);
  assert.match(packageRemovalMigration, /update public\.user_feature_overrides[\s\S]*?set ends_at=/);
  assert.match(packageRemovalMigration, /packageRemoved',true/);
  assert.doesNotMatch(packageRemovalMigration, /delete\s+from\s+public\.(system_admin_package_assignments|user_ai_limits|user_feature_overrides)/i);
  assert.match(packageRemovalMigration, /from public,anon,authenticated/);
});
