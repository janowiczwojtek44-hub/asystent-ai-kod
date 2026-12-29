"use client";

import type { CSSProperties } from "react";
import AppIcon from "@/app/app-icon";
import { dayLoad } from "@/lib/booking/board";
import { holidayName } from "@/lib/booking/holidays.mjs";
import { addDays, dayKey, daysBetween, durationLabel, formatDay, formatTime, relativeDay, weekdayOf, WEEKDAY_SHORT } from "@/lib/booking/time.mjs";
import { money } from "@/lib/booking/messages.mjs";
import { byArrival } from "@/lib/booking/arrival.mjs";
import { resourceName, visitLabel, visitMark, visitTitle, visitTone } from "@/lib/booking/view";
import { pluralPl } from "@/lib/plural-pl.mjs";
import type { BookingConfig, Visit } from "@/lib/booking/types";
import type { TradeWords } from "@/lib/trades/presets.mjs";

const css = (values: Record<string, string | number>) => values as CSSProperties;

/** Siedem dni tygodnia z paskiem obłożenia. Na telefonie to główna nawigacja kalendarza. */
export function WeekStrip({ days, selected, today, visits, config, words, onSelect }: { days: string[]; selected: string; today: string; visits: Visit[]; config: BookingConfig; words: TradeWords; onSelect: (day: string) => void }) {
  return <div className="cal-strip" role="group" aria-label="Dni tygodnia">
    {days.map(day => {
      const { count, load, open } = dayLoad(day, visits, config);
      return <button key={day} type="button" className={`${open ? "" : "is-off"} ${day === today ? "is-today" : ""}`} aria-pressed={day === selected} onClick={() => onSelect(day)} title={holidayName(day) || undefined}
        aria-label={`${formatDay(day)}${holidayName(day) ? `, ${holidayName(day)}` : ""}, ${count} ${pluralPl(count, [words.nom, words.few, words.many])}`}>
        <small>{WEEKDAY_SHORT[weekdayOf(day) - 1]}</small><strong>{+day.slice(8)}</strong><i style={css({ "--load": load })} />
      </button>;
    })}
  </div>;
}

/** Jeden wiersz wizyty: godzina (przy pobycie godzina przyjazdu, gdy ją znamy), kto, co, stan. Używany na liście, w wynikach i u klienta. */
export function VisitRow({ visit, config, words, now, showDay = false, onOpen }: { visit: Visit; config: BookingConfig; words: TradeWords; now: Date; showDay?: boolean; onOpen: (visit: Visit) => void }) {
  const tone = visitTone(visit, config), stay = visit.kind === "stay", minutes = Math.round((Date.parse(visit.endsAt) - Date.parse(visit.startsAt)) / 60000), nights = stay ? daysBetween(dayKey(visit.startsAt), dayKey(visit.endsAt)) : 0;
  const wholeDay = visit.kind === "block" && minutes >= 1380, person = resourceName(config.resources, visit.resourceId);
  const length = `${nights} ${pluralPl(nights, ["noc", "noce", "nocy"])}`, unknown = stay && !visit.arrival && Boolean(config.settings?.ask_arrival) && ["booked", "confirmed"].includes(visit.status) && dayKey(visit.startsAt) >= dayKey(now);
  const about = (stay ? [visitTitle(visit, config.resources) || person] : [visit.who && visit.kind !== "block" ? visit.title : "", person]).filter(item => item !== visit.who);
  return <button type="button" className={`cal-row is-${visit.status} ${Date.parse(visit.endsAt) < now.getTime() ? "is-past" : ""}`} style={css({ "--tone": tone === null ? "var(--ink-3)" : `var(--tone-${tone})` })} onClick={() => onOpen(visit)}>
    <span className="cal-row-time">{showDay && <small>{formatDay(dayKey(visit.startsAt), "short")}</small>}<strong>{stay ? visit.arrival || length : wholeDay ? "cały dzień" : formatTime(visit.startsAt)}</strong>{stay ? visit.arrival ? <small>{length}</small> : unknown && <small>godzina?</small> : !wholeDay && <small>{durationLabel(minutes)}</small>}</span>
    <span className="cal-row-text"><strong>{visit.kind === "block" ? visit.title || "Wolne" : visit.who || visit.title || "Bez nazwiska"}</strong><span>{[...about, visit.address].filter(Boolean).join(", ")}</span></span>
    {visit.kind !== "block" && <span className="cal-row-side">{visit.priceGr !== null && <b>{money(visit.priceGr)}</b>}<small className={visitMark(visit)}>{visitLabel(visit, words)}</small></span>}
  </button>;
}

/** Lista najbliższych dni. Puste dni pomijamy, żeby od razu widać było pracę. */
export function Agenda({ from, days, visits, config, words, now, onOpen, onAdd }: { from: string; days: number; visits: Visit[]; config: BookingConfig; words: TradeWords; now: Date; onOpen: (visit: Visit) => void; onAdd: (() => void) | null }) {
  const today = dayKey(now), list = Array.from({ length: days }, (_, index) => addDays(from, index)).map(day => ({ day, items: visits.filter(visit => visit.status !== "cancelled" && (visit.kind === "block" ? dayKey(visit.startsAt) <= day && dayKey(Date.parse(visit.endsAt) - 1) >= day : dayKey(visit.startsAt) === day)).sort(byArrival) })).filter(group => group.items.length);
  if (!list.length) return <div className="cal-empty"><span><AppIcon name="calendar-tick" size={22} /></span><strong>Brak {words.many} w tych dniach</strong><p>Od {formatDay(from, "date")} do {formatDay(addDays(from, days - 1), "date")} nic nie jest zapisane.</p>{onAdd && <button type="button" className="secondary-button" onClick={onAdd}>{words.fresh}</button>}</div>;
  return <div className="cal-agenda">
    {list.map(({ day, items }) => <section key={day}>
      <h3>{relativeDay(day, today) === "dziś" || relativeDay(day, today) === "jutro" ? <><b>{relativeDay(day, today)}</b> {formatDay(day)}</> : formatDay(day)}{holidayName(day) && <small>{holidayName(day)}</small>}</h3>
      <div>{items.map(visit => <VisitRow key={visit.id} visit={visit} config={config} words={words} now={now} onOpen={onOpen} />)}</div>
    </section>)}
  </div>;
}
