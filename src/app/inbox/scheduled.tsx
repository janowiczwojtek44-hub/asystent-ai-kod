"use client";

import Link from "next/link";
import { useState } from "react";
import { CHANNEL_COLOR, CHANNEL_SHORT } from "@/lib/inbox/channels";
import { NO_RETRY, classifyScheduledFailure } from "@/lib/inbox/scheduled-status.mjs";
import { errorText } from "@/lib/ui/error-text.mjs";
import { isoToWarsawInput, warsawInputToIso } from "@/lib/warsaw-time.mjs";
import { plannedWhen, senderLabel, type ChannelInfo, type InboxCase, type Names, type Scheduled } from "./shared";

const SCHEDULE_STATUS: Record<string, string> = { scheduled: "Zaplanowana", sending: "Wysyłanie…", sent: "Wysłana", failed: "Nie udało się", cancelled: "Anulowana" };

/** Link do wysłanej wiadomości w Gmailu (otwiera właściwe konto, jeśli jest zalogowane w przeglądarce). */
const gmailLink = (account: string, messageId: string) => `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(account)}#all/${encodeURIComponent(messageId)}`;

function ScheduledEditor({ entry, busy, onSave, onClose }: { entry: Scheduled; busy: boolean; onSave: (changes: { body: string; subject?: string; sendAt: string }) => Promise<void>; onClose: () => void }) {
  const [body, setBody] = useState(entry.body);
  const [subject, setSubject] = useState(entry.subject);
  const [sendAt, setSendAt] = useState(isoToWarsawInput(entry.send_at));
  const [error, setError] = useState("");
  const showSubject = !entry.case_id && ["gmail", "other_email", "imap_email"].includes(entry.channel);
  async function save() {
    setError("");
    const at = warsawInputToIso(sendAt);
    if (!at) { setError("Wybierz termin wysyłki."); return; }
    if (Date.parse(at) < Date.now() - 60000) { setError("Ta godzina już minęła. Wybierz późniejszą."); return; }
    if (!body.trim()) { setError("Treść nie może być pusta."); return; }
    try { await onSave({ body: body.trim(), ...(showSubject ? { subject: subject.trim() } : {}), sendAt: at }); onClose(); }
    catch (cause) { setError(errorText(cause, "Nie udało się zapisać zmian.")); }
  }
  return <div className="ibx-scheduled-edit">
    {showSubject && <label>Temat<input value={subject} maxLength={300} onChange={event => setSubject(event.target.value)} /></label>}
    <label>Treść<textarea rows={5} maxLength={8000} value={body} onChange={event => setBody(event.target.value)} /></label>
    <label>Kiedy wysłać (czas polski)<input type="datetime-local" value={sendAt} onChange={event => setSendAt(event.target.value)} /></label>
    {warsawInputToIso(sendAt) && <small className="ibx-hint">Wyślemy {plannedWhen(warsawInputToIso(sendAt))}.</small>}
    {error && <p className="form-message error" role="alert">{error}</p>}
    <div className="ibx-scheduled-actions">
      <button type="button" className="primary-button" disabled={busy} onClick={() => void save()}>{busy ? "Zapisuję…" : "Zapisz zmiany"}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Anuluj</button>
    </div>
  </div>;
}

