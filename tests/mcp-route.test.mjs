import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";
import { bookingWorld, SALON } from "./helpers-booking.mjs";

stub("@/lib/supabase/service", "export const createServiceClient = () => globalThis.service;");
const { NextRequest } = await import("next/server.js");
const { POST, GET, DELETE } = await import("@/app/api/mcp/route");

const ask = (message, headers = {}) => new NextRequest("https://app.test/api/mcp", { method: "POST", body: typeof message === "string" ? message : JSON.stringify(message), headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers } });
const book = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "umow_termin", arguments: { firma: "salon-ani", usluga: "Strzyżenie damskie", dzien: "2027-01-07", godzina: "10:00", imie_nazwisko: "Anna Nowak", telefon: "600100300", potwierdzone: true } } };

test("asystent bez logowania i ciasteczek umawia termin jednym żądaniem", async () => {
  const world = bookingWorld(); globalThis.service = world.db;
  const answer = await POST(ask(book, { "cf-connecting-ip": "203.0.113.9" }));
  assert.equal(answer.status, 200); assert.match(answer.headers.get("content-type"), /^application\/json/); assert.equal(answer.headers.get("cache-control"), "no-store"); assert.equal(answer.headers.get("access-control-allow-origin"), null);
  assert.match((await answer.json()).result.content[0].text, /^Zapisane:/);
  const [{ target_organization_id: organizationId, booking }] = world.bookings(); assert.equal(organizationId, SALON); assert.match(booking.request_hash, /^[A-Za-z0-9_-]{22}$/, "limit liczy się od adresu, ale adresu nie zapisujemy");
});

test("obca strona otwarta w przeglądarce niczego nie zarezerwuje", async () => {
  const world = bookingWorld(); globalThis.service = world.db;
  for (const origin of ["https://zle.example", "null", "https://app.test.zle.example"]) assert.equal((await POST(ask(book, { Origin: origin }))).status, 403, origin);
  assert.equal(world.bookings().length, 0);
  assert.equal((await POST(ask(book, { Origin: "https://app.test" }))).status, 200);
});

test("za duże żądanie odpada, także gdy nie podaje rozmiaru", async () => {
  globalThis.service = bookingWorld().db;
  const large = JSON.stringify({ ...book, zapas: "x".repeat(21_000) }), chunks = new ReadableStream({ start(controller) { for (let at = 0; at < large.length; at += 5000) controller.enqueue(new TextEncoder().encode(large.slice(at, at + 5000))); controller.close(); } });
  assert.equal((await POST(ask(large, { "Content-Length": String(large.length) }))).status, 413);
  assert.equal((await POST(new NextRequest("https://app.test/api/mcp", { method: "POST", body: chunks, duplex: "half" }))).status, 413);
  assert.equal((await POST(new NextRequest("https://app.test/api/mcp", { method: "POST" }))).status, 400, "puste żądanie");
});

test("powiadomienie nie ma odpowiedzi, a poza POST nic tu nie ma", async () => {
  const quiet = await POST(ask({ jsonrpc: "2.0", method: "notifications/initialized" })); assert.equal(quiet.status, 202); assert.equal(await quiet.text(), "");
  for (const method of [GET, DELETE]) { const answer = await method(); assert.equal(answer.status, 405); assert.equal(answer.headers.get("allow"), "POST"); }
});
