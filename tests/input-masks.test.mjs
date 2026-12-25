import test from "node:test";
import assert from "node:assert/strict";
import { maskDate, maskPhone, maskPostalCode, maskNip, maskMoney, isValidDate, isValidNip, isValidPhone } from "../src/lib/ui/masks.mjs";

test("date mask dd.mm.rrrr", () => {
  assert.equal(maskDate("1205"), "12.05");
  assert.equal(maskDate("12052026xx"), "12.05.2026");
  assert.equal(isValidDate("31.02.2026"), false);
  assert.equal(isValidDate("29.02.2028"), true);
});

test("phone mask +48", () => {
  assert.equal(maskPhone("667015186"), "+48 667 015 186");
  assert.equal(maskPhone("+48 667-015-186"), "+48 667 015 186");
  assert.equal(maskPhone("66"), "+48 66");
  assert.equal(isValidPhone("+48 667 015 186"), true);
  assert.equal(isValidPhone("+48 667"), false);
});

test("postal code and NIP", () => {
  assert.equal(maskPostalCode("66340"), "66-340");
  assert.equal(maskNip("1234563218"), "123-456-32-18");
  assert.equal(isValidNip("123-456-32-18"), true);
  assert.equal(isValidNip("123-456-32-19"), false);
});

test("money mask groups thousands", () => {
  assert.equal(maskMoney("1250"), "1 250");
  assert.equal(maskMoney("1250,5"), "1 250,5");
  assert.equal(maskMoney("1250.509"), "1 250,50");
  assert.equal(maskMoney("abc"), "");
});
