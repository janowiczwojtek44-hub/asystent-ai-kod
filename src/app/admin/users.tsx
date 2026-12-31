"use client";

import Link from "next/link";
import AdminNav from "@/app/admin/admin-nav";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useConfirm } from "@/app/use-confirm";
import { errorText } from "@/lib/ui/error-text.mjs";

type MemberOrganization = { organizationId: string; name: string; role: string };
type AdminUser = { user_id: string; email: string | null; full_name: string | null; created_at: string; last_sign_in_at: string | null; is_blocked: boolean; organizations: MemberOrganization[]; current_package?: string | null; package_ends_at?: string | null };
type AdminPackage = { id: string; name: string; active: boolean; price?: string };
type Filter = "all" | "with" | "without" | "blocked";

const DURATIONS = [
  { key: "30", label: "30 dni", days: 30 },
  { key: "90", label: "3 miesiące", days: 90 },
  { key: "365", label: "Rok", days: 365 },
  { key: "none", label: "Bez końca", days: 0 },
  { key: "custom", label: "Własna data", days: -1 },
] as const;
const ROLE: Record<string, string> = { owner: "właściciel", admin: "administrator", member: "członek", editor: "edytor", viewer: "podgląd" };

function day(value: string | null) {
  return value ? new Date(value).toLocaleDateString("pl-PL", { day: "numeric", month: "short", year: "numeric" }) : "nigdy";
}
function dateTime(value: string | null) {
  return value ? new Date(value).toLocaleString("pl-PL", { dateStyle: "medium", timeStyle: "short" }) : "nigdy";
}
function initials(row: AdminUser) {
  const source = row.full_name?.trim() || row.email || "?";
  const parts = source.split(/[\s@.]+/).filter(Boolean);
  return ((parts[0]?.[0] || "?") + (row.full_name && parts[1] ? parts[1][0] : "")).toUpperCase();
}
/** Imię i nazwisko mają tylko konta sprzed skrócenia rejestracji. Nowe rozpoznaje się po adresie e-mail. */
function displayName(row: AdminUser) { return row.full_name?.trim() || row.email || "Brak e-maila"; }

