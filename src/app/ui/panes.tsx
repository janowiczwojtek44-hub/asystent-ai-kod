"use client";

import { Children, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import AppIcon from "@/app/app-icon";
import { PaneHead, type Tone } from "@/app/ui/workspace";

export type Pane = {
  /** Trafia do adresu po #, więc linki z innych ekranów otwierają od razu właściwą część. */
  id: string; title: string; /** Jedno zdanie: do czego to jest. */ hint: string;
  icon: string; /** Znak firmy zamiast naszej ikony. */ glyph?: ReactNode; /** Kolor ikony, jak na ekranie telefonu. */ color: string;
  state?: { tone: Tone; label: string }; group: string; content: ReactNode;
};
const Badge = ({ pane, size }: { pane: Pane; size: number }) => <span className="app-badge" style={{ ["--app" as string]: pane.color, width: size, height: size }} aria-hidden="true">{pane.glyph || <AppIcon name={pane.icon} size={Math.round(size * .5)} />}</span>;

/**
 * Konta jak aplikacje na ekranie telefonu: ikona, nazwa i stan. Kliknięte otwiera się na całą szerokość, bo ma kroki do przejścia.
 * Wszystkie części są od razu na stronie, tylko niewidoczne, więc wyjście i powrót nie gubi wpisanych danych.
 */
export function Panes({ panes, start = "", aside, foot }: { panes: Pane[]; /** Część otwarta na wejściu. */ start?: string; /** Pod kaflami. */ aside?: ReactNode; /** Pod każdą otwartą częścią. */ foot?: ReactNode }) {
  const find = useCallback((id: string) => panes.find(pane => pane.id === id)?.id || "", [panes]);
  const [current, setCurrent] = useState(() => find(start));
  const box = useRef<HTMLDivElement>(null), known = useRef(find);
  known.current = find;

  useEffect(() => {
    const follow = () => {
      const id = known.current(decodeURIComponent(window.location.hash.slice(1)));
      if (id) { setCurrent(id); requestAnimationFrame(() => window.scrollTo({ top: 0 })); }
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);

  /** Bez wpisu w historii: „Wstecz” ma wracać do poprzedniego ekranu, a nie do poprzedniej części. */
  const go = (id: string, address: string, focus: string) => {
    setCurrent(id);
    window.history.replaceState(window.history.state, "", address);
    requestAnimationFrame(() => { window.scrollTo({ top: 0 }); box.current?.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true }); });
  };
  const show = (id: string) => go(id, `#${id}`, `#${id} .ws-back`);
  const back = () => go("", window.location.pathname + window.location.search, `[data-pane-link="${current}"]`);
  const groups = [...new Set(panes.map(pane => pane.group))];

  return <div ref={box} className={`apps${current ? " is-open" : ""}`}>
    <div className="apps-grid" hidden={Boolean(current)}>
      {groups.map(group => <section key={group} className="ws-section"><h2>{group}</h2>
        <div className="tiles">{panes.filter(pane => pane.group === group).map(pane => <button key={pane.id} type="button" className="tile app-tile" data-pane-link={pane.id} onClick={() => show(pane.id)}>
          <Badge pane={pane} size={54} />
          <strong>{pane.title}</strong>
          <span>{pane.hint}</span>
          {pane.state && <span className={`ws-state is-${pane.state.tone}`}>{pane.state.label}</span>}
        </button>)}</div>
      </section>)}
      {aside}
    </div>
    {panes.map(pane => <section key={pane.id} id={pane.id} className="ws-card ws-pane" hidden={pane.id !== current} aria-label={pane.title}>
      <PaneHead icon={<Badge pane={pane} size={42} />} title={pane.title} sub={pane.hint} onBack={back} backLabel="Wróć do wszystkich kont" actions={pane.state && <span className={`ws-state is-${pane.state.tone}`}>{pane.state.label}</span>} />
      {/* Treść składa serwer i przychodzi jako lista bez kluczy, więc nadajemy je tutaj. */}
      <div className="ws-body">{Children.toArray(pane.content)}</div>
      {foot && <footer className="ws-card-foot">{foot}</footer>}
    </section>)}
  </div>;
}
