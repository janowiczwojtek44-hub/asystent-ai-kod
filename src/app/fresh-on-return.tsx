"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";

/** Wersje ekranów pokazane od wczytania aplikacji. Ta sama wersja drugi raz oznacza ekran przywrócony z pamięci. */
const shown = new Set<string>();

/**
 * „Wstecz” w przeglądarce pokazuje ekran sprzed zmian: nowa wizyta znika, a formularz ma stare dane i mógłby je zapisać.
 * Taki ekran na chwilę blokujemy, pobieramy aktualny i budujemy go od nowa. Zwykłe odświeżenia nie ruszają otwartych okien.
 */
export default function FreshOnReturn({ version, children }: { version: string; children: ReactNode }) {
  const router = useRouter(), [old] = useState(() => shown.has(version) ? version : ""), [offline, setOffline] = useState(false);
  const waiting = old === version && !offline;
  useEffect(() => { shown.add(version); }, [version]);
  useEffect(() => { if (old) router.refresh(); }, [old, router]);
  useEffect(() => {
    if (!waiting) return;
    // Bez odpowiedzi (np. brak zasięgu) lepiej pokazać ostatnią znaną wersję niż zablokowany ekran.
    const timer = setTimeout(() => setOffline(true), 6000);
    return () => clearTimeout(timer);
  }, [waiting]);
  return <div className="page-version" inert={waiting} aria-busy={waiting || undefined}><Fragment key={old && old !== version && !offline ? "new" : "first"}>{children}</Fragment></div>;
}
