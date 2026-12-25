"use client";

import { useEffect, useState } from "react";
import AppIcon from "@/app/app-icon";
import { canChangeArrival } from "@/lib/booking/arrival.mjs";
import { waitsForDeposit } from "@/lib/booking/deposit.mjs";
import type { BookingConfig, Visit } from "@/lib/booking/types";

/** Godzina przyjazdu na karcie pobytu: wpisz to, co gość powiedział przez telefon, i jednym kliknięciem potwierdź mu to e-mailem albo SMS-em. */
export default function ArrivalPanel({ visit, config, now, saving, onSave, onEmail, onWrite }: { visit: Visit; config: BookingConfig; now: Date; saving: string; onSave: (time: string | null) => void; onEmail: () => void; onWrite: () => void }) {
  const [time, setTime] = useState(visit.arrival || ""), changed = time !== (visit.arrival || ""), busy = Boolean(saving);
  useEffect(() => setTime(visit.arrival || ""), [visit.arrival]);
  const upcoming = canChangeArrival(visit, { ask_arrival: true }, now) && (visit.status !== "pending" || waitsForDeposit(visit)), mail = Boolean(visit.email) && config.mailboxes.length > 0;
  return <form className={`cal-arrival ${visit.arrival || !upcoming ? "" : "is-missing"}`} onSubmit={event => { event.preventDefault(); if (changed) onSave(time || null); }}>
    <label><span>Godzina przyjazdu</span><input type="time" step={900} value={time} onChange={event => setTime(event.target.value)} /></label>
    {changed ? <button type="submit" className="primary-button" disabled={busy}>{saving === "arrival" ? "Zapisuję…" : "Zapisz"}</button>
      : upcoming && (visit.arrival ? <>
        {mail && <button type="button" className="secondary-button" disabled={busy} onClick={onEmail}><AppIcon name="sms" size={16} /><span>{saving === "arrival_email" ? "Wysyłam…" : "Potwierdź e-mailem"}</span></button>}
        {visit.phone && <button type="button" className={mail ? "text-button" : "secondary-button"} onClick={onWrite}><span>Potwierdź SMS-em</span></button>}
      </> : visit.phone ? <button type="button" className="secondary-button" onClick={onWrite}><span>Zapytaj SMS-em</span></button> : null)}
  </form>;
}
