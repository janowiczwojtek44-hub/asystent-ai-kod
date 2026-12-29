"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import AdminNav from "@/app/admin/admin-nav";
import { useConfirm } from "@/app/use-confirm";
import { errorText } from "@/lib/ui/error-text.mjs";

type Feature = { key: string; enabled: boolean; description: string };
type Package = { id: string; key: string; name: string; active: boolean; features: string[]; price: string; description: string; listed: boolean; sortOrder: number; aiBudgetUsd: number; aiAnswers: number; trial: boolean };
type PackageData = { packages: Package[]; features: Feature[] };
type Draft = { name: string; price: string; description: string; listed: boolean; sortOrder: number; features: string[]; aiBudget: string; aiAnswers: string };

/** Features grouped the way a customer thinks about them. Unknown keys land in "Pozostałe". */
const GROUPS: Array<{ id: string; title: string; hint: string; items: Array<{ key: string; label: string; detail: string }> }> = [
  { id: "clients", title: "Rozmowy z klientami", hint: "Wiadomości z maila, WhatsAppa, Messengera i Instagrama w jednym miejscu.", items: [
    { key: "gmail", label: "Skrzynka odbiorcza", detail: "E-mail, WhatsApp, Messenger i Instagram; AI segreguje i podpowiada odpowiedzi" },
    { key: "automations", label: "Automatyczne sprawdzanie poczty", detail: "Nowe maile pobierane same, co wybrany czas" },
    { key: "integrations", label: "Integracje", detail: "Podłączanie Gmaila, Facebooka, Instagrama i WhatsAppa" },
  ] },
  { id: "marketing", title: "Social media", hint: "Posty i komentarze na Facebooku i Instagramie.", items: [
    { key: "social_publish", label: "Publikowanie i harmonogram", detail: "Posty, kalendarz publikacji i odpowiedzi na komentarze" },
  ] },
  { id: "sales", title: "Sprzedaż i terminy", hint: "Wyceny dla klientów i kalendarz.", items: [
    { key: "quotes", label: "Cennik i oferty", detail: "Cennik, wyceny z AI, PDF i link dla klienta" },
    { key: "google_calendar", label: "Kalendarz i rezerwacje", detail: "Wizyty, strona rezerwacji, przypomnienia, zaliczki i klienci" },
  ] },
  { id: "ai", title: "Asystent AI", hint: "Kto pisze i z czego korzysta, gdy odpowiada w imieniu firmy.", items: [
    { key: "ai_generation", label: "Pisanie przez AI", detail: "Odpowiedzi, posty i wyceny. Bez tego Skrzynka pokazuje wiadomości, ale nic nie pisze" },
    { key: "ai_style", label: "Styl i wiedza AI", detail: "Ton wypowiedzi i zasady odpowiadania" },
    { key: "ai_knowledge", label: "Baza wiedzy", detail: "Ceny, godziny, usługi i odpowiedzi na częste pytania" },
  ] },
  { id: "basics", title: "Konto firmy", hint: "Podstawy, które zwykle ma każdy pakiet.", items: [
    { key: "company_profile", label: "Profil firmy", detail: "Nazwa, branża i dane kontaktowe" },
    { key: "statistics", label: "Statystyki", detail: "Zaoszczędzony czas i podsumowanie pracy AI" },
    { key: "settings", label: "Ustawienia", detail: "Zespół, powiadomienia i konto" },
  ] },
];
/** Tryb serwisowy ma własny przełącznik. */
const HIDDEN = new Set(["maintenance_mode"]);
const EMPTY: Draft = { name: "", price: "", description: "", listed: true, sortOrder: 0, features: ["company_profile", "settings", "statistics"], aiBudget: "", aiAnswers: "" };

