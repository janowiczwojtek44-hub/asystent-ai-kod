"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import AppIcon from "@/app/app-icon";
import InfoTip from "@/app/help/info-tip";
import { MoreMenu, onPhone } from "@/app/ui/workspace";
import { asksForTime } from "@/lib/booking/inquiry.mjs";
import { withReviewRequest } from "@/lib/company/review-link.mjs";
import { isAutomatedSender } from "@/lib/inbox/automated.mjs";
import { CHANNEL_LABELS, CHANNEL_SHORT, isCommentChannel } from "@/lib/inbox/channels";
import { isDoneCase, type ConversationStatus } from "@/lib/inbox/conversation.mjs";
import { messageParts, messagePreview } from "@/lib/inbox/readable.mjs";
import { Avatar, DraftSourcesNote, aiWaitingText, bubbleWhen, longWhen, nextHourLocal, openKnowledgeTemplate, plannedWhen, readOf, senderDetail, senderLabel, type Category, type InboxCase, type Names, type Scheduled, type Talk } from "./shared";

/** Tyle wcześniejszych wiadomości widać od razu, reszta czeka pod przyciskiem. */
const EARLIER_SHOWN = 2;

/** Tekst z krótkimi linkami. W reklamach linków nie da się kliknąć: to najczęstsza droga do oszustwa. */
function Text({ value, links }: { value: string; links: boolean }) {
  return <>{messageParts(value).map((part, index) => !part.href ? part.text : links
    ? <a key={index} href={part.href} title={part.href} target="_blank" rel="noopener noreferrer nofollow">{part.text}</a>
    : <span key={index} className="ibx-link-off" title={part.href}>{part.text}</span>)}</>;
}

function Bubble({ text, quoted = "", time, who, own = false, links = true }: { text: string; quoted?: string; time: string | null; /** Podpis tylko przy naszych odpowiedziach: kim jest klient, mówi nagłówek. */ who?: string; own?: boolean; links?: boolean }) {
  const [full, setFull] = useState(false), [older, setOlder] = useState(false), short = messagePreview(text);
  return <div className={`ibx-message${own ? " is-own" : ""}`}>
    <div className="ibx-bubble">
      <Text value={full || !short ? text : short} links={links} />
      {short && <button type="button" className="ibx-more" onClick={() => setFull(value => !value)}>{full ? "Zwiń wiadomość" : "Pokaż całą wiadomość"}</button>}
      {quoted && <><button type="button" className="ibx-more" onClick={() => setOlder(value => !value)}>{older ? "Ukryj cytowaną korespondencję" : "Pokaż cytowaną korespondencję"}</button>
        {older && <div className="ibx-quoted"><Text value={quoted} links={links} /></div>}</>}
    </div>
    <span className="ibx-message-time">{who}{who && time && ", "}{time && <time dateTime={time} title={longWhen(time)}>{bubbleWhen(time)}</time>}</span>
  </div>;
}

export type ViewProps = {
  talk: Talk; status: ConversationStatus; names?: Names; byKey: Map<string, Category>; categories: Category[]; canManage: boolean; messages: boolean; /** Trwa zapis lub praca AI w tej rozmowie. */ busy: boolean; problem?: string; /** Brakująca informacja jest już zapisana. */ taught?: boolean;
  draft: string; onDraft: (value: string) => void; form: { title: string; content: string }; onForm: (value: { title: string; content: string }) => void;
  planned: Scheduled | null; planning: boolean; planAt: string; onPlanAt: (value: string) => void; onPlanToggle: () => void; onSchedule: () => void; onCancelPlanned: (entry: Scheduled) => void;
  onBack: () => void; onSend: () => void; onProcess: () => void; onTeach: () => void; onExclude: () => void;
  onDone: () => void; onReopen: () => void; onNoise: () => void; onClient: () => void; onCategory: (key: string) => void; onPause: (paused: boolean) => void;
  /** Kolejna wiadomość do osoby, której już odpisaliśmy. Brak: w tym kanale firma nie może zacząć rozmowy. */ onWriteAgain?: () => void;
  fromAccount?: string; channelName?: string;
  /** Gotowa prośba o opinię Google (gdy firma zapisała link) albo zachęta, żeby go dodać. */
  review?: { businessName: string; url: string } | null; askForReviewLink?: boolean;
  /** Kalendarz: zapis wizyty z tej wiadomości i wolne terminy do odpowiedzi. */
  visit?: { label: string; onBook: () => void; onTerms: () => void } | null;
};

