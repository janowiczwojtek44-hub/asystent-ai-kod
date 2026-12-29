import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { APP_NOTICE, isAppNotification, isAutomatedSender, isNoiseCase, senderAddress } from "../src/lib/inbox/automated.mjs";
import { briefEmail, clientEmail, ownerEmail } from "../src/lib/booking/messages.mjs";

test("extracts the address from display-name headers", () => {
  assert.equal(senderAddress("Anna Kowalska <Anna@Firma.pl>"), "anna@firma.pl");
  assert.equal(senderAddress("kontakt@salon.pl"), "kontakt@salon.pl");
  assert.equal(senderAddress("Anna K."), "");
});

test("recognises machine senders seen in real inboxes", () => {
  for (const sender of [
    "Google <google-noreply@google.com>",
    "Platform Notifications <PlatformNotifications-noreply@google.com>",
    "OpenRouter <notifications@openrouter.ai>",
    "Facebook <security@facebookmail.com>",
    "Facebook <notification@priority.facebookmail.com>",
    "MAILER-DAEMON@mx.example.com",
    "no-reply@allegro.pl",
    "OpenRouter Team <welcome@openrouter.ai>",
    "Canva <marketing@engage.canva.com>",
  ]) assert.equal(isAutomatedSender(sender), true, sender);
});

test("keeps real customers, including Messenger names without an address", () => {
  for (const sender of ["Anna Kowalska <anna.kowalska@gmail.com>", "biuro@kwiaciarnia-roza.pl", "Jan Nowak", "kontakt@notarius.pl", "newsroom.reporter@onet.pl"]) {
    assert.equal(isAutomatedSender(sender), false, sender);
  }
});

test("noise means spam-only categories or a machine sender", () => {
  assert.equal(isNoiseCase({ category_keys: ["spam"], sender: "Jan <jan@gmail.com>" }), true);
  assert.equal(isNoiseCase({ category_keys: ["spam", "complaint"], sender: "Jan <jan@gmail.com>" }), false);
  assert.equal(isNoiseCase({ category_keys: [], sender: "no-reply@sklep.pl" }), true);
  assert.equal(isNoiseCase({ category_keys: ["booking"], sender: "Anna" }), false);
});

const VISIT = { visit: { kind: "visit", status: "booked", title: "Strzyżenie", startsAt: "2026-12-23T10:00:00Z", endsAt: "2026-12-23T11:00:00Z", people: null, priceGr: null, address: "", clientName: "Anna Nowak", place: "onsite", prepNote: "", resource: null, resourceKind: null }, settings: { trade: "fryzjer", slug: null, cancelWindowH: 12, signature: "", rules: "" }, business: { name: "Salon", address: "", phone: "", reviewUrl: "" } };

test("own notifications sent to the owner never come back as customer cases", () => {
  const now = new Date("2026-12-22T08:00:00Z");
  for (const type of ["new", "cancelled", "moved"]) assert.equal(isAppNotification(ownerEmail(type, VISIT, { now, calendarUrl: "https://app.test/calendar" }).body), true, type);
  assert.equal(isAppNotification(briefEmail({ business: VISIT.business, visits: [{ ...VISIT.visit, clientPhone: null }] }, { now }).body), true);
  assert.equal(isAppNotification("Nowa rezerwacja\n\nPowiadomienie z aplikacji Asystent AI."), true, "notices sent before the rename still count");
  assert.equal(isAppNotification(`Treść\r\n\r\n${APP_NOTICE}\r\n-- \r\nstopka serwera`), true, "a mail server may append its footer");
});

test("customer mail stays a case, also when it quotes a notification", () => {
  assert.equal(isAppNotification(clientEmail("confirm", VISIT, { now: new Date("2026-12-22T08:00:00Z"), visitUrl: "https://app.test/wizyta/x" }).body), false);
  assert.equal(isAppNotification(`Dzień dobry, piszę w sprawie:\n> ${APP_NOTICE}`), false);
  assert.equal(isAppNotification(null), false);
});

test("every mailbox reader skips own notifications", () => {
  for (const file of ["src/lib/automation/gmail.ts", "src/lib/integrations/imap-server.ts", "src/app/api/inbox/sync/route.ts"]) assert.match(readFileSync(file, "utf8"), /isAppNotification\(message\.body\)/, file);
});
