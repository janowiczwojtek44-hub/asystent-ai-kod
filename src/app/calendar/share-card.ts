import type { ShareRow } from "@/lib/booking/share.mjs";
import { skyScene, sunTimes } from "@/lib/ui/sky.mjs";

export type CardFormat = "story" | "post";
export type SkyMood = "dawn" | "day" | "dusk" | "night";
export type CardData = { heading: string; detail: string; rows: ShareRow[]; empty: string; more: string; business: string; lines: string[]; day: string; mood: SkyMood; logo?: HTMLImageElement | null };

/** Relacja 9:16 i post 4:5: największe formaty, jakie Facebook i Instagram pokazują bez przycinania. */
export const CARD_SIZE: Record<CardFormat, { width: number; height: number }> = { story: { width: 1080, height: 1920 }, post: { width: 1080, height: 1350 } };
export const MOODS: Array<{ value: SkyMood; label: string }> = [{ value: "dawn", label: "Świt" }, { value: "day", label: "Dzień" }, { value: "dusk", label: "Zachód" }, { value: "night", label: "Noc" }];

/** Prawdziwe kolory nieba tego dnia o wybranej porze. */
export function moodScene(day: string, mood: SkyMood) {
  const { sunrise, sunset, dusk } = sunTimes(day);
  return skyScene(day, mood === "dawn" ? sunrise - 4 : mood === "day" ? 720 : mood === "dusk" ? sunset + 4 : dusk + 110);
}

type Pen = CanvasRenderingContext2D;
const MARGIN = 64, GROUND = "#0d1122", INK = "#14182b", MUTED = "#656c84";
const font = (pen: Pen, size: number, weight: number, family: string) => { pen.font = `${weight} ${Math.round(size * 10) / 10}px ${family}`; if ("letterSpacing" in pen) pen.letterSpacing = weight > 700 ? `${-size * 0.022}px` : "0px"; };

/** Krój z aplikacji musi być wczytany, zanim narysujemy nim tekst. */
export async function cardFont() {
  const family = getComputedStyle(document.documentElement).getPropertyValue("--font-onest").trim() || "sans-serif";
  await Promise.all([500, 800].map(weight => document.fonts.load(`${weight} 60px ${family}`, "Zażółć gęślą jaźń 0123"))).catch(() => null);
  return family;
}

/** Tekst w najwyżej dwóch wierszach; gdy się nie mieści, zmniejszamy go zamiast ucinać. */
function headline(pen: Pen, text: string, width: number, size: number, family: string) {
  for (let current = size; ; current *= 0.94) {
    font(pen, current, 800, family);
    const lines: string[] = [];
    for (const word of text.split(/\s+/)) {
      const last = lines.at(-1);
      if (last !== undefined && pen.measureText(`${last} ${word}`).width <= width) lines[lines.length - 1] = `${last} ${word}`; else lines.push(word);
    }
    if (current < 40 || (lines.length <= 2 && lines.every(line => pen.measureText(line).width <= width))) return { lines: lines.slice(0, 3), size: current };
  }
}
function fitted(pen: Pen, text: string, width: number, size: number, weight: number, family: string) {
  font(pen, size, weight, family);
  const wide = pen.measureText(text).width;
  if (wide > width) font(pen, size * width / wide, weight, family);
}

type Piece = { text: string; x: number; y: number; width: number; pill: boolean };
type Line = { title: string; top: number; height: number; pieces: Piece[]; titleY: number };
/** Układ wierszy z godzinami przy danej skali: tytuł obok, a gdy jest długi (nazwa pokoju), nad godzinami. */
function arrange(pen: Pen, rows: ShareRow[], width: number, scale: number, family: string) {
  const pill = 58 * scale, gap = 10 * scale, padding = 16 * scale, space = 22 * scale, titleSize = 36 * scale;
  font(pen, titleSize, 800, family);
  const widest = Math.max(0, ...rows.map(row => pen.measureText(row.title).width)), beside = widest <= width * 0.34, left = beside ? widest + 28 * scale : 0;
  let top = 0;
  const lines = rows.map((row): Line => {
    const start = top + space + (beside ? 0 : titleSize + 16 * scale), pieces: Piece[] = [];
    let x = left, y = start;
    font(pen, 31 * scale, 600, family);
    for (const text of [...row.items.map(item => item.label), ...(row.more ? ["i inne"] : [])]) {
      const isPill = !(row.more && text === "i inne"), wide = pen.measureText(text).width + (isPill ? padding * 2 : 0);
      if (x > left && x + wide > width) { if (!isPill) continue; x = left; y += pill + gap; }
      pieces.push({ text, x, y, width: wide, pill: isPill });
      x += wide + gap;
    }
    const height = y + pill + space - top, line = { title: row.title, top, height, pieces, titleY: beside ? top + space + pill / 2 : top + space + titleSize / 2 };
    top += height;
    return line;
  });
  return { lines, height: top, pill, padding, titleSize, scale };
}

