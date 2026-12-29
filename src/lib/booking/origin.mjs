// Skąd klient trafił na stronę rezerwacji. Dzięki temu w Statystykach widać, który kanał przynosi pieniądze.
// Wystarczy krótki znak w linku (?z=instagram) albo to, co przeglądarka i tak podaje. Bez plików cookie i bez śledzenia osób.

export const ORIGINS = ["instagram", "facebook", "whatsapp", "email", "google", "plakat", "powrot", "asystent"];

const CHANNELS = { instagram_dm: "instagram", instagram_comments: "instagram", messenger: "facebook", facebook_comments: "facebook", whatsapp: "whatsapp", gmail: "email", other_email: "email", imap_email: "email" };
/** Kanał skrzynki jako źródło: wiadomość i komentarz z Instagrama to dla właściciela po prostu Instagram. */
export const channelOrigin = channel => Object.hasOwn(CHANNELS, channel) ? CHANNELS[channel] : "";

/** Link do rezerwacji ze znakiem, skąd pochodzi. Bez znanego źródła zostaje taki, jaki był. */
export const withOrigin = (url, origin) => url && ORIGINS.includes(origin) ? `${url}${url.includes("?") ? "&" : "?"}z=${origin}` : url;

const SITES = [
  [/^(mail|poczta|outlook)\./, "email"], [/(^|\.)instagram\.com$/, "instagram"], [/(^|\.)(facebook|messenger|fb)\.com$/, "facebook"],
  [/(^|\.)whatsapp\.com$/, "whatsapp"], [/(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/, "google"],
];
/**
 * Źródło otwartej strony: znak z linku, potem strona, z której klient przyszedł, a na końcu przeglądarka
 * wbudowana w aplikację Instagrama lub Facebooka (tam adres poprzedniej strony bywa pusty).
 */
export function originOf({ search = "", referrer = "", agent = "" } = {}) {
  const mark = new URLSearchParams(search).get("z") || "";
  if (ORIGINS.includes(mark)) return mark;
  let host = "";
  try { host = new URL(referrer).hostname.toLowerCase(); } catch {}
  const site = SITES.find(([pattern]) => pattern.test(host));
  if (site) return site[1];
  return /Instagram/.test(agent) ? "instagram" : /FBAN|FBAV|FB_IAB/.test(agent) ? "facebook" : /WhatsApp/.test(agent) ? "whatsapp" : null;
}
