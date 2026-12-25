import test from "node:test";
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";

const shell = await readFile(new URL("../src/app/app-shell.tsx", import.meta.url), "utf8");
const inbox = await readFile(new URL("../src/app/inbox/page.tsx", import.meta.url), "utf8");
const workspace = await readFile(new URL("../src/app/inbox/inbox-workspace.tsx", import.meta.url), "utf8");
const [settings, conversation, shared] = await Promise.all(["settings", "conversation-view", "shared"].map(name => readFile(new URL(`../src/app/inbox/${name}.tsx`, import.meta.url), "utf8")));
const social = await readFile(new URL("../src/app/social/social-workspace.tsx", import.meta.url), "utf8");

test("Gmail schedule lives inside the Inbox and the standalone Automations route is removed", async () => {
  assert.doesNotMatch(shell, /href:\s*["']\/automations/);
  assert.match(inbox, /InboxWorkspace/);
  assert.match(settings, /function GmailSchedule/);
  await assert.rejects(access(new URL("../src/app/automations/page.tsx", import.meta.url)));
});

test("messages and comments share one inbox module with modes, categories and one list of open matters", () => {
  assert.match(social, /<InboxWorkspace variant="comments"/);
  assert.match(inbox, /<InboxWorkspace variant="messages"/);
  for (const channel of ["gmail", "other_email", "whatsapp", "messenger", "instagram_dm"]) assert.match(inbox, new RegExp(`id: "${channel}"`));
  assert.match(workspace, /label: "Do obsłużenia"/);
  assert.doesNotMatch(workspace, /Problemy/);
  assert.match(settings, /function AddChannels/);
  assert.match(settings, /href="\/integrations" aria-label=\{`Połącz \$\{CHANNEL_LABELS\[channel\.id\]\} w Integracjach`\}/);
  assert.match(conversation, /openKnowledgeTemplate\(\{ topic: props\.form\.title/);
  assert.match(shared, /sessionStorage\.setItem\(PREFILL_KEY/);
  assert.match(settings, /function CategoryManager/);
});

test("removed modules stay removed; WhatsApp uses the Cloud API connector", async () => {
  await access(new URL("../src/app/api/integrations/whatsapp/route.ts", import.meta.url));
  for (const path of ["../src/lib/integrations/whatsapp-api.mjs", "../src/app/integrations/whatsapp-settings.tsx"]) {
    await assert.rejects(access(new URL(path, import.meta.url)));
  }
  assert.doesNotMatch(shell, /href: "\/knowledge"/);
});
