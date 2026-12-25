"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** Ramka, w której leży podgląd albo przykład: najbliższy element z własnym przewijaniem. */
function frameOf(node: HTMLElement) {
  let frame = node.parentElement;
  while (frame && frame !== document.body && !(frame.scrollHeight > frame.clientHeight && /auto|scroll/.test(window.getComputedStyle(frame).overflowY))) frame = frame.parentElement;
  return frame === document.body ? null : frame;
}
/** Przenosi wzrok i fokus na krok. Podgląd i przykład przewijają tylko własną ramkę, nigdy całą stronę. */
export function showStep(heading: HTMLElement) {
  const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  heading.focus({ preventScroll: true });
  if (heading.closest(".is-preview")) {
    const frame = frameOf(heading);
    if (!frame) return;
    const top = heading.getBoundingClientRect().top - frame.getBoundingClientRect().top;
    if (top < 0 || top > frame.clientHeight * 0.45) frame.scrollBy({ top: top - 24, behavior });
    return;
  }
  const { top } = heading.getBoundingClientRect();
  if (top < 0 || top > window.innerHeight * 0.6) heading.scrollIntoView({ block: "start", behavior });
}

/** Krok rezerwacji. Zrobiony zwija się do jednej linijki z „Zmień”, więc na telefonie następny jest od razu pod palcem. */
export default function Step({ title, summary, detail, onChange, follow = false, children }: { title: string; summary?: ReactNode; detail?: ReactNode; onChange?: () => void; follow?: boolean; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null), closed = summary !== undefined && summary !== null;
  // Po kliknięciu znika to, co było pod palcem: przenosimy wzrok i fokus na ten krok.
  useEffect(() => {
    if (follow && !closed && heading.current) showStep(heading.current);
  }, [follow, closed]);
  if (closed) return <section className="book-step is-done"><div><h2>{title}</h2><p><strong>{summary}</strong>{detail && <span>{detail}</span>}</p></div>{onChange && <button type="button" className="text-button" onClick={onChange}>Zmień<span className="sr-only"> ({title.toLowerCase()})</span></button>}</section>;
  return <section className="book-step"><h2 ref={heading} tabIndex={-1}>{title}</h2>{children}</section>;
}
