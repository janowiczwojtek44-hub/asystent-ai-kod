"use client";
import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import BrandMark from "@/app/brand-mark";
import { errorText } from "@/lib/ui/error-text.mjs";
import { isLeakedPassword, LEAKED_PASSWORD } from "@/lib/auth/leaked-password.mjs";
import BrandName from "@/app/brand-name";

export default function UpdatePasswordForm() {
  const [password, setPassword] = useState(""); const [confirm, setConfirm] = useState("");
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false); const router = useRouter();
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); setError(""); if (password.length < 8) { setError("Hasło musi mieć co najmniej 8 znaków."); return; } if (password !== confirm) { setError("Hasła nie są takie same."); return; } setBusy(true); try { if (await isLeakedPassword(password)) { setError(LEAKED_PASSWORD); return; } const { error: authError } = await createClient().auth.updateUser({ password }); if (authError) throw authError; router.replace("/"); router.refresh(); } catch (cause) { setError(errorText(cause, "Nie udało się zmienić hasła.")); } finally { setBusy(false); } }
  return <main className="config-screen"><section className="config-card auth-card"><Link className="brand centered" href="/"><BrandMark /><BrandName /></Link><div className="eyebrow">Bezpieczeństwo konta</div><h1>Ustaw nowe hasło</h1><p>Wybierz hasło o długości co najmniej 8 znaków.</p><form className="auth-form" onSubmit={submit}><label>Nowe hasło<input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={e => setPassword(e.target.value)} /></label><label>Potwierdź nowe hasło<input type="password" autoComplete="new-password" minLength={8} required value={confirm} onChange={e => setConfirm(e.target.value)} /></label>{error && <div className="form-message error" role="alert">{error}</div>}<button className="primary-button auth-submit" disabled={busy}>{busy ? "Zapisuję…" : "Zmień hasło"}</button></form></section></main>;
}
