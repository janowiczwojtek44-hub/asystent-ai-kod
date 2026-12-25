export type FailureKind = "disconnected" | "temporary" | "unknown" | "permanent";
export const MAX_AUTO_ATTEMPTS: number;
export function classifyScheduledFailure(code: string | null | undefined, outcome?: string): { kind: FailureKind; retry: boolean; reconnect: boolean; message: string };
export function nextScheduledStep(code: string | null | undefined, outcome: string | undefined, attempts: number, now?: number): { status: "scheduled" | "failed"; sendAt: string | null; errorCode: string };
export const CHANNEL_PROVIDER: Record<string, string>;
export function disconnectedChannelMessage(channel: string, status?: string | null): string;
