import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("local Supabase Storage limit matches the media upload and bucket limit", async () => {
  const config = await readFile(new URL("../supabase/config.toml", import.meta.url), "utf8");
  const migration = await readFile(new URL("../supabase/migrations/0007_social_content_and_media.sql", import.meta.url), "utf8");
  const gallery = await readFile(new URL("../src/app/social/media.ts", import.meta.url), "utf8");

  const storageSection = config.match(/^\[storage\]$([\s\S]*?)(?=^\[|$(?![\s\S]))/m)?.[1];
  assert.ok(storageSection, "storage section is configured");
  assert.match(storageSection, /^file_size_limit\s*=\s*"100MiB"\s*$/m);
  assert.match(migration, /file_size_limit,\s*allowed_mime_types\)[\s\S]*?values\s*\([\s\S]*?104857600/);
  assert.match(gallery, /const maxSize = 100 \* 1024 \* 1024;/);
});
