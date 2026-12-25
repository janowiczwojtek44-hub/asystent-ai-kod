"use client";

import { useEffect, useState } from "react";
import { Section, Skeleton } from "@/app/ui";
import { errorText } from "@/lib/ui/error-text.mjs";

type Settings = { suggestions_enabled: boolean; suggestions_interval_days: number; suggestions_generation_time: string; suggestions_timezone: string; suggestions_platforms: string[]; suggestions_per_platform: number; suggestions_next_run_at: string | null; suggestions_last_run_at: string | null; suggestions_last_error_code: string | null };

const PLATFORMS = [["facebook", "Facebook"], ["instagram", "Instagram"]] as const;
const FREQUENCIES = [[1, "Codziennie"], [2, "Co 2 dni"], [3, "Co 3 dni"], [7, "Raz w tygodniu"], [14, "Co 2 tygodnie"], [30, "Raz w miesiącu"]] as const;

/** Kody z harmonogramu przetłumaczone na to, co klient ma zrobić. */
const STATUS: Record<string, string> = {
  not_configured: "AI nie jest połączone. Kliknij „Połącz AI” w Integracjach.",
  provider_reconnect_required: "Połączenie AI trzeba odnowić. Kliknij „Połącz AI” w Integracjach.",
  credentials_unreadable: "Połączenie AI trzeba odnowić. Kliknij „Połącz AI” w Integracjach.",
  provider_credentials_rejected: "Dostawca AI odrzucił połączenie. Połącz AI ponownie w Integracjach.",
  free_daily_limit: "Darmowy limit AI na ten dzień się skończył. Spróbujemy przy następnym terminie.",
  free_daily_reserve: "Darmowy limit AI był prawie wykorzystany — zostawiliśmy go na odpowiedzi klientom. Spróbujemy przy następnym terminie.",
  free_models_blocked: "Ustawienia prywatności konta OpenRouter blokują darmowe modele. Szczegóły w Integracjach → Model AI.",
  provider_no_credits: "Konto API nie ma środków. Doładuj je albo usuń własny klucz w Integracjach.",
  ai_feature_disabled: "Twój plan nie obejmuje generowania postów.",
  ai_limit_reached: "Wyczerpano limit AI w tym okresie.",
  company_data_unavailable: "Uzupełnij Profil firmy, żeby asystent wiedział, o czym pisać.",
  provider_rate_limited: "Dostawca AI był przeciążony. Spróbujemy przy następnym terminie.",
  provider_model_busy: "Darmowy model AI był chwilowo przeciążony. Spróbujemy przy następnym terminie.",
  provider_unavailable: "Dostawca AI nie odpowiadał. Spróbujemy przy następnym terminie.",
  duplicate_content: "Model powtórzył wcześniejsze posty. Spróbujemy przy następnym terminie.",
  provider_empty_response: "Darmowy model AI nie odpowiedział. Kliknij „Przygotuj teraz” albo spróbuj później.",
  provider_timeout: "Model AI odpowiadał zbyt długo. Spróbujemy przy następnym terminie.",
  invalid_timezone: "Nieprawidłowa strefa czasowa. Zapisz harmonogram ponownie.",
};
const statusText = (code: string) => STATUS[code] || "Ostatnia próba się nie udała. Spróbujemy przy następnym terminie.";

