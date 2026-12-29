"use client";

import { useEffect } from "react";

const ERRORS = '.form-message.error, .ui-error[role="alert"]';
const errorOf = (node: Node) => (node instanceof Element ? node : node.parentElement)?.closest(ERRORS) || null;

/** Czy widać komunikat: w oknie i w przewijanym środku otwartego panelu. */
function isSeen(node: Element) {
  const box = node.getBoundingClientRect(), panel = node.closest(".ui-sheet-body")?.getBoundingClientRect();
  return box.top >= Math.max(0, panel?.top ?? 0) && box.bottom <= Math.min(window.innerHeight, panel?.bottom ?? window.innerHeight);
}

/**
 * Błąd zapisu bywa na górze długiego formularza, a przycisk na dole. Bez tego wygląda to tak, jakby „Zapisz” nie działało.
 * Gdy nowy komunikat pojawi się poza ekranem, przewijamy do niego. Komunikaty wczytane razem ze stroną zostawiamy w spokoju.
 */
export default function AlertReveal() {
  useEffect(() => {
    let frame = 0;
    const observer = new MutationObserver(records => {
      const fresh = records.flatMap(record => record.type === "characterData" ? [errorOf(record.target)] : record.addedNodes.length ? [errorOf(record.target), ...[...record.addedNodes].filter(node => node instanceof Element && node.matches(ERRORS))] : [])
        .find((node): node is Element => node instanceof Element && node.isConnected && Boolean(node.textContent?.trim()));
      if (!fresh) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!fresh.isConnected || isSeen(fresh)) return;
        fresh.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      });
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, []);
  return null;
}
