"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import AppIcon from "@/app/app-icon";
import GmailPasswordSteps from "@/app/integrations/gmail-password";
import { More, StatusPill, Steps } from "@/app/integrations/integration-card";
import { useConfirm } from "@/app/use-confirm";
import { gmailRequestMailto, SUPPORT_EMAIL } from "@/lib/support-contact";
import type { GmailAccessStage } from "@/lib/integrations/gmail-access.mjs";
import { errorText } from "@/lib/ui/error-text.mjs";
import { GOOGLE_APP_NAME } from "@/lib/brand.mjs";

const ABOUT = <>
  <p>Gmail to Twoja skrzynka e-mail od Google. Po połączeniu asystent widzi maile od klientów w zakładce Skrzynka i przygotowuje odpowiedzi. Ty tylko klikasz „Wyślij”.</p>
  <p>Przykład: klientka pyta mailem o wolny termin w sobotę. Asystent od razu podpowiada odpowiedź z wolnymi godzinami — wystarczy ją zatwierdzić.</p>
</>;

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return <button type="button" className="secondary-button int-copy" onClick={async () => {
    try { await navigator.clipboard.writeText(value); setCopied(true); window.setTimeout(() => setCopied(false), 1600); } catch { /* schowek niedostępny */ }
  }}><AppIcon name="copy" size={14} />{copied ? "Skopiowano" : "Kopiuj"}</button>;
}

/**
 * Gmail na dwa sposoby. Hasłem aplikacji: od razu i na stałe (domyślnie, dopóki Google nas sprawdza).
 * Przez logowanie Google: 1) wyślij nam adres, 2) poczekaj do 24 h, 3) połącz; krok 3 jest wyłączony, dopóki nie zweryfikujemy konta.
 * Kto łączył już przez Google i kliknął „Rozłącz”, widzi od razu przycisk, a kroki są zwinięte.
 */
