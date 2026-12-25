"use client";

import { FormEvent, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { errorText } from "@/lib/ui/error-text.mjs";

export default function AccountEmailForm({ currentEmail }: { currentEmail: string }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSuccess("");
    const nextEmail = email.trim();
    if (!nextEmail || nextEmail.toLowerCase() === currentEmail.toLowerCase()) {
      setError("Wpisz inny adres e-mail niż obecny.");
      return;
    }

    setBusy(true);
    try {
      const { error: updateError } = await createClient().auth.updateUser({ email: nextEmail });
      if (updateError) throw updateError;
      setEmail("");
      setSuccess("Wysłaliśmy wiadomość z potwierdzeniem zmiany adresu. Nowy adres zacznie działać po potwierdzeniu.");
    } catch (cause) {
      setError(errorText(cause, "Nie udało się rozpocząć zmiany adresu."));
    } finally {
      setBusy(false);
    }
  }

  return <form className="settings-form" onSubmit={submit}>
    <label>Nowy adres e-mail<input type="email" autoComplete="email" maxLength={254} required value={email} onChange={event => setEmail(event.target.value)} placeholder="nowy@adres.pl" /></label>
    {error && <div className="form-message error" role="alert">{error}</div>}
    {success && <div className="form-message success" role="status">{success}</div>}
    <button className="secondary-button" type="submit" disabled={busy}>{busy ? "Wysyłam…" : "Zmień adres e-mail"}</button>
    <small className="field-hint">Zmianę trzeba potwierdzić linkiem wysłanym na nowy adres.</small>
  </form>;
}
