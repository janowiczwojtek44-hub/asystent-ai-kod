import test from "node:test";
import assert from "node:assert/strict";
import { extractResponseText, parsePostVariants } from "../src/lib/content/variant-output.mjs";

test("extracts text only from output_text response items", () => {
  assert.equal(extractResponseText([
    { content: [{ type: "reasoning", text: "ignore" }, { type: "output_text", text: "{\"variant_1\": \"A\"}" }] },
    { content: [{ type: "output_text", text: "tail" }] },
  ]), '{"variant_1": "A"}\ntail');
  assert.equal(extractResponseText(null), "");
});

test("accepts three non-empty, distinct post variants", () => {
  assert.deepEqual(parsePostVariants(JSON.stringify({ variant_1: " A ", variant_2: "B", variant_3: "C" })), ["A", "B", "C"]);
});

test("rejects malformed, empty, duplicate, or oversized variants", () => {
  assert.equal(parsePostVariants("not json"), null);
  assert.equal(parsePostVariants(JSON.stringify({ variant_1: "A", variant_2: " ", variant_3: "C" })), null);
  assert.equal(parsePostVariants(JSON.stringify({ variant_1: "Ta sama", variant_2: "ta sama", variant_3: "Trzecia" })), null);
  assert.equal(parsePostVariants(JSON.stringify({ variant_1: "x".repeat(10001), variant_2: "B", variant_3: "C" })), null);
});

test("rejects generated copy that repeats a recent organization post", () => {
  const result = parsePostVariants(JSON.stringify({
    variant_1: "Poznaj nasze nowe usługi dla twojej firmy już dziś",
    variant_2: "W naszym poradniku pokazujemy ważne wskazówki klientom",
    variant_3: "Sprawdź nową ofertę przygotowaną z myślą o klientach",
  }), { history: ["Poznaj nasze nowe usługi dla twojej firmy już dziś!"] });
  assert.equal(result, null);
});
