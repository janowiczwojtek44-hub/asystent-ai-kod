"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { clickedLink, useScreenChange } from "@/app/shell/leaving";
import { movePill, usePill } from "@/app/ui/use-pill";

/** Czy menu jest wysunięte. Każdy ekran buduje menu od nowa, więc bez tej pamięci po kliknięciu zwijałoby się i wysuwało drugi raz. */
let kept = false;
const OPEN_AFTER = 70, CLOSE_AFTER = 160;

/** Menu boczne: same ikony, a po najechaniu (albo z klawiatury) wysuwa się nad treść z nazwami. */
export default function Rail({ activePath, brand, foot, children }: { activePath: string; brand: ReactNode; foot: ReactNode; children: ReactNode }) {
  const rail = useRef<HTMLElement>(null), nav = useRef<HTMLElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined), wanted = useRef(kept);
  const [open, setOpen] = useState(() => kept);
  useScreenChange();
  usePill(nav, ".nav-item.active", activePath, "rail", true);

  const want = useCallback((next: boolean, after: number) => {
    if (wanted.current === next) return;
    wanted.current = next;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { kept = next; setOpen(next); }, after);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    // Po przejściu na inny ekran wskaźnik mógł już opuścić menu, a zdarzenie „wyjechał” przepadło razem ze starym menu.
    const elsewhere = (event: PointerEvent) => want(Boolean(rail.current?.contains(event.target as Node)), event.type === "pointerdown" ? 0 : CLOSE_AFTER);
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") want(false, 0); };
    document.addEventListener("pointermove", elsewhere);
    document.addEventListener("pointerdown", elsewhere);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointermove", elsewhere);
      document.removeEventListener("pointerdown", elsewhere);
      document.removeEventListener("keydown", escape);
    };
  }, [open, want]);

  return <aside ref={rail} className={`sidebar ${open ? "is-open" : ""}`}
    onPointerEnter={event => { if (event.pointerType === "mouse") want(true, OPEN_AFTER); }}
    onPointerLeave={event => { if (event.pointerType === "mouse") want(false, CLOSE_AFTER); }}>
    {brand}
    <button type="button" className="rail-toggle" aria-expanded={open} onClick={() => want(!open, 0)}><span aria-hidden="true" /><span className="nav-label">{open ? "Zwiń menu" : "Rozwiń menu"}</span></button>
    <nav ref={nav} className="nav desktop-nav" aria-label="Menu główne" onClickCapture={event => {
      const link = clickedLink(event);
      if (link) movePill(nav.current, link);
    }}>{children}</nav>
    <div className="sidebar-bottom">{foot}</div>
  </aside>;
}
