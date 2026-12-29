// Przykładowa firma do rezerwacji na próbę. Terminy liczy ten sam kod co w aplikacji, wiadomości też są prawdziwe,
// ale wszystko dzieje się w przeglądarce: nic nie jest wysyłane ani zapisywane.
import { depositFor } from "./deposit.mjs";
import { clientEmail, clientSms, whenText } from "./messages.mjs";
import { holidayName } from "./holidays.mjs";
import { cardOffers, guestCard, roomLabel, sameCard } from "./rooms.mjs";
import { createSlotFinder, stayCalendar, stayRooms, stayTimes } from "./slots.mjs";
import { addDays, atWarsaw, dayKey, daysBetween, formatDay, formatTime, minutesOfDay, parseTime, weekdayOf } from "./time.mjs";
import { horizonFor, tradeByKey } from "../trades/presets.mjs";

// Nazwa, zdanie o firmie, godziny w tygodniu, w sobotę i w niedzielę, zespół, ceny usług w złotych („od” jako tekst).
const COMPANIES = {
  fryzjer: ["Salon Ania", "Strzyżenie i koloryzacja w centrum miasta.", "9-17", "9-14", "", ["Ania", "Kasia"], [90, 50, 40, "320", "190", 70, 160]],
  barber: ["Barber u Kuby", "Włosy i broda, bez pośpiechu.", "10-19", "9-15", "", ["Kuba", "Olek"], [80, 120, 50, 50, 60]],
  kosmetyka: ["Studio Oli", "Paznokcie, brwi i rzęsy.", "9-18", "9-14", "", ["Ola", "Nina"], [130, 180, 150, 140, 50, 130, 190]],
  masaz: ["Gabinet Marka", "Masaż i terapia manualna.", "8-18", "", "", ["Marek"], [160, 150, 90, 170, 180, 180]],
  trener: ["Studio Ruch", "Treningi indywidualne i małe grupy.", "7-21", "8-14", "", ["Patryk", "Lena"], [140, 200, 35, 150, 110]],
  mechanik: ["Warsztat u Zbyszka", "Mechanika, opony i klimatyzacja.", "8-17", "8-13", "", ["Podnośnik 1", "Podnośnik 2"], ["120", 150, "250", 250, 180, 150, 160, null]],
  detailing: ["Czyste Auto", "Mycie, wnętrza i ochrona lakieru.", "8-18", "8-14", "", ["Boks 1", "Boks 2"], [120, 250, "400", "900", "1800", 160]],
  remonty: ["Remonty Darka", "Łazienki, kuchnie i malowanie.", "7-16", "", "", ["Ekipa 1", "Ekipa 2"], [null, 150, null, null, null, null]],
  instalator: ["Instalacje Tomka", "Woda, prąd i ogrzewanie.", "7-17", "8-12", "", ["Tomek", "Darek"], ["250", 150, "300", "180", 200, null]],
  sprzatanie: ["Czysty Dom", "Mieszkania, domy i biura.", "8-17", "8-13", "", ["Ekipa 1", "Ekipa 2"], ["220", "320", "180", "500", "200", "200"]],
  ogrody: ["Ogrody Basi", "Trawniki, żywopłoty i porządki.", "7-17", "8-13", "", ["Ekipa 1", "Ekipa 2"], ["150", "400", null, "1800", "450", "500"]],
  fotograf: ["Studio Kadr", "Sesje rodzinne, biznesowe i śluby.", "10-18", "10-15", "", ["Ania"], [450, 350, 600, 550, "3500", 50, null]],
  groomer: ["Psi Salon", "Strzyżenie i kąpiel, spokojnie i bez klatek.", "9-17", "9-13", "", ["Magda", "Iza"], [130, 170, "230", 90, 180, 30]],
  korepetycje: ["Matma u Ewy", "Szkoła podstawowa, matura, ósma klasa.", "14-20", "9-14", "", ["pani Ewa"], [100, 90, 150, 60, 50]],
  "nauka-jazdy": ["Szkoła Jazdy Zielone Światło", "Kategoria B i jazdy doszkalające.", "8-18", "8-14", "", ["pan Darek", "pani Iwona"], [200, 110, 100, 210]],
  noclegi: ["Domki pod Lasem", "Cisza, las i staw. Zwierzęta mile widziane.", "", "", "", [], [380, 520, 190]],
  gastronomia: ["Bistro pod Lipą", "Domowa kuchnia i mały ogródek.", "12-22", "12-22", "12-20", [["Stolik 1", 2], ["Stolik 2", 4], ["Stolik 3", 4], ["Stolik przy oknie", 6]], [null, null, 90]],
  catering: ["Torty u Marty", "Torty, słodkie stoły i małe przyjęcia.", "9-17", "9-13", "", ["Marta"], [null, null, 60, null, null]],
  tatuaz: ["Studio Kreska", "Delikatne linie i duże projekty.", "11-19", "11-16", "", ["Igor", "Mela"], [null, "400", "900", "1600", null, 180]],
  biuro: ["Kancelaria na Rynku", "Umowy, spadki i sprawy firmowe.", "8-16", "", "", ["mec. Nowak", "mec. Lis"], [300, 250, null, 350, null]],
};
// Domki z przykładu: rysunki z plików strony zamiast zdjęć prawdziwego miejsca.
const ROOMS = [
  ["Drewniany domek na skraju lasu. Na dole salon z kominkiem i kuchnia, na górze dwie sypialnie. Rano na tarasie słychać tylko ptaki.", ["Kominek", "Kuchnia", "Taras", "Parking", "Zwierzęta mile widziane"], ["domek-las", "salon-kominek"]],
  ["Największy z naszych domków, z własnym pomostem i miejscem na ognisko. Trzy sypialnie i stół, przy którym zmieści się cała rodzina.", ["Nad samym stawem", "Kuchnia", "Grill", "Parking", "Łóżeczko dla dziecka"], ["domek-staw", "pomost"]],
  ["Cichy pokój na piętrze. Śniadanie podajemy od 8:00 do 10:00.", ["Prywatna łazienka", "Śniadanie w cenie", "Wi-Fi"], ["pokoj"]],
];
// Prawdziwe pokoje pod trzecią kartą: gość widzi jeden „Pokój dwuosobowy”, właściciel numer.
const SAME = { 2: ["3", "4", "5"] }, NOTES = { 3: "widok na las", 4: "widok na staw", 5: "na końcu korytarza, najciszej" };
const PEOPLE = ["Anna N.", "Piotr W.", "Ewa L.", "Tomasz K.", "Joanna S.", "Marek D.", "Iwona M.", "Paweł Z.", "Monika B.", "Jan R."];
const DAY = 86400000, MINUTE = 60000;

