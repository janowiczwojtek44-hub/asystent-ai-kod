import test from "node:test";
import assert from "node:assert/strict";
import { normalizeExclusion, guessExclusionKind, matchesExclusion } from "../src/lib/inbox/exclusions.mjs";

test("normalizes what the owner types", () => {
  assert.equal(normalizeExclusion("email", "Mama <Mama@Example.PL>"), "mama@example.pl");
  assert.equal(normalizeExclusion("domain", "https://www.Rodzina.pl/x"), "rodzina.pl");
  assert.equal(normalizeExclusion("domain", "@firma.com.pl"), "firma.com.pl");
  assert.equal(normalizeExclusion("phone", "+48 600 100 200"), "48600100200");
  assert.equal(normalizeExclusion("phone", "12"), null);
  assert.equal(normalizeExclusion("email", "nie-mail"), null);
});

test("guesses the kind of an entry", () => {
  assert.equal(guessExclusionKind("jan@x.pl"), "email");
  assert.equal(guessExclusionKind("rodzina.pl"), "domain");
  assert.equal(guessExclusionKind("+48 600 100 200"), "phone");
  assert.equal(guessExclusionKind("Kasia"), "contact");
});

test("matches senders across channels", () => {
  const rules = [{ kind: "email", value: "mama@example.pl" }, { kind: "domain", value: "rodzina.pl" }, { kind: "phone", value: "48600100200" }, { kind: "contact", value: "kasia_prywatnie" }];
  assert.equal(matchesExclusion("Mama <mama@example.pl>", rules), true);
  assert.equal(matchesExclusion("wujek@poczta.rodzina.pl", rules), true);
  assert.equal(matchesExclusion("Jan <+48 600 100 200>", rules), true);
  assert.equal(matchesExclusion("600100200", rules), true);
  assert.equal(matchesExclusion("kasia_prywatnie", rules), true);
  assert.equal(matchesExclusion("Klient <klient@firma.pl>", rules), false);
  assert.equal(matchesExclusion("+48 700 100 200", rules), false);
  assert.equal(matchesExclusion("", rules), false);
  assert.equal(matchesExclusion("mama@example.pl", []), false);
});
