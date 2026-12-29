"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import AppIcon from "@/app/app-icon";
import { More, Steps } from "@/app/integrations/integration-card";
import { GOOGLE_APP_PASSWORDS_URL, GOOGLE_TWO_STEP_URL, googleAppPassword } from "@/lib/integrations/mailbox.mjs";
import { errorText } from "@/lib/ui/error-text.mjs";
import { BRAND } from "@/lib/brand.mjs";

/** Tak samo, jak pokazuje je Google: „abcd efgh ijkl mnop” — łatwo porównać. */
const grouped = (value: string) => value.replace(/\s+/g, "").match(/.{1,4}/g)?.join(" ") || "";
const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

/**
 * Gmail na stałe w trzech krokach: włącz weryfikację dwuetapową, utwórz hasło aplikacji, wklej je i połącz.
 * Weryfikacja jest pierwsza, bo bez niej Google zamiast haseł pokazuje „Ustawienie nie jest dostępne na Twoim koncie”.
 * Sprawdzamy je już w przeglądarce, więc wpisane przez pomyłkę zwykłe hasło nigdzie nie zostaje wysłane.
 */
export default function GmailPasswordSteps({ address: initial, canManage, current = null, replaces = null, onConnected, onCancel, children }: {
  address: string; canManage: boolean;
  /** Gmail połączony teraz. Inny adres go zastąpi. */
  current?: string | null;
  /** Inna skrzynka połączona hasłem, którą to połączenie zastąpi. */
  replaces?: string | null;
  onConnected: (email: string) => void; onCancel?: () => void;
  /** Dalsze rozwijane wyjaśnienia w tym samym rzędzie. */
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const [address, setAddress] = useState(initial);
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Google nie mówi nam, czy weryfikacja jest włączona, więc potwierdza to właściciel.
  const [guarded, setGuarded] = useState(false);
  const [opened, setOpened] = useState(false);
  const letters = secret.replace(/\s+/g, "").length;
  const wrong = /[^a-z0-9\s]/i.test(secret) || letters > 16;
  const typed = address.trim().toLowerCase(), ready = EMAIL.test(typed) && Boolean(googleAppPassword(secret));
  const secured = guarded || letters > 0;
  const account = EMAIL.test(typed) ? <>konto <strong>{typed}</strong></> : "konto, które łączysz";
  const old = current && EMAIL.test(typed) && typed !== current.toLowerCase() ? `Ten Gmail zastąpi połączony teraz: ${current}.`
    : replaces ? `Przez hasło można połączyć jedną skrzynkę. Gmail zastąpi połączoną teraz: ${replaces}.` : "";

  async function connect(event: React.FormEvent) {
    event.preventDefault();
    const password = googleAppPassword(secret);
    if (!ready || !password) { setError("Wpisz adres Gmail i wklej 16 liter hasła aplikacji."); return; }
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/integrations/imap", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ preset: "gmail", email: address.trim(), password }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Nie udało się połączyć Gmaila.");
      setSecret("");
      if (payload.review) return router.push("/inbox/waiting");
      onConnected(payload.email || address.trim()); router.refresh();
    } catch (cause) { setError(errorText(cause, "Nie udało się połączyć Gmaila.")); }
    finally { setBusy(false); }
  }

  return <><form className="int-password" onSubmit={connect}>
    <ol className="int-flow" aria-label="Połącz Gmail na stałe w 3 krokach">
      <li className={`int-flow-step${secured ? " is-done" : " is-current"}`}>
        <div className="int-flow-title"><span className="int-flow-num">{secured ? <AppIcon name="tick-circle" size={16} /> : 1}</span><h4>Włącz weryfikację dwuetapową</h4></div>
        <p>Bez niej Google nie pozwala tworzyć haseł aplikacji. Wybierz {account} i dodaj swój numer telefonu.</p>
        <a className="secondary-button int-out" href={GOOGLE_TWO_STEP_URL} target="_blank" rel="noreferrer">Włącz w Google<AppIcon name="link-2" size={14} /></a>
        {!secured && <button type="button" className="text-button" onClick={() => setGuarded(true)}>Mam ją włączoną</button>}
      </li>
      <li className={`int-flow-step${ready ? " is-done" : secured && !opened ? " is-current" : ""}`}>
        <div className="int-flow-title"><span className="int-flow-num">{ready ? <AppIcon name="tick-circle" size={16} /> : 2}</span><h4>Utwórz hasło aplikacji</h4></div>
        <p>Wpisz nazwę, np. {BRAND}, i kliknij „Utwórz”. Skopiuj 16 liter, które pokaże Google.</p>
        <a className="secondary-button int-out" href={GOOGLE_APP_PASSWORDS_URL} target="_blank" rel="noreferrer" onClick={() => setOpened(true)}>Otwórz hasła aplikacji<AppIcon name="link-2" size={14} /></a>
        {opened && !letters && <p className="int-hint" role="status"><strong>„Ustawienie nie jest dostępne”?</strong> Weryfikacja z kroku 1 jest jeszcze wyłączona albo wybrane jest inne konto Google.</p>}
      </li>
      <li className={`int-flow-step${ready || opened || letters ? " is-current" : ""}`}>
        <div className="int-flow-title"><span className="int-flow-num">3</span><h4>Wklej je i połącz</h4></div>
        <label className="int-field"><span>Twój adres Gmail</span>
          <input type="email" inputMode="email" autoComplete="email" placeholder="jan.kowalski@gmail.com" value={address} disabled={!canManage || busy} onChange={event => { setAddress(event.target.value); setError(""); }} />
        </label>
        <label className="int-field"><span>Hasło aplikacji</span>
          <input type="text" className="int-secret" autoComplete="off" autoCapitalize="none" spellCheck={false} data-1p-ignore data-lpignore="true" placeholder="abcd efgh ijkl mnop" value={secret} disabled={!canManage || busy}
            aria-describedby="gmail-secret-hint" aria-invalid={wrong || undefined}
            onChange={event => { const next = event.target.value; setSecret(next.length - secret.length > 3 ? grouped(next) : next); setError(""); }} />
        </label>
        <p id="gmail-secret-hint" className={wrong ? "int-error" : "int-muted"} role={wrong ? "alert" : undefined}>{wrong ? "To nie wygląda na hasło aplikacji. Google tworzy 16 liter. Nie wpisuj tu zwykłego hasła do konta."
          : letters ? `${letters} z 16 liter` : "To osobne hasło tylko dla Asystenta, nie hasło do Twojego konta."}</p>
        <button className="primary-button" disabled={!canManage || !ready || busy}>{busy ? "Sprawdzam połączenie…" : "Połącz Gmail"}</button>
        <p>Działa od razu i nie wygasa. Nowe hasło będzie potrzebne dopiero, gdy zmienisz hasło do konta Google.</p>
        {error && <p className="int-error" role="alert">{error}</p>}
      </li>
    </ol>
    {old && <div className="int-note is-wait">{old}</div>}
  </form>
    <div className="int-more-row">
      <More label="Google pisze, że to niedostępne?"><Steps items={[
        <><a href={GOOGLE_TWO_STEP_URL} target="_blank" rel="noreferrer">Sprawdź weryfikację dwuetapową</a>. Musi być włączona na tym samym koncie. Po włączeniu otwórz hasła aplikacji jeszcze raz.</>,
        "Masz w przeglądarce kilka kont Google? Przy otwieraniu strony wybierz to, które łączysz.",
        "Konto w firmie albo szkole: hasła aplikacji odblokowuje administrator tego konta.",
        "Przy Ochronie zaawansowanej i samych kluczach bezpieczeństwa Google ich nie tworzy. Połącz wtedy Gmaila przez logowanie Google.",
      ]} /></More>
      <More label="Czy to bezpieczne?"><ul className="int-list">
        <li>Używamy tego hasła tylko do odbierania i wysyłania maili.</li>
        <li>Przechowujemy je zaszyfrowane na serwerze. Nie trafia do przeglądarki ani do logów.</li>
        <li>Usuniesz je w każdej chwili na tej samej stronie Google albo klikając tu „Rozłącz”.</li>
        <li>Google zaleca logowanie przez swoje okno, gdy się da. U nas oznacza to na razie czekanie na weryfikację i łączenie od nowa co 7 dni, dlatego proponujemy hasło aplikacji.</li>
      </ul></More>
      {children}
      {onCancel && <button type="button" className="text-button int-quiet" onClick={onCancel}>Anuluj</button>}
    </div>
  </>;
}
