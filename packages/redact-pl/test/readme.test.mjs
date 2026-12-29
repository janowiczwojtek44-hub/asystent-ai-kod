import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as paczka from "../index.mjs";

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const readme = read("README.md");

test("przykład z README daje dokładnie to, co obiecuje", () => {
  const [, input, hidden] = /redactPersonalData\("([^"]+)"\);\n\/\/ (.+)\n/.exec(readme), [, answer] = /const answer = "([^"]+)"/.exec(readme), [, restored] = /restoreReply\(answer, map\);\n\/\/ (.+)\n/.exec(readme);
  const { text, map } = paczka.redactPersonalData(input);
  assert.equal(text, hidden); assert.equal(paczka.restoreReply(answer, map), restored);
});

test("przykłady z tabeli naprawdę znikają", () => {
  for (const [, type, examples] of readme.matchAll(/^\| `([A-Z]+)`.*\|.*\| (.+) \|$/gm)) for (const [, example] of examples.matchAll(/„([^”]+)”/g)) if (!example.includes("…")) assert.match(paczka.redactPersonalData(example).text, /\[[A-Z]+_1\]/, `${type}: ${example}`);
  for (const [, example] of /co \*\*zostaje\*\*(.+)/.exec(readme)[1].matchAll(/„([^”]+)”/g)) assert.equal(paczka.redactPersonalData(example).text, example);
});

test("README i typy opisują wszystko, co paczka udostępnia, a pliki trafią do npm", () => {
  const types = read("index.d.mts"), { files, exports: entry } = JSON.parse(read("package.json"));
  for (const name of Object.keys(paczka)) assert.ok(types.includes(`function ${name}(`), name);
  for (const name of ["redactPersonalData", "redactParts", "restorePersonalData", "restoreReply", "replaceTokens", "senderDisplayName"]) assert.ok(readme.includes(name), name);
  for (const file of [entry["."].default, entry["."].types, ...[...read("index.mjs").matchAll(/from "\.\/([^"]+)"/g)].map(match => match[1])]) assert.ok(files.includes(file.replace(/^\.\//, "")), file);
});
