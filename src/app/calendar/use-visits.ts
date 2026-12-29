"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, errorText } from "@/app/calendar/api";
import { addDays, dayRange, weekStart } from "@/lib/booking/time.mjs";
import { needsLook } from "@/lib/booking/view";
import type { Visit } from "@/lib/booking/types";

export type Busy = { start: string; end: string };
/** queue: osoby, które chcą przyjść wcześniej. */
export type VisitsPage = { visits: Visit[]; inbox: Visit[]; queue: Visit[]; busy: Busy[] };


/** Wizyty pobierane tygodniami i trzymane w pamięci, więc przejście między dniami jest natychmiastowe. */
export function useVisits(initial: VisitsPage & { from: string; days: number }) {
  const [byId, setById] = useState(() => new Map(initial.visits.map(visit => [visit.id, visit]))), [inbox, setInbox] = useState(initial.inbox), [queue, setQueue] = useState(initial.queue), [busy, setBusy] = useState(() => new Map([[initial.from, initial.busy]]));
  const [loading, setLoading] = useState(false), [error, setError] = useState("");
  const weeks = useRef(new Set(Array.from({ length: Math.floor(initial.days / 7) }, (_, index) => addDays(initial.from, index * 7)))), pending = useRef(0), range = useRef({ from: initial.from, days: initial.days, at: Date.now() });

  const load = useCallback(async (from: string, days: number) => {
    pending.current++; setLoading(true); setError("");
    try {
      const page = await api<VisitsPage>("GET", `/api/visits?from=${from}&days=${days}`), { start, end } = dayRange(from, days);
      setById(current => {
        const next = new Map([...current].filter(([, visit]) => visit.endsAt <= start || visit.startsAt >= end));
        for (const visit of page.visits) next.set(visit.id, visit);
        return next;
      });
      setInbox(page.inbox);
      setQueue(page.queue);
      setBusy(current => new Map(current).set(from, page.busy));
      for (let index = 0; index + 7 <= days; index += 7) weeks.current.add(addDays(from, index));
    } catch (caught) { setError(errorText(caught)); }
    finally { pending.current--; if (!pending.current) setLoading(false); }
  }, []);

  /** Upewnia się, że dni [from, from+days) są w pamięci. */
  const ensure = useCallback((from: string, days: number) => {
    const first = weekStart(from), count = Math.ceil((days + (Date.parse(from) - Date.parse(first)) / 86400000) / 7);
    range.current = { from: first, days: count * 7, at: range.current.at };
    const missing = Array.from({ length: count }, (_, index) => addDays(first, index * 7)).filter(week => !weeks.current.has(week));
    if (missing.length) void load(missing[0], Math.round((Date.parse(missing[missing.length - 1]) - Date.parse(missing[0])) / 86400000) + 7);
  }, [load]);

  const reload = useCallback(() => { range.current.at = Date.now(); return load(range.current.from, Math.min(62, range.current.days)); }, [load]);
  // Powrót do karty po dłuższej chwili: ktoś mógł w tym czasie zarezerwować termin.
  useEffect(() => {
    const focus = () => { if (document.visibilityState === "visible" && Date.now() - range.current.at > 60000) void reload(); };
    document.addEventListener("visibilitychange", focus);
    window.addEventListener("focus", focus);
    return () => { document.removeEventListener("visibilitychange", focus); window.removeEventListener("focus", focus); };
  }, [reload]);

  const put = useCallback((changed: Visit[]) => {
    setQueue(current => [...current.filter(visit => !changed.some(item => item.id === visit.id)), ...changed.filter(visit => visit.wantsEarlier && ["booked", "confirmed"].includes(visit.status))]);
    setById(current => { const next = new Map(current); for (const visit of changed) next.set(visit.id, visit); return next; });
    setInbox(current => {
      const ids = new Set(changed.map(visit => visit.id));
      return [...current.filter(visit => !ids.has(visit.id)), ...changed.filter(visit => needsLook(visit, new Date()))].sort((left, right) => left.startsAt.localeCompare(right.startsAt));
    });
  }, []);
  const drop = useCallback((id: string) => { setById(current => { const next = new Map(current); next.delete(id); return next; }); setInbox(current => current.filter(visit => visit.id !== id)); }, []);

  const visits = useMemo(() => [...byId.values()].sort((left, right) => left.startsAt.localeCompare(right.startsAt)), [byId]), busyList = useMemo(() => [...busy.values()].flat(), [busy]);
  return { visits, inbox, queue, busy: busyList, loading, error, ensure, reload, put, drop };
}
