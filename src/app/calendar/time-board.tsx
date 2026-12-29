"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { boardRange, columnMin } from "@/lib/booking/layout.mjs";
import { columnItems, columnWindow, type BoardColumn, type BoardItem } from "@/lib/booking/board";
import { holidayName } from "@/lib/booking/holidays.mjs";
import { atWarsaw, dayKey, formatTime, minutesLabel, minutesOfDay, parseTime } from "@/lib/booking/time.mjs";
import { visitLabel, visitTone } from "@/lib/booking/view";
import { skyGradient, sunTimes } from "@/lib/ui/sky.mjs";
import type { BookingConfig, Visit } from "@/lib/booking/types";
import type { TradeWords } from "@/lib/trades/presets.mjs";
import type { Busy } from "@/app/calendar/use-visits";

export type MoveTarget = { day: string; minutes: number; resourceId: string | null | undefined };
type Props = {
  columns: BoardColumn[]; visits: Visit[]; busy: Busy[]; config: BookingConfig; words: TradeWords; now: Date; canManage: boolean; compact?: boolean; showSun?: boolean;
  onOpen: (visit: Visit) => void; onGroup: (item: BoardItem) => void; onSlot: (target: MoveTarget) => void; onMove: (visit: Visit, target: MoveTarget) => void; onDay?: (day: string) => void;
};
type Drag = { id: string; key: string; minutes: number; length: number };

const css = (values: Record<string, string | number>) => values as CSSProperties;

