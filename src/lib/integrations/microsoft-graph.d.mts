import type { InboxHeader, SentMail } from "./mail-protocols.mjs";
export class MicrosoftGraphError extends Error { code: string; status: number; outcome: "permanent" | "retryable" | "unknown"; }
export type OutlookMessage = { id: string; threadId: string; from: string; subject: string; date: string; body: string; unread: boolean };
export function listOutlookMessages(accessToken: string, options?: { fetchImpl?: typeof fetch; top?: number }): Promise<OutlookMessage[]>;
export function getOutlookMessage(accessToken: string, messageId: string, options?: { fetchImpl?: typeof fetch }): Promise<OutlookMessage | null>;
export function listOutlookSent(accessToken: string, options?: { fetchImpl?: typeof fetch; sinceDays?: number; limit?: number }): Promise<SentMail[]>;
export function scanOutlookMailbox(accessToken: string, options?: { fetchImpl?: typeof fetch; sinceDays?: number; limit?: number }): Promise<{ inbox: InboxHeader[]; sent: SentMail[]; since: string | null }>;
export function sendOutlookReply(accessToken: string, messageId: string, body: string, options?: { fetchImpl?: typeof fetch }): Promise<{ accepted: boolean }>;
export function sendOutlookMessage(accessToken: string, message: { to: string; subject: string; body: string }, options?: { fetchImpl?: typeof fetch }): Promise<{ accepted: boolean }>;
