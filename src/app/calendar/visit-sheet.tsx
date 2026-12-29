"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import AppIcon from "@/app/app-icon";
import { Switch } from "@/app/ui";
import { Sheet } from "@/app/ui/sheet";
import { api, errorText } from "@/app/calendar/api";
import { VisitRow } from "@/app/calendar/agenda";
import ArrivalPanel from "@/app/calendar/arrival-panel";
import { askedFields } from "@/lib/booking/arrival.mjs";
import Composer from "@/app/calendar/composer";
import DepositPanel from "@/app/calendar/deposit-panel";
import { depositState, depositWords, isKeepable, waitsForDeposit } from "@/lib/booking/deposit.mjs";
import type { DepositStep } from "@/lib/booking/deposit-steps.mjs";
import { money, type ClientSmsType } from "@/lib/booking/messages.mjs";
import { formatPhone } from "@/lib/booking/phone.mjs";
import { dayKey, daysBetween, durationLabel, formatDay, formatTime } from "@/lib/booking/time.mjs";
import { agree, ownerName, resourceName, routeUrl, statusLabel, upper, visitLabel, visitMark, visitTitle, canOffer, waitingFor } from "@/lib/booking/view";
import { openingWords } from "@/lib/booking/openings.mjs";
import { pluralPl } from "@/lib/plural-pl.mjs";
import type { BookingConfig, ClientRow, Visit } from "@/lib/booking/types";
import type { Trade } from "@/lib/trades/presets.mjs";

type Card = { client: ClientRow; visits: Visit[] };
type Result = { visit: Visit; changed: number; email: string | null; asked?: number };
const EMAIL_NOTE: Record<string, string> = { queued: "E-mail do klienta wyjdzie w ciągu minuty.", no_email: "Klient nie ma adresu e-mail. Możesz wysłać SMS.", no_mailbox: "Połącz skrzynkę w Integracjach, żeby wysyłać e-maile.", failed: "Zapisane, ale e-maila nie udało się przygotować." };

