"use client";

import Link from "next/link";
import { useState } from "react";
import AppIcon from "@/app/app-icon";
import { MoreMenu, initials } from "@/app/ui/workspace";
import type { ConversationStatus } from "@/lib/inbox/conversation.mjs";
import { messagePreview } from "@/lib/inbox/readable.mjs";
import { waitsSince } from "@/lib/inbox/waiting.mjs";
import { waitingLabel } from "@/lib/today/plan.mjs";
import { DraftSourcesNote, aiWaitingText, bubbleWhen, longWhen, readOf, senderDetail, senderLabel, type InboxCase, type Talk } from "../shared";

/** Tyle ostatnich wiadomości bez odpowiedzi widać na karcie. Resztę otwiera cała rozmowa. */
const SHOWN = 3;

function Said({ item, alone }: { item: InboxCase; /** Jedyna wiadomość: kiedy przyszła, mówi już nagłówek. */ alone: boolean }) {
  const [full, setFull] = useState(false), text = readOf(item).text || "Wiadomość bez tekstu. Zdjęcie lub załącznik zobaczysz w swojej poczcie.", short = messagePreview(text), time = item.received_at || item.updated_at;
  return <div className="wait-said-text">
    {!alone && <time dateTime={time} title={longWhen(time)}>{bubbleWhen(time)}</time>}
    <p>{full || !short ? text : short}</p>
    {short && <button type="button" className="ibx-more" onClick={() => setFull(value => !value)}>{full ? "Zwiń wiadomość" : "Pokaż całą wiadomość"}</button>}
  </div>;
}

export type CardProps = {
  talk: Talk; status: ConversationStatus; /** Firma ma połączone AI. */ ai: boolean; busy: boolean; leaving: boolean; problem?: string; taught?: boolean;
  draft: string; onDraft: (value: string) => void; fact: string; onFact: (value: string) => void;
  onSend: () => void; onDone: () => void; onNoise: () => void; onPrivate: () => void; onTeach: () => void; onWrite: () => void;
};

/** Jedna osoba, która czeka: po lewej jej pytanie, po prawej odpowiedź gotowa do wysłania. */
export function WaitingCard({ talk, status, ai, busy, leaving, problem, taught, draft, onDraft, fact, onFact, ...on }: CardProps) {
  const { target } = talk, name = senderLabel(talk.latest), address = senderDetail(target), subject = (talk.latest.subject || "").trim(), open = talk.open.slice(-SHOWN);
  const [byHand, setByHand] = useState(false), field = `odpowiedz-${target.id}`;
  const waited = waitingLabel(waitsSince(talk)), missing = status === "missing" && !byHand && !taught, drafted = Boolean(talk.draft?.reply_draft), writing = status === "ai" ? talk.open.map(aiWaitingText).find(Boolean) : "";
  return <article className={`wait-talk${leaving ? " is-leaving" : ""}`} aria-label={`${name}, ${waited === "przed chwilą" ? "nowa wiadomość" : `czeka ${waited}`}`}><div>
    <div className="wait-said">
      <header>
        <span className="wait-face" aria-hidden="true">{initials(name)}</span>
        <div><h3>{name}</h3>{address && <p>{address}</p>}</div>
        <span className="wait-since">{waited === "przed chwilą" ? "nowa" : `czeka ${waited}`}</span>
      </header>
      {subject && <h4>{subject}</h4>}
      {open.map(item => <Said key={item.id} item={item} alone={open.length === 1} />)}
      <Link className="text-link" href={`/inbox?case=${target.id}`}>Otwórz całą rozmowę</Link>
    </div>

    <div className="wait-answer">
      {missing ? <>
        <p className="wait-hint is-wait"><AppIcon name="message-question" size={17} /><span><strong>Asystent tego nie wie:</strong> {target.important_reason || "brakuje informacji w bazie wiedzy."}</span></p>
        <label className="sr-only" htmlFor={field}>Poprawna informacja</label>
        <textarea id={field} className="ibx-reply" rows={3} maxLength={4000} value={fact} onChange={event => onFact(event.target.value)} placeholder="Napisz to raz, a asystent zapamięta. Na przykład: strzyżenie męskie kosztuje 60 zł." />
        <div className="ibx-actions">
          <button type="button" className="primary-button" disabled={busy || !fact.trim()} onClick={on.onTeach}>{busy ? "AI pisze odpowiedź…" : "Zapamiętaj i przygotuj odpowiedź"}</button>
          <button type="button" className="text-button" onClick={() => setByHand(true)}>Odpiszę samodzielnie</button>
        </div>
      </> : <>
        {status === "decision" && target.important_reason ? <p className="wait-hint is-wait"><AppIcon name="message-question" size={17} /><span><strong>Decydujesz Ty:</strong> {target.important_reason}</span></p>
          : writing ? <p className="wait-hint" role="status"><AppIcon name="magicpen" size={17} className="is-writing" /><span>{writing}</span></p>
          : drafted && status !== "failed" ? <p className="wait-hint"><AppIcon name="magicpen" size={17} /><span>Odpowiedź przygotowana przez AI. Przeczytaj ją przed wysłaniem.</span></p>
          : <label className="wait-hint" htmlFor={field}>Twoja odpowiedź</label>}
        <textarea id={field} className="ibx-reply" rows={drafted ? 6 : 3} maxLength={8000} value={draft} aria-label={`Odpowiedź do: ${name}`} onChange={event => onDraft(event.target.value)} placeholder="Napisz odpowiedź" />
        {drafted && <DraftSourcesNote sources={talk.draft?.ai_sources} draft={draft} />}
        <div className="ibx-actions">
          <button type="button" className="primary-button" disabled={busy || !draft.trim()} onClick={on.onSend}><AppIcon name="send-2" size={16} />{busy ? "Chwileczkę…" : "Wyślij"}</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={on.onDone}><AppIcon name="tick-circle" size={17} />Załatwione</button>
          <button type="button" className="text-button" disabled={busy} onClick={on.onNoise}>To reklama</button>
          <MoreMenu label={`Więcej opcji: ${name}`}>
            {ai && !target.ai_paused && <button type="button" disabled={busy} onClick={on.onWrite}><AppIcon name="magicpen" size={17} />{drafted ? "Napisz ponownie z AI" : "Przygotuj odpowiedź z AI"}</button>}
            <button type="button" className="danger-text" disabled={busy} onClick={on.onPrivate}><AppIcon name="lock" size={17} /><span>To prywatna osoba<small>Jej wiadomości nie będą trafiać do aplikacji</small></span></button>
          </MoreMenu>
        </div>
      </>}
      {status === "failed" && !problem && <p className="ibx-error" role="alert">Odpowiedź nie wyszła. Sprawdź połączenie skrzynki w Integracjach i wyślij ją ponownie.</p>}
      {problem && <p className="ibx-error" role="alert">{problem}</p>}
    </div>
  </div></article>;
}
