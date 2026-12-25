"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { startTour, TOUR_EVENT } from "@/app/help/guide-events";
import { guideTask, type GuideStep } from "@/app/help/guide-tasks";
import SetupHelp from "@/app/help/setup-help";
import TaskList from "@/app/help/task-list";

const DONE_KEY = "asystent-przewodnik-v1";
const SKIP_KEY = "asystent-przewodnik-pominiety";
/** Rozpoczęte zadanie przechodzi razem z użytkownikiem na inny ekran. */
const TASK_KEY = "asystent-przewodnik-zadanie";

type Step = { target: string | null; title: string; text: string };
const STEPS: Step[] = [
  { target: null, title: "Witaj w Asystencie AI", text: "Pokażemy Ci najważniejsze miejsca. To pół minuty. Wrócisz tu w każdej chwili przyciskiem „Pomoc”." },
  { target: "start", title: "Start", text: "Twój dzień na jednym ekranie: najbliższe terminy i sprawy do załatwienia. Gdy nie wiesz, co dalej, zacznij stąd." },
  { target: "inbox", title: "Skrzynka", text: "Wiadomości od klientów w jednym miejscu. Asystent pisze odpowiedź, a Ty klikasz „Wyślij”." },
  { target: "calendar", title: "Kalendarz", text: "Twoje terminy. Klienci mogą też zapisywać się sami przez link, który im wyślesz." },
  { target: "social", title: "Social", text: "Asystent pisze posty na Facebooka i Instagrama. Ty wybierasz i publikujesz." },
  { target: "more", title: "Integracje i ustawienia", text: "Tu łączysz pocztę i Facebooka. Na telefonie znajdziesz to pod „Więcej”." },
  { target: "help", title: "Od czego zaczynamy?", text: "Wybierz, co chcesz zrobić, a pokażemy, gdzie kliknąć. Tę listę masz zawsze pod przyciskiem „Pomoc”." },
];

/** Bez planu i okresu próbnego w menu są same kłódki. Przewodnik poczeka, aż będzie co pokazać. */
const isLocked = (key: string) => Boolean(document.querySelector(`.nav-locked[data-tour="${key}"]`));
const allLocked = () => isLocked("inbox") && isLocked("calendar");
/** Spacer pokazuje tylko to, co jest w planie firmy. */
const stepsInPlan = () => STEPS.filter(step => !step.target || !isLocked(step.target));
const shown = (item: HTMLElement) => item.offsetWidth > 0 && item.offsetHeight > 0 && item.getClientRects().length > 0 && (item.checkVisibility?.() ?? true);
const firstShown = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].find(shown) || null;

/** Widoczny element menu: na komputerze pasek boczny, na telefonie dolny pasek. */
function visibleTarget(key: string) {
  // Na telefonie zakładki spoza dolnego paska są w „Więcej” — podświetlamy wtedy „Więcej”.
  for (const name of key === "help" ? [key] : [key, "more"]) {
    const node = firstShown(`[data-tour="${name}"]`);
    if (node) return node;
  }
  return null;
}
function taskTarget(step: GuideStep) {
  for (const selector of step.target) {
    const node = firstShown(selector);
    if (node) return node;
  }
  return null;
}

type Active = { task: string | null; step: number };
type Rect = { top: number; left: number; width: number; height: number };
/** Tyle czekamy, aż ekran się otworzy i wczyta dane. Dalsze kroki są już na otwartym ekranie. */
const WAIT_MS = 7000, NEXT_WAIT_MS = 3000, CHECK_MS = 300;

const remember = (active: Active | null) => {
  try { if (active?.task) sessionStorage.setItem(TASK_KEY, `${active.task}:${active.step}`); else sessionStorage.removeItem(TASK_KEY); } catch { /* bez pamięci zadanie działa na jednym ekranie */ }
};

/**
 * Przewodnik. Krótki spacer przy pierwszym wejściu („Dalej”, „Pomiń”, „Nie pokazuj więcej”),
 * a na życzenie prowadzenie za rękę przez jedno zadanie: właściwy ekran i podświetlone miejsce do kliknięcia.
 */
