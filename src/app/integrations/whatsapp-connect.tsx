"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import IntegrationDetails from "@/app/integrations/integration-card";
import { useConfirm } from "@/app/use-confirm";
import { errorText } from "@/lib/ui/error-text.mjs";

export default function WhatsAppConnect({ connected, expired = false, number, canManage, howTo }: { connected: boolean; expired?: boolean; number?: string; canManage: boolean; howTo?: React.ReactNode }) {
  const router = useRouter();
  const [phoneNumberId, setPhoneNumberId] = useState("");
  const [wabaId, setWabaId] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const [open, setOpen] = useState(false);
  const [ask, confirmDialog] = useConfirm();

  async function connect(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/integrations/whatsapp", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ phoneNumberId: phoneNumberId.trim(), wabaId: wabaId.trim(), accessToken: accessToken.trim(), acknowledgeMetaCharges: consent }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Nie udało się połączyć WhatsAppa.");
      setAccessToken(""); setOpen(false); setNotice("WhatsApp połączony. Nowe wiadomości pojawią się w Skrzynce odbiorczej."); router.refresh();
    } catch (cause) { setError(errorText(cause, "Nie udało się połączyć WhatsAppa.")); }
    finally { setBusy(false); }
  }
  async function disconnect() {
    if (!await ask("Odłączyć WhatsApp? Nowe wiadomości przestaną trafiać do Skrzynki.")) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/integrations/whatsapp", { method: "DELETE" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Nie udało się odłączyć WhatsAppa.");
      setNotice("WhatsApp odłączony."); router.refresh();
    } catch (cause) { setError(errorText(cause, "Nie udało się odłączyć WhatsAppa.")); }
    finally { setBusy(false); }
  }

  return <IntegrationDetails purpose="Wiadomości z WhatsAppa trafiają do Skrzynki, a asystent przygotowuje odpowiedzi."
    account={connected ? number : null}
    problem={expired ? "Połączenie wygasło. Kliknij „Połącz ponownie” i wklej nowy klucz dostępu z Meta." : undefined}
    note={!connected && !expired ? "Nie masz WhatsApp Business? Nie zakładaj go specjalnie — to tylko opcja. Jeśli chcesz, założenie zajmuje ok. 2 minuty." : undefined}
    actions={canManage && !open ? <>
      <button type="button" className={connected ? "secondary-button" : "primary-button"} onClick={() => setOpen(true)}>{expired ? "Połącz ponownie" : connected ? "Zmień numer" : "Połącz WhatsApp"}</button>
      {(connected || expired) && <button type="button" className="text-button int-quiet" disabled={busy} onClick={() => void disconnect()}>Rozłącz</button>}
    </> : undefined}
    howTo={howTo}
    about={<>
      <p>WhatsApp Business to firmowa wersja WhatsAppa. Po połączeniu wiadomości od klientów nie giną w telefonie — widzisz je w Skrzynce razem z mailami.</p>
      <p>Przykład: klient pisze na WhatsAppie „Ile kosztuje strzyżenie?”. Asystent od razu przygotowuje odpowiedź z cennikiem, a Ty ją wysyłasz jednym kliknięciem.</p>
    </>}>
    {confirmDialog}
    {error && <div className="form-message error" role="alert">{error}</div>}{notice && <div className="form-message success" role="status">{notice}</div>}
    {canManage && open && <form className="int-form" onSubmit={connect}>
      <label className="int-field"><span>Identyfikator numeru telefonu</span><input required inputMode="numeric" autoComplete="off" value={phoneNumberId} onChange={event => setPhoneNumberId(event.target.value)} placeholder="np. 109876543210987" /></label>
      <label className="int-field"><span>Identyfikator konta WhatsApp Business</span><input required inputMode="numeric" autoComplete="off" value={wabaId} onChange={event => setWabaId(event.target.value)} placeholder="np. 102345678901234" /></label>
      <label className="int-field"><span>Klucz dostępu z Meta</span><input type="password" required autoComplete="new-password" value={accessToken} onChange={event => setAccessToken(event.target.value)} placeholder="Wklej klucz z Meta Business" /></label>
      <p className="int-muted">Skąd to wziąć? Rozwiń „Co kliknąć?” niżej.</p>
      <label className="auth-consent"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} required />Rozumiem, że powyżej 1000 darmowych rozmów miesięcznie Meta nalicza opłaty na moim koncie WhatsApp Business.</label>
      <div className="int-actions"><button className="primary-button" disabled={busy || !consent}>{busy ? "Sprawdzam numer…" : "Połącz WhatsApp"}</button><button type="button" className="secondary-button" onClick={() => setOpen(false)}>Anuluj</button></div>
    </form>}
  </IntegrationDetails>;
}