export default function SuggestionSettings({ canManage }: { canManage: boolean }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [saved, setSaved] = useState<Settings | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [costAcknowledged, setCostAcknowledged] = useState(false);
  useEffect(() => {
    fetch("/api/social/suggestions/settings").then(r => r.json()).then(v => {
      // Zgoda na koszty padła przy włączaniu; przy włączonym harmonogramie nie pytamy ponownie.
      if (v.settings) { setSettings(v.settings); setSaved(v.settings); setCostAcknowledged(Boolean(v.settings.suggestions_enabled)); } else setMessage(v.error || "Nie udało się odczytać ustawień.");
    }).catch(() => setMessage("Nie udało się odczytać ustawień."));
  }, []);
  if (!settings) return <Section title="Regularne propozycje postów">{message ? <p className="ws-text">{message}</p> : <Skeleton lines={5} />}</Section>;

  const update = <K extends keyof Settings>(key: K, value: Settings[K]) => setSettings(current => current ? { ...current, [key]: value } : current);
  const dirty = JSON.stringify({ ...settings, suggestions_enabled: null }) !== JSON.stringify({ ...saved, suggestions_enabled: null });

  async function save(next: Settings, { runNow = false, notice = "Zapisano." } = {}) {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/social/suggestions/settings", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        enabled: next.suggestions_enabled,
        acknowledgeScheduledCosts: next.suggestions_enabled && costAcknowledged,
        intervalDays: next.suggestions_interval_days, time: next.suggestions_generation_time.slice(0, 5),
        timezone: next.suggestions_timezone || "Europe/Warsaw", platforms: next.suggestions_platforms, perPlatform: next.suggestions_per_platform, runNow,
      }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.settings) throw new Error(result.error || "Nie udało się zapisać.");
      setSettings(result.settings); setSaved(result.settings); setMessage(notice);
    } catch (cause) {
      setSettings(saved);
      setMessage(errorText(cause, "Nie udało się zapisać."));
    } finally { setBusy(false); }
  }

  const enabled = Boolean(saved?.suggestions_enabled);
  const toggle = () => void save({ ...settings, suggestions_enabled: !enabled }, { notice: enabled ? "Propozycje wyłączone." : "Propozycje włączone." });
  const nextRun = saved?.suggestions_next_run_at ? new Intl.DateTimeFormat("pl-PL", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: saved.suggestions_timezone || "Europe/Warsaw" }).format(new Date(saved.suggestions_next_run_at)) : "";
  const total = settings.suggestions_per_platform * settings.suggestions_platforms.length;

  return <Section title="Regularne propozycje postów" description="Asystent co kilka dni sam pisze szkice o Twojej firmie. Pomysły bierze ze zdjęć w Galerii i z nadchodzących okazji.">
    <div className="suggestion-settings">
    <div className="suggestion-head">
      <p>Każdy szkic czeka na Twoją decyzję w zakładce „Posty”. Nic nie publikuje się samo.</p>
      {canManage && <label className="suggestion-switch"><span>{enabled ? "Wyłącz" : "Włącz"}</span><input type="checkbox" role="switch" checked={enabled} disabled={busy || settings.suggestions_platforms.length === 0 || !enabled && !costAcknowledged} onChange={toggle} aria-label={enabled ? "Wyłącz regularne propozycje" : "Włącz regularne propozycje"} /></label>}
    </div>
    <div className="suggestion-grid">
      <label>Jak często<select value={settings.suggestions_interval_days} disabled={!canManage || busy} onChange={e => update("suggestions_interval_days", Number(e.target.value))}>
        {FREQUENCIES.map(([days, label]) => <option key={days} value={days}>{label}</option>)}
        {!FREQUENCIES.some(([days]) => days === settings.suggestions_interval_days) && <option value={settings.suggestions_interval_days}>Co {settings.suggestions_interval_days} dni</option>}
      </select></label>
      <label>Ile szkiców na kanał<select value={settings.suggestions_per_platform} disabled={!canManage || busy} onChange={e => update("suggestions_per_platform", Number(e.target.value))}>
        {[1, 2, 3, 4, 5].map(count => <option key={count} value={count}>{count}</option>)}
      </select></label>
      <label>O której<input type="time" value={settings.suggestions_generation_time.slice(0, 5)} disabled={!canManage || busy} onChange={e => update("suggestions_generation_time", e.target.value)} /></label>
    </div>
    <fieldset className="suggestion-channels" disabled={!canManage || busy}><legend>Kanały</legend>
      {PLATFORMS.map(([id, label]) => <label key={id}><input type="checkbox" checked={settings.suggestions_platforms.includes(id)} onChange={e => update("suggestions_platforms", e.target.checked ? [...settings.suggestions_platforms, id] : settings.suggestions_platforms.filter(item => item !== id))} />{label}</label>)}
    </fieldset>
    <p className="suggestion-summary">{total ? `Za każdym razem: ${total} ${total === 1 ? "szkic" : total < 5 ? "szkice" : "szkiców"}.` : "Wybierz co najmniej jeden kanał."} Przy darmowym modelu AI nic nie płacisz.</p>
    {canManage && !enabled && <label className="suggestion-consent"><input type="checkbox" checked={costAcknowledged} onChange={e => setCostAcknowledged(e.target.checked)} /><span>Rozumiem, że włączony harmonogram może generować opłaty u dostawcy AI (tylko przy płatnym modelu). Mogę go wyłączyć w każdej chwili.</span></label>}
    {enabled && nextRun && <p className="suggestion-status">Następne szkice: {nextRun}.</p>}
    {saved?.suggestions_last_error_code ? <p className="suggestion-status is-problem" role="status">{statusText(saved.suggestions_last_error_code)}</p>
      : saved?.suggestions_last_run_at ? <p className="suggestion-status">Ostatnie szkice: {new Date(saved.suggestions_last_run_at).toLocaleString("pl-PL", { timeZone: saved.suggestions_timezone || "Europe/Warsaw", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}.</p> : null}
    {canManage && <div className="section-actions">
      <button className="primary-button" type="button" disabled={busy || !dirty || settings.suggestions_platforms.length === 0} onClick={() => void save(settings)}>{busy ? "Zapisywanie…" : "Zapisz zmiany"}</button>
      {enabled && <button className="secondary-button" type="button" disabled={busy || dirty} onClick={() => void save(settings, { runNow: true, notice: "Przygotowuję szkice. Pojawią się w zakładce „Posty” w ciągu 1–2 minut." })}>Przygotuj teraz</button>}
      {message && <span role="status">{message}</span>}
    </div>}
    </div>
  </Section>;
}
