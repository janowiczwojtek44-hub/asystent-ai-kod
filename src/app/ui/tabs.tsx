"use client";

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { usePill } from "@/app/ui/use-pill";

export type TabItem<Key extends string> = { key: Key; label: ReactNode; /** Liczba przy nazwie; zero się nie pokazuje. */ count?: number | null; tone?: "call" | "problem" };

/**
 * Zakładki na górze ekranu, takie same w całej aplikacji. Strzałki przenoszą między nimi,
 * a na wąskim ekranie wybrana zakładka sama wjeżdża w pole widzenia.
 */
export default function Tabs<Key extends string>({ label, tabs, value, onChange, panelId }: {
  label: string; tabs: Array<TabItem<Key>>; value: Key; onChange: (key: Key) => void; /** Id panelu z treścią zakładki. */ panelId?: string;
}) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = strip.current, active = node?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (node && active) node.scrollTo({ left: active.offsetLeft - (node.clientWidth - active.offsetWidth) / 2, behavior: "smooth" });
  }, [value]);
  usePill(strip, '[aria-selected="true"]', value);
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = tabs.findIndex(tab => tab.key === value), last = tabs.length - 1;
    const target = event.key === "ArrowRight" ? (index === last ? 0 : index + 1) : event.key === "ArrowLeft" ? (index <= 0 ? last : index - 1) : event.key === "Home" ? 0 : event.key === "End" ? last : -1;
    if (target < 0) return;
    event.preventDefault();
    onChange(tabs[target].key);
    strip.current?.querySelectorAll<HTMLElement>('[role="tab"]')[target]?.focus();
  }
  // Gdy otwarty jest ekran spoza zakładek (np. ustawienia), klawiaturą wchodzi się na pierwszą.
  const reachable = tabs.some(tab => tab.key === value) ? value : tabs[0]?.key;
  return <div className="ui-tabs" role="tablist" aria-label={label} ref={strip} onKeyDown={onKeyDown}>
    {tabs.map(tab => <button key={tab.key} type="button" role="tab" id={panelId && `${panelId}-${tab.key}`} aria-controls={panelId} aria-selected={tab.key === value} tabIndex={tab.key === reachable ? 0 : -1} onClick={() => onChange(tab.key)}>
      {tab.label}{Boolean(tab.count) && <em className={tab.tone ? `is-${tab.tone}` : undefined}>{tab.count}</em>}
    </button>)}
  </div>;
}