export default function AdminUsers() {
  const [ask, confirmDialog] = useConfirm();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sortOrder, setSortOrder] = useState("newest");
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(0);
  const [packages, setPackages] = useState<AdminPackage[]>([]);
  const [openId, setOpenId] = useState("");

  const load = useCallback(async (nextPage = 0, append = false) => {
    setLoading(true); setError("");
    try {
      const query = new URLSearchParams({ search, page: String(nextPage) });
      const response = await fetch(`/api/admin/users?${query}`, { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Nie udało się pobrać użytkowników.");
      setUsers(current => append ? [...current, ...(payload.users || [])] : payload.users || []);
      setHasMore(payload.hasMore === true); setPage(nextPage);
    } catch (cause) { setError(errorText(cause, "Nie udało się pobrać użytkowników.")); }
    finally { setLoading(false); }
  }, [search]);

  useEffect(() => { const timer = setTimeout(() => void load(), 250); return () => clearTimeout(timer); }, [load]);
  useEffect(() => { void fetch("/api/admin/packages", { cache: "no-store" }).then(async response => { const payload = await response.json(); if (!response.ok) throw new Error(payload.error || "Nie udało się pobrać pakietów."); setPackages(payload.packages || []); }).catch(cause => setError(errorText(cause, "Nie udało się pobrać pakietów."))); }, []);

  const counts = useMemo(() => ({
    all: users.length,
    with: users.filter(row => row.current_package).length,
    without: users.filter(row => !row.current_package).length,
    blocked: users.filter(row => row.is_blocked).length,
  }), [users]);
  const visibleUsers = useMemo(() => users
    .filter(row => filter === "all" || (filter === "blocked" ? row.is_blocked : filter === "with" ? !!row.current_package : !row.current_package))
    .sort((a, b) => sortOrder === "name" ? displayName(a).localeCompare(displayName(b), "pl") : sortOrder === "email" ? (a.email || "").localeCompare(b.email || "") : sortOrder === "oldest" ? Date.parse(a.created_at) - Date.parse(b.created_at) : sortOrder === "login" ? Date.parse(b.last_sign_in_at || "0") - Date.parse(a.last_sign_in_at || "0") : Date.parse(b.created_at) - Date.parse(a.created_at)),
  [users, filter, sortOrder]);

  async function perform(row: AdminUser, action: "ban" | "unban" | "reset-password" | "delete") {
    const who = row.full_name ? `${row.full_name} (${row.email})` : row.email || "";
    if (action === "delete") {
      const confirmation = window.prompt(`Usunięcie jest możliwe tylko dla konta bez firm i zapisanych danych. Wpisz adres e-mail konta, aby potwierdzić:\n${row.email || "brak e-maila"}`);
      if (confirmation === null) return;
      setBusy(row.user_id); setError(""); setNotice("");
      try {
        const response = await fetch(`/api/admin/users/${row.user_id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, confirmation }) });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || "Nie udało się usunąć konta.");
        setNotice(`Usunięto konto ${who}.`); setOpenId(""); await load();
      } catch (cause) { setError(errorText(cause, "Nie udało się usunąć konta.")); }
      finally { setBusy(""); }
      return;
    }
    const text = action === "ban" ? `Zablokować konto ${who}? Ta osoba nie zaloguje się, dopóki go nie odblokujesz.` : action === "unban" ? `Odblokować konto ${who}?` : `Wysłać link do ustawienia nowego hasła na ${row.email}?`;
    if (!await ask(text)) return;
    setBusy(row.user_id); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/admin/users/${row.user_id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Nie udało się wykonać operacji.");
      setNotice(action === "reset-password" ? `Wysłano link do zmiany hasła na ${row.email}.` : action === "ban" ? `Zablokowano konto ${who}.` : `Odblokowano konto ${who}.`);
      await load();
    } catch (cause) { setError(errorText(cause, "Nie udało się wykonać operacji.")); }
    finally { setBusy(""); }
  }

  async function assignPackage(row: AdminUser, packageId: string, endsAt: string | null) {
    const packageName = packages.find(item => item.id === packageId)?.name || "wybrany pakiet";
    const who = row.full_name || row.email || "";
    const until = endsAt ? ` do ${new Date(endsAt).toLocaleDateString("pl-PL")}` : " bez daty końca";
    if (!await ask(`Nadać pakiet „${packageName}”${until} dla: ${who}?${row.current_package ? `\n\nObecny pakiet „${row.current_package}” zostanie zastąpiony.` : ""} Historia przypisań zostaje zachowana.`)) return;
    setBusy(row.user_id); setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/package-assignments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId: row.user_id, packageId, startsAt: new Date().toISOString(), endsAt }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Nie udało się nadać pakietu.");
      setNotice(`Nadano pakiet „${packageName}” dla: ${who}.`); await load();
    } catch (cause) { setError(errorText(cause, "Nie udało się nadać pakietu.")); }
    finally { setBusy(""); }
  }

  async function removePackage(row: AdminUser) {
    const who = row.full_name || row.email || "";
    if (!await ask(`Odebrać pakiet${row.current_package ? ` „${row.current_package}”` : ""} dla: ${who}?\n\nTa osoba od razu straci dostęp do płatnych zakładek, dopóki nie nadasz nowego pakietu. Historia przypisań i płatności zostaje zachowana.`)) return;
    setBusy(row.user_id); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/admin/package-assignments?userId=${encodeURIComponent(row.user_id)}`, { method: "DELETE" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Nie udało się odebrać pakietu.");
      setNotice(`Odebrano pakiet dla: ${who}.`); await load();
    } catch (cause) { setError(errorText(cause, "Nie udało się odebrać pakietu.")); }
    finally { setBusy(""); }
  }

  const FILTERS: Array<{ key: Filter; label: string }> = [
    { key: "all", label: "Wszyscy" }, { key: "with", label: "Z pakietem" }, { key: "without", label: "Bez pakietu" }, { key: "blocked", label: "Zablokowani" },
  ];

  return <main className="admin-shell">
    {confirmDialog}
    <header className="admin-header"><div><div className="eyebrow">Administracja systemu</div><h1>Użytkownicy</h1><p>Kliknij osobę, aby zobaczyć jej konto, nadać lub odebrać pakiet albo zablokować dostęp.</p></div><Link href="/admin/packages" className="secondary-button">Pakiety</Link></header>
    <AdminNav current="users" />
    <div className="adm-toolbar">
      <label className="adm-search"><span className="sr-only">Szukaj</span><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Szukaj po imieniu, nazwisku lub e-mailu" autoComplete="off" /></label>
      <div className="adm-chips" role="group" aria-label="Pokaż">
        {FILTERS.map(item => <button key={item.key} type="button" aria-pressed={filter === item.key} onClick={() => setFilter(item.key)}>{item.label}<span>{counts[item.key]}</span></button>)}
      </div>
      <label className="adm-sort">Sortuj<select value={sortOrder} onChange={event => setSortOrder(event.target.value)}><option value="newest">Najnowsi</option><option value="oldest">Najstarsi</option><option value="login">Ostatnio logowani</option><option value="name">Imię i nazwisko A–Z</option><option value="email">E-mail A–Z</option></select></label>
    </div>
    {error && <div className="form-message error" role="alert">{error}</div>}{notice && <div className="form-message success" role="status">{notice}</div>}
    <section className="adm-users" aria-live="polite">
      {loading && !users.length ? <p className="adm-empty">Wczytuję użytkowników…</p> : visibleUsers.length === 0 ? <p className="adm-empty">Nikogo tu nie ma. Zmień wyszukiwanie albo filtr.</p> : visibleUsers.map(row => {
        const open = openId === row.user_id;
        return <article key={row.user_id} className={`adm-user ${open ? "is-open" : ""} ${row.is_blocked ? "is-blocked" : ""}`}>
          <button type="button" className="adm-user-row" aria-expanded={open} aria-controls={`user-${row.user_id}`} onClick={() => setOpenId(open ? "" : row.user_id)}>
            <span className="adm-avatar" aria-hidden="true">{initials(row)}</span>
            <span className="adm-user-who"><strong>{displayName(row)}</strong>{row.full_name?.trim() && <small>{row.email || "brak e-maila"}</small>}</span>
            <span className={`adm-pkg ${row.current_package ? "has" : ""}`}>{row.current_package || "Bez pakietu"}{row.package_ends_at ? <small>do {day(row.package_ends_at)}</small> : null}</span>
            <span className="adm-user-meta">{row.is_blocked ? <span className="adm-status blocked">Zablokowane</span> : <span className="adm-status">Od {day(row.created_at)}</span>}</span>
            <span className="adm-chevron" aria-hidden="true" />
          </button>
          {open && <UserPanel row={row} packages={packages} busy={busy === row.user_id} onAssign={assignPackage} onRemove={removePackage} onAction={perform} />}
        </article>;
      })}
    </section>
    {hasMore && <button type="button" className="secondary-button adm-more" disabled={loading} onClick={() => void load(page + 1, true)}>Wczytaj kolejnych</button>}
    <footer className="admin-footer">Hasła nie są widoczne dla administratora. Konta z firmami lub zapisanymi danymi nie da się usunąć bez przeniesienia danych.</footer>
  </main>;
}

function UserPanel({ row, packages, busy, onAssign, onRemove, onAction }: {
  row: AdminUser; packages: AdminPackage[]; busy: boolean;
  onAssign: (row: AdminUser, packageId: string, endsAt: string | null) => Promise<void>;
  onRemove: (row: AdminUser) => Promise<void>;
  onAction: (row: AdminUser, action: "ban" | "unban" | "reset-password" | "delete") => Promise<void>;
}) {
  const active = packages.filter(item => item.active);
  const [packageId, setPackageId] = useState(() => active.find(item => item.name === row.current_package)?.id || active[0]?.id || "");
  const [duration, setDuration] = useState<(typeof DURATIONS)[number]["key"]>("30");
  const [customDate, setCustomDate] = useState("");

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!packageId) return;
    const option = DURATIONS.find(item => item.key === duration)!;
    let endsAt: string | null = null;
    if (option.days > 0) endsAt = new Date(Date.now() + option.days * 86400000).toISOString();
    if (option.days < 0) { if (!customDate) return; endsAt = new Date(`${customDate}T23:59:00`).toISOString(); }
    void onAssign(row, packageId, endsAt);
  }

  return <div className="adm-user-panel" id={`user-${row.user_id}`}>
    <section className="adm-block adm-block-package">
      <h3>Pakiet</h3>
      <p className="adm-current">{row.current_package ? <>Ma pakiet <strong>{row.current_package}</strong>{row.package_ends_at ? <> do {day(row.package_ends_at)}</> : <> bez daty końca</>}.</> : <>Nie ma pakietu — płatne zakładki są zablokowane.</>}</p>
      {active.length === 0 ? <p className="adm-hint">Nie ma aktywnych pakietów. <Link href="/admin/packages">Utwórz pakiet</Link>.</p> : <form onSubmit={submit} className="adm-grant">
        <label>Pakiet<select value={packageId} onChange={event => setPackageId(event.target.value)}>{active.map(item => <option key={item.id} value={item.id}>{item.name}{item.price ? ` · ${item.price}` : ""}</option>)}</select></label>
        <fieldset><legend>Na jak długo</legend><div className="adm-seg">{DURATIONS.map(item => <label key={item.key} className={duration === item.key ? "on" : ""}><input type="radio" name={`dur-${row.user_id}`} value={item.key} checked={duration === item.key} onChange={() => setDuration(item.key)} />{item.label}</label>)}</div></fieldset>
        {duration === "custom" && <label>Ważny do<input type="date" required value={customDate} min={new Date().toISOString().slice(0, 10)} onChange={event => setCustomDate(event.target.value)} /></label>}
        <div className="adm-actions">
          <button className="primary-button" disabled={busy || !packageId}>{busy ? "Zapisuję…" : row.current_package ? "Zmień pakiet" : "Nadaj pakiet"}</button>
          {row.current_package && <button type="button" className="danger-button" disabled={busy} onClick={() => void onRemove(row)}>Odbierz pakiet</button>}
        </div>
      </form>}
    </section>
    <section className="adm-block">
      <h3>Konto</h3>
      <dl className="adm-facts">
        <dt>E-mail</dt><dd>{row.email || "brak"}</dd>
        <dt>Rejestracja</dt><dd>{dateTime(row.created_at)}</dd>
        <dt>Ostatnie logowanie</dt><dd>{dateTime(row.last_sign_in_at)}</dd>
        <dt>Firmy</dt><dd>{row.organizations.length ? row.organizations.map(org => <span key={org.organizationId} className="adm-org">{org.name}<small>{ROLE[org.role] || org.role}</small></span>) : "jeszcze nie założył firmy"}</dd>
      </dl>
      <Link href={`/admin/users/${row.user_id}`} className="text-button">Pełna karta klienta: zużycie AI, historia, notatki</Link>
    </section>
    <section className="adm-block">
      <h3>Dostęp</h3>
      <div className="adm-stack">
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void onAction(row, "reset-password")}>Wyślij link do zmiany hasła</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void onAction(row, row.is_blocked ? "unban" : "ban")}>{row.is_blocked ? "Odblokuj konto" : "Zablokuj konto"}</button>
        <button type="button" className="danger-button" disabled={busy} onClick={() => void onAction(row, "delete")}>Usuń konto</button>
      </div>
    </section>
  </div>;
}
