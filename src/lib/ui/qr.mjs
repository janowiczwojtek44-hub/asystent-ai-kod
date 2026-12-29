// Kod QR bez zewnętrznych bibliotek: tekst jako bajty, wersje 1–10, korekcja M (15% kodu może być zabrudzone).
// Według ISO/IEC 18004. Zwraca kwadratową tablicę true/false (true = ciemny punkt).
const ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26], BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];

/** Liczba bitów na dane i korekcję w danej wersji. */
function rawBits(version) {
  let bits = (16 * version + 128) * version + 64;
  if (version >= 2) { const marks = Math.floor(version / 7) + 2; bits -= (25 * marks - 10) * marks - 55; if (version >= 7) bits -= 36; }
  return bits;
}
const dataBytes = version => Math.floor(rawBits(version) / 8) - ECC[version] * BLOCKS[version];

/** Mnożenie w ciele Galois GF(2^8) z wielomianem 0x11D. */
function multiply(left, right) {
  let result = 0;
  for (let bit = 7; bit >= 0; bit--) { result = (result << 1) ^ ((result >>> 7) * 0x11d); result ^= ((right >>> bit) & 1) * left; }
  return result;
}
function divisor(degree) {
  const poly = [...Array(degree - 1).fill(0), 1];
  let root = 1;
  for (let step = 0; step < degree; step++) {
    for (let index = 0; index < degree; index++) poly[index] = multiply(poly[index], root) ^ (poly[index + 1] ?? 0);
    root = multiply(root, 2);
  }
  return poly;
}
/** Bajty korekcji Reeda-Solomona. */
export function errorCorrection(data, degree) {
  const poly = divisor(degree), result = Array(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ result.shift();
    result.push(0);
    poly.forEach((value, index) => { result[index] ^= multiply(value, factor); });
  }
  return result;
}

/** Bajty z treścią, wypełnieniem i korekcją, przeplecione między blokami. */
function codewords(bytes, version) {
  const capacity = dataBytes(version), bits = [];
  const push = (value, length) => { for (let index = length - 1; index >= 0; index--) bits.push((value >>> index) & 1); };
  push(4, 4); push(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) push(byte, 8);
  push(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let index = 0; index < bits.length; index += 8) data.push(parseInt(bits.slice(index, index + 8).join(""), 2));
  for (let pad = 0xec; data.length < capacity; pad ^= 0xec ^ 0x11) data.push(pad);
  const count = BLOCKS[version], total = Math.floor(rawBits(version) / 8), short = count - (total % count), size = Math.floor(total / count) - ECC[version];
  const blocks = [];
  for (let index = 0, at = 0; index < count; index++) { const length = size + (index < short ? 0 : 1), part = data.slice(at, at + length); at += length; blocks.push({ part, ecc: errorCorrection(part, ECC[version]) }); }
  const result = [];
  for (let index = 0; index <= size; index++) for (const block of blocks) if (index < block.part.length) result.push(block.part[index]);
  for (let index = 0; index < ECC[version]; index++) for (const block of blocks) result.push(block.ecc[index]);
  return result;
}

