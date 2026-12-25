// Import klientów z tego, co właściciel już ma: Excel lub CSV (wklejone), lista „nazwisko numer”
// albo kontakty z telefonu (vCard). Wszystko dzieje się w przeglądarce, zanim trafi do bazy.
import { formatPhone, normalizePhone } from "./phone.mjs";
import { plain } from "./slug.mjs";

const LIMIT = 2000;
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const HEADERS = {
  first: ["imie", "first name", "firstname", "given name"], last: ["nazwisko", "last name", "lastname", "surname", "family name"],
  name: ["imie i nazwisko", "nazwisko i imie", "klient", "klientka", "nazwa", "name", "full name", "kontakt", "osoba"],
  phone: ["telefon", "tel", "numer", "nr telefonu", "numer telefonu", "komorka", "phone", "phone number", "mobile", "telefon komorkowy"],
  email: ["email", "e-mail", "mail", "adres e-mail", "adres email", "poczta"], notes: ["uwagi", "notatka", "notatki", "opis", "komentarz", "notes", "note"],
};

/** Jedna linia CSV z cudzysłowami. */
function splitLine(line, separator) {
  const cells = []; let cell = "", quoted = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (quoted) { if (char === '"' && line[index + 1] === '"') { cell += '"'; index++; } else if (char === '"') quoted = false; else cell += char; }
    else if (char === '"' && !cell) quoted = true;
    else if (char === separator) { cells.push(cell); cell = ""; }
    else cell += char;
  }
  return [...cells, cell].map(value => value.trim());
}

const quotedPrintable = value => { try { return decodeURIComponent(value.replace(/%/g, "%25").replace(/=([0-9A-F]{2})/gi, "%$1")); } catch { return value; } };
const unescape = value => value.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();

function fromCards(text) {
  const rows = [];
  for (const card of text.replace(/\r\n?/g, "\n").replace(/=\n/g, "").replace(/\n[ \t]/g, "").split(/BEGIN:VCARD/i).slice(1)) {
    const row = { name: "", phone: "", email: "", notes: "" }; let parts = "";
    for (const line of card.split("\n")) {
      const match = /^(?:[\w-]+\.)?(FN|N|TEL|EMAIL|NOTE)((?:;[^:]*)?):(.*)$/i.exec(line);
      if (!match) continue;
      const kind = match[1].toUpperCase(), value = /QUOTED-PRINTABLE/i.test(match[2]) ? quotedPrintable(match[3]) : match[3];
      if (kind === "FN") row.name ||= unescape(value);
      else if (kind === "N") { const [last = "", first = ""] = value.split(/(?<!\\);/); parts = unescape(`${first} ${last}`); }
      else if (kind === "TEL") row.phone ||= normalizePhone(value.replace(/^tel:/i, ""));
      else if (kind === "EMAIL") row.email ||= value.trim();
      else row.notes ||= unescape(value);
    }
    row.name ||= parts;
    rows.push(row);
  }
  return rows;
}

function fromTable(text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").filter(line => line.trim());
  const separator = ["\t", ";", ","].find(mark => lines.filter(line => line.includes(mark)).length > lines.length / 2) || "";
  // Zwykła lista: „Anna Nowak 600 100 200”.
  if (!separator) return lines.map(line => {
    const phone = /(?:\+?\d[\d\s-]{7,16}\d)/.exec(line)?.[0] || "", email = /[^\s@]+@[^\s@]+\.[^\s@]+/.exec(line)?.[0] || "";
    return { name: line.replace(phone, " ").replace(email, " ").replace(/[-–,:]+\s*$/, "").replace(/\s+/g, " ").trim(), phone: normalizePhone(phone), email, notes: "" };
  });
  const table = lines.map(line => splitLine(line, separator));
  const head = table[0].map(cell => plain(cell).trim()), columns = {};
  for (const [kind, names] of Object.entries(HEADERS)) { const at = head.findIndex(cell => names.includes(cell)); if (at >= 0) columns[kind] = at; }
  const hasHeader = Object.keys(columns).length > 0 && !head.some(cell => EMAIL.test(cell) || normalizePhone(cell));
  if (!hasHeader) {
    for (const key of Object.keys(columns)) delete columns[key];
    const width = Math.max(...table.map(row => row.length)), share = (column, matches) => table.filter(row => matches(row[column] || "")).length;
    for (let column = 0; column < width; column++) {
      if (columns.phone === undefined && share(column, value => normalizePhone(value)) > table.length / 3) columns.phone = column;
      else if (columns.email === undefined && share(column, value => EMAIL.test(value)) > 0) columns.email = column;
      else if (columns.name === undefined && share(column, value => /\p{L}{2,}/u.test(value)) > table.length / 2) columns.name = column;
      else if (columns.notes === undefined && share(column, value => /\p{L}{2,}/u.test(value)) > 0) columns.notes = column;
    }
  }
  const cell = (row, kind) => columns[kind] === undefined ? "" : row[columns[kind]] || "";
  return table.slice(hasHeader ? 1 : 0).map(row => ({
    name: [cell(row, "name"), ...(columns.name === undefined || (columns.first !== undefined && columns.last !== undefined) ? [cell(row, "first"), cell(row, "last")] : [])].filter(Boolean).join(" "),
    phone: normalizePhone(cell(row, "phone")), email: cell(row, "email"), notes: cell(row, "notes"),
  }));
}

/** Wklejony tekst albo zawartość pliku -> klienci gotowi do zapisania, bez powtórzeń. */
export function parseClients(input) {
  const text = String(input ?? "").replace(/^\uFEFF/, "").slice(0, 2_000_000);
  const raw = /BEGIN:VCARD/i.test(text) ? fromCards(text) : text.trim() ? fromTable(text) : [];
  const seen = new Set(), rows = []; let duplicates = 0, skipped = 0;
  for (const item of raw) {
    const email = EMAIL.test(item.email) ? item.email.toLowerCase().slice(0, 320) : "", name = (item.name || (item.phone ? formatPhone(item.phone) : email)).replace(/\s+/g, " ").trim().slice(0, 120);
    if (!name) { skipped++; continue; }
    const key = item.phone || email || plain(name);
    if (seen.has(key)) { duplicates++; continue; }
    seen.add(key);
    if (rows.length < LIMIT) rows.push({ name, phone: item.phone, email, notes: item.notes.slice(0, 2000) }); else skipped++;
  }
  return { rows, duplicates, skipped };
}
