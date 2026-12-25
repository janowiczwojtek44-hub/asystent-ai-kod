// Treść maila jako zwykły tekst, który baza na pewno przyjmie.
// Maila może przysłać każdy, więc HTML czytamy raz, od początku do końca. Wyrażenia regularne na całej treści
// przy złośliwej wiadomości trwały kilkanaście sekund, a jeden taki mail zatrzymywał pocztę firmy.

const NAMED = new Map(Object.entries({
  amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", oacute: "ó", Oacute: "Ó", ndash: "–", mdash: "—", hellip: "…", bull: "•", middot: "·",
  bdquo: "„", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", sbquo: "‚", laquo: "«", raquo: "»", euro: "€", copy: "©", reg: "®", trade: "™", deg: "°", times: "×", shy: "", zwnj: "",
}));

/** Zamienia zapisy typu &amp; i &#322; na znaki. */
export function decodeEntities(text) {
  return String(text || "").replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (match, code) => {
    if (code[0] !== "#") return NAMED.get(code) ?? match;
    const value = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return value > 0 && value < 0x110000 ? String.fromCodePoint(value) : match;
  }).toWellFormed();
}

/** Bez znaku NUL i bez połówek emoji, także tych, które powstają przy skracaniu. Baza odrzuca oba, a z nimi całą paczkę wiadomości. */
export const cleanText = (value, max) => String(value ?? "").replaceAll("\0", "").slice(0, max).toWellFormed();

/** Data z nagłówka maila. Zmyślonej (za sto lat) nie zapisujemy: mail wisiałby na górze skrzynki albo zatrzymał zapis. */
export function mailDate(value, now = Date.now()) {
  const time = Date.parse(String(value ?? "").slice(0, 100));
  return time > 0 && time < now + 2 * 86400000 ? new Date(time).toISOString() : null;
}

const NEW_LINES = new Map([["br", "\n"], ["hr", "\n"], ...["/div", "/tr", "/li"].map(name => [name, "\n"]), ...["/p", "/h1", "/h2", "/h3", "/h4", "/h5", "/h6", "/table", "/ul", "/ol", "/blockquote"].map(name => [name, "\n\n"])]);
/** Znaczniki wewnątrz słowa albo zdania: znikają bez odstępu, chyba że zaraz po nich zaczyna się następny element. */
const INLINE = /^\/?(?:a|abbr|b|big|em|font|i|mark|o:p|s|small|span|strong|sub|sup|u|wbr)$/;
/** Po tych, gdy brakuje zamknięcia, reszta treści też jest niewidoczna. */
const RAW = new Set(["style", "script", "title", "!--"]);

/** HTML → tekst. `hidden`: elementy, których treść pomijamy razem z nimi. Czas rośnie wprost z długością. */
export function htmlToText(html, { hidden = [], max = 200_000 } = {}) {
  const source = String(html ?? "").slice(0, max), skip = new Set([...RAW, ...hidden]);
  let text = "";
  for (let at = 0; at < source.length;) {
    const open = source.indexOf("<", at);
    text += source.slice(at, open < 0 ? source.length : open).replace(/\s+/g, " ");
    if (open < 0) break;
    const name = /^(?:!--|[a-z!?/][a-z0-9:]*)/i.exec(source.slice(open + 1, open + 14))?.[0].toLowerCase();
    if (!name) { text += "<"; at = open + 1; continue; }
    let from = open;
    if (skip.has(name)) {
      const end = name === "!--" ? /-->/g : new RegExp(`</${name}`, "gi");
      end.lastIndex = open;
      const found = end.exec(source);
      if (found) from = found.index;
      else if (RAW.has(name)) break;
      else skip.delete(name); // Dalej też nie ma zamknięcia, więc już go nie szukamy.
    }
    const close = source.indexOf(">", from);
    if (close < 0) break;
    text += NEW_LINES.get(name) ?? (INLINE.test(name) && !(name[0] === "/" && source[close + 1] === "<") ? "" : " ");
    at = close + 1;
  }
  return decodeEntities(text).replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
