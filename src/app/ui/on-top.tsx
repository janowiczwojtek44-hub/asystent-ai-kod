"use client";

import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Pytanie ma być nad wszystkim. Otwarty <dialog> leży w osobnej warstwie przeglądarki, więc okienko
 * zwykłej strony zostałoby pod nim. Dlatego wkładamy je do ostatnio otwartego panelu.
 */
export default function OnTop({ children }: { children: ReactNode }) {
  const [place] = useState(() => [...document.querySelectorAll<HTMLElement>("dialog[open]")].at(-1) || document.body);
  return createPortal(children, place);
}
