"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { categoryAutoReply } from "@/lib/inbox/categories.mjs";
import { CHANNEL_COLOR, CHANNEL_LABELS, MODE_OPTIONS, type InboxChannel, type InboxMode } from "@/lib/inbox/channels";
import { MAIL_CHECK_MINUTES } from "@/lib/integrations/mailbox.mjs";
import { errorText } from "@/lib/ui/error-text.mjs";
import { call, type Category, type ChannelInfo, type Exclusion, type MessengerContact } from "./shared";

const COLORS = ["#1E6B57", "#3E63DD", "#30A46C", "#C9821F", "#E5484D", "#8E4EC6", "#12A594", "#8B8D98"];

export function InboxSettings(props: {
  channels: ChannelInfo[]; connected: ChannelInfo[]; modes: Record<string, InboxMode>; canManage: boolean; busy: ReadonlySet<string>; syncing: boolean; messages: boolean;
  onMode: (channel: InboxChannel, mode: InboxMode) => void; onSync: (channel: "gmail" | "other_email" | "imap_email") => void;
  categories: Category[]; onCategories: () => void; setError: (value: string) => void; setNotice: (value: string) => void;
}) {
  return <div className="ibx-settings">
    <section className="ibx-settings-block">
      <header><h2>Kanały i tryby AI</h2><p>Dla każdego kanału wybierz, ile może zrobić asystent.</p></header>
      <div className="inbox-channels">
        {props.connected.map(channel => <ChannelCard key={channel.id} channel={channel} mode={props.modes[channel.id] || "off"} canManage={props.canManage} busy={props.busy.has(`mode-${channel.id}`)} onMode={mode => props.onMode(channel.id, mode)}
          onSync={channel.id === "gmail" || channel.id === "other_email" || channel.id === "imap_email" ? () => props.onSync(channel.id as "gmail" | "other_email" | "imap_email") : undefined} syncing={props.syncing} />)}
      </div>
    </section>
    {props.messages && <Exclusions canManage={props.canManage} setError={props.setError} setNotice={props.setNotice} />}
    <section className="ibx-settings-block"><CategoryManager categories={props.categories} canManage={props.canManage} onChange={props.onCategories} setError={props.setError} setNotice={props.setNotice} /></section>
  </div>;
}

