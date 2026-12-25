"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PlatformIcon } from "@/app/social/platform";
import { Section, SelectCards, Skeleton } from "@/app/ui";
import { errorText } from "@/lib/ui/error-text.mjs";

type Mode = "manual" | "approval" | "automatic";
type Settings = { publication_mode: Mode; automation_enabled: boolean };

const labels = { manual: "Publikuję ręcznie", approval: "Zatwierdzam i planuję" };

export default function PublicationSettings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [mode, setMode] = useState<Mode>("manual");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    fetch("/api/social/settings", { cache: "no-store" })
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Nie udało się odczytać ustawień.");
        setSettings(result.settings);
        setMode(result.settings.publication_mode);
        setCanManage(result.canManage);
      })
      .catch(cause => setError(errorText(cause, "Nie udało się odczytać ustawień.")));
  }, []);

  async function save() {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/social/settings", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ publicationMode: mode }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Nie udało się zapisać trybu.");
      setSettings(result.settings);
      setNotice("Zapisano.");
    } catch (cause) { setError(errorText(cause, "Nie udało się zapisać trybu.")); }
    finally { setBusy(false); }
  }

  return <>
    <Section title="Tryb publikacji" description="Dotyczy nowych postów. Zatwierdzenie samo niczego nie publikuje.">
      {error && <p className="ws-problem" role="alert">{error}</p>}
      {!settings && !error && <Skeleton lines={3} />}
      {settings && <>
        <SelectCards label="Jak publikujesz" columns={1} value={mode} onChange={value => { if (canManage && !busy) setMode(value as Mode); }} options={[
          { value: "manual", title: labels.manual, description: "AI pomaga pisać, a Ty klikasz „Opublikuj teraz”." },
          { value: "approval", title: labels.approval, description: "Zatwierdzony post możesz też zaplanować na wybrany dzień i godzinę." },
        ]} />
        {canManage ? <div className="section-actions"><button type="button" className="primary-button" disabled={busy || mode === settings.publication_mode} onClick={save}>{busy ? "Zapisuję…" : "Zapisz tryb"}</button>{notice && <span role="status">{notice}</span>}</div>
          : <p className="ui-hint">Tryb zmienia właściciel albo administrator.</p>}
      </>}
    </Section>
    <Accounts />
  </>;
}

/** Strony, na których publikujemy. Łączy się je w Integracjach. */
function Accounts() {
  const [pages, setPages] = useState<Array<{ id: string; name: string; instagramUsername: string }> | null>(null), [selected, setSelected] = useState("");
  useEffect(() => {
    fetch("/api/integrations/meta/pages", { cache: "no-store" }).then(async response => {
      const result = await response.json();
      setPages(response.ok ? result.pages || [] : []); setSelected(response.ok ? result.selectedPageId || "" : "");
    }).catch(() => setPages([]));
  }, []);
  return <Section title="Połączone konta" description="Tu trafiają opublikowane posty i stąd przychodzą komentarze.">
    {!pages ? <Skeleton lines={2} /> : pages.length ? <div className="ws-rows">{pages.map(page => <div key={page.id} className="ws-row"><PlatformIcon id="facebook" />
      <span className="ws-row-main"><span className="ws-row-top"><strong>{page.name}</strong></span><span className="ws-row-text">{page.instagramUsername ? `Facebook i Instagram @${page.instagramUsername}` : "Facebook"}</span>{selected === page.id && <span className="ws-row-foot"><span className="ws-state is-ok">Tu publikujemy</span></span>}</span>
    </div>)}</div> : <p className="ws-text">Nie masz jeszcze połączonej strony.</p>}
    <Link className="secondary-button" href="/integrations#facebook">{pages?.length ? "Zarządzaj w Integracjach" : "Połącz Facebooka"}</Link>
  </Section>;
}
