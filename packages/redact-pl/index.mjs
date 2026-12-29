// Maskowanie polskich danych osobowych przed wysłaniem tekstu do AI.
// Dane zamieniamy na znaczniki, np. [EMAIL_1]. Słownik znaczników zostaje u Ciebie i przywraca dane w odpowiedzi.
import { addressOf, baseName, findPeople, inflectName } from "./names.mjs";
import { PATTERNS } from "./patterns.mjs";

export { baseName, findPeople, inflectName };

const TOKEN = /\[([A-Z]+)_(\d+)\]/g;
const escaped = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Po czym poznać tę samą wartość: numer bez odstępów i kierunkowego, adres bez „ul.” i bez końcówek („Kwiatowej 5” = „Kwiatowa 5”). */
function signature(type, value) {
  if (type === "EMAIL") return value.toLowerCase();
  if (type !== "ADRES") return value.replace(/[^a-z\d]/gi, "").toUpperCase().slice(-9);
  return (value.match(/\p{L}+|\d+/gu) || []).filter(part => !/^(?:ul|ulic\p{L}*|al|alej\p{L}*|os|osiedl\p{L}*|pl|plac\p{L}*|m|lok|lokal|mieszk\p{L}*)$/iu.test(part)).map(part => part.toLocaleLowerCase("pl").slice(0, 4)).join("|");
}
/** Zamienia każde trafienie wzorca na to, co zwróci `found(typ, wartość)`. */
const replacePatterns = (input, found) => PATTERNS.reduce((text, { type, re, check }) => text.replace(re, (value, ...rest) => {
  const [at, whole] = rest.slice(-2);
  return check && !check(value, whole.slice(Math.max(0, at - 40), at), whole.slice(at + value.length, at + value.length + 20)) ? value : found(type, value);
}), input);

/** Nazwa z nagłówka „Imię Nazwisko <adres>”. */
export function senderDisplayName(sender) {
  const text = String(sender || "").slice(0, 500), open = text.indexOf("<");
  if (open < 1 || !text.includes(">", open)) return "";
  const name = text.slice(0, open).trim().replace(/^"|"$/g, "").trim();
  return name.length >= 3 && /\p{L}/u.test(name) && !name.includes("@") ? name : "";
}

