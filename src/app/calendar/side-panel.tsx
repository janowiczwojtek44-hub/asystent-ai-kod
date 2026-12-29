"use client";

import { useState } from "react";
import Link from "next/link";
import AppIcon from "@/app/app-icon";
import { api, errorText } from "@/app/calendar/api";
import { CopyButton, SendButtons } from "@/app/calendar/composer";
import { depositCode, depositState, depositWords, isKeepable, waitsForDeposit } from "@/lib/booking/deposit.mjs";
import { clientSms, visitSummary } from "@/lib/booking/messages.mjs";
import { money } from "@/lib/booking/money.mjs";
import { addDays, dayKey, formatTime, relativeDay, untilDay } from "@/lib/booking/time.mjs";
import { arrivalPhone, byArrival } from "@/lib/booking/arrival.mjs";
import { messageData, needsSms, resourceName, upper, visitTitle, canOffer, waitingFor } from "@/lib/booking/view";
import { openingWords } from "@/lib/booking/openings.mjs";
import { pluralPl } from "@/lib/plural-pl.mjs";
import type { BookingConfig, Visit } from "@/lib/booking/types";
import type { TradeWords } from "@/lib/trades/presets.mjs";

type Props = { config: BookingConfig; words: TradeWords; now: Date; canManage: boolean; onChanged: (visit: Visit) => void; onOpen: (visit: Visit) => void; onError: (message: string) => void };
type Result = { visit: Visit; email: string | null };

const KIND: Record<string, string> = { pending: "Prosi o termin", new: "Nowa rezerwacja", moved: "Klient zmienił termin", arrival: "Gość podał godzinę przyjazdu", cancelled: "Klient odwołał" };

/** Rezerwacje, na które trzeba spojrzeć: prośby o termin, nowe, przesunięte i odwołane przez klientów. */
export function Inbox({ inbox, queue, config, now, canManage, onChanged, onOpen, onError }: Props & { inbox: Visit[]; queue: Visit[] }) {
  const [saving, setSaving] = useState(""), [all, setAll] = useState(false);
  if (!inbox.length) return null;
  const decide = (visit: Visit) => visit.status === "pending" && !waitsForDeposit(visit), shown = all ? inbox : inbox.slice(0, 4), checkable = inbox.filter(visit => !decide(visit));
  const act = async (visit: Visit, body: Record<string, unknown>) => {
    setSaving(visit.id);
    try {
      const result = await api<Result>("PATCH", `/api/visits/${visit.id}`, body);
      onChanged(result.visit);
      // Prośba o zaliczkę nie wyszła e-mailem? Na karcie czeka gotowy SMS.
      if (waitsForDeposit(result.visit) && result.email && result.email !== "queued") onOpen(result.visit);
    } catch (caught) { onError(errorText(caught)); } finally { setSaving(""); }
  };
  return <section className="cal-card cal-inbox" aria-label="Rezerwacje do sprawdzenia">
    <header><h2>Do sprawdzenia</h2>{canManage && checkable.length > 2 && <button type="button" className="text-button" disabled={saving !== ""} onClick={async () => { for (const visit of checkable) await act(visit, { action: "seen" }); }}>Odhacz wszystkie</button>}</header>
    <ul>{shown.map(visit => {
      const kind = decide(visit) ? "pending" : visit.attention || "new", early = kind === "cancelled" && Date.parse(visit.startsAt) > now.getTime() ? waitingFor(queue, visit) : [];
      // E-mail idzie do wszystkich naraz. SMS-y zostają dla tych, którym nie mamy jak napisać.
      const byMail = config.mailboxes.length ? early.filter(canOffer) : [], waiting = visit.opening?.status === "taken" ? [] : early.filter(item => item.phone && !byMail.includes(item)).slice(0, 3);
      return <li key={visit.id} className={`is-${kind}`}>
        <button type="button" className="cal-inbox-main" onClick={() => onOpen(visit)}><small>{KIND[kind]}</small><strong>{visit.who || visit.title}</strong><span>{[visitSummary({ ...visit, title: visitTitle(visit, config.resources) }, now), visit.arrival && `przyjazd około ${visit.arrival}`, visit.kind !== "stay" && config.resources.length > 1 && config.resources.find(item => item.id === visit.resourceId)?.name].filter(Boolean).join(", ")}</span></button>
        {canManage && <div className="cal-inbox-actions">{kind === "pending" ? <><button type="button" className="primary-button" disabled={saving === visit.id} onClick={() => void act(visit, { action: "accept", notify: true })}>Potwierdź</button><button type="button" className="secondary-button" onClick={() => onOpen(visit)}>Szczegóły</button></>
          : <button type="button" className="secondary-button" disabled={saving === visit.id} onClick={() => void act(visit, { action: "seen" })}>Odhacz</button>}</div>}
        {visit.opening ? <p className="cal-opening">{openingWords(visit.opening)}</p> : canManage && byMail.length > 0 && <div className="cal-opening"><p>{byMail.length} {pluralPl(byMail.length, ["osoba chce", "osoby chcą", "osób chce"])} przyjść wcześniej. Kto pierwszy kliknie link w e-mailu, ten ma ten termin.</p><button type="button" className="primary-button" disabled={saving === visit.id} onClick={() => void act(visit, { action: "offer" })}><AppIcon name="send-2" size={16} /><span>Zaproponuj termin</span></button></div>}
        {waiting.length > 0 && <div className="cal-waiting"><p>{byMail.length ? "Bez adresu e-mail czekają też:" : "Na wcześniejszy termin czekają:"}</p>{waiting.map(item => <Reminder key={item.id} visit={item} config={config} now={now} text={clientSms("early", messageData(item, config), { now, freeAt: visit.startsAt })} />)}</div>}
      </li>;
    })}</ul>
    {inbox.length > shown.length && <button type="button" className="text-button" onClick={() => setAll(true)}>Pokaż wszystkie ({inbox.length})</button>}
  </section>;
}

