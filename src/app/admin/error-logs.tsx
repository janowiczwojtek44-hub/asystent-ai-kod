"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { errorText } from "@/lib/ui/error-text.mjs";

type ErrorLog = { error_id: number; organization_id: string | null; organization_name: string | null; severity: string; category: string; error_code: string; route: string; occurred_at: string };
const categories = ["application", "auth", "database", "ai", "integration", "storage"];

export default function AdminErrorLogs() {
  const [logs, setLogs] = useState<ErrorLog[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [from, setFrom] = useState(""); const [to, setTo] = useState(""); const [category, setCategory] = useState("");
  const refresh = useCallback(async (filters: { from: string; to: string; category: string } = { from, to, category }) => {
    setLoading(true); setError("");
    try {
      const query = new URLSearchParams();
      if (filters.from) query.set("from", new Date(`${filters.from}T00:00:00.000Z`).toISOString());
      if (filters.to) query.set("to", new Date(`${filters.to}T23:59:59.999Z`).toISOString());
      if (filters.category) query.set("category", filters.category);
      const response = await fetch(`/api/admin/errors?${query}`, { cache: "no-store" }); const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Nie udało się pobrać logów.");
      setLogs(payload.logs || []);
    } catch (cause) { setError(errorText(cause, "Nie udało się pobrać logów.")); }
    finally { setLoading(false); }
  }, [from, to, category]);
  useEffect(() => { void refresh(); }, [refresh]);
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void refresh(); }
  return <section className="admin-org-card admin-customer-section" id="error-logs">
    <div className="eyebrow">Bezpieczne zdarzenia serwerowe</div><h2>Logi błędów</h2>
    <p>Zapisywane są tylko ustalone kody, kategoria, trasa i organizacja. Hasła, tokeny, treść żądań i stack trace’y nie są przechowywane.</p>
    <form className="admin-limit-grid" onSubmit={submit}><label>Od<input type="date" value={from} onChange={event=>setFrom(event.target.value)} /></label><label>Do<input type="date" value={to} onChange={event=>setTo(event.target.value)} /></label><label>Kategoria<select value={category} onChange={event=>setCategory(event.target.value)}><option value="">Wszystkie</option>{categories.map(item=><option key={item} value={item}>{item}</option>)}</select></label><button className="secondary-button" disabled={loading}>Filtruj</button></form>
    {error && <div className="form-message error" role="alert">{error}</div>}
    {loading ? <p>Wczytuję logi…</p> : logs.length ? <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Data</th><th>Poziom</th><th>Kategoria</th><th>Kod</th><th>Trasa</th><th>Organizacja</th></tr></thead><tbody>{logs.map(item=><tr key={item.error_id}><td>{new Date(item.occurred_at).toLocaleString("pl-PL")}</td><td><span className={`admin-pill ${item.severity === "critical" || item.severity === "error" ? "blocked" : "active"}`}>{item.severity}</span></td><td>{item.category}</td><td>{item.error_code}</td><td>{item.route}</td><td>{item.organization_name || "Brak / usunięta"}</td></tr>)}</tbody></table></div> : <p>Brak logów dla wybranych filtrów.</p>}
  </section>;
}
