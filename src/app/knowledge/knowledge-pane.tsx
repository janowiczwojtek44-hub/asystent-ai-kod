"use client";

import { useEffect, useRef, useState } from "react";
import { PaneHead, RowIcon, type Tone } from "@/app/ui/workspace";
import { savedText } from "@/lib/knowledge/daily.mjs";
import { cleanTemplateContent } from "@/lib/knowledge/template.mjs";
import { errorText } from "@/lib/ui/error-text.mjs";

export type Knowledge = {
  id: string; title: string; content: string; applies_to: string[]; applies_when: string;
  valid_from: string; valid_until: string | null; is_active: boolean; updated_at: string; archived_at: string | null;
};
export type Draft = { title: string; content: string; appliesTo: string[]; appliesWhen: string; validFrom: string; validUntil: string };
type History = { id: number; action: string; before_state: Record<string, unknown> | null; after_state: Record<string, unknown>; actor_user_id: string | null; happened_at: string };

const SCOPES = [
  ["general", "Ogólne"], ["facebook", "Facebook"], ["instagram", "Instagram"],
  ["gmail", "Gmail"], ["other_email", "Outlook"], ["imap_email", "Inna poczta"], ["messenger", "Messenger"], ["instagram_dm", "Instagram Direct"],
  ["facebook_comments", "Komentarze Facebook"], ["instagram_comments", "Komentarze Instagram"], ["calendar", "Kalendarz"],
] as const;
const localDate = (value: string) => value ? new Date(new Date(value).getTime() - new Date(value).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "";
const scopeNames = (ids: unknown) => (Array.isArray(ids) ? ids : []).map(id => SCOPES.find(([scope]) => scope === id)?.[1] || String(id)).join(", ");
const when = (value: string) => new Date(value).toLocaleString("pl-PL", { dateStyle: "medium", timeStyle: "short" });
const started = (item: Knowledge) => Date.parse(item.valid_from) <= Date.now();
const expired = (item: Knowledge) => Boolean(item.valid_until && Date.parse(item.valid_until) <= Date.now());

export const emptyDraft = (): Draft => ({ title: "", content: "", appliesTo: ["general"], appliesWhen: "", validFrom: "", validUntil: "" });
export const draftOf = (item: Knowledge): Draft => ({ title: item.title, content: item.content, appliesTo: item.applies_to, appliesWhen: item.applies_when, validFrom: started(item) ? "" : localDate(item.valid_from), validUntil: localDate(item.valid_until || "") });
export const isLive = (item: Knowledge) => item.is_active && !expired(item) && started(item);
export const stateOf = (item: Knowledge): { tone: Tone; label: string } => !item.is_active ? { tone: "idle", label: "Wyłączona" }
  : expired(item) ? { tone: "wait", label: "Wygasła" } : !started(item) ? { tone: "wait", label: `Działa od ${when(item.valid_from)}` } : { tone: "ok", label: "Asystent z niej korzysta" };

const actionName = ({ action, before_state: before, after_state: after }: History) => action === "created" ? "Dodano" : action === "archived" ? "Wyłączono" : before?.is_active === false && after.is_active === true ? "Włączono" : "Zmieniono";
const FIELDS: Array<[string, string, (value: unknown) => string]> = [
  ["title", "Tytuł", String], ["content", "Treść", String], ["applies_when", "Kiedy", String], ["applies_to", "Gdzie", scopeNames],
  ["valid_from", "Ważna od", value => when(String(value))], ["valid_until", "Ważna do", value => when(String(value))],
];
/** Tylko pola, które dla czytającego naprawdę się zmieniły: nazwa, przed, po. */
function changes(entry: History) {
  const before = entry.before_state || {}, after = entry.after_state;
  return FIELDS.map(([key, label, show]) => [label, before[key] ? show(before[key]) : "", after[key] ? show(after[key]) : ""] as const)
    .filter(([, was, is]) => was !== is);
}
async function send(url: string, method: string, body: unknown, failed: string) {
  const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || failed);
  return result as { id?: string; drafts?: number };
}

