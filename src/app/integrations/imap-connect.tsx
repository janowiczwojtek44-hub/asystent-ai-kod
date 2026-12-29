"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import IntegrationDetails from "@/app/integrations/integration-card";
import { errorText } from "@/lib/ui/error-text.mjs";

const PRESETS = [
  ["wp", "WP Poczta", "W poczcie WP: Ustawienia → Konta pocztowe → włącz dostęp IMAP/SMTP (programy pocztowe)."],
  ["onet", "Onet Poczta", "W poczcie Onet: Ustawienia → Konto → włącz „Dostęp przez programy pocztowe” (IMAP)."],
  ["interia", "Interia", "W poczcie Interia: Ustawienia → Parametry → włącz obsługę IMAP."],
  ["o2", "o2", "W poczcie o2: Ustawienia → Konto → włącz dostęp przez IMAP."],
  ["yahoo", "Yahoo Mail", "W ustawieniach konta Yahoo → Bezpieczeństwo konta → „Wygeneruj hasło aplikacji”."],
  ["icloud", "iCloud Mail", "Na appleid.apple.com → Logowanie i bezpieczeństwo → „Hasła aplikacji”."],
  ["zoho", "Zoho Mail", "W Zoho: Ustawienia → Konta pocztowe → włącz IMAP; przy 2FA użyj hasła aplikacji."],
  ["gmx", "GMX", "W GMX: Ustawienia → POP3 i IMAP → włącz dostęp."],
  ["custom", "Inny serwer (firmowa domena)", "Adresy serwerów znajdziesz w panelu firmy, u której masz domenę (np. home.pl, OVH, cyber_Folks)."],
] as const;

export default function ImapConnect({ connected, email, needsReauth, canManage, activity, replaces = null }: {
  connected: boolean; email?: string; needsReauth: boolean; canManage: boolean; activity?: string | null;
  /** Gmail połączony hasłem aplikacji, który ta skrzynka by zastąpiła. */
  replaces?: string | null;
}) {
  const router = useRouter();
  const [preset, setPreset] = useState<string>("wp");
  const [address, setAddress] = useState("");
  const [password, setPassword] = useState("");
  const [imapHost, setImapHost] = useState(""); const [smtpHost, setSmtpHost] = useState("");
  const [smtpPort, setSmtpPort] = useState(465);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const [open, setOpen] = useState(false);
  const hint = PRESETS.find(([key]) => key === preset)?.[2];

  async function connect(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/integrations/imap", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ preset, email: address, password, ...(preset === "custom" ? { imapHost, imapPort: 993, smtpHost, smtpPort } : {}) }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Nie udało się połączyć skrzynki.");
      setPassword("");
      if (payload.review) return router.push("/inbox/waiting");
      setNotice(`Połączono ${payload.email}. Z tego adresu wyjdą potwierdzenia i przypomnienia.`); setOpen(false); router.refresh();
    } catch (cause) { setError(errorText(cause, "Nie udało się połączyć skrzynki.")); }
    finally { setBusy(false); }
  }
  async function disconnect() {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/integrations/imap", { method: "DELETE" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Nie udało się odłączyć skrzynki.");
      setNotice("Skrzynka odłączona. Dane logowania zostały usunięte z serwera."); setOpen(true); router.refresh();
    } catch (cause) { setError(errorText(cause, "Nie udało się odłączyć skrzynki.")); }
    finally { setBusy(false); }
  }

  return <IntegrationDetails purpose="Masz pocztę w WP, Onecie, Interii, o2, Yahoo, iCloud albo na własnej domenie? Połącz ją tutaj zamiast Gmaila."
    account={connected ? email : null} activity={connected && !needsReauth ? activity : null}
    problem={needsReauth ? "Skrzynka przestała nas wpuszczać — pewnie zmieniło się hasło. Kliknij „Połącz ponownie” i wpisz nowe hasło aplikacji." : undefined}
    actions={canManage && !open ? <>
      <button type="button" className={needsReauth || !connected ? "primary-button" : "secondary-button"} onClick={() => setOpen(true)}>{needsReauth ? "Połącz ponownie" : connected ? "Zmień skrzynkę" : "Połącz pocztę"}</button>
      {connected && <button type="button" className="text-button int-quiet" disabled={busy} onClick={() => void disconnect()}>Rozłącz</button>}
    </> : undefined}
    about={<>
      <p>Jeśli klienci piszą do Ciebie na adres w WP, Onecie czy na firmowej domenie, połącz tę skrzynkę. Maile trafią do zakładki Skrzynka, a odpowiedzi wyjdą z Twojego adresu.</p>
      <p>Przykład: biuro@twojafirma.pl dostaje pytanie o cenę. Asystent przygotowuje odpowiedź, a Ty ją zatwierdzasz.</p>
    </>}>
    {error && <div className="form-message error" role="alert">{error}</div>}{notice && <div className="form-message success" role="status">{notice}</div>}
    {canManage && open && <form className="int-form" onSubmit={connect}>
      {replaces && <div className="int-note is-wait">Przez hasło można połączyć jedną skrzynkę. Ta zastąpi połączoną teraz: {replaces}.</div>}
      <label className="int-field"><span>Gdzie masz pocztę?</span><select value={preset} onChange={event => setPreset(event.target.value)}>{PRESETS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      {hint && <p className="int-muted">{hint} Wygenerowane hasło aplikacji wklej poniżej.</p>}
      <label className="int-field"><span>Adres e-mail</span><input type="email" required autoComplete="off" value={address} onChange={event => setAddress(event.target.value)} placeholder="biuro@twojafirma.pl" /></label>
      <label className="int-field"><span>Hasło aplikacji</span><input type="password" required autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} placeholder="Hasło aplikacji lub hasło skrzynki" /></label>
      {preset === "custom" && <details className="int-sub" open><summary>Ustawienia zaawansowane</summary><div className="int-form-grid">
        <label className="int-field"><span>Serwer poczty przychodzącej (IMAP, port 993)</span><input required value={imapHost} onChange={event => setImapHost(event.target.value)} placeholder="imap.twojadomena.pl" /></label>
        <label className="int-field"><span>Serwer poczty wychodzącej (SMTP)</span><input required value={smtpHost} onChange={event => setSmtpHost(event.target.value)} placeholder="smtp.twojadomena.pl" /></label>
        <label className="int-field"><span>Port wychodzący</span><select value={smtpPort} onChange={event => setSmtpPort(Number(event.target.value))}><option value={465}>465 (SSL)</option><option value={587}>587 (STARTTLS)</option></select></label>
      </div></details>}
      <div className="int-actions"><button className="primary-button" disabled={busy}>{busy ? "Sprawdzam połączenie…" : "Połącz skrzynkę"}</button><button type="button" className="secondary-button" onClick={() => setOpen(false)}>Anuluj</button></div>
    </form>}
  </IntegrationDetails>;
}
