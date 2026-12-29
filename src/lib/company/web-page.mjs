// Bezpieczne pobieranie strony internetowej firmy i adresy e-mail, które na niej są.
// Tylko http(s), publiczne nazwy hostów, standardowe porty; przekierowania sprawdzane ręcznie.

import { hostReach, isPublicName } from "../net/public-address.mjs";

const MAX_BYTES = 400 * 1024;
const MAX_REDIRECTS = 3;
const NOISE = /(example\.|sentry|wixpress|domain\.(com|pl)|email\.(com|pl)|yourdomain|twojadomena|test\.|@2x|\.(png|jpe?g|gif|webp|svg|css|js)$)/i;

export function isFetchableUrl(value) {
  let url;
  try { url = new URL(String(value)); } catch { return false; }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return false;
  if (url.port && !["80", "443"].includes(url.port)) return false;
  return isPublicName(url.hostname);
}

const bareHost = host => String(host || "").toLowerCase().replace(/^www\./, "");

/** „%40” → „@”. Zapis, którego nie da się odczytać („100%”), zostaje bez zmian. */
export const decodedUrl = value => { try { return decodeURIComponent(value); } catch { return value; } };

/** Adresy e-mail z HTML (także z mailto: i zapisu „[at]”), najpierw z domeny firmy. */
export function extractEmails(html, siteHost = "") {
  const text = String(html || "").slice(0, MAX_BYTES)
    .replace(/&#64;|&commat;/gi, "@").replace(/(?<!\s)\s*(\[at\]|\(at\)|\{at\})\s*/gi, "@").replace(/(?<!\s)\s*(\[dot\]|\(dot\))\s*/gi, ".");
  const found = new Set();
  for (const match of text.matchAll(/(?:mailto:)?([A-Z0-9._%+-]{1,64}@[A-Z0-9.-]{1,190}\.[A-Z]{2,24})/gi)) {
    const email = decodedUrl(match[1]).toLowerCase().replace(/^\.+|\.+$/g, "");
    if (!NOISE.test(email)) found.add(email);
  }
  const domain = bareHost(siteHost);
  const own = email => domain && (email.endsWith(`@${domain}`) || email.endsWith(`.${domain}`)) ? 0 : 1;
  const generic = email => /^(kontakt|biuro|info|office|hello|recepcja|sekretariat|contact)@/.test(email) ? 0 : 1;
  return [...found].sort((a, b) => own(a) - own(b) || generic(a) - generic(b) || a.localeCompare(b));
}

/** Początek odpowiedzi, najwyżej `max` bajtów. Reszty nie pobieramy. */
export async function readBytes(response, max) {
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks = []; let size = 0;
  while (size < max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); size += value.byteLength;
  }
  reader.cancel().catch(() => {});
  const bytes = new Uint8Array(Math.min(size, max)); let offset = 0;
  for (const chunk of chunks) { const part = chunk.subarray(0, bytes.length - offset); bytes.set(part, offset); offset += part.length; if (offset >= bytes.length) break; }
  return bytes;
}

/** Zwykły fetch, ale tylko do hosta, którego adresy IP są publiczne. */
async function publicFetch(url, init) {
  const reach = await hostReach(new URL(url).hostname);
  if (reach !== "public") throw new Error(`host_${reach}`);
  return fetch(url, init);
}

/** Pobiera publiczny adres. Każde przekierowanie sprawdzamy tak samo jak pierwszy adres, żeby nie zaprowadziło do wnętrza sieci. */
export async function fetchPublic(url, init = {}, fetchImpl = publicFetch) {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isFetchableUrl(current)) return null;
    const response = await fetchImpl(current, { ...init, redirect: "manual" });
    const location = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
    if (!location) return { url: current, response };
    current = new URL(location, current).toString();
  }
  return null;
}

/** Tekst strony internetowej. Null, gdy nie wolno jej pobrać lub się nie udało. */
export async function fetchPage(url, fetchImpl = publicFetch, timeoutMs = 6000) {
  try {
    const page = await fetchPublic(url, { signal: AbortSignal.timeout(timeoutMs), headers: { "User-Agent": "OgarniAI/1.0", Accept: "text/html" } }, fetchImpl);
    if (!page?.response.ok || !/html|text/i.test(page.response.headers.get("content-type") || "text/html")) return null;
    return { url: page.url, html: new TextDecoder("utf-8", { fatal: false }).decode(await readBytes(page.response, MAX_BYTES)) };
  } catch { return null; }
}
