"use client";

import { Suspense, use, useEffect, useState } from "react";
import { pluralPl } from "@/lib/plural-pl.mjs";
import type { ShellStatus } from "@/app/shell/status";

type Kind = "inbox" | "calendar" | "social";
/** Ostatnio pokazane liczby: nowy ekran zaczyna od nich, zamiast gubić plakietki na czas pytania bazy. */
let last: ShellStatus | null = null;

const FORMS: Record<Kind, [string, string, string]> = {
  inbox: ["wiadomość do obsłużenia", "wiadomości do obsłużenia", "wiadomości do obsłużenia"],
  calendar: ["sprawa w kalendarzu", "sprawy w kalendarzu", "spraw w kalendarzu"],
  social: ["post czeka na Ciebie", "posty czekają na Ciebie", "postów czeka na Ciebie"],
};

/** Liczba spraw na ikonie. `dot`: w zwiniętym menu bocznym sama kropka, a liczba dopiero po wysunięciu. */
export function Badge(props: { kind: Kind; status: Promise<ShellStatus | null>; dot?: boolean }) {
  return <Suspense fallback={<Mark {...props} count={last?.[props.kind] || 0} />}><LiveBadge {...props} /></Suspense>;
}
function LiveBadge(props: { kind: Kind; status: Promise<ShellStatus | null>; dot?: boolean }) {
  const now = use(props.status), count = (now || last)?.[props.kind] || 0;
  // Plakietka „wyskakuje” tylko wtedy, gdy liczba zmieniła się od poprzedniego ekranu. Przy pierwszym wejściu nie ma
  // z czym porównać: serwer i przeglądarka muszą wtedy narysować to samo.
  const [fresh] = useState(() => last !== null && last[props.kind] !== count);
  useEffect(() => { if (now) last = now; }, [now]);
  return <Mark {...props} count={count} fresh={fresh} />;
}
function Mark({ kind, count, dot, fresh }: { kind: Kind; count: number; dot?: boolean; fresh?: boolean }) {
  if (!count) return null;
  const label = count > 99 ? "99+" : count;
  if (dot) return <><span className={`nav-dot ${fresh ? "is-new" : ""}`} aria-hidden="true" /><span className="nav-count" aria-hidden="true">{label}</span></>;
  return <span className={`badge ${fresh ? "is-new" : ""}`}><span aria-hidden="true">{label}</span><span className="sr-only">, {count} {pluralPl(count, FORMS[kind])}</span></span>;
}
