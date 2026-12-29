export const BOUNCE_WINDOW_MS: number;
export const BOUNCE_ORGS_PER_TICK: number;
export function takeTurns<T>(items: T[], count: number, turn: number): T[];
export function bounceSearchQuery(oldestSentAt: string): string;
export function matchBounces(refs: { id: string; threadId: string }[], sent: { id: string; provider_message_id: string | null; provider_thread_id: string | null }[]): { scheduledId: string; bounceId: string }[];
export function bounceErrorCode(text: string): "delivery_failed_address" | "delivery_blocked" | "delivery_failed";
