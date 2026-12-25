import test from "node:test";
import assert from "node:assert/strict";
import { iconsaxIcons } from "../src/app/iconsax-icons.generated.mjs";

const requiredIcons = [
  "add", "arrow-down-01", "arrow-up-01", "building", "calendar-1",
  "calendar-search", "category", "chart-2", "document-text", "home-2",
  "info-circle", "link-2", "logout-02", "magicpen", "messages-2",
  "setting-2", "share", "sms", "message-text", "box", "crown-1", "lock", "book",
  "message-question", "shield-tick", "tick-circle", "warning-2",
  "receipt-2", "calculator", "video-play", "trend-up", "lamp-charge", "copy", "trash", "edit-2", "send-2", "document-download", "eye", "hashtag", "filter", "user-search",
  "arrow-left-01", "arrow-right-01", "call", "clock", "location", "repeat-arrow", "notification", "star", "more", "whatsapp",
  "people", "profile-add", "user", "printer", "gallery", "scissor", "car", "smart-car", "house-2", "tree-2",
  "camera", "pet", "brush", "brush-square", "broom", "teacher", "weight", "cake", "coffee", "briefcase",
  "driving", "flash", "heart", "magic-star", "routing-2", "moon", "sun", "calendar-tick", "calendar-remove", "calendar-add",
  "close-circle", "mobile", "scan-barcode", "refresh-arrow-01",
];

test("all app Iconsax names resolve to bundled linear SVGs", () => {
  for (const name of requiredIcons) {
    assert.match(iconsaxIcons[name], /^<svg\b/, `${name} should contain SVG markup`);
    assert.match(iconsaxIcons[name], /currentColor/, `${name} should inherit the UI color`);
  }
});

test("the icon bundle does not include unrequested icons", () => {
  assert.deepEqual(Object.keys(iconsaxIcons).sort(), [...requiredIcons].sort());
});
