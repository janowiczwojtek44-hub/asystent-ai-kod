// Jak pokazać klientowi pozycję z oferty: cechy, opis i zdjęcia. Bez dostępu do bazy.
import { fitInto, photoHref, PHOTO_SIZES } from "./photos.mjs";

/** „Prywatna łazienka” w środku zdania zaczyna się małą literą, „Wi-Fi” i „TV” zostają. */
const inSentence = text => /^\p{Lu}[^\p{Lu}]*$/u.test(text.split(" ")[0]) ? text.charAt(0).toLocaleLowerCase("pl") + text.slice(1) : text;
export const featureLine = (features, limit = features.length) => features.slice(0, limit).map(inSentence).join(", ");

/** Krótkie dane po przecinku. Liczba i jej jednostka zostają w jednej linii. */
export const factLine = parts => parts.filter(Boolean).join(", ").replace(/(\d) (?=zł|os[.oó]|godz|min)/g, "$1\u00a0");
/** Hasło wpisane przez właściciela: bez zbędnych spacji i z wielkiej litery, jak gotowe. */
export const ownFeature = text => { const clean = text.trim().replace(/\s+/g, " "); return /^\p{Ll}[^\p{Lu}]*$/u.test(clean.split(" ")[0]) ? clean.charAt(0).toLocaleUpperCase("pl") + clean.slice(1) : clean; };

/** Ile haseł można dodać do jednej pozycji. Tyle samo pilnuje baza (0100). */
export const MAX_FEATURES = 30;
/** „grill, wspólna kuchnia; sauna” to trzy hasła. */
export const splitFeatures = text => String(text || "").split(/[,;\n]+/).map(ownFeature).filter(Boolean);
/** Hasła wymyślone przez firmę przy innych pozycjach. Podpowiadamy je przy następnej, żeby nie wpisywać ich drugi raz. */
export function rememberedFeatures(items, ready) {
  const known = new Set(ready.map(item => item.toLowerCase())), own = [];
  for (const item of items.flatMap(entry => entry.features || [])) if (!known.has(item.toLowerCase())) { known.add(item.toLowerCase()); own.push(item); }
  return own.slice(0, 60);
}

/** Czy jest co otworzyć poza tym, co widać już na liście. */
export const hasDetails = ({ description, features, photos, units = [] }) => photos.length > 0 || units.length > 0 || features.length > 0 || description.length > 120 || description.split("\n").length > 2;

/** Adresy obu rozmiarów. Przeglądarka sama bierze mniejszy, gdy wystarcza. url: gotowy obrazek z przykładu na stronie głównej. */
export function photoSet({ id, width, height, url }) {
  if (url) return { src: url, srcSet: undefined };
  const small = fitInto(width, height, PHOTO_SIZES.small.side).width;
  return { src: photoHref(id, true), srcSet: small < width ? `${photoHref(id, true)} ${small}w, ${photoHref(id)} ${width}w` : undefined };
}
