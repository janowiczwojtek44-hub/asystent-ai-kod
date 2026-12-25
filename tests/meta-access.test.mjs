import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { META_DEVELOPER_SIGNUP_URL, META_REQUESTS_URL, facebookProfileHandle, facebookProfileUrlHint, metaAccessStage, metaAppRolesUrl, normalizeFacebookProfileUrl } from "../src/lib/integrations/meta-access.mjs";

test("etap łączenia Facebooka jak przy Gmailu", () => {
  assert.equal(metaAccessStage({ integrationStatus: "connected" }), "connected");
  assert.equal(metaAccessStage({ integrationStatus: "reauthorization_required" }), "expired");
  assert.equal(metaAccessStage({ openAccess: true }), "ready");
  assert.equal(metaAccessStage({ request: { status: "invited" } }), "ready");
  assert.equal(metaAccessStage({ request: { status: "pending" } }), "waiting");
  assert.equal(metaAccessStage({}), "not_requested");
});

test("po „Rozłącz” Facebook i Gmail łączą się od razu, bez powtarzania kroków", async () => {
  const { gmailAccessStage } = await import("../src/lib/integrations/gmail-access.mjs");
  for (const stage of [metaAccessStage, gmailAccessStage]) {
    assert.equal(stage({ connectedBefore: true }), "returning");
    assert.equal(stage({ connectedBefore: true, request: { status: "pending" } }), "returning");
    assert.equal(stage({ connectedBefore: true, integrationStatus: "connected" }), "connected");
    assert.equal(stage({ connectedBefore: true, integrationStatus: "reauthorization_required" }), "expired");
  }
  for (const [file, start] of [["meta-steps", "meta/start"], ["gmail-steps", "gmail/start"]]) {
    const card = await readFile(new URL(`../src/app/integrations/${file}.tsx`, import.meta.url), "utf8");
    assert.match(card, /Kroki masz już za sobą/);
    assert.match(card, /Pokaż wszystkie kroki/);
    assert.ok(card.includes(`<a href="/api/integrations/${start}">Połącz od razu</a>`), `${file}: droga dla kont rozłączonych, zanim to zapisywaliśmy`);
  }
  const page = await readFile(new URL("../src/app/integrations/page.tsx", import.meta.url), "utf8");
  assert.match(page, /from\("organization_connection_history"\)\.select\("provider"\)\.eq\("organization_id", context\.organizationId\)/);
});

test("link do profilu: różne zapisy dają jeden adres", () => {
  assert.equal(normalizeFacebookProfileUrl("https://www.facebook.com/anna.przyklad.906/"), "https://www.facebook.com/anna.przyklad.906");
  assert.equal(normalizeFacebookProfileUrl("m.facebook.com/Anna.Przyklad.906?ref=bookmarks"), "https://www.facebook.com/anna.przyklad.906");
  assert.equal(normalizeFacebookProfileUrl("https://facebook.com/profile.php?id=61500000000001&sk=about"), "https://www.facebook.com/profile.php?id=61500000000001");
  assert.equal(normalizeFacebookProfileUrl("https://www.facebook.com/people/Jan-Kowalski/100012345678901/"), "https://www.facebook.com/profile.php?id=100012345678901");
  assert.equal(normalizeFacebookProfileUrl("  anna.przyklad.906 "), "https://www.facebook.com/anna.przyklad.906");
});

test("link do profilu: odrzuca grupy, udostępnienia i obce strony", () => {
  for (const value of ["", "https://www.facebook.com/groups/123456", "https://www.facebook.com/share/abc123/", "https://instagram.com/maja",
    "https://evil.example/facebook.com/maja", "javascript:alert(1)", "https://www.facebook.com/", "https://www.facebook.com/watch?v=1", "x".repeat(400)]) {
    assert.equal(normalizeFacebookProfileUrl(value), "", value);
  }
});

test("przyciski prowadzą na oficjalne strony Meta", () => {
  assert.match(META_DEVELOPER_SIGNUP_URL, /^https:\/\/developers\.facebook\.com\//);
  assert.equal(META_REQUESTS_URL, "https://developers.facebook.com/requests/");
});

test("tabela zgłoszeń: zapis tylko przez serwer, odczyt dla członków firmy", async () => {
  const sql = await readFile(new URL("../supabase/migrations/0086_meta_access_requests.sql", import.meta.url), "utf8");
  assert.match(sql, /create table public\.meta_access_requests/);
  assert.match(sql, /force row level security/);
  assert.match(sql, /revoke all on public\.meta_access_requests from public, anon, authenticated/);
  assert.match(sql, /grant select on public\.meta_access_requests to authenticated/);
  assert.match(sql, /asystent_private\.is_org_member\(organization_id\)/);
  assert.match(sql, /status in \('pending', 'invited'\)/);
});

test("identyfikator do wpisania w Meta (Role → Testerzy)", () => {
  assert.equal(facebookProfileHandle("https://www.facebook.com/anna.przyklad.906"), "anna.przyklad.906");
  assert.equal(facebookProfileHandle("https://www.facebook.com/profile.php?id=61500000000001"), "61500000000001");
  assert.equal(facebookProfileHandle("https://evil.example/x"), "");
});

test("link do ról aplikacji Meta tylko z liczbowym identyfikatorem", () => {
  assert.equal(metaAppRolesUrl("1223488596671554"), "https://developers.facebook.com/apps/1223488596671554/roles/roles/");
  assert.equal(metaAppRolesUrl(""), "https://developers.facebook.com/apps/");
  assert.equal(metaAppRolesUrl("../evil"), "https://developers.facebook.com/apps/");
});

test("zgłoszenie zapisuje tylko serwer po sprawdzeniu roli i znormalizowaniu linku", async () => {
  const route = await readFile(new URL("../src/app/api/integrations/meta/access-request/route.ts", import.meta.url), "utf8");
  assert.match(route, /hasSameOrigin\(request\)/);
  assert.match(route, /getInboxActor\(\)/);
  assert.match(route, /normalizeFacebookProfileUrl\(body\?\.profileUrl\)/);
  assert.match(route, /onConflict: "organization_id"/);
  // Ten sam, już zaproszony profil zostaje zaproszony.
  assert.match(route, /existing\?\.status === "invited" && existing\.profile_url === profileUrl/);
});

test("panel administratora: tylko administrator systemu oznacza zaproszenie", async () => {
  const route = await readFile(new URL("../src/app/api/admin/meta-requests/route.ts", import.meta.url), "utf8");
  assert.match(route, /getSystemAdminActor\(\)/);
  assert.match(route, /z\.enum\(\["invite", "reopen"\]\)/);
  assert.match(route, /status: "invited", invited_at:/);
});

test("link do profilu: podpowiedź dla linku „Udostępnij”, grupy i adresu strony", () => {
  assert.match(facebookProfileUrlHint("https://www.facebook.com/share/1AbCdEf/"), /Udostępnij/);
  assert.match(facebookProfileUrlHint("https://www.facebook.com/groups/123456"), /grupy/);
  assert.match(facebookProfileUrlHint("salonewa.pl"), /strony internetowej/);
  assert.match(facebookProfileUrlHint("xyz"), /facebook\.com\/jan\.kowalski/);
  // Facebook nie pozwala, by nazwa użytkownika kończyła się końcówką domeny.
  assert.equal(normalizeFacebookProfileUrl("salonewa.pl"), "");
  assert.equal(normalizeFacebookProfileUrl("https://www.facebook.com/salonewa.com"), "");
  assert.equal(normalizeFacebookProfileUrl("anna.przyklad.906"), "https://www.facebook.com/anna.przyklad.906");
});
