import { BRAND } from "../brand.mjs";
// Plik kalendarza (iCalendar, RFC 5545): „Dodaj do kalendarza” i subskrypcja w telefonie właściciela.
const stamp = value => new Date(value).toISOString().replace(/[-:]|\.\d{3}/g, "");
const escape = value => String(value ?? "").replace(/\\/g, "\\\\").replace(/\r\n?|\n/g, "\\n").replace(/([,;])/g, "\\$1");

/** Linia ma najwyżej 75 bajtów; dalsza część zaczyna się od spacji. */
function fold(line) {
  const result = []; let current = "", size = 0;
  for (const char of line) {
    const bytes = new TextEncoder().encode(char).length;
    if (size + bytes > 74) { result.push(current); current = " "; size = 1; }
    current += char; size += bytes;
  }
  return [...result, current].join("\r\n");
}

export function visitsCalendar({ name, visits }) {
  const rows = ["BEGIN:VCALENDAR", "VERSION:2.0", `PRODID:-//${BRAND}//Wizyty//PL`, "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${escape(name)}`, "X-WR-TIMEZONE:Europe/Warsaw", "REFRESH-INTERVAL;VALUE=DURATION:PT30M", "X-PUBLISHED-TTL:PT30M"];
  for (const visit of visits) rows.push("BEGIN:VEVENT", `UID:${visit.id}@asystent-ai`, `DTSTAMP:${stamp(visit.updatedAt || visit.startsAt)}`, `DTSTART:${stamp(visit.startsAt)}`, `DTEND:${stamp(visit.endsAt)}`, `SUMMARY:${escape(visit.title)}`,
    ...(visit.location ? [`LOCATION:${escape(visit.location)}`] : []), ...(visit.description ? [`DESCRIPTION:${escape(visit.description)}`] : []), ...(visit.url ? [`URL:${visit.url}`] : []), `STATUS:${visit.cancelled ? "CANCELLED" : visit.tentative ? "TENTATIVE" : "CONFIRMED"}`, "END:VEVENT");
  return `${[...rows, "END:VCALENDAR"].map(fold).join("\r\n")}\r\n`;
}
