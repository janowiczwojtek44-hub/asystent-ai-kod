// Wolne terminy. Te same zasady ma funkcja bazy asystent_private.find_visit_slot, która podejmuje
// ostateczną decyzję przy zapisie (pod blokadą). Tu liczymy, co pokazać klientowi i właścicielowi.
import { addDays, atWarsaw, dayClock, dayKey, daysBetween, minutesLabel, minutesOfDay, parseTime, weekdayOf } from "./time.mjs";
import { holidayName } from "./holidays.mjs";
import { slackAround, stayPrice } from "./rooms.mjs";

/** Statusy, które zajmują termin. „Nie przyszedł” i „odwołana” go zwalniają. */
const OCCUPYING = new Set(["pending", "booked", "confirmed", "done"]);
const MINUTE = 60000;

/** Firma bez zapisanych godzin otwarcia: poniedziałek–piątek 9–17. */
export function defaultHours(rows) {
  if (Array.isArray(rows) && rows.length) return rows;
  return [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, is_open: weekday <= 5, opens_at: "09:00", closes_at: "17:00" }));
}

/** Godziny pracy danego dnia: własne osoby albo firmowe. null = wolne. */
export function workingWindow(day, { hours, settings, resource }) {
  if (settings?.closed_on_holidays && holidayName(day)) return null;
  const weekday = weekdayOf(day);
  const own = resource?.hours;
  if (own && Object.hasOwn(own, String(weekday))) {
    const pair = own[weekday];
    const from = parseTime(pair?.[0]), to = parseTime(pair?.[1]);
    return from === null || to === null || from >= to ? null : { from, to };
  }
  const row = hours.find(item => Number(item.weekday) === weekday);
  const from = parseTime(row?.opens_at), to = parseTime(row?.closes_at);
  return !row?.is_open || from === null || to === null || from >= to ? null : { from, to };
}

/** Najdłuższy dzień pracy w minutach. Usługa, która się w nim nie mieści, nie ma wolnych godzin online: umawia się ją wiadomością. */
export function longestDay({ hours, resources = [] }) {
  const rows = defaultHours(hours), length = pair => { const from = parseTime(pair?.[0]), to = parseTime(pair?.[1]); return from === null || to === null ? 0 : Math.max(0, to - from); };
  const company = weekday => { const row = rows.find(item => Number(item.weekday) === weekday); return row?.is_open ? length([row.opens_at, row.closes_at]) : 0; };
  const of = resource => [1, 2, 3, 4, 5, 6, 7].map(weekday => (resource?.hours && Object.hasOwn(resource.hours, String(weekday)) ? length(resource.hours[weekday]) : company(weekday)));
  return Math.max(0, ...(resources.length ? resources.flatMap(of) : of(null)));
}

const normalize = visit => ({ id: visit.id, kind: visit.kind, status: visit.status, serviceId: visit.service_id, resourceId: visit.resource_id, people: visit.people || 1, from: Date.parse(visit.starts_at), to: Date.parse(visit.ends_at) });

/**
 * Szuka wolnych godzin dla jednej usługi.
 * resources: osoby i stanowiska firmy; capacities: pojemność usług grupowych (id -> liczba miejsc);
 * busy: zajęte terminy z Kalendarza Google; people: ile osób przyjdzie.
 */
