// Facebook i Instagram w czterech krokach, tak jak Gmail. Dopóki aplikacja Meta nie przejdzie
// weryfikacji (App Review), połączyć mogą się tylko osoby dodane przez nas jako testerzy —
// a Meta dodaje wyłącznie osoby z (darmowym) kontem deweloperskim.

/** Rejestracja darmowego konta deweloperskiego Meta (krok 1). */
export const META_DEVELOPER_SIGNUP_URL = "https://developers.facebook.com/async/registration";
/** Tu klient akceptuje zaproszenie do aplikacji (krok 3). */
export const META_REQUESTS_URL = "https://developers.facebook.com/requests/";

/**
 * Na którym etapie jest firma.
 * - "connected"      Facebook działa
 * - "expired"        był połączony, ale połączenie wygasło
 * - "ready"          zaprosiliśmy konto (albo aplikacja jest otwarta) — można zaakceptować i połączyć
 * - "returning"      firma łączyła już Facebooka i go rozłączyła: kroki ma za sobą, łączy jednym kliknięciem
 * - "waiting"        zgłoszenie wysłane, czekamy na dodanie
 * - "not_requested"  trzeba nam wysłać link do profilu
 */
export function metaAccessStage({ openAccess = false, request = null, integrationStatus = null, connectedBefore = false } = {}) {
  if (integrationStatus === "connected") return "connected";
  if (integrationStatus) return "expired";
  if (connectedBefore) return "returning";
  if (openAccess || request?.status === "invited") return "ready";
  if (request?.status === "pending") return "waiting";
  return "not_requested";
}

const RESERVED = new Set(["groups", "pages", "share", "watch", "events", "marketplace", "gaming", "reel", "reels", "stories", "photo", "photos",
  "video", "videos", "login", "help", "settings", "messages", "notifications", "friends", "hashtag", "search", "home.php", "story.php", "permalink.php"]);
const USERNAME = /^[a-z0-9.]{5,50}$/;
/** Facebook nie pozwala, by nazwa użytkownika kończyła się końcówką domeny — to raczej adres strony www. */
const DOMAIN_ENDING = /\.(pl|com|net|org|eu|info|biz|io|de|uk)$/i;
const NUMERIC_ID = /^\d{5,20}$/;

/**
 * Link do prywatnego profilu na Facebooku w jednej postaci, albo "" gdy to nie jest profil
 * (grupa, strona udostępnienia, obca domena). Przyjmuje też samą nazwę użytkownika.
 */
export function normalizeFacebookProfileUrl(value) {
  const raw = String(value || "").trim();
  if (!raw || raw.length > 300) return "";
  if (USERNAME.test(raw.toLowerCase()) && !raw.includes("facebook")) return DOMAIN_ENDING.test(raw) ? "" : `https://www.facebook.com/${raw.toLowerCase()}`;
  let url;
  try { url = new URL(/^[a-z]+:/i.test(raw) ? raw : `https://${raw}`); } catch { return ""; }
  if (!["http:", "https:"].includes(url.protocol)) return "";
  const host = url.hostname.toLowerCase();
  if (!["facebook.com", "www.facebook.com", "m.facebook.com", "web.facebook.com", "fb.com", "www.fb.com"].includes(host)) return "";
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length === 1 && parts[0].toLowerCase() === "profile.php") {
    const id = url.searchParams.get("id") || "";
    return NUMERIC_ID.test(id) ? `https://www.facebook.com/profile.php?id=${id}` : "";
  }
  if (parts.length === 3 && parts[0].toLowerCase() === "people" && NUMERIC_ID.test(parts[2])) return `https://www.facebook.com/profile.php?id=${parts[2]}`;
  if (parts.length !== 1) return "";
  const name = parts[0].toLowerCase();
  if (RESERVED.has(name) || !USERNAME.test(name) || DOMAIN_ENDING.test(name)) return "";
  return `https://www.facebook.com/${name}`;
}

/** Podpowiedź, gdy link nie jest adresem profilu — mówi, co poprawić, zamiast samego „błędny link”. */
export function facebookProfileUrlHint(value) {
  const raw = String(value || "").trim().toLowerCase();
  const example = "np. facebook.com/jan.kowalski";
  if (/(^|\/)share\//.test(raw)) return `To link z przycisku „Udostępnij”, a nie adres profilu. Otwórz swój profil na Facebooku w przeglądarce i skopiuj adres z paska, ${example}.`;
  if (/\/groups?\//.test(raw) || raw.endsWith("/groups")) return `To link do grupy. Wklej link do swojego prywatnego profilu, ${example}.`;
  if (!raw.includes("facebook") && !raw.includes("fb.com") && DOMAIN_ENDING.test(raw.replace(/\/+$/, ""))) return `To wygląda na adres strony internetowej. Wklej link do swojego profilu na Facebooku, ${example}.`;
  return `Wklej link do swojego profilu, ${example}. Link do strony firmy albo grupy nie zadziała.`;
}

/** To, co administrator wpisuje w Meta (Role → Dodaj osoby → Testerzy): nazwa użytkownika albo numer profilu. */
export function facebookProfileHandle(profileUrl) {
  const url = normalizeFacebookProfileUrl(profileUrl);
  if (!url) return "";
  const parsed = new URL(url);
  return parsed.searchParams.get("id") || parsed.pathname.replace(/\//g, "");
}

/** Strona „Role” aplikacji Meta, gdzie dodaje się testerów. Bez poprawnego identyfikatora — lista aplikacji. */
export function metaAppRolesUrl(appId) {
  const id = String(appId || "").trim();
  return /^\d{5,20}$/.test(id) ? `https://developers.facebook.com/apps/${id}/roles/roles/` : "https://developers.facebook.com/apps/";
}
