export class MicrosoftGraphError extends Error { code: string; status: number; outcome: "permanent" | "retryable" | "unknown"; }
export type OutlookMessage = { id: string; threadId: string; from: string; subject: string; date: string; body: string; unread: boolean };
export function listOutlookMessages(accessToken: string, options?: { fetchImpl?: typeof fetch; top?: number }): Promise<OutlookMessage[]>;
export function sendOutlookReply(accessToken: string, messageId: string, body: string, options?: { fetchImpl?: typeof fetch }): Promise<{ accepted: boolean }>;
export function sendOutlookMessage(accessToken: string, message: { to: string; subject: string; body: string }, options?: { fetchImpl?: typeof fetch }): Promise<{ accepted: boolean }>;
