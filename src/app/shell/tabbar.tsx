"use client";

import { useRef, type ReactNode } from "react";
import { clickedLink } from "@/app/shell/leaving";
import { movePill, usePill } from "@/app/ui/use-pill";

/** Dolny pasek na telefonie. Na komputerze jego rolę pełni menu z boku. */
export default function Tabbar({ activePath, children }: { activePath: string; children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  usePill(box, ".tabbar-item.active", activePath, "tabbar");
  return <nav ref={box} className="tabbar" aria-label="Szybkie menu" onClickCapture={event => {
    const link = clickedLink(event);
    if (link?.classList.contains("tabbar-item")) movePill(box.current, link);
  }}>{children}</nav>;
}