export function createSlotFinder({ now = new Date(), hours, settings, service, resources = [], visits = [], capacities = {}, busy = [], people = 1, resourceId = null, ignoreVisitId = null, onlineOnly = false }) {
  const nowMs = now.getTime();
  const openHours = defaultHours(hours);
  const step = settings.slot_step_min || 30, gap = (settings.buffer_min || 0) * MINUTE;
  const seats = service.capacity || 1, duration = service.duration_min;
  const breakFrom = parseTime(settings.break_start), breakTo = parseTime(settings.break_end);
  const staff = resources.filter(item => item.is_active && item.kind !== "room");
  const candidates = staff.filter(item => (!service.resource_ids?.length || service.resource_ids.includes(item.id))
    && (!resourceId || item.id === resourceId) && (!onlineOnly || item.online !== false)
    && (seats > 1 || people <= 1 || item.capacity >= people)).sort((left, right) => left.capacity - right.capacity);
  // Firma ma osoby lub stanowiska, ale żadne nie robi tej usługi.
  const impossible = staff.length > 0 && !candidates.length;
  const taken = visits.map(normalize).filter(item => item.id !== ignoreVisitId && item.status !== "cancelled");
  const closed = taken.filter(item => item.kind === "block" && !item.resourceId);
  const occupying = taken.filter(item => OCCUPYING.has(item.status));
  const google = busy.map(item => ({ from: Date.parse(item.start), to: Date.parse(item.end) })).filter(item => item.to > item.from);
  const seatsOf = id => (id === service.id ? seats : capacities[id]) || 1;
  const clash = (item, from, to) => { const margin = item.kind === "block" ? 0 : gap; return item.from < to + margin && item.to > from - margin; };

  /** Ile wizyt ma dana osoba tego dnia — nowe rozkładamy po równo. */
  const loads = new Map();
  function loadOf(id, day) {
    const key = `${day}|${id}`;
    if (!loads.has(key)) loads.set(key, occupying.filter(item => item.resourceId === id && item.kind !== "block" && dayKey(item.from) === day).length);
    return loads.get(key);
  }

  /** `onDuty`: osoby, które o tej godzinie pracują (domyślnie wszystkie robiące usługę). */
  function check(from, to, day = dayKey(from), onDuty = null) {
    if (impossible || closed.some(item => item.from < to && item.to > from)) return null;
    if (seats > 1) {
      const groups = new Map();
      for (const item of occupying) if (item.serviceId === service.id && item.from === from) groups.set(item.resourceId, (groups.get(item.resourceId) || 0) + item.people);
      for (const [id, used] of groups) if (used + people <= seats) return { resourceIds: id ? [id] : [], left: seats - used };
      if (groups.size || people > seats) return null;
    }
    if (!candidates.length) {
      if (occupying.some(item => clash(item, from, to)) || google.some(item => item.from < to && item.to > from)) return null;
      return { resourceIds: [], left: seats };
    }
    const pool = onDuty ? candidates.filter(candidate => onDuty.includes(candidate.id)) : candidates;
    const free = pool.filter(candidate => !occupying.some(item => item.resourceId === candidate.id && clash(item, from, to)));
    const loose = new Set(occupying.filter(item => !item.resourceId && item.kind !== "block" && item.from < to + gap && item.to > from - gap)
      .map(item => item.serviceId && seatsOf(item.serviceId) > 1 ? `${item.serviceId}|${item.from}` : item.id));
    const away = google.some(item => item.from < to && item.to > from) ? 1 : 0;
    if (free.length <= loose.size + away) return null;
    free.sort((left, right) => left.capacity - right.capacity || loadOf(left.id, day) - loadOf(right.id, day));
    return { resourceIds: free.map(item => item.id), left: seats };
  }

  function startsOf(day) {
    if (service.fixed_times?.length) {
      if (settings.closed_on_holidays && holidayName(day)) return new Map();
      const weekday = weekdayOf(day);
      return new Map(service.fixed_times.filter(item => Number(item.weekday) === weekday && parseTime(item.time) !== null).map(item => [parseTime(item.time), null]).sort((left, right) => left[0] - right[0]));
    }
    const windows = (candidates.length ? candidates : [null]).map(resource => ({ id: resource?.id, window: workingWindow(day, { hours: openHours, settings, resource }) })).filter(item => item.window);
    const starts = new Map();
    for (const { id, window } of windows) for (let at = window.from; at + duration <= window.to; at += step) starts.set(at, [...(starts.get(at) || []), id]);
    return new Map([...starts].sort((left, right) => left[0] - right[0]));
  }

  function day(key) {
    const distance = daysBetween(dayKey(nowMs), key);
    if (impossible || distance < 0 || distance > (settings.horizon_days ?? 30)) return [];
    const clock = dayClock(key), earliest = nowMs + (settings.lead_time_min || 0) * MINUTE, result = [];
    for (const [at, working] of startsOf(key)) {
      if (!service.fixed_times?.length && breakFrom !== null && breakTo !== null && at < breakTo && at + duration > breakFrom) continue;
      const from = clock(at), to = from + duration * MINUTE;
      if (from < earliest) continue;
      const free = check(from, to, key, candidates.length ? working : null);
      if (free) result.push({ start: new Date(from).toISOString(), end: new Date(to).toISOString(), minutes: at, label: minutesLabel(at), resourceIds: free.resourceIds, left: free.left });
    }
    return result;
  }

  /** Osoby, które mogą przyjąć wizytę o tej godzinie; wolne i najmniej zajęte na początku. Dla bazy. */
  function poolAt(start) {
    const key = dayKey(start), working = startsOf(key).get(minutesOfDay(start)), free = check(Date.parse(start), Date.parse(start) + duration * MINUTE, key, candidates.length ? working : null);
    const pool = candidates.map(item => item.id).filter(id => !working || working.includes(id));
    return [...(free?.resourceIds || []), ...pool.filter(id => !free?.resourceIds.includes(id))];
  }

  return { day, check, poolAt, candidates: candidates.map(item => item.id) };
}