/** Powtarzalny „los”: ta sama firma ma przy każdym wejściu ten sam grafik. */
const spread = text => { let value = 2166136261; for (const char of text) value = Math.imul(value ^ char.codePointAt(0), 16777619); value ^= value >>> 13; value = Math.imul(value, 1540483477); return (value ^ (value >>> 15)) >>> 0; };
const pad = hour => `${String(hour).padStart(2, "0")}:00`;
function week(plain, saturday, sunday) {
  return [plain, plain, plain, plain, plain, saturday, sunday].map((text, index) => { const [from, to] = text.split("-"); return { weekday: index + 1, is_open: Boolean(text), opens_at: text ? pad(from) : null, closes_at: text ? pad(to) : null }; });
}

/** Ustawienia, usługi, zespół i grafik przykładowej firmy w kształcie prawdziwego kalendarza. Zapisy są najwcześniej na pojutrze, żeby zawsze było widać przypomnienie. */
export function demoConfig(key, now = new Date()) {
  const trade = tradeByKey(key in COMPANIES ? key : "fryzjer"), [name, intro, plain, saturday, sunday, team, prices] = COMPANIES[trade.key], stays = trade.mode === "stays", today = dayKey(now);
  const hours = stays ? [] : week(plain, saturday, sunday), price = value => (value === null || value === undefined ? null : Number(value) * 100);
  const resources = stays
    ? trade.rooms.flatMap((room, index) => (SAME[index] || [""]).map((number, copy) => ({ id: copy ? `r${index}-${number}` : `r${index}`, room_number: number, room_note: NOTES[number] || "", pick_room: true, twin_of: copy ? `r${index}` : null, kind: "room", name: room.name, description: ROOMS[index][0], tone: index, capacity: room.capacity, price_gr: price(prices[index]), hours: null, online: true, is_active: true, position: index, deposit_gr: null, features: ROOMS[index][1], photos: ROOMS[index][2].map(file => ({ id: file, url: `/przyklad/${file}.svg`, width: 1200, height: 800 })) })))
    : team.map((item, index) => ({ id: `r${index}`, kind: trade.staff.kind, name: Array.isArray(item) ? item[0] : item, description: "", tone: index, capacity: Array.isArray(item) ? item[1] : 1, price_gr: null, hours: null, online: true, is_active: true, position: index, deposit_gr: null, features: [], photos: [], room_number: "", twin_of: null }));
  const services = stays ? [] : trade.services.map((service, index) => ({
    id: `s${index}`, name: service.name, description: "", prep_note: service.prep_note || "", duration_min: service.duration_min, price_gr: price(prices[index]), price_from: typeof prices[index] === "string", capacity: service.capacity || 1,
    place: service.place || "onsite", resource_ids: [], recall_days: service.recall_days || null, fixed_times: [], online: true, tone: index, is_active: true, position: index, deposit_gr: null, features: [], photos: [],
  }));
  const settings = {
    trade: trade.key, mode: trade.mode, slug: "przyklad", online_enabled: true, intro, rules: "", slot_step_min: trade.step, lead_time_min: Math.max(trade.lead, 2880), horizon_days: Math.min(90, horizonFor(trade)), buffer_min: trade.buffer, break_start: null, break_end: null,
    closed_on_holidays: !stays, auto_confirm: true, choose_resource: resources.length > 1 && trade.staff.kind === "person", cancel_window_h: 12, checkin_time: "15:00", checkout_time: "11:00", min_nights: stays ? 2 : 1,
    client_fields: trade.fields, mail_channel: "gmail", confirm_email: true, remind_day: true, remind_day_hour: 17, remind_soon: false, remind_soon_min: 120, ask_review: true, recall: true, notify_owner: true, notify_email: "", brief: true, brief_hour: 7, signature: "", feed_version: 1,
    deposit_mode: "none", deposit_percent: 30, deposit_fixed_gr: null, deposit_kind: "zaliczka", deposit_days: 3, deposit_release: false, deposit_terms: "", pay_name: "", pay_account: null, pay_blik: null, ask_arrival: stays, arrival_until: "21:00", arrival_phone: "", ai_booking: false, share_stats: false, fill_gaps: false,
  };
  return {
    settings, services, resources, hours, business: { name, address: "", phone: "", email: "", industry: trade.name, reviewUrl: "https://g.page/r/przyklad", logoUrl: "" }, mailboxes: [{ channel: "gmail", account: "" }], googleConnected: false, bookingUrl: "", feedUrl: "", accountHint: "",
    visits: stays ? demoStays(trade.key, resources, today) : demoVisits(trade.key, { services, resources, hours, settings }, today),
  };
}

