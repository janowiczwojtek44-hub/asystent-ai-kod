// Odczyt danych firmy z jej strony bez AI: schema.org JSON-LD, meta, linki tel:/mailto:, profile społecznościowe.
// Wynik to tylko podpowiedzi — użytkownik sam decyduje, co wstawić do profilu.
// Strona może być zepsuta albo złośliwa, dlatego każdy fragment czytamy raz: znacznik kończy się przed następnym „<”.

import { decodeEntities, htmlToText } from "../inbox/mail-text.mjs";
import { decodedUrl, extractEmails } from "./web-page.mjs";

/** Elementy o tej nazwie z treścią. Każdego następnego szukamy za końcem poprzedniego. */
function* elements(html, name) {
  const source = String(html || ""), open = new RegExp(`<${name}\\b[^<>]*>`, "gi"), close = new RegExp(`</${name}\\b`, "gi");
  for (let start = open.exec(source); start; start = open.exec(source)) {
    close.lastIndex = open.lastIndex;
    const end = close.exec(source);
    if (!end) return;
    yield { tag: start[0], content: source.slice(open.lastIndex, end.index) };
    open.lastIndex = end.index;
  }
}

const attribute = (tag, name) => { const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag); return found?.[1] ?? found?.[2] ?? ""; };

const clean = (value, limit) => typeof value === "string" ? decodeEntities(value).replace(/\s+/g, " ").trim().slice(0, limit) : "";

/** Wszystkie obiekty JSON-LD ze strony (także z @graph i tablic). */
export function parseJsonLd(html) {
  const nodes = [];
  const visit = value => {
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (!value || typeof value !== "object") return;
    nodes.push(value);
    if (value["@graph"]) visit(value["@graph"]);
  };
  for (const { tag, content } of elements(html, "script")) {
    if (attribute(tag, "type").trim().toLowerCase() !== "application/ld+json") continue;
    try { visit(JSON.parse(content.trim())); } catch { /* uszkodzony blok pomijamy */ }
  }
  return nodes;
}

const typesOf = node => [].concat(node?.["@type"] || []).map(String);
const SKIP_TYPES = /^(WebSite|WebPage|BreadcrumbList|ImageObject|SearchAction|ListItem|SiteNavigationElement|Person|Article|BlogPosting|Product|Offer|ReadAction)$/i;

/** Najlepszy węzeł opisujący firmę: z adresem/telefonem, nie strona ani okruszki. */
export function pickBusiness(nodes) {
  const candidates = nodes.filter(node => typesOf(node).length && !typesOf(node).every(type => SKIP_TYPES.test(type)));
  const score = node => (node.address ? 2 : 0) + (node.telephone ? 2 : 0) + (node.openingHoursSpecification || node.openingHours ? 1 : 0)
    + (typesOf(node).some(type => /LocalBusiness|Store|Restaurant|Salon|Hotel|Clinic|Organization/i.test(type)) ? 1 : 0);
  return candidates.sort((a, b) => score(b) - score(a))[0] || null;
}

export function formatAddress(address) {
  if (!address) return "";
  if (typeof address === "string") return clean(address, 300);
  const item = Array.isArray(address) ? address[0] : address;
  const street = clean(item?.streetAddress, 160);
  const town = [clean(item?.postalCode, 12), clean(item?.addressLocality, 80)].filter(Boolean).join(" ");
  return [street, town].filter(Boolean).join(", ").slice(0, 300);
}

