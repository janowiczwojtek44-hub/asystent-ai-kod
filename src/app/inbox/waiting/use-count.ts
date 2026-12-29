"use client";

import { useEffect, useRef, useState } from "react";
import { beat } from "./crowd";

/** Bez animacji, gdy ktoś wyłączył je w systemie. */
export const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Liczba dolicza się od zera, gdy wynik pojawia się na oczach. Gdy w tym czasie się zmieni, liczymy do nowej. Później zmienia się od razu. */
export function useCount(target: number, play: boolean) {
  const [shown, setShown] = useState(target), goal = useRef(target);
  useEffect(() => { goal.current = target; if (!play || calm()) setShown(target); }, [target, play]);
  useEffect(() => {
    if (!play || calm()) return;
    let timer = 0;
    setShown(0);
    const wait = window.setTimeout(() => { timer = window.setInterval(() => setShown(value => value < goal.current ? value + 1 : goal.current), beat(goal.current)); }, 760);
    return () => { window.clearTimeout(wait); window.clearInterval(timer); };
  }, [play]);
  return shown;
}
