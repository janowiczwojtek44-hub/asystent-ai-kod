"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useConfirm } from "@/app/use-confirm";
import AppIcon from "@/app/app-icon";
import { clearPendingIdempotencyKey, getOrCreatePendingIdempotencyKey } from "@/lib/integrations/pending-idempotency-key.mjs";
import { errorText } from "@/lib/ui/error-text.mjs";

type CalendarItem = { id: string; summary: string; primary: boolean; accessRole: string; timeZone: string };
type CalendarEvent = { id: string; summary: string; description: string; start: string; end: string; htmlLink: string; status: string };
type BusyPeriod = { start: string; end: string };
type EventDraft = { summary: string; description: string; start: string; end: string };

function localInput(date: Date) {
  const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return shifted.toISOString().slice(0, 16);
}

function formatDate(value: string, timeZone: string) {
  const date = new Date(value);
  return new Intl.DateTimeFormat("pl-PL", { dateStyle: "medium", timeStyle: "short", timeZone }).format(date);
}

function initialDraft(): EventDraft {
  const start = new Date();
  start.setMinutes(Math.ceil(start.getMinutes() / 30) * 30, 0, 0);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  return { summary: "", description: "", start: localInput(start), end: localInput(end) };
}

async function responseJson(response: Response) {
  const value = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(value.error || "Nie udało się wykonać operacji.");
  return value;
}

