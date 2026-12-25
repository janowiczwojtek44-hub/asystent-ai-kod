import test from "node:test";
import assert from "node:assert/strict";
import { createProviderAdapter, isAllowedImage, MAX_IMAGE_BASE64 } from "../src/lib/ai/provider-adapters.mjs";

const image = { mimeType: "image/jpeg", data: "QUJDRA==" };
const reply = {
  openrouter: { choices: [{ message: { content: "ok" } }] },
  openai: { output: [{ type: "message", content: [{ type: "output_text", text: "ok" }] }] },
  anthropic: { content: [{ type: "text", text: "ok" }] },
  gemini: { candidates: [{ content: { parts: [{ text: "ok" }] } }] },
};

async function bodyFor(provider, model, images) {
  let body;
  const adapter = createProviderAdapter(provider, async (_url, init) => { body = JSON.parse(init.body); return Response.json(reply[provider]); });
  await adapter.complete({ apiKey: "k", model, instructions: "sys", input: "brief", images, maxOutputTokens: 100 });
  return body;
}

test("OpenRouter sends the photo as an image_url part next to the text", async () => {
  const body = await bodyFor("openrouter", "google/gemma-4-31b-it:free", [image]);
  assert.deepEqual(body.messages[1].content, [{ type: "text", text: "brief" }, { type: "image_url", image_url: { url: "data:image/jpeg;base64,QUJDRA==" } }]);
  const plain = await bodyFor("openrouter", "google/gemma-4-31b-it:free");
  assert.equal(plain.messages[1].content, "brief");
});

test("OpenAI, Claude and Gemini get the photo in their own format", async () => {
  const openai = await bodyFor("openai", "gpt-5-mini", [image]);
  assert.deepEqual(openai.input[0].content[1], { type: "input_image", image_url: "data:image/jpeg;base64,QUJDRA==" });
  assert.equal((await bodyFor("openai", "gpt-5-mini")).input, "brief");
  const claude = await bodyFor("anthropic", "claude-haiku-5-5", [image]);
  assert.deepEqual(claude.messages[0].content[0], { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "QUJDRA==" } });
  const gemini = await bodyFor("gemini", "gemini-3-flash", [image]);
  assert.deepEqual(gemini.contents[0].parts[0], { inline_data: { mime_type: "image/jpeg", data: "QUJDRA==" } });
});

test("only small JPEG, PNG or WebP photos are accepted", async () => {
  assert.equal(isAllowedImage(image), true);
  assert.equal(isAllowedImage({ mimeType: "image/gif", data: "QUJD" }), false);
  assert.equal(isAllowedImage({ mimeType: "image/png", data: "A".repeat(MAX_IMAGE_BASE64 + 4) }), false);
  assert.equal(isAllowedImage({ mimeType: "image/png", data: "not base64!" }), false);
  const body = await bodyFor("openrouter", "google/gemma-4-31b-it:free", [{ mimeType: "image/gif", data: "QUJD" }]);
  assert.equal(body.messages[1].content, "brief");
});
