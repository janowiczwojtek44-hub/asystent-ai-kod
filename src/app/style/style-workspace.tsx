"use client";

import { useCallback, useEffect, useState } from "react";
import AppIcon from "@/app/app-icon";
import KnowledgePane, { draftOf, emptyDraft, isLive, stateOf, type Draft, type Knowledge } from "@/app/knowledge/knowledge-pane";
import StylePane from "@/app/style/style-pane";
import { Skeleton, useToast } from "@/app/ui";
import Drawer from "@/app/ui/drawer";
import { PREFILL_KEY, type KnowledgePrefill } from "@/lib/knowledge/template.mjs";
import { errorText } from "@/lib/ui/error-text.mjs";

const NEW = "new";
/** Tyle informacji mieści się na oko. Przy większej liczbie pokazujemy szukanie. */
const SEARCH_FROM = 8;

/** Wszystko, czego uczysz asystenta: na górze styl z przykładem odpowiedzi, niżej notatki o firmie. */
export default function StyleWorkspace({ initialStyle }: { initialStyle: string }) {
  const toast = useToast();
  const [style, setStyle] = useState(initialStyle), [items, setItems] = useState<Knowledge[] | null>(null);
  const [open, setOpen] = useState(""), [query, setQuery] = useState("");
  // Niezapisane poprawki każdej notatki osobno, więc zamknięcie jej niczego nie gubi.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({}), [template, setTemplate] = useState(false);
  const [error, setError] = useState(""), [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    setError("");
    try {
      const response = await fetch("/api/knowledge", { cache: "no-store" }), payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Nie udało się wczytać wiedzy.");
      setItems(payload.knowledge || []);
    } catch (cause) { setError(errorText(cause, "Nie udało się wczytać wiedzy.")); setItems(current => current || []); }
  }, []);
  const show = useCallback((id: string) => { setOpen(id); setNotice(""); }, []);

  useEffect(() => {
    void refresh();
    // Skrzynka zostawia tu szablon, gdy asystentowi zabrakło informacji.
    let prefill: KnowledgePrefill | null = null;
    try { const raw = sessionStorage.getItem(PREFILL_KEY); if (raw) { prefill = JSON.parse(raw); sessionStorage.removeItem(PREFILL_KEY); } } catch { prefill = null; }
    if (!prefill?.title) return;
    const { title, content, appliesTo, appliesWhen } = prefill;
    setDrafts(current => ({ ...current, [NEW]: { ...emptyDraft(), title, content: content || "", appliesTo: appliesTo?.length ? appliesTo : ["general"], appliesWhen: appliesWhen || "" } }));
    setTemplate(true); show(NEW);
    setNotice("Szablon jest gotowy. Uzupełnij puste pola i zapisz, puste linie pominiemy.");
  }, [refresh, show]);

  const list = items || [], item = list.find(entry => entry.id === open), creating = open === NEW;
  const words = query.trim().toLowerCase(), found = words ? list.filter(entry => `${entry.title} ${entry.content} ${entry.applies_when}`.toLowerCase().includes(words)) : list;
  const forget = (id: string) => setDrafts(current => { const next = { ...current }; delete next[id]; return next; });
  const close = () => setOpen(""), known = list.filter(isLive).length;

  return <>
    <StylePane value={style} onChange={setStyle} />
    <section className="ws-section" id="wiedza" aria-labelledby="knowledge-title">
      <header className="ws-section-head">
        <div><h2 id="knowledge-title">Co wie o firmie{known > 0 && <span>{known}</span>}</h2><p>Ceny, zasady i odpowiedzi na częste pytania. Gdy asystent czegoś nie wie, nie zmyśla, tylko pyta Ciebie.</p></div>
        {list.length >= SEARCH_FROM && <input type="search" className="ws-search ws-find" aria-label="Szukaj informacji" placeholder="Szukaj, np. parking" value={query} onChange={event => setQuery(event.target.value)} />}
        <button type="button" className="secondary-button" onClick={() => show(NEW)}><AppIcon name="add" size={17} />Dodaj informację</button>
      </header>
      {error && <div className="form-message error" role="alert">{error} {items?.length === 0 && <button type="button" className="text-button" onClick={() => void refresh()}>Spróbuj ponownie</button>}</div>}
      {(!items || found.length > 0 || drafts[NEW]) && <div className="tiles">
        {!items && [0, 1, 2].map(entry => <div key={entry} className="tile note-tile"><Skeleton lines={4} /></div>)}
        {!words && drafts[NEW] && <button type="button" className="tile note-tile" aria-haspopup="dialog" onClick={() => show(NEW)}><strong>{drafts[NEW].title || "Nowa informacja"}</strong><span className="note-tile-text">{drafts[NEW].content}</span><span className="ws-state is-wait">Jeszcze niezapisana</span></button>}
        {found.map(entry => { const state = stateOf(entry); return <button key={entry.id} type="button" className={`tile note-tile${entry.is_active ? "" : " is-off"}`} aria-haspopup="dialog" onClick={() => show(entry.id)}>
          <strong>{entry.title}</strong>
          <span className="note-tile-text">{entry.content}</span>
          {(state.tone !== "ok" || drafts[entry.id]) && <span className={`ws-state is-${drafts[entry.id] ? "wait" : state.tone}`}>{drafts[entry.id] ? "Niezapisane zmiany" : state.label}</span>}
        </button>; })}
      </div>}
      {items && !list.length && !drafts[NEW] && !error && <div className="ws-card"><div className="ws-empty"><strong>Nic tu jeszcze nie ma</strong><p>Na razie asystent korzysta tylko z profilu firmy. Dodaj ceny, zasady i odpowiedzi na częste pytania.</p><button type="button" className="primary-button" onClick={() => show(NEW)}>Dodaj pierwszą informację</button></div></div>}
      {words && !found.length && <div className="ws-card"><p className="ws-empty">Nic nie pasuje do „{query.trim()}”.</p></div>}
    </section>

    {(item || creating) && <Drawer label={item ? item.title : "Nowa informacja"} onClose={close}>
      <KnowledgePane key={open} item={item || null} draft={drafts[open] || (item ? draftOf(item) : emptyDraft())} dirty={Boolean(drafts[open])} template={creating && template} notice={notice}
        onDraft={draft => setDrafts(current => ({ ...current, [open]: draft }))}
        onCancel={() => { forget(open); if (creating) { setTemplate(false); close(); } }}
        onSaved={async (id, message, saved) => {
          if (!saved) { await refresh(); setNotice(message); return; }
          forget(open); if (creating) setTemplate(false);
          await refresh(); close(); toast({ message, tone: "ok" });
        }} />
    </Drawer>}
  </>;
}