export default function CalendarWorkspace({ canManage, organizationId }: { canManage: boolean; organizationId: string }) {
  const [ask, confirmDialog] = useConfirm();
  const [calendars, setCalendars] = useState<CalendarItem[]>([]);
  const [calendarId, setCalendarId] = useState("");
  const [selectedCalendarId, setSelectedCalendarId] = useState("");
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [busy, setBusy] = useState<BusyPeriod[]>([]);
  const [draft, setDraft] = useState<EventDraft>(initialDraft);
  const [editingId, setEditingId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const pendingCreate = useRef<{ fingerprint: string; key: string } | null>(null);
  // Show and save times in the user's own time zone (a Google calendar may be set to UTC).
  const timezone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || calendars.find(item => item.id === calendarId)?.timeZone || "Europe/Warsaw", [calendars, calendarId]);

  const loadEvents = useCallback(async (selectedId: string) => {
    if (!selectedId) { setEvents([]); setBusy([]); return; }
    const start = new Date();
    start.setSeconds(0, 0);
    const end = new Date(start.getTime() + 30 * 24 * 60 * 60 * 1000);
    const query = new URLSearchParams({ start: start.toISOString(), end: end.toISOString() });
    const result = await responseJson(await fetch(`/api/calendar/events?${query}`, { cache: "no-store" }));
    setEvents(result.events || []);
    setBusy(result.busy || []);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await responseJson(await fetch("/api/integrations/google/calendars", { cache: "no-store" }));
      const items: CalendarItem[] = result.calendars || [];
      setCalendars(items);
      const selected = result.selectedCalendarId || "";
      setSelectedCalendarId(selected);
      setCalendarId(selected || items.find(item => item.primary)?.id || items[0]?.id || "");
      if (selected) await loadEvents(selected);
    } catch (caught) {
      setError(errorText(caught, "Nie udało się połączyć z Google Calendar."));
    } finally { setLoading(false); }
  }, [loadEvents]);

  useEffect(() => { if (canManage) void load(); else setLoading(false); }, [canManage, load]);

  async function chooseCalendar() {
    setSaving(true); setError(""); setNotice("");
    try {
      const result = await responseJson(await fetch("/api/integrations/google/calendars", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ calendarId }),
      }));
      setSelectedCalendarId(result.selectedCalendarId);
      await loadEvents(result.selectedCalendarId);
      setNotice("Wybrany kalendarz został zapisany.");
    } catch (caught) { setError(errorText(caught, "Nie udało się zapisać kalendarza.")); }
    finally { setSaving(false); }
  }

  async function submitEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const body = {
        summary: draft.summary,
        description: draft.description,
        start: new Date(draft.start).toISOString(),
        end: new Date(draft.end).toISOString(),
        timeZone: timezone,
      };
      const fingerprintInput = JSON.stringify({ organizationId, calendarId: selectedCalendarId, ...body });
      const fingerprint = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(fingerprintInput))))
        .map(byte => byte.toString(16).padStart(2, "0")).join("");
      if (!editingId && pendingCreate.current?.fingerprint !== fingerprint) {
        pendingCreate.current = {
          fingerprint,
          key: getOrCreatePendingIdempotencyKey(window.localStorage, fingerprint),
        };
      }
      const response = await fetch(editingId ? `/api/calendar/events/${encodeURIComponent(editingId)}` : "/api/calendar/events", {
        method: editingId ? "PATCH" : "POST",
        headers: { "content-type": "application/json", ...(!editingId ? { "idempotency-key": pendingCreate.current!.key } : {}) },
        body: JSON.stringify(body),
      });
      const result = await responseJson(response);
      if (result.confirmed !== true) throw new Error("Google nie potwierdził zapisu wydarzenia.");
      if (!editingId) {
        clearPendingIdempotencyKey(window.localStorage, fingerprint);
        pendingCreate.current = null;
      }
      setNotice(editingId ? "Google potwierdził zmianę wydarzenia." : "Google potwierdził zapis wydarzenia.");
      setDraft(initialDraft()); setEditingId(""); await loadEvents(selectedCalendarId);
    } catch (caught) { setError(errorText(caught, "Nie udało się zapisać wydarzenia.")); }
    finally { setSaving(false); }
  }

  function beginEdit(event: CalendarEvent) {
    setEditingId(event.id);
    setDraft({ summary: event.summary, description: event.description, start: localInput(new Date(event.start)), end: localInput(new Date(event.end)) });
    setError(""); setNotice("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function cancelEvent(eventId: string) {
    if (!await ask("Czy na pewno anulować to wydarzenie w Google Calendar?")) return;
    setSaving(true); setError(""); setNotice("");
    try {
      await responseJson(await fetch(`/api/calendar/events/${encodeURIComponent(eventId)}`, { method: "DELETE" }));
      setNotice("Google potwierdził anulowanie wydarzenia.");
      await loadEvents(selectedCalendarId);
    } catch (caught) { setError(errorText(caught, "Nie udało się anulować wydarzenia.")); }
    finally { setSaving(false); }
  }

  const selectedCalendar = calendars.find(item => item.id === selectedCalendarId);
  const sortedEvents = [...events].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));

  return <section className="calendar-workspace">
    {confirmDialog}
    {!canManage && <div className="form-message error" role="alert">Zarządzanie połączeniem i wydarzeniami jest dostępne dla właściciela lub administratora firmy.</div>}
    {error && <div className="form-message error" role="alert">{error}</div>}
    {notice && <div className="form-message success" role="status">{notice}</div>}
    {loading && <div className="settings-card calendar-loading" aria-live="polite">Pobieramy kalendarze Google…</div>}
    {!loading && canManage && calendars.length === 0 && !error && <div className="settings-card"><h2>Brak kalendarzy</h2><p>Konto Google nie udostępnia kalendarza, do którego można zapisywać wydarzenia.</p></div>}
    {!loading && canManage && calendars.length > 0 && <>
      <section className="settings-card calendar-picker">
        <div className="settings-card-heading"><div><h2>Połączony kalendarz</h2><p>{selectedCalendar ? `${selectedCalendar.accessRole === "owner" ? "Masz pełny dostęp" : "Możesz dodawać wydarzenia"} do wybranego kalendarza.` : "Wybierz kalendarz Google, w którym będą odczytywane i zapisywane wydarzenia."}</p></div><span className="calendar-connected"><i /> Połączono</span></div>
        <div className="calendar-picker-row">
          <label htmlFor="google-calendar-select">Kalendarz Google</label>
          <select id="google-calendar-select" value={calendarId} onChange={event => setCalendarId(event.target.value)}>
            {calendars.map(item => <option key={item.id} value={item.id}>{item.summary}{item.primary ? " (główny)" : ""}{item.accessRole === "reader" ? " (tylko odczyt)" : ""}</option>)}
          </select>
          <button className="secondary-button" type="button" disabled={saving || !calendarId || calendarId === selectedCalendarId} onClick={chooseCalendar}>{saving ? "Zapisywanie…" : "Używaj tego kalendarza"}</button>
        </div>
      </section>

      {selectedCalendarId && <>
        <div className="calendar-columns">
          <section className="settings-card calendar-event-form">
            <div className="settings-card-heading"><div><h2>{editingId ? "Edytuj wydarzenie" : "Dodaj wydarzenie"}</h2><p>Zapis jest potwierdzony dopiero po odpowiedzi Google.</p></div></div>
            <form onSubmit={submitEvent}>
              <label>Tytuł<input required maxLength={200} value={draft.summary} onChange={event => setDraft({ ...draft, summary: event.target.value })} placeholder="Np. Konsultacja z klientem" /></label>
              <label>Opis<textarea maxLength={3000} rows={3} value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} placeholder="Dodatkowe informacje (opcjonalnie)" /></label>
              <div className="calendar-time-grid">
                <label>Początek<input required type="datetime-local" value={draft.start} onChange={event => setDraft({ ...draft, start: event.target.value })} /></label>
                <label>Koniec<input required type="datetime-local" value={draft.end} onChange={event => setDraft({ ...draft, end: event.target.value })} /></label>
              </div>
              <div className="calendar-form-actions">
                <button className="primary-button" type="submit" disabled={saving || !selectedCalendar || selectedCalendar.accessRole === "reader"}>{saving ? "Zapisywanie…" : editingId ? "Zapisz zmiany" : "Sprawdź dostępność i zapisz"}</button>
                {editingId && <button className="secondary-button" type="button" disabled={saving} onClick={() => { setEditingId(""); setDraft(initialDraft()); }}>Anuluj edycję</button>}
              </div>
            </form>
          </section>

          <section className="settings-card calendar-events-card">
            <div className="settings-card-heading"><div><h2>Nadchodzące wydarzenia</h2><p>Wydarzenia z kolejnych 30 dni z Google Calendar.</p></div><button className="calendar-refresh" type="button" onClick={() => void loadEvents(selectedCalendarId)} aria-label="Odśwież wydarzenia"><AppIcon name="refresh-arrow-01" size={18} /></button></div>
            {sortedEvents.length === 0 ? <div className="calendar-no-events"><span className="empty-icon"><AppIcon name="calendar-search" size={20} /></span><strong>Brak wydarzeń w tym okresie</strong><small>Masz wolne. Wydarzenia dodane w Kalendarzu Google pojawią się tu same — przełącz tydzień albo miesiąc wyżej, żeby zobaczyć inne dni.</small></div> : <div className="calendar-event-list">
              {sortedEvents.map(event => <article className="calendar-event-row" key={event.id}>
                <div className="calendar-event-date"><strong>{formatDate(event.start, timezone)}</strong><span>do {formatDate(event.end, timezone)}</span></div>
                <div className="calendar-event-copy"><strong>{event.summary}</strong>{event.description && <small>{event.description}</small>}</div>
                <div className="calendar-event-actions"><button type="button" disabled={saving || selectedCalendar?.accessRole === "reader"} onClick={() => beginEdit(event)}>Edytuj</button><button className="calendar-cancel" type="button" disabled={saving || selectedCalendar?.accessRole === "reader"} onClick={() => void cancelEvent(event.id)}>Anuluj</button></div>
              </article>)}
            </div>}
            <div className="calendar-availability"><span><i /> Zajęte bloki</span><strong>{busy.length}</strong><small>Dostępność pobierana bezpośrednio z Google.</small></div>
            {busy.length > 0 && <ul className="calendar-busy-list" aria-label="Zajęte terminy">
              {busy.slice(0, 8).map((period, index) => <li key={`${period.start}-${index}`}><span>{formatDate(period.start, timezone)}</span><span>–</span><span>{formatDate(period.end, timezone)}</span></li>)}
              {busy.length > 8 && <li className="calendar-busy-more">i {busy.length - 8} kolejnych zajętych bloków</li>}
            </ul>}
          </section>
        </div>
      </>}
    </>}
    <p className="calendar-data-note">Tu widzisz wydarzenia z Google. Rezerwacje klientów prowadzisz w pierwszej zakładce, a zajęte godziny z Google nie są im proponowane.</p>
  </section>;
}
