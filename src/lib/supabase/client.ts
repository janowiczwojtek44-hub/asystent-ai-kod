import { createBrowserClient } from "@supabase/ssr";
import { getSupabasePublicConfig } from "@/lib/supabase/config";

export function createClient() {
  const config = getSupabasePublicConfig();
  if (!config) throw new Error("Supabase nie jest skonfigurowany. Uzupełnij prawdziwy URL projektu i klucz publiczny w pliku .env.local, a potem uruchom aplikację ponownie.");
  // Ciasteczko z sesją tylko po szyfrowanym połączeniu. Lokalnie aplikacja działa po http.
  return createBrowserClient(config.url, config.key, { cookieOptions: { secure: process.env.NODE_ENV === "production" } });
}
