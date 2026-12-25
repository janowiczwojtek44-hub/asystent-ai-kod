"use client";

import { useEffect, useState, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import AppIcon from "@/app/app-icon";

const STORAGE_KEY = "asystent-ai-theme";
type Theme = "light" | "dark";

function applyTheme(theme: Theme, animate = false) {
  const root = document.documentElement;
  if (animate) {
    root.classList.add("theme-transition");
    window.setTimeout(() => root.classList.remove("theme-transition"), 320);
  }
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}

/** Nowe kolory rozlewają się kołem od przycisku. Bez obsługi w przeglądarce zostaje zwykłe przenikanie. */
function spreadFrom(button: HTMLElement, change: (animate: boolean) => void) {
  const root = document.documentElement;
  if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return change(true);
  const { left, top, width, height } = button.getBoundingClientRect(), x = left + width / 2, y = top + height / 2;
  const reach = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  root.dataset.reveal = "";
  const transition = document.startViewTransition(() => flushSync(() => change(false)));
  transition.ready.then(() => root.animate({ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${reach}px at ${x}px ${y}px)`] },
    { duration: 640, easing: "cubic-bezier(.32, .72, 0, 1)", pseudoElement: "::view-transition-new(root)" })).catch(() => undefined);
  transition.finished.finally(() => { delete root.dataset.reveal; });
}

export default function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>("dark");

  useEffect(() => {
    let stored: string | null = null;
    try { stored = window.localStorage.getItem(STORAGE_KEY); } catch { /* The dark default remains when storage is blocked. */ }
    const initial: Theme = stored === "light" ? "light" : "dark";
    setTheme(initial);
    applyTheme(initial);
  }, []);

  function toggleTheme(event: MouseEvent<HTMLButtonElement>) {
    const next: Theme = theme === "dark" ? "light" : "dark";
    spreadFrom(event.currentTarget, animate => { setTheme(next); applyTheme(next, animate); });
    try { window.localStorage.setItem(STORAGE_KEY, next); } catch { /* Keep the current page theme if storage is unavailable. */ }
  }

  return <button type="button" className="theme-toggle" onClick={toggleTheme}
    aria-label={`Włącz ${theme === "dark" ? "jasny" : "ciemny"} motyw`}
    title={`Włącz ${theme === "dark" ? "jasny" : "ciemny"} motyw`} aria-pressed={theme === "dark"}>
    <AppIcon name={theme === "dark" ? "sun" : "moon"} size={20} />
  </button>;
}
