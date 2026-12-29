// Wolne terminy do pokazania klientom: wiersze na grafikę i gotowy tekst posta.
import { cardId } from "./rooms.mjs";
import { addDays, daysBetween, formatDay, weekdayOf } from "./time.mjs";

/** Kategoria takich grafik w galerii: propozycje postów ich nie używają, bo szybko się dezaktualizują. */
export const SHARE_CATEGORY = "Wolne terminy";

/** Kilka pozycji rozłożonych równo po całej liście, z pierwszą i ostatnią. */
export function spread(items, count) {
  if (items.length <= count) return items;
  if (count < 2) return items.slice(0, count);
  return Array.from({ length: count }, (_, index) => items[Math.round(index * (items.length - 1) / (count - 1))]);
}

/** „27–30 grudnia”, „30 grudnia – 2 stycznia”. */
export function rangeLabel(from, to) {
  const [left, right] = [from, to].map(day => formatDay(day, "date").replace(/\s\d{4}$/, ""));
  return from.slice(0, 7) === to.slice(0, 7) ? `${+from.slice(8)}–${right}` : `${left} – ${right}`;
}

/** Wiersz na dzień: wybrane godziny i informacja, że wolnych jest więcej. */
export function hourRows(days, perDay = 5) {
  return days.flatMap(({ day, labels }) => labels.length ? [{ key: day, title: formatDay(day, "short"), items: spread(labels, perDay).map(label => ({ key: `${day} ${label}`, label })), more: labels.length > perDay }] : []);
}

/** Wiersz na pokój: okresy, w których mieści się najkrótszy pobyt. Data końcowa to dzień wyjazdu. Takie same pokoje mają jeden wspólny wiersz. */
export function roomRows(nights, rooms, minNights = 1, limit = 4) {
  const cards = new Map();
  for (const room of rooms) {
    const ranges = cards.get(cardId(room))?.ranges || [];
    let from = null;
    nights.forEach(({ day, rooms: free }, index) => {
      const open = free.includes(room.id), last = index === nights.length - 1;
      if (open && from === null) from = day;
      if (from === null || (open && !last)) return;
      const to = open ? addDays(day, 1) : day;
      if (daysBetween(from, to) >= Math.max(1, minNights)) ranges.push({ from, to, open });
      from = null;
    });
    if (!cards.has(cardId(room))) cards.set(cardId(room), { title: room.name, ranges });
  }
  return [...cards].flatMap(([key, { title, ranges }]) => {
    // Okres, który mieści się w dłuższym (wolnym w innym takim samym pokoju), nic nie wnosi.
    const kept = ranges.filter((range, index) => !ranges.some((other, at) => at !== index && other.from <= range.from && other.to >= range.to && (at < index || other.from < range.from || other.to > range.to))).sort((left, right) => left.from.localeCompare(right.from));
    const items = kept.map(({ from, to, open }) => ({ key: `${key} ${from}`, label: open ? `od ${formatDay(from, "date").replace(/\s\d{4}$/, "")}` : rangeLabel(from, to) }));
    return items.length ? [{ key, title, items: items.slice(0, limit), more: items.length > limit }] : [];
  });
}

/** Wiersz na weekend (przyjazd w piątek, wyjazd w niedzielę) z pokojami wolnymi przez obie noce. */
export function weekendRows(nights, rooms, limit = 8) {
  const byDay = new Map(nights.map(night => [night.day, night.rooms]));
  return nights.flatMap(({ day, rooms: friday }) => {
    if (weekdayOf(day) !== 5 || !byDay.has(addDays(day, 1))) return [];
    const saturday = byDay.get(addDays(day, 1)), free = rooms.filter(room => friday.includes(room.id) && saturday.includes(room.id)).filter((room, index, all) => all.findIndex(other => cardId(other) === cardId(room)) === index);
    return free.length ? [{ key: day, title: rangeLabel(day, addDays(day, 2)), items: free.map(room => ({ key: `${day} ${room.id}`, label: room.name })), more: false }] : [];
  }).slice(0, limit);
}

/** Podpis pod nazwą firmy na grafice: link, a pod nim adres i telefon, jeśli właściciel chce je pokazać. */
export function cardLines({ bookingUrl = "", phone = "", address = "", reserve = "" }) {
  const how = bookingUrl ? bookingUrl.replace(/^https?:\/\//, "") : phone ? `${reserve ? "Rezerwacje" : "Zapisy"}: ${phone}` : `Napisz do nas, żeby ${reserve ? "zarezerwować" : "się zapisać"}`;
  return [how, [address, bookingUrl && phone].filter(Boolean).join(", ")].filter(Boolean);
}

/** Post albo wiadomość z wolnymi terminami. Bez rezerwacji online prosi o telefon lub wiadomość. `reserve` to nazwa tego, co się rezerwuje („pobyt”, „stolik”). */
export function shareText({ heading, detail = "", rows, bookingUrl = "", phone = "", businessName = "", reserve = "" }) {
  const lines = rows.map(row => `${row.title}: ${row.items.map(item => item.label).join(", ")}${row.more ? " i inne" : ""}`);
  const how = bookingUrl ? `${reserve ? `Zarezerwuj ${reserve}` : "Zapisz się"} w minutę: ${bookingUrl}` : phone ? `Zadzwoń (${phone}) albo napisz do nas.` : `Napisz do nas, żeby ${reserve ? "zarezerwować" : "się zapisać"}.`;
  return [[heading, detail].filter(Boolean).join("\n"), lines.length ? lines.join("\n") : "W najbliższych dniach wszystko jest już zajęte.", how, businessName].filter(Boolean).join("\n\n");
}
