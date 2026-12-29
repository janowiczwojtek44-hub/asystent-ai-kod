import { strayLetters } from "../ai/fallback.mjs";

const STYLES = new Set(["educational", "fact", "offer", "customer_story", "service_showcase", "engagement_question", "announcement", "promotion", "guide", "behind_scenes", "seasonal"]);

function tokens(text) { return new Set((text.toLocaleLowerCase("pl-PL").match(/[\p{L}\p{N}]{3,}/gu) || [])); }
function tooSimilar(left, right) {
  if (left.trim().toLocaleLowerCase("pl-PL") === right.trim().toLocaleLowerCase("pl-PL")) return true;
  const a = tokens(left), b = tokens(right);
  if (!a.size || !b.size) return false;
  let intersection = 0;
  for (const token of a) if (b.has(token)) intersection++;
  return intersection / (a.size + b.size - intersection) >= 0.72;
}

/**
 * Validate model output. Darmowe modele często zwracają o jeden szkic za mało albo
 * powtórkę, więc zachowujemy poprawne szkice (do żądanej liczby na kanał) zamiast
 * odrzucać całą paczkę. Błąd tylko wtedy, gdy nie zostaje nic.
 */
export function parseScheduledPostSuggestions(value, { platforms, countPerPlatform, history = [], photoRefs = [], source = "" }) {
  const allowedPhotos = new Set(photoRefs);
  let parsed = value;
  if (typeof value === "string") {
    try { parsed = JSON.parse(value); } catch { throw new Error("invalid_json"); }
  }
  const rows = Array.isArray(parsed) ? parsed : parsed?.suggestions;
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("invalid_count");
  const output = [];
  let duplicates = 0;
  for (const platform of platforms) {
    const previous = history.filter(row => row.platform === platform).map(row => row.body).filter(value => typeof value === "string");
    let index = 0;
    for (const row of rows.filter(item => item?.platform === platform)) {
      if (index >= countPerPlatform) break;
      const body = typeof row.body === "string" ? row.body.trim() : "";
      if (!body || body.length > 10000 || !STYLES.has(row.style) || strayLetters(body, source)) continue;
      if (previous.some(existing => tooSimilar(existing, body))) { duplicates++; continue; }
      previous.push(body);
      index++;
      // Zdjęcie z galerii tylko wtedy, gdy model podał istniejący ref.
      const photo = typeof row.photo === "string" && allowedPhotos.has(row.photo.trim()) ? row.photo.trim() : null;
      output.push({ platform, body, style: row.style, index, photo });
    }
  }
  if (!output.length) throw new Error(duplicates ? "duplicate_content" : rows.some(row => platforms.includes(row?.platform)) ? "invalid_item" : "invalid_platform");
  return output;
}
