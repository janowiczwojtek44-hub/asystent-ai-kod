const VARIANT_KEYS = ["variant_1", "variant_2", "variant_3"];

export function extractResponseText(output) {
  if (!Array.isArray(output)) return "";
  return output
    .flatMap(item => Array.isArray(item?.content) ? item.content : [])
    .filter(item => item?.type === "output_text" && typeof item.text === "string")
    .map(item => item.text.trim())
    .filter(Boolean)
    .join("\n");
}

function tooSimilar(left, right) {
  const words = text => new Set((text.toLocaleLowerCase("pl-PL").match(/[\p{L}\p{N}]{3,}/gu) || []));
  const a = words(left), b = words(right);
  if (!a.size || !b.size) return false;
  let common = 0;
  for (const word of a) if (b.has(word)) common++;
  return common / (a.size + b.size - common) >= 0.72;
}

export function parsePostVariants(raw, { history = [] } = {}) {
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  const variants = VARIANT_KEYS.map(key => value[key]);
  if (variants.some(item => typeof item !== "string" || !item.trim() || item.trim().length > 10000)) return null;
  const normalized = variants.map(item => item.trim().replace(/\s+/g, " ").toLocaleLowerCase("pl"));
  if (new Set(normalized).size !== variants.length) return null;
  const prior = history.filter(item => typeof item === "string");
  if (variants.some(variant => prior.some(previous => tooSimilar(variant.trim(), previous)))) return null;
  return variants.map(item => item.trim());
}
