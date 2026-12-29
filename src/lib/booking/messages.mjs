// Treści wiadomości o wizytach: szablony, bez AI. Jeden zestaw dla e-maili z kolejki i dla
// SMS-ów, które właściciel wysyła jednym kliknięciem ze swojego telefonu.
import { depositState, depositWords, formatAccount, refundRules, transferTitle, waitsForDeposit } from "./deposit.mjs";
import { dayKey, formatDay, formatTime, ofDay, onDay, relativeDay } from "./time.mjs";
import { formatPhone } from "./phone.mjs";
import { money } from "./money.mjs";
import { pluralPl } from "../plural-pl.mjs";
import { tradeByKey, wordsFor } from "../trades/presets.mjs";
import { arrivalPhone, askedFields } from "./arrival.mjs";
import { roomLabel } from "./rooms.mjs";
import { APP_NOTICE } from "../inbox/automated.mjs";

export { money };
const lines = (...parts) => parts.flat().filter(part => part !== null && part !== undefined && part !== false && part !== "").join("\n");
const paragraphs = (...parts) => parts.flat().filter(Boolean).join("\n\n");

/** "jutro o 14:00" albo "w środę, 30 grudnia o 14:00". */
export const whenText = (instant, now) => `${relativeDay(dayKey(instant), dayKey(now))} o ${formatTime(instant)}`;
/** Pobyt nazywamy dniem przyjazdu, wizytę — dniem i godziną. */
function moment(visit, now) {
  if (visit.kind !== "stay") return whenText(visit.startsAt, now);
  const day = dayKey(visit.startsAt), near = relativeDay(day, dayKey(now));
  return near.includes(",") ? `od ${ofDay(day)}` : `od ${near === "dziś" ? "dzisiaj" : near === "jutro" ? "jutra" : near}`;
}
/** „około 18:30”: godzina, którą podał gość. */
const about = visit => `około ${visit.arrival}`;
/** Firma pyta gości o godzinę przyjazdu, a gość może ją poprawić na swojej stronie. */
const asksHour = ({ visit, settings = {} }) => visit.kind === "stay" && Boolean(settings.askArrival);
const callAt = ({ settings = {}, business = {} }) => arrivalPhone({ arrival_phone: settings.arrivalPhone }, business);
export const visitSummary = (visit, now) => [moment(visit, now), visit.title].filter(Boolean).join(", ");

/** Stanowisko warsztatowe klienta nie interesuje; osoba i stolik tak. */
function whoLine(visit, trade) {
  const label = tradeByKey(trade).staff.one;
  if (!visit.resource) return "";
  if (visit.resourceKind === "station") return trade === "gastronomia" ? `Stolik: ${visit.resource}` : "";
  return `${label === "Osoba" || visit.resourceKind === "room" ? "U kogo" : label}: ${visit.resource}`;
}
const plainMoment = visit => visit.kind === "stay" ? formatDay(dayKey(visit.startsAt)) : `${formatDay(dayKey(visit.startsAt))}, ${formatTime(visit.startsAt)}`;

const upper = text => text.charAt(0).toUpperCase() + text.slice(1);
/** Zaliczka przypięta do wizyty. Stan zależy też od statusu: odwołana i wpłacona czeka na rozliczenie. */
const stateOf = ({ visit, deposit }) => depositState({ status: visit.status, deposit });
const restOf = ({ visit, deposit }) => visit.priceGr && !visit.priceFrom ? visit.priceGr - deposit.gr : 0;
const paidLines = data => stateOf(data) !== "paid" ? [] : [`${upper(depositWords(data.deposit.kind).nom)}: ${money(data.deposit.gr)}, ${depositWords(data.deposit.kind).paid}`, restOf(data) > 0 && `Zostaje do zapłaty: ${money(restOf(data))}`];
/** Dane do wpłaty. Baza podaje je tylko wtedy, gdy rezerwacja na nią czeka. */
const payment = ({ visit, deposit, pay }) => pay && (pay.account || pay.blik) ? lines(pay.account && `Numer konta: ${formatAccount(pay.account)}`, pay.account && pay.name && `Odbiorca: ${pay.name}`, `Kwota: ${money(deposit.gr)}`,
  `Tytuł: ${transferTitle({ id: visit.id, kind: deposit.kind, startsAt: visit.startsAt })}`, pay.blik && `${pay.account ? "Albo BLIK" : "BLIK"} na telefon: ${formatPhone(pay.blik)}`) : "";

