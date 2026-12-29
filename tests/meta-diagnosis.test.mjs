import test from "node:test";
import assert from "node:assert/strict";
import { diagnoseInstagram, INSTAGRAM_PERMISSIONS } from "../src/lib/integrations/meta-diagnosis.mjs";

const page = (name, instagramUsername = null) => ({ name, instagramUsername });

test("without instagram_basic the missing account is a permission problem", () => {
  const result = diagnoseInstagram(["pages_show_list", "pages_manage_posts"], [page("Salon")]);
  assert.equal(result.verdict, "missing_permissions");
  assert.deepEqual(result.missingPermissions, INSTAGRAM_PERMISSIONS);
});

test("with permissions but no linked account the page must be linked to Instagram", () => {
  assert.equal(diagnoseInstagram(INSTAGRAM_PERMISSIONS, [page("Salon")]).verdict, "not_linked");
});

test("linked account with every permission is ok, partial permissions are reported", () => {
  assert.equal(diagnoseInstagram(INSTAGRAM_PERMISSIONS, [page("Salon", "salon.ania")]).verdict, "ok");
  const partial = diagnoseInstagram(["instagram_basic"], [page("Salon", "salon.ania")]);
  assert.equal(partial.verdict, "partial_permissions");
  assert.deepEqual(partial.missingPermissions, ["instagram_manage_messages", "instagram_manage_comments", "instagram_content_publish"]);
});

test("no pages at all", () => {
  assert.equal(diagnoseInstagram(INSTAGRAM_PERMISSIONS, []).verdict, "no_pages");
});
