import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { trueType } from "../src/lib/quotes/truetype.mjs";

const files = await Promise.all(["Regular", "Bold"].map(name => readFile(new URL(`../public/fonts/NotoSans-${name}.ttf`, import.meta.url))));
const ALPHABET = "AĄBCĆDEĘFGHIJKLŁMNŃOÓPQRSŚTUVWXYZŹŻaąbcćdeęfghijklłmnńoópqrsśtuvwxyzźż0123456789,.:;()/+-–—×²%„”€";
/** Tabele i kształty liter prosto z pliku, niezależnie od testowanego kodu. */
function read(font) {
  const tables = {};
  for (let index = 0; index < font.readUInt16BE(4); index++) { const at = 12 + index * 16; tables[font.toString("latin1", at, at + 4)] = { start: font.readUInt32BE(at + 8), length: font.readUInt32BE(at + 12), sum: font.readUInt32BE(at + 4) }; }
  const long = font.readInt16BE(tables.head.start + 50) === 1, metrics = font.readUInt16BE(tables.hhea.start + 34);
  const offset = glyph => long ? font.readUInt32BE(tables.loca.start + glyph * 4) : font.readUInt16BE(tables.loca.start + glyph * 2) * 2;
  return { font, tables, count: font.readUInt16BE(tables.maxp.start + 4), outline: glyph => font.subarray(tables.glyf.start + offset(glyph), tables.glyf.start + offset(glyph + 1)), offset, advance: glyph => font.readUInt16BE(tables.hmtx.start + Math.min(glyph, metrics - 1) * 4) };
}
/** Litera rozłożona na proste kształty. Litery złożone („ą” to „a” i ogonek) wskazują inne numerem, a numery w wycinku są nowe. */
function shape(source, glyph) {
  const outline = source.outline(glyph);
  if (!outline.length || outline.readInt16BE(0) >= 0) return outline.toString("hex").replace(/(00)+$/, "");
  const parts = []; let at = 10, flags;
  do {
    flags = outline.readUInt16BE(at);
    const size = 4 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0);
    parts.push([flags, outline.toString("hex", at + 4, at + size), shape(source, outline.readUInt16BE(at + 2))]); at += size;
  } while (flags & 0x20);
  return JSON.stringify(parts);
}
const encode = subset => new Promise((resolve, reject) => { const parts = []; subset.encodeStream().on("data", bytes => parts.push(bytes)).on("end", () => resolve(Buffer.concat(parts))).on("error", reject); });

test("wycięte litery mają te same kształty i szerokości co w pełnym foncie", async () => {
  for (const file of files) {
    const font = trueType.create(file), subset = font.createSubset(), { glyphs } = font.layout(ALPHABET), places = glyphs.map(glyph => subset.includeGlyph(glyph));
    assert.equal(glyphs.length, ALPHABET.length);
    assert.ok(glyphs.every(glyph => glyph.id > 0), "font zna każdą z tych liter");
    const whole = read(file), cut = read(await encode(subset));
    glyphs.forEach((glyph, index) => {
      assert.equal(shape(cut, places[index]), shape(whole, glyph.id), `kształt „${ALPHABET[index]}”`);
      assert.equal(cut.advance(places[index]), whole.advance(glyph.id), `szerokość „${ALPHABET[index]}”`);
      assert.equal(glyph.advanceWidth, whole.advance(glyph.id));
      assert.deepEqual(glyph.codePoints, [ALPHABET.codePointAt(index)]);
    });
    assert.ok(cut.font.length < file.length / 8, `wycinek ma ${cut.font.length} bajtów`);
    assert.equal(cut.offset(cut.count), cut.tables.glyf.length);
  }
});

test("wycinek jest poprawnym plikiem TrueType", async () => {
  const font = trueType.create(files[0]), subset = font.createSubset();
  for (const glyph of font.layout("Żółć").glyphs) subset.includeGlyph(glyph);
  const { font: file, tables } = read(await encode(subset)), names = Object.keys(tables);
  assert.deepEqual(names, [...names].sort(), "tabele idą po kolei");
  for (const name of ["glyf", "head", "hhea", "hmtx", "loca", "maxp"]) assert.ok(tables[name], name);
  const sum = (start, length) => { let total = 0; for (let at = start; at < start + length; at += 4) total = (total + (file.length - at >= 4 ? file.readUInt32BE(at) : 0)) >>> 0; return total; };
  for (const [name, table] of Object.entries(tables)) {
    assert.equal(table.start % 4, 0, `${name} zaczyna się od pełnego słowa`);
    if (name !== "head") assert.equal(sum(table.start, table.length), table.sum, `suma kontrolna ${name}`);
  }
  assert.equal(sum(0, file.length), 0xB1B0AFBA, "suma całego pliku");
});

test("nietypowy tekst od klienta nie psuje oferty", () => {
  const font = trueType.create(files[0]);
  assert.equal(font.layout("a\u200bb\u00ad\ufe0f").glyphs.length, 2, "znaki niewidoczne znikają");
  assert.deepEqual(font.layout("✨😀").glyphs.map(glyph => glyph.id), [0, 0], "nieznany znak to pusta ramka");
  assert.equal(font.createSubset().includeGlyph(font.layout("😀").glyphs[0]), 0);
  assert.deepEqual(font.layout("").glyphs, []);
});

test("plik, który nie jest fontem TrueType, daje jasny błąd", () => {
  assert.throws(() => trueType.create(new Uint8Array(64)), /TrueType/);
});
