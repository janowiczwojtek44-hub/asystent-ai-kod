import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../src/app/", import.meta.url));

function files(dir) {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(css|tsx)$/.test(name) ? [path] : [];
  });
}

test("brand greens are gone from app styles and components", () => {
  const banned = /#(1e6b57|5fbf9f|9fd8c3|0f241e|132c25|7fd3b6|175746|cfe6dd)\b/i;
  // Paleta kolorów kategorii to wybór użytkownika, nie wygląd aplikacji — może zawierać zieleń.
  const offenders = files(root).filter(path => banned.test(readFileSync(path, "utf8").replace(/^const COLORS = \[.*\];$/m, "")));
  assert.deepEqual(offenders, []);
});

test("category colors stay the user's choice, green options included", async () => {
  const workspace = readFileSync(join(root, "inbox/settings.tsx"), "utf8");
  assert.match(workspace, /const COLORS = \["#1E6B57", "#3E63DD", "#30A46C", "#C9821F", "#E5484D", "#8E4EC6", "#12A594", "#8B8D98"\];/);
  const { DEFAULT_INBOX_CATEGORIES } = await import("../src/lib/inbox/categories.mjs");
  const color = key => DEFAULT_INBOX_CATEGORIES.find(item => item.key === key).color;
  assert.equal(color("lead"), "#30A46C");
  assert.equal(color("collaboration"), "#12A594");
});

test("night.css is imported last and dark theme is the default", () => {
  const layout = readFileSync(join(root, "layout.tsx"), "utf8");
  const imports = [...layout.matchAll(/import\s+"\.\/([^"]+\.css)";/g)].map(match => match[1]);
  assert.equal(imports.at(-1), "ui/night.css");
  assert.match(layout, /data-theme="dark"/);
  assert.match(layout, /getItem\("asystent-ai-theme"\)==="light"/);
  const toggle = readFileSync(join(root, "theme-toggle.tsx"), "utf8");
  assert.match(toggle, /useState<Theme>\("dark"\)/);
});

test("night.css defines a primary button colour for both themes", () => {
  const css = readFileSync(join(root, "ui", "night.css"), "utf8");
  assert.match(css, /html\[data-theme="dark"\][^{]*\{[^}]*--primary:\s*#f2f2f3/);
  assert.match(css, /html\[data-theme="light"\][^{]*\{[^}]*--primary:\s*#111113/);
  assert.match(css, /\.primary-button[^{]*\{[^}]*background:\s*var\(--primary\)/);
});

test("link buttons wrap inside narrow dashboard tiles instead of spilling out", () => {
  const night = readFileSync(join(root, "ui/night.css"), "utf8");
  assert.match(night, /\.bento-tile \.ui-button--link \{[^}]*white-space: normal/);
});
