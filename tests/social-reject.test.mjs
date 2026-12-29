import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { GOOGLE_APP_PASSWORDS_URL, GOOGLE_TWO_STEP_URL } from "../src/lib/integrations/mailbox.mjs";

const read = path => readFile(new URL(`../src/${path}`, import.meta.url), "utf8");

test("odrzucony post nie wraca na listę postów", async () => {
  const [route, screen] = await Promise.all([read("app/api/social/posts/route.ts"), read("app/social/posts-workspace.tsx")]);
  assert.match(route, /list\(\)\.neq\("status", "rejected"\)/);
  assert.match(route, /list\(\)\.eq\("status", "rejected"\)/);
  assert.match(screen, /setPosts\(current => current\.filter\(item => item\.id !== post\.id\)\)/);
  assert.match(screen, /actionLabel: "Cofnij"/);
});

test("strony Google otwierają się z wyborem konta, a weryfikacja dwuetapowa jest pierwszym krokiem", async () => {
  for (const [link, page] of [[GOOGLE_APP_PASSWORDS_URL, "https://myaccount.google.com/apppasswords"], [GOOGLE_TWO_STEP_URL, "https://myaccount.google.com/signinoptions/two-step-verification"]]) {
    const url = new URL(link);
    assert.equal(url.origin + url.pathname, "https://accounts.google.com/AccountChooser");
    assert.equal(url.searchParams.get("continue"), page);
  }
  const steps = await read("app/integrations/gmail-password.tsx");
  assert.ok(steps.indexOf("<h4>Włącz weryfikację dwuetapową</h4>") < steps.indexOf("<h4>Utwórz hasło aplikacji</h4>"));
  assert.ok(steps.indexOf("<h4>Utwórz hasło aplikacji</h4>") < steps.indexOf("<h4>Wklej je i połącz</h4>"));
});
