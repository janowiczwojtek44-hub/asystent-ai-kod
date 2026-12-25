"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { Shop, Skyline } from "@/app/landing/street";
import { useTrade } from "@/app/landing/trade-choice";
import { minutesLabel } from "@/lib/booking/time.mjs";
import { axisMinutes, axisPlace, DAY_START } from "@/lib/trades/axis.mjs";
import type { StoryMoment } from "@/lib/trades/stories.mjs";
import { deepSky, skyColor, skyStops } from "@/lib/ui/sky.mjs";

export type StreetStory = { key: string; chip: string; open: [number, number]; moments: StoryMoment[] };
export type Neighbour = { key: string; chip: string; open: [number, number] };

/** Majowy dzień: długi i ciepły, słońce wschodzi przed piątą i zachodzi po dwudziestej. */
const DAY = "2026-05-20", ROLL_MS = 1500, STAY_MS = 3300, HOURS = [6, 9, 12, 15, 18, 21, 0, 3];
const percent = (part: number) => `${Math.round(part * 10000) / 100}%`;
const lift = (altitude: number, top: number) => Math.sign(altitude) * (Math.min(top, Math.abs(altitude)) / top) ** 0.6;

/** Wszystko, co zależy od godziny, to kilka zmiennych CSS. Dzięki temu doba płynie bez przerysowywania strony. */
function look(minutes: number): Record<string, string> {
  const sky = deepSky(DAY, minutes);
  return {
    "--sky-top": sky.top, "--sky-deep": sky.deep, "--sky-mid": sky.mid, "--sky-low": sky.low, "--stars": String(sky.stars), "--dark": String(sky.dark),
    "--place": String(Math.round(axisPlace(minutes) * 10000) / 10000), "--sun": String(Math.round(lift(sky.sun.altitude, 60) * 1000) / 1000), "--moon": String(Math.round(lift(sky.moon.altitude, 20) * 1000) / 1000),
  };
}
/** Pas asystenta: cała doba w kolorach nieba, od piątej do piątej. */
const DAYLONG = `linear-gradient(to right, ${[[0, skyColor(DAY, DAY_START)] as const, ...skyStops(DAY).map(([at, color]) => [axisPlace(at === 1440 ? 1439 : at), color] as const).sort((a, b) => a[0] - b[0]), [1, skyColor(DAY, DAY_START)] as const].map(([at, color]) => `${color} ${percent(at)}`).join(", ")})`;
const isOpen = ([from, to]: [number, number], minutes: number) => minutes >= from && minutes < to;

const LABELS = { plan: "Plan dnia, e-mail do Ciebie", reminder: "Przypomnienie do klienta", change: "Zmiana w kalendarzu", post: "Social media", offer: "Oferta z Twojego cennika", card: "Karta klienta", booking: "Nowa rezerwacja" } as const;

function Moment({ moment, active }: { moment: StoryMoment; active: boolean }) {
  return <div className={`ds-moment is-${moment.kind} ${active ? "is-on" : ""}`} aria-hidden={active ? undefined : true}>
    <p className="ds-title">{moment.title}</p>
    {moment.kind === "message" ? <>
      <div className="ds-in"><small>{moment.channel}</small><p>{moment.client}</p></div>
      <div className="ds-out"><p>{moment.reply}</p></div>
      <p className="ds-state">{moment.auto ? "Wysłane automatycznie" : "Szkic czeka na Twoje kliknięcie"}</p>
    </> : <div className="ds-note"><small>{LABELS[moment.kind]}</small>
      {moment.kind === "booking" ? <ul>{moment.ticket.map(line => <li key={line}>{line}</li>)}</ul> : <p>{moment.text}</p>}</div>}
  </div>;
}

