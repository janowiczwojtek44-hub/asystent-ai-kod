"use client";

import { useLayoutEffect, useRef } from "react";

/** Dłużej niż najdłuższe wyjście w motion.css. */
const LONGEST = 420;

function leaveBehind(ghost: HTMLElement, scrolls: Array<[number, number]>) {
  ghost.classList.add("is-leaving");
  ghost.inert = true;
  ghost.setAttribute("aria-hidden", "true");
  // Bez id i nazw pól kopia nie miesza się ani etykietom, ani grupom wyboru w prawdziwej stronie.
  for (const node of [ghost, ...ghost.querySelectorAll<HTMLElement>("[id], [name]")]) { node.removeAttribute("id"); node.removeAttribute("name"); }
  document.body.append(ghost);
  const parts = ghost.querySelectorAll("*");
  for (const [index, top] of scrolls) if (parts[index]) parts[index].scrollTop = top;
  setTimeout(() => ghost.remove(), LONGEST);
}

/**
 * Włóż jako ostatnie dziecko okna, które React usuwa od razu po zamknięciu. Zostawia na ekranie nieklikalną kopię,
 * a ta dogrywa ruch wyjścia z motion.css. Aplikacja nie czeka na animację i działa dalej.
 */
export default function Leaves() {
  const mark = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const node = mark.current?.parentElement;
    if (!node) return;
    return () => {
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const ghost = node.cloneNode(true) as HTMLElement, scrolls: Array<[number, number]> = [];
      node.querySelectorAll("*").forEach((part, index) => { if (part.scrollTop) scrolls.push([index, part.scrollTop]); });
      const zoom = (node as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom;
      if (zoom && zoom !== 1) ghost.style.zoom = String(zoom);
      // Dopiero po usunięciu okna wiadomo, że naprawdę się zamknęło, a nie tylko odświeżyło.
      queueMicrotask(() => { if (!node.isConnected) leaveBehind(ghost, scrolls); });
    };
  }, []);
  return <i ref={mark} hidden />;
}
