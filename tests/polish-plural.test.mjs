import test from "node:test";
import assert from "node:assert/strict";
import { pluralPl } from "../src/lib/plural-pl.mjs";

const draft = ["szkic", "szkice", "szkiców"];

test("Polish plural picks one / few / many forms", () => {
  assert.equal(pluralPl(1, draft), "szkic");
  assert.equal(pluralPl(2, draft), "szkice");
  assert.equal(pluralPl(4, draft), "szkice");
  assert.equal(pluralPl(5, draft), "szkiców");
  assert.equal(pluralPl(12, draft), "szkiców");
  assert.equal(pluralPl(22, draft), "szkice");
  assert.equal(pluralPl(0, draft), "szkiców");
});