const Street = memo(function Street({ shops, chosen, open, onPick }: { shops: Neighbour[]; chosen: string; open: string; onPick?: (key: string) => void }) {
  const lit = new Set(open.split(" "));
  return <div className="ds-street" role={onPick ? "group" : undefined} aria-label={onPick ? "Wybierz branżę" : undefined}>{shops.map(shop => {
    const name = `ds-shop ${lit.has(shop.key) ? "is-open" : ""} ${shop.key === chosen ? "is-on" : ""}`, inside = <><Shop trade={shop.key} /><span>{shop.chip}</span></>;
    return onPick ? <button key={shop.key} type="button" className={name} aria-pressed={shop.key === chosen} onClick={() => onPick(shop.key)}>{inside}</button>
      : shop.key === chosen ? <span key={shop.key} className={name}>{inside}</span> : <a key={shop.key} className={name} href={`/dla/${shop.key}`}>{inside}</a>;
  })}</div>;
});

/**
 * Doba firmy. Słońce idzie nad ulicą dokładnie nad znacznikiem godziny, po zamknięciu gasną okna, a w wybranej firmie jedno
 * świeci dalej. Po wejściu na stronę doba mija raz sama (można ją zatrzymać), potem godziną steruje oglądający.
 */
export default function DayStory({ stories, shops, children }: { stories: StreetStory[]; shops: Neighbour[]; children: ReactNode }) {
  const { trade, setTrade } = useTrade(), story = stories.find(item => item.key === trade) || stories[0], first = stories[0].moments[0].at;
  const root = useRef<HTMLDivElement>(null), range = useRef<HTMLInputElement>(null), clock = useRef<HTMLSpanElement>(null), now = useRef(first), frame = useRef(0), timer = useRef(0);
  const [index, setIndex] = useState(0), [playing, setPlaying] = useState(false), [seen, setSeen] = useState(false), [open, setOpen] = useState(() => shops.filter(shop => isOpen(shop.open, first)).map(shop => shop.key).join(" "));
  const initial = useMemo(() => look(first) as CSSProperties, [first]), moment = story.moments[index];

  const paint = useCallback((minutes: number) => {
    now.current = minutes;
    const style = root.current?.style;
    if (style) for (const [key, value] of Object.entries(look(minutes))) style.setProperty(key, value);
    if (range.current) range.current.value = String(Math.round(axisPlace(minutes) * 1440));
    if (clock.current) clock.current.textContent = minutesLabel(Math.round(minutes / 5) * 5 % 1440);
    setOpen(shops.filter(shop => isOpen(shop.open, minutes)).map(shop => shop.key).join(" "));
  }, [shops]);

  /** Przewija dobę do wybranej godziny, zawsze przez wszystkie kolory po drodze. */
  const roll = useCallback((to: number, ms = ROLL_MS) => {
    cancelAnimationFrame(frame.current);
    const from = axisPlace(now.current), target = axisPlace(to), start = performance.now();
    if (ms === 0 || document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) { paint(to); if (clock.current) clock.current.textContent = minutesLabel(to); return; }
    const step = (time: number) => {
      const part = Math.min(1, Math.max(0, (time - start) / ms)), eased = part < 0.5 ? 4 * part ** 3 : 1 - (-2 * part + 2) ** 3 / 2;
      if (part < 1) { paint(axisMinutes(from + (target - from) * eased)); frame.current = requestAnimationFrame(step); } else { paint(to); if (clock.current) clock.current.textContent = minutesLabel(to); }
    };
    frame.current = requestAnimationFrame(step);
  }, [paint]);

  const show = useCallback((next: number, list: StoryMoment[], ms?: number) => { setIndex(next); roll(list[next].at, ms); }, [roll]);
  const stop = useCallback(() => { window.clearTimeout(timer.current); setPlaying(false); }, []);

  // Jedna doba po wejściu na stronę. Gdy scena jest poza ekranem albo karta w tle, czeka.
  useEffect(() => {
    if (!playing) return;
    timer.current = window.setTimeout(function next() {
      const box = root.current?.getBoundingClientRect();
      if (document.hidden || !box || box.bottom < 80) { timer.current = window.setTimeout(next, 800); return; }
      if (index + 1 < story.moments.length) show(index + 1, story.moments); else { setPlaying(false); setSeen(true); }
    }, index === 0 ? STAY_MS - 1000 : STAY_MS + ROLL_MS - 400);
    return () => window.clearTimeout(timer.current);
  }, [playing, index, story, show]);
  useEffect(() => {
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) setPlaying(true);
    return () => { cancelAnimationFrame(frame.current); window.clearTimeout(timer.current); };
  }, []);

  const toggle = () => { if (playing) { stop(); return; } if (index + 1 >= story.moments.length) show(0, story.moments); setPlaying(true); };
  const pick = useCallback((key: string) => {
    const next = stories.find(item => item.key === key);
    if (!next || key === trade) return;
    setTrade(key); show(playing ? 0 : index, next.moments, 700);
  }, [stories, trade, setTrade, show, playing, index]);
  const drag = (place: number) => {
    stop(); cancelAnimationFrame(frame.current); paint(axisMinutes(place / 1440));
    let last = 0;
    story.moments.forEach((item, position) => { if (axisPlace(item.at) * 1440 <= place + 20) last = position; });
    setIndex(last);
  };
  const settle = () => show(story.moments.reduce((best, item, position) => Math.abs(axisPlace(item.at) - axisPlace(now.current)) < Math.abs(axisPlace(story.moments[best].at) - axisPlace(now.current)) ? position : best, 0), story.moments, 500);
  const keys = (event: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowUp: 1, PageUp: 1, ArrowLeft: -1, ArrowDown: -1, PageDown: -1 }[event.key], next = event.key === "Home" ? 0 : event.key === "End" ? story.moments.length - 1 : step ? Math.min(story.moments.length - 1, Math.max(0, index + step)) : null;
    if (next === null) return;
    event.preventDefault(); stop(); show(next, story.moments, 600);
  };

  const [from, to] = story.open, hours = `${minutesLabel(from)}–${minutesLabel(to)}`;
  return <div className="ds" ref={root} style={initial}>
    <div className="ds-sky">
      <div className="ds-back" aria-hidden="true"><i className="ds-stars" /><div className="ds-orbit"><i className="ds-sun" /><i className="ds-moon" /></div><Skyline /></div>
      <div className="ds-front">
        <div className="ds-intro">{children}</div>
        <div className="ds-card">
          <p className="ds-time"><b><span ref={clock}>{minutesLabel(first)}</span></b><span>Ty: {moment.you}</span></p>
          <div className="ds-moments">{story.moments.map((item, position) => <Moment key={`${story.key}-${item.at}`} moment={item} active={position === index} />)}</div>
        </div>
      </div>
      <Street shops={shops} chosen={story.key} open={open} onPick={stories.length > 1 ? pick : undefined} />
    </div>
    <div className="ds-axis">
      <button type="button" className="ds-play" onClick={toggle} aria-label={playing ? "Zatrzymaj dobę" : seen ? "Odtwórz dobę jeszcze raz" : "Odtwórz dobę"} title={playing ? "Zatrzymaj" : "Odtwórz dobę"}>
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d={playing ? "M7 5h3.500v14H7zM13.500 5H17v14h-3.500z" : "M8 5v14l11-7z"} fill="currentColor" /></svg></button>
      <div className="ds-names" aria-hidden="true"><span><b>Ty</b> {hours}</span><span><b>Asystent</b> całą dobę</span></div>
      <div className="ds-track">
        <i className="ds-you" style={{ left: percent(axisPlace(from)), width: percent(axisPlace(to) - axisPlace(from)) }} />
        <i className="ds-bot" style={{ background: DAYLONG }} />
        {story.moments.map((item, position) => <i key={item.at} className={`ds-dot ${position === index ? "is-on" : ""}`} style={{ left: percent(axisPlace(item.at)) }} />)}
        <i className="ds-thumb" />
        <input ref={range} type="range" min={0} max={1440} step={5} defaultValue={Math.round(axisPlace(first) * 1440)} aria-label="Godzina" aria-valuetext={`${minutesLabel(moment.at)}. Ty: ${moment.you}. ${moment.title}.`}
          onChange={event => drag(Number(event.target.value))} onPointerUp={settle} onKeyDown={keys} />
        <div className="ds-hours" aria-hidden="true">{HOURS.map(hour => <span key={hour} style={{ left: percent(axisPlace(hour * 60)) }}>{hour}</span>)}</div>
      </div>
    </div>
  </div>;
}
