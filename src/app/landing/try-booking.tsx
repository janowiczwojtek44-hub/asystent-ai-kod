"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { useTrade } from "@/app/landing/trade-choice";

const Waiting = () => <div className="demo-wait" role="status"><span className="ui-spinner" aria-hidden="true" /> Otwieram stronę rezerwacji…</div>;
const DemoBooking = dynamic(() => import("@/app/landing/demo-booking"), { ssr: false, loading: Waiting });

/** Wczytuje się dopiero, gdy ktoś do niej dojedzie: strona główna zostaje lekka. */
export default function TryBooking({ trades }: { trades: Array<{ key: string; chip: string }> }) {
  const { trade, setTrade } = useTrade(), box = useRef<HTMLDivElement>(null), [near, setNear] = useState(false), chosen = trades.some(item => item.key === trade) ? trade : trades[0].key;
  useEffect(() => {
    if (!box.current) return;
    const watcher = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { setNear(true); watcher.disconnect(); } }, { rootMargin: "600px 0px" });
    watcher.observe(box.current);
    return () => watcher.disconnect();
  }, []);
  return <div ref={box}>
    {trades.length > 1 && <div className="demo-trades" role="group" aria-label="Przykładowa firma">{trades.map(item => <button key={item.key} type="button" aria-pressed={item.key === chosen} onClick={() => setTrade(item.key)}>{item.chip}</button>)}</div>}
    {near ? <DemoBooking key={chosen} trade={chosen} /> : <Waiting />}
  </div>;
}
