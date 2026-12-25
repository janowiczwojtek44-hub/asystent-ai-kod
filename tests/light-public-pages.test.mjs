import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const isFile = path => stat(path).then(found => found.isFile(), () => false);

/** Plik, na który wskazuje import, albo nazwa paczki. */
async function target(from, name) {
  if (!name.startsWith("@/") && !name.startsWith(".")) return name;
  const path = name.startsWith("@/") ? join(SRC, name.slice(2)) : join(dirname(from), name);
  for (const end of ["", ".ts", ".tsx", ".mjs", "/index.ts", "/index.tsx"]) if (await isFile(path + end)) return path + end;
  return name;
}

/** Wszystko, co przeglądarka pobiera od razu z podanym plikiem. Import w środku funkcji się nie liczy, bo jest pobierany dopiero przy użyciu. */
async function downloads(start) {
  const seen = new Set(), queue = [start];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (!file.startsWith(SRC)) continue;
    for (const [, name] of (await readFile(file, "utf8")).matchAll(/^(?:import|export)\s(?!type\b)[^;]*?from "([^"]+)"/gm)) queue.push(await target(file, name));
  }
  return [...seen].map(file => file.startsWith(SRC) ? relative(SRC, file).replaceAll("\\", "/") : file);
}

test("strony dla gości nie każą telefonowi pobierać biblioteki bazy danych", async () => {
  const screens = [];
  for (const folder of ["app/landing", "app/booking", "app/oferta/[token]", "app/wizyta/[token]", "app/r/[slug]"]) for (const file of await readdir(join(SRC, folder))) {
    const path = join(SRC, folder, file);
    if (file.endsWith(".tsx") && /^"use client"/.test(await readFile(path, "utf8"))) screens.push(path);
  }
  assert.ok(screens.length >= 8, `za mało ekranów: ${screens.length}`);
  for (const screen of screens) {
    const heavy = (await downloads(screen)).filter(name => name === "lib/supabase/client.ts" || /^@supabase\/|^zod$/.test(name));
    assert.deepEqual(heavy, [], relative(SRC, screen));
  }
});
