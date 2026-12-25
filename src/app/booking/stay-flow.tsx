"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Stepper } from "@/app/ui";
import ContactStep, { EMPTY_CONTACT, type BookingRequest, type Contact } from "@/app/booking/contact-step";
import { depositAsk } from "@/app/booking/deposit-note";
import Glyph from "@/app/booking/glyph";
import { guests, Mini, OfferDetails, Option, UnitPicker } from "@/app/booking/offer-view";
import Step from "@/app/booking/step";
import { ask, send } from "@/app/booking/use-free-days";
import type { Moment } from "@/app/booking/when-visit";
import { depositWords } from "@/lib/booking/deposit.mjs";
import { money } from "@/lib/booking/money.mjs";
import { openTimes } from "@/lib/booking/arrival.mjs";
import { addDays, atWarsaw, daysBetween, formatDay, parseTime, weekdayOf, WEEKDAY_SHORT } from "@/lib/booking/time.mjs";
import type { BookingSource, PublicNight, PublicOffer, PublicPage } from "@/lib/booking/public-page";
import { factLine, featureLine, hasDetails } from "@/lib/booking/showcase.mjs";
import { pluralPl } from "@/lib/plural-pl.mjs";

const MONTHS = ["Styczeń", "Luty", "Marzec", "Kwiecień", "Maj", "Czerwiec", "Lipiec", "Sierpień", "Wrzesień", "Październik", "Listopad", "Grudzień"];
const nightsText = (count: number) => `${count} ${pluralPl(count, ["noc", "noce", "nocy"])}`;
const nextMonth = (month: string, step: number) => { const at = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 1 + step, 1)); return at.toISOString().slice(0, 7); };
const monthDays = (month: string) => daysBetween(`${month}-01`, `${nextMonth(month, 1)}-01`);

function Month({ month, today, nights, arrival, departure, limit, minNights, onDay }: { month: string; today: string; nights: Map<string, PublicNight>; arrival: string; departure: string; limit: string; minNights: number; onDay: (day: string) => void }) {
  const start = `${month}-01`, days = Array.from({ length: monthDays(month) }, (_, index) => addDays(start, index)), choosing = Boolean(arrival && !departure);
  return <div className="book-month"><h4>{MONTHS[+month.slice(5, 7) - 1]} {month.slice(0, 4)}</h4><div className="book-month-days">
    {WEEKDAY_SHORT.map(name => <span key={name} aria-hidden="true">{name}</span>)}
    {days.map((day, index) => {
      const night = nights.get(day), leaving = choosing && day > arrival && day <= limit && daysBetween(arrival, day) >= minNights, usable = day >= today && (Boolean(night?.arrival) || leaving);
      const edge = day === arrival || day === departure, inside = arrival && departure && day > arrival && day < departure;
      return <button key={day} type="button" style={index ? undefined : { gridColumnStart: weekdayOf(day) }} className={`${edge ? "is-on" : ""} ${inside ? "is-in" : ""} ${day === today ? "is-today" : ""}`} disabled={!usable && !edge} aria-pressed={edge}
        aria-label={`${formatDay(day)}${day === arrival ? ", przyjazd" : day === departure ? ", wyjazd" : usable || !nights.size ? "" : ", brak miejsc"}`} onClick={() => onDay(day)}>{Number(day.slice(8))}</button>;
    })}</div></div>;
}

