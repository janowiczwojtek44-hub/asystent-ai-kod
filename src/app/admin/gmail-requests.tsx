"use client";

import { useCallback, useEffect, useState } from "react";
import { errorText } from "@/lib/ui/error-text.mjs";

type Request = { organization_id: string; organization_name: string; gmail_address: string; status: string; requested_at: string; approved_at: string | null };

/**
 * Zgłoszenia kont Gmail. Dopóki aplikacja Google jest w trybie testowym, każdy adres
 * trzeba dodać ręcznie: Google Cloud → Ekran zgody OAuth → Użytkownicy testowi.
 */
export default function GmailRequests() {
  const [items, setItems] = useState<Request[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [copied, setCopied] = useState("");

  const load = useCallback(async () => {
    const response = await fetch("/api/admin/gmail-requests", { cache: "no-store" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) { setError(payload.error || "Nie udało się pobrać zgłoszeń."); return; }
    setError(""); setItems(payload.requests || []);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function update(organizationId: string, action: "approve" | "reopen") {
    setBusy(organizationId);
    try {
      const response = await fetch("/api/admin/gmail-requests", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ organizationId, action }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Nie udało się zapisać.");
      await load();
    } catch (cause) { setError(errorText(cause, "Nie udało się zapisać.")); }
    finally { setBusy(""); }
  }
  async function copy(address: string) {
    try { await navigator.clipboard.writeText(address); setCopied(address); window.setTimeout(() => setCopied(""), 1500); } catch { /* schowek niedostępny */ }
  }

  const pending = items.filter(item => item.status === "pending");
  const approved = items.filter(item => item.status === "approved");
  return <section className="admin-org-card admin-customer-section gmail-requests" id="gmail-requests" aria-labelledby="gmail-requests-title">
    <div className="gmail-requests-head">
      <h2 id="gmail-requests-title">Zgłoszenia Gmail {pending.length > 0 && <span className="gmail-requests-count">{pending.length}</span>}</h2>
      <a className="text-button" href="https://console.cloud.google.com/auth/audience" target="_blank" rel="noreferrer">Otwórz listę testerów Google</a>
    </div>
    <p className="gmail-requests-hint">Skopiuj adres, dodaj go w Google Cloud (Odbiorcy → Użytkownicy testowi → Dodaj), a potem kliknij „Dodałem — zatwierdź”. Klient od razu zobaczy aktywny przycisk „Połącz Gmail”.</p>
    {error && <div className="form-message error" role="alert">{error}</div>}
    {pending.length === 0 ? <p className="gmail-requests-empty">Brak nowych zgłoszeń.</p> : <ul className="gmail-requests-list">
      {pending.map(item => <li key={item.organization_id}>
        <div><strong>{item.gmail_address}</strong><small>{item.organization_name} · {new Date(item.requested_at).toLocaleString("pl-PL")}</small></div>
        <div className="gmail-requests-actions">
          <button type="button" className="secondary-button" onClick={() => void copy(item.gmail_address)}>{copied === item.gmail_address ? "Skopiowano" : "Kopiuj adres"}</button>
          <button type="button" className="primary-button" disabled={busy === item.organization_id} onClick={() => void update(item.organization_id, "approve")}>Dodałem — zatwierdź</button>
        </div>
      </li>)}
    </ul>}
    {approved.length > 0 && <details className="gmail-requests-done"><summary>Zatwierdzone w ostatnich 30 dniach ({approved.length})</summary>
      <ul className="gmail-requests-list">{approved.map(item => <li key={item.organization_id}>
        <div><strong>{item.gmail_address}</strong><small>{item.organization_name} · zatwierdzono {item.approved_at ? new Date(item.approved_at).toLocaleString("pl-PL") : ""}</small></div>
        <button type="button" className="text-button" disabled={busy === item.organization_id} onClick={() => void update(item.organization_id, "reopen")}>Cofnij</button>
      </li>)}</ul>
    </details>}
  </section>;
}