export default function GuideTour() {
  const router = useRouter(), pathname = usePathname();
  const [active, setActive] = useState<Active | null>(null);
  const [walk, setWalk] = useState<Step[]>(STEPS);
  const [rect, setRect] = useState<Rect | null>(null);
  /** null: jeszcze szukamy, false: tego elementu tu nie ma. */
  const [found, setFound] = useState<boolean | null>(null);
  const [viewport, setViewport] = useState({ width: 1024, height: 768 }), [height, setHeight] = useState(220);
  const card = useRef<HTMLElement>(null), nextRef = useRef<HTMLButtonElement>(null);

  const show = useCallback((next: Active | null) => { remember(next); setFound(null); setRect(null); setActive(next); }, []);
  const close = useCallback((mode: "skip" | "never" | "done") => {
    try {
      if (mode === "skip") sessionStorage.setItem(SKIP_KEY, "1");
      else localStorage.setItem(DONE_KEY, mode);
    } catch { /* przeglądarka bez pamięci — trudno */ }
    show(null);
  }, [show]);
  const task = guideTask(active?.task || null), steps: Array<Step | GuideStep> = task ? task.steps : walk;
  const step = active?.step ?? -1, last = step === steps.length - 1;
  const leave = useCallback(() => { if (task) show(null); else close("skip"); }, [task, show, close]);
  const go = useCallback((next: number) => { if (active) show(next >= steps.length ? null : { ...active, step: next }); }, [active, steps.length, show]);

  useEffect(() => {
    const open = (event: Event) => {
      const chosen = guideTask((event as CustomEvent<string | null>).detail || null);
      if (!chosen) { setWalk(stepsInPlan()); show({ task: null, step: 0 }); return; }
      try { sessionStorage.setItem(SKIP_KEY, "1"); } catch { /* spacer pokaże się jeszcze raz */ }
      show({ task: chosen.key, step: 0 });
      const href = chosen.query ? `${chosen.path}?${chosen.query}` : chosen.path;
      if (window.location.pathname !== chosen.path) router.push(href);
      // Zakładkę z adresu ekran czyta tylko przy wejściu, więc ten sam ekran otwieramy od nowa.
      else if (chosen.query && !window.location.search.includes(chosen.query)) window.location.assign(href);
    };
    window.addEventListener(TOUR_EVENT, open);
    return () => window.removeEventListener(TOUR_EVENT, open);
  }, [router, show]);

  useEffect(() => {
    let timer: number | undefined;
    try {
      const [key, index] = (sessionStorage.getItem(TASK_KEY) || "").split(":"), started = guideTask(key);
      if (started) {
        // Ktoś poszedł gdzie indziej, niż prowadziliśmy: nie przeszkadzamy.
        if (started.path === pathname) setActive(current => current || { task: started.key, step: Math.min(Number(index) || 0, started.steps.length - 1) });
        else { remember(null); setActive(null); }
      } else if (!localStorage.getItem(DONE_KEY) && !sessionStorage.getItem(SKIP_KEY)) timer = window.setTimeout(() => { if (allLocked()) return; setWalk(stepsInPlan()); setActive(current => current || { task: null, step: 0 }); }, 800);
    } catch { /* brak pamięci — nie pokazujemy samoczynnie */ }
    return () => window.clearTimeout(timer);
  }, [pathname]);

  useLayoutEffect(() => {
    if (step < 0) return;
    const started = Date.now(), item = steps[step];
    let scrolled = false, opened = false;
    const locate = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
      if (card.current) setHeight(card.current.offsetHeight);
      if (task && window.location.pathname !== task.path) return;
      const part = task && (item as GuideStep).open;
      if (part && !opened) { opened = true; if (window.location.hash !== `#${part}`) window.location.hash = part; }
      const node = task ? taskTarget(item as GuideStep) : item.target ? visibleTarget(item.target as string) : null;
      if (!node) {
        setRect(null);
        const absent = task && (item as GuideStep).absent, sure = Boolean(absent && firstShown(absent));
        if (task && !sure && Date.now() - started < (step ? NEXT_WAIT_MS : WAIT_MS)) return;
        if (task && (item as GuideStep).optional && !scrolled) { go(step + 1); return; }
        setFound(false);
        return;
      }
      if (!scrolled) { scrolled = true; node.scrollIntoView({ block: !task ? "nearest" : node.offsetHeight > window.innerHeight * .6 ? "start" : "center", inline: "nearest" }); }
      const box = node.getBoundingClientRect();
      setRect(current => current && current.top === box.top && current.left === box.left && current.width === box.width && current.height === box.height ? current : { top: box.top, left: box.left, width: box.width, height: box.height });
      setFound(true);
    };
    locate();
    // Ekran dociąga dane i się przesuwa, więc ramka idzie za elementem.
    const timer = window.setInterval(locate, CHECK_MS);
    window.addEventListener("resize", locate);
    window.addEventListener("scroll", locate, true);
    return () => { window.clearInterval(timer); window.removeEventListener("resize", locate); window.removeEventListener("scroll", locate, true); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, active?.task, pathname]);

  // Kliknięcie w podświetlone miejsce to już zrobiony krok.
  useEffect(() => {
    const item = task?.steps[step];
    if (!item?.onClick) return;
    const onClick = (event: MouseEvent) => {
      if (!taskTarget(item)?.contains(event.target as Node)) return;
      if (item.onClick === "done") show(null); else window.setTimeout(() => go(step + 1), 350);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [task, step, go, show]);

  const ready = step >= 0 && found !== null;
  useEffect(() => {
    if (step < 0) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") leave(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [step, leave]);
  useEffect(() => { if (ready) nextRef.current?.focus({ preventScroll: true }); }, [ready, step]);

  if (step < 0) return null;
  if (!ready) return <div className="tour"><p className="tour-wait" role="status"><span className="ui-spinner" aria-hidden="true" />Otwieram właściwe miejsce…</p></div>;
  const current = steps[step], text = found === false && task ? (current as GuideStep).missing || current.text : current.text;
  const cardWidth = Math.min(task || !last ? 340 : 380, viewport.width - 24), gap = 14;
  const clampX = (x: number) => Math.max(12, Math.min(x, viewport.width - cardWidth - 12));
  let style: React.CSSProperties = { width: cardWidth };
  if (!rect) style = { ...style, left: "50%", top: "50%", transform: "translate(-50%, -50%)" };
  else {
    const right = rect.left + rect.width, bottom = rect.top + rect.height, x = clampX(rect.left + rect.width / 2 - cardWidth / 2);
    if (rect.width < 320 && right + 16 + cardWidth < viewport.width && rect.left < 320 && viewport.width > 760) style = { ...style, left: right + 16, top: Math.max(12, Math.min(rect.top + rect.height / 2 - 90, viewport.height - height - 12)) };
    else if (viewport.height - bottom > height + gap + 12) style = { ...style, left: x, top: Math.max(12, bottom + gap) };
    else if (rect.top > height + gap + 12) style = { ...style, left: x, bottom: Math.max(12, viewport.height - rect.top + gap) };
    // Element zajmuje cały ekran: karta kładzie się na brzegu i nie zasłania jego początku.
    else style = { ...style, left: clampX(viewport.width - cardWidth - 24), bottom: 12 };
  }

  return <div className="tour" aria-live="polite">
    {rect ? <div className="tour-spot" style={{ top: rect.top - 6, left: rect.left - 6, width: rect.width + 12, height: rect.height + 12 }} />
      : <div className="tour-dim" onClick={leave} />}
    <section ref={card} className="tour-card" role="dialog" aria-modal={!task} aria-labelledby="tour-title" aria-describedby="tour-text" style={style}>
      <p className="tour-count">{task ? task.title : `Krok ${step + 1} z ${steps.length}`}{task && steps.length > 1 ? `, krok ${step + 1} z ${steps.length}` : ""}</p>
      <h2 id="tour-title">{found === false && task ? "Jeszcze jedna rzecz" : current.title}</h2>
      <p id="tour-text">{text}</p>
      {!task && last && <TaskList limit={4} />}
      {!task && <div className="tour-dots" aria-hidden="true">{steps.map((_, index) => <span key={index} className={index === step ? "is-active" : index < step ? "is-done" : ""} />)}</div>}
      <div className="tour-actions">
        {!last && <button type="button" className="text-button tour-skip" onClick={leave}>{task ? "Zamknij" : "Pomiń"}</button>}
        {step > 0 && <button type="button" className="secondary-button" onClick={() => go(step - 1)}>Wstecz</button>}
        <button ref={nextRef} type="button" className={!task && last ? "secondary-button" : "primary-button"} onClick={() => !last ? go(step + 1) : task ? show(null) : close("done")}>{!last ? "Dalej" : task ? "Rozumiem" : "Na razie się rozejrzę"}</button>
      </div>
      {task || last ? <SetupHelp compact /> : <button type="button" className="tour-never" onClick={() => close("never")}>Nie pokazuj więcej</button>}
    </section>
  </div>;
}

/** Przycisk „Pokaż przewodnik” na stronie Pomoc. */
export function StartTourButton({ className = "primary-button", children = "Pokaż przewodnik" }: { className?: string; children?: React.ReactNode }) {
  return <button type="button" className={className} onClick={() => startTour()}>{children}</button>;
}
