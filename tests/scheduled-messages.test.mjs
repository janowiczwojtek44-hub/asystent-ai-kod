import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { warsawInputToIso, isoToWarsawInput, formatWarsaw, nextHourWarsawInput } from "../src/lib/warsaw-time.mjs";
import { classifyScheduledFailure, nextScheduledStep, MAX_AUTO_ATTEMPTS, CHANNEL_PROVIDER } from "../src/lib/inbox/scheduled-status.mjs";

const scheduler = await readFile(new URL("../src/app/api/internal/social-scheduler/route.ts", import.meta.url), "utf8");
const runner = await readFile(new URL("../src/lib/inbox/scheduled.ts", import.meta.url), "utf8");
const route = await readFile(new URL("../src/app/api/inbox/scheduled/route.ts", import.meta.url), "utf8");

test("Polish wall-clock time converts to UTC in winter and summer", () => {
  assert.equal(warsawInputToIso("2026-12-06T14:30"), "2026-12-06T13:30:00.000Z"); // CET, UTC+1
  assert.equal(warsawInputToIso("2026-07-10T14:30"), "2026-07-10T12:30:00.000Z"); // CEST, UTC+2
  assert.equal(isoToWarsawInput("2026-12-06T13:30:00.000Z"), "2026-12-06T14:30");
  assert.equal(warsawInputToIso("bzdura"), "");
});

test("send time is shown in Polish time with today / tomorrow wording", () => {
  const now = new Date("2026-12-06T10:00:00Z");
  assert.equal(formatWarsaw("2026-12-06T13:30:00Z", now), "dziś o 14:30");
  assert.equal(formatWarsaw("2026-12-07T08:00:00Z", now), "jutro o 09:00");
  assert.match(formatWarsaw("2026-12-20T13:30:00Z", now), /^20 grudnia o 14:30$/);
  assert.equal(nextHourWarsawInput(1, now), "2026-12-06T12:00");
});

test("an expired connection is not retried blindly and asks to reconnect", () => {
  for (const code of ["reauthorization_required", "gmail_reauthorization_required", "whatsapp_not_connected"]) {
    const info = classifyScheduledFailure(code);
    assert.equal(info.kind, "disconnected");
    assert.equal(info.reconnect, true);
    assert.doesNotMatch(info.message, /reauthorization|token|_/);
    assert.equal(nextScheduledStep(code, "permanent", 1).status, "failed");
  }
});

test("temporary problems are retried automatically up to 3 attempts", () => {
  const now = Date.parse("2026-12-06T10:00:00Z");
  const first = nextScheduledStep("gmail_token_refresh_failed", "permanent", 1, now);
  assert.equal(first.status, "scheduled");
  assert.equal(first.sendAt, "2026-12-06T10:02:00.000Z");
  assert.equal(nextScheduledStep("provider_retryable_error", "retryable", 2, now).sendAt, "2026-12-06T10:05:00.000Z");
  assert.equal(nextScheduledStep("provider_retryable_error", "retryable", MAX_AUTO_ATTEMPTS, now).status, "failed");
});

test("an uncertain provider result is never re-sent automatically", () => {
  const step = nextScheduledStep("provider_error", "unknown", 1);
  assert.equal(step.status, "failed");
  assert.equal(step.errorCode, "send_outcome_unknown");
  assert.match(classifyScheduledFailure("send_outcome_unknown").message, /Wysłane/);
});

test("scheduler sends due messages first and only the claiming run may close them", () => {
  const sendIndex = scheduler.indexOf("runScheduledMessages(service");
  assert.ok(sendIndex > 0 && sendIndex < scheduler.indexOf("claim_due_social_jobs"), "scheduled messages must run before other queues");
  assert.match(runner, /claim_due_scheduled_messages/);
  // Jedno miejsce zamyka wiadomość (wysłana albo błąd) i robi to tylko dla wiersza w stanie "sending".
  assert.equal((runner.match(/\.eq\("status", "sending"\)/g) || []).length, 1);
  assert.match(runner, /processScheduledBatch/);
});

test("planning on a disconnected channel is refused and failed messages can be retried", () => {
  assert.equal(CHANNEL_PROVIDER.gmail, "google_gmail");
  assert.match(route, /channel_disconnected/);
  assert.match(route, /action: z\.enum\(\["cancel", "retry"\]\)/);
  assert.match(route, /action: z\.literal\("edit"\)/);
  assert.match(route, /\.eq\("status", "failed"\)/);
});
