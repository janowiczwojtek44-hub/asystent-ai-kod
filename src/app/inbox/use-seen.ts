"use client";

import { useCallback, useEffect, useState } from "react";

const DAY = 86_400_000, LIMIT = 400;
type Seen = { /** Wiadomości starsze niż ta chwila uznajemy za przeczytane. */ from: number; ids: string[] };

/** Które wiadomości ktoś już otworzył. Pamięta to przeglądarka, bo każda osoba w firmie czyta po swojemu. Zapisujemy same identyfikatory. */
export function useSeen(name: string) {
  const [seen, setSeen] = useState<Seen | null>(null), key = `ibx-seen-${name}`;
  useEffect(() => {
    let saved: Seen | null = null;
    try { saved = JSON.parse(localStorage.getItem(key) || "null"); } catch { /* zaczynamy od nowa */ }
    // Pierwszy raz: nieprzeczytane są tylko wiadomości z ostatniej doby, a nie całe archiwum.
    setSeen(saved && Number.isFinite(saved.from) && Array.isArray(saved.ids) ? saved : { from: Date.now() - DAY, ids: [] });
  }, [key]);
  useEffect(() => { if (seen) try { localStorage.setItem(key, JSON.stringify(seen)); } catch { /* bez pamięci też działa */ } }, [seen, key]);
  const mark = useCallback((id: string) => setSeen(current => current && !current.ids.includes(id) ? { ...current, ids: [...current.ids, id].slice(-LIMIT) } : current), []);
  const isNew = (item: { id: string; received_at?: string | null; updated_at?: string | null }) => Boolean(seen) && (Date.parse(item.received_at || item.updated_at || "") || 0) > seen!.from && !seen!.ids.includes(item.id);
  return { mark, isNew };
}
