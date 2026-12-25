"use client";

import { useEffect, useState } from "react";
import { pluralPl } from "@/lib/plural-pl.mjs";
import { errorText } from "@/lib/ui/error-text.mjs";

type Summary = {
  event_count: number;
  succeeded_count: number;
  failed_count: number;
  input_tokens: number;
  output_tokens: number;
  priced_event_count: number;
  estimated_cost_usd: number | null;
};

export default function UsageSummary() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    fetch("/api/usage", { cache: "no-store" })
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Nie można odczytać użycia AI.");
        setSummary(result.summary);
      })
      .catch(cause => setError(errorText(cause, "Nie można odczytać użycia AI.")));
  }, []);

  return <section className="integration-section">
    <div className="section-heading"><div><h2>Zużycie AI, ostatnie 30 dni</h2></div></div>
    {error && <div className="form-message error" role="alert">{error}</div>}
    {!summary && !error && <p className="integration-note">Wczytuję…</p>}
    {summary && <div className="usage-summary-grid">
      <article><strong>{summary.event_count.toLocaleString("pl-PL")}</strong><span>{pluralPl(summary.event_count, ["użycie", "użycia", "użyć"])} AI</span></article>
      <article><strong>{(summary.input_tokens + summary.output_tokens).toLocaleString("pl-PL")}</strong><span>tokenów, czyli kawałków tekstu</span></article>
      <article><strong>{summary.failed_count.toLocaleString("pl-PL")}</strong><span>{pluralPl(summary.failed_count, ["nieudane użycie", "nieudane użycia", "nieudanych użyć"])}</span></article>
      <article><strong>{summary.estimated_cost_usd === null ? "Nieznany" : new Intl.NumberFormat("pl-PL", { style: "currency", currency: "USD" }).format(summary.estimated_cost_usd)}</strong><span>szacowany koszt u dostawcy AI</span></article>
      <p className="field-hint">Darmowe modele nic nie kosztują. Koszt liczymy tylko tam, gdzie znamy cenę modelu.</p>
    </div>}
  </section>;
}