const DAY_INDEX = { mo: 1, monday: 1, tu: 2, tuesday: 2, we: 3, wednesday: 3, th: 4, thursday: 4, fr: 5, friday: 5, sa: 6, saturday: 6, su: 7, sunday: 7 };
const dayOf = value => DAY_INDEX[String(value || "").replace(/^https?:\/\/schema\.org\//i, "").toLowerCase()] || 0;
const time = value => { const match = String(value || "").match(/^(\d{1,2}):(\d{2})/); return match ? `${match[1].padStart(2, "0")}:${match[2]}` : ""; };

/** Godziny pracy (7 dni) z openingHoursSpecification albo openingHours („Mo-Fr 09:00-17:00”). */
export function parseOpeningHours(node) {
  if (!node) return null;
  const days = new Map();
  for (const spec of [].concat(node.openingHoursSpecification || [])) {
    const opens = time(spec?.opens), closes = time(spec?.closes);
    if (!opens || !closes) continue;
    for (const day of [].concat(spec.dayOfWeek || [])) { const index = dayOf(day); if (index) days.set(index, { opens, closes }); }
  }
  for (const entry of [].concat(node.openingHours || [])) {
    for (const part of String(entry).split(/[,;]/)) {
      const match = part.trim().match(/^([A-Za-z]{2})(?:\s*-\s*([A-Za-z]{2}))?\s+(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/);
      if (!match) continue;
      const start = dayOf(match[1]), end = dayOf(match[2] || match[1]);
      if (!start || !end) continue;
      for (let day = start; day <= end; day += 1) days.set(day, { opens: time(match[3]), closes: time(match[4]) });
    }
  }
  if (!days.size) return null;
  return Array.from({ length: 7 }, (_, i) => {
    const saved = days.get(i + 1);
    return saved ? { weekday: i + 1, is_open: true, opens_at: saved.opens, closes_at: saved.closes } : { weekday: i + 1, is_open: false, opens_at: "09:00", closes_at: "17:00" };
  });
}

export function metaContent(html, key) {
  for (const [tag] of String(html || "").matchAll(/<meta\b[^<>]*>/gi)) {
    if ([attribute(tag, "name"), attribute(tag, "property")].some(name => name.toLowerCase() === key.toLowerCase())) return clean(attribute(tag, "content"), 600);
  }
  return "";
}

const SOCIAL = /^https?:\/\/(www\.|m\.|pl-pl\.)?(facebook\.com|instagram\.com|tiktok\.com|linkedin\.com|youtube\.com|x\.com|twitter\.com|booksy\.com)\/(?!sharer|share|intent|dialog|plugins|tr\b|embed)[^\s"'<>]+/i;

export function socialLinks(html) {
  const links = new Set();
  for (const match of String(html || "").matchAll(/href\s*=\s*["']([^"']+)["']/gi)) {
    const href = decodeEntities(match[1]).trim().replace(/\/$/, "");
    if (SOCIAL.test(href) && links.size < 6) links.add(href);
  }
  return [...links];
}

export function phoneFromLinks(html) {
  const match = String(html || "").match(/href\s*=\s*["']tel:([^"']{6,40})["']/i);
  return match ? decodedUrl(match[1]).replace(/[^\d+ ()-]/g, "").trim().slice(0, 40) : "";
}

const INFO = /o-nas|onas|o_nas|about|oferta|offer|uslug|usług|services|cennik|price|pricing|kontakt|contact|faq|pytania/i;
const bareHost = host => String(host || "").toLowerCase().replace(/^www\./, "");

/** Do 4 podstron z informacjami o firmie, w tej samej domenie. */
export function infoLinks(html, baseUrl) {
  let base;
  try { base = new URL(baseUrl); } catch { return []; }
  const links = new Map();
  for (const { tag, content } of elements(html, "a")) {
    const href = attribute(tag, "href"), label = content.slice(0, 200).replace(/<[^<>]*>/g, " ");
    if (!href || !INFO.test(`${href} ${label}`)) continue;
    try {
      const url = new URL(decodeEntities(href), base);
      url.hash = "";
      if (!/^https?:$/.test(url.protocol) || bareHost(url.hostname) !== bareHost(base.hostname)) continue;
      if (url.pathname === base.pathname || /\.(pdf|jpe?g|png|zip|docx?)$/i.test(url.pathname)) continue;
      links.set(url.toString(), true);
    } catch { /* pomijamy */ }
    if (links.size >= 4) break;
  }
  return [...links.keys()];
}

const titleOf = html => clean(elements(html, "title").next().value?.content, 200);

/** Czytelny tekst strony (bez skryptów, stylów i menu), do pokazania AI. */
export function pageText(html, limit = 4000) {
  const text = htmlToText(html, { hidden: ["noscript", "svg", "nav", "header", "iframe", "template"], max: 500_000 });
  return [titleOf(html), text].filter(Boolean).join("\n").replace(/\n{2,}/g, "\n").slice(0, limit).toWellFormed();
}

/** Podpowiedzi z samych znaczników strony (bez AI). Puste pola są pomijane. */
export function extractBasics(pages, websiteUrl = "") {
  const html = pages.map(page => page.html).join("\n");
  const home = pages[0]?.html || "";
  const business = pickBusiness(pages.flatMap(page => parseJsonLd(page.html)));
  const host = (() => { try { return new URL(websiteUrl || pages[0]?.url).hostname; } catch { return ""; } })();
  const siteName = metaContent(home, "og:site_name");
  const title = titleOf(home).split(/\s[|–—-]\s/)[0].trim();
  const emails = extractEmails(html, host);
  const result = {
    business_name: clean(business?.name, 120) || siteName || title,
    description: clean(business?.description, 1200) || metaContent(home, "description") || metaContent(home, "og:description"),
    address: formatAddress(business?.address),
    phone: clean(business?.telephone, 40) || phoneFromLinks(html),
    business_email: clean(business?.email, 200).replace(/^mailto:/i, "").toLowerCase() || emails[0] || "",
    social_links: [...new Set([...[].concat(business?.sameAs || []).filter(link => SOCIAL.test(String(link))), ...socialLinks(html)])].slice(0, 6).join("\n"),
    hours: parseOpeningHours(business),
  };
  return Object.fromEntries(Object.entries(result).filter(([, value]) => Array.isArray(value) ? value.length : Boolean(value)));
}
