"use client";

import Link from "next/link";
import AdminNav, { AdminPackagesShortcut } from "@/app/admin/admin-nav";
import AdminAiCosts from "@/app/admin/ai-costs";
import AdminDepositEffect from "@/app/admin/deposit-effect";
import GmailRequests from "@/app/admin/gmail-requests";
import MetaRequests from "@/app/admin/meta-requests";
import { useEffect, useState } from "react";
import AdminErrorLogs from "@/app/admin/error-logs";
import type { TradeEffect } from "@/lib/booking/deposit-effect.mjs";
import { errorText } from "@/lib/ui/error-text.mjs";

type AuditRow = { audit_id: number; actor: string; organization: string | null; action_name: string; before_value: Record<string, unknown>; after_value: Record<string, unknown>; happened_at: string };
type Metrics = { users: number; blockedUsers: number; organizations: number; aiCalls30d: number; recentUsers: Array<{ id: string; email: string; createdAt: string }> };

export default function AdminOrganizations({ metaRolesUrl, depositEffect }: { metaRolesUrl: string; depositEffect: TradeEffect[] | null }) {
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    void fetch("/api/admin/organizations", { cache: "no-store" }).then(async response => {
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Nie udało się pobrać panelu administratora.");
      setAudit(payload.audit || []); setMetrics(payload.metrics || null);
    }).catch(cause => setError(errorText(cause, "Nie udało się pobrać panelu.")));
  }, []);

  return <main className="admin-shell">
    <header className="admin-header"><div><div className="eyebrow">Administracja systemu</div><h1>Panel administratora</h1><p>Zarządzaj użytkownikami i pakietami dostępu.</p></div><Link href="/" className="secondary-button">Wróć do aplikacji</Link></header>
    <AdminNav current="overview" extra={<><a href="#ai-costs">Koszt AI</a><a href="#gmail-requests">Zgłoszenia Gmail</a><a href="#meta-requests">Zgłoszenia Facebook</a><a href="#error-logs">Logi błędów</a><a href="#security">Audyt</a></>} />
    <AdminPackagesShortcut />
    <GmailRequests />
    <MetaRequests rolesUrl={metaRolesUrl} />
    {error && <div className="form-message error" role="alert">{error}</div>}
    {metrics && <><section className="admin-metric-grid" aria-label="Statystyki platformy"><article><strong>{metrics.users.toLocaleString("pl-PL")}</strong><span>użytkowników</span></article><article><strong>{(metrics.users-metrics.blockedUsers).toLocaleString("pl-PL")}</strong><span>aktywnych kont</span></article><article><strong>{metrics.blockedUsers.toLocaleString("pl-PL")}</strong><span>zablokowanych kont</span></article><article><strong>{metrics.aiCalls30d.toLocaleString("pl-PL")}</strong><span>wywołań AI · 30 dni</span></article></section><section className="admin-org-card admin-customer-section"><h2>Ostatnio zarejestrowani</h2>{metrics.recentUsers.length ? metrics.recentUsers.map(user=><p key={user.id}><Link href={`/admin/users/${user.id}`}>{user.email || "Brak email"}</Link> · {new Date(user.createdAt).toLocaleString("pl-PL")}</p>) : <p>Brak użytkowników.</p>}</section></>}
    <AdminAiCosts />
    <AdminDepositEffect rows={depositEffect} />
    <AdminErrorLogs />
    <section className="admin-audit" id="security"><div className="section-heading"><div><div className="eyebrow">Ślad zmian</div><h2>Ostatnie operacje administracyjne</h2></div></div>
      {audit.length === 0 ? <p>Nie ma jeszcze zmian administracyjnych.</p> : <div className="admin-audit-list">{audit.map(item=><article key={item.audit_id}><div><strong>{item.action_name}</strong><small>admin {item.actor.slice(0, 8)}</small></div><span>{new Date(item.happened_at).toLocaleString("pl-PL")}</span><small>{JSON.stringify(item.after_value)}</small></article>)}</div>}
    </section>
    <footer className="admin-footer">Administrator systemu jest zarządzany bezpiecznie poza panelem klientów.</footer>
  </main>;
}
