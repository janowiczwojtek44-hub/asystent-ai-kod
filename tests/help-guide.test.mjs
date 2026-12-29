import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const { GUIDE_TASKS, guideTask } = await import("../src/app/help/guide-tasks.ts");

test("spacer ma 5–8 kroków i kończy się wyborem zadania", () => {
  const tour = read("src/app/help/guide-tour.tsx");
  const steps = [...tour.matchAll(/\{ target: (null|"[a-z]+"), title: "/g)].map(match => match[1].replaceAll('"', ""));
  assert.ok(steps.length >= 5 && steps.length <= 8, `kroków: ${steps.length}`);
  for (const key of ["start", "inbox", "calendar", "social", "more"]) assert.ok(steps.includes(key), `brak kroku ${key}`);
  assert.equal(steps.at(-1), "help");
  assert.match(tour, /!task && last && <TaskList/);
  for (const label of ["Dalej", "Pomiń", "Nie pokazuj więcej"]) assert.ok(tour.includes(label), `brak przycisku ${label}`);
  // Pominięcie działa tylko w tej sesji, „Nie pokazuj więcej” zapamiętuje na stałe.
  assert.match(tour, /sessionStorage\.setItem\(SKIP_KEY/);
  assert.match(tour, /localStorage\.setItem\(DONE_KEY/);
  // Zakładki spoza planu są pomijane, a w planie Kalendarz spacer też się pokazuje.
  assert.match(tour, /isLocked\("inbox"\) && isLocked\("calendar"\)/);
  assert.match(tour, /stepsInPlan/);
});

test("każde zadanie prowadzi na istniejący ekran i ma krótkie kroki", () => {
  const nav = read("src/app/app-shell.tsx");
  assert.ok(GUIDE_TASKS.length >= 6);
  assert.equal(new Set(GUIDE_TASKS.map(task => task.key)).size, GUIDE_TASKS.length);
  for (const task of GUIDE_TASKS) {
    assert.ok(nav.includes(`href: "${task.path}"`), `${task.key}: nie ma ekranu ${task.path}`);
    assert.ok(task.steps.length >= 1 && task.steps.length <= 3, `${task.key}: za dużo kroków`);
    for (const step of task.steps) {
      assert.ok(step.target.length, `${task.key}: krok bez miejsca na ekranie`);
      assert.ok(step.text.length <= 190, `${task.key}: za długi tekst (${step.text.length})`);
    }
    // Ostatni krok nie może czekać na kliknięcie, które prowadzi donikąd.
    assert.notEqual(task.steps.at(-1).onClick, "next", task.key);
  }
  assert.equal(guideTask("nie-ma"), null);
});

test("miejsca, które podświetla przewodnik, są w kodzie ekranów", () => {
  const files = ["src/app/integrations/page.tsx", "src/app/integrations/gmail-steps.tsx", "src/app/integrations/meta-steps.tsx", "src/app/integrations/imap-connect.tsx", "src/app/integrations/integration-card.tsx", "src/app/calendar/visits-workspace.tsx", "src/app/calendar/offer-tab.tsx", "src/app/calendar/online-tab.tsx", "src/app/calendar/setup-wizard.tsx", "src/app/inbox/inbox-workspace.tsx", "src/app/inbox/conversation-list.tsx", "src/app/inbox/conversation-view.tsx", "src/app/content/composer.tsx", "src/app/ui/index.tsx"];
  const code = files.map(read).join("\n");
  for (const task of GUIDE_TASKS) for (const step of task.steps) for (const selector of [...step.target, ...(step.absent ? [step.absent] : [])]) {
    for (const [, id] of selector.matchAll(/#([a-z-]+)/g)) assert.ok(code.includes(`id="${id}"`) || code.includes(`id: "${id}"`), `${task.key}: brak #${id}`);
    for (const [, name] of selector.matchAll(/data-guide="([a-z-]+)"/g)) assert.ok(code.includes(`data-guide="${name}"`), `${task.key}: brak data-guide ${name}`);
    for (const [, name] of selector.matchAll(/\.([a-z][a-z-]+)/g)) assert.ok(code.includes(name), `${task.key}: brak .${name}`);
  }
});

test("każdy cel spaceru istnieje w menu albo na pasku na telefonie", () => {
  const shell = read("src/app/app-shell.tsx");
  const more = read("src/app/tabbar-more.tsx");
  const help = read("src/app/help/help-button.tsx");
  for (const key of ["start", "inbox", "calendar", "social", "more"]) assert.ok(shell.includes(`"${key}"`), `brak data-tour ${key}`);
  assert.match(more, /data-tour="more"/);
  assert.match(help, /data-tour="help"/);
  assert.match(shell, /<GuideTour \/>/);
  assert.match(shell, /<HelpButton \/>/);
});

test("przycisk Pomoc: zadania, spacer, pytania i kontakt", () => {
  const help = read("src/app/help/help-button.tsx");
  assert.match(help, /Co chcesz zrobić\?/);
  assert.match(help, /<TaskList/);
  assert.match(help, /startTour\(\)/);
  assert.match(help, /href="\/pomoc"/);
  assert.match(help, /<SetupHelp \/>/);
  // Na telefonie sam znak zapytania był za mało czytelny.
  assert.doesNotMatch(read("src/app/ui/help.css"), /help-button-label \{ display: none/);
});

test("prośba o pomoc w konfiguracji: adres i telefon tam, gdzie coś się ustawia", () => {
  const box = read("src/app/help/setup-help.tsx");
  assert.match(box, /Potrzebujesz pomocy w konfiguracji\?/);
  assert.match(box, /SALES_CONTACT\.phoneHref/);
  assert.match(box, /SUPPORT_EMAIL/);
  for (const file of ["src/app/integrations/page.tsx", "src/app/onboarding/wizard.tsx", "src/app/pomoc/help-content.tsx", "src/app/help/first-steps-card.tsx", "src/app/help/help-button.tsx", "src/app/help/guide-tour.tsx"]) assert.match(read(file), /<SetupHelp/, file);
});

test("Start pokazuje jeden następny krok, a nie całą listę", () => {
  assert.match(read("src/app/dashboard-widgets.tsx"), /canManage && <FirstStepsCard/);
  const card = read("src/app/help/first-steps-card.tsx");
  assert.match(card, /steps\.find\(step => !step\.done\)/);
  assert.match(card, /Następny krok/);
  for (const [, key] of read("src/app/dashboard-widgets.tsx").matchAll(/task: "([a-z]+)"/g)) assert.ok(guideTask(key), key);
});

test("strona Pomoc: opis każdej zakładki jednym zdaniem, FAQ i kontakt", () => {
  const page = read("src/app/pomoc/help-content.tsx");
  const tabs = [...page.matchAll(/\{ href: "([^"]+)", icon: "[^"]+", name: "[^"]+", text: "([^"]+)" \}/g)];
  assert.ok(tabs.length >= 8, `zakładek: ${tabs.length}`);
  for (const [, href, text] of tabs) assert.equal(text.split(/[.!?](\s|$)/).filter(part => part && part.trim()).length, 1, `${href}: więcej niż jedno zdanie`);
  assert.ok((page.match(/\{ q: "/g) || []).length >= 6, "za mało pytań w FAQ");
  assert.match(page, /StartTourButton/);
  assert.match(page, /<SetupHelp \/>/);
});

test("dymki „i” są przy elementach, które nie są oczywiste", () => {
  assert.match(read("src/app/integrations/page.tsx"), /int-progress[^\n]*<InfoTip/);
  assert.match(read("src/app/inbox/conversation-view.tsx"), /czas polski\)<InfoTip/);
  // Klient nie widzi tokenów ani dolarów: koszt AI jest w cenie planu.
  assert.doesNotMatch(read("src/app/statistics/page.tsx"), /USD|okeny|input_tokens/);
  const dashboard = read("src/app/dashboard-widgets.tsx");
  assert.match(dashboard, /Praca w tle<InfoTip/);
  // Przycisk „i” w etykiecie nie może przejąć powiązania etykiety z polem.
  assert.match(read("src/app/inbox/conversation-view.tsx"), /htmlFor="ibx-plan-at"[\s\S]*id="ibx-plan-at"/);
});

test("puste ekrany mają podpowiedź i przycisk", () => {
  const dashboard = read("src/app/dashboard-widgets.tsx");
  assert.match(dashboard, /Połącz skrzynkę/);
  assert.match(dashboard, /Otwórz skrzynkę/);
  const quotes = read("src/app/quotes/quotes-workspace.tsx");
  assert.match(quotes, /Utwórz pierwszą ofertę/);
  // Cennik jest na tej samej stronie, nad listą ofert.
  assert.match(quotes, /dodaj usługi do cennika w zakładce/);
});

test("style pomocy są wczytane, a przewodnik leży nad dolnym paskiem", () => {
  assert.match(read("src/app/layout.tsx"), /import "\.\/ui\/help\.css";/);
  const css = read("src/app/ui/help.css");
  const z = Number(css.match(/\.tour \{[^}]*z-index: (\d+)/)[1]);
  assert.ok(z > 60, "przewodnik musi być nad paskiem kart (z-index 60)");
  assert.match(css, /prefers-reduced-motion/);
});
