"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Switch } from "@/app/ui";
import ArrivalBox, { type VisitArrival } from "@/app/booking/arrival-box";
import Glyph from "@/app/booking/glyph";
import { Identity, mapHref, type Company } from "@/app/booking/identity";
import PayBox, { type PayData, type VisitDeposit } from "@/app/booking/pay-box";
import { ask, send, useFreeDays } from "@/app/booking/use-free-days";
import WhenVisit, { type Moment } from "@/app/booking/when-visit";
import { depositWords, isKeepable } from "@/lib/booking/deposit.mjs";
import { money } from "@/lib/booking/money.mjs";
import { formatPhone, normalizePhone } from "@/lib/booking/phone.mjs";
import type { PublicDay, PublicSlot } from "@/lib/booking/public-page";
import { dayKey, daysBetween, durationLabel, formatDay, formatTime, minutesLabel, minutesOfDay, relativeDay } from "@/lib/booking/time.mjs";
import type { VisitKind, VisitPlace, VisitStatus } from "@/lib/booking/types";
import { agree, upper } from "@/lib/booking/view";
import { pluralPl } from "@/lib/plural-pl.mjs";
import type { TradeWords } from "@/lib/trades/presets.mjs";
import { tidyAddress } from "@/lib/ui/address";

export type VisitPageData = {
  token: string; company: Company; words: TradeWords; kind: Exclude<VisitKind, "block">; status: VisitStatus; title: string; startsAt: string; endsAt: string; who: string; people: number | null; priceGr: number | null; priceFrom: boolean;
  place: VisitPlace | null; address: string; resource: string; prepNote: string; rules: string; cancelWindowH: number; canChange: boolean; canMove: boolean; open: boolean; enabled: boolean; wantsEarlier: boolean; remindersOff: boolean;
  /** Z czego można zrezygnować: all = wszystkie wiadomości firmy, visit = tylko o tej rezerwacji (nie wiadomo, czy to osoba z kartoteki). */
  messages: "" | "all" | "visit";
  horizonDays: number; bookingPath: string; reviewUrl: string; googleHref: string; group: boolean;
  /** Zaliczka przy tej rezerwacji. `pay` jest tylko wtedy, gdy rezerwacja na nią czeka. */
  deposit: VisitDeposit | null; pay: PayData | null; depositTerms: string;
  /** Godzina przyjazdu gościa; null = to nie pobyt albo firma o nią nie pyta. */
  arrival: VisitArrival | null; arrivalPhone: string;
  /** Wolny termin, który firma zaproponowała tej osobie. gone: ktoś był szybszy. */
  offer: { openingId: string; startsAt: string; endsAt: string; state: "open" | "gone" } | null;
  /** Rezerwacja przepadła, bo wpłata nie dotarła na czas. */
  released: boolean;
};

const HEAD = { cancelled: "", pending: "Czekamy na potwierdzenie", confirmed: "Potwierdzone. Do zobaczenia!", no_show: "Ten termin już minął", done: "Dziękujemy!" } as const;

/** Zwolnił się wcześniejszy termin. Samo otwarcie linku niczego nie zmienia: klient musi kliknąć, że go bierze. */
function OfferBox({ offer, current, today, busy, onPreview, onTake, onDecline }: { offer: NonNullable<VisitPageData["offer"]>; current: string; today: string; busy: boolean; onPreview: (moment: Moment | null) => void; onTake: () => void; onDecline: () => void }) {
  const day = dayKey(offer.startsAt), moment = { day, minutes: minutesOfDay(offer.startsAt) };
  return <section className="book-offer" aria-labelledby="offer-title" onMouseEnter={() => onPreview(moment)} onMouseLeave={() => onPreview(null)}>
    <h2 id="offer-title">Zwolniło się {relativeDay(day, today)} o {formatTime(offer.startsAt)}. Bierzesz?</h2>
    <p>{upper(formatDay(day))}, {formatTime(offer.startsAt)}–{formatTime(offer.endsAt)}, zamiast: {formatDay(dayKey(current))}, {formatTime(current)}. Kto pierwszy, ten ma.</p>
    <div className="book-actions"><button type="button" className="primary-button" disabled={busy} onClick={onTake}><Glyph name="check" />{busy ? "Zapisuję…" : "Biorę ten termin"}</button><button type="button" className="text-button" disabled={busy} onClick={onDecline}>Zostaję przy swoim</button></div>
  </section>;
}