export function ScheduledList({ items, busy, onCancel, onRetry, onEdit, cases, channels, names }: { items: Scheduled[]; names?: Names; busy: ReadonlySet<string>; onCancel: (entry: Scheduled) => void; onRetry: (entry: Scheduled) => void;
  onEdit: (entry: Scheduled, changes: { body: string; subject?: string; sendAt: string }) => Promise<void>; cases: InboxCase[]; channels: ChannelInfo[] }) {
  const [editing, setEditing] = useState("");
  const upcoming = items.filter(entry => entry.status === "scheduled" || entry.status === "sending");
  const failed = items.filter(entry => entry.status === "failed");
  const past = items.filter(entry => entry.status === "sent" || entry.status === "cancelled").reverse();
  const caseLabel = (entry: Scheduled) => { const item = cases.find(candidate => candidate.id === entry.case_id); return item ? senderLabel(item, names) : entry.recipient.replace(/\s*<[^>]*>\s*$/, "") || entry.recipient; };
  const row = (entry: Scheduled) => {
    const problem = entry.status === "failed" ? classifyScheduledFailure(entry.error_code) : null;
    const retrying = entry.status === "scheduled" && Boolean(entry.error_code);
    // Wysłana: konto, z którego naprawdę wyszła. Czekająca: konto podłączone teraz w tym kanale.
    // Zwrotka: wiadomość wyszła z konta, ale wróciła — pokazujemy konto i link, żeby można było zajrzeć w Gmailu.
    const wentOut = entry.status === "sent" || (entry.status === "failed" && Boolean(entry.sender_account));
    const sender = wentOut ? entry.sender_account || "" : entry.status === "scheduled" || entry.status === "sending" ? channels.find(channel => channel.id === entry.channel)?.account || "" : "";
    return <article key={entry.id} className={`ibx-scheduled ${entry.status}`}>
      <span className="ws-dot" style={{ background: CHANNEL_COLOR[entry.channel] }} />
      <div className="ibx-scheduled-main">
        <div className="ws-row-top"><strong>{caseLabel(entry)}</strong><span className={`ws-pill ${entry.status === "failed" ? "warn" : entry.status === "sent" ? "accent" : ""}`}>{SCHEDULE_STATUS[entry.status] || entry.status}</span></div>
        <span className="ibx-scheduled-when">{entry.status === "sent" && entry.sent_at ? `Wysłana ${plannedWhen(entry.sent_at)}` : entry.status === "failed" ? wentOut && entry.sent_at ? `Wysłana ${plannedWhen(entry.sent_at)}, ale nie doszła` : `Miała wyjść ${plannedWhen(entry.send_at)}` : entry.status === "cancelled" ? `Miała wyjść ${plannedWhen(entry.send_at)}` : `Wyślemy ${plannedWhen(entry.send_at)}`}, {channels.find(channel => channel.id === entry.channel)?.name || CHANNEL_SHORT[entry.channel]}</span>
        {sender && <span className="ibx-scheduled-from">{wentOut ? "Wysłana z konta" : "Wyjdzie z konta"}: <strong>{sender}</strong>
          {wentOut && entry.channel === "gmail" && entry.provider_message_id && entry.sender_account && <> <a href={gmailLink(entry.sender_account, entry.provider_message_id)} target="_blank" rel="noopener noreferrer">Zobacz w Gmailu</a></>}</span>}
        {editing === entry.id ? <ScheduledEditor entry={entry} busy={busy.has(entry.id)} onSave={changes => onEdit(entry, changes)} onClose={() => setEditing("")} /> : <>
        {entry.subject && <span className="ibx-scheduled-subject">{entry.subject}</span>}
        <p>{entry.body}</p></>}
        {retrying && <p className="ibx-hint">Poprzednia próba się nie udała — spróbujemy ponownie automatycznie.</p>}
        {problem && <div className="ibx-scheduled-problem" role="status"><p>{problem.message}</p>
          <div className="ibx-scheduled-actions">
            {problem.reconnect && <Link className="secondary-button" href="/integrations">Połącz ponownie</Link>}
            {!NO_RETRY.has(entry.error_code || "") && <button type="button" className="primary-button" disabled={busy.has(entry.id)} onClick={() => onRetry(entry)}>{busy.has(entry.id) ? "Ponawiam…" : "Spróbuj ponownie"}</button>}
          </div></div>}
      </div>
      {entry.status === "scheduled" && editing !== entry.id && <div className="ibx-scheduled-side">
        <button type="button" className="text-button" disabled={busy.has(entry.id)} onClick={() => setEditing(entry.id)}>Edytuj</button>
        <button type="button" className="text-button" disabled={busy.has(entry.id)} onClick={() => onCancel(entry)}>Anuluj</button>
      </div>}
    </article>;
  };
  return <section className="ibx-scheduled-list">
    <div className="ws-note"><p>Asystent wyśle te wiadomości sam, o wybranej godzinie czasu polskiego. Możesz je anulować do ostatniej chwili. Gdy coś się nie uda, spróbuje jeszcze 2 razy.</p></div>
    {failed.length > 0 && <><h3 className="ibx-section-title">Nie udało się wysłać</h3>{failed.map(row)}</>}
    {!upcoming.length ? <div className="ws-empty"><strong>Nic nie czeka na wysyłkę</strong><p>Otwórz rozmowę i kliknij „Zaplanuj”, albo napisz nową wiadomość.</p></div> : <><h3 className="ibx-section-title">Czeka na wysyłkę</h3>{upcoming.map(row)}</>}
    {past.length > 0 && <><h3 className="ibx-section-title">Ostatnie 14 dni</h3>{past.map(row)}</>}
  </section>;
}
