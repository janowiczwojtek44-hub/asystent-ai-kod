"use client";

import { useEffect, useState } from "react";

/** Bieżąca chwila: pierwszy obraz zgodny z serwerem, potem zegar urządzenia, co pół minuty i po powrocie do karty. */
export function useNow(initial: string) {
  const [now, setNow] = useState(() => new Date(initial));
  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const timer = setInterval(tick, 30000);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, []);
  return now;
}
