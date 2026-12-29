"use client";

import { memo } from "react";
import { initials } from "@/app/ui/workspace";
import { aiWork, type Conversation, type ConversationStatus } from "@/lib/inbox/conversation.mjs";
import { sourceNotes, type DraftSources } from "@/lib/inbox/sources.mjs";
import AppIcon from "@/app/app-icon";
import { isCommentChannel, CHANNEL_COLOR, CHANNEL_SHORT, type InboxChannel } from "@/lib/inbox/channels";
import { messageSnippet, readableMessage } from "@/lib/inbox/readable.mjs";
import { knowledgeTemplate, PREFILL_KEY } from "@/lib/knowledge/template.mjs";
import { formatWarsaw, nextHourWarsawInput } from "@/lib/warsaw-time.mjs";

/** Opens "Wiedza AI" with a ready fill-in template (kept in sessionStorage, never in the URL). */
export function openKnowledgeTemplate(input: { topic?: string; reason?: string; channel?: string }) {
  try { sessionStorage.setItem(PREFILL_KEY, JSON.stringify(knowledgeTemplate(input))); } catch { /* bez szablonu */ }
  window.location.assign("/style#wiedza");
}

export type ChannelInfo = {
  id: InboxChannel; connected: boolean; account?: string; hint?: string; expired?: boolean; weeklyReconnect?: boolean;
  /** Własna nazwa kanału: Gmail połączony hasłem aplikacji to nadal „Gmail”. */
  name?: string;
  /** Tylko starsze rozmowy z konta, które działa teraz przez inne połączenie. */
  older?: boolean;
};
export type InboxCase = {
  id: string; channel: InboxChannel; sender: string; received_at: string | null; subject: string; message_body: string;
  category_keys: string[]; summary: string; important_reason: string; suggested_action: string; status: string; priority: number;
  ai_paused: boolean; reply_draft: string | null; /** Skąd AI wzięło treść szkicu. */ ai_sources?: DraftSources; reply_status: string; last_error_code: string | null; updated_at: string;
  last_analyzed_at?: string | null; needs_ai_reply?: boolean; ai_retry_at?: string | null; source_thread_id?: string | null;
  /** Z przeglądu skrzynki, według AI nikt na nic nie czeka (false) i kiedy ktoś odpisał poza aplikacją. */
  in_review?: boolean; needs_reply?: boolean | null; answered_elsewhere_at?: string | null;
};
export type Talk = Conversation<InboxCase>;
/** Imiona osób z Messengera (id → imię i nazwisko). Facebook w samej wiadomości podaje tylko numer. */
export type Names = ReadonlyMap<string, string>;
const reads = new WeakMap<InboxCase, { text: string; quoted: string; snippet: string }>();
/** Treść wiadomości bez kodu i cytatów. Liczymy ją raz, bo lista i rozmowa pytają o to przy każdym odświeżeniu. */
export function readOf(item: InboxCase) {
  let read = reads.get(item);
  if (!read) { read = { ...readableMessage(item.message_body), snippet: messageSnippet(item.message_body) }; reads.set(item, read); }
  return read;
}
export type Category = { category_key: string; name: string; description: string; priority: number; color: string; notify_owner: boolean; allow_auto_reply: boolean };
export type Scheduled = { id: string; channel: InboxChannel; case_id: string | null; recipient: string; subject: string; body: string; send_at: string; status: string; error_code: string | null; sent_at: string | null; sender_account?: string | null; provider_message_id?: string | null };
export type Exclusion = { id: string; kind: string; value: string; label: string };
export type MessengerContact = { id: string; name: string; page: string; updatedAt: string | null; excluded: boolean };

/** Kanały, w których możemy zacząć rozmowę sami, a nie tylko odpisać. */
export const SENDABLE_NEW: InboxChannel[] = ["gmail", "other_email", "imap_email", "whatsapp"];

