"use client";

import { useEffect } from "react";

type Click = Pick<MouseEvent, "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "target">;
let timer: ReturnType<typeof setTimeout> | undefined;
const root = () => document.documentElement;

/**
 * Kliknięty odnośnik do innego ekranu aplikacji albo null, gdy to nowa karta, plik lub inna strona.
 * Słuchaj w fazie „capture”: <Link> z Next.js przejmuje kliknięcie i wyżej wygląda już na odwołane.
 */
export function clickedLink(event: Click) {
  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
  if (!link || link.origin !== location.origin || link.target || link.hasAttribute("download") || link.pathname.startsWith("/api/")) return null;
  return link;
}

/** Stary ekran od razu lekko się cofa, a nowy wjeżdża, gdy odpowie serwer. */
function leave(event: MouseEvent) {
  const link = clickedLink(event);
  if (!link || link.pathname === location.pathname) return;
  root().dataset.leaving = "";
  clearTimeout(timer);
  // Bez zasięgu nowy ekran nie przyjdzie: stary musi wrócić do pełnej czytelności.
  timer = setTimeout(arrive, 8000);
}
function arrive() { clearTimeout(timer); delete root().dataset.leaving; }

/** Nowy ekran już jest; od teraz czekamy na wyjście z niego. */
export function useScreenChange() {
  useEffect(() => {
    arrive();
    document.addEventListener("click", leave, true);
    return () => document.removeEventListener("click", leave, true);
  }, []);
}
