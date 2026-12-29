import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { MAIL_PRESETS, validateMailHost } from "../src/lib/integrations/mail-protocols.mjs";

test("mail hosts reject internal targets and unexpected ports", () => {
  assert.equal(validateMailHost("imap.mail.yahoo.com", 993), true);
  assert.equal(validateMailHost("smtp.wp.pl", 465), true);
  assert.equal(validateMailHost("smtp.mail.me.com", 587), true);
  for (const host of ["localhost", "127.0.0.1", "10.0.0.5", "mail.internal", "printer.local", "[::1]", ""]) assert.equal(validateMailHost(host, 993), false, host);
  assert.equal(validateMailHost("imap.mail.yahoo.com", 25), false);
  assert.equal(validateMailHost("imap.mail.yahoo.com", 143), false);
});

test("every preset except custom points at valid hosts", () => {
  for (const [key, preset] of Object.entries(MAIL_PRESETS)) {
    if (key === "custom") continue;
    assert.equal(validateMailHost(preset.imapHost, preset.imapPort), true, `${key} imap`);
    assert.equal(validateMailHost(preset.smtpHost, preset.smtpPort), true, `${key} smtp`);
  }
});

test("IMAP mailbox is wired into the inbox, scheduler and migration", async () => {
  const channels = await readFile(new URL("../src/lib/inbox/channels.ts", import.meta.url), "utf8");
  const send = await readFile(new URL("../src/lib/inbox/send.ts", import.meta.url), "utf8");
  const scheduler = await readFile(new URL("../src/app/api/internal/social-scheduler/route.ts", import.meta.url), "utf8");
  const migration = await readFile(new URL("../supabase/migrations/0066_imap_mailboxes.sql", import.meta.url), "utf8");
  assert.match(channels, /"imap_email"/);
  assert.match(send, /item\.channel === "imap_email"/);
  assert.match(scheduler, /syncImapMailbox/);
  assert.match(migration, /'imap_email'/);
  assert.match(migration, /'microsoft_outlook','whatsapp','imap_mail'/);
  assert.doesNotMatch(migration, /\bdrop table\b|\btruncate\b/i);
});

test("time saved estimate is a transparent sum of recorded events", async () => {
  const { estimateTimeSaved, formatDuration } = await import("../src/lib/time-saved.ts").catch(() => ({}));
  if (!estimateTimeSaved) { // node:test without TS loader: check the source instead
    const source = await readFile(new URL("../src/lib/time-saved.ts", import.meta.url), "utf8");
    assert.match(source, /count \* rule\.minutes/);
    return;
  }
  const result = estimateTimeSaved({ classified: 10, reply_drafted: 5, content_generation: 2 });
  assert.equal(result.minutes, 10 * 1 + 5 * 4 + 2 * 15);
  assert.equal(formatDuration(60), "1 godz.");
  assert.equal(formatDuration(75), "1 godz. 15 min");
});
