"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import AppIcon from "@/app/app-icon";
import { More, StatusPill, Steps } from "@/app/integrations/integration-card";
import { META_DEVELOPER_SIGNUP_URL, META_REQUESTS_URL, facebookProfileHandle, type MetaAccessStage } from "@/lib/integrations/meta-access.mjs";
import { SUPPORT_EMAIL, supportMailto } from "@/lib/support-contact";
import { errorText } from "@/lib/ui/error-text.mjs";
import { BRAND, META_APP_NAME } from "@/lib/brand.mjs";

const ABOUT = <>
  <p>Po połączeniu nie musisz zaglądać do Messengera i Instagrama — wiadomości od klientów są w jednym miejscu, w Skrzynce. Posty na Facebooka i Instagrama publikujesz z zakładki Social.</p>
  <p>Przykład: ktoś pyta pod postem o cenę. Asystent przygotowuje odpowiedź, a Ty klikasz „Wyślij”.</p>
</>;

/** Ikona „otwiera się w nowej karcie” przy przyciskach prowadzących na strony Meta. */
const External = () => <AppIcon name="link-2" size={14} />;

/**
 * Facebook i Instagram w czterech krokach, jak Gmail:
 * 1) darmowe konto dewelopera Meta, 2) link do profilu, 3) akceptacja zaproszenia, 4) połączenie.
 * Kroki 3 i 4 włączają się, gdy administrator oznaczy zgłoszenie jako „zaproszone”.
 * Kto już kiedyś łączył i kliknął „Rozłącz”, widzi od razu przycisk, a kroki są zwinięte.
 */
