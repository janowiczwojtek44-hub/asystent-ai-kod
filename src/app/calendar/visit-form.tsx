"use client";

import { useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import { Sheet, Segmented } from "@/app/ui/sheet";
import { MoneyInput, Stepper, Switch } from "@/app/ui";
import { api, ApiError, errorText } from "@/app/calendar/api";
import { ClientPicker } from "@/app/calendar/client-picker";
import { draftPayload, nightsOf, type Draft } from "@/app/calendar/draft";
import { addDays, atWarsaw, dayKey, durationLabel, formatDay, minutesInput, minutesLabel, parseTime, untilDay } from "@/lib/booking/time.mjs";
import { canTakeDeposits } from "@/lib/booking/deposit-steps.mjs";
import { depositDueOn, depositFor, depositWords } from "@/lib/booking/deposit.mjs";
import { holidayName } from "@/lib/booking/holidays.mjs";
import { money } from "@/lib/booking/messages.mjs";
import { askedFields } from "@/lib/booking/arrival.mjs";
import { cardChoice, chosenItem, NO_GUEST, roomCards, stayPrice } from "@/lib/booking/rooms.mjs";
import { ownerName, rooms, workResources } from "@/lib/booking/view";
import { pluralPl } from "@/lib/plural-pl.mjs";
import type { BookingConfig, FreeDay, Visit } from "@/lib/booking/types";
import type { Trade } from "@/lib/trades/presets.mjs";

export type SaveResult = { visits: Visit[]; email: string | null; knownName?: string | null; skipped?: number; edited: boolean };
const DURATIONS = [15, 30, 45, 60, 75, 90, 120, 150, 180, 240, 300, 360, 480, 600, 720];
const REPEATS = [{ value: 0, label: "Nie powtarzaj" }, { value: 7, label: "Co tydzień" }, { value: 14, label: "Co 2 tygodnie" }, { value: 21, label: "Co 3 tygodnie" }, { value: 28, label: "Co 4 tygodnie" }];

export default function VisitForm({ draft: initial, original, config, trade, today, onClose, onSaved }: { draft: Draft; original: Visit | null; config: BookingConfig; trade: Trade; today: string; onClose: () => void; onSaved: (result: SaveResult) => void }) {
  const id = useId(), w = trade.words, stays = config.settings?.mode === "stays";
  const [draft, setDraft] = useState(initial), [dirty, setDirty] = useState(false), [saving, setSaving] = useState(false), [error, setError] = useState(""), [clash, setClash] = useState<{ message: string; clashes: number; total: number } | null>(null);
  const [free, setFree] = useState<FreeDay["slots"] | null>(null), [every, setEvery] = useState(0), [count, setCount] = useState(8), [cardEmail, setCardEmail] = useState(original?.email || ""), [notify, setNotify] = useState(config.settings?.confirm_email ?? true), [more, setMore] = useState(Boolean(initial.note || initial.address || initial.people > 1 && !stays));
  const services = config.services.filter(item => item.is_active || item.id === draft.serviceId), service = services.find(item => item.id === draft.serviceId), staff = stays ? rooms(config) : workResources(config), room = chosenItem(staff, draft.resourceId);
  const fields = askedFields(config.settings?.client_fields || [], config.settings?.ask_arrival);
  // Godzina przyjazdu: gdy firma o nią pyta albo ten pobyt już ją ma.
  const withArrival = draft.kind === "stay" && (Boolean(config.settings?.ask_arrival) || Boolean(initial.arrival));
  const change = (values: Partial<Draft>) => { setDraft(current => ({ ...current, ...values })); setDirty(true); setClash(null); setError(""); };
  const email = draft.clientId ? cardEmail : draft.email.trim(), hasMailbox = config.mailboxes.length > 0;
  const start = draft.kind === "stay" ? null : draft.minutes === null ? null : atWarsaw(draft.day, draft.minutes), moved = Boolean(original && start && start.toISOString() !== original.startsAt) || Boolean(original && draft.kind === "stay" && dayKey(original.startsAt) !== draft.day);
  const future = draft.day >= today, canNotify = draft.kind !== "block" && Boolean(email) && future && (!original || moved);
  const freeQuery = draft.kind === "visit" && draft.day >= today ? new URLSearchParams({ from: draft.day, days: "1", duration: String(draft.durationMin), people: String(draft.people), ...(draft.serviceId ? { service: draft.serviceId } : {}), ...(draft.resourceId && draft.resourceId !== "auto" ? { resource: draft.resourceId } : {}), ...(draft.id ? { ignore: draft.id } : {}) }).toString() : "";

  useEffect(() => {
    if (!freeQuery) { setFree(null); return; }
    let current = true;
    const timer = setTimeout(() => { api<{ days: FreeDay[] }>("GET", `/api/visits/free?${freeQuery}`).then(data => { if (current) setFree(data.days[0]?.slots || []); }).catch(() => { if (current) setFree(null); }); }, 150);
    return () => { current = false; clearTimeout(timer); };
  }, [freeQuery]);

  const nights = nightsOf(draft), stayTotal = stayPrice(room, nights);
  // Zaliczka przy rezerwacji z telefonu. Podpowiadamy zwykłą kwotę, ale sami o nic nie prosimy.
  const rules = config.settings, d = depositWords(rules?.deposit_kind), canAsk = Boolean(rules) && !original && draft.kind !== "block" && future && !every && rules!.deposit_mode !== "none" && canTakeDeposits(rules);
  const [asking, setAsking] = useState(false), [ownDeposit, setOwnDeposit] = useState<number | null | undefined>(undefined), total = draft.kind === "stay" && draft.priceGr === null ? stayTotal : draft.priceGr;
  const deposit = !canAsk || !asking ? null : ownDeposit === undefined ? depositFor(rules, draft.kind === "stay" ? room : service, total) : ownDeposit;
  const durations = useMemo(() => [...new Set([...DURATIONS, draft.durationMin])].sort((left, right) => left - right), [draft.durationMin]);

  const save = async (onConflict: "ask" | "force" | "skip" = "ask") => {
    if (draft.kind === "stay" && !draft.clientId && !draft.name.trim()) return setError(NO_GUEST);
    if (draft.kind !== "block" && !draft.clientId && !draft.name.trim() && !draft.title.trim() && !draft.serviceId) return setError("Wpisz klienta albo wybierz usługę.");
    if (draft.kind === "visit" && draft.minutes === null) return setError("Wybierz godzinę.");
    if (canAsk && asking && !deposit) return setError(`Wpisz kwotę ${d.gen}.`);
    setSaving(true); setError("");
    try {
      const payload = draftPayload({ ...draft, priceGr: total });
      if (draft.id) {
        const result = await api<{ visit: Visit; email: string | null }>("PATCH", `/api/visits/${draft.id}`, { action: "update", visit: payload, notify: canNotify && notify && hasMailbox, force: onConflict === "force" });
        onSaved({ visits: [result.visit], email: result.email, edited: true });
      } else {
        const result = await api<Omit<SaveResult, "edited">>("POST", "/api/visits", { ...payload, notify: canNotify && notify && hasMailbox, repeat: every && draft.kind !== "stay" ? { every, count } : null, onConflict, depositGr: deposit });
        onSaved({ ...result, edited: false });
      }
    } catch (caught) {
      if (caught instanceof ApiError && caught.data.conflict) setClash({ message: caught.message, clashes: Number(caught.data.clashes) || 1, total: Number(caught.data.total) || 1 });
      else setError(errorText(caught));
      setSaving(false);
    }
  };

  const chooseService = (value: string) => {
    const next = services.find(item => item.id === value);
    change({ serviceId: value, ...(next ? { durationMin: next.duration_min, priceGr: next.price_gr, title: "" } : {}) });
    if (next?.place === "client") setMore(true);
  };
  const title = draft.id ? "Zmień" : draft.kind === "block" ? "Dodaj wolne" : w.fresh, seriesClash = clash && clash.total > 1 && clash.clashes < clash.total;

  return <Sheet open title={title} onClose={onClose} dirty={dirty} footer={clash
    ? <div className="cal-clash" role="alert"><p>{clash.message}</p><div>{seriesClash && <button type="button" className="secondary-button" disabled={saving} onClick={() => void save("skip")}>Pomiń te terminy</button>}<button type="button" className="secondary-button" disabled={saving} onClick={() => void save("force")}>{clash.total > 1 ? "Zapisz wszystkie" : "Zapisz mimo to"}</button><button type="button" className="text-button" onClick={() => setClash(null)}>Zmień termin</button></div></div>
    : <><button type="button" className="primary-button" disabled={saving} onClick={() => void save()}>{saving ? "Zapisuję…" : "Zapisz"}</button>{error && <p className="ui-error" role="alert">{error}</p>}</>}>
    <form className="cal-form" onSubmit={event => { event.preventDefault(); void save(); }}>
      {!draft.id && <Segmented label="Rodzaj wpisu" value={draft.kind === "block" ? "block" : "visit"} options={[{ value: "visit", label: w.nom.replace(/^./, letter => letter.toUpperCase()) }, { value: "block", label: "Wolne" }]}
        onChange={value => change(value === "block" ? { kind: "block", resourceId: "", minutes: null, endDay: draft.day } : { kind: stays ? "stay" : "visit", resourceId: staff.length ? "auto" : "", minutes: initial.minutes, endDay: stays ? addDays(draft.day, 1) : draft.day })} />}

      {draft.kind !== "block" && <ClientPicker value={draft} fields={fields} onChange={value => change(value)} onCard={card => { setCardEmail(card.client.email || ""); if (service?.place === "client" && !draft.address && card.client.address) change({ address: card.client.address }); }} />}

      {draft.kind === "visit" && <div className="ui-field"><span className="ui-label" id={`${id}-service`}>Usługa</span>
        {services.length > 8 ? <select aria-labelledby={`${id}-service`} value={draft.serviceId} onChange={event => chooseService(event.target.value)}><option value="">Inna</option>{services.map(item => <option key={item.id} value={item.id}>{item.name} ({durationLabel(item.duration_min)})</option>)}</select>
          : <div className="cal-chips" role="group" aria-labelledby={`${id}-service`}>{services.map(item => <button key={item.id} type="button" aria-pressed={item.id === draft.serviceId} onClick={() => chooseService(item.id === draft.serviceId ? "" : item.id)} style={{ ["--tone" as string]: `var(--tone-${item.tone})` }}>{item.name}<small>{durationLabel(item.duration_min)}</small></button>)}</div>}
        {!draft.serviceId && <input maxLength={160} placeholder={services.length ? "albo wpisz, co robisz" : "Co robisz, np. przegląd"} aria-label="Opis usługi" value={draft.title} onChange={event => change({ title: event.target.value })} />}
      </div>}
      {draft.kind === "block" && <label className="ui-field"><span className="ui-label">Powód</span><input maxLength={160} placeholder="np. urlop, szkolenie" value={draft.title} onChange={event => change({ title: event.target.value })} /></label>}

      {draft.kind === "stay" ? <>
        <div className="cal-two">
          <label className="ui-field"><span className="ui-label">Przyjazd</span><input type="date" value={draft.day} onChange={event => event.target.value && change({ day: event.target.value, endDay: draft.endDay > event.target.value ? draft.endDay : addDays(event.target.value, 1) })} /></label>
          <label className="ui-field"><span className="ui-label">Wyjazd</span><input type="date" min={addDays(draft.day, 1)} value={draft.endDay} onChange={event => event.target.value && change({ endDay: event.target.value })} /></label>
        </div>
        <Stepper label="Liczba osób" value={draft.people} min={1} max={60} onChange={people => change({ people })} />
        {withArrival && <label className="ui-field"><span className="ui-label">Godzina przyjazdu</span><input type="time" step={900} value={draft.arrival || ""} onChange={event => change({ arrival: event.target.value || null })} /><small className="ui-hint">{draft.arrival ? "Będzie w kalendarzu i w wiadomościach do gościa." : "Gość jeszcze nie wie? Zostaw puste, przypomnimy, żeby zapytać."}</small></label>}
      </> : <>
        <div className={draft.kind === "block" && draft.minutes === null ? "cal-two" : "cal-three"}>
          <label className="ui-field"><span className="ui-label">{draft.kind === "block" && draft.minutes === null ? "Od dnia" : "Dzień"}</span><input type="date" value={draft.day} onChange={event => event.target.value && change({ day: event.target.value, endDay: draft.endDay > event.target.value ? draft.endDay : event.target.value })} /></label>
          {draft.kind === "block" && draft.minutes === null ? <label className="ui-field"><span className="ui-label">Do dnia (włącznie)</span><input type="date" min={draft.day} value={draft.endDay} onChange={event => event.target.value && change({ endDay: event.target.value })} /></label>
            : <><label className="ui-field"><span className="ui-label">Godzina</span><input type="time" step={300} value={draft.minutes === null ? "" : minutesInput(draft.minutes)} onChange={event => change({ minutes: parseTime(event.target.value) })} /></label>
              <label className="ui-field"><span className="ui-label">Czas</span><select value={draft.durationMin} onChange={event => change({ durationMin: Number(event.target.value) })}>{durations.map(value => <option key={value} value={value}>{durationLabel(value)}</option>)}</select></label></>}
        </div>
        {draft.kind === "block" && <Switch label="Cały dzień" checked={draft.minutes === null} onChange={whole => change({ minutes: whole ? null : 720, durationMin: 60, endDay: draft.day })} />}
        {draft.kind === "visit" && holidayName(draft.day) && <p className="ui-hint">{formatDay(draft.day, "date")} to święto: {holidayName(draft.day)}.</p>}
        {free && free.length > 0 && <div className="cal-free" role="group" aria-label="Wolne godziny tego dnia"><span>Wolne</span>{free.map(slot => <button key={slot.start} type="button" aria-pressed={minutesLabel(draft.minutes ?? -1) === slot.label} onClick={() => change({ minutes: parseTime(slot.label) })}>{slot.label}</button>)}</div>}
        {free && free.length === 0 && !holidayName(draft.day) && <p className="ui-hint">Na wizytę {durationLabel(draft.durationMin)} nie ma już tego dnia wolnego miejsca. Termin i tak możesz zapisać.</p>}
      </>}

      {staff.length > 0 && <label className="ui-field"><span className="ui-label">{stays ? "Nocleg" : trade.staff.one}</span><select value={draft.resourceId} onChange={event => change({ resourceId: event.target.value })}>
        {draft.kind === "block" ? <option value="">Cała firma</option> : <><option value="auto">{stays ? "Pierwszy wolny" : "Kto jest wolny"}</option>{!stays && <option value="">Bez przypisania</option>}</>}
        {!stays ? staff.map(item => <option key={item.id} value={item.id}>{item.name}</option>) : roomCards(staff).flatMap(card => [
          ...(card.rooms.length > 1 && draft.kind !== "block" ? [<option key={`card-${card.id}`} value={cardChoice(card.id)}>{card.name}, pierwszy wolny (do {card.capacity} os.)</option>] : []),
          ...card.rooms.map(item => <option key={item.id} value={item.id}>{ownerName(item)} (do {item.capacity} os.)</option>),
        ])}</select></label>}

      {draft.kind !== "block" && <MoneyInput label={draft.kind === "stay" ? "Cena za pobyt" : "Cena"} hint={draft.kind === "stay" && stayTotal !== null ? `${nights} ${pluralPl(nights, ["noc", "noce", "nocy"])} po ${money(room!.price_gr!)} to ${money(stayTotal)}. Puste pole = ta kwota.` : draft.kind === "stay" && draft.resourceId === "auto" && staff.some(item => item.price_gr) ? "Puste pole = stawka pokoju razy liczba nocy." : "Możesz zostawić puste."} valueGr={draft.priceGr} onChange={priceGr => change({ priceGr })} />}

      {!more ? <button type="button" className="text-button cal-more" onClick={() => setMore(true)}>Notatka, adres{draft.kind !== "stay" && !draft.id ? ", powtarzanie" : ""}</button> : <>
        {draft.kind === "visit" && <label className="ui-field"><span className="ui-label">Adres</span><input maxLength={300} autoComplete="off" placeholder="gdy jedziesz do klienta" value={draft.address} onChange={event => change({ address: event.target.value })} /></label>}
        {draft.kind === "visit" && (service?.capacity || 1) > 1 && <Stepper label="Liczba osób" value={draft.people} min={1} max={service?.capacity || 200} onChange={people => change({ people })} />}
        <label className="ui-field"><span className="ui-label">Notatka</span><textarea rows={3} maxLength={2000} placeholder="Widzisz ją tylko Ty." value={draft.note} onChange={event => change({ note: event.target.value })} /><small className="ui-hint">Nie zapisuj tu informacji o zdrowiu.</small></label>
        {!draft.clientId && draft.kind !== "block" && fields.map(field => <label key={field.key} className="ui-field"><span className="ui-label">{field.label}</span><input maxLength={300} placeholder={field.placeholder} value={draft.details[field.key] || ""} onChange={event => change({ details: { ...draft.details, [field.key]: event.target.value } })} /></label>)}
        {!draft.id && draft.kind !== "stay" && <div className="cal-two"><label className="ui-field"><span className="ui-label">Powtarzanie</span><select value={every} onChange={event => { setEvery(Number(event.target.value)); setDirty(true); }}>{REPEATS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>{every > 0 && <Stepper label="Ile razy" value={count} min={2} max={52} onChange={setCount} />}</div>}
      </>}

      {canAsk && <Switch label={`Poproś o ${d.acc}`} description={asking ? `Termin poczeka na wpłatę ${untilDay(depositDueOn({ days: rules!.deposit_days, startsAt: atWarsaw(draft.day, 720) }), today)}.` : "Bez tego rezerwacja jest od razu pewna."} checked={asking} onChange={on => { setAsking(on); setDirty(true); setError(""); }} />}
      {canAsk && asking && <MoneyInput label={`Kwota ${d.gen}`} hint="" valueGr={deposit} onChange={value => { setOwnDeposit(value); setError(""); }} />}
      {canNotify && (hasMailbox ? <Switch label={original ? "Powiadom klienta o zmianie" : asking && canAsk ? "Wyślij dane do wpłaty e-mailem" : "Wyślij potwierdzenie e-mailem"} description={`Na adres ${email}`} checked={notify} onChange={setNotify} />
        : <p className="ui-hint">Żeby klient dostał {asking && canAsk ? "dane do wpłaty" : "potwierdzenie"} e-mailem, <Link href="/integrations">połącz skrzynkę</Link>.</p>)}
      <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
    </form>
  </Sheet>;
}
