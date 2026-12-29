import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { patchHydration, reactFile } from "../scripts/patch-next-hydration.mjs";

test("zainstalowany Next.js daje się poprawić albo ma już poprawkę", () => {
  const first = patchHydration(readFileSync(reactFile(), "utf8"));
  assert.notEqual(first.state, "unknown", "Next.js się zmienił: sprawdź, czy skrypt jest jeszcze potrzebny");
  assert.equal(patchHydration(first.code).state, "ready");
});

test("nieznany kod zostaje bez zmian", () => {
  assert.deepEqual(patchHydration("function innyReact() {}"), { state: "unknown", code: "function innyReact() {}" });
});

test("budowanie zawsze zaczyna się od poprawki", () => {
  assert.match(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).scripts.build, /^node scripts\/patch-next-hydration\.mjs && next build$/);
});
