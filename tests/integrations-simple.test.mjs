import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { gmailAccessStage, normalizeGoogleAddress, integrationTone, googleReconnectDue, googleReconnectsWeekly } from "../src/lib/integrations/gmail-access.mjs";

const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const page = await read("src/app/integrations/page.tsx");
const gmail = await read("src/app/integrations/gmail-steps.tsx");
const ai = await read("src/app/settings/ai-provider-settings.tsx");
const migration = await read("supabase/migrations/0078_gmail_access_requests.sql");
const support = await read("src/lib/support-contact.ts");

test("Gmail goes through request → waiting → verified → connected", () => {
  assert.equal(gmailAccessStage({}), "not_requested");
  assert.equal(gmailAccessStage({ request: { status: "pending" } }), "waiting");
  assert.equal(gmailAccessStage({ request: { status: "approved" } }), "verified");
  assert.equal(gmailAccessStage({ openAccess: true }), "verified");
  assert.equal(gmailAccessStage({ request: { status: "pending" }, integrationStatus: "connected" }), "connected");
  // Kiedyś połączone konto było już zweryfikowane — wystarczy połączyć ponownie.
  assert.equal(gmailAccessStage({ integrationStatus: "reauthorization_required" }), "expired");
});

test("Gmail address is checked and normalized", () => {
  assert.equal(normalizeGoogleAddress("  Jan.Kowalski@Gmail.com "), "jan.kowalski@gmail.com");
  assert.equal(normalizeGoogleAddress("jan"), "");
  assert.equal(normalizeGoogleAddress("a b@gmail.com"), "");
});

test("integration status colors map to plain labels", () => {
  assert.deepEqual(integrationTone("connected"), { tone: "ok", label: "Połączono" });
  assert.deepEqual(integrationTone(undefined), { tone: "off", label: "Niepołączono" });
  assert.equal(integrationTone("reauthorization_required").tone, "error");
});

test("step 3 stays disabled until the account is verified", () => {
  assert.match(gmail, /Wyślij nam swój adres Gmail/);
  assert.match(gmail, /Poczekaj do 24 godzin/);
  assert.match(gmail, /Czekamy na weryfikację/);
  assert.match(gmail, /Konto zweryfikowane, możesz połączyć/);
  assert.match(gmail, /<button type="button" className="primary-button" disabled>Połącz Gmail<\/button>/);
  assert.match(gmail, /verified && canManage && available/);
  assert.match(support, /Dzień dobry, proszę o dodanie mojego konta Gmail: \$\{address \|\| "___"\} do Asystenta AI\./);
  assert.match(support, /NEXT_PUBLIC_SUPPORT_EMAIL/);
});

test("integrations screen is plain: one sentence on top, no jargon, security at the bottom", () => {
  assert.match(page, /Połącz konta w 3 kliknięciach\. Wszystko jest opcjonalne oprócz/);
  assert.doesNotMatch(page, /Tokeny są szyfrowane|migracj|OAuth\b|PGRST|IMAP/);
  assert.ok(page.indexOf("int-security") > page.indexOf("Pozostałe konta"), "Bezpieczeństwo jest na dole");
  assert.match(page, /Twoje dane są bezpieczne i zaszyfrowane/);
  assert.match(page, /Nie masz Kalendarza Google\? Nie musisz/);
});

test("Gmail requests are written only by the server and readable only by the tenant", () => {
  assert.match(migration, /enable row level security/);
  assert.match(migration, /force row level security/);
  assert.match(migration, /revoke all on public\.gmail_access_requests from public, anon, authenticated/);
  assert.match(migration, /grant select on public\.gmail_access_requests to authenticated/);
  assert.doesNotMatch(migration, /grant (insert|update|delete)[^;]*to authenticated/);
  assert.match(migration, /asystent_private\.is_org_member\(organization_id\)/);
});

test("AI connects with one button; no model choice and no key copying", () => {
  assert.ok(ai.includes('href="/api/ai/openrouter/start">Połącz AI</a>'));
  assert.ok(ai.includes("nic nie musisz wybierać"));
  assert.ok(ai.includes("Rozłącz"));
  assert.ok(ai.includes("Ustawienia zaawansowane"));
  assert.ok(ai.includes("Jak to działa?"));
  // Bez wyboru modelu i bez trybu „Dane tylko w UE”.
  for (const removed of ["Model dla każdego zadania", "Dane tylko w UE", "/api/ai/task-models", "/api/privacy", "Mistral (", "sk-or-v1"]) assert.ok(!ai.includes(removed), removed);
});

test("Google connection: users are told it must be renewed every 7 days, until the Google app is published", async () => {
  assert.equal(googleReconnectsWeekly({}), true);
  assert.equal(googleReconnectsWeekly({ GMAIL_OPEN_ACCESS: "1" }), false);
  assert.equal(googleReconnectDue("2026-12-06T19:27:54Z").toISOString(), "2026-12-13T19:27:54.000Z");
  assert.equal(googleReconnectDue(null), null);
  assert.equal(googleReconnectDue("nie data"), null);
  // Karta Gmaila: kiedy następny raz, żółte ostrzeżenie po 7 dniach, „to normalne” po wygaśnięciu.
  assert.match(gmail, /Google co 7 dni wymaga ponownego połączenia — następny raz \{reconnect\.when\}/);
  assert.match(gmail, /Minęło 7 dni od połączenia/);
  assert.match(gmail, /To normalne — Google wymaga tego co 7 dni\./);
  assert.match(gmail, /expired \|\| overdue \? "Połącz ponownie"/);
  assert.match(page, /connection_status,connected_at/);
  assert.match(page, /googleReconnectsWeekly\(process\.env\)/);
  assert.match(page, /title: "Kalendarz Google",[^\n]*state\(calendarTone\.tone, calendarTone\.label\)/);
  const inbox = await read("src/app/inbox/inbox-workspace.tsx");
  assert.match(inbox, /Google wymaga ponownego połączenia co 7 dni/);
  const help = await read("src/app/pomoc/help-content.tsx");
  assert.match(help, /Dlaczego co 7 dni muszę ponownie łączyć Gmail\?/);
  assert.match(help, /!item\.weeklyOnly \|\| weeklyGoogle/);
});
