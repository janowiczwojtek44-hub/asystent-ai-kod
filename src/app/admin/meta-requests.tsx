"use client";

import { useCallback, useEffect, useState } from "react";
import { facebookProfileHandle } from "@/lib/integrations/meta-access.mjs";
import { errorText } from "@/lib/ui/error-text.mjs";

type Request = { organization_id: string; organization_name: string; profile_url: string; status: string; requested_at: string; invited_at: string | null };

/**
 * Zgłoszenia Facebooka. Dopóki aplikacja Meta nie przejdzie weryfikacji, każdą osobę trzeba
 * dodać ręcznie: developers.facebook.com → Twoja aplikacja → Role → Dodaj osoby → Testerzy.
 */
export default function MetaRequests({ rolesUrl }: { rolesUrl: string }) {
  const [items, setItems] = useState<Request[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [copied, setCopied] = useState("");

  const load = useCallback(async () => {
    const response = await fetch("/api/admin/meta-requests", { cache: "no-store" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) { setError(payload.error || "Nie udało się pobrać zgłoszeń."); return; }
    setError(""); setItems(payload.requests || []);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function update(organizationId: string, action: "invite" | "reopen") {
    setBusy(organizationId);
    try {
      const response = await fetch("/api/admin/meta-requests", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ organizationId, action }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Nie udało się zapisać.");
      await load();
    } catch (cause) { setError(errorText(cause, "Nie udało się zapisać.")); }
    finally { setBusy(""); }
  }
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setCopied(value); window.setTimeout(() => setCopied(""), 1500); } catch { /* schowek niedostępny */ }
  }

  const pending = items.filter(item => item.status === "pending");
  const invited = items.filter(item => item.status === "invited");
  return <section className="admin-org-card admin-customer-section gmail-requests" id="meta-requests" aria-labelledby="meta-requests-title">
    <div className="gmail-requests-head">
      <h2 id="meta-requests-title">Zgłoszenia Facebook {pending.length > 0 && <span className="gmail-requests-count">{pending.length}</span>}</h2>
      <a className="text-button" href={rolesUrl} target="_blank" rel="noreferrer">Otwórz role aplikacji Meta</a>
    </div>
    <p className="gmail-requests-hint">Skopiuj nazwę profilu, w Meta kliknij „Dodaj osoby” → „Testerzy” i wklej ją. Potem kliknij tu „Zaprosiłem”. Klient zobaczy przycisk akceptacji zaproszenia i „Połącz Facebook”. Gdy Meta nie pozwala dodać osoby, zwykle nie ma ona jeszcze konta dewelopera.</p>
    {error && <div className="form-message error" role="alert">{error}</div>}
    {pending.length === 0 ? <p className="gmail-requests-empty">Brak nowych zgłoszeń.</p> : <ul className="gmail-requests-list">
      {pending.map(item => {
        const handle = facebookProfileHandle(item.profile_url);
        return <li key={item.organization_id}>
          <div><strong><a href={item.profile_url} target="_blank" rel="noreferrer">{handle || item.profile_url}</a></strong><small>{item.organization_name} · {new Date(item.requested_at).toLocaleString("pl-PL")}</small></div>
          <div className="gmail-requests-actions">
            <button type="button" className="secondary-button" onClick={() => void copy(handle || item.profile_url)}>{copied === (handle || item.profile_url) ? "Skopiowano" : "Kopiuj nazwę"}</button>
            <button type="button" className="primary-button" disabled={busy === item.organization_id} onClick={() => void update(item.organization_id, "invite")}>Zaprosiłem</button>
          </div>
        </li>;
      })}
    </ul>}
    {invited.length > 0 && <details className="gmail-requests-done"><summary>Zaproszeni w ostatnich 30 dniach ({invited.length})</summary>
      <ul className="gmail-requests-list">{invited.map(item => <li key={item.organization_id}>
        <div><strong>{facebookProfileHandle(item.profile_url) || item.profile_url}</strong><small>{item.organization_name} · zaproszono {item.invited_at ? new Date(item.invited_at).toLocaleString("pl-PL") : ""}</small></div>
        <button type="button" className="text-button" disabled={busy === item.organization_id} onClick={() => void update(item.organization_id, "reopen")}>Cofnij</button>
      </li>)}</ul>
    </details>}
  </section>;
}