/** `texts`: wszystko, co będziemy maskować. Znacznik wpisany w nim przez kogoś ręcznie nie może zostać wydany drugi raz. */
function createMask(texts, { names = [], keep = [] } = {}) {
  const map = {}, counters = {}, issued = new Map(), typed = new Set(texts.flatMap(text => String(text || "").match(TOKEN) || []));
  const token = (type, value) => {
    const key = `${type}:${value}`;
    if (!issued.has(key)) {
      do counters[type] = (counters[type] || 0) + 1; while (typed.has(`[${type}_${counters[type]}]`));
      issued.set(key, `[${type}_${counters[type]}]`); map[issued.get(key)] = value;
    }
    return issued.get(key);
  };
  const kept = new Set(keep.flatMap(text => String(text || "").match(/\p{L}+(?:[-’']\p{L}+)*/gu) || []).map(baseName));
  const isKept = word => kept.has(baseName(word));
  // Telefon i adres samej firmy: klient pyta „czy to ul. Kwiatowa 5?”, więc AI ma je poznać.
  const own = new Set();
  for (const text of keep) replacePatterns(String(text || ""), (type, value) => { own.add(signature(type, value)); return value; });
  // Znane imię i nazwisko: dokładnie tak, jak w nagłówku, a odmienione („Nowaka”) i małą literą wtedy, gdy to nie słowo z danych firmy.
  const exact = [], loose = [];
  for (const name of names) {
    const full = String(name || "").trim();
    if (full.length < 3) continue;
    const parts = full.split(/\s+/).filter(part => part.length >= 3);
    exact.push(full, ...(parts.length > 1 ? parts : []));
    for (const part of parts) { const forms = inflectName(part); if (forms.length > 1) loose.push(...forms, ...forms.map(form => form.toLocaleLowerCase("pl"))); }
    if (parts.length > 1) loose.push(full.toLocaleLowerCase("pl"));
  }
  const matcher = list => list.length ? new RegExp(`(?<![\\p{L}])(?:${[...new Set(list)].sort((a, b) => b.length - a.length).map(escaped).join("|")})(?![\\p{L}])`, "gu") : null;
  const exactly = matcher(exact), loosely = matcher(loose);
  const spans = (text, re) => re ? [...text.matchAll(re)].map(match => ({ start: match.index, end: match.index + match[0].length, word: match[0] })) : [];

  function mask(input) {
    const text = replacePatterns(String(input || ""), (type, value) => own.has(signature(type, value)) ? value : token(type, value));
    // Nadawca „Email” nie może rozbić znacznika [EMAIL_1], który już stoi w tekście.
    const insideToken = ({ start, end }) => text[start - 1] === "[" && /^_\d+\]/.test(text.slice(end, end + 8));
    const people = [...spans(text, exactly), ...spans(text, loosely).filter(({ word }) => !word.split(/\s+/).every(isKept)), ...findPeople(text, isKept)]
      .filter(item => !insideToken(item)).sort((a, b) => a.start - b.start || b.end - a.end)
      // „Anna” i „Nowak” obok siebie to jedna osoba.
      .reduce((list, item) => { const last = list.at(-1); if (last && (item.start < last.end || /^[ \t\u00a0]+$/.test(text.slice(last.end, item.start)))) last.end = Math.max(last.end, item.end); else list.push({ start: item.start, end: item.end }); return list; }, []);
    let output = "", at = 0;
    for (const { start, end } of people) { output += text.slice(at, start) + token("OSOBA", text.slice(start, end)); at = end; }
    return output + text.slice(at);
  }
  return { mask, map };
}

/**
 * Zamienia dane osobowe na znaczniki. Zwraca { text, map }, gdzie map to znacznik → prawdziwa wartość.
 * `names`: znane imiona i nazwiska, np. nadawca maila. `keep`: teksty, które AI i tak dostaje (dane firmy): imion, telefonów i adresów, które w nich są, nie ukrywamy.
 */
export function redactPersonalData(text, options) {
  const { mask, map } = createMask([text], options);
  return { text: mask(text), map };
}

/** Maskuje kilka tekstów razem: ta sama osoba ma w każdym ten sam znacznik. `restore` przywraca dane w odpowiedzi AI. */
export function redactParts(parts, options) {
  const { mask, map } = createMask(parts, options);
  return { parts: parts.map(mask), map, restore: value => restorePersonalData(value, map) };
}

/** Przywraca dane w tekście od AI. Tylko dla znaczników, które sami wydaliśmy. */
export function restorePersonalData(text, map) {
  return String(text || "").replace(TOKEN, found => Object.prototype.hasOwnProperty.call(map, found) ? map[found] : found);
}

const PERSON = "(\\[OSOBA_\\d+\\])";
/** „Hej [OSOBA_1]”, „Dzień dobry, Panie [OSOBA_1]”, „Szanowna Pani [OSOBA_1]”. */
const GREETING = new RegExp(`(?<!\\p{L})(?:(Hej(?:ka)?|Cześć|Witaj|Siema)|(Dzień dobry|Dobry wieczór|Witamy?)|(Szanown|Drog)[aiy])(,?)[ \\t]+(?:(Pani|Panie)[ \\t]+)?${PERSON}`, "giu");
/** „Panie [OSOBA_1]” to zawsze zwrot, a „Pani [OSOBA_1]” wtedy, gdy oddzielają je znaki: „Tak, Pani [OSOBA_1], mamy”. */
const TITLED = new RegExp(`(?<!\\p{L})(?:Panie|(?<=(?:^|[\\n.!?,–])[ \\t]{0,3})Pani(?=[ \\t]+\\[OSOBA_\\d+\\][,!]))[ \\t]+${PERSON}`, "gu");
/** „[OSOBA_1], zapraszamy” na początku zdania oraz „Dzięki [OSOBA_1]!” i „Do zobaczenia, [OSOBA_1] 😊” na końcu. */
const OPENING = new RegExp(`(?<=(?:^|[\\n.!?])[ \\t]{0,3})${PERSON}(?=,)`, "gu");
const ENDING = new RegExp(`((?<!\\p{L})(?:Dzięki|Dziękuję|Dziękujemy|Do zobaczenia|Do usłyszenia),?[ \\t]+)${PERSON}(?=[ \\t]*(?:$|[.!\\n]|\\p{Extended_Pictographic}))|(,[ \\t]*)${PERSON}(?=[ \\t]*(?:!|\\p{Extended_Pictographic}))`, "giu");

/**
 * Jak restorePersonalData, ale dla odpowiedzi do tej osoby. Zwrot dostaje samo imię w wołaczu: „Hej Anno!”, „Dzień dobry Panie Piotrze,”.
 * Gdy imienia nie ma w słowniku, zostaje samo powitanie: „Hej!”. Poza zwrotami wraca to, co było.
 */
export function restoreReply(text, map) {
  const known = token => Object.prototype.hasOwnProperty.call(map, token) ? addressOf(map[token]) : null, titled = person => `${person.female ? "Pani" : "Panie"} ${person.call}`;
  const greeted = String(text || "").replace(GREETING, (_, casual, formal, adjective, comma, title, token) => {
    const person = known(token);
    if (casual) return person ? `${casual}${comma} ${title ? titled(person) : person.call}` : casual;
    // „Dzień dobry Anno” nie pasuje do rozmowy na Pani, a „Dzień dobry” pasuje zawsze.
    if (formal) return person && title ? `${formal}${comma} ${titled(person)}` : formal;
    if (person) return `${adjective}${person.female ? "a" : /^s/i.test(adjective) ? "y" : "i"} ${title || /^s/i.test(adjective) ? titled(person) : person.call}`;
    return title ? `${adjective}${title === "Pani" ? "a" : /^s/i.test(adjective) ? "y" : "i"} ${title}` : "Dzień dobry";
  }).replace(TITLED, (all, token) => { const person = known(token); return person ? titled(person) : all; })
    .replace(OPENING, token => known(token)?.call || token)
    .replace(ENDING, (_, thanks, first, comma, second) => { const person = known(first || second), before = thanks || comma; return person ? before + person.call : before.replace(/[,\s]+$/, ""); });
  return restorePersonalData(greeted, map);
}

const NEUTRAL = { OSOBA: "klient", EMAIL: "adres e-mail", IBAN: "numer konta", KONTO: "numer konta", KARTA: "numer karty", PESEL: "PESEL", NIP: "NIP", DOWOD: "numer dowodu", PASZPORT: "numer paszportu", TELEFON: "numer telefonu", ADRES: "adres", KOD: "kod pocztowy" };
/** Znaczniki zamienione na zwykłe słowa: gdy tekst ma zostać na dłużej i nikt nie powinien odtworzyć z niego danych. */
export function replaceTokens(text, replacement = type => NEUTRAL[type] || "dane") {
  return String(text || "").replace(TOKEN, (_, type) => replacement(type));
}