/** Szczegóły wizyty: kto, kiedy, co wiemy o kliencie i wszystko, co można zrobić jednym kliknięciem. */
export default function VisitSheet({ visit, queue, config, trade, now, canManage, onClose, onEdit, onRepeat, onChanged, onDeleted, onOpen, onSeriesChanged }: {
  visit: Visit; queue: Visit[]; config: BookingConfig; trade: Trade; now: Date; canManage: boolean; onClose: () => void; onEdit: () => void; onRepeat: () => void; onChanged: (visit: Visit) => void; onDeleted: (id: string) => void; onOpen: (visit: Visit) => void; onSeriesChanged: () => void;
}) {
  const w = trade.words, stay = visit.kind === "stay", block = visit.kind === "block", day = dayKey(visit.startsAt), minutes = Math.round((Date.parse(visit.endsAt) - Date.parse(visit.startsAt)) / 60000);
  const [card, setCard] = useState<Card | null>(null), [note, setNote] = useState(visit.note), [saving, setSaving] = useState(""), [error, setError] = useState(""), [message, setMessage] = useState("");
  const [cancelling, setCancelling] = useState(false), [restoring, setRestoring] = useState(false), [tell, setTell] = useState(Boolean(visit.email)), [following, setFollowing] = useState(false), [offer, setOffer] = useState(Boolean(config.settings?.fill_gaps)), [writing, setWriting] = useState<ClientSmsType[] | null>(null), seen = useRef("");
  const started = Date.parse(visit.startsAt) <= now.getTime(), over = Date.parse(visit.endsAt) <= now.getTime(), active = ["pending", "booked", "confirmed"].includes(visit.status), waiting = waitsForDeposit(visit), resource = config.resources.find(item => item.id === visit.resourceId);

  const act = async (body: Record<string, unknown>, name: string) => {
    setSaving(name); setError(""); setMessage("");
    try {
      const result = await api<Result>("PATCH", `/api/visits/${visit.id}`, body);
      onChanged(result.visit);
      if (result.email) setMessage(EMAIL_NOTE[result.email] || "");
      if (result.changed > 1) onSeriesChanged();
      return result;
    } catch (caught) { setError(errorText(caught)); return null; }
    finally { setSaving(""); }
  };

  /** Ruch w sprawie zaliczki. Gdy e-mail nie wyjdzie, od razu podsuwamy gotowego SMS-a. */
  const step = async (name: DepositStep | "accept", amountGr?: number) => {
    setWriting(null);
    const result = await act(name === "accept" ? { action: "accept", notify: true } : { action: "deposit", step: name, amountGr }, name);
    const type = waitsForDeposit(result?.visit || visit) ? "deposit" as const : name === "paid" ? "paid" as const : null;
    if (result && type && visit.phone && result.email && result.email !== "queued") setWriting([type]);
  };

  const clientId = visit.client?.id || null;
  useEffect(() => {
    if (!clientId) return;
    let current = true;
    api<Card>("GET", `/api/clients/${clientId}`).then(data => { if (current) setCard(data); }).catch(() => undefined);
    return () => { current = false; };
  }, [clientId]);
  // Otwarcie nowej lub przesuniętej rezerwacji wystarcza, żeby zdjąć ją z listy „Do zrobienia”.
  useEffect(() => {
    if (!canManage || seen.current === visit.id || (visit.status === "pending" && !waitsForDeposit(visit)) || !visit.attention || visit.attention === "cancelled") return;
    seen.current = visit.id;
    api<Result>("PATCH", `/api/visits/${visit.id}`, { action: "seen" }).then(result => onChanged(result.visit)).catch(() => undefined);
  }, [visit, canManage, onChanged]);

  const saveNote = () => { if (note.trim() !== visit.note) void act({ action: "note", note }, "note"); };
  // Kto chce przyjść wcześniej i mamy jak mu to zaproponować.
  const early = visit.kind === "visit" && !started && config.mailboxes.length ? waitingFor(queue, visit).filter(canOffer).length : 0;
  const cancel = async () => {
    const result = await act({ action: "cancel", notify: tell && Boolean(visit.email), following, offer: offer && early > 0 }, "cancel");
    if (!result) return;
    if (result.asked) setMessage([result.email && EMAIL_NOTE[result.email], `Za chwilę zaproponujemy ten termin ${result.asked} ${pluralPl(result.asked, ["osobie", "osobom", "osobom"])}.`].filter(Boolean).join(" "));
    setCancelling(false);
    if (visit.phone && result.email !== "queued" && !started) setWriting(["cancelled"]);
  };
  const remove = async () => {
    setSaving("delete"); setError("");
    try { await api("DELETE", `/api/visits/${visit.id}`); onDeleted(visit.id); } catch (caught) { setError(errorText(caught)); setSaving(""); }
  };
  // Godzina przyjazdu: gdy firma o nią pyta albo ten pobyt już ją ma.
  const hour = stay && active && (Boolean(config.settings?.ask_arrival) || Boolean(visit.arrival));
  const templates: ClientSmsType[] = waiting ? ["deposit", "moved"] : visit.status === "cancelled" ? ["cancelled", "invite"] : over ? ["invite"] : visit.address || trade.key === "instalator" ? ["remind", "confirm", "onway", "late"] : hour ? visit.arrival ? ["remind", "arrival", "confirm", "moved"] : ["arrival", "remind", "confirm", "moved"] : ["remind", "confirm", "moved", "late"];
  const history = card?.visits.filter(item => item.id !== visit.id && item.status !== "cancelled") || [], noShows = card?.visits.filter(item => item.status === "no_show").length || 0, known = askedFields(config.settings?.client_fields || [], config.settings?.ask_arrival).filter(field => card?.client.details[field.key]);
  const nights = stay ? daysBetween(day, dayKey(visit.endsAt)) : 0, wholeDay = block && minutes >= 1380;
  const when = stay ? `${formatDay(day)} – ${formatDay(dayKey(visit.endsAt))}, ${nights} ${pluralPl(nights, ["noc", "noce", "nocy"])}` : wholeDay ? dayKey(Date.parse(visit.endsAt) - 1) === day ? formatDay(day) : `${formatDay(day)} – ${formatDay(dayKey(Date.parse(visit.endsAt) - 1))}` : `${formatDay(day)}, ${formatTime(visit.startsAt)}–${formatTime(visit.endsAt)}`;

  const footer = !canManage ? null : cancelling ? <div className="cal-clash"><p>{block ? "Usunąć to wolne?" : `Odwołać ${w.acc}?`}{visit.deposit?.paidAt && ` ${upper(depositWords(visit.deposit.kind).nom)} (${money(visit.deposit.gr)}) będzie do ${isKeepable(visit.deposit.kind) ? "rozliczenia" : "zwrotu"}.`}</p>
      {!block && visit.email && config.mailboxes.length > 0 && !started && <Switch label="Powiadom klienta e-mailem" checked={tell} onChange={setTell} />}
      {early > 0 && <Switch label={`Zaproponuj ten termin ${early} ${pluralPl(early, ["osobie", "osobom", "osobom"])}`} description="Chcą przyjść wcześniej. Kto pierwszy kliknie link w e-mailu, ten ma." checked={offer} onChange={setOffer} />}
      {visit.seriesId && <Switch label="Odwołaj też następne z tej serii" checked={following} onChange={setFollowing} />}
      <div><button type="button" className="danger-button" disabled={Boolean(saving)} onClick={() => void cancel()}>{saving === "cancel" ? "Odwołuję…" : "Odwołaj"}</button><button type="button" className="secondary-button" onClick={() => setCancelling(false)}>Wróć</button></div></div>
    : block ? <><button type="button" className="secondary-button" onClick={onEdit}>Zmień</button><button type="button" className="danger-button" disabled={Boolean(saving)} onClick={() => void remove()}>{saving === "delete" ? "Usuwam…" : "Usuń"}</button></>
    : waiting ? <><button type="button" className="primary-button" disabled={Boolean(saving)} onClick={() => void step("paid")}>{saving === "paid" ? "Zapisuję…" : depositWords(visit.deposit?.kind).came}</button><button type="button" className="secondary-button" onClick={onEdit}>Zmień</button><button type="button" className="text-button danger-text" onClick={() => setCancelling(true)}>Odwołaj</button></>
    : visit.status === "pending" ? <><button type="button" className="primary-button" disabled={Boolean(saving)} onClick={() => void step("accept")}>{saving === "accept" ? "Potwierdzam…" : "Potwierdź"}</button><button type="button" className="secondary-button" onClick={onEdit}>Zmień termin</button><button type="button" className="text-button" onClick={() => setCancelling(true)}>Odrzuć</button></>
    : active && started ? <><button type="button" className="primary-button" disabled={Boolean(saving)} onClick={() => void act({ action: "status", status: "done" }, "done")}>{stay ? "Zakończony" : upper(statusLabel("done", w))}</button><button type="button" className="secondary-button" disabled={Boolean(saving)} onClick={() => void act({ action: "status", status: "no_show" }, "no_show")}>{stay ? "Nie przyjechał" : "Klient nie przyszedł"}</button><button type="button" className="text-button" onClick={onEdit}>Zmień</button></>
    : active ? <><button type="button" className="primary-button" onClick={onEdit}>Zmień</button><button type="button" className="secondary-button" onClick={onRepeat}>Umów {w.next}</button><button type="button" className="text-button danger-text" onClick={() => setCancelling(true)}>Odwołaj</button></>
    : <><button type="button" className="primary-button" onClick={onRepeat}>Umów {w.next}</button>{visit.status !== "cancelled" && <button type="button" className="secondary-button" disabled={Boolean(saving)} onClick={() => void act({ action: "status", status: visit.status === "done" ? "no_show" : "done" }, "status")}>{visit.status === "done" ? "Klient nie przyszedł" : "Jednak się odbyło"}</button>}{visit.status === "cancelled" && !over && <button type="button" className="secondary-button" disabled={Boolean(saving)} onClick={() => void act({ action: "status", status: "booked", force: restoring }, "restore").then(result => { if (!result) setRestoring(true); })}>{restoring ? "Przywróć mimo to" : "Przywróć"}</button>}</>;

  return <Sheet open title={block ? visit.title || "Wolne" : visit.who || visit.title || "Bez nazwiska"} description={when} onClose={onClose} footer={footer}>
    <div className="cal-visit">
      {!block && <p className="cal-visit-state"><span className={visitMark(visit)}>{visitLabel(visit, w)}</span>{visit.source === "online" && <span>rezerwacja online</span>}{visit.roomChosen && <span>gość sam wybrał ten pokój</span>}{visit.seriesId && <span>powtarza się</span>}{visit.remindedAt && active && <span>przypomnienie wysłane</span>}{visit.wantsEarlier && active && <span>chce wcześniejszy termin</span>}</p>}
      {error && <p className="form-message error" role="alert">{error}</p>}
      {message && <p className="form-message success" role="status">{message}</p>}
      {visit.attention === "cancelled" && canManage && <div className="cal-freed"><p>{visit.cancelledBy === "client" ? "Klient odwołał. Ten termin jest znowu wolny." : visit.cancelledBy === "deadline" ? "Nie było wpłaty na czas, więc termin jest znowu wolny." : "Ten termin jest wolny."}{visit.opening && ` ${openingWords(visit.opening)}`}</p><button type="button" className="secondary-button" disabled={Boolean(saving)} onClick={() => void act({ action: "seen" }, "seen")}>W porządku</button></div>}

      {!block && <DepositPanel key={depositState(visit, now)} visit={visit} config={config} now={now} canManage={canManage} saving={saving} onStep={(name, amountGr) => void step(name, amountGr)} onWrite={() => setWriting(["deposit"])} />}
      {hour && canManage && <ArrivalPanel visit={visit} config={config} now={now} saving={saving} onSave={time => void act({ action: "arrival", time }, "arrival")} onEmail={() => void act({ action: "email", type: "arrival" }, "arrival_email")} onWrite={() => setWriting(["arrival"])} />}
      {!block && (visit.phone || visit.email) && <div className="cal-contact">
        {visit.phone && <a className="secondary-button" href={`tel:${visit.phone}`}><AppIcon name="call" size={16} /><span>{formatPhone(visit.phone)}</span></a>}
        {visit.phone && canManage && <button type="button" className="secondary-button" aria-expanded={Boolean(writing)} onClick={() => setWriting(writing ? null : templates)}><AppIcon name="sms" size={16} /><span>Napisz</span></button>}
        {visit.email && canManage && active && visit.status !== "pending" && !started && config.mailboxes.length > 0 && <button type="button" className="secondary-button" disabled={Boolean(saving)} onClick={() => void act({ action: "email", type: "remind_day" }, "email")}><AppIcon name="notification" size={16} /><span>{saving === "email" ? "Wysyłam…" : "Przypomnij e-mailem"}</span></button>}
      </div>}
      {writing && <Composer key={writing.join()} visit={visit} config={config} now={now} types={writing} onSent={type => { if (type === "remind") void act({ action: "reminded" }, "reminded"); }} />}

      {visit.clientNote && <blockquote className="cal-quote"><small>Wiadomość od klienta</small>{visit.clientNote}</blockquote>}

      <dl className="cal-facts">
        {!block && visit.title && visit.title !== resource?.name && <><dt>Co</dt><dd>{visit.title}{!stay && <small>{durationLabel(minutes)}</small>}</dd></>}
        {resource && <><dt>{stay ? "Nocleg" : trade.staff.one}</dt><dd>{ownerName(resource)}</dd></>}
        {stay && visit.arrival && !(hour && canManage) && <><dt>Przyjazd</dt><dd>około {visit.arrival}</dd></>}
        {visit.people && (stay || visit.people > 1) ? <><dt>Osoby</dt><dd>{visit.people}</dd></> : null}
        {visit.priceGr !== null && <><dt>Cena</dt><dd>{money(visit.priceGr)}</dd></>}
        {visit.address && <><dt>Adres</dt><dd>{visit.address}<a className="text-link" href={routeUrl([visit.address])} target="_blank" rel="noopener noreferrer">Trasa</a></dd></>}
        {visit.email && <><dt>E-mail</dt><dd>{visit.email}</dd></>}
        {known.map(field => <FieldRow key={field.key} label={field.label} value={card!.client.details[field.key]} />)}
      </dl>

      {canManage ? <label className="ui-field"><span className="ui-label">Notatka</span><textarea rows={2} maxLength={2000} placeholder="Widzisz ją tylko Ty." value={note} onChange={event => setNote(event.target.value)} onBlur={saveNote} /></label> : visit.note && <p>{visit.note}</p>}

      {!block && visit.client && <section className="cal-history">
        <header><h3>{visit.client.name}</h3><Link className="text-link" href={`/clients?klient=${visit.client.id}`}>Karta klienta</Link></header>
        {card?.client.notes && <p>{card.client.notes}</p>}
        {noShows > 0 && <p className="cal-warn">{noShows} {pluralPl(noShows, ["raz nie przyszedł", "razy nie przyszedł", "razy nie przyszedł"])}.</p>}
        {card && !history.length && <p className="ui-hint">To {agree(w, "pierwsz")} {w.nom} tej osoby.</p>}
        {history.slice(0, 4).map(item => <VisitRow key={item.id} visit={{ ...item, who: visitTitle(item, config.resources) || resourceName(config.resources, item.resourceId) || item.who, title: "" }} config={config} words={w} now={now} showDay onOpen={() => onOpen(item)} />)}
      </section>}
    </div>
  </Sheet>;
}
const FieldRow = ({ label, value }: { label: string; value: string }) => <><dt>{label}</dt><dd>{value}</dd></>;