/** Numer pokoju zna właściciel, a gość tylko wtedy, gdy sam ten pokój wybrał. Przydzielony przez nas może się jeszcze zmienić. */
const stayPlace = (visit, forOwner) => { const chosen = Boolean(visit.roomChosen && visit.roomNumber); return `${roomLabel(visit.resource || visit.title, forOwner || chosen ? visit.roomNumber : "")}${chosen && visit.roomNote ? ` (${visit.roomNote})` : ""}`; };
/** forOwner: z prawdziwym numerem pokoju. */
function details(data, { forOwner = false } = {}) {
  const { visit, business, settings = {} } = data;
  const from = dayKey(visit.startsAt), to = dayKey(visit.endsAt), place = visit.place === "remote" ? "Miejsce: zdalnie (telefon lub internet)"
    : visit.place === "client" || (visit.address && visit.kind !== "stay") ? visit.address && `Adres: ${visit.address}` : business.address && `Adres: ${business.address}`;
  if (visit.kind === "stay") return lines(`Przyjazd: ${formatDay(from, "full")}, od ${formatTime(visit.startsAt)}`, `Wyjazd: ${formatDay(to, "full")}, do ${formatTime(visit.endsAt)}`,
    visit.arrival && `Godzina przyjazdu: ${about(visit)}`, forOwner && !visit.arrival && settings.askArrival && "Godzina przyjazdu: jeszcze nie podana",
    (visit.resource || visit.title) && `Nocleg: ${stayPlace(visit, forOwner)}`, forOwner && visit.roomChosen && "Ten pokój wybrał sam gość.", visit.people && `Osoby: ${visit.people}`, visit.priceGr && `Cena za pobyt: ${money(visit.priceGr)}`, paidLines(data), business.address && `Adres: ${business.address}`);
  return lines(`Kiedy: ${formatDay(from, "full")}, ${formatTime(visit.startsAt)}–${formatTime(visit.endsAt)}`, visit.title && `Co: ${visit.title}`, whoLine(visit, settings.trade),
    visit.people > 1 && `Osoby: ${visit.people}`, place, visit.priceGr && `Cena: ${visit.priceFrom ? "od " : ""}${money(visit.priceGr)}`, paidLines(data));
}
const signature = ({ settings, business }) => settings.signature || lines(business.name || "Zespół firmy", business.phone && `tel. ${business.phone}`);
const deadline = ({ visit, settings }) => settings.cancelWindowH > 0 ? `${asksHour({ visit, settings }) ? "Odwołanie pobytu" : "Zmiany"} przyjmujemy najpóźniej ${settings.cancelWindowH} ${pluralPl(settings.cancelWindowH, ["godzinę", "godziny", "godzin"])} przed terminem.` : "";