/** Historia zmian jednej informacji. Czytamy ją dopiero, gdy ktoś ją otworzy. */
function Changes({ id }: { id: string }) {
  const [list, setList] = useState<History[] | null>(null), [error, setError] = useState("");
  async function load() {
    if (list) return;
    setError("");
    try {
      const response = await fetch(`/api/knowledge/${id}/history`, { cache: "no-store" }), result = await response.json();
      if (!response.ok) throw new Error(result.error || "Nie udało się wczytać historii.");
      setList(result.history || []);
    } catch (cause) { setError(errorText(cause, "Nie udało się wczytać historii.")); }
  }
  return <details className="knowledge-more" onToggle={event => { if (event.currentTarget.open) void load(); }}><summary>Historia zmian</summary>
    {error ? <p className="ws-text" role="alert">{error}</p> : !list ? <p className="ws-text">Wczytuję…</p> : <ol className="knowledge-history">{list.length === 0 ? <li>Brak zapisanej historii.</li> : list.map(entry => <li key={entry.id}>
      <strong>{actionName(entry)}</strong><time dateTime={entry.happened_at}>{when(entry.happened_at)}</time>
      {entry.action === "updated" && changes(entry).map(([label, before, after]) => <p key={label}><b>{label}</b>{before && <del>{before}</del>}<ins>{after || "puste"}</ins></p>)}
    </li>)}</ol>}
  </details>;
}

