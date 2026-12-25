"use client";

import { useEffect, useState } from "react";
import AppIcon from "@/app/app-icon";
import Leaves from "@/app/ui/leaves";
import { CHANNEL_COLOR, CHANNEL_SHORT, type InboxChannel } from "@/lib/inbox/channels";
import { errorText } from "@/lib/ui/error-text.mjs";
import { warsawInputToIso } from "@/lib/warsaw-time.mjs";
import { call, nextHourLocal, plannedWhen, type ChannelInfo } from "./shared";

/** Do kogo piszemy, gdy okno otwiera się z rozmowy („Napisz kolejną wiadomość”). */
export type ComposeTo = { channel: InboxChannel; recipient: string; subject: string };

export function Composer({ channels, to, later = false, onClose, onPlanned }: { channels: ChannelInfo[]; to?: ComposeTo | null; /** Od razu „O wybranej porze”. */ later?: boolean; onClose: () => void; onPlanned: (notice: string) => Promise<void> }) {
  const [channel, setChannel] = useState<InboxChannel>(to?.channel || channels[0]?.id || "gmail");
  const [recipient, setRecipient] = useState(to?.recipient || "");
  const [subject, setSubject] = useState(to?.subject || "");
  const [body, setBody] = useState("");
  const [brief, setBrief] = useState("");
  const [mode, setMode] = useState<"now" | "later">(later ? "later" : "now");
  const [sendAt, setSendAt] = useState(nextHourLocal());
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const email = channel !== "whatsapp";
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);
  async function write() {
    setBusy("ai"); setError("");
    try {
      const payload = await call<{ subject: string; body: string }>("/api/inbox/compose", { method: "POST", body: JSON.stringify({ brief, channel }) });
      setBody(payload.body); if (email && payload.subject) setSubject(payload.subject);
    } catch (cause) { setError(errorText(cause, "AI nie przygotowało wiadomości.")); }
    finally { setBusy(""); }
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy("send"); setError("");
    try {
      const at = mode === "now" ? new Date() : new Date(warsawInputToIso(sendAt));
      if (!Number.isFinite(at.getTime())) throw new Error("Wybierz termin wysyłki.");
      if (mode === "later" && at.getTime() < Date.now() - 60000) throw new Error("Ta godzina już minęła. Wybierz późniejszą.");
      await call("/api/inbox/scheduled", { method: "POST", body: JSON.stringify({ channel, recipient, subject, body, sendAt: at.toISOString() }) });
      await onPlanned(mode === "now" ? "Wiadomość wyślemy w ciągu minuty." : `Wyślemy ${plannedWhen(at.toISOString())}.`);
    } catch (cause) { setError(errorText(cause, "Nie udało się zaplanować wiadomości.")); setBusy(""); }
  }
  return <div className="ibx-modal" role="dialog" aria-modal="true" aria-labelledby="ibx-compose-title" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <form className="ibx-modal-card" onSubmit={submit}>
      <header><h2 id="ibx-compose-title">Nowa wiadomość</h2><button type="button" className="ibx-close" onClick={onClose} aria-label="Zamknij">×</button></header>
      <div className="ibx-compose-channels" role="radiogroup" aria-label="Kanał">
        {channels.map(item => <button key={item.id} type="button" role="radio" aria-checked={channel === item.id} className={channel === item.id ? "active" : ""} onClick={() => setChannel(item.id)}>
          <span className="ws-dot" style={{ background: CHANNEL_COLOR[item.name ? "gmail" : item.id] }} />{item.name || CHANNEL_SHORT[item.id]}</button>)}
      </div>
      {channels.find(item => item.id === channel)?.account && <p className="ibx-hint">Wyślemy z konta: <strong>{channels.find(item => item.id === channel)?.account}</strong></p>}
      <label>{email ? "Do (adres e-mail)" : "Do (numer telefonu)"}<input required value={recipient} onChange={event => setRecipient(event.target.value)} type={email ? "email" : "tel"} inputMode={email ? "email" : "tel"} placeholder={email ? "klient@firma.pl" : "+48 600 100 200"} autoComplete="off" /></label>
      {email && <label>Temat<input value={subject} maxLength={300} onChange={event => setSubject(event.target.value)} placeholder="np. Przypomnienie o wizycie" /></label>}
      <div className="ibx-ai-brief">
        <label>Poproś AI o tekst<input value={brief} maxLength={2000} onChange={event => setBrief(event.target.value)} placeholder="np. przypomnij o wizycie w piątek o 10 i poproś o potwierdzenie" /></label>
        <button type="button" className="secondary-button" disabled={busy !== "" || brief.trim().length < 3} onClick={() => void write()}><AppIcon name="magicpen" size={16} />{busy === "ai" ? "Piszę…" : "Napisz z AI"}</button>
      </div>
      <label>Treść<textarea required rows={6} maxLength={8000} value={body} onChange={event => setBody(event.target.value)} placeholder="Napisz wiadomość albo poproś AI powyżej." /></label>
      <fieldset className="ibx-when"><legend>Kiedy wysłać</legend>
        <label><input type="radio" name="when" checked={mode === "now"} onChange={() => setMode("now")} />Teraz</label>
        <label><input type="radio" name="when" checked={mode === "later"} onChange={() => setMode("later")} />O wybranej porze</label>
        {mode === "later" && <><input type="datetime-local" value={sendAt} onChange={event => setSendAt(event.target.value)} aria-label="Termin wysyłki (czas polski)" />
          {warsawInputToIso(sendAt) && <small className="ibx-hint">Wyślemy {plannedWhen(warsawInputToIso(sendAt))}.</small>}</>}
      </fieldset>
      {!email && <p className="ibx-hint">WhatsApp dostarczy zwykłą wiadomość tylko osobie, która napisała do Ciebie w ciągu ostatnich 24 godzin. Wiadomości do nowych osób wymagają szablonów zatwierdzonych przez Meta.</p>}
      {error && <p className="form-message error" role="alert">{error}</p>}
      <footer><button type="button" className="secondary-button" onClick={onClose}>Anuluj</button><button className="primary-button" disabled={busy !== "" || !body.trim() || !recipient.trim()}>{busy === "send" ? "Zapisuję…" : mode === "now" ? "Wyślij" : "Zaplanuj wysyłkę"}</button></footer>
    </form>
    <Leaves />
  </div>;
}
