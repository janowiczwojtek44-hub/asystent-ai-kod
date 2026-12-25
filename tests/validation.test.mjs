import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { z } from "zod";
import "./helpers-alias.mjs";

const { firstIssue } = await import("@/lib/validation");
const { clientInput } = await import("@/lib/booking/input");

test("kartę klienta bez telefonu, e-maila albo jednego i drugiego da się zapisać", () => {
  // Karta wysyła dane tak, jak przyszły z bazy, czyli z null w pustych polach.
  const card = { name: "Adam Szpak", phone: null, email: null, address: "", notes: "", details: {}, remindersOff: true };
  const saved = clientInput.safeParse(card);
  assert.ok(saved.success, saved.success ? "" : saved.error.issues[0].message);
  assert.deepEqual([saved.data.phone, saved.data.email, saved.data.remindersOff], [null, null, true]);
  assert.equal(clientInput.parse({ name: "Ewa" }).phone, null);
  assert.equal(clientInput.parse({ ...card, phone: "600 100 200" }).phone, "+48600100200");
  assert.ok(!clientInput.safeParse({ ...card, phone: "123" }).success, "błędny numer dalej jest błędem");
});

test("użytkownik widzi tylko polskie opisy błędów", () => {
  const schema = z.object({ name: z.string().min(1, "Podaj nazwę."), count: z.number().min(2), mail: z.string().email(), kind: z.enum(["a", "b"]) });
  const issue = (value, fallback) => firstIssue(schema.safeParse(value).error, fallback);
  assert.equal(issue({ name: 5, count: 1, mail: "x", kind: "c" }), "Sprawdź wpisane dane.");
  assert.equal(issue(null, "Sprawdź dane oferty."), "Sprawdź dane oferty.");
  assert.equal(issue({ name: "", count: "dwa", mail: "x", kind: "c" }), "Podaj nazwę.", "nasz opis ma pierwszeństwo przed technicznym");
});

test("żadna trasa nie pokazuje surowego opisu z biblioteki", async () => {
  const files = (await readdir(new URL("../src", import.meta.url), { recursive: true })).filter(file => /\.tsx?$/.test(file) && !file.endsWith("validation.ts"));
  for (const file of files) assert.doesNotMatch(await readFile(new URL(`../src/${file.replaceAll("\\", "/")}`, import.meta.url), "utf8"), /issues\[0\]\?\.message/, file);
});
