/**
 * Mały czytnik fontów TrueType dla pdf-lib: zamienia tekst na litery i wycina z pliku tylko te użyte.
 * Ogólna biblioteka do fontów zajmowała ponad 300 KB z 3 MB, które przyjmuje darmowy serwer, bo obsługuje też pisma, których tu nie ma.
 */
const NEEDED = ["cmap", "glyf", "head", "hhea", "hmtx", "loca", "maxp"], INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu;
const padded = length => (length + 3) & ~3;

/** Suma kontrolna wymagana przez format: dodane do siebie czterobajtowe liczby. */
function checksum(view, start, length) {
  let total = 0;
  for (let at = start; at < start + length; at += 4) total = (total + view.getUint32(at)) >>> 0;
  return total;
}

/** Numery liter dla znaków z podstawowego zakresu Unicode (format 4). */
function readCharacters(view, start) {
  const found = new Map();
  for (let index = 0; index < view.getUint16(start + 2); index++) {
    const at = start + view.getUint32(start + 8 + index * 8);
    if (view.getUint16(at) !== 4) continue;
    const size = view.getUint16(at + 6), ends = at + 14, starts = ends + size + 2, deltas = starts + size, ranges = deltas + size;
    for (let part = 0; part < size; part += 2) {
      const first = view.getUint16(starts + part), last = view.getUint16(ends + part), delta = view.getUint16(deltas + part), range = view.getUint16(ranges + part);
      for (let code = first; code <= last && code < 0xffff; code++) {
        const glyph = range ? view.getUint16(ranges + part + range + (code - first) * 2) : code, id = glyph ? (glyph + delta) & 0xffff : 0;
        if (id) found.set(code, id);
      }
    }
    break;
  }
  return found;
}

/** Składa plik z gotowych tabel. */
function assemble(tables) {
  const names = Object.keys(tables).sort(), power = Math.floor(Math.log2(names.length)), start = 12 + names.length * 16;
  const file = new Uint8Array(start + names.reduce((sum, name) => sum + padded(tables[name].length), 0)), view = new DataView(file.buffer);
  let at = start, adjust = 0;
  view.setUint32(0, 0x00010000);
  [names.length, 16 << power, power, (names.length << 4) - (16 << power)].forEach((value, index) => view.setUint16(4 + index * 2, value));
  names.forEach((name, index) => {
    const record = 12 + index * 16, table = tables[name];
    file.set(table, at);
    [...name].forEach((letter, place) => { file[record + place] = letter.charCodeAt(0); });
    [checksum(view, at, padded(table.length)), at, table.length].forEach((value, place) => view.setUint32(record + 4 + place * 4, value));
    if (name === "head") adjust = at + 8;
    at += padded(table.length);
  });
  view.setUint32(adjust, (0xB1B0AFBA - checksum(view, 0, file.length)) >>> 0);
  return file;
}

export const trueType = {
  create(input) {
    const bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength), view = new DataView(input.buffer, input.byteOffset, input.byteLength), tables = {};
    for (let index = 0; index < view.getUint16(4); index++) { const at = 12 + index * 16; tables[String.fromCharCode(...bytes.subarray(at, at + 4))] = { at: view.getUint32(at + 8), length: view.getUint32(at + 12) }; }
    if (!NEEDED.every(name => tables[name])) throw new Error("To nie jest font TrueType.");
    const { glyf, head, hhea, hmtx, loca, maxp } = tables, signed = at => view.getInt16(at), copy = ({ at, length }) => bytes.slice(at, at + length);
    const long = signed(head.at + 50) === 1, metrics = view.getUint16(hhea.at + 34), characters = readCharacters(view, tables.cmap.at), glyphs = new Map();
    const offset = id => long ? view.getUint32(loca.at + id * 4) : view.getUint16(loca.at + id * 2) * 2;
    const advance = id => view.getUint16(hmtx.at + Math.min(id, metrics - 1) * 4), bearing = id => view.getUint16(hmtx.at + (id < metrics ? id * 4 + 2 : metrics * 4 + (id - metrics) * 2));
    const glyphFor = code => {
      const id = characters.get(code) || 0;
      if (!glyphs.has(id)) glyphs.set(id, { id, codePoints: [code], advanceWidth: advance(id) });
      return glyphs.get(id);
    };

    /** Nowy plik z wybranych liter. Lista rośnie w trakcie: „ą” dokłada swoje części, czyli „a” i ogonek. */
    const cut = (picked, include) => {
      const outlines = [];
      for (let index = 0; index < picked.length; index++) {
        const outline = bytes.slice(glyf.at + offset(picked[index]), glyf.at + offset(picked[index] + 1)), part = new DataView(outline.buffer);
        outlines.push(outline);
        if (!outline.length || part.getInt16(0) >= 0) continue;
        for (let at = 10, flags = 0x20; flags & 0x20;) {
          flags = part.getUint16(at);
          part.setUint16(at + 2, include(part.getUint16(at + 2)));
          at += 4 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0);
        }
      }
      const count = picked.length, made = { glyf: new Uint8Array(outlines.reduce((sum, outline) => sum + padded(outline.length), 0)), head: copy(head), hhea: copy(hhea), hmtx: new Uint8Array(count * 4), loca: new Uint8Array(count * 4 + 4), maxp: copy(maxp) };
      const [headView, hheaView, hmtxView, locaView, maxpView] = [made.head, made.hhea, made.hmtx, made.loca, made.maxp].map(table => new DataView(table.buffer));
      let at = 0;
      outlines.forEach((outline, index) => {
        made.glyf.set(outline, at); locaView.setUint32(index * 4, at); at += padded(outline.length);
        hmtxView.setUint16(index * 4, advance(picked[index])); hmtxView.setUint16(index * 4 + 2, bearing(picked[index]));
      });
      locaView.setUint32(count * 4, at);
      headView.setUint32(8, 0); headView.setInt16(50, 1); hheaView.setUint16(34, count); maxpView.setUint16(4, count);
      // Wskazówki do rysowania liter na ekranie, jeśli font je ma.
      for (const name of ["cvt ", "fpgm", "prep"]) if (tables[name]) made[name] = copy(tables[name]);
      return assemble(made);
    };

    return {
      unitsPerEm: view.getUint16(head.at + 18), ascent: signed(hhea.at + 4), descent: signed(hhea.at + 6), italicAngle: 0,
      bbox: { minX: signed(head.at + 36), minY: signed(head.at + 38), maxX: signed(head.at + 40), maxY: signed(head.at + 42) },
      capHeight: tables["OS/2"] ? signed(tables["OS/2"].at + 88) : 0, xHeight: tables["OS/2"] ? signed(tables["OS/2"].at + 86) : 0,
      post: { isFixedPitch: false }, head: { macStyle: { italic: false } },
      characterSet: [...characters.keys()], glyphForCodePoint: glyphFor,
      layout: text => ({ glyphs: Array.from(text.replace(INVISIBLE, ""), char => glyphFor(char.codePointAt(0))) }),
      createSubset() {
        const picked = [], places = new Map();
        const include = id => { if (!places.has(id)) { places.set(id, picked.length); picked.push(id); } return places.get(id); };
        include(0);
        const stream = { on(event, done) { if (event === "data") done(cut(picked, include)); else if (event === "end") done(); return stream; } };
        return { includeGlyph: glyph => include(glyph.id), encodeStream: () => stream };
      },
    };
  },
};
