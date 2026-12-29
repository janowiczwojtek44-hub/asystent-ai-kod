"use client";

import Link from "next/link";
import { useState } from "react";
import { Switch, useToast } from "@/app/ui";
import { api, errorText } from "@/app/calendar/api";

/** Raport mailem: przełącznik na końcu Statystyk, bo to te same liczby. */
export function WeeklySwitch({ enabled, mailbox }: { enabled: boolean; /** Raport wychodzi ze skrzynki firmy, więc bez niej nie ma czym go wysłać. */ mailbox: boolean }) {
  const [on, setOn] = useState(enabled), [busy, setBusy] = useState(false), toast = useToast();
  const save = async (next: boolean) => {
    setOn(next); setBusy(true);
    try { await api("PATCH", "/api/statistics/weekly", { enabled: next }); toast({ message: next ? "Raport włączony. Pierwszy przyjdzie w poniedziałek rano." : "Raport wyłączony.", tone: "ok" }); }
    catch (error) { setOn(!next); toast({ message: errorText(error), tone: "error" }); }
    setBusy(false);
  };
  return <section className="stats-part stats-weekly" aria-label="Raport mailem">
    <Switch label="Raport w poniedziałek rano" checked={on && mailbox} disabled={busy || !mailbox} onChange={next => void save(next)}
      description={mailbox ? "Jeden e-mail: ilu klientów dostało odpowiedź, ile rezerwacji wpadło po godzinach i ile przyniósł Instagram." : <>Najpierw <Link href="/integrations">połącz pocztę</Link>. Raport wychodzi z Twojej skrzynki.</>} />
  </section>;
}