/** Wiadomość e-mail do klienta. type: confirm, received, accepted, moved, arrival, cancelled, remind_day, remind_soon, review, recall, offer (wolny termin freeAt–freeTo), a o zaliczce: deposit, deposit_remind, paid, released. */
export function clientEmail(type, data, { now = new Date(), visitUrl = "", bookingUrl = "", freeAt = "", freeTo = "" } = {}) {
  const { visit, settings, business } = data, w = wordsFor(settings.trade), company = business.name || "Twoja rezerwacja", at = moment(visit, now);
  const hour = asksHour(data), phone = callAt(data), orCall = phone ? ` albo zadzwoń: ${phone}` : "";
  const manage = visitUrl && (hour ? `${visit.arrival ? `Przyjedziesz o innej porze? Popraw godzinę na stronie rezerwacji${orCall}.` : `O której przyjedziesz? Wybierz godzinę na stronie rezerwacji${orCall}.`} Możesz tam też odwołać pobyt i dodać go do kalendarza:\n${visitUrl}`
    : `Możesz tu ${visit.kind === "stay" ? "odwołać pobyt" : "zmienić lub odwołać termin"} i dodać go do kalendarza:\n${visitUrl}`);
  const prep = visit.prepNote && `Przed terminem: ${visit.prepNote}`, stop = visitUrl && `Nie chcesz takich wiadomości? Wyłącz je tutaj: ${visitUrl}`;
  const compose = (subject, ...parts) => ({ subject: `${company}: ${subject}`.slice(0, 200), body: paragraphs("Dzień dobry!", ...parts, signature(data)) });
  const { deposit } = data, d = depositWords(deposit?.kind), sum = deposit ? money(deposit.gr) : "", until = deposit?.dueOn ? `do ${ofDay(deposit.dueOn)}` : "", untilShort = deposit?.dueOn ? `do ${formatDay(deposit.dueOn, "date")}` : "";
  const waiting = waitsForDeposit({ status: visit.status, deposit }), planned = stateOf(data) === "planned";
  if (type === "deposit") return compose(`${d.nom} ${sum} ${untilShort}`, `Ten termin trzymamy dla Ciebie. Żeby rezerwacja była pewna, wpłać ${d.acc} ${sum} ${until}.`, payment(data), visitUrl && `Dane do skopiowania i szczegóły rezerwacji:\n${visitUrl}`, details(data), hour && visit.arrival && `Przyjedziesz o innej porze? Popraw godzinę na stronie rezerwacji${orCall}.`, refundRules(deposit.kind, settings.depositTerms));
  // Klient zgłosił przelew, a pieniędzy nadal nie ma: prosimy o sprawdzenie, a nie o drugą wpłatę.
  if (type === "deposit_remind" && deposit.sentAt) return compose(`nie widzimy jeszcze wpłaty ${sum}`, `Dziękujemy za zgłoszenie przelewu, ale nie widzimy go jeszcze na koncie. Sprawdź proszę, czy przelew wyszedł i czy numer konta się zgadza. Termin trzymamy dla Ciebie ${until}.`, payment(data), visitUrl && `Szczegóły rezerwacji:\n${visitUrl}`, details(data));
  if (type === "deposit_remind") return compose(`przypomnienie: ${d.nom} ${sum} ${untilShort}`, `Przypominamy o wpłacie. Termin trzymamy dla Ciebie ${until}, potem może się zwolnić.`, payment(data), visitUrl && `Przelew jest już w drodze? Daj nam znać jednym kliknięciem:\n${visitUrl}`, details(data));
  if (type === "paid") return compose(`${d.nom} ${d.arrived}, ${w.nom} ${at}`, `Dziękujemy, ${d.nom} ${d.arrived}. ${w.yours} jest ${w.booked}.`, details(data), prep, settings.rules, manage && paragraphs(manage, deadline(data)), "Do zobaczenia!");
  if (type === "released") return compose(`zwolniliśmy termin, ${d.nom} nie ${d.arrived}`, `Nie ${d.arrived} do nas ${d.nom} ${sum}, więc zwolniliśmy termin ${at}.`, "Przelew jest już w drodze? Odpisz na tę wiadomość, sprawdzimy to.", bookingUrl && `Nowy termin możesz wybrać tutaj:\n${bookingUrl}`);
  if (type === "received") return compose(`mamy Twoje zgłoszenie, ${w.nom} ${at}`, `Dziękujemy za zgłoszenie. ${visit.kind === "stay" ? "Pobyt" : "Termin"} czeka na nasze potwierdzenie. Damy znać osobną wiadomością.`, planned && `Po potwierdzeniu poprosimy o ${d.acc} ${sum}. Teraz nic nie wpłacaj.`, details(data), manage);
  if (type === "confirm" || type === "accepted") return compose(`${w.nom} ${at}`, `${type === "accepted" ? "Potwierdzamy! " : ""}${w.yours} jest ${w.booked}.`, details(data), prep, settings.rules, manage && paragraphs(manage, deadline(data)), "Do zobaczenia!");
  if (type === "arrival") return compose(`przyjazd ${formatDay(dayKey(visit.startsAt), "date")}, ${about(visit)}`, `Dziękujemy, zapisaliśmy godzinę przyjazdu: ${about(visit)}.`, details(data), manage, "Do zobaczenia!");
  if (type === "moved") return compose(`nowy termin to ${plainMoment(visit)}`, `Zmieniliśmy termin. Aktualne szczegóły:`, details(data), waiting && paragraphs(`Rezerwacja czeka na ${d.acc} ${sum} ${until}.`, payment(data)), prep, manage && paragraphs(manage, deadline(data)), "Do zobaczenia!");
  if (type === "cancelled") return compose(`odwołujemy ${w.acc} ${at}`, `Niestety musimy odwołać ${w.acc} ${at}. Przepraszamy za kłopot.`, stateOf(data) === "refund" && (deposit.kind === "zadatek" ? `W sprawie zwrotu zadatku (${sum}) odezwiemy się osobno.` : deposit.kind === "zadatek_1x" ? `Wpłacony zadatek (${sum}) zwrócimy.` : `Wpłaconą zaliczkę (${sum}) zwrócimy.`), bookingUrl ? `Nowy termin możesz wybrać tutaj:\n${bookingUrl}` : "Odezwij się do nas, a znajdziemy nowy termin.");
  if (type === "remind_day") return compose(`przypomnienie o ${w.loc} ${at}`, `Przypominamy o ${w.loc} ${at}.`, details(data), prep, visitUrl && (hour ? `${visit.arrival ? `Przyjedziesz o innej porze? Popraw godzinę tutaj${orCall}.` : `Podaj nam jeszcze godzinę przyjazdu. Wybierz ją tutaj${orCall}.`} Jednym kliknięciem potwierdzisz też przyjazd albo dasz znać, że nie możesz:\n${visitUrl}`
    : `Potwierdź jednym kliknięciem albo daj znać, że nie możesz:\n${visitUrl}`), "Do zobaczenia!");
  if (type === "remind_soon") return compose(`${w.nom} ${at}`, `Do zobaczenia ${at}!`, details(data), prep, visitUrl && (hour ? `${visit.arrival ? "Zmieniła się godzina przyjazdu? Popraw ją tutaj" : "Podaj nam godzinę przyjazdu. Wybierz ją tutaj"}${orCall}:\n${visitUrl}` : `Szczegóły i dojazd:\n${visitUrl}`));
  if (type === "review") return compose("dziękujemy, jak było?", "Dziękujemy za zaufanie! Jeśli wszystko było w porządku, zostaw nam proszę krótką opinię w Google. To zajmuje minutę, a małej firmie bardzo pomaga.", business.reviewUrl, "Coś było nie tak? Odpisz na tę wiadomość, chętnie to naprawimy.", stop);
  // List może poczekać do jutra, więc obok „jutro” zawsze stoi pełna data.
  if (type === "offer") return compose(`zwolniło się ${whenText(freeAt, now)}, bierzesz?`, `Zwolnił się wcześniejszy termin: ${formatDay(dayKey(freeAt), "full")}, ${formatTime(freeAt)}–${formatTime(freeTo)}.`,
    `Bierzesz? Kliknij i potwierdź. Kto pierwszy, ten ma:\n${visitUrl}`, `Teraz masz zapisane: ${[plainMoment(visit), visit.title].filter(Boolean).join(", ")}. Jeśli nowa godzina nie pasuje, nic nie rób. Ten termin zostaje bez zmian.`,
    "Piszemy, bo chcesz przyjść wcześniej. Wyłączysz to na tej samej stronie.");
  if (type === "recall") return compose(`czas na ${w.next}?`, `Minęło trochę czasu od ostatniego razu (${[visit.title, formatDay(dayKey(visit.startsAt), "date")].filter(Boolean).join(", ")}). Jeśli chcesz umówić ${w.next}, zapraszamy.`, bookingUrl ? `Wolne terminy znajdziesz tutaj:\n${bookingUrl}` : "Odpisz na tę wiadomość, a znajdziemy dogodny termin.", stop);
  throw new Error(`Nieznany rodzaj wiadomości: ${type}`);
}

