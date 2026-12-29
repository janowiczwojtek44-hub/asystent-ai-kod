export function getSupabasePublicConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !key || /your-project|your-anon|placeholder/i.test(`${url} ${key}`)) return null;

  try {
    const parsed = new URL(url);
    const isLocal = parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname);
    if (parsed.protocol !== "https:" && !isLocal) return null;
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;

    const isPublishableKey = key.startsWith("sb_publishable_") && key.length >= 30;
    const isLegacyAnonJwt = /^eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key) && key.length >= 80;
    if (!isPublishableKey && !isLegacyAnonJwt) return null;
    return { url: parsed.origin, key };
  } catch {
    return null;
  }
}
