"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { errorText } from "@/lib/ui/error-text.mjs";
import { TRIAL_DAYS } from "@/lib/ai/allowance-view.mjs";
import { isLeakedPassword, LEAKED_PASSWORD } from "@/lib/auth/leaked-password.mjs";

export type AuthMode = "signin" | "signup" | "reset";

/** Obsługa kont waży więcej niż cała strona główna, więc pobieramy ją dopiero, gdy ktoś zaczyna wypełniać formularz. */
const accounts = () => import("@/lib/supabase/client");

/** Formularz konta: logowanie, rejestracja i reset hasła. `next`: ekran, z którego przyszła osoba bez aktywnej sesji. */
export default function AuthPanel({ initialMode, authState, accessState, next }: { initialMode: AuthMode; authState?: string; accessState?: string; next?: string }) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(() => authState === "check-email" ? "Konto utworzone. Sprawdź pocztę i kliknij najnowszy link potwierdzający." : "");
  const [error, setError] = useState(() => {
    if (authState === "expired") return "Link potwierdzający wygasł lub został już użyty. Wyślij nowy link w zakładce „Załóż konto” albo zresetuj hasło.";
    if (authState === "invalid") return "Sprawdź adres e-mail i upewnij się, że hasło ma co najmniej 8 znaków.";
    if (authState === "error") return "Nie udało się potwierdzić logowania. Spróbuj ponownie lub wyślij nowy link.";
    if (accessState === "setup") return "Logowanie chwilowo nie działa. Spróbuj ponownie za kilka minut.";
    return "";
  });
  const router = useRouter();
  function switchMode(wanted: AuthMode) {
    setMode(wanted); setError(""); setMessage(""); setPassword(""); setConfirmation("");
  }

  async function resendConfirmation() {
    setError(""); setMessage("");
    if (!email.trim()) { setError("Wpisz adres e-mail, na który wysłaliśmy poprzedni link."); return; }
    setBusy(true);
    try {
      const { error: resendError } = await (await accounts()).createClient().auth.resend({ type: "signup", email, options: { emailRedirectTo: `${window.location.origin}/auth/callback` } });
      if (resendError) throw resendError;
      setMessage("Jeśli konto wymaga potwierdzenia, wysłaliśmy nowy link. Użyj najnowszej wiadomości i otwórz link tylko raz.");
    } catch (cause) {
      setError(errorText(cause, "Nie udało się wysłać wiadomości."));
    } finally { setBusy(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setMessage("");
    if (mode === "signup" && (!firstName.trim() || !lastName.trim())) { setError("Podaj imię i nazwisko."); return; }
    if (mode === "signup" && password.length < 8) { setError("Hasło musi mieć co najmniej 8 znaków."); return; }
    if (mode === "signup" && password !== confirmation) { setError("Hasła nie są takie same."); return; }
    if (mode === "signup" && !accepted) { setError("Zaakceptuj regulamin i politykę prywatności."); return; }
    setBusy(true);
    try {
      const supabase = (await accounts()).createClient();
      if (mode === "signup") {
        if (await isLeakedPassword(password)) { setError(LEAKED_PASSWORD); return; }
        const { data, error: authError } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: `${window.location.origin}/auth/callback`, data: { first_name: firstName.trim().slice(0, 80), last_name: lastName.trim().slice(0, 80), full_name: `${firstName.trim()} ${lastName.trim()}`.slice(0, 160) } } });
        if (authError) throw authError;
        if (data.session) { router.replace("/onboarding"); router.refresh(); }
        else setMessage("Konto utworzone. Sprawdź pocztę i kliknij najnowszy link potwierdzający. Linki są jednorazowe.");
      } else if (mode === "signin") {
        const { error: authError } = await supabase.auth.signInWithPassword({ email, password });
        if (authError) throw authError;
        router.replace(next || "/"); router.refresh();
      } else {
        const { error: authError } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/auth/callback` });
        if (authError) throw authError;
        setMessage("Wysłaliśmy link do zmiany hasła. Sprawdź swoją pocztę.");
      }
    } catch (cause) {
      setError(errorText(cause, "Nie udało się wykonać operacji."));
    } finally { setBusy(false); }
  }

  const title = mode === "signin" ? "Zaloguj się" : mode === "signup" ? "Załóż konto" : "Zresetuj hasło";
  return <section className="auth-card">
    <h2 id="auth-title">{title}</h2>
    <p>{mode === "signin" ? next ? "Zaraz potem otworzymy ekran, na który chcesz wejść." : "Skrzynka, kalendarz i klienci Twojej firmy." : mode === "signup" ? `${TRIAL_DAYS} dni za darmo, bez karty. Stronę rezerwacji ustawisz w kilka minut.` : "Podaj adres e-mail. Wyślemy Ci link do ustawienia nowego hasła."}</p>
    {mode !== "reset" && <div className="auth-tabs" role="tablist" aria-label="Logowanie lub rejestracja">
      <button type="button" role="tab" aria-selected={mode === "signin"} className={mode === "signin" ? "selected" : ""} onClick={() => switchMode("signin")}>Zaloguj się</button>
      <button type="button" role="tab" aria-selected={mode === "signup"} className={mode === "signup" ? "selected" : ""} onClick={() => switchMode("signup")}>Załóż konto</button>
    </div>}
    <form className="auth-form" onSubmit={submit} onFocus={() => { void accounts().catch(() => undefined); }}>
      {mode === "signup" && <div className="auth-name-row">
        <label>Imię<input name="first_name" autoComplete="given-name" required maxLength={80} value={firstName} onChange={event => setFirstName(event.target.value)} placeholder="Anna" /></label>
        <label>Nazwisko<input name="last_name" autoComplete="family-name" required maxLength={80} value={lastName} onChange={event => setLastName(event.target.value)} placeholder="Kowalska" /></label>
      </div>}
      <label>Adres e-mail<input name="email" type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)} placeholder="ty@firma.pl" /></label>
      {mode !== "reset" && <label>{mode === "signup" ? "Hasło, co najmniej 8 znaków" : "Hasło"}<input name="password" type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} required minLength={mode === "signup" ? 8 : 1} value={password} onChange={event => setPassword(event.target.value)} /></label>}
      {mode === "signup" && <label>Powtórz hasło<input name="password_confirmation" type="password" autoComplete="new-password" required minLength={8} value={confirmation} onChange={event => setConfirmation(event.target.value)} /></label>}
      {mode === "signup" && <label className="auth-consent"><input type="checkbox" required checked={accepted} onChange={event => setAccepted(event.target.checked)} /><span>Akceptuję <a href="/regulamin" target="_blank">Regulamin</a> i <a href="/polityka-prywatnosci" target="_blank">Politykę prywatności</a>.</span></label>}
      {error && <div className="form-message error" role="alert">{error}</div>}{message && <div className="form-message success" role="status">{message}</div>}
      <button className="primary-button auth-submit" type="submit" disabled={busy}>{busy ? "Proszę czekać…" : mode === "signin" ? "Zaloguj się" : mode === "signup" ? "Załóż konto" : "Wyślij link"}</button>
      {mode === "signup" && <button className="text-button resend-button" type="button" disabled={busy} onClick={resendConfirmation}>{busy ? "Wysyłanie…" : "Nie działa link z e-maila? Wyślij go ponownie"}</button>}
    </form>
    {mode === "signin" ? <button className="text-button" type="button" onClick={() => switchMode("reset")}>Nie pamiętasz hasła?</button> : mode === "reset" ? <button className="text-button" type="button" onClick={() => switchMode("signin")}>Wróć do logowania</button> : null}
    <small>{mode === "signup" ? `Po ${TRIAL_DAYS} dniach decyzja należy do Ciebie. Nic nie pobieramy automatycznie.` : "Dane Twojej firmy są oddzielone od innych kont."}</small>
  </section>;
}
