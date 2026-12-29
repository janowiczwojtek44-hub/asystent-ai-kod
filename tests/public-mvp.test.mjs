import test from "node:test";
import assert from "node:assert/strict";
import { arePublicConnectorsEnabled } from "../src/lib/release/public-mvp.mjs";

test("public connectors remain disabled unless the server flag is explicitly true", () => {
  assert.equal(arePublicConnectorsEnabled({}), false);
  assert.equal(arePublicConnectorsEnabled({ PUBLIC_MVP_CONNECTORS_ENABLED: "false" }), false);
  assert.equal(arePublicConnectorsEnabled({ PUBLIC_MVP_CONNECTORS_ENABLED: "1" }), false);
  assert.equal(arePublicConnectorsEnabled({ PUBLIC_MVP_CONNECTORS_ENABLED: "true" }), true);
});