export default function MetaSteps({ stage, requestedProfile, requestStatus = null, canManage, available }: {
  stage: Exclude<MetaAccessStage, "connected" | "expired">; requestedProfile: string | null; requestStatus?: string | null; canManage: boolean; available: boolean;
}) {
  const router = useRouter();
  const [profile, setProfile] = useState(requestedProfile || "");
  const [editing, setEditing] = useState(stage === "not_requested" || (stage === "returning" && !requestedProfile));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [sent, setSent] = useState(false);
  const returning = stage === "returning";
  // Kto wraca i zgłosił inne konto, widzi w rozwiniętych krokach stan tego nowego zgłoszenia.
  const ready = stage === "ready" || (returning && requestStatus === "invited" && !sent);
  const waiting = !ready && (stage === "waiting" || sent || (returning && requestStatus === "pending"));
  const asking = editing && (!ready || returning);
  const handle = facebookProfileHandle(requestedProfile || profile);

  async function send() {
    setError(""); setSaving(true);
    try {
      const response = await fetch("/api/integrations/meta/access-request", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ profileUrl: profile.trim() }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Nie udało się wysłać zgłoszenia.");
      setProfile(payload.profileUrl || profile); setSent(true); setEditing(false); router.refresh();
    } catch (cause) { setError(errorText(cause, "Nie udało się wysłać zgłoszenia.")); }
    finally { setSaving(false); }
  }

  const connect = canManage && available ? <a className="primary-button" href="/api/integrations/meta/start">Połącz Facebook</a>
    : <button type="button" className="primary-button" disabled>Połącz Facebook</button>;
  const flow = <ol className="int-flow is-four" aria-label="Połącz Facebook i Instagram w 4 krokach">
    <li className={`int-flow-step${asking ? " is-current" : " is-done"}`}>
      <div className="int-flow-title"><span className="int-flow-num">{asking ? 1 : <AppIcon name="tick-circle" size={16} />}</span><h4>Załóż konto dewelopera Meta</h4></div>
      <p>Zalogowany na Facebooku kliknij „Dalej”, potwierdź telefon i e-mail kodem, a na końcu wybierz dowolny zawód. Rejestracja jest darmowa i nie zmienia nic na Twoim profilu.</p>
      <a className="secondary-button int-out" href={META_DEVELOPER_SIGNUP_URL} target="_blank" rel="noreferrer">Otwórz stronę Meta<External /></a>
    </li>
    <li className={`int-flow-step${asking ? " is-current" : " is-done"}`}>
      <div className="int-flow-title"><span className="int-flow-num">{asking ? 2 : <AppIcon name="tick-circle" size={16} />}</span><h4>Wyślij nam link do profilu</h4></div>
      {asking ? <>
        <p>Otwórz swój profil na Facebooku i skopiuj adres z paska przeglądarki. Dodamy Cię do aplikacji.</p>
        <label className="int-field"><span>Link do Twojego profilu</span>
          <input type="url" inputMode="url" autoComplete="url" placeholder="facebook.com/jan.kowalski" value={profile} disabled={!canManage || saving}
            onChange={event => { setProfile(event.target.value); setError(""); }}
            onKeyDown={event => { if (event.key === "Enter" && profile.trim() && canManage) { event.preventDefault(); void send(); } }} />
        </label>
        {error && <p className="int-error" role="alert">{error}</p>}
        <button type="button" className="primary-button" disabled={!canManage || saving || !profile.trim()} onClick={() => void send()}>{saving ? "Wysyłam…" : "Wyślij zgłoszenie"}</button>
        <p className="int-copy-row"><span>Masz pytanie? Napisz na <strong>{SUPPORT_EMAIL}</strong></span></p>
      </> : <>
        <p>Wysłane: <strong>{handle || requestedProfile || profile}</strong></p>
        {canManage && (!ready || returning) && <button type="button" className="text-button" onClick={() => setEditing(true)}>Zmień link</button>}
      </>}
    </li>
    <li className={`int-flow-step${ready || waiting ? " is-current" : " is-locked"}`}>
      <div className="int-flow-title"><span className="int-flow-num">3</span><h4>Zaakceptuj zaproszenie</h4></div>
      {waiting && <StatusPill tone="wait" label="Zwykle tego samego dnia" />}
      <p>{ready ? `Otwórz stronę zaproszeń (zalogowany na Facebooku) i kliknij „Potwierdź” przy „${META_APP_NAME}”.`
        : waiting ? "Dodajemy Cię do aplikacji. Ta strona sama pokaże, gdy zaproszenie będzie gotowe."
        : "Włączy się, gdy wyślesz link w kroku 2."}</p>
      {ready ? <a className="primary-button int-out" href={META_REQUESTS_URL} target="_blank" rel="noreferrer">Otwórz zaproszenia<External /></a>
        : <button type="button" className="primary-button" disabled>Otwórz zaproszenia</button>}
    </li>
    <li className={`int-flow-step${ready ? " is-current" : " is-locked"}`}>
      <div className="int-flow-title"><span className="int-flow-num">4</span><h4>Połącz Facebook</h4></div>
      <p>{ready
        ? "Zaloguj się, zaznacz wszystkie strony firmy i konto Instagram, zostaw zgody włączone i kliknij „Zapisz”. Potem wybierz stronę z listy."
        : "Przycisk włączy się po zaproszeniu. Nic więcej nie musisz robić."}</p>
      {ready ? connect : <button type="button" className="primary-button" disabled>Połącz Facebook</button>}
    </li>
  </ol>;
  return <div className="int-pane">
    <p className="int-purpose">Wiadomości z Messengera i Instagrama trafiają do Skrzynki, a posty publikujesz z zakładki Social. Potrzebujesz strony firmowej na Facebooku, na której jesteś administratorem.</p>
    {!canManage && <div className="int-note">Facebooka łączy właściciel albo administrator firmy. {returning ? "Poproś go o ponowne połączenie." : "Poproś go o te 4 kroki."}</div>}
    {!available && canManage && <div className="int-note">Facebook chwilowo nie działa na Twoim koncie. <a href={supportMailto(`${BRAND}: Facebook`, "Dzień dobry,\nproszę o włączenie Facebooka na moim koncie.")}>Napisz do nas</a>, a włączymy go.</div>}
    {returning && <div className="int-upgrade">
      <div><strong>Kroki masz już za sobą</strong><p>Kliknij „Połącz Facebook” i zaloguj się tym samym kontem co wcześniej. Zaznacz strony firmy i Instagram, zostaw zgody włączone i kliknij „Zapisz”.</p></div>
      {connect}
    </div>}
    {!returning && !ready && canManage && available && <p className="int-skip">Ten Facebook był tu już kiedyś połączony? <a href="/api/integrations/meta/start">Połącz od razu</a>, bez tych kroków.</p>}
    {returning ? <More label="Nie działa albo to inne konto? Pokaż wszystkie kroki">{flow}</More> : flow}
    <div className="int-more-row">
      <More label="Co to jest i po co mi to?">{ABOUT}</More>
      <More label="Dlaczego tyle kroków?"><Steps items={[
        "Meta sprawdza każdą nową aplikację, która ma dostęp do wiadomości. Do tego czasu łączyć mogą się tylko osoby, które sami dodamy.",
        "Meta pozwala dodać tylko osoby z kontem dewelopera — stąd krok 1. Konto jest darmowe.",
        "Robisz to raz. Później łączysz się jednym kliknięciem.",
      ]} /></More>
      <More label="Instagram nie jest kontem firmowym?"><Steps items={[
        "W aplikacji Instagram: Ustawienia → Typ konta i narzędzia → Przełącz na konto profesjonalne (Firma).",
        "Na Facebooku otwórz swoją stronę → Ustawienia → Połączone konta → Instagram → Połącz konto.",
      ]} /></More>
    </div>
  </div>;
}