const KIND_LABEL: Record<string, string> = { email: "Adres e-mail", domain: "Cała domena", phone: "Numer telefonu", messenger: "Messenger", contact: "Kontakt" };
function Exclusions({ canManage, setError, setNotice }: { canManage: boolean; setError: (value: string) => void; setNotice: (value: string) => void }) {
  const [items, setItems] = useState<Exclusion[] | null>(null);
  const [value, setValue] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [picker, setPicker] = useState<{ loading: boolean; contacts: MessengerContact[]; error: string } | null>(null);
  const load = useCallback(() => call<{ exclusions: Exclusion[] }>("/api/inbox/exclusions").then(payload => setItems(payload.exclusions || [])).catch(() => setItems([])), []);
  useEffect(() => { void load(); }, [load]);
  async function add(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try { await call("/api/inbox/exclusions", { method: "POST", body: JSON.stringify({ value, label }) }); setValue(""); setLabel(""); await load(); setNotice("Dodano wyjątek. Asystent nie będzie ingerował w te rozmowy."); }
    catch (cause) { setError(errorText(cause, "Nie udało się dodać wyjątku.")); }
    finally { setBusy(false); }
  }
  async function openMessenger() {
    setPicker({ loading: true, contacts: [], error: "" });
    try { const payload = await call<{ contacts: MessengerContact[] }>("/api/inbox/exclusions/messenger"); setPicker({ loading: false, contacts: payload.contacts || [], error: "" }); }
    catch (cause) { setPicker({ loading: false, contacts: [], error: errorText(cause, "Nie udało się wczytać rozmów z Messengera.") }); }
  }
  async function excludeMessenger(contact: MessengerContact) {
    setBusy(true); setError("");
    try {
      await call("/api/inbox/exclusions", { method: "POST", body: JSON.stringify({ messengerId: contact.id, label: contact.name }) });
      setPicker(current => current && { ...current, contacts: current.contacts.map(item => item.id === contact.id ? { ...item, excluded: true } : item) });
      await load(); setNotice(`Dodano wyjątek: ${contact.name} (Messenger). Asystent nie będzie ingerował w tę rozmowę.`);
    } catch (cause) { setError(errorText(cause, "Nie udało się dodać wyjątku.")); }
    finally { setBusy(false); }
  }
  async function remove(item: Exclusion) {
    setBusy(true); setError("");
    try { await call(`/api/inbox/exclusions?id=${encodeURIComponent(item.id)}`, { method: "DELETE" }); await load(); setNotice("Usunięto wyjątek."); }
    catch (cause) { setError(errorText(cause, "Nie udało się usunąć wyjątku.")); }
    finally { setBusy(false); }
  }
  return <section className="ibx-settings-block" id="wyjatki">
    <header><h2>Wyjątki — prywatne rozmowy</h2><p>Wiadomości od tych osób w ogóle nie trafiają do aplikacji: asystent ich nie czyta, nie segreguje i na nie nie odpisuje. Dobre miejsce na rodzinę, znajomych i prywatne skrzynki.</p></header>
    {canManage && <form className="ibx-exclusion-form" onSubmit={add}>
      <label>Adres, domena lub numer<input required value={value} maxLength={320} onChange={event => setValue(event.target.value)} placeholder="mama@gmail.com, rodzina.pl lub +48 600 100 200" /></label>
      <label>Opis (opcjonalnie)<input value={label} maxLength={120} onChange={event => setLabel(event.target.value)} placeholder="np. Mama" /></label>
      <button className="primary-button" disabled={busy || !value.trim()}>Dodaj wyjątek</button>
    </form>}
    {canManage && <div className="ibx-messenger-pick">
      {!picker ? <button type="button" className="secondary-button" disabled={busy} onClick={() => void openMessenger()}>Wybierz rozmowę z Messengera</button>
        : <>
          <div className="ibx-messenger-head"><strong>Rozmowy z Messengera</strong><button type="button" className="text-button" onClick={() => setPicker(null)}>Zamknij</button></div>
          {picker.loading ? <p className="ibx-hint">Wczytuję rozmowy z Facebooka…</p>
            : picker.error ? <p className="ibx-error" role="alert">{picker.error}</p>
            : !picker.contacts.length ? <p className="ibx-hint">Twoja strona nie ma jeszcze rozmów na Messengerze.</p>
            : <ul className="ibx-exclusions">{picker.contacts.map(contact => <li key={contact.id}>
              <div><strong>{contact.name}</strong><small>{contact.page}{contact.updatedAt ? `, ostatnio ${new Date(contact.updatedAt).toLocaleDateString("pl-PL")}` : ""}</small></div>
              {contact.excluded ? <span className="ibx-hint">W wyjątkach</span>
                : <button type="button" className="secondary-button" disabled={busy} onClick={() => void excludeMessenger(contact)}>Dodaj do wyjątków</button>}
            </li>)}</ul>}
        </>}
    </div>}
    {items === null ? <p className="ibx-hint">Wczytuję…</p> : !items.length ? <p className="ibx-hint">Brak wyjątków. Możesz też kliknąć „Nie ingeruj w tę rozmowę” przy dowolnej wiadomości.</p>
      : <ul className="ibx-exclusions">{items.map(item => <li key={item.id}>
        <div><strong>{item.label || item.value}</strong><small>{KIND_LABEL[item.kind] || item.kind}{item.label && item.kind !== "messenger" ? `: ${item.kind === "phone" ? `+${item.value}` : item.value}` : ""}</small></div>
        {canManage && <button type="button" className="text-button danger-text" disabled={busy} onClick={() => void remove(item)}>Usuń</button>}
      </li>)}</ul>}
  </section>;
}

function ChannelCard({ channel, mode, canManage, busy, onMode, onSync, syncing }: { channel: ChannelInfo; mode: InboxMode; canManage: boolean; busy: boolean; onMode: (mode: InboxMode) => void; onSync?: () => void; syncing: boolean }) {
  const current = MODE_OPTIONS.find(option => option.value === mode) || MODE_OPTIONS[0];
  return <article className="inbox-channel">
    <header><span className="ws-dot big" style={{ background: CHANNEL_COLOR[channel.name ? "gmail" : channel.id] }} /><div><strong>{channel.name || CHANNEL_LABELS[channel.id]}</strong><small>{channel.account || "Połączone"}</small></div></header>
    <div className="inbox-mode-picker" role="radiogroup" aria-label={`Tryb dla ${channel.name || CHANNEL_LABELS[channel.id]}`}>
      {MODE_OPTIONS.map(option => <button key={option.value} type="button" role="radio" aria-checked={mode === option.value} className={mode === option.value ? "active" : ""} disabled={!canManage || busy} onClick={() => mode !== option.value && onMode(option.value)}>{option.label}</button>)}
    </div>
    <p>{current.description}</p>
    {channel.id === "gmail" ? <GmailSchedule canManage={canManage} />
      : channel.id === "imap_email" ? <p className="inbox-refresh-note">Nowe maile sprawdzamy automatycznie co {MAIL_CHECK_MINUTES} minut.</p>
      : channel.id === "other_email" ? null
      : <p className="inbox-refresh-note">Nowe wiadomości przychodzą od razu.</p>}
    {onSync && <button type="button" className="secondary-button" disabled={syncing} onClick={onSync}>{syncing ? "Sprawdzam…" : "Sprawdź pocztę teraz"}</button>}
  </article>;
}

