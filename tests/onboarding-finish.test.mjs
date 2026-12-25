import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const wizard = await readFile(new URL("../src/app/onboarding/wizard.tsx", import.meta.url), "utf8");

// router.refresh() right after router.replace("/") re-requests /onboarding,
// whose server redirect races the client navigation and leaves the owner stuck
// on the summary step. A full navigation loads the dashboard with fresh data.
test("finishing onboarding performs one full navigation to the dashboard", () => {
  assert.doesNotMatch(wizard, /router\.replace\("\/"\);\s*router\.refresh\(\)/);
  assert.match(wizard, /window\.location\.assign\("\/"\)/);
});