function disc(pen: Pen, x: number, y: number, radius: number, color: string, glow: string) {
  const halo = pen.createRadialGradient(x, y, radius * 0.6, x, y, radius * 5);
  halo.addColorStop(0, `${glow}a6`); halo.addColorStop(0.35, `${glow}38`); halo.addColorStop(1, `${glow}00`);
  pen.fillStyle = halo; pen.fillRect(x - radius * 5, y - radius * 5, radius * 10, radius * 10);
  pen.fillStyle = color; pen.beginPath(); pen.arc(x, y, radius, 0, Math.PI * 2); pen.fill();
}

/** Rysuje grafikę „Wolne terminy”. Kartka rośnie z liczbą wierszy, a niebo zostaje widoczne dookoła. */
export function drawCard(canvas: HTMLCanvasElement, data: CardData, format: CardFormat, family: string) {
  const { width, height } = CARD_SIZE[format], pen = canvas.getContext("2d");
  if (!pen) return;
  canvas.width = width; canvas.height = height;
  // W relacji góra i dół są zasłonięte przyciskami Instagrama, więc treść trzyma się środka.
  const story = format === "story", horizon = story ? height - 452 : height - 226, start = story ? 262 : 84, inner = width - MARGIN * 2;
  const sky = moodScene(data.day, data.mood), low = data.mood === "dawn" || data.mood === "dusk";
  const air = pen.createLinearGradient(0, 0, 0, horizon);
  air.addColorStop(0, sky.top); air.addColorStop(0.58, sky.mid); air.addColorStop(1, sky.low);
  pen.fillStyle = air; pen.fillRect(0, 0, width, height);

  if (sky.stars > 0) {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let index = 0; index < 120; index++) {
      const x = random() * width, y = random() * horizon * 0.86, size = 1.2 + random() * 2.1;
      pen.globalAlpha = sky.stars * (0.3 + random() * 0.65); pen.fillStyle = "#ffffff"; pen.beginPath(); pen.arc(x, y, size, 0, Math.PI * 2); pen.fill();
    }
    pen.globalAlpha = 1;
  }
  if (data.mood === "night") {
    disc(pen, width - 168, start + 66, 58, "#f3efdc", "#cdd6ff");
    pen.fillStyle = "#dcd7c4";
    for (const [dx, dy, radius] of [[-20, -18, 10], [15, 12, 15], [22, -26, 7], [-14, 27, 6]]) { pen.beginPath(); pen.arc(width - 168 + dx, start + 66 + dy, radius, 0, Math.PI * 2); pen.fill(); }
  }
  else disc(pen, low ? (data.mood === "dawn" ? 214 : width - 230) : width - 168, low ? horizon - 34 : start + 66, low ? 84 : 66, low ? "#fff0cf" : "#fffbe9", low ? "#ffd08a" : "#fff3c4");

  // Horyzont: dalsze i bliższe wzgórze.
  const hill = (points: number[], color: string) => { pen.fillStyle = color; pen.beginPath(); pen.moveTo(0, height); pen.lineTo(0, points[0]); pen.bezierCurveTo(width * 0.3, points[1], width * 0.66, points[2], width, points[3]); pen.lineTo(width, height); pen.closePath(); pen.fill(); };
  pen.globalAlpha = 0.42; hill([horizon - 6, horizon - 78, horizon + 44, horizon - 34], GROUND); pen.globalAlpha = 1;
  hill([horizon + 26, horizon + 34, horizon - 40, horizon + 12], GROUND);

  // Nagłówek na niebie.
  pen.textBaseline = "alphabetic"; pen.textAlign = "left"; pen.fillStyle = "#ffffff";
  const title = headline(pen, data.heading, inner - 190, story ? 116 : 106, family);
  let y = start;
  pen.shadowColor = "rgba(12, 18, 48, .28)"; pen.shadowBlur = 26;
  for (const line of title.lines) { y += title.size * 0.98; pen.fillText(line, MARGIN - 4, y); }
  if (data.detail) { fitted(pen, data.detail, inner - 60, 46, 600, family); y += 70; pen.fillText(data.detail, MARGIN, y); }
  pen.shadowColor = "transparent"; pen.shadowBlur = 0;

  // Kartka z wierszami: najpierw największa skala, przy której wszystko się mieści.
  const top = y + (story ? 58 : 48), room = horizon - (low ? 118 : 74) - top, pad = 34, sheet = inner - pad * 2;
  let rows = data.rows, cut = false, plan = arrange(pen, rows, sheet, story ? 1.4 : 1.16, family);
  const tail = () => cut ? 58 : 0, fits = () => plan.height + tail() + 24 <= room;
  while (!fits()) {
    if (plan.scale > 0.86) plan = arrange(pen, rows, sheet, plan.scale - 0.04, family);
    else if (rows.length > 1) { rows = rows.slice(0, -1); cut = true; plan = arrange(pen, rows, sheet, 1, family); }
    else break;
  }
  const paper = rows.length ? plan.height + tail() + 24 : 190;
  pen.shadowColor = "rgba(9, 13, 36, .34)"; pen.shadowBlur = 56; pen.shadowOffsetY = 22; pen.fillStyle = "#ffffff";
  pen.beginPath(); pen.roundRect(MARGIN, top, inner, paper, 34); pen.fill();
  pen.shadowColor = "transparent"; pen.shadowBlur = 0; pen.shadowOffsetY = 0;
  pen.textBaseline = "middle";
  const x0 = MARGIN + pad, y0 = top + 12;
  if (!rows.length) { fitted(pen, data.empty, sheet, 40, 600, family); pen.fillStyle = INK; pen.fillText(data.empty, x0, top + paper / 2); }
  plan.lines.forEach((line, index) => {
    if (!rows.length) return;
    if (index) { pen.fillStyle = "#dde0ea"; pen.fillRect(x0, y0 + line.top - 1, sheet, 3); }
    pen.fillStyle = INK; fitted(pen, line.title, sheet, plan.titleSize, 800, family); pen.fillText(line.title, x0, y0 + line.titleY + 2);
    for (const piece of line.pieces) {
      if (piece.pill) { pen.fillStyle = "#e6eefc"; pen.beginPath(); pen.roundRect(x0 + piece.x, y0 + piece.y, piece.width, plan.pill, 14 * plan.scale); pen.fill(); }
      font(pen, 31 * plan.scale, 600, family); pen.fillStyle = piece.pill ? "#1c3566" : MUTED;
      pen.fillText(piece.text, x0 + piece.x + (piece.pill ? plan.padding : 4), y0 + piece.y + plan.pill / 2 + 2);
    }
  });
  if (cut) { font(pen, 29, 600, family); pen.fillStyle = MUTED; pen.fillText(data.more, x0, y0 + plan.height + 26); }

  // Podpis firmy na ziemi.
  pen.textBaseline = "alphabetic"; pen.fillStyle = "#ffffff";
  let foot = horizon + (story ? 106 : 98);
  const tile = data.logo ? 132 : 0, left = MARGIN + (tile && tile + 30), rest = inner - (left - MARGIN);
  if (data.logo) {
    const x = MARGIN, y = foot - 44, fit = Math.min(tile / data.logo.naturalWidth, tile / data.logo.naturalHeight), wide = data.logo.naturalWidth * fit, tall = data.logo.naturalHeight * fit;
    pen.save(); pen.beginPath(); pen.roundRect(x, y, tile, tile, 28); pen.fill(); pen.clip();
    pen.drawImage(data.logo, x + (tile - wide) / 2, y + (tile - tall) / 2, wide, tall); pen.restore();
  }
  fitted(pen, data.business, rest, 48, 800, family); pen.fillText(data.business, left, foot);
  for (const line of data.lines.slice(0, 2)) { foot += 50; fitted(pen, line, rest, 32, 500, family); pen.fillStyle = "#c3cae2"; pen.fillText(line, left, foot); }
}

export const cardFile = (canvas: HTMLCanvasElement, name: string) => new Promise<File>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(new File([blob], name, { type: "image/jpeg" })) : reject(new Error("Nie udało się przygotować grafiki.")), "image/jpeg", 0.92));
