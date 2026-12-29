/** Pola profilu, na których AI opiera odpowiedzi, i to, jak nazywamy je właścicielowi. */
const PROFILE = [
  ["prices", "ceny z profilu firmy"], ["opening_hours", "godziny z profilu firmy"], ["offerings", "oferta z profilu firmy"], ["booking_info", "zasady rezerwacji z profilu firmy"],
  ["customer_service_rules", "zasady obsługi z profilu firmy"], ["faqs", "częste pytania z profilu firmy"], ["address", "adres z profilu firmy"], ["phone", "telefon z profilu firmy"],
  ["business_email", "e-mail z profilu firmy"], ["contact_details", "kontakt z profilu firmy"], ["website_url", "strona internetowa z profilu firmy"], ["description", "opis z profilu firmy"],
];
const CALENDAR = [["services", "usługi i ceny z kalendarza"], ["rooms", "pokoje i ceny z kalendarza"], ["asked", "wolne terminy z kalendarza"], ["nearestFree", "wolne terminy z kalendarza"], ["deposit", "zaliczka z kalendarza"]];

const asText = value => value === null || value === undefined ? "" : typeof value === "string" ? value.trim() : JSON.stringify(value).replace(/^(?:\[\]|\{\})$/, "");

/**
 * Numeruje wszystko, na czym AI może oprzeć odpowiedź. `numbers` mówi, które pole ma jaki numer, a wpisy z bazy wiedzy dostają numer w treści („Fakt 7: …”).
 * Treść faktów się nie zmienia, więc AI czyta dokładnie to samo co wcześniej.
 */
export function numberFacts({ company = null, calendar = null, knowledge = [] }) {
  const facts = [], numbers = {};
  const add = (path, label, text) => { if (!text) return; facts.push({ nr: facts.length + 1, label, text }); if (path) numbers[path] = facts.length; };
  for (const [key, label] of PROFILE) add(`company.${key}`, label, asText(company?.[key]));
  for (const [key, label] of CALENDAR) add(`calendar.${key}`, label, asText(calendar?.[key]));
  return { facts, numbers, knowledge: knowledge.map(entry => {
    const title = /^Fakt: (.*)$/m.exec(entry)?.[1]?.trim() || "wpis";
    add("", `„${title.length > 60 ? `${title.slice(0, 59).trim()}…` : title}” z bazy wiedzy`, entry.replace(/^(?:Zakres|Kiedy stosować|Ważne do): .*$/gm, ""));
    return entry.replace(/^Fakt: /, `Fakt ${facts.length}: `);
  }) };
}

/** Liczby z tekstu. „1 200”, „1.200” i „1200” to ta sama liczba, tak jak „60” i „60,00”. */
function numbersIn(text) {
  return [...String(text || "").matchAll(/\d{1,3}(?:[ \u00a0\u202f.]\d{3})+(?!\d)(?:,\d{1,2})?|\d+(?:[.,]\d{1,2}(?!\d))?/g)].map(([found]) => Number(/[ \u00a0\u202f]|\.\d{3}/.test(found) ? found.replace(/[ \u00a0\u202f.]/g, "").replace(",", ".") : found.replace(",", ".")));
}
/** Początki słów: „koloryzacja” i „koloryzację” to w polskim zdaniu to samo słowo. */
const stems = text => new Set((String(text || "").toLocaleLowerCase("pl").match(/\p{L}{4,}/gu) || []).filter(word => !COMMON.has(word)).map(word => word.slice(0, 5)));
const COMMON = new Set("jest jeśli żeby oraz albo tylko także można mamy może nasz nasza nasze pani pana panu dzień dobry dziękujemy dziękuję pozdrawiamy pozdrawiam proszę prosimy fakt treść".split(" "));

/** Czy odpowiedź ma cokolwiek wspólnego z tym faktem: tę samą liczbę albo to samo słowo. */
function supports(fact, reply) {
  const known = new Set(numbersIn(fact)); if (numbersIn(reply).some(number => known.has(number))) return true;
  const words = stems(fact); return [...stems(reply)].some(word => words.has(word));
}

/**
 * Skąd asystent to wie. AI podaje numery faktów, ale potrafi je zmyślić, więc zostają tylko te, które istnieją i mają coś wspólnego z odpowiedzią.
 * @returns {string[]} nazwy źródeł dla właściciela, bez powtórzeń
 */
export function sourcesOf(claimed, facts, reply) {
  const wanted = new Set(Array.isArray(claimed) ? claimed.filter(Number.isInteger) : []);
  return [...new Set(facts.filter(fact => wanted.has(fact.nr) && supports(fact.text, reply)).map(fact => fact.label))].slice(0, 6);
}

