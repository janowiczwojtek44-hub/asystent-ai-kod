"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import AppIcon from "@/app/app-icon";

/** Tu lista i szczegóły są na zmianę, a nie obok siebie. Ta sama granica co w ui/workspace.css. */
export const onPhone = () => window.matchMedia("(max-width: 860px)").matches;

/** Inicjały osoby albo firmy, najwyżej dwie litery. */
export function initials(label: string) {
  const parts = label.replace(/[^\p{L}\p{N}\s.]/gu, " ").split(/[\s.]+/).filter(Boolean);
  return ((parts[0]?.[0] || "?") + (parts[1]?.[0] || "")).toUpperCase();
}
/** Stały kolor osoby: ta sama osoba ma zawsze ten sam, więc łatwiej ją znaleźć na liście. */
const HUES = ["#5b8def", "#e86fb5", "#fa9d67", "#74cfa2", "#b48cf2", "#4fb8d6", "#e0b04c", "#f08a80"];
export const hueOf = (label: string) => HUES[[...label].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7) % HUES.length];

export type Tone = "ok" | "accent" | "wait" | "error" | "idle";

/** Kółko na początku rzędu: ikona sprawy albo inicjały osoby. */
export function RowIcon({ icon, tone = "idle", size = 40 }: { icon: string; tone?: Tone; size?: number }) {
  return <span className={`ws-avatar${tone === "idle" ? "" : ` is-${tone}`}`} style={size === 40 ? undefined : { width: size, height: size }} aria-hidden="true"><AppIcon name={icon} size={Math.round(size * .47)} /></span>;
}
export function PersonIcon({ label, size = 40 }: { label: string; size?: number }) {
  return <span className="ws-avatar" style={{ ["--ch" as string]: hueOf(label), ...(size === 40 ? {} : { width: size, height: size }) }} aria-hidden="true">{initials(label)}</span>;
}

/** „⋯” z rzadszymi czynnościami. Zamyka się po wyborze, kliknięciu obok i klawiszem Esc. */
export function MoreMenu({ label = "Więcej opcji", children }: { label?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    // Esc zamyka samo menu, a nie razem z nim panel, w którym ono jest.
    const leave = (event: Event) => { if (event instanceof KeyboardEvent ? event.key !== "Escape" : box.current?.contains(event.target as Node)) return; if (event instanceof KeyboardEvent) event.preventDefault(); setOpen(false); };
    document.addEventListener("pointerdown", leave); document.addEventListener("keydown", leave);
    return () => { document.removeEventListener("pointerdown", leave); document.removeEventListener("keydown", leave); };
  }, [open]);
  return <div className="ws-menu" ref={box}>
    <button type="button" className="ws-icon-button" aria-label={label} aria-expanded={open} onClick={() => setOpen(value => !value)}><AppIcon name="more" size={20} /></button>
    {open && <div className="ws-menu-list" onClick={event => { if ((event.target as HTMLElement).closest("button, a")) setOpen(false); }}>{children}</div>}
  </div>;
}

/** Zamknięcie wysuniętego panelu (ui/drawer.tsx), jeśli ta część ekranu w nim jest. */
export const InDrawer = createContext<(() => void) | null>(null);

/** Nagłówek szczegółów: powrót albo zamknięcie panelu, ikona, nazwa i czynności. */
export function PaneHead({ icon, title, sub, actions, onBack, backLabel = "Wróć do listy" }: { icon?: ReactNode; title: ReactNode; sub?: ReactNode; actions?: ReactNode; onBack?: () => void; backLabel?: string }) {
  const close = useContext(InDrawer);
  return <header className="ws-head">
    {onBack && !close && <button type="button" className="ws-back" onClick={onBack} aria-label={backLabel}><AppIcon name="arrow-left-01" size={20} /></button>}
    {icon}
    <div className="ws-head-who"><h2>{title}</h2>{sub && <p>{sub}</p>}</div>
    {actions && <div className="ws-head-actions">{actions}</div>}
    {close && <button type="button" className="ui-sheet-close" aria-label="Zamknij" onClick={onBack || close}><span aria-hidden="true">×</span></button>}
  </header>;
}

/** Kafelki pod wspólnym nagłówkiem. Długą grupę pokazujemy w części, a resztę jednym kliknięciem. */
export function TileGroup<T>({ title, items, first = 8, className = "", children }: { title: string; items: T[]; first?: number; className?: string; children: (item: T) => ReactNode }) {
  const [all, setAll] = useState(false), list = all ? items : items.slice(0, first);
  if (!items.length) return null;
  return <section className="ws-section"><h2>{title}<span>{items.length}</span></h2>
    <div className={`tiles${className && ` ${className}`}`}>{list.map(children)}</div>
    {list.length < items.length && <button type="button" className="text-button" onClick={() => setAll(true)}>Pokaż wszystkie ({items.length})</button>}
  </section>;
}
