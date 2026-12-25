import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { inflateSync } from "node:zlib";
import { PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { buildQuotePdf, wrap } from "../src/lib/quotes/pdf.mjs";

test("renders an A4 offer PDF with Polish characters", async () => {
  const fonts = {
    regular: await readFile(new URL("../public/fonts/NotoSans-Regular.ttf", import.meta.url)),
    bold: await readFile(new URL("../public/fonts/NotoSans-Bold.ttf", import.meta.url)),
  };
  const bytes = await buildQuotePdf({
    quote: { number: "OF/2026/0001", service_name: "Mycie okien", customer_name: "Żaneta Łęcka", lines: [{ label: "Mycie okien (12 m2 × 12,00 zł)", amountGr: 14400 }, { label: "Dojazd ponad 20 km — ąęśćźżółń", amountGr: 1500 }],
      net_gr: 15900, vat_gr: 3657, gross_gr: 19557, vat_bp: 2300, valid_until: "2026-12-16T12:00:00Z", created_at: "2026-12-02T12:00:00Z" },
    company: { name: "Firma Sprzątająca Ćma", address: "ul. Długa 1, 66-340 Przytoczna", phone: "+48 600 700 800", email: "biuro@example.pl", taxId: "123-456-32-18" },
    settings: { paymentTerms: "Przelew 7 dni." }, fonts,
  });
  assert.ok(bytes.length > 2000);
  assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), "%PDF-");
  // Subsetting keeps the file small even with two embedded fonts.
  assert.ok(bytes.length < 120_000, `pdf too large: ${bytes.length}`);
});

/** Fonty zapisane w PDF: rozpakowane pliki TrueType. */
async function embeddedFonts(bytes) {
  const pdf = await PDFDocument.load(bytes), fonts = [];
  for (const [, object] of pdf.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue;
    let data; try { data = inflateSync(object.contents); } catch { continue; }
    if (data.length > 12 && (data.readUInt32BE(0) === 0x00010000 || data.toString("latin1", 0, 4) === "true")) fonts.push(data);
  }
  return fonts;
}

test("every letter in the PDF points at its own outline", async () => {
  const fonts = {
    regular: await readFile(new URL("../public/fonts/NotoSans-Regular.ttf", import.meta.url)),
    bold: await readFile(new URL("../public/fonts/NotoSans-Bold.ttf", import.meta.url)),
  };
  const alphabet = "AĄBCĆDEĘFGHIJKLŁMNŃOÓPQRSŚTUVWXYZŹŻ aąbcćdeęfghijklłmnńoópqrsśtuvwxyzźż 0123456789 ,.:;()/+-–—×²% „”";
  const embedded = await embeddedFonts(await buildQuotePdf({
    quote: { number: alphabet, service_name: alphabet, customer_name: alphabet, lines: [{ label: alphabet, amountGr: 14400 }], net_gr: 14400, vat_gr: 3312, gross_gr: 17712, vat_bp: 2300, valid_until: null, created_at: "2026-12-02T12:00:00Z" },
    company: { name: alphabet, address: alphabet }, fonts,
  }));
  assert.equal(embedded.length, 2);
  for (const font of embedded) {
    const tables = {};
    for (let index = 0; index < font.readUInt16BE(4); index++) { const at = 12 + index * 16; tables[font.toString("latin1", at, at + 4)] = { start: font.readUInt32BE(at + 8), length: font.readUInt32BE(at + 12) }; }
    const long = font.readInt16BE(tables.head.start + 50) === 1, count = font.readUInt16BE(tables.maxp.start + 4);
    const offset = glyph => long ? font.readUInt32BE(tables.loca.start + glyph * 4) : font.readUInt16BE(tables.loca.start + glyph * 2) * 2;
    assert.ok(count > 90, `${count} glyphs`);
    assert.equal(offset(count), tables.glyf.length, "adresy liter rozjechały się z ich kształtami");
    for (let glyph = 0; glyph < count; glyph++) {
      if (offset(glyph) === offset(glyph + 1)) continue; // spacja nie ma kształtu
      const at = tables.glyf.start + offset(glyph), contours = font.readInt16BE(at);
      assert.ok(contours >= -1 && contours < 60, `glyph ${glyph}: ${contours} contours`);
      assert.ok(font.readInt16BE(at + 2) <= font.readInt16BE(at + 6) && font.readInt16BE(at + 4) <= font.readInt16BE(at + 8), `glyph ${glyph}: bounding box`);
    }
  }
});

test("a long offer moves to the next page and only a waiting offer links to its page", async () => {
  const fonts = {
    regular: await readFile(new URL("../public/fonts/NotoSans-Regular.ttf", import.meta.url)),
    bold: await readFile(new URL("../public/fonts/NotoSans-Bold.ttf", import.meta.url)),
  };
  const build = async (count, link) => PDFDocument.load(await buildQuotePdf({
    quote: { number: "OF/2026/0002", service_name: "Remont ✨", customer_name: "Jan 😀", lines: Array.from({ length: count }, (_, index) => ({ label: `Pozycja ${index + 1}`, amountGr: 100 })), net_gr: 100, vat_gr: 23, gross_gr: 123, vat_bp: 2300, valid_until: null, created_at: "2026-12-02T12:00:00Z", notes: "Dziękujemy 🙌" },
    company: { name: "Firma" }, fonts, link,
  }));
  const links = pdf => pdf.getPages().flatMap(page => page.node.Annots()?.asArray() || []).map(ref => pdf.context.lookup(ref).lookup(PDFName.of("A")).lookup(PDFName.of("URI")).decodeText());
  const short = await build(2, "https://example.com/oferta/abc"), long = await build(60, "");
  assert.equal(short.getPageCount(), 1);
  assert.deepEqual(links(short), ["https://example.com/oferta/abc"]);
  assert.ok(long.getPageCount() > 1);
  assert.deepEqual(links(long), []);
});

test("a one-letter word never hangs at the end of a line", () => {
  const font = { widthOfTextAtSize: text => text.length };
  assert.deepEqual(wrap("Malowanie mieszkania z przygotowaniem ścian", font, 1, 23).map(line => line.replaceAll("\u00a0", " ")), ["Malowanie mieszkania", "z przygotowaniem ścian"]);
  assert.deepEqual(wrap("Pierwsza uwaga.\nDruga", font, 1, 40), ["Pierwsza uwaga.", "Druga"]);
});
