import type { CSSProperties } from "react";
import { WEEKDAY_NAMES, WEEKDAY_SHORT } from "@/lib/booking/time.mjs";
import { pluralPl } from "@/lib/plural-pl.mjs";
import { axisTop } from "@/lib/stats/period.mjs";
import { skyGradient } from "@/lib/ui/sky.mjs";
import type { TradeWords } from "@/lib/trades/presets.mjs";

const AXIS = [0, 3, 6, 9, 12, 15, 18, 21, 24];
const vars = (values: Record<string, string | number>) => values as CSSProperties;
const bookings = (count: number) => `${count} ${pluralPl(count, ["rezerwacja", "rezerwacje", "rezerwacji"])}`;

/**
 * O której klienci rezerwują: słupki stoją na dobie w kolorach nieba. Wyróżnione są rezerwacje spoza godzin otwarcia,
 * czyli te, które bez strony rezerwacji by przepadły albo czekały do rana. Dymki działają bez skryptów.
 */
export function HoursChart({ hours, day }: { hours: Array<[number, number]>; day: string }) {
  const top = axisTop(Math.max(...hours.map(([all]) => all))), rows = hours.flatMap(([all, late], hour) => all ? [{ hour, all, late }] : []);
  const range = (hour: number) => `${hour}:00–${hour + 1}:00`;
  return <figure className="stats-chart">
    <p className="stats-legend"><span><i className="is-late" />po godzinach pracy</span><span><i />w godzinach pracy</span></p>
    <div className="stats-plot" aria-hidden="true">
      <div className="stats-grid">{[top, top / 2, 0].map(value => <span key={value}>{value}</span>)}</div>
      <ol className="stats-hours">{hours.map(([all, late], hour) => <li key={hour} style={vars({ "--late": late / top, "--open": (all - late) / top })}>
        {late > 0 && <i className="is-late" />}{all > late && <i />}
        {all > 0 && <span className="stats-tip"><b>{bookings(all)}</b>{range(hour)}{late === all ? ", po godzinach" : late ? `, w tym ${late} po godzinach` : ""}</span>}
      </li>)}</ol>
    </div>
    <div className="stats-doba" aria-hidden="true">
      <div className="stats-sky" style={{ background: skyGradient(day) }} />
      <div className="axis-hours">{AXIS.map(hour => <span key={hour} className={hour % 6 ? "is-minor" : ""} style={{ left: `${(hour / 24) * 100}%` }}>{hour}</span>)}</div>
    </div>
    <details className="stats-numbers"><summary>Pokaż liczby</summary><table>
      <thead><tr><th scope="col">Godzina</th><th scope="col">Rezerwacje</th><th scope="col">Po godzinach</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.hour}><th scope="row">{range(row.hour)}</th><td>{row.all}</td><td>{row.late}</td></tr>)}</tbody>
    </table></details>
  </figure>;
}

const ON_DAYS = ["w poniedziałki", "we wtorki", "w środy", "w czwartki", "w piątki", "w soboty", "w niedziele"];
/** Siedem słupków z podpisanymi liczbami. Wyróżniony jest tylko najbardziej zajęty dzień. */
export function WeekdayChart({ days, words }: { days: number[]; words: TradeWords }) {
  const max = Math.max(1, ...days), busiest = days.flatMap((count, index) => count === max ? [index] : []);
  return <figure className="stats-chart">
    {busiest.length < 4 && <p className="stats-lead">Najwięcej {words.many} masz {busiest.map(index => ON_DAYS[index]).join(" i ")}.</p>}
    <ol className="stats-days">{days.map((count, index) => <li key={index} className={count === max ? "is-max" : ""}>
      <span className="stats-count">{count}</span><i style={vars({ "--share": count / max })} /><abbr title={WEEKDAY_NAMES[index]}>{WEEKDAY_SHORT[index]}</abbr>
    </li>)}</ol>
  </figure>;
}