export function when(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400000);
  if (date.toDateString() === today.toDateString()) return date.toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === yesterday.toDateString()) return "wczoraj";
  return date.toLocaleDateString("pl-PL", { day: "numeric", month: "short" });
}
/** Pod wiadomością w rozmowie: dzień razem z godziną. */
export const bubbleWhen = (value: string) => { const day = when(value), hour = new Date(value).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" }); return day === hour ? hour : `${day}, ${hour}`; };
export const longWhen = (value: string) => new Date(value).toLocaleString("pl-PL", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
/** Termin wysyłki zawsze w czasie polskim, np. „jutro o 14:30 (czasu polskiego)”. */
export const plannedWhen = (value: string) => `${formatWarsaw(value)} (czasu polskiego)`;

export async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init, headers: init?.body ? { "content-type": "application/json" } : undefined });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Operacja nie powiodła się.");
  return payload as T;
}

/** Meta sends numeric page-scoped IDs instead of names for private messages. */
export function senderLabel(item: { sender: string | null; channel: string }, names?: Names) {
  const sender = (item.sender || "").trim();
  if (!sender) return isCommentChannel(item.channel) ? "Komentujący" : "Nadawca";
  if (/^\d{6,}$/.test(sender)) return names?.get(sender) || `Klient (${CHANNEL_SHORT[item.channel as InboxChannel] || "Messenger"})`;
  return sender.replace(/\s*<[^>]*>\s*$/, "").replace(/^"|"$/g, "") || sender;
}
export function senderDetail(item: { sender: string | null }) {
  const match = (item.sender || "").match(/<([^>]+)>/);
  return match?.[1] || "";
}
/** Domyślny termin w polu: następna pełna godzina w czasie polskim. */
export const nextHourLocal = (hours = 1) => nextHourWarsawInput(hours);

/** Stan rozmowy jednym zdaniem. To jedyna etykieta na liście, więc od razu widać, co jest do zrobienia. */
export const STATUS_TEXT: Record<ConversationStatus, string> = {
  failed: "Odpowiedź nie wyszła", planned: "Wysyłka zaplanowana", missing: "AI potrzebuje informacji", decision: "Potrzebna Twoja decyzja", ready: "Odpowiedź gotowa",
  paused: "Odpisujesz samodzielnie", ai: "AI czyta wiadomość", waiting: "Czeka na odpowiedź", noise: "", answered: "Odpowiedź wysłana", elsewhere: "Odpisano poza aplikacją", closed: "Załatwiona",
};
/** Rozmowy, w których coś musi zrobić właściciel, zanim odpowiedź wyjdzie. */
export const NEEDS_OWNER = new Set<ConversationStatus>(["failed", "missing", "decision"]);

/** Wiadomość czeka na AI: kiedy będzie gotowa, także po wyczerpaniu limitu. */
export function aiWaitingText(item: InboxCase) {
  const work = aiWork(item);
  if (!work) return "";
  const retry = item.ai_retry_at ? new Date(item.ai_retry_at) : null;
  if (retry && retry.getTime() - Date.now() > 20 * 60 * 1000) {
    // Do limitu, który odnowi się dopiero pierwszego, sama nazwa dnia tygodnia by myliła.
    const soon = retry.getTime() - Date.now() < 6 * 86400000;
    return `Asystent chwilowo nie pisze: limit AI się skończył albo AI jest niedostępne. Wróci do tej wiadomości: ${retry.toLocaleString("pl-PL", soon ? { weekday: "long", hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "long" })}. Możesz odpisać od razu.`;
  }
  return work === "write" ? "AI pisze odpowiedź, będzie gotowa za kilka minut." : "AI czyta tę wiadomość, zajmie to kilka minut.";
}

export const Avatar = memo(function Avatar({ label, channel, size = 40 }: { label: string; channel: InboxChannel; size?: number }) {
  return <span className="ws-avatar" style={{ width: size, height: size, ["--ch" as string]: CHANNEL_COLOR[channel] }} aria-hidden="true">
    {initials(label)}<span className="ws-avatar-badge" />
  </span>;
});

/** Pod szkicem: z czego AI wzięło odpowiedź i której kwoty nie ma w danych firmy. */
export function DraftSourcesNote({ sources, draft }: { sources?: DraftSources; draft: string }) {
  const { known, check, asked } = sourceNotes(sources, draft);
  if (!known && !check && !asked) return null;
  return <div className="ibx-sources">
    {[check, asked].filter(Boolean).map(note => <p key={note} className="is-check" role="status"><AppIcon name="warning-2" size={15} /><span>{note}</span></p>)}
    {known && <p><AppIcon name="tick-circle" size={15} /><span>{known}</span></p>}
  </div>;
}
