// Ekrany, które wymagają konta. Strony klientów (/r, /wizyta, /oferta), dokumenty i strony branż są otwarte dla każdego.
export const SCREENS = ["/admin", "/calendar", "/clients", "/company", "/content", "/inbox", "/integrations", "/knowledge", "/onboarding", "/plakat", "/plans", "/pomoc", "/quotes", "/settings", "/social", "/statistics", "/style", "/workspace"];

export const needsAccount = path => SCREENS.some(screen => path === screen || path.startsWith(`${screen}/`));

/** Adres powrotu po zalogowaniu. Tylko ekran tej aplikacji: link z obcym adresem nie może nikogo stąd wyprowadzić. */
export function safeNext(value) {
  if (typeof value !== "string" || value.length > 500 || !/^\/[a-z]/.test(value) || /[\\\s\u0000-\u001f]/.test(value)) return "";
  const path = value.split(/[?#]/)[0];
  return needsAccount(path) && !path.split("/").includes("..") ? value : "";
}

export const loginAddress = (path, search = "") => `/?auth=login&next=${encodeURIComponent(path + search)}`;
