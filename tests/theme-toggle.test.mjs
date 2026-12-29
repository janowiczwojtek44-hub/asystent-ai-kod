import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const toggle = await readFile(new URL("../src/app/theme-toggle.tsx", import.meta.url), "utf8");
const layout = await readFile(new URL("../src/app/layout.tsx", import.meta.url), "utf8");
const shell = await readFile(new URL("../src/app/app-shell.tsx", import.meta.url), "utf8");
const styles = await readFile(new URL("../src/app/theme.css", import.meta.url), "utf8");

test("theme toggle persists the selected palette and safely falls back to dark", () => {
  assert.match(toggle, /STORAGE_KEY = "asystent-ai-theme"/);
  assert.match(toggle, /document\.documentElement\.dataset\.theme = theme/);
  assert.match(toggle, /document\.documentElement\.style\.colorScheme = theme/);
  assert.match(toggle, /localStorage\.setItem\(STORAGE_KEY, next\)/);
  assert.match(toggle, /stored === "light" \? "light" : "dark"/);
  assert.match(toggle, /aria-pressed=/);
});

test("application shell exposes the toggle and theme CSS defines light and dark surfaces", () => {
  assert.match(shell, /<ThemeToggle \/>/);
  assert.match(layout, /data-theme="dark"/);
  assert.match(layout, /localStorage\.getItem\("asystent-ai-theme"\)/);
  assert.match(styles, /:root, html\[data-theme="light"\] \{/);
  assert.match(styles, /html\[data-theme="dark"\] \{/);
  assert.match(styles, /--sidebar-bg:/);
});
