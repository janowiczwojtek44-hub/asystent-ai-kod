"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AppIcon from "@/app/app-icon";
import { Switch, useToast } from "@/app/ui";
import { PersonIcon } from "@/app/ui/workspace";
import { useConfirm } from "@/app/use-confirm";
import { aiWork, answeredWith, conversationStatus } from "@/lib/inbox/conversation.mjs";
import type { ReviewState } from "@/lib/inbox/review-server";
import { isUnfinished, longestWaiting, onePerPerson, reviewConversations, reviewNumbers, waitingWords, waitsSince, wroteSentence } from "@/lib/inbox/waiting.mjs";
import { pluralPl } from "@/lib/plural-pl.mjs";
import { waitingLabel } from "@/lib/today/plan.mjs";
import { errorText } from "@/lib/ui/error-text.mjs";
import { formatWarsaw } from "@/lib/warsaw-time.mjs";
import { call, readOf, senderLabel, when, type InboxCase, type Talk } from "../shared";
import Crowd from "./crowd";
import { calm, useCount } from "./use-count";
import { WaitingCard } from "./waiting-card";

type Payload = { state: ReviewState; moved?: boolean; more?: boolean; problem?: string };
type Changes = { status: string } | { category_keys: string[] };

const NAMES: Record<string, string> = { gmail: "Gmail", imap_email: "Skrzynka e-mail", other_email: "Outlook" };
/** Tyle rozmów widać od razu. Tyle trwa zamknięcie karty i ptaszek przy osobie, której odpisaliśmy. */
const STEP = 12, LEAVE_MS = 320, THANKED_MS = 2200;
/** Tyle trwa pokazanie wyniku: najpierw tłum, potem kolejne osoby w takt liczby. */
const PLAY_MS = 4400;
/** Gdy odpowiedzi pisze serwer w tle, co tyle sprawdzamy, czy są gotowe. */
const REFRESH_MS = 45_000;
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** AI pisze szkice tam, gdzie właściciel o to poprosił albo włączył je w ustawieniach Skrzynki. */
const drafting = (state: ReviewState) => new Set(state.reviews.filter(review => review.status === "done" && (review.drafts || ["suggest", "automatic"].includes(state.modes[review.channel] || ""))).map(review => review.channel as string));
const hasAiWork = (state: ReviewState | null) => { if (!state?.ai) return false; const channels = drafting(state); return state.cases.some(item => channels.has(item.channel) && item.status !== "resolved" && Boolean(aiWork(item))); };

