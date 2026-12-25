"use client";

import { useEffect, useId, useState, type ReactNode } from "react";

export type VisitArrival = { time: string; /** Godziny do wyboru; puste = zmiana tylko przez telefon. */ times: string[]; /** Dzień przyjazdu jeszcze trwa albo dopiero będzie. */ open: boolean };

/** Godzina przyjazdu na stronie rezerwacji. Gość zmienia ją jednym wyborem, a obok ma numer na sytuacje w drodze. */
export default function ArrivalBox({ arrival, busy, phone, onSave }: { arrival: VisitArrival; busy: boolean; phone: ReactNode; onSave: (time: string) => void }) {
  const id = useId(), [open, setOpen] = useState(!arrival.time), [time, setTime] = useState(""), changing = open && arrival.times.length > 0;
  useEffect(() => { setOpen(!arrival.time); setTime(""); }, [arrival.time]);
  return <div className="book-arrival">
    {arrival.time && <div className="book-arrival-time"><p>Przyjazd około <strong>{arrival.time}</strong></p>{!changing && arrival.times.length > 0 && <button type="button" className="secondary-button" aria-label="Zmień godzinę przyjazdu" onClick={() => setOpen(true)}>Zmień</button>}</div>}
    {changing && <form onSubmit={event => { event.preventDefault(); if (time) onSave(time); }}>
      <div className="ui-field"><label className="ui-label" htmlFor={id}>{arrival.time ? "O której teraz będziesz?" : "O której przyjedziesz?"}</label>
        <select id={id} value={time} onChange={event => setTime(event.target.value)}><option value="">Wybierz godzinę</option>{arrival.times.filter(item => item !== arrival.time).map(item => <option key={item} value={item}>około {item}</option>)}</select></div>
      <button type="submit" className="primary-button" disabled={busy || !time}>{busy ? "Zapisuję…" : "Zapisz godzinę"}</button>
      {arrival.time && <button type="button" className="text-button" onClick={() => { setOpen(false); setTime(""); }}>Zostaw {arrival.time}</button>}
    </form>}
    <p className="ui-hint">{arrival.times.length ? "Coś zmieni się w drodze? " : "Będziesz o innej porze? "}{phone}</p>
  </div>;
}
