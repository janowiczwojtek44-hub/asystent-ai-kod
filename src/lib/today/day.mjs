// „Doba firmy” na Starcie: wizyty na osi 24 godzin, najbliższe z nich, zdanie o dniu, sprawy z kalendarza
// i to, co asystent zrobił sam. Liczone z jednego zapytania `day_overview`, bez AI.
import { arrivesAt } from "../booking/arrival.mjs";
import { openingWords } from "../booking/openings.mjs";
import { depositCode, depositState, depositWords, isKeepable, waitsForDeposit } from "../booking/deposit.mjs";
import { daySpan, layoutColumn } from "../booking/layout.mjs";
import { money } from "../booking/money.mjs";
import { roomLabel } from "../booking/rooms.mjs";
import { addDays, dayKey, formatTime, onDay, parseTime, relativeDay, untilDay } from "../booking/time.mjs";
import { pluralPl } from "../plural-pl.mjs";

const MAX_LANES = 6;
const LAST = { a: "Ostatnia", e: "Ostatnie", y: "Ostatni" }, ONE = { a: "jedna", e: "jedno", y: "jeden" };
const ending = words => (words.nom.endsWith("a") ? "a" : /[eo]$/.test(words.nom) ? "e" : "y");
/** „pierwszy termin”, „pierwsza wizyta”, „pierwsze spotkanie”. */
const agree = (words, stem) => `${stem}${ending(words)}`;
const count = (number, forms) => `${number} ${pluralPl(number, forms)}`;
const list = parts => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} i ${parts[parts.length - 1]}`);
const joined = parts => parts.filter(Boolean).join(", ");

/** Kilka osób na jednych zajęciach to jedna pozycja, nie kilka takich samych. */
function grouped(visits) {
  const groups = new Map();
  for (const visit of visits) {
    const key = visit.kind === "visit" ? `${visit.startsAt}|${visit.endsAt}|${visit.title}|${visit.resource}` : visit.id, group = groups.get(key);
    if (group) group.size += 1;
    else groups.set(key, { ...visit, size: 1 });
  }
  return [...groups.values()];
}

/** To, co zaczyna się danego dnia: wizyty, a przy noclegach przyjazdy i wyjazdy. */
export function dayEvents(visits, day) {
  const events = [];
  for (const visit of grouped(visits)) {
    const from = Date.parse(arrivesAt(visit)), to = Date.parse(visit.endsAt), base = { id: visit.id, size: visit.size, status: visit.status, tone: visit.tone, who: visit.who, title: roomLabel(visit.title, visit.roomNumber), resource: visit.resource, arrival: visit.arrival || "", people: visit.people, deposit: visit.deposit, day };
    if (visit.kind === "visit" && dayKey(from) === day) events.push({ ...base, key: visit.id, type: "visit", from, to });
    if (visit.kind === "stay" && dayKey(from) === day) events.push({ ...base, key: `${visit.id}:in`, type: "arrival", from, to: from + 1 });
    if (visit.kind === "stay" && dayKey(to) === day) events.push({ ...base, key: `${visit.id}:out`, type: "departure", from: to, to: to + 1 });
  }
  return events.sort((left, right) => left.from - right.from || left.to - right.to);
}

/** Paski na osi doby: od której do której minuty i w którym rzędzie, żeby się nie zasłaniały. */
export function dayBars(visits, day) {
  const spans = grouped(visits).flatMap(visit => { const span = daySpan({ ...visit, startsAt: arrivesAt(visit) }, day); return span ? [{ ...span, id: visit.id, kind: visit.kind, tone: visit.tone, status: visit.status }] : []; });
  const bars = layoutColumn(spans).map(({ from, to, id, kind, tone, status, lane }) => ({ from, to, id, kind, tone, status, lane: Math.min(lane, MAX_LANES - 1) }));
  return { bars, lanes: Math.max(0, ...bars.map(bar => bar.lane + 1)) };
}

function eventText(event) {
  if (event.type !== "visit") return { name: event.who || event.title, detail: joined([event.type === "arrival" ? "przyjazd" : "wyjazd", event.who && event.title, event.type === "arrival" && event.people && `${event.people} os.`]) };
  if (event.size > 1) return { name: event.title || "Zajęcia", detail: joined([`${event.size} os.`, event.resource]) };
  return { name: event.who || event.title || "Bez nazwy", detail: joined([event.who && event.title, event.resource]) };
}

/** Czego brakuje, żeby wizyta była pewna. */
const missing = event => (waitsForDeposit(event) ? `Czeka na ${depositWords(event.deposit.kind).acc}` : event.status === "pending" ? "Do potwierdzenia" : "");

/** Najbliższe pozycje: trwające, a potem kolejne z dziś i jutra. */
export function nextEvents(visits, now, limit = 4) {
  const today = dayKey(now), at = now.getTime();
  const coming = [...dayEvents(visits, today), ...dayEvents(visits, addDays(today, 1))].filter(event => event.to > at);
  return {
    more: Math.max(0, coming.length - limit),
    items: coming.slice(0, limit).map(event => ({
      ...eventText(event), key: event.key, tone: event.tone, note: missing(event), tomorrow: event.day !== today, time: formatTime(event.from),
      until: event.type === "visit" && event.from <= at ? formatTime(event.to) : "", href: event.size > 1 ? `/calendar?dzien=${event.day}` : `/calendar?wizyta=${event.id}`,
    })),
  };
}

/** Jedno zdanie o dniu, takie, jakie powiedziałby wspólnik. */
export function daySummary({ settings, visits, hours, rooms }, now, words) {
  const today = dayKey(now), at = now.getTime(), events = dayEvents(visits, today);
  if (settings?.mode === "stays") {
    const arrivals = events.filter(event => event.type === "arrival").length, departures = events.filter(event => event.type === "departure").length;
    const moves = [arrivals && count(arrivals, ["przyjazd", "przyjazdy", "przyjazdów"]), departures && count(departures, ["wyjazd", "wyjazdy", "wyjazdów"])].filter(Boolean);
    const asleep = visits.filter(visit => visit.kind === "stay" && dayKey(visit.startsAt) <= today && dayKey(visit.endsAt) > today).length;
    // Najbliższa podana godzina: wtedy trzeba być na miejscu.
    const next = events.find(event => event.type === "arrival" && event.arrival && event.from > at), first = next && events.every(event => event.type !== "arrival" || !event.arrival || event.from >= next.from);
    const hour = !next ? "" : arrivals === 1 ? ` Gość będzie około ${next.arrival}.` : ` ${first ? "Pierwszy gość" : "Następny gość"} będzie około ${next.arrival}.`;
    const night = !rooms ? "" : rooms === 1 ? ` Na tę noc ${asleep ? "zajęte" : "wolne"}.` : asleep ? ` Na tę noc zajęte ${Math.min(asleep, rooms)} z ${rooms} pokoi.` : " Na tę noc wszystko wolne.";
    return `${moves.length ? `Dziś ${list(moves)}.` : "Dziś bez przyjazdów i wyjazdów."}${hour}${night}`;
  }
  const forms = [words.nom, words.few, words.many], next = dayEvents(visits, addDays(today, 1)), ahead = events.filter(event => event.from > at), running = events.filter(event => event.from <= at && event.to > at);
  const people = events.reduce((sum, event) => sum + event.size, 0), total = `${count(events.length, forms)}${people > events.length ? ` (${people} os.)` : ""}`;
  const later = !next.length ? "" : next.length === 1 ? ` Jutro ${ONE[ending(words)]} ${words.nom}, o ${formatTime(next[0].from)}.` : ` Jutro ${count(next.length, forms)}, ${agree(words, "pierwsz")} o ${formatTime(next[0].from)}.`;
  if (!events.length) return `${hours ? `Dziś nie masz ${words.many}.` : "Dziś masz wolne."}${later}`;
  if (events.length === 1 && ahead.length) return `Dziś ${ONE[ending(words)]} ${words.nom}, o ${formatTime(ahead[0].from)}.`;
  if (ahead.length) return `Dziś ${total}, ${agree(words, ahead.length === events.length ? "pierwsz" : "następn")} o ${formatTime(ahead[0].from)}.`;
  if (running.length) return `Dziś ${total}. ${LAST[ending(words)]} trwa do ${formatTime(Math.max(...running.map(event => event.to)))}.`;
  return `Na dziś koniec, ${total} za Tobą.${later || ` Jutro nie masz ${words.many}.`}`;
}

const WORK = [
  ["booked", ["rezerwacja online", "rezerwacje online", "rezerwacji online"]],
  ["replied", ["wysłana odpowiedź", "wysłane odpowiedzi", "wysłanych odpowiedzi"]],
  ["drafted", ["szkic odpowiedzi", "szkice odpowiedzi", "szkiców odpowiedzi"]],
  ["reminded", ["wysłany e-mail", "wysłane e-maile", "wysłanych e-maili"]],
  ["published", ["opublikowany post", "opublikowane posty", "opublikowanych postów"]],
  ["sorted", ["posegregowana wiadomość", "posegregowane wiadomości", "posegregowanych wiadomości"]],
];

/** Praca asystenta dzisiaj: kropki na osi (co pół godziny) i zdanie, w tym ile z tego poza godzinami pracy firmy. */
export function workSummary(work, hours) {
  const slots = new Map(), totals = new Map(), from = parseTime(hours?.from), to = parseTime(hours?.to);
  let all = 0, after = 0;
  for (const row of work) {
    all += row.count;
    slots.set(row.slot, (slots.get(row.slot) || 0) + row.count);
    totals.set(row.what, (totals.get(row.what) || 0) + row.count);
    if (from !== null && to !== null && (row.slot * 30 < from || row.slot * 30 >= to)) after += row.count;
  }
  const parts = WORK.flatMap(([key, forms]) => (totals.get(key) ? [count(totals.get(key), forms)] : []));
  return {
    dots: [...slots].sort((left, right) => left[0] - right[0]).map(([slot, size]) => ({ at: slot * 30 + 15, size: size > 5 ? 3 : size > 1 ? 2 : 1 })),
    text: all ? `Asystent dziś: ${list(parts)}.${!hours ? " A Ty masz wolne." : after === all ? " Wszystko poza godzinami pracy." : after ? ` Z tego ${after} poza godzinami pracy.` : ""}` : "",
  };
}

const when = (startsAt, now) => `${relativeDay(dayKey(startsAt), dayKey(now))} o ${formatTime(startsAt)}`;

/** Sprawy z kalendarza na listę „Na dziś”. `rank` układa je razem z pozostałymi sprawami. */
export function visitMatters({ settings, visits = [], matters = [], earlier = 0, mailbox = false, openings = [] }, now, words) {
  if (!settings) return [];
  const items = [], who = row => row.who || row.title || "klient", what = row => joined([row.who && row.title, row.kind === "stay" && row.arrival ? `${relativeDay(dayKey(row.startsAt), dayKey(now))} około ${row.arrival}` : when(row.startsAt, now)]);
  const href = row => `/calendar?wizyta=${encodeURIComponent(row.id)}`, state = row => depositState(row, now), sum = row => money(row.deposit.gr), word = row => depositWords(row.deposit.kind);
  // Rezerwacja, która czeka na wpłatę, nie prosi o decyzję. Odwołana bez wpłaty i bez nowej wiadomości nie prosi o nic.
  const live = matters.filter(row => row.status !== "cancelled" || row.attention === "cancelled"), decide = row => row.status === "pending" && !waitsForDeposit(row);
  const pending = live.filter(decide), cancelled = live.filter(row => !decide(row) && row.attention === "cancelled"), moved = live.filter(row => !decide(row) && row.attention === "moved"), hours = live.filter(row => row.attention === "arrival");
  const sent = matters.filter(row => state(row) === "sent"), late = matters.filter(row => state(row) === "late"), refund = matters.filter(row => state(row) === "refund" && row.attention !== "cancelled"), paying = [...sent, ...late, ...refund];
  const fresh = live.filter(row => !decide(row) && row.attention === "new" && !paying.includes(row));
  // Asystent już szuka chętnych na ten termin albo podpowiadamy, że jest do kogo napisać.
  const freed = row => { const opening = openings.findLast(item => item.visitId === row.id); return opening ? ` ${openingWords(opening)}` : earlier && row.kind !== "stay" ? ` ${count(earlier, ["osoba chce", "osoby chcą", "osób chce"])} przyjść wcześniej.` : ""; };
  const filled = row => openings.find(item => item.takenVisitId === row.id);
  const oldest = rows => rows.map(row => row.since).filter(Boolean).sort()[0] || null, newest = rows => rows.map(row => row.since).filter(Boolean).sort().at(-1) || null;
  const add = (rank, item) => items.push({ rank, tone: "normal", ...item });

  if (paying.length > 3) add(2, { key: "visits:deposit", kind: "visit_deposit", count: paying.length, title: `${count(paying.length, ["wpłata czeka", "wpłaty czekają", "wpłat czeka"])} na Twój ruch`,
    detail: `${list([sent.length && count(sent.length, ["zgłoszony przelew", "zgłoszone przelewy", "zgłoszonych przelewów"]), late.length && `${late.length} po terminie`, refund.length && `${refund.length} do rozliczenia`].filter(Boolean))}.`, since: oldest(paying), href: "/calendar", action: "Sprawdź" });
  else {
    for (const row of sent) add(2, { key: `visit:${row.id}`, kind: "visit_deposit", title: `Sprawdź wpłatę: ${who(row)}`, detail: `Klient zgłosił przelew ${sum(row)}. W tytule jest kod ${depositCode(row.id)}.`, since: row.deposit.sentAt, href: href(row), action: "Sprawdź" });
    for (const row of late) add(2, { key: `visit:${row.id}`, kind: "visit_deposit", title: `Nie ma wpłaty: ${who(row)}`, detail: `Termin wpłaty ${sum(row)} minął ${onDay(row.deposit.dueOn)}.`, since: null, href: href(row), action: "Zobacz" });
    for (const row of refund) add(2, { key: `visit:${row.id}`, kind: "visit_deposit", title: `${isKeepable(row.deposit.kind) ? "Rozlicz" : "Zwróć"} ${word(row).acc}: ${who(row)}`, detail: `${sum(row)} za odwołaną rezerwację, ${when(row.startsAt, now)}.`, since: null, href: href(row), action: "Rozlicz" });
  }
  if (pending.length > 3) add(2, { key: "visits:pending", kind: "visit_pending", count: pending.length, title: `${count(pending.length, ["prośba o rezerwację czeka", "prośby o rezerwację czekają", "próśb o rezerwację czeka"])} na Twoje „tak”`, detail: `Najbliższa: ${who(pending[0])}, ${when(pending[0].startsAt, now)}.`, since: oldest(pending), href: "/calendar", action: "Potwierdź" });
  else for (const row of pending) add(2, { key: `visit:${row.id}`, kind: "visit_pending", title: `Potwierdź ${words.acc}: ${who(row)}`, detail: `${what(row)}. Klient czeka na odpowiedź.${state(row) === "planned" ? ` Potem poprosimy o ${word(row).acc} ${sum(row)}.` : ""}`, since: row.since, href: href(row), action: "Potwierdź" });
  for (const row of cancelled) add(2, { key: `visit:${row.id}`, kind: "visit_cancelled", title: `${row.cancelledBy === "deadline" ? "Nie było wpłaty" : row.kind === "stay" ? "Odwołany pobyt" : `${agree(words, "Odwołan")} ${words.nom}`}: ${who(row)}`,
    detail: `${row.cancelledBy === "deadline" ? `Termin ${when(row.startsAt, now)} jest znowu wolny.` : `Zwolnił się termin ${when(row.startsAt, now)}.`}${freed(row)}${state(row) === "refund" ? ` ${word(row).nom.replace(/^./, letter => letter.toUpperCase())} ${sum(row)} jest do rozliczenia.` : ""}`, since: row.since, href: href(row), action: earlier && row.kind !== "stay" ? "Zaproponuj" : "Zobacz" });

  const tomorrow = addDays(dayKey(now), 1), byMail = mailbox && (settings.remindDay || settings.remindSoon);
  const bySms = visit => visit.remindable && dayKey(visit.startsAt) === tomorrow && !(visit.hasEmail && byMail), remind = visits.filter(bySms).length;
  // Goście na dziś i jutro bez godziny. Kto i tak dostanie SMS z przypomnieniem, tam o nią zapytamy.
  const unknown = !settings.askArrival ? [] : visits.filter(visit => visit.kind === "stay" && !visit.arrival && ["booked", "confirmed"].includes(visit.status) && [dayKey(now), tomorrow].includes(dayKey(visit.startsAt)) && !bySms(visit));
  if (remind) add(3, { key: "visits:remind", kind: "visits_remind", count: remind, title: `Przypomnij SMS-em o jutrze: ${count(remind, ["osoba", "osoby", "osób"])}`,
    detail: byMail ? "Nie podały e-maila. Treść jest gotowa, wysyłasz ze swojego telefonu." : "Treść jest gotowa, wysyłasz ze swojego telefonu.", since: null, href: `/calendar?dzien=${tomorrow}`, action: "Przypomnij" });

  if (unknown.length) add(3, { key: "visits:arrival", kind: "visits_arrival", count: unknown.length, title: unknown.length === 1 ? `Nie wiesz, o której przyjedzie ${who(unknown[0])}` : `${count(unknown.length, ["gość nie podał", "goście nie podali", "gości nie podało"])} godziny przyjazdu`,
    detail: `Przyjazd ${unknown.every(visit => dayKey(visit.startsAt) === tomorrow) ? "jutro" : unknown.some(visit => dayKey(visit.startsAt) === tomorrow) ? "dziś i jutro" : "dziś"}. SMS z pytaniem jest gotowy.`, since: null, href: unknown.length === 1 ? href(unknown[0]) : "/calendar", action: "Zapytaj" });

  if (hours.length > 2) add(4, { key: "visits:hours", kind: "visit_arrival", tone: "info", count: hours.length, title: `${count(hours.length, ["gość podał", "goście podali", "gości podało"])} godzinę przyjazdu`, detail: `Najbliżej: ${who(hours[0])}, ${relativeDay(dayKey(hours[0].startsAt), dayKey(now))} około ${hours[0].arrival}.`, since: newest(hours), href: "/calendar", action: "Zobacz" });
  else for (const row of hours) add(4, { key: `visit:${row.id}`, kind: "visit_arrival", tone: "info", title: `${who(row)}: przyjazd około ${row.arrival}`, detail: `${joined([row.who && row.title, relativeDay(dayKey(row.startsAt), dayKey(now))]).replace(/^./, letter => letter.toUpperCase())}.`, since: row.since, href: href(row), action: "Zobacz" });
  for (const row of moved) add(4, { key: `visit:${row.id}`, kind: "visit_moved", tone: "info", title: filled(row) ? `Luka zapełniona: ${who(row)}` : `${agree(words, "Przełożon")} ${words.nom}: ${who(row)}`, detail: filled(row) ? `Bierze wolny termin ${when(row.startsAt, now)}.${filled(row).recoveredGr ? ` Odzyskane ${money(filled(row).recoveredGr)}.` : ""}` : `Nowy termin: ${when(row.startsAt, now)}.`, since: row.since, href: href(row), action: "Zobacz" });
  if (fresh.length > 2) add(4, { key: "visits:new", kind: "visit_new", tone: "info", count: fresh.length, title: `${count(fresh.length, ["nowa rezerwacja online", "nowe rezerwacje online", "nowych rezerwacji online"])}`, detail: `Najbliższa: ${who(fresh[0])}, ${when(fresh[0].startsAt, now)}.`, since: newest(fresh), href: "/calendar", action: "Zobacz" });
  else for (const row of fresh) add(4, { key: `visit:${row.id}`, kind: "visit_new", tone: "info", title: `Nowa rezerwacja online: ${who(row)}`, detail: `${what(row)}.${waitsForDeposit(row) ? ` Czeka na ${word(row).acc} ${sum(row)} ${untilDay(row.deposit.dueOn, dayKey(now))}.` : ""}`, since: row.since, href: href(row), action: "Zobacz" });
  return items;
}