// ------------------------------------------------------------------ Noclegi

const roomBusy = (room, from, to, visits) => visits.some(item => item.status !== "cancelled" && (OCCUPYING.has(item.status) || item.kind === "block") && (item.resourceId === room.id || (item.kind === "block" && !item.resourceId)) && item.from < to && item.to > from);
const looseStays = (from, to, visits) => visits.filter(item => item.kind === "stay" && !item.resourceId && OCCUPYING.has(item.status) && item.from < to && item.to > from).length;
export const stayTimes = settings => ({ checkin: parseTime(settings.checkin_time) ?? 900, checkout: parseTime(settings.checkout_time) ?? 660 });

/** Wolne domki i pokoje na cały pobyt, od najtańszych. */
export function stayRooms({ arrival, departure, people = 1, rooms, visits, settings, onlineOnly = false }) {
  const nights = daysBetween(arrival, departure);
  if (nights < 1 || nights > 90) return [];
  const { checkin, checkout } = stayTimes(settings), taken = visits.map(normalize);
  const from = atWarsaw(arrival, checkin).getTime(), to = atWarsaw(departure, checkout).getTime();
  const free = rooms.filter(room => room.kind === "room" && room.is_active && (!onlineOnly || room.online !== false) && room.capacity >= people && !roomBusy(room, from, to, taken));
  if (free.length <= looseStays(from, to, taken)) return [];
  // Z takich samych pokoi najpierw ten, w którym zostanie najmniej pustych nocy dookoła pobytu.
  const kept = taken.filter(item => item.status !== "cancelled"), slack = new Map(free.map(room => [room.id, slackAround(room.id, from, to, kept)]));
  const cheaper = (left, right) => { const one = left.totalGr ?? Infinity, other = right.totalGr ?? Infinity; return one === other ? 0 : one - other; };
  return free.map(room => ({ id: room.id, name: room.name, nights, totalGr: stayPrice(room, nights) }))
    .sort((left, right) => cheaper(left, right) || left.name.localeCompare(right.name, "pl") || slack.get(left.id) - slack.get(right.id));
}

/** Kalendarz przyjazdów: ile miejsc jest wolnych danej nocy i czy można tego dnia zacząć pobyt. */
export function stayCalendar({ from, days, people = 1, rooms, visits, settings, now = new Date(), onlineOnly = false, names = false }) {
  const { checkin, checkout } = stayTimes(settings), taken = visits.map(normalize), needed = Math.max(1, settings.min_nights || 1);
  const fitting = rooms.filter(room => room.kind === "room" && room.is_active && (!onlineOnly || room.online !== false) && room.capacity >= people);
  const today = dayKey(now), earliest = now.getTime() + (settings.lead_time_min || 0) * MINUTE;
  const nights = Array.from({ length: days + needed }, (_, index) => {
    const day = addDays(from, index), start = atWarsaw(day, checkin).getTime(), end = atWarsaw(addDays(day, 1), checkout).getTime();
    const free = fitting.filter(room => !roomBusy(room, start, end, taken)).map(room => room.id);
    return { day, start, free, spare: Math.max(0, free.length - looseStays(start, end, taken)) };
  });
  return nights.slice(0, days).map((night, index) => {
    const span = nights.slice(index, index + needed), distance = daysBetween(today, night.day);
    const open = distance >= 0 && distance <= (settings.horizon_days ?? 30) && night.start >= earliest;
    return { day: night.day, free: night.spare, ...(names ? { rooms: night.spare ? night.free : [] } : {}), arrival: open && span.every(item => item.spare > 0) && night.free.some(id => span.every(item => item.free.includes(id))) };
  });
}