export function AddChannels({ channels }: { channels: ChannelInfo[] }) {
  if (!channels.length) return null;
  return <section className="inbox-addons" aria-labelledby="inbox-addons-title">
    <h2 id="inbox-addons-title">Możesz też połączyć</h2>
    <ul>{channels.map(channel => <li key={channel.id}>
      <span className="ws-dot big" style={{ background: CHANNEL_COLOR[channel.id] }} />
      <span className="inbox-addon-text"><strong>{CHANNEL_LABELS[channel.id]}</strong>{channel.hint && <small>{channel.hint}</small>}</span>
      <Link className="inbox-addon-link" href="/integrations" aria-label={`Połącz ${CHANNEL_LABELS[channel.id]} w Integracjach`}>Połącz</Link>
    </li>)}</ul>
  </section>;
}

type Schedule = { enabled: boolean; interval_minutes: number; timezone: string; weekdays: number[]; active_start: string; active_end: string; quiet_hours_enabled: boolean; quiet_start: string; quiet_end: string };
function GmailSchedule({ canManage }: { canManage: boolean }) {
  const [settings, setSettings] = useState<Schedule | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { void call<{ settings: Schedule }>("/api/automations").then(payload => setSettings(payload.settings)).catch(() => setMessage("Harmonogram niedostępny.")); }, []);
  if (!settings) return message ? <small className="inbox-muted">{message}</small> : null;
  const time = (value: string) => (value || "08:00").slice(0, 5);
  async function save(enabled: boolean, interval: number) {
    if (!settings) return;
    setBusy(true); setMessage("");
    try {
      const payload = await call<{ settings: Schedule }>("/api/automations", { method: "PUT", body: JSON.stringify({
        enabled, mode: enabled ? "monitor" : "off", intervalMinutes: interval, timezone: settings.timezone || "Europe/Warsaw", weekdays: settings.weekdays?.length ? settings.weekdays : [1, 2, 3, 4, 5, 6, 7],
        activeStart: time(settings.active_start), activeEnd: time(settings.active_end === "00:00:00" ? "23:59" : settings.active_end),
        quietHoursEnabled: settings.quiet_hours_enabled, quietStart: time(settings.quiet_start), quietEnd: time(settings.quiet_end),
        aiProviderConsent: false, aiCostConsent: false, automationConsent: enabled,
      }) });
      setSettings(payload.settings); setMessage(enabled ? "Zapisano." : "Maile pobierzesz przyciskiem „Sprawdź”.");
    } catch (cause) { setMessage(errorText(cause, "Nie udało się zapisać.")); }
    finally { setBusy(false); }
  }
  const value = settings.enabled ? settings.interval_minutes || 60 : 0;
  return <label className="inbox-refresh">
    <span>Sprawdzaj nowe maile</span>
    <select value={value} disabled={!canManage || busy} onChange={event => { const minutes = Number(event.target.value); void save(minutes > 0, minutes || settings.interval_minutes || 60); }}>
      {[1, 5, 15, 30, 60, 120, 240].map(minutes => <option key={minutes} value={minutes}>co {minutes < 60 ? `${minutes} min` : `${minutes / 60} godz.`}</option>)}
      <option value={0}>tylko ręcznie</option>
    </select>
    {message && <small>{message}</small>}
  </label>;
}