export default function AdminSystemSettings() {
  const [ask, confirmDialog] = useConfirm();
  const [data, setData] = useState<PackageData | null>(null);
  const [editing, setEditing] = useState<Package | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const response = await fetch("/api/admin/packages", { cache: "no-store" });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Nie udało się pobrać pakietów.");
    setData(payload);
  }
  useEffect(() => { void load().catch(cause => setError(errorText(cause, "Nie udało się pobrać pakietów."))); }, []);

  const groups = useMemo(() => {
    if (!data) return [];
    const available = new Map(data.features.filter(feature => !HIDDEN.has(feature.key)).map(feature => [feature.key, feature]));
    const known = new Set(GROUPS.flatMap(group => group.items.map(item => item.key)));
    const result = GROUPS.map(group => ({ ...group, items: group.items.filter(item => available.has(item.key)).map(item => ({ ...item, off: available.get(item.key)?.enabled === false })) })).filter(group => group.items.length);
    const rest = [...available.values()].filter(feature => !known.has(feature.key)).map(feature => ({ key: feature.key, label: feature.description || feature.key, detail: feature.key, off: !feature.enabled }));
    if (rest.length) result.push({ id: "other", title: "Pozostałe", hint: "Funkcje bez przypisanej grupy.", items: rest });
    return result;
  }, [data]);
  const labelOf = (key: string) => GROUPS.flatMap(group => group.items).find(item => item.key === key)?.label || data?.features.find(feature => feature.key === key)?.description || key;
  const totalFeatures = groups.reduce((sum, group) => sum + group.items.length, 0);

  function startNew() { setEditing(null); setDraft(EMPTY); setError(""); setNotice(""); }
  function startEdit(item: Package) {
    setEditing(item); setError(""); setNotice("");
    setDraft({ name: item.name, price: item.price, description: item.description, listed: item.listed, sortOrder: item.sortOrder, features: item.features.filter(key => !HIDDEN.has(key)), aiBudget: item.aiBudgetUsd ? String(item.aiBudgetUsd).replace(".", ",") : "", aiAnswers: item.aiAnswers ? String(item.aiAnswers) : "" });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  function toggle(key: string) { setDraft(current => ({ ...current, features: current.features.includes(key) ? current.features.filter(item => item !== key) : [...current.features, key] })); }
  function toggleGroup(keys: string[]) {
    setDraft(current => {
      const all = keys.every(key => current.features.includes(key));
      return { ...current, features: all ? current.features.filter(key => !keys.includes(key)) : [...new Set([...current.features, ...keys])] };
    });
  }

  const writes = draft.features.includes("ai_generation"), budget = Number(draft.aiBudget.replace(",", ".")), answers = Number(draft.aiAnswers);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.name.trim()) { setError("Podaj nazwę pakietu."); return; }
    if (!draft.features.length) { setError("Włącz co najmniej jedną funkcję."); return; }
    if (writes && !editing?.trial && !(budget > 0 && budget <= 100 && Number.isInteger(answers) && answers > 0)) { setError("Wpisz budżet AI i liczbę odpowiedzi. Bez nich asystent w tym pakiecie nic nie napisze."); return; }
    const body = { name: draft.name.trim(), features: draft.features, price: draft.price.trim(), description: draft.description.trim(), listed: draft.listed, sortOrder: Number(draft.sortOrder) || 0, ...(editing?.trial ? {} : { aiBudgetUsd: writes ? budget : 0, aiAnswers: writes ? answers : 0 }) };
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/packages", { method: editing ? "PUT" : "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(editing ? { ...body, packageId: editing.id } : body) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Nie udało się zapisać pakietu.");
      setNotice(editing ? `Zapisano pakiet „${body.name}”.` : `Utworzono pakiet „${body.name}”. Nadasz go w zakładce Użytkownicy.`);
      setEditing(null); setDraft(EMPTY); await load();
    } catch (cause) { setError(errorText(cause, "Nie udało się zapisać pakietu.")); }
    finally { setBusy(false); }
  }

  async function remove(item: Package) {
    if (!await ask(`Usunąć pakiet „${item.name}”? Pakietu, który był już komuś nadany lub opłacony, nie da się usunąć — możesz go wtedy ukryć na stronie Plany.`)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/packages", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ packageId: item.id }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Nie udało się usunąć pakietu.");
      setNotice(`Usunięto pakiet „${item.name}”.`); if (editing?.id === item.id) startNew(); await load();
    } catch (cause) { setError(errorText(cause, "Nie udało się usunąć pakietu.")); }
    finally { setBusy(false); }
  }

  return <main className="admin-shell">
    {confirmDialog}
    <header className="admin-header"><div><div className="eyebrow">Administracja systemu</div><h1>Pakiety</h1><p>Nazwij pakiet, włącz funkcje, które obejmuje, i zapisz. Potem nadasz go osobie w zakładce Użytkownicy.</p></div><Link href="/admin/users" className="secondary-button">Użytkownicy</Link></header>
    <AdminNav current="packages" />
    {error && <div className="form-message error" role="alert">{error}</div>}{notice && <div className="form-message success" role="status">{notice}</div>}

    <section className="pkg-list" aria-label="Twoje pakiety">
      {!data ? <p className="adm-empty">Wczytuję pakiety…</p> : <>
        {data.packages.map(item => { const visible = item.features.filter(key => !HIDDEN.has(key)); return <article key={item.id} className={`pkg-card ${editing?.id === item.id ? "is-editing" : ""}`}>
          <header><strong>{item.name}</strong><span>{item.price || "bez ceny"}</span></header>
          <p className="pkg-card-count">{visible.length} z {totalFeatures} funkcji{item.aiBudgetUsd ? `, AI do ${item.aiBudgetUsd.toLocaleString("pl-PL")} USD` : ", bez AI"}{item.listed ? "" : " · ukryty na stronie Plany"}{item.active ? "" : " · nieaktywny"}</p>
          <ul>{visible.slice(0, 5).map(key => <li key={key}>{labelOf(key)}</li>)}{visible.length > 5 && <li className="pkg-more">i {visible.length - 5} więcej</li>}</ul>
          <footer><button type="button" className="secondary-button" disabled={busy} onClick={() => startEdit(item)}>Edytuj</button><button type="button" className="text-button pkg-delete" disabled={busy} onClick={() => void remove(item)}>Usuń</button></footer>
        </article>; })}
        <button type="button" className={`pkg-card pkg-new ${!editing ? "is-editing" : ""}`} onClick={startNew}><span aria-hidden="true">+</span>Nowy pakiet</button>
      </>}
    </section>

    {data && <form className="pkg-editor" onSubmit={save}>
      <div className="pkg-editor-main">
        <h2>{editing ? `Edytujesz: ${editing.name}` : "Nowy pakiet"}</h2>
        <section className="pkg-step">
          <h3>Podstawy</h3>
          <div className="pkg-fields">
            <label>Nazwa pakietu<input value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} maxLength={120} required placeholder="np. Start" /></label>
            <label>Cena dla klientów<input value={draft.price} onChange={event => setDraft({ ...draft, price: event.target.value })} maxLength={60} placeholder="np. 99 zł / miesiąc" /></label>
            <label className="pkg-wide">Opis na stronie Plany<textarea value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} maxLength={600} rows={2} placeholder="np. Dla salonu, który chce mieć skrzynkę i social media pod kontrolą." /></label>
          </div>
        </section>
        <section className="pkg-step">
          <h3>Co obejmuje</h3>
          <div className="pkg-groups">
            {groups.map(group => {
              const keys = group.items.map(item => item.key);
              const on = keys.filter(key => draft.features.includes(key)).length;
              return <fieldset key={group.id} className="pkg-group">
                <legend><span><strong>{group.title}</strong><small>{group.hint}</small></span><button type="button" className="text-button" onClick={() => toggleGroup(keys)}>{on === keys.length ? "Wyłącz wszystkie" : "Włącz wszystkie"}</button></legend>
                {group.items.map(item => {
                  const checked = draft.features.includes(item.key);
                  return <label key={item.key} className="pkg-feature">
                    <span><strong>{item.label}</strong><small>{item.detail}{item.off ? " · wyłączone w całym systemie" : ""}</small></span>
                    <input type="checkbox" role="switch" className="ios-switch" checked={checked} onChange={() => toggle(item.key)} aria-label={`${checked ? "Wyłącz" : "Włącz"}: ${item.label}`} />
                  </label>;
                })}
              </fieldset>;
            })}
          </div>
        </section>
        {writes && <section className="pkg-step">
          <h3>Budżet AI</h3>
          {editing?.trial ? <p className="pkg-summary-empty">Okres próbny ma {editing.aiBudgetUsd.toLocaleString("pl-PL")} USD na całą próbę, czyli około {editing.aiAnswers.toLocaleString("pl-PL")} odpowiedzi. Tej kwoty nie zmienisz w panelu.</p> : <div className="pkg-fields">
            <label>Budżet w dolarach na miesiąc<input inputMode="decimal" value={draft.aiBudget} onChange={event => setDraft({ ...draft, aiBudget: event.target.value })} maxLength={6} placeholder="np. 3" /><small>Widzisz go tylko Ty. Schodzą z niego wiadomości, komentarze, wyceny i posty.</small></label>
            <label>Odpowiedzi AI, które widzi klient<input inputMode="numeric" value={draft.aiAnswers} onChange={event => setDraft({ ...draft, aiAnswers: event.target.value })} maxLength={6} placeholder="np. 800" /><small>Na stronie Plany: „Do {answers > 0 ? answers.toLocaleString("pl-PL") : "800"} odpowiedzi AI miesięcznie”. 800 odpowiedzi to około 3 USD.</small></label>
          </div>}
        </section>}
        <section className="pkg-step">
          <h3>Widoczność</h3>
          <label className="pkg-feature pkg-feature-flat">
            <span><strong>Pokazuj na stronie Plany</strong><small>Wyłącz dla pakietów, które nadajesz tylko ręcznie.</small></span>
            <input type="checkbox" role="switch" className="ios-switch" checked={draft.listed} onChange={event => setDraft({ ...draft, listed: event.target.checked })} />
          </label>
          <label className="pkg-order">Pozycja na stronie Plany<input type="number" min={0} max={999} value={draft.sortOrder} onChange={event => setDraft({ ...draft, sortOrder: Number(event.target.value) })} /><small>Mniejsza liczba = wyżej.</small></label>
        </section>
      </div>
      <aside className="pkg-summary" aria-label="Podsumowanie pakietu">
        <div className="pkg-summary-head"><strong>{draft.name.trim() || "Bez nazwy"}</strong><span>{draft.price.trim() || "bez ceny"}</span></div>
        <p className="pkg-summary-count">{draft.features.length} z {totalFeatures} funkcji</p>
        {draft.features.length ? <ul>{groups.map(group => {
          const on = group.items.filter(item => draft.features.includes(item.key));
          return on.length ? <li key={group.id}><small>{group.title}</small>{on.map(item => item.label).join(", ")}</li> : null;
        })}</ul> : <p className="pkg-summary-empty">Włącz funkcje po lewej.</p>}
        <p className="pkg-summary-vis">{draft.listed ? "Widoczny na stronie Plany" : "Ukryty — tylko do nadania ręcznie"}</p>
        <button className="primary-button" disabled={busy}>{busy ? "Zapisuję…" : editing ? "Zapisz zmiany" : "Utwórz pakiet"}</button>
        {editing && <button type="button" className="secondary-button" disabled={busy} onClick={startNew}>Anuluj edycję</button>}
      </aside>
    </form>}
    <footer className="admin-footer">Zmiany w pakiecie od razu obejmują wszystkie osoby, które go mają. Pakietów z historią przypisań nie usuwamy, żeby zachować historię dostępu i płatności.</footer>
  </main>;
}
