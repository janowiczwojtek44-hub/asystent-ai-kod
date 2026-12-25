// „Połącz AI”: logowanie przez OpenRouter (OAuth PKCE), bez kopiowania klucza.
// https://openrouter.ai/docs/guides/overview/auth/oauth
import { createHash, randomBytes } from "node:crypto";
import { FREE_DAILY_LIMIT, PAID_TIER_DAILY_LIMIT } from "./models.mjs";

export const OPENROUTER_AUTH_URL = "https://openrouter.ai/auth";
export const OPENROUTER_KEYS_URL = "https://openrouter.ai/api/v1/auth/keys";
export const OPENROUTER_KEY_INFO_URL = "https://openrouter.ai/api/v1/key";
export const OAUTH_CALLBACK_PATH = "/api/ai/openrouter/callback";
export const OAUTH_COOKIE = "openrouter_pkce";

const base64url = buffer => Buffer.from(buffer).toString("base64url");

/** Para PKCE: losowy weryfikator i jego skrót SHA-256 (metoda S256). */
export function createPkcePair() {
  const verifier = base64url(randomBytes(48));
  return { verifier, challenge: challengeFor(verifier), state: base64url(randomBytes(24)) };
}

export function challengeFor(verifier) {
  return base64url(createHash("sha256").update(verifier).digest());
}

export function buildAuthorizeUrl({ callbackUrl, challenge, state }) {
  const url = new URL(OPENROUTER_AUTH_URL);
  url.search = new URLSearchParams({ callback_url: callbackUrl, code_challenge: challenge, code_challenge_method: "S256", state, key_label: "Asystent AI" }).toString();
  return url.toString();
}

/** Ciasteczko z weryfikatorem: tylko na czas logowania, powiązane z firmą i użytkownikiem. */
export function encodeOauthCookie({ verifier, state, organizationId, userId, now = Date.now() }) {
  return base64url(JSON.stringify({ v: verifier, s: state, o: organizationId, u: userId, t: now }));
}

export function decodeOauthCookie(value, now = Date.now()) {
  try {
    const parsed = JSON.parse(Buffer.from(String(value || ""), "base64url").toString("utf8"));
    if (!parsed || typeof parsed.v !== "string" || typeof parsed.s !== "string" || typeof parsed.o !== "string" || typeof parsed.u !== "string") return null;
    if (!Number.isFinite(parsed.t) || now - parsed.t > 15 * 60 * 1000) return null;
    return { verifier: parsed.v, state: parsed.s, organizationId: parsed.o, userId: parsed.u };
  } catch { return null; }
}

export class OauthExchangeError extends Error {
  constructor(code) { super(code); this.name = "OauthExchangeError"; this.code = code; }
}

/** Wymienia jednorazowy kod na klucz API użytkownika. */
export async function exchangeOpenRouterCode({ code, verifier, fetchImpl = fetch, timeoutMs = 15000 }) {
  let response;
  try {
    response = await fetchImpl(OPENROUTER_KEYS_URL, {
      method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" }),
    });
  } catch { throw new OauthExchangeError("network"); }
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new OauthExchangeError(response.status === 403 ? "expired" : "exchange");
  const key = typeof payload?.key === "string" ? payload.key.trim() : "";
  if (key.length < 20 || key.length > 512) throw new OauthExchangeError("exchange");
  return key;
}

/** Dzienny limit darmowych modeli dla klucza: 50, a po doładowaniu konta 1000. */
export async function openRouterDailyLimit(key, { fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  try {
    const response = await fetchImpl(OPENROUTER_KEY_INFO_URL, { headers: { Authorization: `Bearer ${key}` }, cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return FREE_DAILY_LIMIT;
    const payload = await response.json().catch(() => null);
    return payload?.data?.is_free_tier === false ? PAID_TIER_DAILY_LIMIT : FREE_DAILY_LIMIT;
  } catch { return FREE_DAILY_LIMIT; }
}
