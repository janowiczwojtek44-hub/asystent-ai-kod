import test from "node:test";
import assert from "node:assert/strict";
import { extractEmails, fetchPage, isFetchableUrl } from "../src/lib/company/web-page.mjs";

test("strona firmy: adresy wewnętrzne odpadają, zanim cokolwiek pobierzemy", async () => {
  for (const url of ["http://localhost", "http://127.0.0.1", "http://10.0.0.1/kontakt", "http://router.local", "http://[::1]/", "https://firma.pl:8080", "ftp://firma.pl", "https://user:pass@firma.pl", "file:///etc/passwd"]) {
    assert.equal(isFetchableUrl(url), false, url);
  }
  assert.equal(isFetchableUrl("https://www.firma.pl/kontakt"), true);
  const calls = [];
  const redirectToInternal = async url => { calls.push(url); return new Response("", { status: 302, headers: { location: "http://127.0.0.1/admin" } }); };
  assert.equal(await fetchPage("https://firma.pl", redirectToInternal), null);
  assert.deepEqual(calls, ["https://firma.pl"]);
  assert.equal(await fetchPage("http://localhost", async () => { throw new Error("nie wolno pobierać"); }), null);
});

test("strona firmy: tylko tekst i tylko udana odpowiedź", async () => {
  const page = (body, init) => fetchPage("https://firma.pl/", async () => new Response(body, init));
  assert.deepEqual(await page("<p>Dzień dobry</p>", { headers: { "content-type": "text/html" } }), { url: "https://firma.pl/", html: "<p>Dzień dobry</p>" });
  assert.equal(await page("x", { headers: { "content-type": "image/png" } }), null);
  assert.equal(await page("x", { status: 404, headers: { "content-type": "text/html" } }), null);
});

test("adresy e-mail: najpierw z domeny firmy, bez nazw plików", () => {
  assert.deepEqual(extractEmails('<a href="mailto:jan@gmail.com">x</a> biuro [at] firma.pl logo@2x.png kontakt@firma.pl', "www.firma.pl"), ["biuro@firma.pl", "kontakt@firma.pl", "jan@gmail.com"]);
});
