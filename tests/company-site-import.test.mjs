import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { extractBasics, infoLinks, pageText, parseOpeningHours } from "../src/lib/company/site-import.mjs";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const HOME = `<!doctype html><html><head><title>Kwiaciarnia Róża | Kwiaty Kraków</title>
<meta name="description" content="Bukiety i wieńce na zamówienie &ndash; Kraków, Podgórze.">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[
 {"@type":"WebSite","name":"Strona"},
 {"@type":"Florist","name":"Kwiaciarnia Róża","telephone":"+48 600 100 200","email":"mailto:Kontakt@roza.pl",
  "address":{"@type":"PostalAddress","streetAddress":"ul. Długa 1","postalCode":"30-001","addressLocality":"Kraków"},
  "openingHoursSpecification":[{"dayOfWeek":["https://schema.org/Monday","Tuesday","Wednesday","Thursday","Friday"],"opens":"9:00","closes":"18:00"},{"dayOfWeek":"Saturday","opens":"09:00:00","closes":"14:00:00"}],
  "sameAs":["https://www.facebook.com/roza.krakow"]}]}</script></head>
<body><nav><a href="/o-nas">O nas</a><a href="/cennik">Cennik</a><a href="https://inna.pl/kontakt">x</a><a href="/oferta.pdf">PDF</a></nav>
<p>Zapraszamy!</p><a href="https://instagram.com/roza.krakow">IG</a><a href="https://www.facebook.com/sharer/sharer.php?u=x">share</a>
<script>var x = "nie pokazuj";</script></body></html>`;

test("structured data fills the basics without AI", () => {
  const result = extractBasics([{ url: "https://www.roza.pl/", html: HOME }], "https://www.roza.pl/");
  assert.equal(result.business_name, "Kwiaciarnia Róża");
  assert.equal(result.description, "Bukiety i wieńce na zamówienie – Kraków, Podgórze.");
  assert.equal(result.address, "ul. Długa 1, 30-001 Kraków");
  assert.equal(result.phone, "+48 600 100 200");
  assert.equal(result.business_email, "kontakt@roza.pl");
  assert.equal(result.social_links, "https://www.facebook.com/roza.krakow\nhttps://instagram.com/roza.krakow");
  assert.deepEqual(result.hours.map(day => day.is_open ? `${day.opens_at}-${day.closes_at}` : "-"), ["09:00-18:00", "09:00-18:00", "09:00-18:00", "09:00-18:00", "09:00-18:00", "09:00-14:00", "-"]);
});

test("a plain site still gives name, phone and e-mail from links", () => {
  const html = `<title>Warsztat Auto-Max – naprawy</title><a href="tel:+48%20123%20456%20789">zadzwoń</a> biuro@automax.pl`;
  assert.deepEqual(extractBasics([{ url: "https://automax.pl/", html }]), { business_name: "Warsztat Auto-Max", phone: "+48 123 456 789", business_email: "biuro@automax.pl" });
  assert.deepEqual(extractBasics([{ url: "https://x.pl/", html: "<div id=app></div>" }]), {});
});

test("opening hours text and subpage links", () => {
  assert.deepEqual(parseOpeningHours({ openingHours: "Mo-Fr 08:00-16:00, Sa 10:00-13:00" }).filter(day => day.is_open).map(day => day.weekday), [1, 2, 3, 4, 5, 6]);
  assert.equal(parseOpeningHours({}), null);
  assert.deepEqual(infoLinks(HOME, "https://www.roza.pl/"), ["https://www.roza.pl/o-nas", "https://www.roza.pl/cennik"]);
  const text = pageText(HOME);
  assert.ok(text.includes("Zapraszamy!"));
  assert.ok(!text.includes("nie pokazuj"));
  assert.ok(!text.includes("O nas"), "menu is dropped");
});

test("the import route is guarded and AI only suggests", () => {
  const route = read("src/app/api/company/website-import/route.ts");
  assert.ok(route.includes("hasSameOrigin(request)"));
  assert.ok(route.includes('["owner", "admin"]'));
  assert.ok(route.includes("fetchPage("), "uses the SSRF-guarded fetch");
  assert.ok(!/from\("business_profiles"\)\.(update|upsert|insert)/.test(route), "never writes the profile itself");
});
