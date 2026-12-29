// Prośba o opinię w Google: link z wizytówki Google (Profil firmy w Google → „Poproś o opinie”)
// i gotowy, krótki tekst do wysłania klientowi. Bez AI i bez kosztów.

const GOOGLE_HOSTS = new Set(["g.page", "maps.app.goo.gl", "goo.gl", "search.google.com", "www.google.com", "google.com", "maps.google.com", "www.google.pl", "google.pl", "g.co"]);

/** Link do opinii w jednej postaci albo "" dla pustego pola. Rzuca błąd, gdy to nie jest link Google. */
export function normalizeReviewUrl(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  if (raw.length > 500) throw new Error("Ten link jest za długi. Wklej link do opinii z Google.");
  let url;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`); } catch { throw new Error("Wklej link do opinii z Google, np. g.page/r/…/review."); }
  if (url.protocol !== "https:" || !GOOGLE_HOSTS.has(url.hostname.toLowerCase()) || url.username || url.password) {
    throw new Error("Wklej link do opinii z Google, np. g.page/r/…/review.");
  }
  const normalized = url.toString();
  // Znaki spoza ASCII są kodowane (ą → %C4%85), więc liczymy długość dopiero po normalizacji — tak jak baza.
  if (normalized.length > 500) throw new Error("Ten link jest za długi. Wklej krótki link do opinii z Google, np. g.page/r/…/review.");
  return normalized;
}

/** Gotowa wiadomość z prośbą o opinię. Właściciel może ją poprawić przed wysłaniem. */
export function reviewRequestText({ businessName = "", url }) {
  return `${reviewParagraph({ businessName, url })} Pozdrawiamy!`;
}

function reviewParagraph({ businessName = "", url }) {
  const name = String(businessName || "").trim();
  return `Dziękujemy, że ${name ? `wybrali Państwo ${name}` : "byli Państwo u nas"}! Jeśli wszystko się podobało, będziemy bardzo wdzięczni za krótką opinię w Google — zajmie to minutę: ${url}\nTo bardzo pomaga małej firmie.`;
}

const SIGN_OFF = /^(serdecznie\s+)?(pozdrawiam(y)?|z poważaniem|z wyrazami szacunku|łączę pozdrowienia|miłego dnia)\b/i;

/**
 * Szkic odpowiedzi z prośbą o opinię: wstawioną raz, przed podpisem (bez drugiego „Pozdrawiamy”).
 * Gdy szkic nie ma podpisu, prośba idzie na koniec razem z pozdrowieniem.
 */
export function withReviewRequest(draft, { businessName = "", url }) {
  const text = String(draft || "").trim();
  if (!text) return reviewRequestText({ businessName, url });
  if (url && text.includes(url)) return text;
  const lines = text.split("\n");
  for (let index = lines.length - 1; index >= Math.max(1, lines.length - 4); index -= 1) {
    if (!SIGN_OFF.test(lines[index].trim())) continue;
    return `${lines.slice(0, index).join("\n").trimEnd()}\n\n${reviewParagraph({ businessName, url })}\n\n${lines.slice(index).join("\n")}`;
  }
  return `${text}\n\n${reviewRequestText({ businessName, url })}`;
}
