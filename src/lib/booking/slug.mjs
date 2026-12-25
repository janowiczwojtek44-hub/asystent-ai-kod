// Adres strony rezerwacji: /r/nazwa-firmy. Te same zasady pilnuje baza (booking_settings.slug).
const LETTERS = { ł: "l", Ł: "l", ß: "ss", đ: "d", ø: "o", æ: "ae" };

export const plain = value => String(value ?? "").replace(/[łŁßđøæ]/g, letter => LETTERS[letter]).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function slugify(value) {
  const slug = plain(value).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (slug.length <= 48) return slug;
  const cut = slug.slice(0, 48);
  return (cut.lastIndexOf("-") > 20 ? cut.slice(0, cut.lastIndexOf("-")) : cut).replace(/-+$/g, "");
}

export const isValidSlug = value => typeof value === "string" && /^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(value);