function demoVisits(key, { services, resources, hours, settings }, today) {
  const visits = [], short = services.filter(service => service.capacity === 1 && service.duration_min <= 240), step = settings.slot_step_min;
  for (let offset = 0; offset <= 42; offset += 1) {
    const day = addDays(today, offset), row = hours[weekdayOf(day) - 1], from = parseTime(row.opens_at), to = parseTime(row.closes_at);
    if (!row.is_open) continue;
    // Co kilka dni jest luźniej, żeby zmieściła się też praca na cały dzień.
    const crowd = spread(`${key}|${day}`) % 4 === 0 ? 5 : offset < 9 ? 64 : 42;
    for (const resource of resources) for (let at = from; at < to;) {
      const dice = spread(`${key}|${day}|${resource.id}|${at}`), service = short[dice % short.length], busy = (dice >>> 8) % 100 < crowd;
      if (!busy || at + service.duration_min > to) { at += Math.max(30, step); continue; }
      visits.push({ id: `v${visits.length}`, kind: "visit", status: "booked", service_id: service.id, resource_id: resource.id, people: 1, title: service.name, who: PEOPLE[(dice >>> 16) % PEOPLE.length], starts_at: atWarsaw(day, at).toISOString(), ends_at: atWarsaw(day, at + service.duration_min).toISOString() });
      at += Math.ceil((service.duration_min + settings.buffer_min) / step) * step;
    }
  }
  return visits;
}
function demoStays(key, rooms, today) {
  const visits = [];
  for (const room of rooms) for (let offset = spread(`${key}|${room.id}`) % 6; offset < 95;) {
    const nights = 2 + (spread(`${key}|${room.id}|${offset}`) % 4), day = addDays(today, offset);
    visits.push({ id: `v${visits.length}`, kind: "stay", status: "booked", service_id: null, resource_id: room.id, people: 2, title: "", who: PEOPLE[offset % PEOPLE.length], starts_at: atWarsaw(day, 900).toISOString(), ends_at: atWarsaw(addDays(day, nights), 660).toISOString() });
    offset += nights + 1 + (spread(`${room.id}|${day}`) % 7);
  }
  return visits;
}

