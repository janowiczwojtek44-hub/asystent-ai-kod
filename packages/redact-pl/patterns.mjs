// Polskie numery, dokumenty, kontakty i adresy. Kolejność ma znaczenie: najpierw dłuższe i bardziej jednoznaczne.
// Powtórzenia są ograniczone, a szukanie zaczyna się raz na słowo, więc długi, złośliwy tekst nie zajmie serwera.

const GAP = "[ \\t\\u00a0\\u2007\\u2009\\u202f]", SEP = "[ \\t\\u00a0\\u2007\\u2009\\u202f.\\-]", JOIN = "[ \\t\\u00a0\\u2007\\u2009\\u202f.\\-()]{0,2}";
const re = source => new RegExp(source, "gu");
const digits = value => value.replace(/\D/g, "");
const sum = (value, weights) => [...value].reduce((total, sign, index) => total + parseInt(sign, 36) * weights[index], 0);

const luhn = value => [...digits(value)].reverse().reduce((total, sign, index) => { const doubled = Number(sign) * (index % 2 ? 2 : 1); return total + (doubled > 9 ? doubled - 9 : doubled); }, 0) % 10 === 0;
const isNip = value => sum(digits(value).slice(0, 9), [6, 5, 7, 2, 3, 4, 5, 6, 7]) % 11 === Number(digits(value)[9]);
const isIdCard = value => sum(value.replace(/[^a-z\d]/gi, ""), [7, 3, 1, 9, 7, 3, 1, 7, 3]) % 10 === 0;
const isPassport = value => sum(value.replace(/[^a-z\d]/gi, ""), [7, 3, 9, 1, 7, 3, 1, 7, 3]) % 10 === 0;
const isPesel = value => sum(digits(value), [1, 3, 7, 9, 1, 3, 7, 9, 1, 3, 1]) % 10 === 0 && Number(digits(value).slice(2, 4)) <= 12;
const isUpper = value => value === value.toUpperCase();

/** Po liczbie stoi jednostka, więc to cena, ilość albo wymiar, a nie dane osoby: „80-120 zł”, „50-100 osób”. */
const UNIT = /^\s{0,3}(?:(?:zł|zl|złot\p{L}{0,3}|pln|eur|euro|usd|gr|tys|os|os[oó]b\p{L}?|goś\p{L}{1,3}|dzieci|dorosł\p{L}{1,3}|m|m2|m²|cm|mm|km|kg|g|dag|l|litr\p{L}{0,3}|ml|szt|sztuk\p{L}?|min|minut\p{L}?|godz|godzin\p{L}?|h|dni|dnia|dniach|noc|noce|nocy|dob\p{L}?|lat|lata|stron\p{L}?|stopni|razy)(?![\p{L}\d])|[%€$])/iu;
const COUNTED = /(?:budżet|cen|kwo[tc]|koszt|około|ok\.|rzędu|między|przedzia|zakres|maks|rozm|wzrost)\p{L}{0,4}[\s:]{0,3}(?:to\s|od\s)?$/iu;
/** „w Krakowie 5 maja”, „w Lublinie 12.05” to data, a nie numer domu. */
const DATE = /^(?:[.:]\d|-\d{1,2}[.\s]|\s{1,3}(?:stycz|lut|mar[zc]|kwie|maj|czerw|lip|sierp|wrze|paźd|listop|grud|rano|wiecz))/iu;
const MEASURE = /^\s{0,2}(?:cm|mm|m2|m²|kg|ml|szt|sztuk\p{L}?|zł|zl|pln)(?![\p{L}\d])/iu;

const WORD = "\\p{Lu}[\\p{L}.’'-]{0,40}", TITLE = "(?:(?:św|bł|gen|ks|kard|bp|abp|dr|prof|płk|ppłk|kpt|mjr|por|rtm|marsz|hr|im)\\.?|o\\.)";
const FLAT = "\\d{1,4}[A-Za-z]?(?![\\p{L}\\d])", HOUSE = `${FLAT}(?:-${FLAT})?(?:\\s?[/\\\\]\\s?${FLAT}){0,2}(?:,?\\s{0,3}(?:[Mm]|[Ll]ok|LOK|[Ll]okal|[Mm]ieszk\\p{L}{0,6})\\.?\\s{0,3}${FLAT})?`;
/** „3 Maja”, „Konstytucji 3 Maja”, „1000-lecia”, „gen. Władysława Andersa”, „Jana Pawła II”, „Długa nr” */
const NUMBERED = "\\d{1,4}\\s{1,3}(?=Stycznia|Lutego|Marca|Kwietnia|Maja|Czerwca|Lipca|Sierpnia|Września|Października|Listopada|Grudnia|Pułku|Dywizji|Brygady|Armii)";
const STREET = `(?:\\d{1,4}(?:-lecia)?\\s{1,3})?(?:(?:${TITLE}\\s{0,3}|${NUMBERED}|${WORD}\\s{1,3}|i\\s{1,3}){1,7}|(?<=-lecia\\s{1,3}))(?:(?:nr|numer)\\.?\\s{0,3})?`;
const PLACE = `${WORD}(?:\\s${WORD}){0,3}`;
const STREET_WORD = "(?:[Uu][Ll]|[Aa][Ll]|[Uu]lic\\p{L}|ULIC\\p{L}|[Aa]lej\\p{L}{0,3}|ALEJ\\p{L}{0,3}|[Oo]siedl\\p{L}{1,2}|OSIEDL\\p{L}{1,2}|[Pp]lac(?:u|em)?|[Rr]yn(?:ek|ku)|[Bb]ulwar\\p{L}{0,2}|[Ss]zos\\p{L}{1,2})";

