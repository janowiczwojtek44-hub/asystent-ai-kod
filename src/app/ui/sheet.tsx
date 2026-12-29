"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ToastHost } from "@/app/ui";
import Leaves from "@/app/ui/leaves";
import { usePill } from "@/app/ui/use-pill";

/** Otwiera natywne okno nad stroną, a po zamknięciu oddaje fokus temu, co było kliknięte. */
export function useModal(ref: RefObject<HTMLDialogElement | null>, open: boolean) {
  useEffect(() => {
    const node = ref.current;
    if (!open || !node) return;
    const previous = document.activeElement as HTMLElement | null;
    if (!node.open) node.showModal();
    // Na telefonie nie otwieramy od razu klawiatury.
    if (window.matchMedia("(pointer: fine)").matches) node.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => { if (node.open) node.close(); previous?.focus?.(); };
  }, [ref, open]);
}

/**
 * Panel z formularzem lub szczegółami: z prawej na komputerze, od dołu na telefonie. `center`: na komputerze na środku, do oglądania.
 * Natywny <dialog> pilnuje fokusu i klawisza Esc. `dirty` pyta przed utratą wpisanych danych,
 * ale stopka z „Zapisz” zostaje na miejscu: pytanie pokazuje się nad nią i znika, gdy ktoś wraca do formularza.
 */
export function Sheet({ open, title, description, onClose, footer, children, dirty = false, wide = false, center = false }: {
  open: boolean; title: ReactNode; description?: ReactNode; onClose: () => void; footer?: ReactNode; children: ReactNode; dirty?: boolean; wide?: boolean; center?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null), [asking, setAsking] = useState(false);
  useModal(ref, open);
  useEffect(() => { if (!open) setAsking(false); }, [open]);
  if (!open) return null;
  const leave = () => dirty ? setAsking(true) : onClose(), stay = () => setAsking(false);
  // „cancel” wysyła też pole pliku, gdy ktoś zamknie wybór zdjęć. To nie jest zamknięcie panelu.
  return <dialog ref={ref} className="ui-sheet" aria-labelledby="ui-sheet-title" onCancel={event => { if (event.target !== event.currentTarget) return; event.preventDefault(); leave(); }} onMouseDown={event => { if (event.target === ref.current) leave(); }}>
    <div className={`ui-sheet-panel ${wide ? "is-wide" : center ? "is-center" : ""}`}>
      <header className="ui-sheet-head">
        <div><h2 id="ui-sheet-title">{title}</h2>{description && <p>{description}</p>}</div>
        <button type="button" className="ui-sheet-close" aria-label="Zamknij" onClick={leave}><span aria-hidden="true">×</span></button>
      </header>
      <div className="ui-sheet-body" onClickCapture={stay} onInputCapture={stay}>{children}</div>
      {(asking || footer) && <div className="ui-sheet-end">
        {asking && <div className="ui-sheet-ask" role="alert"><p>Masz niezapisane zmiany.</p><button type="button" className="text-button danger-text" onClick={() => { setAsking(false); onClose(); }}>Zamknij bez zapisu</button><button type="button" className="text-button" onClick={stay}>Wróć</button></div>}
        {footer && <footer className="ui-sheet-foot">{footer}</footer>}
      </div>}
    </div>
    <ToastHost />
    <Leaves />
  </dialog>;
}

/** Przełącznik widoku: kilka krótkich opcji obok siebie. */
export function Segmented<T extends string>({ label, options, value, onChange, className = "" }: { label: string; options: Array<{ value: T; label: ReactNode }>; value: T; onChange: (value: T) => void; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  usePill(box, '[aria-pressed="true"]', value);
  return <div ref={box} className={`ui-segmented ${className}`} role="group" aria-label={label}>
    {options.map(option => <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>;
}
