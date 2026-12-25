import Link from "next/link";
import AppIcon from "@/app/app-icon";

const ITEMS = [
  { key: "overview", href: "/admin", label: "Przegląd", icon: "home-2" },
  { key: "users", href: "/admin/users", label: "Użytkownicy", icon: "building" },
  { key: "packages", href: "/admin/packages", label: "Pakiety", icon: "crown-1" },
] as const;

/** Shared navigation of the system administrator panel. */
export default function AdminNav({ current, extra }: { current: "overview" | "users" | "packages"; extra?: React.ReactNode }) {
  return <nav className="admin-nav admin-nav-v2" aria-label="Panel administratora">
    {ITEMS.filter(item => item.key !== "packages").map(item => <Link key={item.key} href={item.href} aria-current={current === item.key ? "page" : undefined}>
      <AppIcon name={item.icon} size={16} />{item.label}
    </Link>)}
    {extra}
    <Link href="/admin/packages" aria-current={current === "packages" ? "page" : undefined}><AppIcon name="crown-1" size={16} />Pakiety</Link>
  </nav>;
}

/** Large entry point to package management, shown on the admin overview. */
export function AdminPackagesShortcut() {
  return <section className="admin-shortcuts" aria-label="Szybkie akcje">
    <Link href="/admin/packages" className="admin-shortcut">
      <span className="admin-shortcut-icon"><AppIcon name="crown-1" size={22} /></span>
      <span><strong>Zarządzaj pakietami</strong><small>Twórz pakiety, wybieraj zakładki i limity AI dla każdego z nich.</small></span>
      <span className="admin-shortcut-go" aria-hidden="true">Otwórz</span>
    </Link>
    <Link href="/admin/users" className="admin-shortcut">
      <span className="admin-shortcut-icon"><AppIcon name="shield-tick" size={22} /></span>
      <span><strong>Nadaj lub odbierz pakiet</strong><small>Znajdź użytkownika i zmień jego dostęp do zakładek.</small></span>
      <span className="admin-shortcut-go" aria-hidden="true">Otwórz</span>
    </Link>
  </section>;
}