/** Kod pocztowy czy przedział „80-120”? Decyduje to, co stoi obok. */
function isPostcode(value, before, after) {
  if (/(?:kod\p{L}{0,3}(?:\s+pocztow\p{L}{0,3})?[\s:]{0,3}|\[ADRES_\d+\],?\s{0,3})$/iu.test(before)) return true;
  if (UNIT.test(after)) return false;
  if (/^\s{0,3}\p{Lu}/u.test(after)) return true;
  return !COUNTED.test(before) && !(/[05]-[1-9]\d[05]$/.test(value) && /^\s{1,3}\p{Ll}/u.test(after));
}
/** Adres IP to nie telefon, a „120 200 150 cm” to wymiary. */
const isPhone = (value, before, after) => digits(value).length >= 9 && digits(value).length <= 13 && !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value) && !(value.includes(".") && (/^\.\d/.test(after) || /\d\.$/.test(before))) && !MEASURE.test(after);
/** Bez „ul.” przed nazwą liczba mogła znaczyć coś innego. */
const isHouse = (value, before, after) => value.includes("/") || (!UNIT.test(after) && !DATE.test(after));
const starts = words => words.split(" ").map(word => `[${word[0].toUpperCase()}${word[0]}]${word.slice(1)}`).join("|");
const COMING = starts("mieszka zamieszka adres przyje przyjaz podje doje dojaz dostaw wysył wysł odbi");

