import type { CSSProperties } from "react";

export type AxisBar = { id: string; from: number; to: number; lane: number; tone: number | null; quiet?: boolean };
export type AxisDot = { at: number; size: 1 | 2 | 3 };
const HOURS = [0, 3, 6, 9, 12, 15, 18, 21, 24];
const x = (minutes: number) => `${Math.round((minutes / 1440) * 10000) / 100}%`;

/**
 * Doba na jednej osi: godziny pracy, wizyty i kropki tam, gdzie pracował asystent. Leży pod niebem (`SkyScene`),
 * a słońce wisi dokładnie nad znacznikiem „teraz”. To rysunek: te same dane są obok jako tekst.
 */
export default function DayAxis({ minutes, open, bars, dots, lanes }: { minutes: number; open: { from: number; to: number } | null; bars: AxisBar[]; dots: AxisDot[]; lanes: number }) {
  return <div className="axis" style={{ "--lanes": Math.max(1, lanes) } as CSSProperties} aria-hidden="true">
    <div className="axis-track">
      {open && <i className="axis-open" style={{ left: x(open.from), width: x(open.to - open.from) }} />}
      {bars.map(bar => <i key={bar.id} className={`axis-bar ${bar.tone === null ? "is-block" : ""} ${bar.quiet ? "is-past" : ""}`}
        style={{ left: x(bar.from), width: x(bar.to - bar.from), "--lane": bar.lane, ...(bar.tone === null ? {} : { "--tone": `var(--tone-${bar.tone})` }) } as CSSProperties} />)}
      {dots.map(dot => <i key={dot.at} className={`axis-dot is-${dot.size}`} style={{ left: x(dot.at) }} />)}
      <i className="axis-now" style={{ left: x(minutes) }} />
    </div>
    <div className="axis-hours">{HOURS.map(hour => <span key={hour} className={hour % 6 ? "is-minor" : ""} style={{ left: x(hour * 60) }}>{hour}</span>)}</div>
  </div>;
}
