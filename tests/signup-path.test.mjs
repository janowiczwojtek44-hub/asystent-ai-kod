import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { callbackPath } from "../src/lib/auth/callback-path.mjs";
import { startingPrice } from "../src/app/landing/compare-plans.ts";

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

test("link z maila otwarty w tej samej przeglądarce wpuszcza do aplikacji", () => {
  assert.equal(callbackPath({ signedIn: true }), "/");
});

test("link do zmiany hasła prowadzi na ekran nowego hasła, także bez dopisku w adresie", () => {
  assert.equal(callbackPath({ signedIn: true, type: "recovery" }), "/auth/update-password");
  assert.equal(callbackPath({ signedIn: true, redirectType: "recovery" }), "/auth/update-password");
  assert.equal(callbackPath({ signedIn: true, redirectType: "PASSWORD_RECOVERY" }), "/auth/update-password");
});

test("link otwarty w innej przeglądarce nie udaje błędu", () => {
  assert.equal(callbackPath({ signedIn: false, errorCode: "pkce_code_verifier_not_found" }), "/?auth=confirmed");
  assert.equal(callbackPath({ signedIn: false, errorCode: "pkce_code_verifier_not_found", type: "recovery" }), "/?auth=confirmed");
  assert.equal(callbackPath({ signedIn: false, errorCode: "bad_code_verifier" }), "/?auth=error");
  assert.equal(callbackPath({ signedIn: false }), "/?auth=error");
});

test("każdy wynik linku ma swój komunikat w oknie logowania", () => {
  const panel = read("src/app/auth-panel.tsx");
  for (const state of ["confirmed", "expired", "error"]) assert.match(panel, new RegExp(`authState === "${state}"`), state);
});

test("konto zakłada się e-mailem i jednym hasłem", () => {
  const panel = read("src/app/auth-panel.tsx");
  assert.doesNotMatch(panel, /first_name|last_name|password_confirmation/);
  assert.match(panel, /setShown\(/);
});

test("cena na górze strony to najtańszy plan z liczbą", () => {
  const offer = (name, price) => ({ id: name, name, price, description: "", features: [] });
  assert.equal(startingPrice([offer("Komplet", "79"), offer("Kalendarz", "39"), offer("Firma", "do ustalenia")]), "39 zł");
  assert.equal(startingPrice([offer("Firma", "do ustalenia")]), "");
  assert.equal(startingPrice([]), "");
});

test("po rezerwacji na próbę można od razu założyć konto", () => {
  assert.match(read("src/app/landing/demo-booking.tsx"), /href="#zaloz-konto"/);
});

test("rezerwacja na próbę i cennik są przed prośbą o skrzynkę", () => {
  const page = read("src/app/landing/landing.tsx"), at = part => page.indexOf(part);
  assert.ok(at('id="proba"') > 0 && at('id="proba"') < at("<Plans />") && at("<Plans />") < at('id="kto-czeka"'));
});