/** Krótki SMS lub WhatsApp z telefonu właściciela. */
export function clientSms(type, data, { now = new Date(), visitUrl = "", bookingUrl = "", freeAt = "" } = {}) {
  const { visit, settings, business } = data, w = wordsFor(settings.trade), at = moment(visit, now), who = business.name ? `${business.name}: ` : "";
  const start = text => who ? `${who}${text}` : upper(text), { deposit } = data, d = depositWords(deposit?.kind);
  // Pobyt klient może z linku tylko potwierdzić albo odwołać; wizytę także przełożyć.
  const stay = visit.kind === "stay", hour = asksHour(data), phone = callAt(data), coming = stay && visit.arrival ? `, przyjazd ${about(visit)}` : "";
  if (type === "deposit") return start(`${deposit.sentAt || deposit.dueOn < dayKey(now) ? `nie widzimy jeszcze ${d.gen} ${money(deposit.gr)}` : `prosimy o ${d.acc} ${money(deposit.gr)} do ${formatDay(deposit.dueOn, "date")}`}.${visitUrl ? ` Dane do wpłaty: ${visitUrl}` : ""}`);
  if (type === "paid") return start(`${d.nom} ${d.arrived}, dziękujemy. ${upper(w.nom)} ${at} jest ${visit.kind === "stay" ? "potwierdzony" : `potwierdzon${w.booked.slice(-1)}`}.${visitUrl ? ` Szczegóły: ${visitUrl}` : ""}`);
  // Gość podał już godzinę: potwierdzamy ją. Jeszcze nie: prosimy o nią.
  if (type === "arrival") return start(visit.arrival ? `zapisaliśmy przyjazd: ${plainMoment(visit)}, ${about(visit)}.${phone ? ` W razie zmiany zadzwoń: ${phone}` : ""}${visitUrl && hour ? `${phone ? " albo popraw tutaj" : " W razie zmiany popraw tutaj"}: ${visitUrl}` : phone ? "." : ""}`
    : `o której przyjedziesz (${plainMoment(visit)})?${visitUrl && hour ? ` Wybierz godzinę: ${visitUrl} albo odpisz na tego SMS-a.` : " Odpisz proszę na tego SMS-a."}`);
  if (type === "remind") return start(`przypominamy o ${w.loc} ${at}${coming}.${visitUrl ? ` ${hour && !visit.arrival ? "Podaj godzinę przyjazdu i potwierdź pobyt" : `Potwierdź lub ${stay ? "odwołaj" : "zmień termin"}`}: ${visitUrl}` : " Do zobaczenia!"}`);
  if (type === "confirm") return start(`${w.nom} ${at}${coming} – zapisane.${visitUrl ? ` Szczegóły${stay ? "" : " i zmiana terminu"}: ${visitUrl}` : " Do zobaczenia!"}`);
  if (type === "moved") return start(`nowy termin to ${plainMoment(visit)}.${visitUrl ? ` Szczegóły: ${visitUrl}` : ""}`);
  if (type === "cancelled") return start(`niestety musimy odwołać ${w.acc} ${at}. Przepraszamy!${stateOf(data) !== "refund" || deposit.kind === "zadatek" ? "" : deposit.kind === "zadatek_1x" ? " Wpłacony zadatek zwrócimy." : " Wpłaconą zaliczkę zwrócimy."}${bookingUrl ? ` Nowy termin: ${bookingUrl}` : ""}`);
  if (type === "early") return start(`zwolnił się wcześniejszy termin${freeAt ? `: ${whenText(freeAt, now)}` : ""}. Jeśli pasuje, odpisz TAK.`);
  if (type === "invite") return start(`zapraszamy na ${w.next}.${bookingUrl ? ` Wolne terminy: ${bookingUrl}` : " Odpisz, a znajdziemy termin."}`);
  if (type === "onway") return "Dzień dobry, jestem już w drodze. Do zobaczenia za chwilę!";
  if (type === "late") return "Dzień dobry, mam około 15 minut opóźnienia. Przepraszam i do zobaczenia!";
  throw new Error(`Nieznany rodzaj SMS-a: ${type}`);
}