/** Wolne godziny, noce i pokoje przykładowej firmy: te same odpowiedzi, jakie strona rezerwacji dostaje z serwera. */
export function demoAnswers(config, now = new Date()) {
  const { settings, hours, services, resources, visits } = config, only = id => id ? sameCard(resources, id) : resources;
  return {
    days({ service: serviceId, resource, people, from, days }) {
      const service = services.find(item => item.id === serviceId), finder = createSlotFinder({ now, hours, settings, service, resources, visits, people, resourceId: resource || null, onlineOnly: true });
      return Array.from({ length: days }, (_, index) => addDays(from, index)).map(day => ({ day, slots: finder.day(day).map(({ start, label, left }) => ({ start, label, left })) }));
    },
    nights: ({ from, days, people, room }) => stayCalendar({ from, days, people, rooms: only(room), visits, settings, now, onlineOnly: true }).map(({ day, free, arrival }) => ({ day, free, arrival })),
    rooms: ({ arrival, departure, people, room: chosen }) => cardOffers(stayRooms({ arrival, departure, people, rooms: only(chosen), visits, settings, onlineOnly: true }), resources).map(offer => {
      const card = resources.find(item => item.id === offer.id), { id, name, description, features, capacity, price_gr, deposit_gr } = card, shown = guestCard(card, resources);
      return { id, name, description, features, ...shown, ...(shown.pick ? { free: offer.roomIds } : {}), capacity, priceGr: price_gr, nights: offer.nights, totalGr: offer.totalGr, depositGr: depositFor(settings, { deposit_gr }, offer.totalGr) };
    }),
  };
}

/** Z e-maila zostaje to, co klient przeczyta: bez pustych linii i bez adresów linków. */
const letter = ({ subject, body }) => ({ subject, lines: body.split("\n").map(line => line.trim()).filter(line => line && !line.startsWith("http")).map(line => line.replace(/:\s*(https?:\S+)?$/, ".")) });

