"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import AppIcon from "@/app/app-icon";
import { startTask } from "@/app/help/guide-events";
import SetupHelp from "@/app/help/setup-help";

/** Krok konfiguracji. `task` prowadzi za rękę, `href` tylko otwiera ekran. */
export type FirstStep = { done: boolean; label: string; why: string; href: string; task?: string };
const FOLDED = "asystent-pierwsze-kroki-zwiniete";

/** Start nowej firmy: zawsze jeden następny krok z dużym przyciskiem, a cała lista dopiero na życzenie. */
export default function FirstStepsCard({ steps }: { steps: FirstStep[] }) {
  const [folded, setFolded] = useState(false);
  useEffect(() => { try { setFolded(localStorage.getItem(FOLDED) === "1"); } catch { /* bez pamięci karta jest rozwinięta */ } }, []);
  const fold = (value: boolean) => { setFolded(value); try { if (value) localStorage.setItem(FOLDED, "1"); else localStorage.removeItem(FOLDED); } catch { /* zwinięcie działa do odświeżenia */ } };
  const next = steps.find(step => !step.done), done = steps.filter(step => step.done).length;
  if (!next) return null;
  const progress = <p className="first-card-progress">Gotowe {done} z {steps.length}</p>;
  if (folded) return <section className="first-card is-folded" aria-label="Pierwsze kroki"><strong>Pierwsze kroki</strong>{progress}<button type="button" className="text-button" onClick={() => fold(false)}>Pokaż</button></section>;
  return <section className="first-card" aria-labelledby="first-card-title">
    <header><p className="first-card-kicker">Następny krok</p>{progress}<button type="button" className="text-button" onClick={() => fold(true)}>Zwiń</button></header>
    <div className="first-card-bar" aria-hidden="true">{steps.map(step => <span key={step.label} className={step.done ? "is-done" : step === next ? "is-next" : ""} />)}</div>
    <div className="first-card-next">
      <div><h2 id="first-card-title">{next.label}</h2><p>{next.why}</p></div>
      {next.task ? <button type="button" className="primary-button" onClick={() => startTask(next.task!)}>Pokaż mi, jak to zrobić</button> : <Link className="primary-button" href={next.href}>Zrób to teraz</Link>}
    </div>
    <details><summary>Wszystkie kroki<AppIcon name="arrow-down-01" size={14} /></summary>
      <ol>{steps.map(step => <li key={step.label}><Link href={step.href} className={step.done ? "is-done" : ""}><span className="today-check" aria-hidden="true">{step.done && <AppIcon name="tick-circle" size={16} />}</span>{step.label}{step.done && <span className="sr-only"> (gotowe)</span>}</Link></li>)}</ol>
    </details>
    <SetupHelp compact />
  </section>;
}