/** Siatka godzin: kolumny to osoby jednego dnia albo dni tygodnia. Wizytę można przeciągnąć myszą na inną godzinę lub osobę. */
export default function TimeBoard({ columns, visits, busy, config, words, now, canManage, compact = false, showSun = false, onOpen, onGroup, onSlot, onMove, onDay }: Props) {
  const body = useRef<HTMLDivElement>(null), dragged = useRef(false), origin = useRef<{ x: number; y: number; from: number } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null), [hover, setHover] = useState<{ key: string; minutes: number } | null>(null);
  const step = Math.max(5, Math.min(30, config.settings?.slot_step_min || 30)), today = dayKey(now), minute = minutesOfDay(now);
  const cells = useMemo(() => columns.map(column => ({ column, window: columnWindow(column, config), holiday: holidayName(column.day), ...columnItems(column, visits, config) })), [columns, visits, config]);
  const range = useMemo(() => boardRange(cells.map(cell => cell.window), cells.flatMap(cell => cell.timed)), [cells]);
  const hours = Array.from({ length: (range.to - range.from) / 60 + 1 }, (_, index) => range.from + index * 60), place = (minutes: number) => `calc(${(minutes - range.from) / 60} * var(--hour))`;
  // W tygodniu dzień z kilkoma wizytami o tej samej godzinie jest szerszy, a reszta siatki przewija się w bok.
  const widths = cells.map(cell => `max(var(--col-min), ${compact ? columnMin(cell.timed) : 0}px)`), todayIndex = columns.findIndex(column => column.day === today);
  const pause = [parseTime(config.settings?.break_start), parseTime(config.settings?.break_end)] as const, sun = sunTimes(columns[Math.floor(columns.length / 2)]?.day || today);
  const inside = (minutes: number) => minutes >= range.from && minutes <= range.to, showNow = columns.some(column => column.day === today) && inside(minute);

  // Siatka przewija się w środku karty, więc na wejściu ustawiamy ją na teraz, a nie na otwarcie firmy.
  const start = useRef({ showNow, part: (minute - range.from) / (range.to - range.from) });
  useEffect(() => {
    const view = body.current?.closest<HTMLElement>(".cal-scroll");
    if (view && start.current.showNow && view.scrollHeight > view.clientHeight + 40) view.scrollTop = Math.max(0, start.current.part * view.scrollHeight - view.clientHeight / 3);
  }, []);
  // Gdy tydzień nie mieści się na szerokość, zaczynamy od dzisiaj, a nie od poniedziałku. Wizyty mogą doczytać się później, więc czekamy na pierwszy taki układ.
  const aligned = useRef(false), layout = widths.join(" ");
  useEffect(() => {
    const view = body.current?.closest<HTMLElement>(".cal-scroll"), column = body.current?.querySelectorAll<HTMLElement>("[data-column]")[todayIndex], first = body.current?.querySelector<HTMLElement>("[data-column]");
    if (aligned.current || !compact || !view || !column || !first || view.scrollWidth <= view.clientWidth + 1) return;
    aligned.current = true;
    view.scrollLeft = column.offsetLeft - first.offsetLeft;
  }, [compact, layout, todayIndex]);

  const pointAt = (event: { clientX: number; clientY: number }, offset = 0) => {
    const nodes = [...(body.current?.querySelectorAll<HTMLElement>("[data-column]") || [])], node = nodes.find(item => { const box = item.getBoundingClientRect(); return event.clientX >= box.left && event.clientX < box.right; });
    if (!node) return null;
    const box = node.getBoundingClientRect(), minutes = range.from + ((event.clientY - box.top) / box.height) * (range.to - range.from) - offset;
    return { key: node.dataset.column!, minutes };
  };
  const snap = (minutes: number, length = step) => Math.max(range.from, Math.min(range.to - Math.min(length, 60), Math.round(minutes / step) * step));

  const startDrag = (event: ReactPointerEvent<HTMLButtonElement>, item: BoardItem) => {
    dragged.current = false;
    if (!canManage || !item.visit || item.visit.kind === "block" || event.button !== 0 || event.pointerType === "touch") return;
    const at = pointAt(event);
    if (at) origin.current = { x: event.clientX, y: event.clientY, from: at.minutes - item.from };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveDrag = (event: ReactPointerEvent<HTMLButtonElement>, item: BoardItem) => {
    if (!origin.current || !item.visit) return;
    if (!drag && Math.hypot(event.clientX - origin.current.x, event.clientY - origin.current.y) < 6) return;
    dragged.current = true;
    const at = pointAt(event, origin.current.from);
    if (at) setDrag({ id: item.visit.id, key: at.key, minutes: snap(at.minutes, item.to - item.from), length: item.to - item.from });
  };
  const endDrag = (item: BoardItem, columnKey: string) => {
    origin.current = null;
    if (!drag || !item.visit) return setDrag(null);
    const target = columns.find(column => column.key === drag.key);
    if (target && (drag.minutes !== item.from || drag.key !== columnKey)) onMove(item.visit, { day: target.day, minutes: drag.minutes, resourceId: target.resourceId });
    setDrag(null);
  };

  const sky = columns[Math.floor(columns.length / 2)]?.day || today, solo = columns.length === 1 && !columns[0].resourceId && !cells[0].holiday && Boolean(cells[0].window);
  return <div className={`cal-board ${compact ? "is-compact" : ""} ${drag ? "is-dragging" : ""} ${columns.length > 7 ? "is-wide" : ""}`} style={css({ "--tracks": widths.map(width => `minmax(${width}, 1fr)`).join(" "), "--board-min": `calc(var(--gutter) + ${widths.join(" + ")})` })}>
    <div className="cal-board-scroll">
      {!solo && <div className="cal-board-head">
        <span className="cal-corner" />
        {cells.map(({ column, holiday, window }) => {
          const content = <><strong>{column.title}</strong>{(holiday || column.sub || !window) && <small>{holiday || (window ? column.sub : "wolne")}</small>}</>;
          return onDay ? <button key={column.key} type="button" className={`cal-col-head ${column.day === today ? "is-today" : ""} ${window ? "" : "is-off"}`} onClick={() => onDay(column.day)}>{content}</button>
            : <div key={column.key} className={`cal-col-head ${window ? "" : "is-off"}`}>{content}</div>;
        })}
      </div>}
      {cells.some(cell => cell.wholeDay.length > 0) && <div className="cal-allday">
        <span className="cal-corner" />
        {cells.map(({ column, wholeDay }) => <div key={column.key}>{wholeDay.map(item => <button key={item.key} type="button" onClick={() => item.visit && onOpen(item.visit)}>{item.visit?.title || "Wolne"}</button>)}</div>)}
      </div>}
      <div className="cal-board-body" ref={body} style={css({ height: place(range.to) })}>
        <div className="cal-gutter">
          <i className="cal-sky" style={{ background: skyGradient(sky, { ...range, direction: "to bottom" }) }} />
          {hours.map(at => (!showNow || Math.abs(at - minute) > 17) && <span key={at} style={{ top: place(at) }}>{minutesLabel(at)}</span>)}
          {showSun && inside(sun.sunset) && <span className="cal-sun" style={{ top: place(sun.sunset) }} title="Zachód słońca">zachód {minutesLabel(sun.sunset)}</span>}
          {showNow && <b style={{ top: place(minute) }}>{minutesLabel(minute)}</b>}
        </div>
        {cells.map(({ column, window, timed, wholeDay }) => {
          const off = window && !wholeDay.length ? [[range.from, window.from], [window.to, range.to]].filter(([from, to]) => to > from) : [[range.from, range.to]];
          const dayStart = atWarsaw(column.day).getTime(), google = busy.map(item => [Math.max(range.from, (Date.parse(item.start) - dayStart) / 60000), Math.min(range.to, (Date.parse(item.end) - dayStart) / 60000)]).filter(([from, to]) => to > from);
          return <div key={column.key} data-column={column.key} className={`cal-col ${column.day === today ? "is-today" : ""}`}
            onMouseMove={event => { if (!canManage || drag || (event.target as HTMLElement).closest(".cal-item")) return setHover(null); const at = pointAt(event); if (at) { const minutes = Math.max(range.from, Math.min(range.to - step, Math.floor(at.minutes / step) * step)); setHover(current => current?.key === at.key && current.minutes === minutes ? current : { key: at.key, minutes }); } }}
            onMouseLeave={() => setHover(null)}
            onClick={event => { if (!canManage || (event.target as HTMLElement).closest(".cal-item")) return; const at = pointAt(event); if (at) onSlot({ day: column.day, minutes: Math.max(range.from, Math.min(range.to - step, Math.floor(at.minutes / step) * step)), resourceId: column.resourceId }); }}>
            {off.map(([from, to]) => <i key={from} className="cal-off" style={{ top: place(from), height: `calc(${(to - from) / 60} * var(--hour))` }} />)}
            {window && pause[0] !== null && pause[1] !== null && inside(pause[0]) && <i className="cal-off is-break" style={{ top: place(pause[0]), height: `calc(${(pause[1] - pause[0]) / 60} * var(--hour))` }}><span>przerwa</span></i>}
            {google.map(([from, to]) => <i key={`g${from}`} className="cal-off is-google" style={{ top: place(from), height: `calc(${(to - from) / 60} * var(--hour))` }}><span>zajęte w Google</span></i>)}
            {hover?.key === column.key && !drag && <i className="cal-hover" style={{ top: place(hover.minutes), height: `calc(${step / 60} * var(--hour))` }}>{minutesLabel(hover.minutes)}</i>}
            {column.day === today && inside(minute) && <i className="cal-now" style={{ top: place(minute) }} />}
            {timed.map(item => <Item key={item.key} item={item} config={config} words={words} place={place} range={range} compact={compact} ghosted={Boolean(drag && item.visit?.id === drag.id)} past={dayStart + item.to * 60000 < now.getTime()} done={column.day === today && minute > item.from && minute < item.to ? (minute - item.from) / (item.to - item.from) : 0}
              onClick={() => { if (dragged.current) return; if (item.visit) onOpen(item.visit); else onGroup(item); }}
              onPointerDown={event => startDrag(event, item)} onPointerMove={event => moveDrag(event, item)} onPointerUp={() => endDrag(item, column.key)} onPointerCancel={() => { origin.current = null; setDrag(null); }} />)}
            {drag?.key === column.key && <i className="cal-ghost" style={{ top: place(drag.minutes), height: `calc(${drag.length / 60} * var(--hour))` }}>{minutesLabel(drag.minutes)}–{minutesLabel(Math.min(1440, drag.minutes + drag.length))}</i>}
          </div>;
        })}
      </div>
    </div>
  </div>;
}

