import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { build } from "esbuild";
import sharp from "sharp";
import { BRAND, BRAND_FULL } from "../src/lib/brand.mjs";
import { bookCall, TRADES } from "../src/lib/trades/presets.mjs";
import { STORIES } from "../src/lib/trades/stories.mjs";
import { deepSky } from "../src/lib/ui/sky.mjs";
import { tidy } from "../src/lib/ui/typo.mjs";

/*
 * Ikony, manifest i obrazki podglądu linku. Powstają na komputerze i trafiają do `public/`,
 * więc serwer nie rysuje ich przy każdym wejściu. Uruchom po zmianie znaku, ulicy albo nagłówków: npm run brand:generate
 * Potrzebny jest Chrome. Inną ścieżkę podasz w zmiennej CHROME_PATH.
 */
const chrome = process.env.CHROME_PATH || (process.platform === "win32" ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "google-chrome");
const WIDTH = 1200, HEIGHT = 630, COLUMNS = 3, NIGHT = "#0c0c0e", run = promisify(execFile), out = resolve("public"), work = await mkdtemp(join(tmpdir(), "asystent-marka-"));
const escape = text => text.replace(/[&<>"]/g, sign => `&#${sign.charCodeAt(0)};`);

/* Ulica i znak to komponenty strony, więc obrazek zawsze wygląda jak ona. */
await build({
  stdin: { contents: `import {createElement as h} from "react";import {renderToStaticMarkup as html} from "react-dom/server";import {Shop,Skyline} from "@/app/landing/street";import {MARK} from "@/app/brand-mark";
export const shop=trade=>html(h(Shop,{trade}));export const skyline=html(h(Skyline));export {MARK};`, resolveDir: process.cwd(), loader: "ts" },
  bundle: true, platform: "node", format: "cjs", jsx: "automatic", alias: { "@": resolve("src") }, outfile: join(work, "ulica.cjs"), logLevel: "error",
});
const { default: { shop, skyline, MARK } } = await import(pathToFileURL(join(work, "ulica.cjs")).href);

/* ---------- Ikony ---------- */
const icon = ({ radius = 0, part = 0.72 }) => {
  const size = 512 * part, start = (512 - size) / 2, letter = `translate(${start} ${start - 512 * 0.012}) scale(${size / 24})`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs><linearGradient id="n" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#3150ad"/><stop offset="1" stop-color="#15205a"/></linearGradient></defs><rect width="512" height="512" rx="${radius}" fill="url(#n)"/><g transform="${letter}"><path d="${MARK.letter}" fill="#fff"/><path d="${MARK.window}" fill="${MARK.lamp}"/></g></svg>\n`;
};
const png = (svg, size) => sharp(Buffer.from(svg), { density: 300 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();
/** Plik .ico to krótki spis i zwykłe obrazki PNG jeden za drugim. */
const ico = images => {
  const head = Buffer.alloc(6 + images.length * 16);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, data }, index) => {
    const at = 6 + index * 16;
    head.writeUInt8(size, at); head.writeUInt8(size, at + 1); head.writeUInt16LE(1, at + 4); head.writeUInt16LE(32, at + 6); head.writeUInt32LE(data.length, at + 8); head.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map(image => image.data)]);
};
await mkdir(join(out, "og"), { recursive: true });
const rounded = icon({ radius: 112 }), tab = icon({ radius: 96, part: 0.84 });
await Promise.all([
  writeFile(join(out, "icon.svg"), tab),
  writeFile(join(out, "favicon.ico"), ico(await Promise.all([16, 32, 48].map(async size => ({ size, data: await png(tab, size) }))))),
  writeFile(join(out, "apple-touch-icon.png"), await png(icon({ part: 0.68 }), 180)),
  writeFile(join(out, "icon-192.png"), await png(rounded, 192)),
  writeFile(join(out, "icon-512.png"), await png(rounded, 512)),
  writeFile(join(out, "icon-maskable-512.png"), await png(icon({ part: 0.54 }), 512)),
  writeFile(join(out, "manifest.webmanifest"), `${JSON.stringify({
    id: "/", name: BRAND_FULL, short_name: BRAND, description: "Skrzynka, kalendarz wizyt i klienci Twojej firmy w telefonie.", lang: "pl", start_url: "/", scope: "/", display: "standalone", background_color: NIGHT, theme_color: NIGHT,
    icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png" }, { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }],
    shortcuts: [{ name: "Skrzynka", url: "/inbox" }, { name: "Kalendarz", url: "/calendar" }, { name: "Nowa wizyta", url: "/calendar?nowa=1" }],
  }, null, 2)}\n`),
]);

/* ---------- Podgląd linku ---------- */
const around = key => { const street = ["noclegi", "mechanik", "kosmetyka", "gastronomia", "groomer", "remonty"].filter(shop => shop !== key); return [street[0], street[1], key, street[2], street[3]]; };
const cards = [{ file: "og.jpg", shops: around("fryzjer"), title: "Twoja firma odpisuje klientom, nawet gdy Ty pracujesz.", note: BRAND_FULL }, ...STORIES.map(story => ({ file: `og/${story.key}.jpg`, shops: around(story.key), title: story.heading, note: `${BRAND} – Asystent AI dla ${story.who}` }))];
/* Link do rezerwacji wysyła klientom właściciel, więc na obrazku jest tylko jego branża, w biały dzień i bez naszej nazwy. */
const bookings = TRADES.map(trade => ({ file: `og/r-${trade.key}.jpg`, own: trade.key === "inna" ? "biuro" : trade.key, title: `${bookCall(trade)} online`, note: "Wybierz wolny termin, bez dzwonienia." })), all = [...cards, ...bookings];
const colors = minutes => { const sky = deepSky("2026-05-20", minutes); return `--sky-top:${sky.top};--sky-deep:${sky.deep};--sky-mid:${sky.mid};--sky-low:${sky.low};--dark:${sky.dark}`; }, css = await readFile("src/app/landing/landing.css", "utf8");
await writeFile(join(work, "podglad.html"), `<!doctype html><html lang="pl"><head><meta charset="utf-8"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Onest:wght@400..800&subset=latin-ext&display=block"><style>
*{box-sizing:border-box;margin:0;padding:0}body{display:grid;grid-template-columns:repeat(${COLUMNS},${WIDTH}px);width:${WIDTH * COLUMNS}px;font-family:Onest,sans-serif;background:${NIGHT}}${css}
.card{position:relative;width:${WIDTH}px;height:${HEIGHT}px;overflow:hidden;color:#fff;background:linear-gradient(to bottom,var(--sky-top),var(--sky-deep) 52%,var(--sky-mid) 80%,var(--sky-low));--street-h:226px;${colors(20 * 60 + 52)};--lamp:#ffd58c;--wall:color-mix(in srgb,var(--sky-low) 9%,#10173c);--roof:#0a0f2c;--trim:color-mix(in srgb,var(--sky-low) 20%,#17204e)}
.card h1{position:absolute;left:56px;top:122px;width:1000px;font-size:66px;font-weight:700;line-height:1.04;letter-spacing:-.045em;text-wrap:balance}.card p{position:absolute;left:56px;top:46px;display:flex;align-items:center;gap:14px;font-size:26px;font-weight:620;letter-spacing:-.02em}.card p svg{width:46px;height:46px}
.card .st-far{position:absolute;bottom:26px}.card .ground{position:absolute;left:0;right:0;bottom:0;height:26px;background:${NIGHT}}.card .row{position:absolute;left:20px;right:20px;bottom:26px;height:var(--street-h);display:grid;grid-template-columns:repeat(5,1fr)}.card .row>div{position:relative}
.day{${colors(10 * 60)};background:linear-gradient(to bottom,var(--sky-top),var(--sky-deep) 62%,var(--sky-mid) 88%,var(--sky-low));--street-h:330px}.day .say{position:absolute;left:56px;top:92px;width:600px;display:grid;gap:26px}.day h1{position:static;width:auto;font-size:80px;line-height:1.02}.day b{font-size:28px;font-weight:560;line-height:1.4;letter-spacing:-.015em}.day .own{position:absolute;right:60px;bottom:26px;width:500px;height:487px}.day .st-far{height:300px}
</style></head><body>${cards.map(card => `<div class="card"><p>${rounded}${escape(card.note)}</p><h1>${escape(tidy(card.title))}</h1>${skyline}<div class="row">${card.shops.map((key, index) => `<div class="${index === 2 ? "is-on" : ""}">${shop(key)}</div>`).join("")}</div><div class="ground"></div></div>`).join("")}${bookings.map(card => `<div class="card day">${skyline}<div class="say"><h1>${escape(tidy(card.title))}</h1><b>${escape(tidy(card.note))}</b></div><div class="own is-open">${shop(card.own)}</div><div class="ground"></div></div>`).join("")}</body></html>`);
const sheet = join(work, "podglad.png");
await run(chrome, ["--headless=new", "--disable-gpu", "--no-first-run", "--hide-scrollbars", `--user-data-dir=${join(work, "chrome")}`, "--virtual-time-budget=9000", `--window-size=${WIDTH * COLUMNS},${HEIGHT * Math.ceil(all.length / COLUMNS)}`, `--screenshot=${sheet}`, pathToFileURL(join(work, "podglad.html")).href]);
await Promise.all(all.map((card, index) => sharp(sheet, { limitInputPixels: false }).extract({ left: WIDTH * (index % COLUMNS), top: HEIGHT * Math.floor(index / COLUMNS), width: WIDTH, height: HEIGHT }).jpeg({ quality: 82, mozjpeg: true }).toFile(join(out, card.file))));
await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
console.log(`Gotowe: ikony, manifest i ${all.length} obrazków podglądu w public/.`);