const AMOUNT = String.raw`(?:\d{1,3}(?:[ \u00a0\u202f.]\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)`, CURRENCY = String.raw`(?:zł|zl|złot\p{L}+|zlot\p{L}+|pln|€|euro|eur)(?!\p{L})`;
/** Kwota albo cały zakres: „80 zł”, „40-80 zł”, „od 40 do 80 zł”, „40 lub 80 zł”, „PLN 80”. W zakresie liczy się każda liczba. */
const MONEY = new RegExp(String.raw`(?<![\d.,:])${AMOUNT}(?:\s*(?:[-–—/]|do|lub|albo|i|oraz)\s*${AMOUNT})*\s*${CURRENCY}|(?<!\p{L})(?:pln|eur|€)\s*${AMOUNT}`, "giu");
/** Liczby, które na pewno nie są ceną: godziny, daty, czas trwania, liczba osób i wymiary. „30 min” z cennika nie potwierdza ceny 30 zł. */
const NOT_PRICE = new RegExp([String.raw`\d{1,2}:\d{2}`, String.raw`\d{4}-\d{2}-\d{2}`, String.raw`\d{1,2}\.\d{1,2}\.\d{4}`, String.raw`\d{1,2} (?:stycz|lut|mar[cz]|kwie|maj|czerw|lip|sierp|wrze|paźdz|listop|grud)\p{L}*`,
  String.raw`\d+(?:[.,]\d+)?(?:\s*[-–—]\s*\d+(?:[.,]\d+)?)?\s*(?:%|(?:min|minut\p{L}*|h|godz\p{L}*|dni|dniach|dzień|dnia|tyg\p{L}*|miesi\p{L}*|noc\p{L}*|dob\p{L}*|os|osob\p{L}*|osób|lat|lata|roku|m2|m²|cm|mm|km|kg|szt\p{L}*)(?!\p{L}))`].join("|"), "giu");
const pricesIn = text => numbersIn(String(text || "").replace(NOT_PRICE, " "));
const FREE = /bezpłatn|darmow|gratis|za darmo/iu;

/** Pola profilu, w których firma mogła podać cenę. Godzin, telefonu i adresu tu nie ma: „9-17” to nie cennik. */
const PRICED = ["prices", "offerings", "booking_info", "customer_service_rules", "faqs", "description"];
/** Teksty, z których wolno brać kwoty: tylko dane firmy. */
export const priceTexts = ({ company = null, calendar = null, priceList = null, knowledge = [] }) =>
  [...PRICED.map(key => asText(company?.[key])), asText(calendar), asText(priceList), ...knowledge.map(entry => entry.replace(/^(?:Zakres|Kiedy stosować|Ważne do): .*$/gm, ""))].filter(Boolean);

/**
 * Kwoty z tekstu, których nie ma w danych firmy (`known`). Takiej odpowiedzi nie wysyłamy sami.
 * Kwota od klienta niczego nie potwierdza: na „zrobicie za 50 zł?” asystent nie może sam odpisać „tak, za 50 zł”.
 */
export function unknownAmounts(text, known) {
  const seen = new Set(known.flatMap(pricesIn)); if (known.some(entry => FREE.test(entry))) seen.add(0);
  return [...new Set([...String(text || "").matchAll(MONEY)].filter(([found]) => !numbersIn(found).every(number => seen.has(number))).map(([found]) => found.replace(/\s+/g, " ")))].slice(0, 5);
}

/** Numery faktów są dla nas, nie dla klienta. */
export const leaksNumbers = reply => /(?:^|[^\p{L}])fakt(?:u|em|y|ów)?\s*(?:nr\s*)?\d|\[\d{1,2}\]|used_facts|approvedKnowledge/iu.test(String(reply || ""));

/** Zdania pod szkicem. `draft`: aktualna treść, bo poprawiona kwota nie wymaga już uwagi. */
export function sourceNotes(stored, draft) {
  const list = value => Array.isArray(value) ? value.filter(item => typeof item === "string" && item) : [], used = list(stored?.used), unsure = list(stored?.unsure).filter(amount => String(draft || "").replace(/\s+/g, " ").includes(amount));
  const asked = list(stored?.asked).filter(amount => !unsure.includes(amount));
  return {
    known: used.length ? `Skąd asystent to wie: ${used.join(", ")}.` : "",
    check: unsure.length ? `Sprawdź ${unsure.length === 1 ? "kwotę" : "kwoty"} ${unsure.join(", ")}. Nie ma ${unsure.length === 1 ? "jej" : "ich"} w danych Twojej firmy.` : "",
    asked: asked.length ? `Klient podał ${asked.length === 1 ? "kwotę" : "kwoty"} ${asked.join(", ")}. Nie ma ${asked.length === 1 ? "jej" : "ich"} w danych Twojej firmy, więc asystent nie odpisze sam. Sprawdź, czy się na to zgadzasz.` : "",
  };
}
