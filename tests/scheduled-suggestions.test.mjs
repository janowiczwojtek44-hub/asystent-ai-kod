import test from "node:test";
import assert from "node:assert/strict";
import { parseScheduledPostSuggestions } from "../src/lib/content/scheduled-suggestions.mjs";

const item = (platform, body, style = "educational") => ({ platform, body, style });

test("accepts requested platform cardinality and assigns stable indices", () => {
  const result = parseScheduledPostSuggestions([item("facebook", "Poradnik o pielęgnacji roślin."), item("instagram", "Poradnik o pielęgnacji roślin.")], { platforms: ["facebook", "instagram"], countPerPlatform: 1 });
  assert.equal(result.length, 2);
  assert.deepEqual(result.map(row => row.index), [1, 1]);
});

test("keeps fewer drafts than requested instead of failing the batch", () => {
  assert.equal(parseScheduledPostSuggestions([item("facebook", "Nowy wpis.")], { platforms: ["facebook"], countPerPlatform: 2 }).length, 1);
  assert.throws(() => parseScheduledPostSuggestions({ suggestions: [] }, { platforms: ["facebook"], countPerPlatform: 2 }), /invalid_count/);
});

test("never returns more drafts than requested per platform", () => {
  const rows = [item("facebook", "Pierwszy wpis o kawie."), item("facebook", "Drugi wpis o herbacie."), item("facebook", "Trzeci wpis o ciastach.")];
  assert.deepEqual(parseScheduledPostSuggestions(rows, { platforms: ["facebook"], countPerPlatform: 2 }).map(row => row.index), [1, 2]);
});

test("drops a duplicate within a platform and keeps the original", () => {
  const rows = [item("facebook", "Poznaj nasze nowe usługi dla twojej firmy"), item("facebook", "Poznaj nasze nowe usługi dla twojej firmy!")];
  assert.equal(parseScheduledPostSuggestions(rows, { platforms: ["facebook"], countPerPlatform: 2 }).length, 1);
});

test("skips rows for platforms that were not requested", () => {
  const result = parseScheduledPostSuggestions([item("tiktok", "Coś innego."), item("facebook", "Wpis o usługach.")], { platforms: ["facebook"], countPerPlatform: 1 });
  assert.deepEqual(result.map(row => row.platform), ["facebook"]);
  assert.throws(() => parseScheduledPostSuggestions([item("tiktok", "Coś innego.")], { platforms: ["facebook"], countPerPlatform: 1 }), /invalid_platform/);
});

test("rejects copy too similar to recent tenant history", () => {
  assert.throws(() => parseScheduledPostSuggestions([item("facebook", "Poznaj nasze nowe usługi dla twojej firmy")], { platforms: ["facebook"], countPerPlatform: 1, history: [{ platform: "facebook", body: "Poznaj nasze nowe usługi dla twojej firmy!" }] }), /duplicate_content/);
});

test("rejects unapproved styles", () => {
  assert.throws(() => parseScheduledPostSuggestions([item("facebook", "Nowa treść.", "viral")], { platforms: ["facebook"], countPerPlatform: 1 }), /invalid_item/);
});

test("keeps only gallery photo refs that were offered", () => {
  const rows = [{ platform: "facebook", body: "Nowe zdjęcie z pracowni.", style: "behind_scenes", photo: "p2" }, { platform: "facebook", body: "Porada na zimę dla klientów.", style: "guide", photo: "p9" }];
  const result = parseScheduledPostSuggestions(rows, { platforms: ["facebook"], countPerPlatform: 2, photoRefs: ["p1", "p2"] });
  assert.deepEqual(result.map(row => row.photo), ["p2", null]);
});
