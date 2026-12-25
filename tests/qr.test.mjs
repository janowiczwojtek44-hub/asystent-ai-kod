import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { errorCorrection, qrCode } from "../src/lib/ui/qr.mjs";

test("korekcja błędów zgadza się z przykładem z normy ISO 18004", () => {
  const data = [0x10, 0x20, 0x0c, 0x56, 0x61, 0x80, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11];
  assert.deepEqual(errorCorrection(data, 10), [0xa5, 0x24, 0xd4, 0xc1, 0xed, 0x36, 0xc7, 0x87, 0x2c, 0x55]);
});

test("rozmiar rośnie z długością, a rogi mają znaczniki", () => {
  assert.deepEqual([1, 14, 15, 62, 63, 213].map(length => qrCode("a".repeat(length)).length), [21, 21, 25, 33, 37, 57]);
  const grid = qrCode("https://example.com/r/salon"), size = grid.length;
  for (const [x, y] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
    assert.deepEqual(grid[y].slice(x, x + 7), Array(7).fill(true));
    assert.deepEqual(grid[y + 1].slice(x, x + 7), [true, false, false, false, false, false, true]);
    assert.equal(grid[y + 3][x + 3], true);
  }
  assert.throws(() => qrCode("a".repeat(214)), /za długi/);
});

test("kod sprawdzony czytnikiem nie zmienia się przypadkiem", () => {
  const print = text => createHash("sha256").update(qrCode(text).map(row => row.map(Number).join("")).join("\n")).digest("hex").slice(0, 16);
  assert.deepEqual([print("https://example.com/r/salon-ania"), print("Zażółć gęślą jaźń")], ["b629f5b1cc4c6682", "96d0a04d3e343bac"]);
});
