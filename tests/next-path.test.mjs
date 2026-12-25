import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loginAddress, needsAccount, safeNext, SCREENS } from "../src/lib/auth/next-path.mjs";

test("po zalogowaniu wracamy tylko na ekrany aplikacji", () => {
  for (const good of ["/calendar", "/calendar?wizyta=5f0c&dzien=2026-12-22", "/quotes/1b2c", "/inbox?case=1", "/admin/users"]) assert.equal(safeNext(good), good);
  for (const bad of [undefined, null, "", "calendar", "//zly.example/calendar", "/\\zly.example", "https://zly.example/calendar", "/api/visits", "/auth/signout", "/r/salon-ania", "/calendar/../api/visits", "/calendar\n", "/calendarium", "/", `/calendar?${"a".repeat(600)}`]) assert.equal(safeNext(bad), "", String(bad));
});

test("ekrany z kontem i strony otwarte są rozdzielone", () => {
  for (const path of ["/inbox", "/clients", "/onboarding", "/plakat", "/statistics"]) assert.equal(needsAccount(path), true, path);
  for (const path of ["/", "/r/salon", "/wizyta/abc", "/oferta/abc", "/dla/fryzjer", "/regulamin", "/api/visits", "/maintenance"]) assert.equal(needsAccount(path), false, path);
  assert.equal(loginAddress("/calendar", "?dzien=2026-12-22"), "/?auth=login&next=%2Fcalendar%3Fdzien%3D2026-12-22");
});

test("middleware odsyła do logowania z adresem powrotu, a strona główna go sprawdza", async () => {
  const [middleware, page] = await Promise.all(["../src/middleware.ts", "../src/app/page.tsx"].map(path => readFile(new URL(path, import.meta.url), "utf8")));
  assert.match(middleware, /loginAddress\(/);
  // Next.js czyta tylko `src/middleware.ts` i tylko dosłowną listę adresów, więc musi się zgadzać z listą ekranów.
  assert.deepEqual([...middleware.matchAll(/"(\/[a-z]+)\/:path\*"/g)].map(match => match[1]), SCREENS);
  assert.match(page, /safeNext\(/);
});
