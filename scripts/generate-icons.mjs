import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

// Names used by AppIcon and Dashboard metric widgets. Keep this list small so
// the browser ships only the free Iconsax Linear SVGs used by this app.
const iconNames = [
  "add", "arrow-down-01", "arrow-up-01", "building", "calendar-1",
  "calendar-search", "category", "chart-2", "document-text", "home-2",
  "info-circle", "link-2", "logout-02", "magicpen", "messages-2",
  "setting-2", "share", "sms", "message-text", "box", "crown-1", "lock", "book", "message-question", "shield-tick", "tick-circle", "warning-2",
  "receipt-2", "calculator", "video-play", "trend-up", "lamp-charge", "copy", "trash", "edit-2", "send-2", "document-download", "eye", "hashtag", "filter",
  "user-search",
  "arrow-left-01", "arrow-right-01", "call", "clock", "location", "repeat-arrow", "notification", "star", "more", "whatsapp",
  "people", "profile-add", "user", "printer", "gallery", "scissor", "car", "smart-car", "house-2", "tree-2",
  "camera", "pet", "brush", "brush-square", "broom", "teacher", "weight", "cake", "coffee", "briefcase",
  "driving", "flash", "heart", "magic-star", "routing-2", "moon", "sun", "calendar-tick", "calendar-remove", "calendar-add",
  "close-circle", "mobile", "scan-barcode", "refresh-arrow-01",
];

const packageRoot = resolve("node_modules/iconsax/dist");
const manifest = JSON.parse(await readFile(resolve(packageRoot, "manifest.json"), "utf8"));
const categoryCache = new Map();
const icons = {};

for (const name of iconNames) {
  const metadata = manifest[name];
  if (!metadata?.styles?.includes("linear")) throw new Error(`Iconsax icon is missing: ${name}`);
  if (!categoryCache.has(metadata.category)) {
    categoryCache.set(metadata.category, JSON.parse(await readFile(resolve(packageRoot, `data/${metadata.category}.json`), "utf8")));
  }
  const svg = categoryCache.get(metadata.category)[name]?.linear;
  if (!svg) throw new Error(`Iconsax Linear SVG is missing: ${name}`);
  icons[name] = svg.replace(/(fill|stroke)="(?!none)[^"]*"/g, "$1=\"currentColor\"");
}

/** Wypełnione ikony menu bocznego i dolnego paska. Osobny plik, bo rysuje je tylko serwer i nie trafiają do przeglądarki. */
const solidNames = [
  "home-2", "messages-2", "calendar-1", "people", "receipt-2", "share", "magicpen", "chart-2", "link-2", "building", "setting-2",
  "crown-1", "message-question", "shield-tick", "logout-02", "category", "call", "calendar-tick", "add", "repeat-arrow",
];
const solid = {};
for (const name of solidNames) {
  const metadata = manifest[name];
  if (!metadata?.styles?.includes("bold")) throw new Error(`Iconsax Bold icon is missing: ${name}`);
  if (!categoryCache.has(metadata.category)) {
    categoryCache.set(metadata.category, JSON.parse(await readFile(resolve(packageRoot, `data/${metadata.category}.json`), "utf8")));
  }
  solid[name] = categoryCache.get(metadata.category)[name].bold.replace(/(fill|stroke)="(?!none)[^"]*"/g, "$1=\"currentColor\"");
}

const output = `/** Generated from the Iconsax npm package (MIT license). Do not edit by hand. */\nexport const iconsaxIcons = ${JSON.stringify(icons, null, 2)};\n`;
await writeFile(resolve("src/app/iconsax-icons.generated.mjs"), output, "utf8");
console.log(`Generated ${Object.keys(icons).length} local Iconsax SVGs.`);

const solidOutput = `/** Generated from the Iconsax npm package (MIT license). Do not edit by hand. */\nexport const solidIcons = ${JSON.stringify(solid, null, 2)};\n`;
await writeFile(resolve("src/app/iconsax-solid.generated.mjs"), solidOutput, "utf8");
console.log(`Generated ${Object.keys(solid).length} solid Iconsax SVGs.`);
