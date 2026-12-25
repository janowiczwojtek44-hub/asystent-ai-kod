"use client";
import { useEffect, useState } from "react";
import { useConfirm } from "@/app/use-confirm";
import { errorText } from "@/lib/ui/error-text.mjs";

type ProviderData = {
  controls: Array<{ provider: string; enabled: boolean; experimental: boolean }>;
  models: Array<{ provider: string; model: string; enabled: boolean }>;
  stats: { connectedOrganizations: number; requests30d: number; failed30d: number };
  organizations: Array<{ organizationId: string; name: string; model: string; status: string; lastErrorCode: string | null; lastTestedAt: string | null }>;
};
export default function AdminAiProviderControls() {
  const [ask, confirmDialog] = useConfirm();
  const [data, setData] = useState<ProviderData | null>(null); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  async function load() { const response = await fetch("/api/admin/ai", { cache: "no-store" }); const result = await response.json(); if (!response.ok) throw new Error(result.error || "Nie udało się pobrać danych AI."); setData(result); }
  useEffect(() => { void load().catch(cause => setError(errorText(cause, "Błąd."))); }, []);
  async function update(body: unknown) { setBusy(true); setError(""); try { const response = await fetch("/api/admin/ai", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); const result = await response.json(); if (!response.ok) throw new Error(result.error || "Nie udało się zmienić ustawienia."); await load(); } catch (cause) { setError(errorText(cause, "Błąd.")); } finally { setBusy(false); } }
  const control = data?.controls.find(item => item.provider === "openrouter");
  return <section className="admin-org-card admin-customer-section" id="ai-provider-controls">
    {confirmDialog}
    <div className="eyebrow">Dostawcy AI</div><h2>BYOK i OpenRouter</h2><p>Włącznik globalny blokuje generowanie dla wszystkich organizacji. Klucze klientów są niewidoczne dla administratora.</p>
    {error && <div className="form-message error" role="alert">{error}</div>}
    {!data ? <p>Wczytuję…</p> : <>
      <div className="admin-metric-grid"><article><strong>{data.stats.connectedOrganizations}</strong><span>organizacji z konfiguracją</span></article><article><strong>{data.stats.requests30d}</strong><span>zapytań · 30 dni</span></article><article><strong>{data.stats.failed30d}</strong><span>błędów · 30 dni</span></article></div>
      <div className="admin-feature-list"><label><span><strong>OpenRouter {control?.experimental ? "· eksperymentalny" : ""}</strong><small>Klucze organizacji są szyfrowane i nie są pokazywane w panelu.</small></span><input type="checkbox" role="switch" checked={control?.enabled === true} disabled={busy} onChange={event => void update({ action: "provider", enabled: event.target.checked })} /></label></div>
      {data.models.length > 0 && <><h3>Wyłączenia modeli</h3>{data.models.map(item => <label className="admin-model-control" key={`${item.provider}:${item.model}`}><span>{item.model}</span><input type="checkbox" role="switch" checked={item.enabled} disabled={busy} onChange={event => void update({ action: "model", model: item.model, enabled: event.target.checked })} /></label>)}</>}
      <h3>Organizacje z problemem połączenia</h3>{data.organizations.length ? data.organizations.map(item => <p key={item.organizationId}><strong>{item.name}</strong> · {item.model} · {item.lastErrorCode || "wymaga testu"}</p>) : <p>Brak zgłoszonych błędów.</p>}
      <button className="secondary-button" disabled={busy} onClick={async () => { if (!await ask("Przed rotacją dodaj nowy klucz do AI_PROVIDER_ENCRYPTION_KEYS jako aktywny i zachowaj wszystkie stare klucze. Uruchomić ponowne szyfrowanie wszystkich zapisanych kluczy?")) return; setBusy(true); try { const response = await fetch("/api/admin/ai/rotate", { method: "POST" }); const result = await response.json(); if (!response.ok) throw new Error(result.error || "Rotacja nie powiodła się."); window.alert(`Zaszyfrowano ponownie klucze dla ${result.rotated} organizacji.`); await load(); } catch (cause) { setError(errorText(cause, "Rotacja nie powiodła się.")); } finally { setBusy(false); } }}>Rotuj klucz szyfrujący…</button>
    </>}
  </section>;
}
