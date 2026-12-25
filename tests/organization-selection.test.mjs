import test from "node:test";
import assert from "node:assert/strict";
import { resolveActiveOrganizationMembership } from "../src/lib/supabase/organization-selection.mjs";

const memberships = [
  { organization_id: "org-a", role: "owner" },
  { organization_id: "org-b", role: "member" },
];

test("a sole membership is selected without requiring an active organization cookie", () => {
  assert.deepEqual(resolveActiveOrganizationMembership([memberships[0]], undefined), {
    kind: "single", membership: memberships[0],
  });
});

test("multiple memberships require an explicit matching organization", () => {
  assert.deepEqual(resolveActiveOrganizationMembership(memberships, undefined), {
    kind: "ambiguous", memberships,
  });
  assert.deepEqual(resolveActiveOrganizationMembership(memberships, "org-b"), {
    kind: "single", membership: memberships[1],
  });
});

test("a stale or forged organization cookie cannot select a non-member organization", () => {
  assert.deepEqual(resolveActiveOrganizationMembership(memberships, "org-c"), {
    kind: "ambiguous", memberships,
  });
});

test("empty membership lists never select an organization", () => {
  assert.deepEqual(resolveActiveOrganizationMembership([], "org-a"), { kind: "none" });
});
