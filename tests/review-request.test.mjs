import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { normalizeReviewUrl, reviewRequestText, withReviewRequest } from "../src/lib/company/review-link.mjs";

test("link do opinii Google: przyjmuje linki Google, dopisuje https", () => {
  assert.equal(normalizeReviewUrl(""), "");
  assert.equal(normalizeReviewUrl("  "), "");
  assert.equal(normalizeReviewUrl("g.page/r/CQx1abcDEF/review"), "https://g.page/r/CQx1abcDEF/review");
  assert.equal(normalizeReviewUrl("https://g.page/r/CQx1abcDEF/review"), "https://g.page/r/CQx1abcDEF/review");
  assert.equal(normalizeReviewUrl("https://maps.app.goo.gl/AbC123xyz"), "https://maps.app.goo.gl/AbC123xyz");
  assert.equal(normalizeReviewUrl("https://search.google.com/local/writereview?placeid=ChIJ123"), "https://search.google.com/local/writereview?placeid=ChIJ123");
  assert.equal(normalizeReviewUrl("https://www.google.com/maps/place/Salon/@52.2,21.0,17z"), "https://www.google.com/maps/place/Salon/@52.2,21.0,17z");
});

test("link do opinii Google: odrzuca obce strony i dziwne adresy", () => {
  for (const value of ["https://example.com/review", "javascript:alert(1)", "http://g.page/r/x/review", "https://g.page.evil.com/r/x", "ftp://g.page/x", `https://g.page/${"x".repeat(600)}`]) {
    assert.throws(() => normalizeReviewUrl(value), /link/i, value);
  }
});

test("prośba o opinię jest krótka, uprzejma i zawiera link", () => {
  const text = reviewRequestText({ businessName: "Salon Agnes", url: "https://g.page/r/abc/review" });
  assert.match(text, /Salon Agnes/);
  assert.match(text, /https:\/\/g\.page\/r\/abc\/review/);
  assert.ok(text.length < 400);
  assert.doesNotMatch(reviewRequestText({ businessName: "", url: "https://g.page/r/abc/review" }), /undefined|null/);
});

test("kolumna w bazie: tylko https, z uprawnieniem do zapisu dla zalogowanych (RLS decyduje o wierszu)", async () => {
  const sql = await readFile(new URL("../supabase/migrations/0087_google_review_url.sql", import.meta.url), "utf8");
  assert.match(sql, /add column if not exists google_review_url text/);
  assert.match(sql, /like 'https:\/\/%'/);
  assert.match(sql, /grant update \(google_review_url\) on public\.business_profiles to authenticated/);
  assert.doesNotMatch(sql, /drop |disable row level security/i);
});

test("link do opinii: długość liczona po zakodowaniu znaków, żeby baza go przyjęła", () => {
  const long = `https://www.google.com/maps/place/${"ą".repeat(200)}`;
  assert.ok(long.length < 500);
  assert.throws(() => normalizeReviewUrl(long), /za długi/);
});

test("prośba o opinię trafia przed podpis, raz, bez drugiego „Pozdrawiamy”", () => {
  const review = { businessName: "Salon Agnes", url: "https://g.page/r/abc/review" };
  const draft = "Dzień dobry,\n\nzapraszamy w piątek o 10:00.\n\nPozdrawiam\nAgnieszka";
  const once = withReviewRequest(draft, review);
  assert.ok(once.startsWith("Dzień dobry,\n\nzapraszamy w piątek o 10:00.\n\nDziękujemy, że wybrali Państwo Salon Agnes!"));
  assert.ok(once.endsWith("To bardzo pomaga małej firmie.\n\nPozdrawiam\nAgnieszka"));
  assert.doesNotMatch(once, /Pozdrawiamy/);
  assert.equal(withReviewRequest(once, review), once);
  assert.equal(withReviewRequest("", review), reviewRequestText(review));
  assert.ok(withReviewRequest("Dziękuję za wiadomość.", review).endsWith("Pozdrawiamy!"));
});
