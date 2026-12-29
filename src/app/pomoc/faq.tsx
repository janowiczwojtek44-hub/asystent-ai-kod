"use client";

import { useState, type ReactNode } from "react";
import AppIcon from "@/app/app-icon";

export type Answer = { q: string; a: ReactNode; /** Pytanie i odpowiedź samym tekstem, małymi literami. */ text: string };

/** Częste pytania w dwóch kolumnach. Szukanie patrzy też w odpowiedzi, a znalezione od razu są otwarte. */
export default function Faq({ groups }: { groups: Array<{ id: string; title: string; list: Answer[] }> }) {
  const [query, setQuery] = useState(""), words = query.trim().toLocaleLowerCase("pl").split(/\s+/).filter(word => word.length > 1);
  const shown = groups.map(group => ({ ...group, list: words.length ? group.list.filter(item => words.every(word => item.text.includes(word))) : group.list })).filter(group => group.list.length);
  return <section className="ws-card help-faqs" aria-labelledby="faq-title">
    <header><h2 id="faq-title">Częste pytania</h2><input type="search" className="ws-search" aria-label="Szukaj w pytaniach" placeholder="Czego szukasz? Np. zaliczka" value={query} maxLength={80} autoComplete="off" onChange={event => setQuery(event.target.value)} /></header>
    <div className="help-columns">
      {shown.map(group => <div key={group.id} id={group.id} className="help-faq"><h3>{group.title}</h3>
        {group.list.map(item => <details key={`${item.q}${words.length ? "-found" : ""}`} open={words.length > 0 && shown.reduce((sum, part) => sum + part.list.length, 0) <= 4 || undefined}><summary>{item.q}<AppIcon name="arrow-down-01" size={16} /></summary><div>{item.a}</div></details>)}
      </div>)}
      {!shown.length && <div className="ws-empty"><strong>Nie mamy takiego pytania</strong><p>Spróbuj innego słowa albo zadzwoń do nas. Numer jest niżej.</p></div>}
    </div>
  </section>;
}