const MASKS = [(x, y) => (x + y) % 2, (_x, y) => y % 2, x => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2, (x, y) => ((x * y) % 2) + ((x * y) % 3), (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2];

/** Im mniej kar, tym łatwiej telefonowi odczytać kod: długie paski, kwadraty 2×2, wzory podobne do rogów i przewaga jednego koloru. */
function penalty(grid) {
  const size = grid.length, lines = [...grid, ...grid.map((_, x) => grid.map(row => row[x]))];
  let score = 0, dark = 0;
  for (const line of lines) {
    let run = 1;
    for (let index = 1; index <= size; index++) { if (index < size && line[index] === line[index - 1]) run++; else { if (run >= 5) score += run - 2; run = 1; } }
    const text = line.map(value => value ? "1" : "0").join("");
    for (const pattern of ["10111010000", "00001011101"]) for (let at = text.indexOf(pattern); at >= 0; at = text.indexOf(pattern, at + 1)) score += 40;
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (grid[y][x]) dark++;
    if (x && y && grid[y][x] === grid[y - 1][x] && grid[y][x] === grid[y][x - 1] && grid[y][x] === grid[y - 1][x - 1]) score += 3;
  }
  return score + Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
}

export function qrCode(text) {
  const bytes = [...new TextEncoder().encode(String(text))];
  const version = ECC.findIndex((_, index) => index > 0 && bytes.length + (index < 10 ? 2 : 3) <= dataBytes(index));
  if (version < 1) throw new Error("Tekst jest za długi na kod QR.");
  const size = version * 4 + 17, grid = Array.from({ length: size }, () => Array(size).fill(false)), fixed = Array.from({ length: size }, () => Array(size).fill(false));
  const set = (x, y, dark) => { grid[y][x] = Boolean(dark); fixed[y][x] = true; };

  for (let index = 0; index < size; index++) { set(6, index, index % 2 === 0); set(index, 6, index % 2 === 0); }
  for (const [centerX, centerY] of [[3, 3], [size - 4, 3], [3, size - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
    const x = centerX + dx, y = centerY + dy, distance = Math.max(Math.abs(dx), Math.abs(dy));
    if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, distance !== 2 && distance !== 4);
  }
  if (version > 1) {
    const marks = Math.floor(version / 7) + 2, step = Math.ceil((version * 4 + 4) / (marks * 2 - 2)) * 2, places = [6];
    for (let at = size - 7; places.length < marks; at -= step) places.splice(1, 0, at);
    places.forEach((cy, row) => places.forEach((cx, column) => {
      if ((row === 0 && column === 0) || (row === 0 && column === marks - 1) || (row === marks - 1 && column === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));
  }
  const format = mask => {
    let rest = mask; // poziom M ma w kodzie formatu bity 00
    for (let index = 0; index < 10; index++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
    const bits = ((mask << 10) | rest) ^ 0x5412, bit = index => (bits >>> index) & 1;
    for (let index = 0; index <= 5; index++) set(8, index, bit(index));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let index = 9; index < 15; index++) set(14 - index, 8, bit(index));
    for (let index = 0; index < 8; index++) set(size - 1 - index, 8, bit(index));
    for (let index = 8; index < 15; index++) set(8, size - 15 + index, bit(index));
    set(8, size - 8, 1);
  };
  format(0);
  if (version >= 7) {
    let rest = version;
    for (let index = 0; index < 12; index++) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25);
    const bits = (version << 12) | rest;
    for (let index = 0; index < 18; index++) { const near = size - 11 + (index % 3), far = Math.floor(index / 3), dark = (bits >>> index) & 1; set(near, far, dark); set(far, near, dark); }
  }

  const stream = codewords(bytes, version).flatMap(byte => Array.from({ length: 8 }, (_, index) => (byte >>> (7 - index)) & 1));
  let next = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) for (const x of [right, right - 1]) {
      const y = ((right + 1) & 2) === 0 ? size - 1 - step : step;
      if (!fixed[y][x]) grid[y][x] = Boolean(stream[next++]);
    }
  }

  const free = fixed.map(row => row.map(value => !value));
  const masked = mask => { format(mask); return grid.map((row, y) => row.map((value, x) => free[y][x] ? value !== (MASKS[mask](x, y) === 0) : value)); };
  return MASKS.map((_, mask) => masked(mask)).map(result => ({ result, score: penalty(result) })).reduce((best, item) => item.score < best.score ? item : best).result;
}

/** Ten sam kod jako kształt SVG z białym marginesem 4 punktów: na ekran i do PDF. */
export function qrPath(text) {
  const grid = qrCode(text);
  const path = grid.flatMap((row, y) => {
    const runs = [];
    for (let x = 0; x < row.length; x++) if (row[x] && !row[x - 1]) { let end = x; while (row[end + 1]) end++; runs.push(`M${x + 4} ${y + 4}h${end - x + 1}v1h-${end - x + 1}z`); }
    return runs;
  }).join("");
  return { size: grid.length + 8, path };
}