/** Co dzieje się po rezerwacji bez udziału właściciela: kalendarz, potwierdzenie, przypomnienie, opinia i zaproszenie. */
export function demoAfter(config, request, now = new Date()) {
  const { settings, services, resources, visits, business } = config, stay = request.kind === "stay", service = services.find(item => item.id === request.serviceId), times = stayTimes(settings);
  const starts = stay ? atWarsaw(request.arrival, times.checkin) : new Date(request.start), ends = stay ? atWarsaw(request.departure, times.checkout) : new Date(starts.getTime() + service.duration_min * MINUTE), day = dayKey(starts);
  const [free] = stay ? stayRooms({ arrival: request.arrival, departure: request.departure, people: request.people, rooms: sameCard(resources, request.roomId).filter(item => !request.unitId || item.id === request.unitId), visits, settings, onlineOnly: true }) : [];
  const able = stay ? resources.filter(item => item.id === (free?.id || request.roomId)) : resources.filter(item => (!request.resourceId || item.id === request.resourceId) && item.capacity >= (service.capacity > 1 ? 1 : request.people || 1)
    && !visits.some(visit => visit.resource_id === item.id && Date.parse(visit.starts_at) < ends.getTime() && Date.parse(visit.ends_at) > starts.getTime())).sort((left, right) => left.capacity - right.capacity);
  const resource = able[0] || resources[0], room = stay ? resource : null, hour = stay && request.time || null, nights = stay ? daysBetween(request.arrival, request.departure) : 0, title = stay ? room.name : service.name, name = request.name.trim();
  const data = {
    visit: { kind: request.kind, status: "booked", title, startsAt: starts.toISOString(), endsAt: ends.toISOString(), people: request.people > 1 ? request.people : null, priceGr: stay ? (room.price_gr || 0) * nights : service.price_gr, priceFrom: !stay && service.price_from, address: request.address || "", clientName: name, place: stay ? null : service.place, prepNote: service?.prep_note || "", resource: stay ? null : resource?.name, resourceKind: resource?.kind, arrival: hour, roomNumber: room?.room_number, roomNote: room?.room_note, roomChosen: Boolean(stay && request.unitId) },
    settings: { trade: settings.trade, slug: settings.slug, cancelWindowH: settings.cancel_window_h, signature: "", askArrival: settings.ask_arrival, arrivalPhone: settings.arrival_phone }, business: { name: business.name, address: "", phone: "", reviewUrl: business.reviewUrl },
  };
  const link = { visitUrl: "https://link", bookingUrl: "https://link" }, write = (type, at) => letter(clientEmail(type, data, { now: at, ...link })), email = Boolean(request.email.trim());
  const remindAt = atWarsaw(addDays(day, -1), settings.remind_day_hour * 60), reminds = remindAt.getTime() > now.getTime() + 3600000, invite = !stay && service.recall_days ? addDays(day, service.recall_days) : null;
  return {
    title, when: stay ? `${formatDay(request.arrival, "date")} – ${formatDay(request.departure, "date")}` : `${formatDay(day)}, ${formatTime(starts)}`, day, minutes: hour ? parseTime(hour) : minutesOfDay(starts), email, marketing: Boolean(request.marketing) && email,
    calendar: stay ? [{ time: hour || formatDay(request.arrival, "short"), title: roomLabel(title, room.room_number), who: name, fresh: true }]
      : [...visits.filter(visit => dayKey(visit.starts_at) === day && visit.resource_id === resource?.id).map(visit => ({ time: formatTime(visit.starts_at), title: visit.title, who: visit.who, fresh: false, at: Date.parse(visit.starts_at) })), { time: formatTime(starts), title, who: name, fresh: true, at: starts.getTime() }].sort((left, right) => left.at - right.at).map(({ time, title: label, who, fresh }) => ({ time, title: label, who, fresh })),
    calendarOf: stay ? "" : resource?.name || "",
    confirm: email ? write("confirm", now) : null,
    sms: email ? "" : clientSms("remind", data, { now: remindAt, visitUrl: "link" }),
    remind: email && reminds ? { at: `${formatDay(dayKey(remindAt))}, ${formatTime(remindAt)}`, ...write("remind_day", remindAt) } : null,
    review: write("review", new Date(ends.getTime() + DAY)), invite: invite ? { at: formatDay(invite, "date"), ...write("recall", atWarsaw(invite, 600)) } : null, spoken: whenText(starts, now),
  };
}
export const DEMO_TRADES = Object.keys(COMPANIES);

/** Najbliższy taki dzień tygodnia, najwcześniej za trzy dni i nie w święto: data w przykładzie nigdy nie jest przeszła. */
export function demoDay(weekday, today) {
  let day = addDays(today, 3);
  while (weekdayOf(day) !== weekday || holidayName(day)) day = addDays(day, 1);
  return day;
}
