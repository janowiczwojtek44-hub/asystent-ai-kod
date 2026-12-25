export const OPENROUTER_AUTH_URL: string;
export const OPENROUTER_KEYS_URL: string;
export const OPENROUTER_KEY_INFO_URL: string;
export const OAUTH_CALLBACK_PATH: string;
export const OAUTH_COOKIE: string;
export function createPkcePair(): { verifier: string; challenge: string; state: string };
export function challengeFor(verifier: string): string;
export function buildAuthorizeUrl(options: { callbackUrl: string; challenge: string; state: string }): string;
export function encodeOauthCookie(options: { verifier: string; state: string; organizationId: string; userId: string; now?: number }): string;
export function decodeOauthCookie(value: string | undefined | null, now?: number): { verifier: string; state: string; organizationId: string; userId: string } | null;
export class OauthExchangeError extends Error { code: string; }
export function exchangeOpenRouterCode(options: { code: string; verifier: string; fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<string>;
export function openRouterDailyLimit(key: string, options?: { fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<number>;