/** Rezerwacja pobytu: liczba osób, przyjazd i wyjazd na jednym kalendarzu, wolne pokoje z ceną, dane. `wanted`: pokój wybrany z kart nad kalendarzem; wtedy pokazujemy tylko jego wolne noce. */
export default function StayFlow({ page, today, preview, source, onMoment, wanted, onWanted }: { page: PublicPage; today: string; preview: boolean; source?: BookingSource<BookingRequest>; onMoment: (moment: Moment | null, sure: boolean) => void; wanted: string; onWanted: (roomId: string) => void }) {
  const want = page.rooms.find(item => item.id === wanted) || null, wantId = want?.id || "";
  const [people, setPeople] = useState(Math.min(2, page.maxGuests)), [month, setMonth] = useState(today.slice(0, 7)), [arrival, setArrival] = useState(""), [departure, setDeparture] = useState("");
  const [nights, setNights] = useState<Map<string, PublicNight>>(new Map()), [state, setState] = useState<"loading" | "ready" | "error">("loading"), [round, setRound] = useState(0);
  const [offers, setOffers] = useState<PublicOffer[] | null>(null), [roomId, setRoomId] = useState(""), [unitId, setUnitId] = useState(""), [notice, setNotice] = useState(""), [form, setForm] = useState<Contact>({ ...EMPTY_CONTACT, ...source?.contact }), [moved, setMoved] = useState(false), [seen, setSeen] = useState<PublicOffer | null>(null);
  // Godzina zostaje po zmianie dat; znika tylko, gdy tego dnia już minęła.
  const [hour, setHour] = useState(""), times = page.arrival && arrival ? openTimes(page.arrival.times, arrival) : [], time = times.includes(hour) ? hour : "";
  const most = want ? want.capacity : page.maxGuests, count = Math.min(people, most), known = useRef(""), dates = useRef({ arrival: "", departure: "" }), base = preview ? "/api/visits/free" : `/api/public/booking/${page.slug}`, room = offers?.find(item => item.id === roomId) || null, lastMonth = addDays(today, page.horizonDays).slice(0, 7);

  // Wybrany pokój liczy się tylko, dopóki jest wolny w tych dniach.
  const picks = Boolean(room?.pick && room.free?.length), unit = picks && room!.free!.includes(unitId) ? unitId : "";
  dates.current = { arrival, departure };

  // Dwa miesiące naraz; każdy zestaw (miesiąc, liczba osób, pokój) pobieramy raz.
  useEffect(() => {
    let alive = true;
    const key = `${count}|${wantId}|${round}`, fresh = known.current !== key, first = month === today.slice(0, 7) ? today : `${month}-01`, days = Math.min(62, daysBetween(first, `${nextMonth(month, 2)}-01`));
    if (fresh) { known.current = key; setNights(new Map()); }
    setState("loading");
    (source ? Promise.resolve({ nights: source.nights({ from: first, days, people: count, room: wantId || undefined }) }) : ask<{ nights: PublicNight[] }>(`${base}?${new URLSearchParams({ from: first, days: String(days), people: String(count), ...(wantId ? { room: wantId } : {}), ...(preview ? { stays: "1" } : {}) })}`))
      .then(({ nights: next }) => { if (alive) { setNights(current => new Map([...current, ...next.map(item => [item.day, item] as const)])); setState("ready"); } })
      .catch(() => { if (alive) setState("error"); });
    return () => { alive = false; };
  }, [month, count, wantId, round, base, preview, today, source]);

  /** Najdalszy możliwy wyjazd: pierwszy dzień bez wolnej nocy. Tego dnia można już tylko wyjechać. */
  let limit = arrival;
  if (arrival) while (limit < addDays(arrival, 60) && (nights.get(limit)?.free || 0) > 0) limit = addDays(limit, 1);

  const findRooms = useCallback(async (from: string, to: string) => {
    setOffers(null); setRoomId("");
    try {
      const rooms = source ? source.rooms({ arrival: from, departure: to, people: count, room: wantId || undefined })
        : (await ask<{ rooms: PublicOffer[] }>(`${base}?${new URLSearchParams({ arrival: from, departure: to, people: String(count), ...(wantId ? { room: wantId } : {}), ...(preview ? { stays: "1" } : {}) })}`)).rooms;
      setOffers(rooms);
      if (!wantId) return;
      // Pokój wybrany wcześniej: wolny wchodzi od razu, zajęty wraca do kalendarza ze swoimi wolnymi nocami.
      if (rooms.length) setRoomId(rooms[0].id);
      else { setNotice("Ten nocleg jest w tym czasie zajęty. Wybierz inny termin."); setArrival(""); setDeparture(""); }
    } catch (problem) { setNotice((problem as Error).message); setDeparture(""); }
  }, [base, count, preview, source, wantId]);

  // Inny pokój: wybrane daty zostają, sprawdzamy tylko, czy jest wtedy wolny. Bez dat zaczynamy od jego kalendarza.
  const asked = useRef(wantId);
  useEffect(() => {
    if (asked.current === wantId) return;
    asked.current = wantId;
    const { arrival: from, departure: to } = dates.current;
    setNotice(""); setMoved(true);
    if (from && to) void findRooms(from, to); else setArrival("");
  }, [wantId, findRooms]);

  const clear = () => { setArrival(""); setDeparture(""); setOffers(null); setRoomId(""); onMoment(null, true); };
  function onDay(day: string) {
    setNotice(""); setMoved(true);
    if (arrival && !departure && day > arrival && day <= limit && daysBetween(arrival, day) >= page.minNights) { setDeparture(day); void findRooms(arrival, day); return; }
    if (!nights.get(day)?.arrival) return;
    setArrival(day); setDeparture(""); setOffers(null); setRoomId(""); onMoment({ day, minutes: parseTime(page.checkin) ?? 900 }, true);
  }

  async function book() {
    if (!room) return;
    const request: BookingRequest = { kind: "stay", roomId: room.id, unitId: unit || null, arrival, departure, time: time || null, people: count, deposit: room.depositGr, ...form };
    if (source) { source.book(request); return; }
    try {
      const { path } = await send<{ path: string }>(`/api/public/booking/${page.slug}`, request);
      window.location.assign(path);
      await new Promise(() => undefined);
    } catch (problem) {
      // Ktoś zajął ten jeden pokój: wyszarzamy go, a dane gościa zostają.
      if ((problem as { unit?: boolean }).unit) { setOffers(current => current && current.map(item => item.id === room.id ? { ...item, free: item.free?.filter(id => id !== unit) } : item)); setUnitId(""); }
      if (!(problem as { taken?: boolean }).taken) throw problem;
      setNotice((problem as Error).message); clear(); setRound(current => current + 1);
    }
  }

  const pick = (item: PublicOffer) => { setRoomId(item.id); setUnitId(""); setMoved(true); setSeen(null); };
  const factsOf = (item: PublicOffer) => factLine([guests(item.capacity), item.priceGr ? `${money(item.priceGr)} za noc` : "", featureLine(item.features, 3), item.depositGr ? `${depositWords(page.deposit?.kind).nom} ${money(item.depositGr)}` : ""]);
  if (!page.rooms.length) return <div className="book-none"><p>Nie ma tu jeszcze pokoi do rezerwacji. Zadzwoń, a umówimy się bez strony.</p></div>;
  const range = arrival && departure ? `${formatDay(arrival, "date")} – ${formatDay(departure, "date")}` : "";
  return <>
    {range ? <Step title="Pobyt" summary={range} detail={[nightsText(daysBetween(arrival, departure)), `${count} ${pluralPl(count, ["osoba", "osoby", "osób"])}`].join(", ")} onChange={clear}>{null}</Step>
      : <Step key={wantId} title="Kiedy przyjeżdżasz?" follow={moved && !arrival}>
        {want && page.rooms.length > 1 && <div className="book-want">{want.photos[0] && <Mini photo={want.photos[0]} />}<p><strong>{want.name}</strong><small>{factLine([guests(want.capacity), want.priceGr ? `${money(want.priceGr)} za noc` : ""])}</small></p><button type="button" className="text-button" onClick={() => onWanted("")}>Pokaż wszystkie</button></div>}
        {notice && <p className="form-message error" role="alert">{notice}</p>}
        <Stepper label="Ile osób?" value={count} onChange={value => { setPeople(value); setMoved(false); clear(); }} min={1} max={most} />
        <div className="book-months" aria-busy={state === "loading"}>
          <div className="book-week"><button type="button" className="book-turn" aria-label="Poprzedni miesiąc" disabled={month <= today.slice(0, 7)} onClick={() => setMonth(nextMonth(month, -1))}><Glyph name="left" /></button>
            <span aria-live="polite">{state === "error" ? "Nie udało się pobrać terminów" : state === "loading" && !nights.size ? "Sprawdzam wolne noce…" : arrival ? "Teraz wybierz dzień wyjazdu" : "Wybierz dzień przyjazdu"}</span>
            <button type="button" className="book-turn" aria-label="Następny miesiąc" disabled={month >= lastMonth} onClick={() => setMonth(nextMonth(month, 1))}><Glyph name="right" /></button></div>
          {state === "error" ? <div className="book-none"><button type="button" className="secondary-button" onClick={() => setRound(current => current + 1)}>Spróbuj ponownie</button></div>
            : <div className={state === "loading" && !nights.size ? "is-loading" : ""}>{[month, nextMonth(month, 1)].map(item => <Month key={item} month={item} today={today} nights={nights} arrival={arrival} departure={departure} limit={limit} minNights={page.minNights} onDay={onDay} />)}</div>}
        </div>
        <p className="ui-hint">Przyjazd od {page.checkin}, wyjazd do {page.checkout}.{page.minNights > 1 ? ` Najkrótszy pobyt: ${nightsText(page.minNights)}.` : ""}</p>
      </Step>}

    {range && (room ? <Step title="Nocleg" summary={room.name} detail={<>{room.totalGr ? `${money(room.totalGr)} za pobyt` : ""}{hasDetails(room) && <button type="button" className="text-button book-step-more" onClick={() => setSeen(room)}>Zobacz szczegóły</button>}</>} onChange={page.rooms.length > 1 ? () => { setRoomId(""); onWanted(""); } : undefined}>{null}</Step>
      : <Step title="Wybierz nocleg" follow={moved && offers !== null}>
        {!offers ? <div className="book-wait" role="status"><span className="ui-spinner" aria-hidden="true" /> Sprawdzam wolne pokoje…</div>
          : offers.length ? <div className="book-options">{offers.map(item => <Option key={item.id} item={item} facts={factsOf(item)} price={item.totalGr ? money(item.totalGr) : ""} onPick={() => pick(item)} onDetails={() => setSeen(item)} />)}</div>
            : <div className="book-none"><p>Żaden pokój nie jest wolny przez cały ten czas. Spróbuj krótszego pobytu albo zadzwoń.</p><button type="button" className="secondary-button" onClick={clear}>Zmień daty</button></div>}
      </Step>)}

    {range && room && picks && <Step key={room.id} title="Który pokój?" follow={moved}><UnitPicker room={room} value={unit} onPick={setUnitId} /></Step>}
    {range && room && <Step title="Twoje dane" follow={moved && !picks}>
      <ContactStep page={page} today={today} form={form} setForm={setForm} askAddress={false} askEarlier={false} arrival={page.arrival && { times, time, phone: page.arrival.phone, onTime: setHour }} deposit={depositAsk(page, room.depositGr, atWarsaw(arrival, 720), today, room.totalGr)} preview={preview} demo={Boolean(source)} onSubmit={book} button={page.autoConfirm ? `Rezerwuję ${nightsText(daysBetween(arrival, departure))}${room.totalGr ? ` za ${money(room.totalGr)}` : ""}` : "Poproś o rezerwację"} />
    </Step>}
    {seen && <OfferDetails item={seen} facts={guests(seen.capacity)} price={seen.totalGr ? `${money(seen.totalGr)} za pobyt` : ""} action={seen.id === roomId ? "Wróć do rezerwacji" : "Wybierz ten nocleg"} onAction={() => seen.id === roomId ? setSeen(null) : pick(seen)} onClose={() => setSeen(null)} />}
  </>;
}
