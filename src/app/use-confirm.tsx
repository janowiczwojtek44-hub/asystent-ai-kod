"use client";

import { useCallback, useState } from "react";
import Leaves from "@/app/ui/leaves";
import OnTop from "@/app/ui/on-top";

/**
 * In-app replacement for window.confirm(): native dialogs freeze the page,
 * some browsers suppress them, and they cannot be styled.
 * Usage: const [ask, confirmDialog] = useConfirm(); … if (!await ask("…")) return; … render {confirmDialog}.
 */
export function useConfirm() {
  const [box, setBox] = useState<{ text: string; resolve: (yes: boolean) => void } | null>(null);
  const ask = useCallback((text: string) => new Promise<boolean>(resolve => setBox({ text, resolve })), []);
  const answer = (yes: boolean) => { box?.resolve(yes); setBox(null); };
  const dialog = box ? <OnTop><div className="inbox-confirm-backdrop" role="presentation" onClick={() => answer(false)}>
    <div className="inbox-confirm" role="alertdialog" aria-modal="true" aria-labelledby="app-confirm-text" onClick={event => event.stopPropagation()} onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); answer(false); } }}>
      <p id="app-confirm-text">{box.text}</p>
      <div className="inbox-confirm-actions"><button type="button" className="secondary-button" onClick={() => answer(false)}>Anuluj</button><button type="button" className="primary-button" autoFocus onClick={() => answer(true)}>Tak, potwierdzam</button></div>
    </div>
    <Leaves />
  </div></OnTop> : null;
  return [ask, dialog] as const;
}