/** Powiadomienie dla właściciela. type: new, cancelled, moved, filled (ktoś wziął zwolniony termin), arrival, a o zaliczce: deposit_sent, deposit_late, released. */
export function ownerEmail(type, data, { now = new Date(), calendarUrl = "", previousStartsAt = "", previousArrival = "", recoveredGr = null } = {}) {
  const { visit, deposit, client = {} } = data, d = depositWords(deposit?.kind), sum = deposit ? money(deposit.gr) : "", waiting = waitsForDeposit({ status: visit.status, deposit }), planned = stateOf(data) === "planned";
  const transfer = deposit && `Tytuł przelewu: ${transferTitle({ id: visit.id, kind: deposit.kind, startsAt: visit.startsAt })}`, mark = `Gdy pieniądze dotrą, kliknij „${d.came}” w kalendarzu.`;
  const [title, ...text] = {
    new: waiting ? [`Nowa rezerwacja, czeka na ${d.acc}`, `Ktoś zarezerwował termin na Twojej stronie. Rezerwacja czeka na ${d.acc}: ${sum} do ${ofDay(deposit.dueOn)}. ${mark}`, transfer]
      : visit.status === "pending" ? ["Do potwierdzenia", "Klient prosi o termin. Potwierdź go albo odrzuć w kalendarzu.", planned && `Po potwierdzeniu klient dostanie prośbę o ${d.acc} ${sum}.`]
        : ["Nowa rezerwacja", "Ktoś zarezerwował termin na Twojej stronie. Jest już w kalendarzu."],
    cancelled: ["Odwołana rezerwacja", `Klient odwołał termin. ${visit.kind === "stay" ? "Te dni są znowu wolne." : "Ta godzina jest znowu wolna."}`, stateOf(data) === "refund" && `${upper(d.nom)} ${sum} jest ${d.paid}. Rozlicz ${d.it} w kalendarzu.`],
    arrival: [`Godzina przyjazdu: ${about(visit)}`, previousArrival ? `Gość zmienił godzinę przyjazdu. Będzie ${about(visit)}, a nie o ${previousArrival}.` : `Gość podał godzinę przyjazdu: ${about(visit)}.`, "Kalendarz jest aktualny."],
    filled: ["Luka zapełniona", recoveredGr ? `Miejsce po odwołanej wizycie zajęła inna osoba. Odzyskane: ${money(recoveredGr)}.` : "Klient wziął wolny termin, który mu zaproponowaliśmy.", "Kalendarz jest aktualny, nie musisz nic robić."],
    moved: ["Zmiana terminu", "Klient sam zmienił termin. Kalendarz jest aktualny."],
    deposit_sent: [`Klient zgłosił przelew ${sum}`, `Sprawdź konto. ${mark}`, transfer],
    deposit_late: [`Minął termin wpłaty ${sum}`, `Termin wpłaty minął ${deposit?.dueOn ? onDay(deposit.dueOn) : ""}, a w kalendarzu nadal nie ma wpłaty (${d.nom} ${sum}).${deposit?.sentAt ? ` Klient zgłosił przelew ${onDay(dayKey(deposit.sentAt))}.` : ""} Sprawdź konto. ${mark}`, "Możesz też przypomnieć klientowi albo odwołać rezerwację. Do tego czasu termin jest zajęty.", transfer],
    released: [`Termin zwolniony, ${d.nom} nie ${d.arrived}`, `Do ${deposit?.dueOn ? ofDay(deposit.dueOn) : "końca terminu"} nie było wpłaty ${sum}, więc zgodnie z Twoim ustawieniem termin jest znowu wolny. Klient dostał wiadomość.`, "Pieniądze jednak są na koncie? Otwórz rezerwację w kalendarzu i ją przywróć."],
  }[type];
  return {
    subject: `${title}${type === "arrival" ? "," : ":"} ${visitSummary({ ...visit, title: roomLabel(visit.title, visit.roomNumber) }, now)}`.slice(0, 200),
    body: paragraphs(...text,
      lines(visit.clientName && `Klient: ${visit.clientName}`, client.phone && `Telefon: ${formatPhone(client.phone)}`, client.email && `E-mail: ${client.email}`, details({ visit, deposit, business: {}, settings: data.settings }, { forOwner: true }), previousStartsAt && `Poprzednio: ${whenText(previousStartsAt, now)}`),
      client.note && `Wiadomość od klienta:\n${client.note}`, calendarUrl && `Kalendarz: ${calendarUrl}`, APP_NOTICE),
  };
}

