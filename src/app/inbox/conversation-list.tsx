"use client";

import { memo } from "react";
import { conversationStatus } from "@/lib/inbox/conversation.mjs";
import { isCommentChannel } from "@/lib/inbox/channels";
import { formatWarsaw } from "@/lib/warsaw-time.mjs";
import { Avatar, STATUS_TEXT, readOf, senderLabel, when, type Category, type Names, type Talk } from "./shared";

const DAY = 86_400_000;
/** Nagłówek dnia nad rozmowami, jak w telefonie: od razu widać, co jest z dziś, a co zalega. */
function dayGroup(value: string | null, now: Date) {
  const midnight = new Date(now); midnight.setHours(0, 0, 0, 0);
  const at = value ? Date.parse(value) : 0, start = midnight.getTime();
  return at >= start ? "Dzisiaj" : at >= start - DAY ? "Wczoraj" : at >= start - 6 * DAY ? "W tym tygodniu" : "Starsze";
}

/** Dzień stoi w nagłówku grupy, więc dla wczorajszych wystarczy godzina. */
const rowTime = (value: string) => when(value).replace("wczoraj", new Date(value).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" }));

const Row = memo(function Row({ talk, active, unread, category, channelName, status, plannedAt, names, onOpen }: {
  talk: Talk; active: boolean; unread: boolean; category?: Category; /** Tylko gdy firma ma więcej niż jeden kanał. */ channelName: string; status: ReturnType<typeof conversationStatus>; plannedAt?: string; names?: Names; onOpen: (talk: Talk) => void;
}) {
  const { latest, target, state } = talk, label = senderLabel(latest, names), chat = !latest.subject || isCommentChannel(latest.channel) || ["whatsapp", "messenger", "instagram_dm"].includes(latest.channel);
  // Streszczenie AI mówi w jednym zdaniu, o co chodzi. Bez niego pokazujemy początek wiadomości.
  const about = (state !== "noise" && target.summary) || readOf(target).snippet || "Wiadomość bez tekstu";
  return <button type="button" className={`ws-row${active ? " active" : ""}${unread ? " is-unread" : ""}`} onClick={() => onOpen(talk)} aria-current={active}>
    <Avatar label={label} channel={latest.channel} />
    <span className="ws-row-main">
      <span className="ws-row-top"><strong>{label}</strong>{talk.messages.length > 1 && <span className="ws-row-count" title={`Wiadomości w rozmowie: ${talk.messages.length}`}>{talk.messages.length}</span>}<time dateTime={latest.received_at || latest.updated_at}>{rowTime(latest.received_at || latest.updated_at)}</time></span>
      {!chat && <span className="ws-row-subject">{latest.subject}</span>}
      <span className="ws-row-text">{about}</span>
      {(STATUS_TEXT[status] || category || channelName) && <span className="ws-row-foot">
        {STATUS_TEXT[status] && <span className={`ws-state is-${status}`}>{status === "planned" && plannedAt ? `Wyślemy ${formatWarsaw(plannedAt)}` : STATUS_TEXT[status]}</span>}
        {(category || channelName) && <span className="ws-row-kind">{category && <><span className="ws-dot" style={{ background: category.color }} />{category.name}</>}{category && channelName ? ", " : ""}{channelName}</span>}
      </span>}
    </span>
    {unread && <span className="ibx-unread">Nieprzeczytana</span>}
  </button>;
});

export function ConversationList({ talks, currentKey, unread, byKey, nameOf, statusOf, plannedAt, names, onOpen }: {
  talks: Talk[]; currentKey: string; unread: (talk: Talk) => boolean; byKey: Map<string, Category>; nameOf: (talk: Talk) => string;
  statusOf: (talk: Talk) => ReturnType<typeof conversationStatus>; plannedAt: (talk: Talk) => string | undefined; names?: Names; onOpen: (talk: Talk) => void;
}) {
  const now = new Date(), groups: Array<{ title: string; list: Talk[] }> = [];
  for (const talk of talks) {
    const title = dayGroup(talk.latest.received_at || talk.latest.updated_at, now), last = groups.at(-1);
    if (last?.title === title) last.list.push(talk); else groups.push({ title, list: [talk] });
  }
  return <>{groups.map((group, index) => <section key={`${group.title}-${index}`} className="ws-group" aria-label={group.title}>
    <h3>{group.title}</h3>
    {group.list.map(talk => <Row key={talk.key} talk={talk} active={talk.key === currentKey} unread={unread(talk)} category={talk.target.category_keys.filter(key => key !== "spam").map(key => byKey.get(key)).find(Boolean)}
      channelName={nameOf(talk)} status={statusOf(talk)} plannedAt={plannedAt(talk)} names={names} onOpen={onOpen} />)}
  </section>)}</>;
}