function CategoryManager({ categories, canManage, onChange, setError, setNotice }: { categories: Category[]; canManage: boolean; onChange: () => void; setError: (value: string) => void; setNotice: (value: string) => void }) {
  const empty = { category_key: "", name: "", description: "", priority: 50, color: COLORS[0], notify_owner: false, allow_auto_reply: true };
  const [form, setForm] = useState<Category>(empty);
  const [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true); setError(""); setNotice("");
    try {
      await call("/api/inbox/settings", { method: "POST", body: JSON.stringify({ kind: "category", ...form, category_key: form.category_key || undefined }) });
      setNotice(form.category_key ? "Zapisano kategorię." : "Dodano kategorię."); setForm(empty); onChange();
    } catch (cause) { setError(errorText(cause, "Nie udało się zapisać kategorii.")); }
    finally { setBusy(false); }
  }
  const [confirming, setConfirming] = useState("");
  async function remove(category: Category) {
    setConfirming(""); setBusy(true); setError("");
    try { await call(`/api/inbox/settings?category=${encodeURIComponent(category.category_key)}`, { method: "DELETE" }); setNotice("Usunięto kategorię."); onChange(); }
    catch (cause) { setError(errorText(cause, "Nie udało się usunąć kategorii.")); }
    finally { setBusy(false); }
  }
  async function seed() {
    setBusy(true); setError("");
    try { await call("/api/inbox/settings", { method: "POST", body: JSON.stringify({ kind: "seed_categories" }) }); setNotice("Dodano kategorie startowe. Możesz je dowolnie zmieniać."); onChange(); }
    catch (cause) { setError(errorText(cause, "Nie udało się dodać kategorii.")); }
    finally { setBusy(false); }
  }
  return <div className="category-manager">
    <section className="category-list">
      <header><h2>Kategorie</h2><p>AI przypisuje każdą wiadomość do jednej z tych kategorii. Opis pomaga AI zrozumieć, co do niej należy.</p></header>
      {!categories.length && <div className="inbox-list-empty"><strong>Brak kategorii</strong><p>Zacznij od gotowego zestawu (Ważne, Potencjalny klient, Rezerwacja, Reklamacje…) albo dodaj własne.</p>{canManage && <button type="button" className="primary-button" disabled={busy} onClick={() => void seed()}>Dodaj kategorie startowe</button>}</div>}
      {categories.map(category => <article key={category.category_key} className="category-row" style={{ ["--cat" as string]: category.color }}>
        <span className="category-swatch" />
        <div><strong>{category.name}</strong><p>{category.description || "Bez opisu"}</p>
          <small>Priorytet {category.priority}{category.notify_owner ? ", wymaga Twojej uwagi" : ""}{categoryAutoReply(category.notify_owner, category.allow_auto_reply) ? ", AI może odpowiadać automatycznie" : ", zawsze do Twojego zatwierdzenia"}</small></div>
        {canManage && (confirming === category.category_key
          ? <div className="category-actions category-confirm" role="group" aria-label={`Potwierdź usunięcie ${category.name}`}><span>Usunąć? Wiadomości zostaną w skrzynce.</span><button type="button" className="danger-button" disabled={busy} onClick={() => void remove(category)}>{busy ? "Usuwam…" : "Tak, usuń"}</button><button type="button" className="secondary-button" disabled={busy} onClick={() => setConfirming("")}>Anuluj</button></div>
          : <div className="category-actions"><button type="button" className="secondary-button" onClick={() => setForm(category)}>Edytuj</button><button type="button" className="text-button danger-text" disabled={busy} onClick={() => setConfirming(category.category_key)}>Usuń</button></div>)}
      </article>)}
    </section>
    {canManage && <section className="category-form">
      <h2>{form.category_key ? `Edytuj: ${form.name}` : "Nowa kategoria"}</h2>
      <label>Nazwa<input value={form.name} maxLength={100} onChange={event => setForm({ ...form, name: event.target.value })} placeholder="np. Zapytania o voucher" /></label>
      <label>Co do niej należy<textarea rows={3} maxLength={1000} value={form.description} onChange={event => setForm({ ...form, description: event.target.value })} placeholder="np. Klient pyta o kupno lub realizację vouchera prezentowego." /></label>
      <label>Priorytet: {form.priority}<input type="range" min={0} max={100} step={5} value={form.priority} onChange={event => setForm({ ...form, priority: Number(event.target.value) })} /></label>
      <fieldset className="category-colors"><legend>Kolor</legend>{COLORS.map(color => <button key={color} type="button" aria-label={`Kolor ${color}`} aria-pressed={form.color.toLowerCase() === color.toLowerCase()} style={{ background: color }} onClick={() => setForm({ ...form, color })} />)}</fieldset>
      <label className="admin-inline-check"><input type="checkbox" checked={form.notify_owner} onChange={event => setForm({ ...form, notify_owner: event.target.checked })} />Wymaga mojej uwagi (oznacz jako pilne)</label>
      <label className="admin-inline-check"><input type="checkbox" checked={!form.notify_owner && form.allow_auto_reply} disabled={form.notify_owner} onChange={event => setForm({ ...form, allow_auto_reply: event.target.checked })} />W trybie automatycznym AI może odpowiadać samo</label>
      {form.notify_owner && <p className="ibx-hint">Sprawy, które wymagają Twojej uwagi, zawsze czekają na Twoje zatwierdzenie — AI nie wyśle w nich odpowiedzi samo.</p>}
      <div className="section-actions"><button type="button" className="primary-button" disabled={busy || !form.name.trim()} onClick={() => void submit()}>{form.category_key ? "Zapisz zmiany" : "Dodaj kategorię"}</button>{form.category_key && <button type="button" className="secondary-button" onClick={() => setForm(empty)}>Anuluj</button>}</div>
    </section>}
  </div>;
}
