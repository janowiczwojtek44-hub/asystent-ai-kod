import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { categoryAutoReply } from "../src/lib/inbox/categories.mjs";

test("a category that needs the owner's attention never auto-replies", () => {
  assert.equal(categoryAutoReply(true, true), false);
  assert.equal(categoryAutoReply(true, false), false);
  assert.equal(categoryAutoReply(false, true), true);
  assert.equal(categoryAutoReply(false, false), false);
});

test("settings save and the category screen use the same rule", () => {
  const route = readFileSync(new URL("../src/app/api/inbox/settings/route.ts", import.meta.url), "utf8");
  assert.match(route, /categoryAutoReply\(values\.notify_owner, values\.allow_auto_reply\)/);
  const ui = readFileSync(new URL("../src/app/inbox/settings.tsx", import.meta.url), "utf8");
  assert.match(ui, /categoryAutoReply\(category\.notify_owner, category\.allow_auto_reply\)/);
  assert.match(ui, /disabled=\{form\.notify_owner\}/);
});
