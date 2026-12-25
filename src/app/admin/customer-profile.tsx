"use client";

import Link from "next/link";
import AdminNav from "@/app/admin/admin-nav";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { errorText } from "@/lib/ui/error-text.mjs";

type Customer = {
  user: { id: string; email: string; createdAt: string; lastSignInAt: string | null; blocked: boolean };
  organizations: Array<{ id: string; name: string; role: string; createdAt: string }>;
  usage: { requests30d: number; tokens30d: number; knownCost30dUsd: number; unknownCostEvents30d: number; lastActivityAt: string | null };
  usageHistory: Array<{ id: string; operation: string; model: string; inputTokens: number; outputTokens: number; estimatedCostUsd: number | null; status: string; createdAt: string }>;
  auditHistory: Array<{ id: number; organizationId: string | null; action: string; after: Record<string, unknown>; createdAt: string }>;
  payments: Array<{ id: string; organizationId: string; amount: number; currency: string; status: string; reference: string; paidAt: string; packageId: string; startsAt: string; endsAt: string | null }>;
  packages: Array<{ package: string; organizationId: string; startsAt: string; endsAt: string | null; paymentId: string }>;
  features: { organization: Array<{ organization_id: string; feature_key: string; enabled: boolean; starts_at: string; ends_at: string | null }>; user: Array<{ organization_id: string; feature_key: string; enabled: boolean; starts_at: string; ends_at: string | null }> };
  note: string | null;
};
function when(v: string | null) { return v ? new Date(v).toLocaleString("pl-PL") : "Brak"; }

export default function AdminCustomerProfile({ userId }: { userId: string }) {
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const customerResponse = await fetch(`/api/admin/users/${userId}/profile`, { cache: "no-store" });
      const profile = await customerResponse.json();
      if (!customerResponse.ok) throw new Error(profile.error || "Nie udało się pobrać karty klienta.");
      setCustomer(profile);
    } catch (cause) { setError(errorText(cause, "Nie udało się pobrać karty klienta.")); }
    finally { setLoading(false); }
  }, [userId]);
  useEffect(() => { void load(); }, [load]);

  async function send(url: string, method: string, body: unknown, success: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Nie udało się zapisać zmiany.");
      setNotice(success); await load();
    } catch (cause) { setError(errorText(cause, "Nie udało się zapisać zmiany.")); }
    finally { setBusy(false); }
  }

  function saveNote(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const form = new FormData(event.currentTarget); void send("/api/admin/customer-notes", "PUT", { userId, note: String(form.get("note") || "") }, "Zapisano notatkę w audycie."); }
  if (loading && !customer) return <main className="admin-shell"><p>Wczytuję kartę klienta…</p></main>;
  if (!customer) return <main className="admin-shell"><div className="form-message error">{error || "Nie znaleziono klienta."}</div><Link href="/admin/users" className="secondary-button">← Użytkownicy</Link></main>;

  return <main className="admin-shell">
    <header className="admin-header"><div><div className="eyebrow">Karta klienta</div><h1>{customer.user.email}</h1><p>{customer.user.id} · konto {customer.user.blocked ? "zablokowane" : "aktywne"}</p></div><Link href="/admin/users" className="secondary-button">← Użytkownicy</Link></header>
    <AdminNav current="users" />
    {error && <div className="form-message error" role="alert">{error}</div>}{notice && <div className="form-message success" role="status">{notice}</div>}
    <section className="admin-customer-grid">
      <article className="admin-org-card"><h2>Dane konta</h2><dl><dt>Rejestracja</dt><dd>{when(customer.user.createdAt)}</dd><dt>Ostatnie logowanie</dt><dd>{when(customer.user.lastSignInAt)}</dd><dt>Ostatnia aktywność AI</dt><dd>{when(customer.usage.lastActivityAt)}</dd></dl></article>
      <article className="admin-org-card"><h2>Wykorzystanie AI · 30 dni</h2><p>{customer.usage.requests30d.toLocaleString("pl-PL")} operacji · {customer.usage.tokens30d.toLocaleString("pl-PL")} tokenów</p><p>Znany koszt: {customer.usage.knownCost30dUsd.toFixed(6)} USD; zdarzenia bez ceny: {customer.usage.unknownCostEvents30d}.</p></article>
    </section>
    <section className="admin-org-card admin-customer-section"><h2>Historia wykorzystania AI</h2>{customer.usageHistory.length ? <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Data</th><th>Operacja</th><th>Model</th><th>Tokeny</th><th>Koszt</th><th>Status</th></tr></thead><tbody>{customer.usageHistory.map(item=><tr key={item.id}><td>{when(item.createdAt)}</td><td>{item.operation}</td><td>{item.model}</td><td>{item.inputTokens+item.outputTokens}</td><td>{item.estimatedCostUsd === null ? "Brak ceny" : `${item.estimatedCostUsd.toFixed(6)} USD`}</td><td>{item.status}</td></tr>)}</tbody></table></div> : <p>Brak zapisanych wywołań.</p>}</section>
    <section className="admin-org-card admin-customer-section"><h2>Notatka administratora</h2><form className="admin-note-form" onSubmit={saveNote}><textarea name="note" maxLength={5000} defaultValue={customer.note || ""} rows={5} /><button className="secondary-button" disabled={busy}>Zapisz notatkę</button></form></section>
    <section className="admin-org-card admin-customer-section"><h2>Historia pakietów</h2>{customer.packages.length ? customer.packages.map((pkg,index)=><p key={`${pkg.paymentId}-${index}`}>{pkg.package} · od {when(pkg.startsAt)} · do {when(pkg.endsAt)}</p>) : <p>Brak przypisanego pakietu.</p>}<Link href="/admin/users" className="text-link">Zmień pakiet na liście użytkowników →</Link></section>
    <section className="admin-org-card admin-customer-section"><h2>Historia uprawnień i działań</h2>{customer.auditHistory.length ? customer.auditHistory.map(item=><article className="admin-audit-entry" key={item.id}><strong>{item.action}</strong><span>{when(item.createdAt)}</span><small>{item.organizationId || "Globalna operacja"} · {JSON.stringify(item.after)}</small></article>) : <p>Brak wpisów administracyjnych dotyczących klienta.</p>}</section>
  </main>;
}