export default function WaitingRoom({ initial }: { initial: ReviewState | null }) {
  const toast = useToast(), [ask, confirmDialog] = useConfirm();
  const [state, setState] = useState(initial), [cases, setCases] = useState<InboxCase[]>(initial?.cases || []);
  const [phase, setPhase] = useState<"" | "reading" | "writing">(""), [starting, setStarting] = useState(false);
  const [failed, setFailed] = useState(initial ? "" : "Nie udało się wczytać wyniku."), [aiNote, setAiNote] = useState("");
  const [play, setPlay] = useState(false), [thanked, setThanked] = useState(""), [shown, setShown] = useState(STEP);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set()), [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set()), [taught, setTaught] = useState<ReadonlySet<string>>(new Set());
  const [drafts, setDrafts] = useState<Record<string, string>>({}), [facts, setFacts] = useState<Record<string, string>>({}), [problems, setProblems] = useState<Record<string, string>>({});
  const latest = useRef(initial), changes = useRef(0), stale = useRef(false), alive = useRef(true), working = useRef(false);

  /** Świeży stan z serwera. Gdy w trakcie pytania ktoś coś kliknął, stara lista mogłaby cofnąć jego zmianę, więc czekamy na następną. */
  const receive = useCallback((next: ReviewState, before: number) => {
    // Wynik pokazuje się na oczach tylko wtedy, gdy właśnie skończyło się szukanie.
    if (latest.current?.reviews.some(review => review.status === "queued") && !next.reviews.some(review => review.status === "queued")) setPlay(true);
    latest.current = next;
    setState(next); setFailed("");
    stale.current = before !== changes.current;
    if (!stale.current) setCases(next.cases);
  }, []);
  const send = useCallback(async (action: "start" | "again" | "step" | "drafts" | "draft") => {
    const before = changes.current, payload = await call<Payload>("/api/inbox/review", { method: "POST", body: JSON.stringify({ action }) });
    if (alive.current) receive(payload.state, before);
    return payload;
  }, [receive]);
  const refresh = useCallback(async () => {
    const before = changes.current, payload = await call<Payload>("/api/inbox/review");
    if (alive.current) receive(payload.state, before);
  }, [receive]);

  /** Kolejne kroki: najpierw przegląd skrzynki, potem szkice. Gdy ktoś zamknie stronę, dokończy je serwer. */
  const work = useCallback(async () => {
    if (working.current) return;
    working.current = true;
    try {
      let last = "";
      while (alive.current && latest.current?.reviews.some(isUnfinished)) {
        setPhase("reading");
        const { moved, state: next } = await send("step");
        const now = JSON.stringify(next.reviews.map(review => [review.status, review.left]));
        // Ten krok robi właśnie druga karta albo serwer, albo skrzynka chwilowo nie odpowiada.
        if (!moved || now === last) await pause(3000);
        last = now;
      }
      let misses = 0;
      while (alive.current && hasAiWork(latest.current)) {
        setPhase("writing");
        const { more, problem = "" } = await send("draft");
        misses = problem ? misses + 1 : 0;
        if (!more || misses > 2) { setAiNote(problem); break; }
      }
      if (alive.current && stale.current) await refresh();
    } catch (cause) { if (alive.current) setFailed(errorText(cause, "Nie udało się dokończyć. Spróbuj ponownie za chwilę.")); }
    finally { working.current = false; if (alive.current) setPhase(""); }
  }, [refresh, send]);
  useEffect(() => { alive.current = true; void work(); return () => { alive.current = false; }; }, [work]);

  useEffect(() => { if (!play) return; const timer = window.setTimeout(() => setPlay(false), PLAY_MS); return () => window.clearTimeout(timer); }, [play]);
  const aiBusy = Boolean(state) && hasAiWork(state && { ...state, cases });
  useEffect(() => {
    if (!aiBusy) return;
    const timer = window.setInterval(() => { if (document.visibilityState === "visible" && !working.current) void refresh().then(work).catch(() => undefined); }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [aiBusy, refresh, work]);

  async function begin(action: "start" | "again" | "drafts") {
    setStarting(true); setFailed(""); setAiNote("");
    if (action !== "drafts") { setPlay(false); setShown(STEP); }
    try { await send(action); void work(); } catch (cause) { setFailed(errorText(cause, "Nie udało się zacząć. Spróbuj ponownie za chwilę.")); }
    finally { setStarting(false); }
  }

  const groups = useMemo(() => reviewConversations(cases), [cases]);
  const reviews = state?.reviews || [], running = reviews.some(isUnfinished), queued = reviews.some(review => review.status === "queued"), done = reviews.some(review => review.status === "done");
  const numbers = reviewNumbers(reviews.filter(review => review.status !== "failed"), groups), count = useCount(numbers.waiting, play);
  const channels = state ? drafting(state) : new Set<string>(), statusOf = (talk: Talk) => conversationStatus(talk, { reading: Boolean(state?.ai) && channels.has(talk.target.channel) });
  const people = onePerPerson(groups.waiting), names = people.map(talk => senderLabel(talk.latest)), oldest = longestWaiting(groups.waiting);
  const ready = groups.waiting.filter(talk => talk.draft?.reply_draft).length, pending = groups.waiting.filter(talk => statusOf(talk) === "ai").length;
  const failedReviews = reviews.filter(review => review.status === "failed"), left = reviews.reduce((sum, review) => sum + review.left, 0), listed = reviews.reduce((sum, review) => sum + review.listed, 0);
  const since = reviews.map(review => review.since).filter(Boolean).sort().at(-1), finished = reviews.map(review => review.finished_at).filter(Boolean).sort().at(-1), days = reviews[0]?.days || 30;
  const quietModes = state ? state.mailboxes.filter(channel => !["suggest", "automatic"].includes(state.modes[channel] || "")) : [];

  const change = (ids: Iterable<string>, update: (item: InboxCase) => Partial<InboxCase>) => {
    const wanted = new Set(ids);
    changes.current++;
    setCases(list => list.map(item => wanted.has(item.id) ? { ...item, ...update(item) } : item));
  };
  const draftOf = (talk: Talk) => drafts[talk.key] ?? talk.draft?.reply_draft ?? "";
  const drop = (set: ReadonlySet<string>, key: string) => { const next = new Set(set); next.delete(key); return next; };

  async function run(talk: Talk, action: () => Promise<void>) {
    setBusy(list => new Set(list).add(talk.key)); setProblems(list => ({ ...list, [talk.key]: "" }));
    try { await action(); } catch (cause) { setProblems(list => ({ ...list, [talk.key]: errorText(cause, "Nie udało się. Spróbuj ponownie.") })); }
    finally { setBusy(list => drop(list, talk.key)); }
  }
  /** Karta składa się, a dopiero potem znika z listy, więc wzrok nie gubi miejsca. */
  async function leave(talk: Talk) {
    if (!calm()) { setLeaving(list => new Set(list).add(talk.key)); await pause(LEAVE_MS); }
    setPlay(false);
    window.setTimeout(() => setLeaving(list => drop(list, talk.key)), 60);
  }

  const patch = (ids: string[], values: Changes) => call("/api/inbox/cases", { method: "PATCH", body: JSON.stringify({ ids, ...values }) });
  /** Zmiana, którą można cofnąć: każda wiadomość wraca do tego, co miała przed nią. */
  async function saveWithUndo(items: InboxCase[], values: Changes, message: string) {
    const before = items.map(({ id, status, category_keys }) => ({ id, status, category_keys }));
    for (let from = 0; from < items.length; from += 100) await patch(items.slice(from, from + 100).map(item => item.id), values);
    change(items.map(item => item.id), () => values);
    toast({ message, actionLabel: "Cofnij", onAction: () => void (async () => {
      const groups = new Map<string, { ids: string[]; value: Changes }>();
      for (const item of before) { const value: Changes = "status" in values ? { status: item.status } : { category_keys: item.category_keys || [] }, key = JSON.stringify(value), group = groups.get(key); if (group) group.ids.push(item.id); else groups.set(key, { ids: [item.id], value }); }
      for (const { ids, value } of groups.values()) await patch(ids, value);
      change(before.map(item => item.id), item => { const old = before.find(entry => entry.id === item.id)!; return "status" in values ? { status: old.status } : { category_keys: old.category_keys }; });
    })().catch(cause => toast({ message: errorText(cause, "Nie udało się cofnąć."), tone: "error" })) });
  }

  const reply = (talk: Talk) => run(talk, async () => {
    const { target } = talk, body = draftOf(talk).trim(), name = senderLabel(target);
    if (!body || !await ask(`Wysłać odpowiedź do: ${name}?`)) return;
    try { await call(`/api/inbox/cases/${target.id}/reply`, { method: "POST", body: JSON.stringify({ body, confirmed: true }) }); }
    catch (cause) { void refresh().catch(() => undefined); throw cause; }
    await leave(talk);
    const earlier = new Set(answeredWith(target, talk.messages).map(item => item.id));
    change([target.id, ...earlier], item => item.id === target.id ? { reply_status: "sent", status: "resolved", reply_draft: body, last_error_code: null, updated_at: new Date().toISOString() } : { status: "resolved" });
    setThanked(name); window.setTimeout(() => setThanked(current => current === name ? "" : current), THANKED_MS);
    toast({ message: "Odpowiedź wysłana." });
  });
  const close = (talk: Talk, values: Changes, message: string) => run(talk, async () => { const items = talk.open; await leave(talk); await saveWithUndo(items, values, message); });
  const process = async (talk: Talk) => {
    const payload = await call<{ case: InboxCase; result: { message: string } }>(`/api/inbox/cases/${talk.target.id}/process`, { method: "POST" });
    if (payload.case) change([payload.case.id], () => payload.case);
    setTaught(list => drop(list, talk.key)); setDrafts(list => { const next = { ...list }; delete next[talk.key]; return next; });
    return payload;
  };
  const write = (talk: Talk) => run(talk, async () => { const payload = await process(talk); if (payload.case?.reply_status !== "suggested") toast({ message: payload.result?.message || "Gotowe." }); });
  const teach = (talk: Talk) => run(talk, async () => {
    const content = (facts[talk.key] || "").trim(), title = (talk.target.important_reason || talk.target.subject || "Odpowiedź dla klienta").trim().slice(0, 160);
    await call("/api/knowledge", { method: "POST", body: JSON.stringify({ title, content, appliesTo: ["general"], caseId: talk.target.id }) });
    setTaught(list => new Set(list).add(talk.key));
    await process(talk).catch((cause: unknown) => { throw new Error(`Informacja jest już zapisana, ale odpowiedź nie powstała. ${errorText(cause, "Spróbuj ponownie za chwilę.")}`); });
    toast({ message: "Asystent zapamiętał tę informację." });
  });
  const hide = (talk: Talk) => run(talk, async () => {
    if (!await ask(`Nie pokazywać wiadomości od: ${senderLabel(talk.latest)}?\n\nNowe wiadomości od tej osoby nie będą trafiać do aplikacji, a AI nie będzie ich czytać. Cofniesz to w ustawieniach Skrzynki, w części „Wyjątki”.`)) return;
    await call("/api/inbox/exclusions", { method: "POST", body: JSON.stringify({ caseId: talk.target.id }) });
    await leave(talk); await refresh();
    toast({ message: "Dodano do wyjątków." });
  });
  const closeQuiet = async () => { try { await saveWithUndo(groups.quiet.flatMap(talk => talk.open), { status: "resolved" }, "Załatwione."); } catch (cause) { toast({ message: errorText(cause, "Nie udało się zapisać."), tone: "error" }); } };
  const draftNew = async () => {
    setStarting(true);
    try {
      for (const channel of quietModes) await call("/api/inbox/settings", { method: "POST", body: JSON.stringify({ channel, mode: "suggest" }) });
      await refresh(); toast({ message: "Włączone. Szkice do nowych wiadomości znajdziesz w Skrzynce." });
    } catch (cause) { toast({ message: errorText(cause, "Nie udało się włączyć."), tone: "error" }); }
    finally { setStarting(false); }
  };

  const asked = channels.size > 0, everyone = done && !running && numbers.waiting === 0, progress = listed ? Math.round((listed - left) / listed * 100) : 0;
  return <div className="ws wait">
    {confirmDialog}
    <div className="ws-bar">
      <Link className="ws-tool wait-back" href="/inbox"><AppIcon name="arrow-left-01" size={17} /><span>Skrzynka</span></Link>
      {done && !running && <div className="ws-tools"><span className="wait-checked">Sprawdzone {formatWarsaw(finished || new Date())}</span>
        <button type="button" className="ws-tool" disabled={starting || Boolean(phase)} onClick={() => void begin("again")}><AppIcon name="refresh-arrow-01" size={17} className={starting ? "is-spinning" : ""} /><span>Sprawdź jeszcze raz</span></button></div>}
    </div>

    {(state?.expired || []).map(channel => <div key={channel} className="ws-alert" role="alert"><p><strong>{NAMES[channel]}: połączenie wygasło.</strong> Połącz skrzynkę jeszcze raz, żeby sprawdzić, kto czeka na odpowiedź.</p><Link className="primary-button" href="/integrations">Połącz ponownie</Link></div>)}
    {failed && <p className="form-message error" role="alert">{failed} <button type="button" className="text-button" onClick={() => void refresh().then(work).catch(cause => setFailed(errorText(cause, "Nie udało się wczytać wyniku.")))}>Spróbuj ponownie</button></p>}

    {state && <section className={`ws-card wait-hero${everyone ? " is-clear" : ""}`} aria-live="polite">
      <div className="wait-hero-text">
        {!state.mailboxes.length && !reviews.length ? <>
          <h1>Ilu klientów czeka na Twoją odpowiedź?</h1>
          <p>Połącz skrzynkę e-mail, a przejrzymy wiadomości z ostatnich 30 dni i pokażemy osoby, którym nikt nie odpisał.</p>
          <div className="wait-hero-actions"><Link className="primary-button" href="/integrations">Połącz skrzynkę</Link></div>
        </> : !reviews.length ? <>
          <h1>Ilu klientów czeka na Twoją odpowiedź?</h1>
          <p>Przejrzymy maile z ostatnich 30 dni razem z folderem Wysłane, więc nie policzymy osób, którym ktoś odpisał z telefonu. Niczego nie wyślemy, a AI nie przeczyta żadnej wiadomości, dopóki o to nie poprosisz.</p>
          <div className="wait-hero-actions"><button type="button" className="primary-button" disabled={starting} onClick={() => void begin("start")}>{starting ? "Zaczynam…" : "Sprawdź skrzynkę"}</button></div>
        </> : queued ? <>
          <h1>Sprawdzam skrzynkę</h1>
          <p>Czytam same nagłówki maili z {days} dni: kto do Ciebie napisał i czy ktoś mu odpisał.</p>
          <span className="wait-progress is-open" role="progressbar" aria-label="Sprawdzam skrzynkę"><i /></span>
        </> : failedReviews.length === reviews.length ? <>
          <h1>Nie udało się przeczytać skrzynki</h1>
          <p>{failedReviews.some(review => review.error_code === "mailbox_disconnected") ? "Skrzynka odrzuciła połączenie. Połącz ją ponownie w Integracjach." : "Serwer poczty nie odpowiada. Zwykle pomaga spróbować za kilka minut."}</p>
          <div className="wait-hero-actions"><button type="button" className="primary-button" disabled={starting} onClick={() => void begin("start")}>Spróbuj ponownie</button></div>
        </> : <>
          {numbers.waiting ? <h1 className="wait-count"><strong>{count}</strong> <span>{waitingWords(numbers.waiting)}</span></h1> : <h1>{numbers.people ? "Wszyscy mają odpowiedź" : "Nikt nie czeka na odpowiedź"}</h1>}
          <p>{wroteSentence(numbers.people, days)}{oldest && !running && ` Najdłużej czeka ${senderLabel(oldest.latest)}: ${waitingLabel(waitsSince(oldest))}.`}</p>
          {running ? <><span className="wait-progress" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="Pobieram treść wiadomości"><i style={{ width: `${progress}%` }} /></span><p className="wait-step">Pobieram treść wiadomości: {listed - left} z {listed}</p></>
            : !numbers.waiting ? null
            : phase === "writing" ? <p className="wait-step"><AppIcon name="magicpen" size={17} className="is-writing" />AI pisze odpowiedzi: {ready} z {ready + pending} gotowe</p>
            : aiNote ? <p className="wait-step">{aiNote}</p>
            : !state.ai ? <div className="wait-hero-actions"><Link className="primary-button" href="/plans">Zobacz plany</Link><small>Asystent nie pisze teraz odpowiedzi, bo nie ma ich w planie albo limit się skończył. Możesz odpisać od razu, na liście poniżej.</small></div>
            : !asked ? <div className="wait-hero-actions"><button type="button" className="primary-button" disabled={starting} onClick={() => void begin("drafts")}><AppIcon name="magicpen" size={18} />{starting ? "Zaczynam…" : "Przygotuj odpowiedzi"}</button><small>AI przeczyta te wiadomości i napisze szkice. Każdy wysyłasz Ty.</small></div>
            : ready > 0 && <p className="wait-step"><AppIcon name="tick-circle" size={17} />Gotowe odpowiedzi: {ready}. Przeczytaj je i wyślij.</p>}
        </>}
      </div>
      {reviews.length > 0 && !queued && <Crowd people={numbers.people} waiting={numbers.waiting} names={names} thanked={thanked} play={play} />}
      {queued && <div className="wait-crowd is-looking" aria-hidden="true">{Array.from({ length: 60 }, (_, index) => <i key={index} style={{ ["--at" as string]: index / 60 }} />)}</div>}
    </section>}

    {done && !running && (reviews.some(review => review.sent_known === false) || since || numbers.beyond > 0) && <div className="ws-note"><p>
      {reviews.some(review => review.sent_known === false) && "Nie udało się zajrzeć do folderu Wysłane, więc na liście mogą być osoby, którym ktoś odpisał poza aplikacją. "}
      {since && `Skrzynka jest bardzo duża, więc wynik obejmuje wiadomości od ${formatWarsaw(since)}. `}
      {numbers.beyond > 0 && `Pokazujemy najnowsze rozmowy. Kolejne ${numbers.beyond} ${pluralPl(numbers.beyond, ["osoba czeka", "osoby czekają", "osób czeka"])} na liście, którą zobaczysz po ponownym sprawdzeniu.`}
    </p></div>}

    {groups.waiting.length > 0 && !queued && <section className="ws-card wait-list" aria-label="Osoby, które czekają na odpowiedź">
      {groups.waiting.slice(0, shown).map(talk => <WaitingCard key={talk.key} talk={talk} status={statusOf(talk)} ai={Boolean(state?.ai)} busy={busy.has(talk.key)} leaving={leaving.has(talk.key)} problem={problems[talk.key]} taught={taught.has(talk.key)}
        draft={draftOf(talk)} onDraft={value => setDrafts(list => ({ ...list, [talk.key]: value }))} fact={facts[talk.key] || ""} onFact={value => setFacts(list => ({ ...list, [talk.key]: value }))}
        onSend={() => void reply(talk)} onDone={() => void close(talk, { status: "resolved" }, "Załatwione.")} onNoise={() => void close(talk, { category_keys: ["spam"] }, "Przeniesiono do reklam.")}
        onPrivate={() => void hide(talk)} onTeach={() => void teach(talk)} onWrite={() => void write(talk)} />)}
      {groups.waiting.length > shown && <button type="button" className="ws-older" onClick={() => setShown(value => value + STEP)}>Pokaż następne ({groups.waiting.length - shown})</button>}
    </section>}

    {done && !running && state?.ai && quietModes.length > 0 && (everyone || asked) && <section className="ws-card wait-extra"><Switch checked={false} disabled={starting} onChange={() => void draftNew()} label="Szkice odpowiedzi do nowych wiadomości" description="Asystent przygotuje odpowiedź na każdą nową wiadomość od klienta, a Ty ją zatwierdzisz jednym kliknięciem." /></section>}

    {!queued && (groups.quiet.length > 0 || groups.ads.length > 0) && <section className="ws-card wait-extra">
      {groups.quiet.length > 0 && <details><summary>Nie czekają na odpowiedź ({groups.quiet.length})<AppIcon name="arrow-down-01" size={16} /></summary>
        <p>Podziękowania, potwierdzenia i inne wiadomości, na które według AI nie trzeba odpisywać.</p>
        <Rows talks={groups.quiet} />
        <button type="button" className="secondary-button" onClick={() => void closeQuiet()}>Oznacz jako załatwione</button></details>}
      {groups.ads.length > 0 && <details><summary>Reklamy i powiadomienia ({groups.ads.length})<AppIcon name="arrow-down-01" size={16} /></summary>
        <Rows talks={groups.ads} action={talk => <button type="button" className="text-button" onClick={() => void saveWithUndo(talk.open, { category_keys: [] }, "Rozmowa wróciła na listę.").catch(cause => toast({ message: errorText(cause, "Nie udało się zapisać."), tone: "error" }))}>To nie reklama</button>} /></details>}
    </section>}
  </div>;
}

/** Krótka lista rozmów, które nie wymagają odpowiedzi. */
function Rows({ talks, action }: { talks: Talk[]; action?: (talk: Talk) => React.ReactNode }) {
  return <ul className="wait-rows">{talks.map(talk => { const name = senderLabel(talk.latest); return <li key={talk.key}>
    <PersonIcon label={name} size={34} /><Link href={`/inbox?case=${talk.target.id}`}><strong>{name}</strong><span>{readOf(talk.latest).snippet || talk.latest.subject}</span></Link><time>{when(talk.latest.received_at)}</time>{action?.(talk)}
  </li>; })}</ul>;
}
