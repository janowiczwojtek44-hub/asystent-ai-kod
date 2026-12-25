export const DEFAULT_APP_URL = "https://asystent-ai-app.asystent-ai.workers.dev";

/**
 * Publiczny adres aplikacji (bez końcowego ukośnika).
 * Zła wartość NEXT_PUBLIC_APP_URL (np. sam identyfikator projektu) nie może zepsuć
 * linków do ofert ani metadanych, więc przyjmujemy tylko pełny adres http(s).
 */
export function resolveAppUrl(raw) {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (value) {
    try {
      const url = new URL(value);
      if (url.protocol === "https:" || url.protocol === "http:") return url.origin;
    } catch { /* fall through */ }
  }
  return DEFAULT_APP_URL;
}

export function appUrl() {
  return resolveAppUrl(process.env.NEXT_PUBLIC_APP_URL);
}
