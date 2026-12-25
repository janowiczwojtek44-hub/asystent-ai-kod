"use client";

import { useRef, type ReactNode } from "react";
import { ToastHost } from "@/app/ui";
import Leaves from "@/app/ui/leaves";
import { useModal } from "@/app/ui/sheet";
import { InDrawer } from "@/app/ui/workspace";

/**
 * Otwarta rzecz z siatki albo kartoteki: wysuwa się z prawej, a na telefonie od dołu.
 * W środku jest zwykła część ekranu (.ws-pane), a jej nagłówek dostaje przycisk zamknięcia.
 * O niezapisane zmiany pyta ten, kto podaje `onClose`.
 */
export default function Drawer({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useModal(ref, true);
  // Pola zapisywane po wyjściu z nich mają się zapisać także wtedy, gdy ktoś zamyka panel klawiszem Esc.
  const close = () => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); onClose(); };
  return <dialog ref={ref} className="ui-sheet" aria-label={label} onCancel={event => { if (event.target !== event.currentTarget) return; event.preventDefault(); close(); }} onMouseDown={event => { if (event.target === ref.current) close(); }}>
    <div className="ui-sheet-panel is-pane"><InDrawer.Provider value={close}>{children}</InDrawer.Provider></div>
    <ToastHost />
    <Leaves />
  </dialog>;
}