/** `done` mówi, jaka część trwającej wizyty już minęła. */
function Item({ item, config, words, place, range, compact, ghosted, past, done, ...events }: {
  item: BoardItem & { lane: number; lanes: number }; config: BookingConfig; words: TradeWords; place: (minutes: number) => string; range: { from: number; to: number }; compact: boolean; ghosted: boolean; past: boolean; done: number;
  onClick: () => void; onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void; onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => void; onPointerUp: () => void; onPointerCancel: () => void;
}) {
  const { visit, group } = item, length = Math.min(item.to, range.to) - Math.max(item.from, range.from), service = group?.service, tone = visit ? visitTone(visit, config) : service!.tone;
  const time = visit ? formatTime(visit.startsAt) : minutesLabel(item.from), person = visit?.resourceId ? config.resources.find(resource => resource.id === visit.resourceId)?.name : "";
  const title = visit ? visit.kind === "block" ? visit.title || "Wolne" : visit.who || visit.title || "Bez nazwiska" : service!.name, detail = visit ? visit.kind === "block" ? "" : visit.who ? visit.title : "" : `${group!.taken}/${service!.capacity} zapisanych`;
  const state = visit ? visit.status : group!.visits.length ? "booked" : "empty", label = visit && visit.kind !== "block" ? visitLabel(visit, words) : "";
  const name = [time, title, detail, label].filter(Boolean).join(", ");
  return <button type="button" className={`cal-item is-${state} ${visit?.kind === "block" ? "is-block" : ""} ${group ? "is-group" : ""} ${length < 40 ? "is-short" : length < 56 ? "is-mid" : length < 75 ? "is-hour" : ""} ${compact && item.lanes > 1 ? "is-narrow" : ""} ${ghosted ? "is-ghosted" : ""} ${past ? "is-past" : ""} ${done && visit?.kind !== "block" ? "is-running" : ""}`}
    style={css({ top: place(Math.max(item.from, range.from)), height: `calc(${length / 60} * var(--hour) - 2px)`, left: `calc(${(item.lane / item.lanes) * 100}% + 2px)`, width: `calc(${100 / item.lanes}% - 5px)`, "--done": `${Math.round(done * 100)}%`, "--tone": tone === null ? "var(--ink-3)" : `var(--tone-${tone})` })}
    aria-label={name} title={compact ? name : undefined} {...events}>
    <span className="cal-item-time">{time}{visit?.attention && <em aria-hidden="true" />}</span>
    <strong>{title}</strong>
    {detail && <span className="cal-item-detail">{detail}</span>}
    {person && compact && <span className="cal-item-detail">{person}</span>}
    {visit?.address && !compact && <span className="cal-item-detail">{visit.address}</span>}
  </button>;
}
