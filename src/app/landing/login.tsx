"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import AuthPanel, { type AuthMode } from "@/app/auth-panel";

const HASHES: Record<string, AuthMode> = { "#logowanie": "signin", "#zaloz-konto": "signup" };

/**
 * Logowanie i zakładanie konta w oknie nad stroną. Otwierają je zwykłe linki #logowanie i #zaloz-konto, więc działa też adres
 * wysłany komuś w wiadomości. `state` to wynik kliknięcia w link z e-maila albo powrót z ekranu, który wymaga konta.
 */
export default function Login({ state, access, next }: { state?: string; access?: string; next?: string }) {
  const dialog = useRef<HTMLDialogElement>(null), [mode, setMode] = useState<AuthMode | null>(null);
  const open = useCallback((wanted: AuthMode) => { setMode(wanted); if (dialog.current && !dialog.current.open) dialog.current.showModal(); }, []);
  useEffect(() => {
    const read = () => { const wanted = HASHES[window.location.hash]; if (wanted) open(wanted); };
    if (HASHES[window.location.hash]) read(); else if (state || access) open(state === "check-email" || state === "expired" ? "signup" : "signin");
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [open, state, access]);
  const closed = () => { setMode(null); if (HASHES[window.location.hash]) window.history.replaceState(null, "", window.location.pathname + window.location.search); };
  return <dialog ref={dialog} className="login" aria-labelledby="auth-title" onClose={closed} onClick={event => { if (event.target === dialog.current) dialog.current?.close(); }}>
    {mode && <div className="login-box"><button type="button" className="login-close" onClick={() => dialog.current?.close()} aria-label="Zamknij">×</button>
      <AuthPanel key={mode} initialMode={mode} authState={state} accessState={access} next={next} /></div>}
  </dialog>;
}
