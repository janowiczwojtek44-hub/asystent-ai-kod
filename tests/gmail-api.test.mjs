import test from "node:test";
import assert from "node:assert/strict";
import { getGmailMessage, listGmailMessages, markGmailMessageHandled, sendGmailReply, GmailApiError } from "../src/lib/integrations/gmail-api.mjs";

const token = "x".repeat(40);
function response(data, status = 200) { return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } }); }

test("Gmail inbox lists metadata without exposing provider payloads", async () => {
  const urls = [];
  const fetchImpl = async url => {
    urls.push(String(url));
    return urls.length === 1
      ? response({ messages: [{ id: "m_123", threadId: "t_123" }] })
      : response({ id: "m_123", threadId: "t_123", snippet: "Krótki podgląd", labelIds: ["UNREAD"], payload: { headers: [{ name: "From", value: "A <a@example.com>" }, { name: "Subject", value: "Temat" }] } });
  };
  const result = await listGmailMessages(token, { fetchImpl });
  assert.equal(result.length, 1);
  assert.deepEqual(result[0], { id: "m_123", threadId: "t_123", from: "A <a@example.com>", to: "", subject: "Temat", date: "", snippet: "Krótki podgląd", unread: true });
  assert.equal(urls.length, 2);
  assert.ok(urls[1].includes("format=metadata"));
});

test("Gmail message decodes plain text and safely falls back to stripped HTML", async () => {
  const html = Buffer.from("<p>Hello &amp; welcome</p><script>ignore</script>").toString("base64url");
  const result = await getGmailMessage(token, "m_123", { fetchImpl: async () => response({ id: "m_123", threadId: "t_123", payload: { mimeType: "text/html", body: { data: html }, headers: [] } }) });
  assert.match(result.body, /Hello & welcome/);
  assert.doesNotMatch(result.body, /<script>/);
});

test("Gmail reply requires a valid sender and sends a plain-text thread reply", async () => {
  let payload;
  const result = await sendGmailReply(token, { id: "m_123", threadId: "t_123", from: "Sender <sender@example.com>", subject: "Question", messageId: "<abc@example.com>" }, "Thanks!", {
    fetchImpl: async (_url, options) => { payload = JSON.parse(options.body); return response({ id: "sent_123", threadId: "t_123" }); },
  });
  assert.deepEqual(result, { id: "sent_123", threadId: "t_123" });
  const mime = Buffer.from(payload.raw, "base64url").toString("utf8");
  assert.match(mime, /To: sender@example\.com/);
  assert.match(mime, /In-Reply-To: <abc@example\.com>/);
  assert.match(mime, /Content-Type: text\/plain/);
  await assert.rejects(() => sendGmailReply(token, { id: "m_123", threadId: "t_123", from: "bad\r\nBcc: victim@example.com" }, "hello", { fetchImpl: async () => response({}) }), GmailApiError);
});

test("Gmail write transport failures carry an unknown outcome and mark handled removes UNREAD", async () => {
  await assert.rejects(() => sendGmailReply(token, { id: "m_123", threadId: "t_123", from: "a@example.com", subject: "Hi" }, "hello", { fetchImpl: async () => { throw new Error("network"); } }), error => error.code === "provider_outcome_unknown" && error.outcome === "unknown");
  let request;
  const result = await markGmailMessageHandled(token, "m_123", { fetchImpl: async (url, options) => { request = { url, options }; return response({ id: "m_123", labelIds: [] }); } });
  assert.equal(result.unread, false);
  assert.deepEqual(JSON.parse(request.options.body), { removeLabelIds: ["UNREAD"] });
});
