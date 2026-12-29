"use client";

import { useState } from "react";
import AppIcon from "@/app/app-icon";
import { Switch } from "@/app/ui";
import { api, errorText } from "@/app/calendar/api";
import { CopyButton } from "@/app/calendar/composer";
import { HoursEditor, hoursPayload } from "@/app/calendar/fields";
import { askServices, picked, RoomList, roomRows, ServiceList, serviceRows, setupBody, StaffList, TradePicker, type StaffRow } from "@/app/calendar/setup-lists";
import { tradeByKey, tradeForIndustry } from "@/lib/trades/presets.mjs";
import type { BookingConfig } from "@/lib/booking/types";

/** Pierwsze uruchomienie: branża, usługi, ludzie i godziny. Trzy ekrany i kalendarz działa. */
export default function SetupWizard({ config, onDone }: { config: BookingConfig; onDone: (config: BookingConfig, addFirst: boolean) => void }) {
  const suggested = tradeForIndustry(config.business.industry).key;
  const [step, setStep] = useState(1), [key, setKey] = useState(suggested), [saving, setSaving] = useState(false), [error, setError] = useState(""), [ready, setReady] = useState<BookingConfig | null>(null);
  const [items, setItems] = useState(() => serviceRows(suggested)), [rooms, setRooms] = useState(() => roomRows(suggested)), [staff, setStaff] = useState<StaffRow[]>([]), [online, setOnline] = useState(true), [remind, setRemind] = useState(true);
  const [hours, setHours] = useState(config.hours);
  const trade = tradeByKey(key), stays = trade.mode === "stays";

  const choose = (value: string) => { setKey(value); setItems(serviceRows(value)); setRooms(roomRows(value)); setStaff([]); };
  const finish = async () => {
    setSaving(true); setError("");
    try {
      await api("POST", "/api/booking", setupBody({ trade, online, services: items, rooms, staff }));
      if (!stays) await api("POST", "/api/booking", { action: "hours", hours: hoursPayload(hours) });
      const { config: next } = await api<{ config: BookingConfig }>("POST", "/api/booking", { action: "settings", settings: { remind_day: remind } });
      setReady(next);
    } catch (caught) { setError(errorText(caught)); }
    finally { setSaving(false); }
  };

  if (ready) return <section className="cal-setup is-ready">
    <span className="cal-setup-mark"><AppIcon name="calendar-tick" size={26} /></span>
    <h2>Kalendarz działa</h2>
    {online && ready.bookingUrl ? <><p>Wyślij ten link klientom albo wklej go w opis na Facebooku. Sami wybiorą wolny termin.</p><p className="cal-setup-url">{ready.bookingUrl.replace(/^https?:\/\//, "")}</p></> : <p>Możesz już zapisywać {trade.words.few}. Rezerwacje online włączysz, kiedy zechcesz.</p>}
    <div className="cal-send">{online && ready.bookingUrl && <CopyButton text={ready.bookingUrl} label="Kopiuj link" className="primary-button" />}<button type="button" className={online ? "secondary-button" : "primary-button"} onClick={() => onDone(ready, true)}>Dodaj {trade.words.acc}</button>{online && ready.bookingUrl && <a className="secondary-button" href={ready.bookingUrl} target="_blank" rel="noopener noreferrer">Zobacz stronę</a>}<button type="button" className="text-button" onClick={() => onDone(ready, false)}>Przejdź do kalendarza</button></div>
  </section>;

  return <section className="cal-setup">
    <header><p aria-live="polite">Krok {step} z 3</p><div className="cal-setup-bar" aria-hidden="true"><i style={{ width: `${(step / 3) * 100}%` }} /></div></header>
    {step === 1 && <>
      <h2>Czym się zajmujesz?</h2><p>Od tego zależą gotowe usługi, pytania do klienta i słowa w wiadomościach.</p>
      <TradePicker value={key} onChange={choose} />
    </>}
    {step === 2 && !stays && <>
      <h2>{askServices(trade)}</h2><p>Zaznacz swoje usługi. Czas i cenę zmienisz zawsze później, cena może zostać pusta.</p>
      <ServiceList rows={items} onChange={setItems} />
    </>}
    {step === 2 && stays && <>
      <h2>Co wynajmujesz?</h2><p>Dodaj pokoje i domki. Goście zobaczą tylko te, które są wolne.</p>
      <RoomList rows={rooms} onChange={setRooms} />
    </>}
    {step === 3 && <>
      <h2>{stays ? "Ostatnia rzecz" : trade.staff.kind === "station" ? `${trade.staff.many} i godziny` : "Kto i kiedy pracuje?"}</h2>
      {!stays && <>
        <StaffList trade={trade} value={staff} onChange={setStaff} />
        <div className="ui-field"><span className="ui-label">Godziny pracy</span><HoursEditor value={hours} onChange={setHours} /></div>
      </>}
      <Switch label="Rezerwacje online" description="Klienci sami wybierają wolny termin na Twojej stronie." checked={online} onChange={setOnline} />
      <Switch label="Przypomnienia dla klientów" description="Dzień wcześniej e-mailem. Kto nie ma e-maila, dostanie od Ciebie gotowy SMS." checked={remind} onChange={setRemind} />
    </>}
    {error && <p className="form-message error" role="alert">{error}</p>}
    <footer>{step > 1 && <button type="button" className="secondary-button" onClick={() => setStep(step - 1)}>Wstecz</button>}{step < 3 ? <button type="button" className="primary-button" disabled={step === 2 && !(stays ? picked(rooms) : picked(items)).length} onClick={() => { setStep(step + 1); window.scrollTo({ top: 0 }); }}>Dalej</button> : <button type="button" className="primary-button" disabled={saving} onClick={() => void finish()}>{saving ? "Ustawiam…" : "Uruchom kalendarz"}</button>}</footer>
  </section>;
}
