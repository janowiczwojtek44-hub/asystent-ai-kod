export const INSTAGRAM_PERMISSIONS = ["instagram_basic", "instagram_manage_messages", "instagram_manage_comments", "instagram_content_publish"];

/**
 * Ocena połączenia Instagrama na podstawie przyznanych uprawnień i stron.
 * Bez instagram_basic Meta w ogóle nie zwraca konta Instagram przy stronie,
 * więc brak konta może oznaczać brak uprawnienia, a nie brak powiązania.
 */
export function diagnoseInstagram(permissions, pages) {
  const granted = new Set(Array.isArray(permissions) ? permissions : []);
  const missing = INSTAGRAM_PERMISSIONS.filter(permission => !granted.has(permission));
  const list = (Array.isArray(pages) ? pages : []).map(page => ({ name: String(page.name || ""), instagram: page.instagramUsername || null }));
  const linked = list.filter(page => page.instagram);
  const verdict = !list.length ? "no_pages"
    : !granted.has("instagram_basic") ? "missing_permissions"
    : !linked.length ? "not_linked"
    : missing.length ? "partial_permissions"
    : "ok";
  return { verdict, missingPermissions: missing, pages: list };
}
