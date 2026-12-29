import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { solidIcons } from "../src/app/iconsax-solid.generated.mjs";

const read = path => readFile(new URL(`../src/app/${path}`, import.meta.url), "utf8").then(text => text.replaceAll("\r\n", "\n"));
const [shell, rail, tabbar, leaving, status, night, motion, shellCss, visits, pill] = await Promise.all(
  ["app-shell.tsx", "shell/rail.tsx", "shell/tabbar.tsx", "shell/leaving.ts", "shell/status.ts", "ui/night.css", "ui/motion.css", "ui/shell.css", "calendar/visits-workspace.tsx", "ui/use-pill.ts"].map(read));

test("każda ikona menu ma wypełnioną wersję", () => {
  const names = [...shell.matchAll(/icon: "([a-z0-9-]+)"/g)].map(match => match[1]);
  assert.ok(names.length > 10);
  for (const name of names) assert.ok(solidIcons[name], `brak wypełnionej ikony: ${name}`);
});

test("menu boczne wysuwa się po najechaniu i z klawiatury, a Escape je chowa", () => {
  assert.match(rail, /onPointerEnter=\{event => \{ if \(event\.pointerType === "mouse"\) want\(true/);
  assert.match(rail, /onPointerLeave=/);
  assert.match(rail, /event\.key === "Escape"/);
  assert.match(rail, /aria-expanded=\{open\}/);
  assert.match(motion, /\.sidebar:is\(\.is-open, :has\(:focus-visible\)\)/);
});

test("kliknięcie w menu widać od razu: nasłuch działa przed przejęciem przez <Link>", () => {
  assert.match(leaving, /addEventListener\("click", leave, true\)/);
  for (const source of [rail, tabbar]) { assert.match(source, /onClickCapture=/); assert.doesNotMatch(source, /onClick=\{event => \{\s*const link/); }
  // Pobieranie pliku i nowe karty nie mogą przygasić ekranu, bo nowy ekran nigdy nie przyjdzie.
  assert.match(leaving, /link\.target \|\| link\.hasAttribute\("download"\) \|\| link\.pathname\.startsWith\("\/api\/"\)/);
  assert.match(leaving, /setTimeout\(arrive, \d+\)/);
  assert.match(pill, /places\.set\(memory, current\(node\)\)/);
});

test("liczby na ikonach czyta sesja użytkownika, zawsze w obrębie jednej firmy", () => {
  const queries = status.match(/supabase\.from\(/g).length, scoped = status.match(/\.eq\("organization_id", organizationId\)/g).length;
  assert.equal(scoped, queries);
  assert.doesNotMatch(status, /service_role|createAdmin|\.message/);
});

test("przy pierwszym wejściu plakietki wyglądają tak samo na serwerze i w przeglądarce", async () => {
  const live = await read("shell/live.tsx");
  assert.match(live, /useState\(\(\) => last !== null && /);
  // Serwer obsługuje wiele firm naraz, więc ostatnie liczby wolno zapamiętać tylko w przeglądarce.
  assert.deepEqual([...live.matchAll(/^.*\blast = .*$/gm)].map(match => match[0].trim()), ["useEffect(() => { if (now) last = now; }, [now]);"]);
});

test("na komputerze nie ma dolnego paska: treść sięga dołu, a menu jest z boku", () => {
  assert.doesNotMatch(shell + shellCss + motion, /dock-item|dock-wrap|dock-visit/);
  assert.match(shellCss, /@media \(min-width: 761px\) \{ \.tabbar \{ display: none; \} \}/);
  assert.match(shellCss, /@media \(min-width: 761px\) \{\n  \.sidebar \{\n    position: fixed;/);
});

test("odnośnik do nowej wizyty działa także wtedy, gdy kalendarz już widać", () => {
  assert.match(visits, /handled\.current === page/);
});

test("przyklejone przyciski stoją nad dolnym paskiem telefonu", async () => {
  assert.match(await read("ui/system.css"), /\.ws-dock \{ bottom: calc\(var\(--dock-space\)/);
  assert.match(await read("ui/calendar.css"), /\.cal-setup > footer \{ position: sticky; bottom: calc\(var\(--dock-space\)/);
});

test("kto wyłączył animacje w systemie, nie zobaczy ruchu", () => {
  assert.match(motion, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(pill + shell + motion, /prefers-reduced-motion/);
});

const channel = value => { const c = value / 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; };
const light = hex => { const [r, g, b] = hex.match(/\w\w/g).map(part => channel(parseInt(part, 16))); return .2126 * r + .7152 * g + .0722 * b; };
const contrast = (one, two) => { const [a, b] = [light(one), light(two)].sort((x, y) => y - x); return (a + .05) / (b + .05); };

for (const theme of ["dark", "light"]) test(`tekst jest czytelny na wszystkich piętrach (${theme})`, () => {
  const block = night.slice(night.indexOf(`html[data-theme="${theme}"] {`)).split("\n}")[0];
  const token = name => { const found = block.match(new RegExp(`--${name}: (#[0-9a-f]{6})`)); assert.ok(found, `brak koloru --${name}`); return found[1]; };
  for (const ink of ["ink", "ink-2", "ink-3"]) for (const under of ["canvas", "surface"]) assert.ok(contrast(token(ink), token(under)) >= 4.5, `--${ink} na --${under}: ${contrast(token(ink), token(under)).toFixed(2)}`);
  for (const ink of ["danger", "accent-ink"]) assert.ok(contrast(token(ink), token("surface")) >= 4.5, `--${ink}`);
  assert.ok(contrast(token("danger"), token("danger-bg")) >= 4.5, "przycisk usuwania");
});
