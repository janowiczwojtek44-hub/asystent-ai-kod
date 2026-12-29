"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, type CSSProperties } from "react";
import SkyScene from "@/app/ui/sky-scene";
import DayAxis from "@/app/ui/day-axis";
import { useNow } from "@/app/ui/use-now";
import { dayKey, minutesOfDay, parseTime } from "@/lib/booking/time.mjs";
import AppIcon from "@/app/app-icon";
import { recovered, recoveredText } from "@/lib/booking/openings.mjs";
import { dayBars, daySummary, nextEvents, workSummary, type DayOverview } from "@/lib/today/day.mjs";
import type { TradeWords } from "@/lib/trades/presets.mjs";

const EVERY = 5 * 60_000, AT_LEAST = 60_000;

/** Start bywa otwarty cały dzień na ladzie, więc odświeża się sam: co 5 minut i po powrocie do karty. */
function useLiveRefresh(stamp: string) {
  const router = useRouter(), last = useRef(0);
  useEffect(() => { last.current = Date.now(); }, [stamp]);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible" || Date.now() - last.current < AT_LEAST) return;
      last.current = Date.now();
      router.refresh();
    };
    const timer = setInterval(refresh, EVERY);
    document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [router]);
}

/** Dzień firmy: niebo o tej godzinie, oś doby z wizytami i pracą asystenta, najbliższe wizyty. */
export default function DayCard({ overview, words, nowIso, canManage }: { overview: DayOverview; words: TradeWords; nowIso: string; canManage: boolean }) {
  const now = useNow(nowIso), today = dayKey(now), minutes = minutesOfDay(now), { settings, visits, hours } = overview;
  useLiveRefresh(nowIso);
  const { bars, lanes } = useMemo(() => dayBars(visits, today), [visits, today]), work = useMemo(() => workSummary(overview.work, hours), [overview.work, hours]);
  const from = parseTime(hours?.from), to = parseTime(hours?.to), next = nextEvents(visits, now), filled = recoveredText(recovered(overview.openings || [], today));
  return <section className="day" aria-labelledby="day-title">
    <SkyScene day={today} minutes={minutes} className="day-sky" />
    <DayAxis minutes={minutes} open={from !== null && to !== null ? { from, to } : null} dots={work.dots} lanes={lanes}
      bars={bars.map(bar => ({ id: bar.id, from: bar.from, to: bar.to, lane: bar.lane, tone: bar.kind === "block" ? null : bar.tone ?? 6, quiet: bar.to <= minutes }))} />
    <div className="day-text">
      <div><h2 id="day-title">{settings ? daySummary(overview, now, words) : "Zapisuj klientów tutaj, a nie w zeszycie"}</h2>
        {!settings && <p>{canManage ? "Klienci mogą umawiać się sami, także w nocy, a przypomnienia wyjdą bez Ciebie. Wybierasz branżę, resztę podpowiemy." : "Właściciel firmy może włączyć kalendarz wizyt w zakładce Kalendarz."}</p>}
        {filled && <p className="day-filled"><AppIcon name="calendar-tick" size={16} />{filled}</p>}
        {work.text && <p className="day-work"><i className="axis-dot is-2" aria-hidden="true" />{work.text}</p>}</div>
      {settings ? <Link className="text-link" href="/calendar">Cały kalendarz</Link> : canManage && <Link className="primary-button" href="/calendar">Ustaw kalendarz</Link>}
    </div>
    {settings && (next.items.length ? <ul className="day-next">{next.items.map(item => <li key={item.key}>
      <Link className="day-item" href={item.href} style={{ "--tone": `var(--tone-${item.tone ?? 6})` } as CSSProperties}>
        <span className="day-when"><strong>{item.time}</strong>{item.until ? ` trwa do ${item.until}` : item.tomorrow ? " jutro" : ""}</span>
        <span className="day-who">{item.name}</span>
        <span className="day-what">{item.note && `${item.note}. `}{item.detail}</span>
      </Link></li>)}</ul>
      : <div className="day-empty"><p>Na dziś i jutro nic więcej nie jest zapisane.</p>{canManage && <Link className="text-link" href={settings.online ? "/calendar?pokaz=terminy" : "/calendar?zakladka=rezerwacje"}>{settings.online ? "Pokaż klientom wolne terminy" : "Włącz rezerwacje online"}</Link>}</div>)}
  </section>;
}
