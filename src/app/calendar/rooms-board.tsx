"use client";

import type { CSSProperties } from "react";
import { staySpan } from "@/lib/booking/layout.mjs";
import { holidayName } from "@/lib/booking/holidays.mjs";
import { addDays, dayKey, formatDay, weekdayOf, WEEKDAY_SHORT } from "@/lib/booking/time.mjs";
import { roomTag } from "@/lib/booking/rooms.mjs";
import { ownerName, visitLabel } from "@/lib/booking/view";
import type { BookingConfig, BookingResource, Visit } from "@/lib/booking/types";
import type { TradeWords } from "@/lib/trades/presets.mjs";

const css = (values: Record<string, string | number>) => values as CSSProperties;
/** Jedna doba to za mało miejsca na nazwisko, wystarczą inicjały. Całość jest w dymku i po kliknięciu. */
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();

/** Grafik noclegów: wiersze to pokoje i domki, kolumny to dni. Pasek biegnie od popołudnia przyjazdu do rana wyjazdu. */
export default function RoomsBoard({ from, days, visits, config, words, now, canManage, onOpen, onSlot }: {
  from: string; days: number; visits: Visit[]; config: BookingConfig; words: TradeWords; now: Date; canManage: boolean; onOpen: (visit: Visit) => void; onSlot: (target: { day: string; resourceId: string | null }) => void;
}) {
  const list = Array.from({ length: days }, (_, index) => addDays(from, index)), today = dayKey(now), rooms = config.resources.filter(item => item.is_active && item.kind === "room");
  const shown = visits.filter(visit => visit.status !== "cancelled" && (visit.kind === "stay" || visit.kind === "block")), loose = shown.some(visit => visit.kind === "stay" && !visit.resourceId);
  const rows: Array<{ id: string | null; room: BookingResource | null; name: string }> = [...rooms.map(room => ({ id: room.id, room, name: ownerName(room) })), ...(loose || !rooms.length ? [{ id: null, room: null, name: rooms.length ? "Bez przydziału" : "Noclegi" }] : [])];
  return <div className="cal-rooms" style={css({ "--days": days })}>
    <div className="cal-rooms-scroll">
      <div className="cal-rooms-head"><span />{list.map(day => <div key={day} className={`${day === today ? "is-today" : ""} ${weekdayOf(day) > 5 || holidayName(day) ? "is-weekend" : ""}`} title={holidayName(day) || undefined}><small>{WEEKDAY_SHORT[weekdayOf(day) - 1]}</small><strong>{+day.slice(8)}</strong>{day.endsWith("-01") && <em>{formatDay(day).replace(/^.*?\d+\s/, "")}</em>}</div>)}</div>
      {rows.map(row => <div key={row.id || "none"} className="cal-rooms-row">
        <div className="cal-rooms-name"><strong>{roomTag(row.room?.room_number) || row.name}</strong>{row.room && <small>{row.room.room_number ? row.room.name : `do ${row.room.capacity} os.`}</small>}</div>
        <div className="cal-rooms-track">
          {list.map(day => <button key={day} type="button" className={`cal-rooms-cell ${day === today ? "is-today" : ""} ${weekdayOf(day) > 5 ? "is-weekend" : ""}`} disabled={!canManage} aria-label={`${row.name}, ${formatDay(day)}: dodaj ${words.acc}`} onClick={() => onSlot({ day, resourceId: row.id })} />)}
          {shown.filter(visit => visit.kind === "block" ? !visit.resourceId || visit.resourceId === row.id : visit.resourceId === row.id).map(visit => {
            const span = staySpan(visit, from, days);
            if (!span) return null;
            const block = visit.kind === "block", left = block ? Math.max(0, span.from) : span.from + 0.5, right = block ? span.to + (span.endsAfter ? 0.5 : 1) : span.to + 0.5, size = right - left, name = block ? visit.title || "Wolne" : visit.who || "Gość";
            const facts = block ? "" : [visit.arrival && !span.startsBefore ? visit.arrival : "", visit.people ? `${visit.people} os.` : ""].filter(Boolean).join(", ");
            return <button key={visit.id} type="button" className={`cal-stay is-${visit.status} ${block ? "is-block" : ""} ${visit.endsAt < now.toISOString() ? "is-past" : ""} ${size > 1 ? "" : "is-short"} ${!block && span.startsBefore ? "is-ongoing" : ""}`} title={size > 1 ? undefined : [name, facts].filter(Boolean).join(", ")} onClick={() => onOpen(visit)}
              style={css({ left: `calc(${left} * var(--day-w) + 2px)`, width: `calc(${Math.max(0.5, size)} * var(--day-w) - 4px)`, "--tone": block || !row.room ? "var(--ink-3)" : `var(--tone-${row.room.tone})` })}
              aria-label={`${visit.who || visit.title}, ${formatDay(dayKey(visit.startsAt), "short")} – ${formatDay(dayKey(visit.endsAt), "short")}${visit.arrival ? `, przyjazd około ${visit.arrival}` : ""}, ${block ? "blokada" : visitLabel(visit, words)}`}>
              {size > 1 ? <span className="cal-stay-text"><strong>{name}</strong>{facts && <small>{facts}</small>}</span> : size === 1 && <strong>{initials(name)}</strong>}{visit.attention && <em aria-hidden="true" />}
            </button>;
          })}
        </div>
      </div>)}
    </div>
    {canManage && rooms.length > 0 && !shown.some(visit => staySpan(visit, from, days)) && <p className="cal-rooms-hint">Kliknij puste pole przy pokoju, żeby dodać {words.acc}.</p>}
  </div>;
}
