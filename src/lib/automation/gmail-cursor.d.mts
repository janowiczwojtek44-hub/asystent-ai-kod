export const GMAIL_MAX_LOOKBACK_MS: number;
export const GMAIL_OVERLAP_MS: number;
export const GMAIL_FETCH_PER_RUN: number;
export function gmailSearchAfter(input: { cursor?: string | null; scheduledFor: string; intervalMinutes: number; now?: number }): number;
export function planGmailFetch(input: { ids: string[]; known: string[]; truncated?: boolean; limit?: number }): { batch: string[]; complete: boolean };
export function isGmailDisconnected(code: string | null | undefined): boolean;
