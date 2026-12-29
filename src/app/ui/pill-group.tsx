"use client";

import { useRef, type ReactNode } from "react";
import { movePill, usePill } from "@/app/ui/use-pill";

/** Rząd odnośników (np. Tydzień, Miesiąc, Rok) ze znacznikiem, który przejeżdża na kliknięty. */
export default function PillGroup({ name, value, className, children }: { name: string; value: string; className: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  usePill(box, "[aria-current]", value, name);
  return <div ref={box} className={className} onClick={event => {
    if (!event.metaKey && !event.ctrlKey && !event.shiftKey) movePill(box.current, (event.target as HTMLElement).closest("a"));
  }}>{children}</div>;
}