/** Poranny plan dnia dla właściciela. */
/** To, co warto wiedzieć przed wizytą: dane z karty klienta i jego własna wiadomość. */
function briefDetails(visit, fields, askArrival) {
  const facts = askedFields(fields, askArrival).map(field => [field.label, String(visit.details?.[field.key] || "").trim()]).filter(([, value]) => value).map(([label, value]) => `${label}: ${value.slice(0, 120)}`);
  const words = String(visit.clientNote || "").replace(/\s+/g, " ").trim();
  return [facts.length && `    ${facts.join("; ")}`, words && `    Od klienta: „${words.length > 160 ? `${words.slice(0, 159)}…` : words}”`].filter(Boolean);
}

/** „, wpłacone 300 zł, zostaje 700 zł” przy wizycie z wpłaconą zaliczką. */
function paidNote(visit) {
  const data = { visit, deposit: visit.deposit };
  return stateOf(data) === "paid" ? `, wpłacone ${money(visit.deposit.gr)}${restOf(data) > 0 ? `, zostaje ${money(restOf(data))}` : ""}` : "";
}

export function briefEmail({ business, visits, trade: kind = "", fields = [], askArrival = false }, { now = new Date(), calendarUrl = "", trade = kind } = {}) {
  const w = wordsFor(trade), count = visits.length, guests = visits.some(visit => visit.people > 1) ? visits.reduce((sum, visit) => sum + (visit.people || 1), 0) : 0;
  const row = visit => `${visit.kind === "stay" ? visit.arrival ? `Przyjazd ${about(visit)}` : askArrival ? "Przyjazd o nieznanej godzinie" : "Przyjazd" : `${formatTime(visit.startsAt)}–${formatTime(visit.endsAt)}`}  ${[visit.clientName || "Bez nazwiska", roomLabel(visit.title, visit.roomNumber), visit.people > 1 && `${visit.people} ${pluralPl(visit.people, ["osoba", "osoby", "osób"])}`, visit.address, visit.clientPhone && `tel. ${formatPhone(visit.clientPhone)}`].filter(Boolean).join(", ")}${paidNote(visit)}${waitsForDeposit(visit) ? ` (czeka na ${depositWords(visit.deposit.kind).acc})` : visit.status === "pending" ? " (do potwierdzenia)" : ""}`;
  const full = visits.flatMap(visit => [row(visit), ...briefDetails(visit, fields, askArrival)]).join("\n");
  return {
    subject: `Plan na dziś: ${count} ${pluralPl(count, [w.nom, w.few, w.many])}, ${count === 1 ? "początek" : "pierwsza"} o ${visits[0].arrival || formatTime(visits[0].startsAt)}`.replace(/, pierwsza o/, w.booked.endsWith("a") ? ", pierwsza o" : w.booked.endsWith("e") ? ", pierwsze o" : ", pierwszy o"),
    body: paragraphs(`Dzień dobry! ${formatDay(dayKey(now)).replace(/^./, letter => letter.toUpperCase())}, ${business.name || "Twoja firma"}.${guests ? ` Razem ${guests} ${pluralPl(guests, ["osoba", "osoby", "osób"])}.` : ""}`,
      // Bardzo długi dzień: sama lista, żeby zmieściła się w jednej wiadomości.
      full.length > 6500 ? visits.map(row).join("\n") : full,
      calendarUrl && `Kalendarz: ${calendarUrl}`, "Tę wiadomość możesz wyłączyć w Kalendarzu, w zakładce Przypomnienia.", APP_NOTICE),
  };
}

/** Link, który otwiera SMS z gotową treścią. „?&body=” rozumie i iPhone, i Android. */
export const smsHref = (phone, text) => `sms:${phone}?&body=${encodeURIComponent(text)}`;
export const whatsappHref = (phone, text) => `https://wa.me/${String(phone).replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;
