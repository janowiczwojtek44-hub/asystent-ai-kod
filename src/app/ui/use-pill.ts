"use client";

import { useLayoutEffect, type RefObject } from "react";

type Place = { x: number; y: number; w: number; h: number };
/** Menu powstaje od nowa na każdym ekranie. Pamiętamy, gdzie stał znacznik, żeby przesunął się z poprzedniej pozycji, a nie przeskoczył. */
const places = new Map<string, Place>();

const measure = (item: HTMLElement): Place => ({ x: item.offsetLeft, y: item.offsetTop, w: item.offsetWidth, h: item.offsetHeight });
function put(box: HTMLElement, place: Place) {
  for (const key of ["x", "y", "w", "h"] as const) box.style.setProperty(`--pill-${key}`, `${place[key]}px`);
}
/** Gdzie znacznik jest w tej chwili, także w połowie ruchu. */
function current(box: HTMLElement): Place {
  const { transform, width, height } = getComputedStyle(box, "::before"), { e, f } = new DOMMatrix(transform);
  return { x: e, y: f, w: parseFloat(width) || 0, h: parseFloat(height) || 0 };
}
/** Ustawia znacznik bez ruchu: przy pierwszym pokazaniu i po zmianie rozmiaru okna. */
function jump(box: HTMLElement, place: Place) {
  box.dataset.pill = "still";
  put(box, place);
  void box.offsetWidth;
  box.dataset.pill = "on";
}

/** Przesuwa znacznik od razu po kliknięciu, zanim serwer odda nowy ekran. */
export function movePill(box: HTMLElement | null, item: HTMLElement | null) {
  if (box && item) put(box, measure(item));
}

/**
 * Znacznik wybranej opcji, który płynnie przejeżdża między opcjami (jak w iOS). Rysuje go CSS (`[data-pill]::before`),
 * a tu liczymy tylko miejsce. `memory`: nazwa grupy, która przechodzi między ekranami. `vertical`: liczy się tylko wysokość.
 */
export function usePill(box: RefObject<HTMLElement | null>, selector: string, value: unknown, memory?: string, vertical = false) {
  useLayoutEffect(() => {
    const node = box.current, item = node?.querySelector<HTMLElement>(selector);
    if (!node) return;
    if (!item) { delete node.dataset.pill; return; }
    let last = measure(item);
    if (node.dataset.pill !== "on") jump(node, (memory && places.get(memory)) || last);
    put(node, last);
    const watch = new ResizeObserver(() => {
      const next = measure(item);
      if (next.y === last.y && next.h === last.h && (vertical || (next.x === last.x && next.w === last.w))) return;
      last = next;
      jump(node, next);
    });
    watch.observe(node);
    watch.observe(item);
    return () => {
      watch.disconnect();
      // Nowy ekran bywa szybszy niż ruch znacznika: następne menu zaczyna dokładnie tam, gdzie skończyło to.
      if (memory && node.dataset.pill) places.set(memory, current(node));
    };
  }, [box, selector, value, memory, vertical]);
}