export function ConversationView(props: ViewProps) {
  const { talk, status, names, byKey, categories, canManage, messages, busy, draft, planned } = props, { target, state } = talk;
  const comment = isCommentChannel(target.channel), machine = isAutomatedSender(target.sender), done = state === "done", noise = state === "noise";
  const label = senderLabel(talk.latest, names), address = senderDetail(target);
  const [earlierOpen, setEarlierOpen] = useState(false), [byHand, setByHand] = useState(false);
  const scroller = useRef<HTMLDivElement>(null), newest = useRef<HTMLDivElement>(null);

  // Najpierw to, na co trzeba odpowiedzieć. Wcześniejsze wiadomości są wyżej, pod ręką.
  const firstOpen = talk.messages.findIndex(item => !isDoneCase(item)), from = done || firstOpen < 0 ? talk.messages.length - 1 : firstOpen;
  const earlier = talk.messages.slice(0, from), hasEarlier = earlier.length > 0, current = talk.messages.slice(from), hidden = earlierOpen ? 0 : Math.max(0, earlier.length - EARLIER_SHOWN);
  useEffect(() => {
    const box = scroller.current, item = newest.current;
    if (!box || !item || !hasEarlier) return;
    if (onPhone()) window.scrollTo({ top: window.scrollY + item.getBoundingClientRect().top - 150 });
    else box.scrollTop = item.offsetTop - 12;
    // Tylko przy otwarciu rozmowy: później miejsce wybiera czytający.
  }, [talk.key, hasEarlier]);

  const read = readOf(target), subject = !comment && !["whatsapp", "messenger", "instagram_dm"].includes(target.channel) ? talk.latest.subject : "";
  const drafted = Boolean(talk.draft?.reply_draft), missing = status === "missing", teach = missing && canManage && !byHand && !props.taught;
  const summary = target.summary && (read.text.length > 240 || talk.open.length > 1) ? target.summary : "";
  const why = status === "decision" ? target.important_reason : "", todo = !done && !noise && !drafted && !missing ? target.suggested_action : "";
  const aboutTime = Boolean(props.visit) && !done && (target.category_keys.includes("booking") || asksForTime(`${target.subject || ""} ${read.text}`));
  const waitingForAi = !done && !noise ? talk.open.map(aiWaitingText).find(Boolean) || "" : "";
  const kinds = target.category_keys.flatMap(key => byKey.get(key) || []);
  const failed = talk.open.find(item => item.reply_status === "failed" || item.reply_status === "unknown");
  const turn = (item: InboxCase) => {
    const { text, quoted } = readOf(item);
    return <div key={item.id} className="ibx-turn">
      <Bubble text={text || "Wiadomość bez tekstu. Zdjęcie lub załącznik zobaczysz tam, gdzie przyszła."} quoted={quoted} time={item.received_at || item.updated_at} links={!noise} />
      {item.reply_status === "sent" && item.reply_draft && <Bubble own text={item.reply_draft} time={item.updated_at} who={comment ? "Opublikowana odpowiedź" : "Twoja firma"} />}
    </div>;
  };
  const chip = (icon: string, text: string, onClick: () => void, disabled = false, phoneOnly = false) => <button type="button" className={`ibx-chip-button${phoneOnly ? " is-phone-only" : ""}`} disabled={disabled} onClick={onClick}><AppIcon name={icon} size={15} />{text}</button>;

  return <article className="ws-pane">
    <header className="ws-head">
      <button type="button" className="ws-back" onClick={props.onBack} aria-label="Wróć do listy"><AppIcon name="arrow-left-01" size={20} /></button>
      <Avatar label={label} channel={target.channel} size={42} />
      <div className="ws-head-who"><h2>{label}</h2><p>{comment ? CHANNEL_LABELS[target.channel] : props.channelName || CHANNEL_SHORT[target.channel]}{address ? `, ${address}` : ""}</p></div>
      {canManage && <div className="ws-head-actions">
        {props.visit && !machine && !noise && <button type="button" className="secondary-button is-wide-only" onClick={props.visit.onBook}><AppIcon name="calendar-add" size={18} />{props.visit.label}</button>}
        {!done && !planned && <button type="button" className="secondary-button ibx-shrink" aria-label="Załatwione" disabled={busy} onClick={props.onDone}><AppIcon name="tick-circle" size={18} /><b>Załatwione</b></button>}
        {!done && !noise && !planned && <button type="button" className="secondary-button is-wide-only" disabled={busy} onClick={props.onNoise}>{messages ? "To reklama" : "To spam"}</button>}
        <MoreMenu label="Więcej opcji rozmowy">
          {!done && !noise && !planned && <button type="button" className="is-phone-only" disabled={busy} onClick={props.onNoise}><AppIcon name="close-circle" size={17} />{messages ? "To reklama" : "To spam"}</button>}
          {props.visit && !machine && !noise && <button type="button" className="is-phone-only" onClick={props.visit.onBook}><AppIcon name="calendar-add" size={17} />{props.visit.label}</button>}
          {props.visit && !machine && !done && !noise && !planned && <button type="button" disabled={busy} onClick={() => { setByHand(true); props.visit?.onTerms(); }}><AppIcon name="calendar-search" size={17} />Wstaw wolne terminy</button>}
          {!machine && !done && !noise && !planned && (props.review
            ? <button type="button" disabled={draft.includes(props.review.url)} onClick={() => { setByHand(true); if (props.review) props.onDraft(withReviewRequest(draft, props.review)); }}><AppIcon name="star" size={17} />Poproś o opinię Google</button>
            : props.askForReviewLink && <Link href="/company#opinie"><AppIcon name="star" size={17} />Dodaj link do opinii Google</Link>)}
          {categories.length > 0 && !done && <label className="ws-menu-select"><AppIcon name="category" size={17} />Kategoria<select aria-label="Zmień kategorię" value={target.category_keys[0] || ""} disabled={busy} onChange={event => event.target.value && props.onCategory(event.target.value)}>
            <option value="">Bez kategorii</option>{categories.map(category => <option key={category.category_key} value={category.category_key}>{category.name}</option>)}
          </select></label>}
          {!machine && !noise && !comment && <button type="button" disabled={busy} onClick={() => props.onPause(!target.ai_paused)}><AppIcon name="magicpen" size={17} />{target.ai_paused ? "Włącz AI w tej rozmowie" : "Wyłącz AI w tej rozmowie"}</button>}
          {messages && !machine && <button type="button" className="danger-text" disabled={busy} onClick={props.onExclude}><AppIcon name="lock" size={17} /><span>Nie ingeruj w tę rozmowę<small>Prywatna osoba: jej wiadomości nie trafią do aplikacji</small></span></button>}
        </MoreMenu>
      </div>}
    </header>

    <div className="ibx-thread" ref={scroller}>
      {subject && <h3 className="ibx-subject">{subject}</h3>}
      {hidden > 0 && <button type="button" className="ibx-earlier" onClick={() => setEarlierOpen(true)}>Pokaż wcześniejsze wiadomości ({hidden})</button>}
      {earlier.slice(hidden).map(turn)}
      <div ref={newest} className="ibx-newest">
        {(summary || why || todo) && <div className="ws-brief">
          {summary && <p><strong>W skrócie</strong>{summary}</p>}
          {why && <p><strong>Dlaczego decydujesz Ty</strong>{why}</p>}
          {todo && <p><strong>Co zrobić</strong>{todo}</p>}
        </div>}
        {current.map(turn)}
        {kinds.length > 0 && !noise && <p className="ibx-case-kinds">{kinds.map(category => <span key={category.category_key}><span className="ws-dot" style={{ background: category.color }} />{category.name}</span>)}</p>}
      </div>
    </div>

    {props.problem && <p className="ws-problem" role="alert">{props.problem}{/Integracj/.test(props.problem) && <> <Link href="/integrations">Otwórz Integracje</Link></>}</p>}
    {noise ? <footer className="ws-dock"><p className="ibx-hint">{machine ? "Wiadomość automatyczna. Nadawca nie odbiera odpowiedzi." : "Reklama lub spam. Następne wiadomości od tego nadawcy też trafią tutaj."}</p>
      {canManage && !machine && <div className="ibx-actions"><button type="button" className="secondary-button" disabled={busy} onClick={props.onClient}>To jednak klient</button></div>}</footer>
    : done ? canManage && <footer className="ws-dock"><div className="ibx-actions">
      {status === "answered" ? props.onWriteAgain ? <button type="button" className="secondary-button" onClick={props.onWriteAgain}><AppIcon name="edit-2" size={16} />Napisz kolejną wiadomość</button>
        : <p className="ibx-hint">{comment ? "Odpowiedź jest widoczna pod postem." : "Gdy klient napisze ponownie, odpiszesz mu tutaj."}</p>
        : <>{status === "elsewhere" && <p className="ibx-hint">Ktoś odpisał z poczty, poza aplikacją.</p>}<button type="button" className="secondary-button" disabled={busy} onClick={props.onReopen}>Przywróć do obsłużenia</button></>}
      {props.visit && !machine && <button type="button" className="secondary-button is-phone-only" onClick={props.visit.onBook}><AppIcon name="calendar-add" size={16} />{props.visit.label}</button>}
    </div></footer>
    : !canManage ? drafted && <footer className="ws-dock"><p className="ibx-hint">Odpowiedź przygotowana przez AI. Wysłać ją może właściciel lub administrator.</p><div className="ibx-readonly">{draft}</div><DraftSourcesNote sources={talk.draft?.ai_sources} draft={draft} /></footer>
    : planned ? <footer className="ws-dock"><div className="ibx-readonly">{planned.body}</div>
      <div className="ibx-planned"><span><AppIcon name="calendar-1" size={16} />Wyślemy {plannedWhen(planned.send_at)}</span><button type="button" className="text-button" disabled={busy || planned.status === "sending"} onClick={() => props.onCancelPlanned(planned)}>Anuluj wysyłkę</button></div></footer>
    : teach ? <footer className="ws-dock">
      <p className="ibx-dock-title"><strong>AI potrzebuje informacji:</strong> {target.important_reason || "nie ma jej w bazie wiedzy."}</p>
      <div className="ibx-teach">
        <label>Czego dotyczy<input value={props.form.title} maxLength={160} onChange={event => props.onForm({ ...props.form, title: event.target.value })} placeholder="np. Cena strzyżenia męskiego" /></label>
        <label>Poprawna informacja<textarea rows={2} maxLength={4000} value={props.form.content} onChange={event => props.onForm({ ...props.form, content: event.target.value })} placeholder="np. Strzyżenie męskie kosztuje 60 zł i trwa 30 minut." /></label>
      </div>
      <div className="ibx-actions">
        <button type="button" className="primary-button" disabled={busy || !props.form.content.trim() || !props.form.title.trim()} onClick={props.onTeach}>{busy ? "AI pisze odpowiedź…" : "Zapamiętaj i przygotuj odpowiedź"}</button>
        <button type="button" className="text-button" onClick={() => setByHand(true)}>Odpiszę samodzielnie</button>
        <button type="button" className="text-button is-wide-only" onClick={() => openKnowledgeTemplate({ topic: props.form.title || target.subject, reason: target.important_reason, channel: target.channel })}>Pełny szablon w Wiedzy AI</button>
      </div>
    </footer>
    : <footer className="ws-dock">
      {failed && <p className="ibx-error" role="alert">{failed.reply_status === "unknown" ? "Nie wiemy, czy odpowiedź doszła. Sprawdź to u dostawcy, zanim wyślesz ją jeszcze raz." : "Odpowiedź nie wyszła. Sprawdź połączenie skrzynki w Integracjach i wyślij ją ponownie."}</p>}
      {target.ai_paused ? <p className="ibx-hint">AI nie pisze w tej rozmowie. <button type="button" className="text-button" disabled={busy} onClick={() => props.onPause(false)}>Włącz AI</button></p>
        : waitingForAi ? <p className="ibx-hint" role="status">{waitingForAi}</p>
        : drafted && !failed && <p className="ibx-hint ibx-from-ai"><AppIcon name="magicpen" size={15} />Odpowiedź przygotowana przez AI. Przeczytaj ją przed wysłaniem.</p>}
      <textarea className="ibx-reply" rows={drafted ? 4 : 2} maxLength={8000} value={draft} aria-label="Twoja odpowiedź" onChange={event => props.onDraft(event.target.value)} placeholder={comment ? "Napisz odpowiedź, zobaczą ją wszyscy" : "Napisz odpowiedź"} />
      {drafted && <DraftSourcesNote sources={talk.draft?.ai_sources} draft={draft} />}
      {props.planning && <div className="ibx-plan">
        <label htmlFor="ibx-plan-at">Kiedy wysłać (czas polski)<InfoTip label="Jak działa planowanie?" text="Wiadomość wyślemy o tej godzinie czasu polskiego, nawet gdy masz zamkniętą aplikację. Gdy coś pójdzie nie tak, ponowimy próbę do 3 razy, a powód zobaczysz w zakładce „Zaplanowane”." /><input id="ibx-plan-at" type="datetime-local" value={props.planAt} onChange={event => props.onPlanAt(event.target.value)} /></label>
        <div className="ibx-plan-quick">{([["Za godzinę", 1], ["Jutro rano", 0], ["Za 3 dni", 72]] as const).map(([text, hours]) => <button key={text} type="button" className="ibx-chip-button" onClick={() => props.onPlanAt(hours ? nextHourLocal(hours) : `${nextHourLocal(24).slice(0, 10)}T09:00`)}>{text}</button>)}</div>
        {["whatsapp", "messenger", "instagram_dm"].includes(target.channel) && <p className="ibx-hint">Ten kanał pozwala odpisać do 24 godzin od ostatniej wiadomości klienta. Później wysyłka się nie uda.</p>}
        {props.fromAccount && <p className="ibx-hint">Wyślemy z konta: <strong>{props.fromAccount}</strong></p>}
        <button type="button" className="primary-button" disabled={busy || !draft.trim()} onClick={props.onSchedule}>{busy ? "Planuję…" : "Zaplanuj wysyłkę"}</button>
      </div>}
      <div className="ibx-actions">
        {draft.trim() && !props.planning && <button type="button" className="primary-button" disabled={busy} onClick={props.onSend}><AppIcon name="send-2" size={16} />{busy ? "Chwileczkę…" : comment ? "Opublikuj" : "Wyślij teraz"}</button>}
        {draft.trim() && messages && <button type="button" className={`secondary-button${props.planning ? " active" : " ibx-shrink"}`} aria-label={props.planning ? "Nie planuj" : "Zaplanuj"} aria-expanded={props.planning} disabled={busy} onClick={props.onPlanToggle}><AppIcon name="calendar-1" size={17} /><b>{props.planning ? "Nie planuj" : "Zaplanuj"}</b></button>}
        {!props.planning && <button type="button" className={draft.trim() ? "secondary-button ibx-shrink" : "primary-button"} aria-label={drafted ? "Napisz ponownie z AI" : "Przygotuj odpowiedź z AI"} disabled={busy || target.ai_paused || !read.text} onClick={props.onProcess}><AppIcon name="magicpen" size={17} /><b>{busy ? "AI pracuje…" : drafted ? "Napisz ponownie z AI" : "Przygotuj odpowiedź z AI"}</b></button>}
        {!props.planning && props.visit && !machine && <span className="ibx-tools">{aboutTime && chip("calendar-search", "Wolne terminy", props.visit.onTerms, busy)}{chip("calendar-add", props.visit.label, props.visit.onBook, false, true)}</span>}
      </div>
    </footer>}
  </article>;
}
