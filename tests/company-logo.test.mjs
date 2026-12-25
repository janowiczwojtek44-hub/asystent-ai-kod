import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { imageKind, logoFile, logoHref, logoLayout } from "../src/lib/company/logo.mjs";

const id = "3f2c1a90-5b7d-4e21-9c3a-0a1b2c3d4e5f", organization = "1e8660af-4e69-4229-80cb-b3d6ab2ebe85";
/** Obrazek w pamięci: funkcja mówi, jaki kolor ma punkt. */
function picture(width, height, at) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(at(x, y), (y * width + x) * 4);
  return { data, width, height };
}
const CLEAR = [0, 0, 0, 0];

test("adres logo: wgrany plik podajemy sami, starszy link zostaje, reszta odpada", () => {
  assert.equal(logoHref(`${organization}/logo-${id}.jpg`, "https://stara.pl/logo.png"), `/logo/${id}.jpg`);
  assert.equal(logoHref(null, "https://stara.pl/logo.png"), "https://stara.pl/logo.png");
  for (const link of ["http://stara.pl/logo.png", "javascript:alert(1)", "data:image/png;base64,AA", "", null, undefined]) assert.equal(logoHref("", link), "");
  assert.equal(logoHref(`${organization}/${id}.jpg`, ""), "", "zwykłe zdjęcie z galerii nie jest logo");
});

test("publicznie da się pobrać tylko plik o nazwie nadanej przez aplikację", () => {
  assert.deepEqual(logoFile(`${id}.png`), { name: `logo-${id}.png`, type: "image/png" });
  assert.deepEqual(logoFile(`${id}.jpg`), { name: `logo-${id}.jpg`, type: "image/jpeg" });
  for (const bad of [`${id}.svg`, `${id}`, `../${id}.png`, `%${id}.png`, `${id}.png.exe`, "a%b.png", ""]) assert.equal(logoFile(bad), null, bad);
});

test("rodzaj pliku poznajemy po zawartości, a nie po nazwie", () => {
  assert.equal(imageKind(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0)), "png");
  assert.equal(imageKind(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0)), "jpg");
  assert.equal(imageKind(new TextEncoder().encode("<svg onload=alert(1)>")), null);
  assert.equal(imageKind(new Uint8Array()), null);
});

test("przezroczyste logo: ucinamy puste brzegi, ciemne kładziemy na białym, jasne na ciemnym", () => {
  const mark = colour => picture(100, 100, (x, y) => x >= 20 && x < 80 && y >= 40 && y < 60 ? colour : CLEAR);
  assert.deepEqual(logoLayout(mark([20, 30, 40, 255])), { box: { x: 20, y: 40, width: 60, height: 20 }, background: "#ffffff", square: false });
  assert.deepEqual(logoLayout(mark([255, 255, 255, 255])), { box: { x: 20, y: 40, width: 60, height: 20 }, background: "#141417", square: true });
});

test("zwykłe zdjęcie logo zostaje bez zmian, a pusty obrazek jest błędem", () => {
  assert.deepEqual(logoLayout(picture(40, 20, () => [255, 255, 255, 255])), { box: { x: 0, y: 0, width: 40, height: 20 }, background: "", square: false });
  assert.equal(logoLayout(picture(10, 10, () => CLEAR)), null);
});

test("baza przyjmuje tylko plik z folderu tej samej firmy, a adres publiczny sprawdza, czy logo jest aktualne", async () => {
  const sql = await readFile(new URL("../supabase/migrations/0092_visits_and_online_booking.sql", import.meta.url), "utf8");
  assert.match(sql, /business_profiles_logo_path_check/);
  assert.match(sql, /starts_with\(logo_path,\s*organization_id::text \|\| '\/logo-'\)/);
  const route = await readFile(new URL("../src/app/logo/[file]/route.ts", import.meta.url), "utf8");
  assert.match(route, /logoFile\(/);
  assert.match(route, /like\("logo_path"/);
  const api = await readFile(new URL("../src/app/api/company/logo/route.ts", import.meta.url), "utf8");
  assert.equal(api.match(/hasSameOrigin\(request\)/g).length, 2);
  assert.match(api, /\["owner", "admin"\]\.includes/);
});