/** Jedna informacja: treść do poprawienia, gdzie obowiązuje i historia zmian. */
export default function KnowledgePane({ item, draft, dirty, template, notice, gapIds = [], onDraft, onCancel, onSaved }: {
  /** null: nowa informacja. */ item: Knowledge | null;
  draft: Draft; dirty: boolean; /** Treść to szablon z pustymi polami. */ template: boolean; notice: string; /** Pytania klientów, na które ta informacja odpowiada. */ gapIds?: string[];
  onDraft: (draft: Draft) => void; onCancel: () => void; /** saved: zapisaliśmy treść formularza, a nie tylko włączenie albo wyłączenie. */ onSaved: (id: string, message: string, saved: boolean) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const content = useRef<HTMLTextAreaElement>(null);
  const set = (change: Partial<Draft>) => onDraft({ ...draft, ...change });

  // Szablon ma puste pola: kursor staje przy pierwszym. Pytanie klienta ma już tytuł, więc zostaje sama odpowiedź.
  const answering = gapIds.length > 0;
  useEffect(() => {
    const field = content.current;
    if (!(template || answering) || !field) return;
    field.focus({ preventScroll: true });
    const line = field.value.indexOf("\n"), end = line < 0 ? field.value.length : line;
    field.setSelectionRange(end, end);
  }, [template, answering]);

  async function run(task: () => Promise<{ id: string; message: string }>, failed: string, saved: boolean) {
    setBusy(true); setError("");
    try { const { id, message } = await task(); await onSaved(id, message, saved); }
    catch (cause) { setError(errorText(cause, failed)); }
    finally { setBusy(false); }
  }
  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.appliesTo.length) { setError("Zaznacz co najmniej jedno miejsce, w którym asystent ma z niej korzystać."); return; }
    const text = template ? cleanTemplateContent(draft.content) : draft.content;
    if (!text.trim()) { setError("Uzupełnij co najmniej jedno pole szablonu."); return; }
    const payload = { title: draft.title, content: text, appliesTo: draft.appliesTo, appliesWhen: draft.appliesWhen,
      validFrom: draft.validFrom ? new Date(draft.validFrom).toISOString() : item && started(item) ? item.valid_from : new Date().toISOString(),
      validUntil: draft.validUntil ? new Date(draft.validUntil).toISOString() : null };
    void run(async () => {
      if (item) { await send(`/api/knowledge/${item.id}`, "PATCH", { ...payload, isActive: true }, "Nie udało się zapisać informacji."); return { id: item.id, message: "Zapisano zmianę. Asystent korzysta już z nowej treści." }; }
      const { id = "", drafts = 0 } = await send("/api/knowledge", "POST", { ...payload, gapIds }, "Nie udało się zapisać informacji.");
      return { id, message: answering ? savedText(drafts) : "Dodano. Asystent korzysta już z tej informacji." };
    }, "Nie udało się zapisać informacji.", true);
  }
  const toggle = (entry: Knowledge) => run(async () => {
    await send(`/api/knowledge/${entry.id}`, "PATCH", { title: entry.title, content: entry.content, appliesTo: entry.applies_to, appliesWhen: entry.applies_when, validFrom: entry.valid_from, validUntil: entry.valid_until, isActive: !entry.is_active }, "Nie udało się zmienić statusu.");
    return { id: entry.id, message: entry.is_active ? "Wyłączono. Asystent nie korzysta już z tej informacji." : "Włączono. Asystent znów korzysta z tej informacji." };
  }, "Nie udało się zmienić statusu.", false);
  const state = item ? stateOf(item) : null;

  return <form className="ws-pane" onSubmit={save}>
    <PaneHead icon={<RowIcon icon={item ? "book" : "add"} tone={state?.tone || "accent"} />} title={item ? item.title : answering ? "Odpowiedź dla klientów" : "Nowa informacja"} sub={state ? state.label : answering ? "Napisz ją raz, a asystent odpisze następnym osobom sam" : "Cena, zasada albo odpowiedź na częste pytanie"}
      actions={item && <button type="button" className="secondary-button" disabled={busy} onClick={() => void toggle(item)}>{item.is_active ? "Wyłącz" : "Włącz"}</button>} />
    <div className="ws-body">
      {notice && <div className="form-message success" role="status">{notice}</div>}
      <div className="ws-block knowledge-fields">
        <label>Tytuł<input required maxLength={160} value={draft.title} onChange={event => set({ title: event.target.value })} placeholder="np. Cena konsultacji" /></label>
        <label>Treść<textarea ref={content} required maxLength={4000} rows={template ? 8 : 5} value={draft.content} onChange={event => set({ content: event.target.value })} placeholder="Wpisz tylko to, co jest aktualne i pewne. Asystent powtórzy to klientom." /></label>
        <label>Kiedy asystent ma z niej korzystać<input maxLength={500} value={draft.appliesWhen} onChange={event => set({ appliesWhen: event.target.value })} placeholder="np. gdy klient pyta o pierwszą konsultację (możesz zostawić puste)" /></label>
      </div>
      <fieldset className="ws-block knowledge-fields"><legend>Gdzie</legend>
        <div className="knowledge-scopes">{SCOPES.map(([id, label]) => <label key={id}><input type="checkbox" checked={draft.appliesTo.includes(id)} onChange={() => set({ appliesTo: draft.appliesTo.includes(id) ? draft.appliesTo.filter(scope => scope !== id) : [...draft.appliesTo, id] })} />{label}</label>)}</div>
      </fieldset>
      <div className="ws-block">
        <details className="knowledge-more" open={Boolean(draft.validFrom || draft.validUntil) || undefined}><summary>Ważna tylko przez pewien czas</summary>
          <div className="knowledge-dates"><label>Od<input type="datetime-local" value={draft.validFrom} onChange={event => set({ validFrom: event.target.value })} /></label><label>Do<input type="datetime-local" value={draft.validUntil} onChange={event => set({ validUntil: event.target.value })} /></label></div></details>
        {item && <Changes key={item.updated_at} id={item.id} />}
      </div>
    </div>
    {error && <p className="ws-problem" role="alert">{error}</p>}
    <div className="ws-dock is-save"><p>{item ? dirty ? "Masz niezapisane zmiany." : `Zmieniona ${when(item.updated_at)}` : "Asystent skorzysta z niej od razu po zapisaniu."}</p>
      <div>{(dirty || !item) && <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Anuluj</button>}<button className="primary-button" disabled={busy || Boolean(item && !dirty)}>{busy ? "Zapisuję…" : item ? "Zapisz zmianę" : "Dodaj informację"}</button></div></div>
  </form>;
}
