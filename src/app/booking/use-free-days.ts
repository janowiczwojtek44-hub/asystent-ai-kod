"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { originOf } from "@/lib/booking/origin.mjs";
import { addDays } from "@/lib/booking/time.mjs";
import type { PublicDay } from "@/lib/booking/public-page";

export type LoadDays = (from: string, days: number) => Promise<PublicDay[]>;
const BATCH = 28;

/** Wolne dni pobierane po cztery tygodnie. Gdy pierwsze są pełne, szukamy dalej, aż do granicy rezerwacji. */
export function useFreeDays(load: LoadDays | null, today: string, horizonDays: number) {
  const lastDay = addDays(today, horizonDays), [days, setDays] = useState<PublicDay[]>([]), [state, setState] = useState<"loading" | "ready" | "error">("loading"), [round, setRound] = useState(0), fetching = useRef(false);
  useEffect(() => {
    if (!load) return;
    let alive = true;
    void (async () => {
      setState("loading"); setDays([]);
      try {
        const found: PublicDay[] = [];
        for (let from = today; from <= lastDay && !found.some(item => item.slots.length); from = addDays(from, BATCH)) {
          found.push(...await load(from, BATCH));
          if (!alive) return;
        }
        setDays(found); setState("ready");
      } catch { if (alive) setState("error"); }
    })();
    return () => { alive = false; };
  }, [load, today, lastDay, round]);

  const loadedTo = days[days.length - 1]?.day || "";
  const more = useCallback(async () => {
    if (!load || !loadedTo || loadedTo >= lastDay || fetching.current) return;
    fetching.current = true;
    try { const next = await load(addDays(loadedTo, 1), BATCH); setDays(current => current[current.length - 1]?.day === loadedTo ? [...current, ...next] : current); }
    catch { setState("error"); }
    finally { fetching.current = false; }
  }, [load, loadedTo, lastDay]);
  const reload = useCallback(() => setRound(current => current + 1), []);
  return { days, state, loadedTo, lastDay, more, reload };
}
export type FreeDays = ReturnType<typeof useFreeDays>;

/** Odpowiedź publicznego API albo komunikat, który można pokazać klientowi. */
export async function ask<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try { response = await fetch(url, { cache: "no-store", ...init }); } catch { throw new Error("Brak połączenia z internetem. Spróbuj ponownie."); }
  const data = await response.json().catch(() => ({})) as T & { error?: string; taken?: boolean; unit?: boolean; gone?: boolean };
  if (!response.ok) throw Object.assign(new Error(data.error || "Coś poszło nie tak. Spróbuj ponownie za chwilę."), { taken: data.taken === true, gone: data.gone === true, unit: data.unit === true });
  return data;
}
export const send = <T,>(url: string, body: unknown) => ask<T>(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Zapis rezerwacji razem z tym, skąd klient otworzył stronę. Zwraca adres strony wizyty. */
export const book = (slug: string, request: object) => send<{ path: string }>(`/api/public/booking/${slug}`, { ...request, origin: originOf({ search: window.location.search, referrer: document.referrer, agent: navigator.userAgent }) });
