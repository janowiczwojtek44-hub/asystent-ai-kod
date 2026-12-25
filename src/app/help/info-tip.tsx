"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";

const WIDTH = 260;
const GAP = 8;

/**
 * Ikonka „i” z dymkiem — krótkie wyjaśnienie elementu, który nie jest oczywisty.
 * Dymek ma pozycję „fixed” liczoną od przycisku, więc nie przycinają go karty z overflow: hidden.
 */
export default function InfoTip({ text, label = "Co to znaczy?" }: { text: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{ top: number; left: number; below: boolean } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    if (!open) { setPlace(null); return; }
    const locate = () => {
      const anchor = button.current?.getBoundingClientRect();
      if (!anchor) return;
      const height = bubble.current?.offsetHeight || 80;
      const width = Math.min(WIDTH, window.innerWidth - 24);
      const below = anchor.top - height - GAP < 70; // nad dymkiem jest górny pasek
      const left = Math.min(Math.max(12, anchor.left + anchor.width / 2 - width / 2), window.innerWidth - width - 12);
      setPlace({ top: below ? anchor.bottom + GAP : anchor.top - height - GAP, left, below });
    };
    locate();
    window.addEventListener("scroll", locate, true);
    window.addEventListener("resize", locate);
    return () => { window.removeEventListener("scroll", locate, true); window.removeEventListener("resize", locate); };
  }, [open]);

  return <span className="info-tip" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
    <button ref={button} type="button" className="info-tip-button" aria-label={label} aria-expanded={open} aria-describedby={open ? id : undefined}
      onClick={event => { event.preventDefault(); event.stopPropagation(); setOpen(true); }}
      onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
      onKeyDown={event => { if (event.key === "Escape") setOpen(false); }}>i</button>
    {open && <span ref={bubble} role="tooltip" id={id} className={`info-tip-bubble${place?.below ? " is-below" : ""}`}
      style={{ top: place?.top ?? -9999, left: place?.left ?? -9999, width: Math.min(WIDTH, typeof window === "undefined" ? WIDTH : window.innerWidth - 24), visibility: place ? "visible" : "hidden" }}>{text}</span>}
  </span>;
}
