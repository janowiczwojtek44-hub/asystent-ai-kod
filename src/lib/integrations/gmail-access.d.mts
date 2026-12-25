export type GmailAccessStage = "connected" | "expired" | "verified" | "returning" | "waiting" | "not_requested";
export function gmailAccessStage(input?: { openAccess?: boolean; request?: { status: string } | null; integrationStatus?: string | null; connectedBefore?: boolean }): GmailAccessStage;
export function normalizeGoogleAddress(value: unknown): string;
export function integrationTone(connectionStatus: string | null | undefined): { tone: "ok" | "off" | "wait" | "error"; label: string };
export const GOOGLE_RECONNECT_DAYS: number;
export function googleReconnectsWeekly(env?: Record<string, string | undefined>): boolean;
export function googleReconnectDue(connectedAt: string | Date | null | undefined): Date | null;
