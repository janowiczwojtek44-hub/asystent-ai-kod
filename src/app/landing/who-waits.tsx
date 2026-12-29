"use client";

import { useEffect, useRef, useState } from "react";
import AppIcon from "@/app/app-icon";
import Crowd from "@/app/inbox/waiting/crowd";
import { calm, useCount } from "@/app/inbox/waiting/use-count";
import { waitingWords, wroteSentence } from "@/lib/inbox/waiting.mjs";

const PEOPLE = 41, NAMES = ["Marta Wilk", "Tomasz Król", "Kasia Dudek", "Alicja Nowicka", "Paweł Mazur", "Ewa Sobczak"];

/** Ten sam ekran co w aplikacji, na wymyślonych klientach. Liczba dolicza się, gdy ktoś do niej dojedzie. Bez JavaScriptu wynik jest widoczny od razu. */
export default function WhoWaits() {
  const box = useRef<HTMLDivElement>(null), [phase, setPhase] = useState<"" | "armed" | "play">("");
  const count = useCount(NAMES.length, phase === "play");
  useEffect(() => {
    const element = box.current;
    if (!element || calm() || element.getBoundingClientRect().top < window.innerHeight) return;
    setPhase("armed");
    const watcher = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { setPhase("play"); watcher.disconnect(); } }, { threshold: .45 });
    watcher.observe(element);
    return () => watcher.disconnect();
  }, []);
  return <div ref={box} className={`ws-card wait-hero ww${phase === "armed" ? " is-armed" : ""}`} role="img" aria-label={`Przykład: ${NAMES.length} ${waitingWords(NAMES.length)}. ${wroteSentence(PEOPLE, 30)}`}>
    <div className="wait-hero-text">
      <p className="ww-count"><strong>{phase === "armed" ? 0 : count}</strong> <span>{waitingWords(NAMES.length)}</span></p>
      <p>{wroteSentence(PEOPLE, 30)} Najdłużej czeka {NAMES[5]}: 12 dni.</p>
      <p className="wait-step"><AppIcon name="tick-circle" size={17} />Gotowe odpowiedzi: 4. Przeczytaj je i wyślij.</p>
    </div>
    <Crowd people={PEOPLE} waiting={NAMES.length} names={NAMES} play={phase === "play"} />
  </div>;
}
