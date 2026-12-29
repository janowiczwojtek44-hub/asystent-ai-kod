export const TICK_REQUESTS: number;
export const COST: Record<"message" | "bounce" | "inbox" | "post" | "suggestion" | "gmail" | "mail" | "review" | "imap" | "followup", number>;
export function fits(left: number, cost: number, max: number): number;
export function queueOrder<T extends string>(others: T[], minute: number): Array<T | "inbox">;
