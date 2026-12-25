"use client";

import { FormEvent, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { errorText } from "@/lib/ui/error-text.mjs";
import { isLeakedPassword, LEAKED_PASSWORD } from "@/lib/auth/leaked-password.mjs";

export default function AccountSecurityForm() {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSuccess("");
    if (password.length < 8) {
      setError("Hasło musi mieć co najmniej 8 znaków.");
      return;
    }
    if (password !== confirmation) {
      setError("Hasła nie są takie same.");
      return;
    }

    setBusy(true);
    try {
      if (await isLeakedPassword(password)) { setError(LEAKED_PASSWORD); return; }
      const { error: updateError } = await createClient().auth.updateUser({ password });
      if (updateError) throw updateError;
      setPassword("");
      setConfirmation("");
      setSuccess("Hasło zostało zmienione.");
    } catch (cause) {
      setError(errorText(cause, "Nie udało się zmienić hasła."));
    } finally {
      setBusy(false);
    }
  }

  return <form className="settings-form" onSubmit={submit}>
    <label>Nowe hasło<input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={event => setPassword(event.target.value)} /></label>
    <label>Powtórz nowe hasło<input type="password" autoComplete="new-password" minLength={8} required value={confirmation} onChange={event => setConfirmation(event.target.value)} /></label>
    {error && <div className="form-message error" role="alert">{error}</div>}
    {success && <div className="form-message success" role="status">{success}</div>}
    <button className="primary-button" type="submit" disabled={busy}>{busy ? "Zapisuję…" : "Zmień hasło"}</button>
  </form>;
}
