"use client";

import { useState } from "react";
import Glyph from "@/app/booking/glyph";
import type { FreeDays } from "@/app/booking/use-free-days";
import { addDays, formatDay, minutesOfDay, relativeDay, weekdayOf, weekStart, WEEKDAY_SHORT } from "@/lib/booking/time.mjs";
import { skyColor } from "@/lib/ui/sky.mjs";
import type { PublicSlot } from "@/lib/booking/public-page";

export type Moment = { day: string; minutes: number };
const PARTS: Array<[string, (minutes: number) => boolean]> = [["Rano", at => at < 720], ["Po południu", at => at >= 720 && at < 1020], ["Wieczorem", at => at >= 1020]];
const count = (value: number) => value === 1 ? "1 wolna godzina" : value > 1 && value % 10 >= 2 && value % 10 <= 4 && (value % 100 < 12 || value % 100 > 14) ? `${value} wolne godziny` : `${value} wolnych godzin`;
const placesLeft = (left: number) => left === 1 ? "1 miejsce" : left < 5 ? `${left} miejsca` : `${left} miejsc`;

/** Wybór dnia i godziny. Każda godzina ma kolor nieba o tej porze, więc rano i wieczór widać od razu. */
export default function WhenVisit({ free, today, value, group = false, onPick, onPreview }: {
  free: FreeDays; today: string; value: PublicSlot | null; group?: boolean; onPick: (day: string, slot: PublicSlot) => void; onPreview: (moment: Moment | null) => void;
}) {
  const [chosen, setChosen] = useState<{ week: string; day: string } | null>(null), first = free.days.find(item => item.slots.length);
  const week = chosen?.week ?? weekStart(first?.day || today), day = chosen?.day ?? first?.day ?? "", slotsOf = (key: string) => free.days.find(item => item.day === key)?.slots || [];
  const show = (nextWeek: string) => {
    const inside = Array.from({ length: 7 }, (_, index) => addDays(nextWeek, index));
    setChosen({ week: nextWeek, day: inside.find(key => slotsOf(key).length) || "" });
    if (free.loadedTo && addDays(nextWeek, 13) > free.loadedTo) void free.more();
  };

  if (free.state === "loading") return <div className="book-wait" role="status"><span className="ui-spinner" aria-hidden="true" /> Szukam wolnych terminów…</div>;
  if (free.state === "error") return <div className="book-none"><p>Nie udało się pobrać wolnych terminów.</p><button type="button" className="secondary-button" onClick={free.reload}>Spróbuj ponownie</button></div>;
  if (!first) return <div className="book-none"><p>W najbliższym czasie nie ma wolnych terminów. Zadzwoń, może uda się coś znaleźć.</p></div>;

  const slots = slotsOf(day), end = addDays(week, 6), waiting = !slots.length && day === "" && addDays(week, 6) > free.loadedTo && free.loadedTo < free.lastDay, next = free.days.find(item => item.day > end && item.slots.length) || free.days.find(item => item.slots.length);
  return <div className="book-when">
    {!value && <button type="button" className="book-first" onClick={() => { setChosen({ week: weekStart(first.day), day: first.day }); onPick(first.day, first.slots[0]); }} onMouseEnter={() => onPreview({ day: first.day, minutes: minutesOfDay(first.slots[0].start) })} onMouseLeave={() => onPreview(null)}>
      <span>Najbliższy wolny termin</span><strong>{relativeDay(first.day, today)}, {first.slots[0].label}</strong></button>}
    <div className="book-week">
      <button type="button" className="book-turn" aria-label="Poprzedni tydzień" disabled={week <= weekStart(today)} onClick={() => show(addDays(week, -7))}><Glyph name="left" /></button>
      <span aria-live="polite">{week.slice(0, 7) === end.slice(0, 7) ? `${Number(week.slice(8))}–${formatDay(end, "date")}` : `${formatDay(week, "date")} – ${formatDay(end, "date")}`}</span>
      <button type="button" className="book-turn" aria-label="Następny tydzień" disabled={addDays(week, 7) > free.lastDay} onClick={() => show(addDays(week, 7))}><Glyph name="right" /></button>
    </div>
    <div className="book-days">{Array.from({ length: 7 }, (_, index) => addDays(week, index)).map(key => {
      const open = slotsOf(key).length;
      return <button key={key} type="button" className={`book-day ${key === day ? "is-on" : ""} ${key === today ? "is-today" : ""}`} disabled={!open} aria-pressed={key === day} aria-label={`${formatDay(key)}, ${open ? count(open) : "brak wolnych godzin"}`} onClick={() => setChosen({ week, day: key })}>
        <span>{WEEKDAY_SHORT[weekdayOf(key) - 1]}</span><strong>{Number(key.slice(8))}</strong><i aria-hidden="true" /></button>;
    })}</div>
    {slots.length ? <div className="book-hours">{PARTS.map(([name, inside]) => {
      const part = slots.filter(slot => inside(minutesOfDay(slot.start)));
      return part.length > 0 && <div key={name} role="group" aria-label={name}><h4>{name}</h4><div>{part.map(slot => {
        const minutes = minutesOfDay(slot.start);
        return <button key={slot.start} type="button" className={`book-hour ${value?.start === slot.start ? "is-on" : ""}`} aria-pressed={value?.start === slot.start} style={{ ["--hour" as string]: skyColor(day, minutes) }}
          onClick={() => onPick(day, slot)} onMouseEnter={() => onPreview({ day, minutes })} onMouseLeave={() => onPreview(null)} onFocus={() => onPreview({ day, minutes })} onBlur={() => onPreview(null)}>{slot.label}{group && <small>{placesLeft(slot.left)}</small>}</button>;
      })}</div></div>;
    })}</div> : waiting ? <div className="book-wait" role="status"><span className="ui-spinner" aria-hidden="true" /> Szukam wolnych terminów…</div>
      : <div className="book-none"><p>W tym tygodniu nie ma wolnych godzin.</p>{next && <button type="button" className="secondary-button" onClick={() => setChosen({ week: weekStart(next.day), day: next.day })}>Pokaż najbliższy: {relativeDay(next.day, today)}</button>}</div>}
  </div>;
}
