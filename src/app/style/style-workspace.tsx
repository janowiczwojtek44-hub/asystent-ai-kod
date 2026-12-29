"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import AppIcon from "@/app/app-icon";
import KnowledgePane, { draftOf, emptyDraft, isLive, stateOf, type Draft, type Knowledge } from "@/app/knowledge/knowledge-pane";
import StylePane, { type StyleEdits } from "@/app/style/style-pane";
import { Skeleton, useToast } from "@/app/ui";
import Drawer from "@/app/ui/drawer";
import type { GapGroup } from "@/lib/knowledge/gaps.mjs";
import { PREFILL_KEY, type KnowledgePrefill } from "@/lib/knowledge/template.mjs";
import { pluralPl } from "@/lib/plural-pl.mjs";
import { errorText } from "@/lib/ui/error-text.mjs";

const NEW = "new";
/** Tyle informacji mieści się na oko. Przy większej liczbie pokazujemy szukanie. */
const SEARCH_FROM = 8;
/** Tyle pytań klientów pokazujemy od razu, resztę po kliknięciu. */
const QUESTIONS_SHOWN = 5;
const day = (value: string) => new Date(value).toLocaleDateString("pl-PL", { day: "numeric", month: "long" });
const asked = ({ count, lastAt }: GapGroup) => count > 1 ? `${count} ${pluralPl(count, ["osoba", "osoby", "osób"])}, ostatnio ${day(lastAt)}` : `Pytanie z ${day(lastAt)}`;

/** Wszystko, czego uczysz asystenta: na górze styl z przykładem odpowiedzi, niżej pytania klientów bez odpowiedzi i notatki o firmie. */
export default function StyleWorkspace({ initialStyle, edits }: { initialStyle: string; edits: StyleEdits }) {
  const toast = useToast();
  const [style, setStyle] = useState(initialStyle), [items, setItems] = useState<Knowledge[] | null>(null);
  const [questions, setQuestions] = useState<GapGroup[]>([]), [allQuestions, setAllQuestions] = useState(false);
  const [open, setOpen] = useState(""), [query, setQuery] = useState("");
  // Niezapisane poprawki każdej notatki osobno, więc zamknięcie jej niczego nie gubi.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({}), [template, setTemplate] = useState(false);
  const [error, setError] = useState(""), [notice, setNotice] = useState("");
  // „Dodaj odpowiedź” w Statystykach i przy pisaniu posta prowadzi do pytań, a one wczytują się dopiero po otwarciu strony.
  const asks = useRef<HTMLElement>(null), arrived = useRef(false), loaded = questions.length > 0;
  useEffect(() => {
    if (!loaded || arrived.current) return;
    arrived.current = true;
    if (window.location.hash === "#pytania") asks.current?.scrollIntoView({ block: "start" });
  }, [loaded]);

  const refresh = useCallback(async () => {
    setError("");
    try {
      const response = await fetch("/api/knowledge", { cache: "no-store" }), payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Nie udało się wczytać wiedzy.");
      setItems(payload.knowledge || []); setQuestions(payload.questions || []);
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

  const list = items || [], item = list.find(entry => entry.id === open), question = questions.find(entry => entry.ids.includes(open)), creating = open === NEW || Boolean(question);
  const words = query.trim().toLowerCase(), found = words ? list.filter(entry => `${entry.title} ${entry.content} ${entry.applies_when}`.toLowerCase().includes(words)) : list;
  const forget = (id: string) => setDrafts(current => { const next = { ...current }; delete next[id]; return next; });
  const close = () => setOpen(""), known = list.filter(isLive).length;
  function answer(entry: GapGroup) {
    const id = entry.ids[0];
    setDrafts(current => current[id] ? current : { ...current, [id]: { ...emptyDraft(), title: entry.question.slice(0, 160) } });
    show(id);
  }
  async function decide(entry: GapGroup, status: "open" | "dismissed") {
    const response = await fetch("/api/knowledge/gaps", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: entry.ids, status }) }), result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Nie udało się zapisać zmiany.");
    await refresh();
  }
  const dismiss = (entry: GapGroup) => {
    setQuestions(current => current.filter(row => row !== entry));
    decide(entry, "dismissed").then(() => toast({ message: `Pominięto: ${entry.question}`, tone: "ok", actionLabel: "Cofnij", onAction: () => { decide(entry, "open").catch(cause => setError(errorText(cause, "Nie udało się cofnąć."))); } }))
      .catch(cause => { setError(errorText(cause, "Nie udało się pominąć pytania.")); void refresh(); });
  };

  return <>
    <StylePane value={style} onChange={setStyle} edits={edits} />
    {questions.length > 0 && <section ref={asks} className="ws-section" id="pytania" aria-labelledby="questions-title">
      <header className="ws-section-head"><div><h2 id="questions-title">Na co asystent nie zna odpowiedzi<span>{questions.length}</span></h2><p>Klienci o to pytali, a w wiedzy o firmie tego nie ma. Dodaj odpowiedź raz, a następnym osobom asystent odpisze sam.</p></div></header>
      <ul className="ws-card question-list">{(allQuestions ? questions : questions.slice(0, QUESTIONS_SHOWN)).map(entry => <li key={entry.ids[0]}>
        <div><strong>{entry.question}</strong><p>{asked(entry)}{entry.caseId && <> <Link className="text-link" href={`/inbox?case=${entry.caseId}`}>Zobacz rozmowę</Link></>}</p></div>
        <button type="button" className="text-button" onClick={() => dismiss(entry)}>Pomiń</button>
        <button type="button" className="secondary-button" aria-haspopup="dialog" onClick={() => answer(entry)}>{drafts[entry.ids[0]]?.content ? "Dokończ odpowiedź" : "Dodaj odpowiedź"}</button>
      </li>)}</ul>
      {!allQuestions && questions.length > QUESTIONS_SHOWN && <button type="button" className="text-button" onClick={() => setAllQuestions(true)}>Pokaż wszystkie pytania ({questions.length})</button>}
    </section>}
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

    {(item || creating) && <Drawer label={item ? item.title : question ? question.question : "Nowa informacja"} onClose={close}>
      <KnowledgePane key={open} item={item || null} draft={drafts[open] || (item ? draftOf(item) : emptyDraft())} dirty={Boolean(drafts[open])} template={open === NEW && template} notice={notice} gapIds={question?.ids}
        onDraft={draft => setDrafts(current => ({ ...current, [open]: draft }))}
        onCancel={() => { forget(open); if (creating) { if (open === NEW) setTemplate(false); close(); } }}
        onSaved={async (id, message, saved) => {
          if (!saved) { await refresh(); setNotice(message); return; }
          forget(open); if (open === NEW) setTemplate(false);
          await refresh(); close(); toast({ message, tone: "ok" });
        }} />
    </Drawer>}
  </>;
}
