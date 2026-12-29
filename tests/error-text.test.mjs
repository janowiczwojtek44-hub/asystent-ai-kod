import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { errorText } from "../src/lib/ui/error-text.mjs";

const OFFLINE = "Brak połączenia z internetem. Spróbuj ponownie.", FALLBACK = "Nie udało się zapisać.";
const named = (name, message, extra) => Object.assign(new Error(message), { name, ...extra });

test("nasze błędy pokazujemy tak, jak je napisaliśmy", () => {
  assert.equal(errorText(new Error("Ten termin jest zajęty."), FALLBACK), "Ten termin jest zajęty.");
  assert.equal(errorText("cokolwiek", FALLBACK), FALLBACK);
  assert.equal(errorText(new Error(""), FALLBACK), FALLBACK);
  assert.equal(errorText(null), "Coś poszło nie tak. Spróbuj ponownie.");
  assert.equal(errorText(null, ""), "");
});

test("brak zasięgu ma polski opis w każdej przeglądarce", () => {
  for (const message of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource.", "The network connection was lost."]) assert.equal(errorText(new TypeError(message), FALLBACK), OFFLINE, message);
  assert.equal(errorText(named("AuthRetryableFetchError", "Failed to fetch", { status: 0 }), FALLBACK), OFFLINE);
  assert.equal(errorText(named("StorageUnknownError", "Failed to fetch"), FALLBACK), OFFLINE);
});

test("angielskie komunikaty przeglądarki i bibliotek nie trafiają na ekran", () => {
  assert.equal(errorText(new TypeError("Cannot read properties of undefined (reading 'id')"), FALLBACK), FALLBACK);
  assert.equal(errorText(new SyntaxError("Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON"), FALLBACK), FALLBACK);
  assert.equal(errorText(named("TimeoutError", "signal timed out"), FALLBACK), FALLBACK);
  assert.equal(errorText(named("StorageApiError", "The resource already exists"), FALLBACK), FALLBACK);
  assert.match(errorText(named("ChunkLoadError", "Loading chunk 4821 failed."), FALLBACK), /odśwież stronę/);
});

test("konto: najczęstsze odmowy mówią, co zrobić", () => {
  const account = (code, message = "English text") => errorText(named("AuthApiError", message, { code, status: 400 }), FALLBACK);
  assert.equal(account("invalid_credentials", "Invalid login credentials"), "Nieprawidłowy adres e-mail lub hasło.");
  assert.match(account("email_not_confirmed"), /potwierdź adres e-mail/);
  assert.match(account("over_email_send_rate_limit"), /Odczekaj/);
  assert.match(account("same_password"), /inne niż obecne/);
  assert.match(account("weak_password"), /hasło/);
  assert.equal(account("nowy_kod_ktorego_nie_znamy"), FALLBACK);
});

test("żaden ekran nie pokazuje surowego komunikatu błędu", async () => {
  const root = new URL("../src/app/", import.meta.url), files = (await readdir(root, { recursive: true })).map(file => file.replaceAll("\\", "/")).filter(file => /\.tsx?$/.test(file) && !file.startsWith("api/"));
  const raw = [];
  for (const file of files) if (/instanceof Error \? \w+\.message/.test(await readFile(new URL(file, root), "utf8"))) raw.push(file);
  assert.deepEqual(raw, []);
});