/** Zaliczki w toku: zgłoszone przelewy, spóźnione wpłaty, pieniądze do oddania i na końcu te, na które spokojnie czekamy. */
export function Deposits({ deposits, config, now, canManage, onChanged, onOpen, onError }: Props & { deposits: Visit[] }) {
  const [saving, setSaving] = useState(""), [all, setAll] = useState(false), today = dayKey(now), shown = all ? deposits : deposits.slice(0, 5);
  if (!deposits.length) return null;
  const act = async (visit: Visit, step: "paid" | "returned") => {
    setSaving(visit.id);
    try {
      const result = await api<Result>("PATCH", `/api/visits/${visit.id}`, { action: "deposit", step });
      onChanged(result.visit);
    } catch (caught) { onError(errorText(caught)); } finally { setSaving(""); }
  };
  return <section className="cal-card cal-inbox cal-deposits" aria-label="Zaliczki">
    <header><h2>Zaliczki</h2></header>
    <ul>{shown.map(visit => {
      const deposit = visit.deposit!, state = depositState(visit, now), w = depositWords(deposit.kind), keepable = isKeepable(deposit.kind);
      const label = state === "sent" ? "Klient zgłosił przelew" : state === "late" ? "Minął termin wpłaty" : state === "refund" ? keepable ? "Do rozliczenia" : "Do zwrotu" : `Czekamy ${untilDay(deposit.dueOn || today, today)}`;
      return <li key={visit.id} className={`is-${state}`}>
        <button type="button" className="cal-inbox-main" onClick={() => onOpen(visit)}><small>{label}</small><strong>{visit.who || visit.title}</strong><span>{money(deposit.gr)}{state === "refund" ? "" : `, kod ${depositCode(visit.id)}`}<br />{visitSummary({ ...visit, title: visitTitle(visit, config.resources) }, now)}</span></button>
        {canManage && <div className="cal-inbox-actions">{state !== "refund" ? <button type="button" className={state === "sent" ? "primary-button" : "secondary-button"} disabled={saving === visit.id} aria-label={`${w.came}: ${visit.who || visit.title}`} onClick={() => void act(visit, "paid")}>{w.came}</button>
          : keepable ? <button type="button" className="secondary-button" onClick={() => onOpen(visit)}>Rozlicz</button> : <button type="button" className="secondary-button" disabled={saving === visit.id} aria-label={`${w.returned}: ${visit.who || visit.title}`} onClick={() => void act(visit, "returned")}>{upper(w.returned)}</button>}</div>}
      </li>;
    })}</ul>
    {deposits.length > shown.length && <button type="button" className="text-button" onClick={() => setAll(true)}>Pokaż wszystkie ({deposits.length})</button>}
  </section>;
}

/** Kto i o której przyjedzie: najbliższe dwa dni z przyjazdami w tym tygodniu. Bez godziny: od razu widać, kogo zapytać. */
export function Arrivals({ visits, config, now, onOpen }: Props & { visits: Visit[] }) {
  const settings = config.settings, today = dayKey(now);
  if (settings?.mode !== "stays" || !settings.ask_arrival) return null;
  const coming = visits.filter(visit => visit.kind === "stay" && ["pending", "booked", "confirmed"].includes(visit.status) && dayKey(visit.startsAt) >= today && dayKey(visit.startsAt) <= addDays(today, 7)).sort(byArrival);
  const days = [...new Set(coming.map(visit => dayKey(visit.startsAt)))].slice(0, 2);
  if (!days.length) return null;
  return <section className="cal-card cal-arrivals" aria-label="Przyjazdy">
    <h2>Kto i o której przyjedzie</h2>
    {days.map(day => <div key={day}><h3>{relativeDay(day, today)}</h3><ul>{coming.filter(visit => dayKey(visit.startsAt) === day).map(visit => <li key={visit.id}>
      <button type="button" onClick={() => onOpen(visit)}><b className={visit.arrival ? "" : "is-missing"}>{visit.arrival || "?"}</b><span><strong>{visit.who || "Gość"}</strong><small>{[resourceName(config.resources, visit.resourceId) || visit.title, visit.people && `${visit.people} os.`].filter(Boolean).join(", ")}</small>{!visit.arrival && <em>Zapytaj o godzinę</em>}</span></button>
    </li>)}</ul></div>)}
    {!arrivalPhone(settings, config.business) && <p className="ui-hint">Dodaj swój telefon w zakładce Rezerwacje online, żeby goście wiedzieli, gdzie zadzwonić, gdy się spóźnią.</p>}
  </section>;
}

