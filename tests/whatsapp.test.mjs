import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWhatsAppWebhook, sendWhatsAppText, getWhatsAppPhoneNumber } from "../src/lib/integrations/meta-graph.mjs";

const payload = { object: "whatsapp_business_account", entry: [{ id: "1234567", changes: [{ field: "messages", value: {
  metadata: { phone_number_id: "1098765432" },
  contacts: [{ wa_id: "48600100200", profile: { name: "Anna" } }],
  messages: [
    { id: "wamid.A", from: "48600100200", timestamp: "1764750000", type: "text", text: { body: "Czy jest termin w sobotę?" } },
    { id: "wamid.B", from: "48600100200", type: "image", image: { caption: "usterka" } },
    { id: "wamid.C", from: "48600100200", type: "reaction" },
  ] } }] }] };

test("normalizes incoming WhatsApp messages", () => {
  const list = normalizeWhatsAppWebhook(payload);
  assert.equal(list.length, 2);
  assert.deepEqual(list[0], { phoneNumberId: "1098765432", messageId: "wamid.A", from: "48600100200", sender: "Anna <+48600100200>", body: "Czy jest termin w sobotę?", timestamp: 1764750000 });
  assert.match(list[1].body, /zdjęcie: usterka/);
  assert.deepEqual(normalizeWhatsAppWebhook({ object: "page" }), []);
  // Znak NUL i ucięte emoji: baza odrzuciłaby taką wiadomość, a klient czekałby na odpowiedź.
  const odd = structuredClone(payload);
  odd.entry[0].changes[0].value.messages[0].text.body = "Dzień\u0000 dobry \ud83d";
  assert.ok(normalizeWhatsAppWebhook(odd)[0].body.isWellFormed());
  assert.ok(!normalizeWhatsAppWebhook(odd)[0].body.includes("\u0000"));
});

test("sends WhatsApp text as JSON and reads the confirmation", async () => {
  let seen;
  const fetchImpl = async (url, init) => { seen = { url: String(url), init }; return new Response(JSON.stringify({ messages: [{ id: "wamid.X" }] }), { status: 200 }); };
  const result = await sendWhatsAppText({ phoneNumberId: "1098765432", accessToken: "x".repeat(40), to: "+48 600 100 200", message: " Dzień dobry " }, { fetchImpl });
  assert.equal(result.messageId, "wamid.X");
  assert.match(seen.url, /\/1098765432\/messages$/);
  assert.deepEqual(JSON.parse(seen.init.body), { messaging_product: "whatsapp", recipient_type: "individual", to: "48600100200", type: "text", text: { preview_url: false, body: "Dzień dobry" } });
  await assert.rejects(sendWhatsAppText({ phoneNumberId: "1098765432", accessToken: "x".repeat(40), to: "12", message: "x" }, { fetchImpl }));
});

test("reads the phone number details", async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ display_phone_number: "+48 600 100 200", verified_name: "Salon" }), { status: 200 });
  assert.deepEqual(await getWhatsAppPhoneNumber({ phoneNumberId: "1098765432", accessToken: "x".repeat(40) }, { fetchImpl }), { displayPhoneNumber: "+48 600 100 200", verifiedName: "Salon" });
});