/** Strona jednej wizyty. Klient trafia tu z wiadomości: potwierdza, przekłada albo odwołuje bez dzwonienia. */
export default function VisitView({ data, nowIso, saved, qr }: { data: VisitPageData; nowIso: string; saved: "" | "1" | "mail"; qr?: ReactNode }) {
  const router = useRouter(), today = dayKey(nowIso), day = dayKey(data.startsAt), endDay = dayKey(data.endsAt), stay = data.kind === "stay", w = data.words, url = `/api/public/visits/${data.token}`;
  const [mode, setMode] = useState<"" | "move" | "cancel">(""), [hover, setHover] = useState<Moment | null>(null), [picked, setPicked] = useState<{ day: string; slot: PublicSlot } | null>(null), [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [done, setDone] = useState(""), [earlier, setEarlier] = useState(data.wantsEarlier), [remind, setRemind] = useState(!data.remindersOff);
  const load = useCallback(async (from: string, days: number) => (await ask<{ days: PublicDay[] }>(`${url}?${new URLSearchParams({ from, days: String(days) })}`)).days, [url]);
  const free = useFreeDays(mode === "move" ? load : null, today, data.horizonDays);
  const chosen = picked ? { day: picked.day, minutes: minutesOfDay(picked.slot.start) } : null, shown = hover || chosen || { day, minutes: minutesOfDay(data.startsAt) };
  // Klient ma zachować czysty link, bez dopisku o świeżym zapisie.
  useEffect(() => { if (saved) tidyAddress(url => { url.search = ""; }); }, [saved]);
  const [copied, setCopied] = useState(false);
  // Karta z wolnym terminem znika od razu po odpowiedzi, a nie dopiero, gdy strona się odświeży.
  const [answered, setAnswered] = useState("");
  const answerOffer = async (action: "take" | "decline", opening: string, message: string) => { if (await act({ action, opening }, message)) setAnswered(opening); };
  const copy = async () => { try { await navigator.clipboard.writeText(window.location.origin + window.location.pathname); setCopied(true); } catch { setCopied(false); } };
  // Doba już się zaczęła, a gość jest jeszcze w drodze: nadal może podać nową godzinę.
  const arriving = !data.open && Boolean(data.arrival?.open), past = !data.open && !arriving && !["cancelled", "no_show"].includes(data.status), status: VisitStatus = past ? "done" : data.status;
  // Rezerwacja czeka na wpłatę: to jedyna rzecz, którą klient ma teraz zrobić, więc prowadzi całą stronę.
  const { deposit } = data, d = depositWords(deposit?.kind), paying = Boolean(data.open && deposit && ["waiting", "sent", "late"].includes(deposit.state)), planned = data.open && deposit?.state === "planned";
  const head = arriving ? "Czekamy na Ciebie!" : paying ? deposit!.state === "sent" ? `Czekamy, aż ${d.nom} dotrze` : deposit!.state === "late" ? "Minął termin wpłaty" : `Czekamy na ${d.acc}` : status === "booked" ? `${w.yours} jest ${w.booked}` : status === "cancelled" ? `${upper(w.nom)} jest ${agree(w, "odwołan")}` : HEAD[status], phone = normalizePhone(data.company.phone), hostPhone = normalizePhone(data.arrivalPhone) || phone;

  async function act(body: Record<string, unknown>, message: string | ((answer: { mail?: boolean }) => string)) {
    setBusy(true); setError("");
    try { const answer = await send<{ mail?: boolean }>(url, body); setMode(""); setPicked(null); setDone(typeof message === "string" ? message : message(answer)); router.replace(`/wizyta/${data.token}`, { scroll: false }); router.refresh(); window.scrollTo({ top: 0, behavior: "smooth" }); return true; }
    catch (problem) { setError((problem as Error).message); if ((problem as { taken?: boolean }).taken) { setPicked(null); free.reload(); } if ((problem as { gone?: boolean }).gone) router.refresh(); return false; }
    finally { setBusy(false); }
  }
  const asks = status === "pending", keep = paying ? "są dane do wpłaty i stan rezerwacji" : asks ? "zobaczysz odpowiedź" : !data.canChange || !data.enabled ? "sprawdzisz szczegóły" : stay ? "sprawdzisz szczegóły i odwołasz pobyt" : "zmienisz albo odwołasz termin";
  const fresh = saved && data.open ? paying ? `Zapisane. ${saved === "mail" ? "Dane do wpłaty i link do tej strony przyjdą też e-mailem." : `Zachowaj link do tej strony: tu ${keep}.`}` : `${asks ? "Prośba zapisana, firma jeszcze ją potwierdzi." : "Zapisane."} ${saved === "mail" ? `${asks ? "Odpowiedź" : "Potwierdzenie"} i link do tej strony przyjdą e-mailem.` : `Zachowaj link do tej strony: tu ${keep}.`}` : "";
  const lead = done || [fresh || (asks && !paying ? "Firma potwierdzi termin osobno." : ""), planned && `Potem poprosi o ${d.acc} ${money(deposit!.gr)}. Teraz nic nie wpłacaj.`].filter(Boolean).join(" ");
  const settled = deposit && { paid: d.paid, refund: `${d.paid}, do rozliczenia z firmą`, returned: d.returned, kept: `${d.kept} przez firmę` }[deposit.state as string];
  const rest = deposit?.state === "paid" && data.priceGr && !data.priceFrom ? data.priceGr - deposit.gr : 0;
  const mapTo = data.place === "remote" ? "" : data.place === "client" || (data.address && !stay) ? data.address : data.company.address;

  const callTo = (number: string | null) => number ? <>Zadzwoń: <a href={`tel:${number}`}>{formatPhone(number)}</a></> : "Skontaktuj się z firmą.", call = callTo(phone);

  return <div className="book book-visit">
    <Identity company={data.company} day={shown.day} minutes={shown.minutes} heading={false} label={hover || chosen ? `${relativeDay(shown.day, today)}, ${minutesLabel(shown.minutes)}` : data.open ? relativeDay(day, today) : undefined} />
    <div className="book-ticket">
      <h1>{head}</h1>
      {lead && <p className="book-lead" role="status">{lead}</p>}
      {data.released && <p className="book-lead">Wpłata nie dotarła na czas, więc termin jest znowu wolny. Przelew już wysłany? {call}</p>}
      <div className={`book-time ${data.status === "cancelled" ? "is-off" : ""}`}>
        {stay ? <><strong>{formatDay(day, "date")} – {formatDay(endDay, "date")}</strong><span>{daysBetween(day, endDay)} {pluralPl(daysBetween(day, endDay), ["noc", "noce", "nocy"])}, przyjazd od {formatTime(data.startsAt)}, wyjazd do {formatTime(data.endsAt)}</span></>
          : <><strong>{formatDay(day)}</strong><span>{formatTime(data.startsAt)}–{formatTime(data.endsAt)}, {durationLabel((Date.parse(data.endsAt) - Date.parse(data.startsAt)) / 60000)}</span></>}
      </div>
      {data.offer?.state === "open" && data.offer.openingId !== answered && mode === "" && <OfferBox offer={data.offer} current={data.startsAt} today={today} busy={busy} onPreview={setHover}
        onTake={() => void answerOffer("take", data.offer!.openingId, "Gotowe. Ten termin jest Twój.")} onDecline={() => void answerOffer("decline", data.offer!.openingId, "W porządku, wszystko zostaje bez zmian.")} />}
      {data.offer?.state === "gone" && mode === "" && !done && !error && <p className="book-note">Wcześniejszy termin, {relativeDay(dayKey(data.offer.startsAt), today)} o {formatTime(data.offer.startsAt)}, ktoś wziął przed Tobą. Twój zostaje bez zmian. {data.wantsEarlier && "Gdy zwolni się następny, znowu napiszemy."}</p>}
      {data.arrival && data.status !== "cancelled" && !past && mode === "" && <ArrivalBox arrival={data.arrival} busy={busy} phone={callTo(hostPhone)} onSave={time => void act({ action: "arrival", time }, answer => `Zapisane, czekamy około ${time}.${answer.mail ? " Potwierdzenie przyjdzie e-mailem." : ""}`)} />}
      {paying && data.enabled && mode === "" && <PayBox deposit={deposit!} pay={data.pay} qr={qr} terms={data.depositTerms} today={today} busy={busy} phone={call}
        onSent={on => void act({ action: "deposit", on }, on ? "Dziękujemy, firma już wie o przelewie." : "Zgłoszenie cofnięte.")} />}
      <dl className="book-facts">
        {data.title && <div><dt>{stay ? "Nocleg" : "Co"}</dt><dd>{data.title}</dd></div>}
        {data.resource && data.resource !== data.title && <div><dt>{stay ? "Pokój" : "U kogo"}</dt><dd>{data.resource}</dd></div>}
        {(data.people || 0) > 1 && <div><dt>Osoby</dt><dd>{data.people}</dd></div>}
        {data.place === "remote" ? <div><dt>Gdzie</dt><dd>zdalnie, odezwiemy się o umówionej porze</dd></div> : mapTo && <div><dt>Gdzie</dt><dd>{data.place === "client" ? mapTo : <a href={mapHref(mapTo)} target="_blank" rel="noopener noreferrer">{mapTo}</a>}</dd></div>}
        {data.priceGr ? <div><dt>Cena</dt><dd>{data.priceFrom ? "od " : ""}{money(data.priceGr)}</dd></div> : null}
        {settled && <div><dt>{upper(d.nom)}</dt><dd>{money(deposit!.gr)}, {settled}</dd></div>}
        {rest > 0 && <div><dt>Do zapłaty</dt><dd>{money(rest)}</dd></div>}
        {data.who && <div><dt>Na nazwisko</dt><dd>{data.who}</dd></div>}
      </dl>
      {data.open && data.prepNote && <p className="book-note"><strong>Przed terminem:</strong> {data.prepNote}</p>}
      {error && <p className="form-message error" role="alert">{error}</p>}

      {data.open && data.enabled && mode === "" && <div className="book-actions">
        {data.status === "booked" && !saved && <button type="button" className="primary-button" disabled={busy} onClick={() => void act({ action: "confirm" }, "Dziękujemy za potwierdzenie.")}><Glyph name="check" />Potwierdzam, będę</button>}
        <a className={saved && !asks ? "primary-button" : "secondary-button"} href={`/wizyta/${data.token}/kalendarz`}><Glyph name="calendar" />Dodaj do kalendarza</a>
        {saved === "1" && <button type="button" className="secondary-button" onClick={() => void copy()}>{copied ? "Link skopiowany" : "Kopiuj link"}</button>}
        {data.canMove && <button type="button" className="secondary-button" onClick={() => { setMode("move"); setError(""); setDone(""); }}>Zmień termin</button>}
        {data.canChange && <button type="button" className="text-button" onClick={() => { setMode("cancel"); setError(""); setDone(""); }}>Odwołaj</button>}
      </div>}
      {data.open && data.enabled && mode === "" && <p className="ui-hint">Masz telefon z Androidem? <a href={data.googleHref} target="_blank" rel="noopener noreferrer">Dodaj do Kalendarza Google</a></p>}
      {data.open && (!data.canChange || !data.enabled) && <p className="book-note">{data.enabled ? `Zmiany przez internet były możliwe do ${data.cancelWindowH} godz. przed terminem.` : "Zmiany przez internet są teraz niedostępne."} {call}</p>}

      {mode === "move" && <div className="book-change"><h2>Wybierz nowy termin</h2>
        {picked ? <><p>Nowy termin: <strong>{formatDay(picked.day)}, {picked.slot.label}</strong></p><div className="book-actions"><button type="button" className="primary-button" disabled={busy} onClick={() => void act({ action: "move", start: picked.slot.start }, "Termin zmieniony.")}>{busy ? "Zapisuję…" : "Zmień termin"}</button><button type="button" className="secondary-button" onClick={() => setPicked(null)}>Wybierz inny</button></div></>
          : <><WhenVisit free={free} today={today} value={null} group={data.group} onPick={(key, slot) => { setHover(null); setPicked({ day: key, slot }); }} onPreview={setHover} /><button type="button" className="text-button" onClick={() => { setMode(""); setHover(null); }}>Zostaw bez zmian</button></>}
      </div>}
      {mode === "cancel" && <div className="book-change"><h2>Odwołać {w.acc}?</h2>{deposit?.state === "paid" && <p className="book-note book-pre"><strong>{upper(d.nom)} {money(deposit.gr)}:</strong> {data.depositTerms || (isKeepable(deposit.kind) ? "gdy to Ty odwołujesz rezerwację, firma może go zatrzymać." : "jest do zwrotu. Firma odezwie się w tej sprawie.")}</p>}<div className="ui-field"><label className="ui-label" htmlFor="powod">Powód (nieobowiązkowo)</label><input id="powod" maxLength={300} value={reason} onChange={event => setReason(event.target.value)} /></div>
        <div className="book-actions"><button type="button" className="danger-button" disabled={busy} onClick={() => void act({ action: "cancel", reason }, "Odwołane. Dziękujemy za wiadomość.")}>{busy ? "Zapisuję…" : "Tak, odwołaj"}</button><button type="button" className="secondary-button" onClick={() => setMode("")}>Zostaw</button></div></div>}

      {!data.open && !arriving && <div className="book-actions">{data.bookingPath && <Link className="primary-button" href={data.bookingPath}>Zarezerwuj {w.next}</Link>}{past && data.reviewUrl && <a className="secondary-button" href={data.reviewUrl} target="_blank" rel="noopener noreferrer">Zostaw opinię w Google</a>}</div>}
      {(data.messages || (data.open && data.canMove)) && <div className="book-switches">
        {data.open && data.canMove && day > today && <Switch label="Chcę wcześniejszy termin" description="Damy znać, gdy ktoś zrezygnuje." checked={earlier} onChange={on => { setEarlier(on); void send(url, { action: "earlier", on }).catch(problem => { setEarlier(!on); setError((problem as Error).message); }); }} />}
        {data.messages && <Switch label={data.messages === "all" ? "Wiadomości od tej firmy" : "Przypomnienia o tej rezerwacji"} description={data.messages === "all" ? "Przypomnienia o terminach i zaproszenia." : "Wiadomość przed terminem."} checked={remind} onChange={on => { setRemind(on); void send(url, { action: "reminders", on }).catch(problem => { setRemind(!on); setError((problem as Error).message); }); }} />}
      </div>}
      {data.open && data.rules && <details className="book-rules"><summary>Zasady rezerwacji</summary><p>{data.rules}</p></details>}
    </div>
  </div>;
}
