export function normalizeWebsiteUrl(value) {
  if (typeof value !== "string") throw new Error("WEBSITE_URL_INVALID");
  const input = value.trim();
  if (!input) return "";
  if (input.length > 500 || /[\s<>]/.test(input)) throw new Error("WEBSITE_URL_INVALID");
  const candidate = /^[a-z][a-z\d+.-]*:\/\//i.test(input) ? input : `https://${input}`;
  let url;
  try { url = new URL(candidate); } catch { throw new Error("WEBSITE_URL_INVALID"); }
  if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password) throw new Error("WEBSITE_URL_INVALID");
  return url.toString();
}
