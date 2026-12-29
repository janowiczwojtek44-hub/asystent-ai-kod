"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import AppIcon from "@/app/app-icon";
import { startTour } from "@/app/help/guide-events";
import SetupHelp from "@/app/help/setup-help";
import TaskList from "@/app/help/task-list";

/** Stały przycisk „Pomoc” w górnym pasku: „Co chcesz zrobić?”, spacer po aplikacji, pytania i kontakt. */
export default function HelpButton() {
  const ref = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();
  useEffect(() => { if (ref.current) ref.current.open = false; }, [pathname]);
  useEffect(() => {
    const close = (event: Event) => {
      const node = ref.current;
      if (!node?.open) return;
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !node.contains(event.target as Node)) node.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, []);
  const shut = () => { if (ref.current) ref.current.open = false; };
  return <details ref={ref} className="help-button" data-tour="help">
    <summary aria-label="Pomoc"><span className="help-button-mark" aria-hidden="true">?</span><span className="help-button-label">Pomoc</span></summary>
    <div className="help-menu">
      <h2>Co chcesz zrobić?</h2>
      <TaskList first={pathname} onStart={shut} />
      <div className="help-menu-more">
        <button type="button" onClick={() => { shut(); startTour(); }}><AppIcon name="video-play" size={18} />Pokaż, gdzie co jest</button>
        <Link href="/pomoc" onClick={shut}><AppIcon name="message-question" size={18} />Pytania i odpowiedzi</Link>
      </div>
      <SetupHelp />
    </div>
  </details>;
}