export default function GmailSteps({ stage, requestedAddress, connectedEmail, canManage, available, weeklyReconnect = false, reconnect = null, activity = null, byPassword = null, replaces = null }: {
  stage: GmailAccessStage; requestedAddress: string | null; connectedEmail: string | null; canManage: boolean; available: boolean;
  /** Google co 7 dni wymaga ponownego połączenia (aplikacja Google w trybie testowym). */
  weeklyReconnect?: boolean;
  /** Kiedy trzeba będzie połączyć ponownie (tekst po polsku) i czy ten czas już minął. */
  reconnect?: { overdue: boolean; when: string } | null;
  /** „Ostatnie sprawdzenie: 2 min temu. Sprawdzamy co 1 min.” albo informacja, że sprawdzanie jest ręczne. */
  activity?: string | null;
  /** Gmail połączony hasłem aplikacji. expired = Google odrzucił hasło. */
  byPassword?: { email: string; expired: boolean; activity: string | null } | null;
  /** Inna skrzynka połączona hasłem, którą Gmail by zastąpił. */
  replaces?: string | null;
}) {
  const router = useRouter();
  const [permanent, setPermanent] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [address, setAddress] = useState(requestedAddress || "");
  const [editing, setEditing] = useState(stage === "not_requested");
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [ask, confirmDialog] = useConfirm();
  const returning = stage === "returning";
  const verified = stage === "verified";
  const waiting = stage === "waiting" || sent;
  const valid = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(address.trim());

  function send(event: React.MouseEvent<HTMLAnchorElement>) {
    setError("");
    if (!valid) { event.preventDefault(); setError("Wpisz cały adres Gmail, np. jan.kowalski@gmail.com."); return; }
    // Zgłoszenie zapisujemy u nas, a link otwiera gotowego maila w programie pocztowym.
    void fetch("/api/integrations/gmail/access-request", { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ email: address.trim() }) })
      .then(async response => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || "Nie udało się zapisać zgłoszenia.");
        setSent(true); setEditing(false); router.refresh();
      })
      .catch(cause => setError(errorText(cause, "Nie udało się zapisać zgłoszenia.")));
  }

  async function disconnectPassword() {
    if (!await ask("Rozłączyć Gmaila? Hasło aplikacji usuniemy z serwera, więc żeby połączyć ponownie, trzeba je będzie wkleić albo utworzyć nowe.")) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/integrations/imap", { method: "DELETE" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Nie udało się odłączyć Gmaila.");
      setNotice("Gmail odłączony. Hasło aplikacji usunęliśmy z serwera, a w Google skasujesz je na stronie haseł aplikacji."); setPermanent(false); router.refresh();
    } catch (cause) { setError(errorText(cause, "Nie udało się odłączyć Gmaila.")); }
    finally { setBusy(false); }
  }
  const about = <More label="Co to jest i po co mi to?">{ABOUT}</More>;
  const passwordSteps = (address: string, onCancel?: () => void, more?: React.ReactNode) => <GmailPasswordSteps address={address} canManage={canManage} current={byPassword?.email || connectedEmail} replaces={replaces} onCancel={onCancel}
    onConnected={email => { setPermanent(false); setNotice(`Połączono ${email} na stałe. Z tego adresu wyjdą potwierdzenia i przypomnienia.`); }}>{about}{more}</GmailPasswordSteps>;

  if (byPassword) {
    const { expired } = byPassword;
    return <div className="int-pane">
      <p className="int-purpose">Asystent czyta maile od klientów i przygotowuje odpowiedzi do zatwierdzenia.</p>
      <p className="int-account">Połączone konto: <strong>{byPassword.email}</strong></p>
      {!expired && byPassword.activity && <p className="int-activity">{byPassword.activity}</p>}
      {expired && <div className="int-note is-error" role="alert">Google odrzucił hasło aplikacji. Najczęściej dzieje się tak po zmianie hasła do konta Google. Utwórz nowe i wklej je niżej. Wiadomości i ustawienia zostaną.</div>}
      {notice && !expired && <div className="form-message success" role="status">{notice}</div>}
      {error && <div className="form-message error" role="alert">{error}</div>}
      {confirmDialog}
      {canManage && (expired || permanent) ? passwordSteps(expired ? byPassword.email : "", expired ? undefined : () => setPermanent(false))
        : canManage && <div className="int-actions">
          <button type="button" className="secondary-button" onClick={() => { setPermanent(true); setNotice(""); }}>Zmień konto</button>
          <button type="button" className="text-button int-quiet" disabled={busy} onClick={() => void disconnectPassword()}>Rozłącz</button>
        </div>}
      {!(canManage && (expired || permanent)) && <div className="int-more-row">{about}</div>}
    </div>;
  }

  if (stage === "connected" || stage === "expired") {
    const expired = stage === "expired";
    const overdue = !expired && Boolean(reconnect?.overdue);
    return <div className="int-pane">
      <p className="int-purpose">Asystent czyta maile od klientów i przygotowuje odpowiedzi do zatwierdzenia.</p>
      {connectedEmail && <p className="int-account">Połączone konto: <strong>{connectedEmail}</strong></p>}
      {!expired && activity && <p className="int-activity">{activity}</p>}
      {expired && <div className="int-note is-error" role="alert">Połączenie z Gmailem wygasło.{weeklyReconnect && " To normalne — Google wymaga tego co 7 dni."} {permanent ? "Zrób trzy kroki niżej, a nie będzie już wygasać. Nie masz teraz czasu? „Połącz ponownie” wystarczy na 7 dni." : "Kliknij „Połącz ponownie” i wybierz to samo konto Google."} Wiadomości i ustawienia zostaną.</div>}
      {overdue && <div className="int-note is-wait" role="status">Minęło 7 dni od połączenia, więc Google mógł je już wyłączyć. Kliknij „Połącz ponownie” i wybierz to samo konto Google. Wiadomości i ustawienia zostaną.</div>}
      {!expired && !overdue && reconnect && <div className="int-note">Google co 7 dni wymaga ponownego połączenia — następny raz {reconnect.when}. Wtedy kliknij „Połącz ponownie” i wybierz to samo konto.</div>}
      {canManage && weeklyReconnect && (permanent ? passwordSteps(connectedEmail || "", () => setPermanent(false))
        : <div className="int-upgrade">
          <div><strong>Połącz Gmaila na stałe</strong><p>Hasło aplikacji z Google zastępuje logowanie, które co 7 dni wygasa. Robisz to raz.</p></div>
          <button type="button" className={expired || overdue ? "primary-button" : "secondary-button"} onClick={() => setPermanent(true)}>Połącz na stałe</button>
        </div>)}
      {canManage && <div className="int-actions">
        <a className={(expired || overdue) && !weeklyReconnect ? "primary-button" : "secondary-button"} href="/api/integrations/gmail/start">{expired || overdue ? "Połącz ponownie" : "Zmień konto"}</a>
        <form method="post" action="/api/integrations/gmail/disconnect"><button className="text-button int-quiet" type="submit">Rozłącz</button></form>
      </div>}
      {!permanent && <div className="int-more-row">{about}</div>}
    </div>;
  }

  const byGoogle = <>
    {!available && canManage && <div className="int-note">Logowanie przez Google chwilowo nie działa na Twoim koncie. Napisz do nas, a włączymy je.</div>}
    {!verified && !returning && canManage && available && <p className="int-skip">To konto było tu już kiedyś połączone? <a href="/api/integrations/gmail/start">Połącz od razu</a>, bez tych kroków.</p>}
    <ol className="int-flow" aria-label="Połącz Gmail w 3 krokach">
      <li className={`int-flow-step${!waiting && !verified ? " is-current" : " is-done"}`}>
        <div className="int-flow-title"><span className="int-flow-num">{waiting || verified ? <AppIcon name="tick-circle" size={16} /> : 1}</span><h4>Wyślij nam swój adres Gmail</h4></div>
        {editing || (!waiting && !verified) ? <>
          <p>Dodamy go do listy kont, które mogą się połączyć.</p>
          <label className="int-field"><span>Twój adres Gmail</span>
            <input type="email" inputMode="email" autoComplete="email" placeholder="jan.kowalski@gmail.com" value={address} disabled={!canManage}
              onChange={event => { setAddress(event.target.value); setError(""); }} />
          </label>
          {error && !weeklyReconnect && <p className="int-error" role="alert">{error}</p>}
          <a className={`primary-button${!canManage ? " is-disabled" : ""}`} aria-disabled={!canManage} href={gmailRequestMailto(address.trim())} onClick={canManage ? send : event => event.preventDefault()}>Napisz do nas</a>
          <p className="int-copy-row"><span>albo napisz na: <strong>{SUPPORT_EMAIL}</strong></span><CopyButton value={SUPPORT_EMAIL} /></p>
        </> : <>
          <p>Wysłane: <strong>{address || requestedAddress}</strong></p>
          {canManage && <button type="button" className="text-button" onClick={() => setEditing(true)}>Zmień adres</button>}
        </>}
      </li>
      <li className={`int-flow-step${waiting && !verified ? " is-current" : verified ? " is-done" : ""}`}>
        <div className="int-flow-title"><span className="int-flow-num">{verified ? <AppIcon name="tick-circle" size={16} /> : 2}</span><h4>Poczekaj do 24 godzin</h4></div>
        {verified ? <StatusPill tone="ok" label="Konto zweryfikowane, możesz połączyć" />
          : waiting ? <StatusPill tone="wait" label="Czekamy na weryfikację" />
          : <StatusPill tone="off" label="Najpierw krok 1" />}
        <p>{verified ? "Gotowe. Przejdź do kroku 3." : "Sprawdzamy konto i dodajemy je ręcznie. Zwykle trwa to kilka godzin. Ta strona sama pokaże, gdy będzie gotowe."}</p>
      </li>
      <li className={`int-flow-step${verified ? " is-current" : " is-locked"}`}>
        <div className="int-flow-title"><span className="int-flow-num">3</span><h4>Połącz konto</h4></div>
        {verified && canManage && available
          ? <a className="primary-button" href="/api/integrations/gmail/start">Połącz Gmail</a>
          : <button type="button" className="primary-button" disabled>Połącz Gmail</button>}
        <p>{verified
          ? `Wybierz konto Google. Jeśli zobaczysz „Google nie zweryfikował tej aplikacji”, kliknij „Zaawansowane”, a potem „Przejdź do ${GOOGLE_APP_NAME}”.`
          : "Przycisk włączy się, gdy zweryfikujemy Twoje konto. Nic więcej nie musisz robić."}</p>
      </li>
    </ol>
    <div className="int-more-row">
      <More label="Dlaczego trzeba czekać?"><Steps items={[
        "Google sprawdza każdą nową aplikację, która ma dostęp do poczty. To trwa kilka tygodni.",
        "Do tego czasu Google wpuszcza tylko konta, które sami dopiszemy do listy.",
        "Dlatego prosimy o adres — dopisujemy go ręcznie, zwykle tego samego dnia.",
        ...(weeklyReconnect ? ["Do tego czasu Google co 7 dni prosi też o ponowne połączenie. Wystarczy wtedy kliknąć „Połącz ponownie” — to kilka sekund."] : []),
      ]} /></More>
    </div>
  </>;
  if (returning) return <div className="int-pane">
    <p className="int-purpose">Asystent czyta maile od klientów i przygotowuje odpowiedzi do zatwierdzenia.</p>
    {!canManage && <div className="int-note">Gmail łączy właściciel albo administrator firmy. Poproś go o ponowne połączenie.</div>}
    {!available && canManage && <div className="int-note">Logowanie przez Google chwilowo nie działa na Twoim koncie. Napisz do nas, a włączymy je.</div>}
    {notice && <div className="form-message success" role="status">{notice}</div>}
    {error && <div className="form-message error" role="alert">{error}</div>}
    {permanent ? passwordSteps(requestedAddress || "", () => setPermanent(false)) : <>
      <div className="int-upgrade">
        <div><strong>Kroki masz już za sobą</strong><p>Kliknij „Połącz Gmail” i wybierz to samo konto Google co wcześniej.{weeklyReconnect && " Google poprosi o to znowu za 7 dni."}</p></div>
        {canManage && available ? <a className="primary-button" href="/api/integrations/gmail/start">Połącz Gmail</a> : <button type="button" className="primary-button" disabled>Połącz Gmail</button>}
      </div>
      {canManage && weeklyReconnect && <p className="int-skip">Nie chcesz tego powtarzać co tydzień? <button type="button" className="text-button" onClick={() => setPermanent(true)}>Połącz na stałe hasłem aplikacji</button></p>}
      <More label="Nie działa albo to inne konto? Pokaż wszystkie kroki">{byGoogle}</More>
      <div className="int-more-row">{about}</div>
    </>}
  </div>;

  const googleState = verified ? "konto zweryfikowane, możesz połączyć" : waiting ? "czekamy na weryfikację" : "z weryfikacją do 24 godzin";

  return <div className="int-pane">
    <p className="int-purpose">Asystent czyta maile od klientów i przygotowuje odpowiedzi do zatwierdzenia. Nie masz Gmaila? Połącz <a href="#inna-poczta">inną pocztę</a>.</p>
    {!canManage && <div className="int-note">Gmail łączy właściciel albo administrator firmy. Poproś go o te 3 kroki.</div>}
    {notice && <div className="form-message success" role="status">{notice}</div>}
    {error && weeklyReconnect && <div className="form-message error" role="alert">{error}</div>}
    {weeklyReconnect ? passwordSteps(requestedAddress || "", undefined, <More label={`Wolę logowanie przez Google (${googleState})`}>{byGoogle}</More>)
      : <>{byGoogle}<div className="int-more-row">{about}</div></>}
  </div>;
}