/** Osoby, którym przypomnienie nie wyjdzie samo: bez e-maila albo firma bez skrzynki. */
export function SmsReminders({ visits, config, now, canManage, onChanged, onOpen, onError }: Props & { visits: Visit[] }) {
  const [all, setAll] = useState(false), today = dayKey(now), stamp = now.toISOString();
  const waiting = visits.filter(visit => visit.startsAt > stamp && dayKey(visit.startsAt) <= addDays(today, 3) && needsSms(visit, config)), day = waiting.map(visit => dayKey(visit.startsAt)).find(key => key > today) || (waiting.length ? today : "");
  const list = waiting.filter(visit => dayKey(visit.startsAt) === day || dayKey(visit.startsAt) === today).slice(0, 30), shown = all ? list : list.slice(0, 4);
  if (!canManage || !list.length) return null;
  const mark = async (visit: Visit) => { try { onChanged((await api<Result>("PATCH", `/api/visits/${visit.id}`, { action: "reminded" })).visit); } catch (caught) { onError(errorText(caught)); } };
  return <section className="cal-card" aria-label="Przypomnienia SMS">
    <h2>Przypomnij SMS-em</h2>
    <p className="ui-hint">{config.mailboxes.length ? "Te osoby nie mają e-maila, więc przypomnienie wyślesz ze swojego telefonu." : "Bez połączonej skrzynki przypomnienie wyślesz ze swojego telefonu."} Treść jest gotowa.</p>
    <div className="cal-reminders">{shown.map(visit => <Reminder key={visit.id} visit={visit} config={config} now={now} text={clientSms("remind", messageData(visit, config), { now, visitUrl: visit.url })} onSent={() => void mark(visit)} onOpen={() => onOpen(visit)} />)}</div>
    {list.length > shown.length && <button type="button" className="text-button" onClick={() => setAll(true)}>Pokaż wszystkie ({list.length})</button>}
  </section>;
}

function Reminder({ visit, config, now, text, onSent, onOpen }: { visit: Visit; config: BookingConfig; now: Date; text: string; onSent?: () => void; onOpen?: () => void }) {
  const label = <><strong>{visit.who || visit.title}</strong><span>{relativeDay(dayKey(visit.startsAt), dayKey(now))} {visit.arrival ? `około ${visit.arrival}` : formatTime(visit.startsAt)}{visit.who && visit.title ? `, ${visitTitle(visit, config.resources)}` : ""}</span></>;
  return <div className="cal-reminder">{onOpen ? <button type="button" className="cal-reminder-who" onClick={onOpen}>{label}</button> : <div className="cal-reminder-who">{label}</div>}<SendButtons phone={visit.phone!} text={text} onSent={onSent} quiet /></div>;
}

/** Link do rezerwacji: najkrótsza droga do tego, żeby klienci zapisywali się sami. */
export function BookingLink({ config, canManage, onSetup, onShare }: { config: BookingConfig; canManage: boolean; onSetup: () => void; onShare: () => void }) {
  const enabled = config.settings?.online_enabled && config.bookingUrl;
  if (!enabled) return canManage ? <section className="cal-card cal-link">
    <h2>Rezerwacje online są wyłączone</h2><p>Włącz stronę, na której klienci sami wybierają wolny termin, także w nocy.</p>
    <button type="button" className="secondary-button" onClick={onSetup}>Włącz rezerwacje</button>
  </section> : null;
  return <section className="cal-card cal-link">
    <h2>Twoja strona rezerwacji</h2>
    <a className="cal-link-url" href={config.bookingUrl} target="_blank" rel="noopener noreferrer">{config.bookingUrl.replace(/^https?:\/\//, "")}</a>
    <p>Pokaż wolne terminy w relacji albo powieś plakat z kodem QR przy kasie.</p>
    <div className="cal-send"><button type="button" className="primary-button" onClick={onShare}><AppIcon name="share" size={16} /><span>Pokaż wolne terminy</span></button><CopyButton text={config.bookingUrl} label="Kopiuj link" />
      <Link className="secondary-button" href="/plakat"><AppIcon name="printer" size={16} /><span>Plakat z kodem QR</span></Link><button type="button" className="text-button" onClick={onSetup}><AppIcon name="setting-2" size={16} /><span>Ustawienia</span></button></div>
  </section>;
}