/** { type, re, check? }: check(wartość, tekst przed, tekst po) → czy to na pewno te dane. */
export const PATTERNS = [
  { type: "EMAIL", re: re("(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+(?:@|\\s?[(\\[](?:at|małpa)[)\\]]\\s?)[A-Za-z0-9.-]+\\.[A-Za-z]{2,}") },
  { type: "IBAN", re: re(`(?<![\\p{L}\\d])[Pp][Ll]${SEP}?\\d{2}(?:${SEP}?\\d{4}){6}(?!\\d)`) },
  { type: "IBAN", re: re(`(?<![\\p{L}\\d])[A-Z]{2}\\d{2}(?:${GAP}?[A-Z0-9]{4}){2,7}(?:${GAP}?[A-Z0-9]{1,4})?(?![\\p{L}\\d])`), check: value => digits(value).length >= 10 },
  { type: "KONTO", re: re(`(?<!\\d)\\d{2}(?:${SEP}?\\d{4}){6}(?!\\d)`) },
  { type: "TELEFON", re: re(`(?:\\((?:\\+|00)48\\)|(?:\\+|(?<!\\d)00)${GAP}?48)(?:${JOIN}\\d){9}(?!\\d)`) },
  { type: "TELEFON", re: re(`(?:\\+|(?<!\\d)00)${GAP}?[1-9](?:${JOIN}\\d){8,12}(?!\\d)`) },
  { type: "KARTA", re: re(`(?<!\\d)(?:\\d{4}(${SEP})\\d{4}\\1\\d{4}\\1\\d{4}|\\d{4}${SEP}\\d{6}${SEP}\\d{5}|\\d{13,19})(?!\\d)`), check: value => /\D/.test(value) || luhn(value) },
  // „48601234567” to telefon z kierunkowym bez plusa, a „48121254320” może być numerem PESEL z 1948 roku.
  { type: "PESEL", re: re(`(?<![\\d+])\\d{6}${GAP}?\\d{5}(?!\\d)`), check: value => !value.startsWith("48") || isPesel(value) },
  { type: "TELEFON", re: re(`(?<!\\d)48(?:${SEP}?\\d){9}(?!\\d)`) },
  { type: "NIP", re: re(`(?<![\\d+])(?:(?<!\\p{L})PL${GAP}?)?\\d{3}${SEP}?(?:\\d{3}${SEP}?\\d{2}${SEP}?\\d{2}|\\d{2}${SEP}?\\d{2}${SEP}?\\d{3})(?!\\d)`), check: (value, before) => isNip(value) || /-\d{2}-\d{2}/.test(value) || /NIP[\s:.-]{0,4}$/i.test(before) },
  { type: "DOWOD", re: re(`(?<![\\p{L}\\d])[A-Za-z]{3}${GAP}?\\d{6}(?!\\d)`), check: (value, before) => isUpper(value) || isIdCard(value) || /dow[oó]d\p{L}{0,3}(?:\s+osobist\p{L}{0,4})?[\s:,.]{0,3}(?:nr|numer)?[\s:,.]{0,3}$/iu.test(before) },
  { type: "DOWOD", re: re("(?<=seri\\p{L}{1,2}[\\s:]{1,3})[A-Za-z]{3},?\\s{1,3}(?:nr|numer)[.:]?\\s{0,3}\\d{6}(?!\\d)") },
  { type: "PASZPORT", re: re(`(?<![\\p{L}\\d])(?!(?:[Nn][Rr]|[Ii][Dd]|do|od|za|na|po|ok))[A-Za-z]{2}${GAP}?\\d{7}(?!\\d)`), check: (value, before) => isUpper(value) || isPassport(value) || /paszport\p{L}{0,3}[\s:,.]{0,3}(?:nr|numer)?[\s:,.]{0,3}$/iu.test(before) },
  { type: "TELEFON", re: re(`(?<!\\d)(?:\\((?:0${SEP}?)?\\d{2}\\)${SEP}?\\d{3}${SEP}?\\d{2}${SEP}?\\d{2}|(?:0${SEP}?)?\\d{3}${SEP}?\\d{3}${SEP}?\\d{3}|(?:0${SEP}?)?\\d{2}(?:${SEP}|/)?\\d{3}${SEP}?\\d{2}${SEP}?\\d{2}|\\d{3}${SEP}\\d{2}${SEP}\\d{2}${SEP}\\d{2})(?!\\d)`), check: isPhone },
  // Nietypowo pogrupowany („tel. 51 23 45 678”) albo z literówką: lepiej ukryć za dużo.
  { type: "TELEFON", re: re(`(?<=(?:tel|kom|numer|nr|whats|dzwo|sms)\\p{L}{0,7}[\\s.:]{1,4}(?:to\\s)?)\\d(?:${SEP}?\\d){8}(?!\\d)`) },
  { type: "TELEFON", re: re(`(?<!\\d)\\(?\\d{2,3}\\)?${SEP}?\\d{3}${SEP}?\\d{2,3}${SEP}?\\d{0,3}(?!\\d)`), check: isPhone },

  { type: "ADRES", re: re(`(?<![\\p{L}\\d.])(?:${STREET_WORD}\\.?|[Pp][Ll]\\.)\\s{0,5}${STREET}${HOUSE}`) },
  // „4 os. Termin 12.05” to liczba osób, a nie osiedle.
  { type: "ADRES", re: re(`(?<![\\p{L}\\d.])(?<!\\d\\s?)[Oo][Ss]\\.\\s{0,5}${STREET}${HOUSE}`), check: (value, before, after) => !DATE.test(after) },
  // Małą literą: „ul. długa 5”, „przy ulicy długiej 5”.
  { type: "ADRES", re: re(`(?<![\\p{L}\\d.])(?:[Uu]l\\.?\\s{0,5}(?:\\d{1,4}\\s{1,3})?\\p{L}{2,30}\\.?(?:\\s{1,3}\\p{L}{2,30}){0,3}|[Uu]lic\\p{L}\\s{1,5}\\p{Ll}{4,30})\\s{1,3}${HOUSE}`), check: isHouse },
  // Na wsi nie ma ulic: „Lubikowo 12, 66-340 Przytoczna”, „66-340 Przytoczna, Lubikowo 12”, „mieszkam w Lubikowie 12”.
  { type: "ADRES", re: re(`(?<![\\p{L}\\d])${PLACE}\\s${HOUSE}(?=,?\\s{1,3}\\d{2}-\\d{3}(?!\\d))`) },
  { type: "ADRES", re: re(`(?<=(?<![\\d-])\\d{2}-\\d{3}\\s{1,3})${PLACE}(?:,\\s{0,3}${PLACE})?\\s${HOUSE}`), check: isHouse },
  { type: "ADRES", re: re(`(?<=(?:${COMING})\\p{L}{0,7}(?:\\s\\p{Ll}{1,14}){0,3}\\s{0,3}:?\\s{0,3})${PLACE}\\s${HOUSE}`), check: isHouse },
  { type: "KOD", re: re("(?<![\\d-])\\d{2}-\\d{3}(?![\\d-])"), check: isPostcode },
];
