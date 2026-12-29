"use client";

import { useEffect, useState } from "react";
import { useConfirm } from "@/app/use-confirm";
import { planLabel, usageLabel, usd, type AiCosts } from "@/lib/admin/ai-costs.mjs";
import { errorText } from "@/lib/ui/error-text.mjs";

type Data = { enabled: boolean; keyReady: boolean; costs: AiCosts };

/** Ile AI kosztuje w tym miesiącu, firma po firmie, i jeden wyłącznik dla wszystkich. */
export default function AdminAiCosts() {
  const [ask, confirmDialog] = useConfirm();
  const [data, setData] = useState<Data | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  async function load() {
    const response = await fetch("/api/admin/ai", { cache: "no-store" }), result = await response.json();
    if (!response.ok) throw new Error(result.error);
    setData(result);
  }
  useEffect(() => { void load().catch(cause => setError(errorText(cause, "Nie udało się pobrać kosztów AI."))); }, []);
  async function change(enabled: boolean) {
    if (!enabled && !await ask("Zatrzymać asystenta u wszystkich firm z planem i na okresie próbnym? Wiadomości będą przychodzić dalej, tylko nikt na nie nie odpisze, dopóki go nie włączysz.")) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/admin/ai", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "provider", enabled }) }), result = await response.json();
      if (!response.ok) throw new Error(result.error);
      await load();
    } catch (cause) { setError(errorText(cause, "Nie udało się tego zapisać.")); }
    setBusy(false);
  }
  const costs = data?.costs;
  return <section className="admin-audit" id="ai-costs">{confirmDialog}
    <div className="section-heading"><div><div className="eyebrow">Od pierwszego dnia miesiąca</div><h2>Koszt AI</h2></div></div>
    {error && <div className="form-message error" role="alert">{error}</div>}
    {!data || !costs ? !error && <p>Wczytuję…</p> : <>
      {!data.keyReady && <div className="form-message error" role="alert">Na serwerze nie ma klucza OPENROUTER_API_KEY, więc asystent nie pisze u żadnej firmy z planem ani na próbie.</div>}
      <div className="admin-metric-grid">
        <article><strong>{usd(costs.totalUsd)}</strong><span>wszystkie firmy razem</span></article>
        <article><strong>{usd(costs.trialSpentTodayUsd)}</strong><span>okresy próbne dzisiaj, z limitu {usd(costs.trialPoolUsd)} na dobę</span></article>
        <article><strong>{costs.trialsActive}</strong><span>firm na okresie próbnym</span></article>
      </div>
      {costs.firms.length ? <div className="admin-audit-list">{costs.firms.map(firm => <article key={firm.id}><div><strong>{firm.name}</strong><small>{planLabel(firm)}</small></div><span>{usageLabel(firm)}</span></article>)}</div> : <p>W tym miesiącu asystent nie pisał jeszcze dla żadnej firmy.</p>}
      <label className="pkg-feature pkg-feature-flat"><span><strong>Asystent pisze</strong><small>Jeden wyłącznik dla wszystkich planów i prób. Firmy z własnym płatnym kluczem piszą dalej.</small></span>
        <input type="checkbox" role="switch" className="ios-switch" checked={data.enabled} disabled={busy} onChange={event => void change(event.target.checked)} aria-label={`${data.enabled ? "Wyłącz" : "Włącz"} asystenta u wszystkich firm`} /></label>
    </>}
  </section>;
}
