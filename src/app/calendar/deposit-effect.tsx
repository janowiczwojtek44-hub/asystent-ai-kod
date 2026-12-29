"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Section, Switch } from "@/app/ui";
import { api, errorText } from "@/app/calendar/api";
import type { PatchSettings } from "@/app/calendar/fields";
import { effectNote, effectSentence, type DepositEffect } from "@/lib/booking/deposit-effect.mjs";
import type { BookingSettings } from "@/lib/booking/types";

/** Wspólna statystyka branży: czy zaliczka zmniejsza nieobecności. Dobrowolna i domyślnie wyłączona. */
export default function DepositEffectSection({ settings, patch }: { settings: BookingSettings; patch: PatchSettings }) {
  const on = settings.share_stats, [startedOn] = useState(on), [effect, setEffect] = useState<DepositEffect | null>(), [failed, setFailed] = useState("");
  const load = useCallback(async () => {
    setEffect(undefined); setFailed("");
    try { setEffect((await api<{ effect: DepositEffect | null }>("GET", "/api/booking/deposit-effect")).effect); } catch (caught) { setFailed(errorText(caught)); }
  }, []);
  useEffect(() => { if (startedOn) void load(); }, [startedOn, load]);
  // Przełącznik zmienia się od razu, a wynik pobieramy dopiero wtedy, gdy zgoda jest już zapisana.
  const toggle = async (share_stats: boolean) => { if (await patch({ share_stats }) && share_stats) void load(); };
  // „Inna działalność” to zbiór przypadkowych firm, więc nie ma czego porównywać.
  if (!on && ["", "inna"].includes(settings.trade)) return null;

  return <Section title="Czy zaliczka zmniejsza nieobecności?" description="Sprawdzamy to razem z innymi firmami z Twojej branży.">
    <Switch label={on ? "Wyłącz wspólną statystykę" : "Włącz wspólną statystykę"} description={on ? "Twoja firma bierze udział. Wycofasz się w każdej chwili." : "Udział jest dobrowolny i wycofasz się w każdej chwili."} checked={on} onChange={value => void toggle(value)} />
    {on && effect && <><p className="cal-example">{effectSentence(effect)}</p><p className="ui-hint">{effectNote(effect)}</p></>}
    {on && effect === null && <p className="cal-example">Jeszcze za mało firm z Twojej branży. Wynik pokażemy, gdy będzie ich co najmniej 5 z zaliczką i 5 bez niej.</p>}
    {on && failed && <p className="ui-error" role="alert">{failed} <button type="button" className="text-button" onClick={() => void load()}>Spróbuj ponownie</button></p>}
    <p className="ui-hint">Liczymy tylko, ile terminów się odbyło, a na ile nikt nie przyszedł. Bez nazwy firmy i danych klientów. {on ? "Zaznaczaj w kalendarzu, że ktoś nie przyszedł, bo inaczej Twoja firma się nie liczy. " : ""}<Link className="text-link" href="/umowa-powierzenia#statystyka">Szczegóły w umowie</Link></p>
  </Section>;
}
