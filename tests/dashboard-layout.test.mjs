import test from "node:test";
import assert from "node:assert/strict";
import { defaultDashboardWidgets, normalizeDashboardWidgets } from "../src/lib/dashboard-layout.mjs";

test("uses the default dashboard when no saved layout exists", () => {
  assert.deepEqual(normalizeDashboardWidgets(undefined), defaultDashboardWidgets);
});

test("preserves user order and removes duplicate widget IDs", () => {
  assert.deepEqual(normalizeDashboardWidgets(["posts", "messages", "posts"]), ["posts", "messages"]);
});

test("ignores unknown IDs and non-string values", () => {
  assert.deepEqual(normalizeDashboardWidgets(["posts", "admin", null, 4]), ["posts"]);
});

test("allows an intentionally empty dashboard", () => {
  assert.deepEqual(normalizeDashboardWidgets([]), []);
});
