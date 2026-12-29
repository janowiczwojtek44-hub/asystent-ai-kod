export const META_DEVELOPER_SIGNUP_URL: string;
export const META_REQUESTS_URL: string;
export type MetaAccessStage = "connected" | "expired" | "ready" | "returning" | "waiting" | "not_requested";
export function metaAccessStage(input?: { openAccess?: boolean; request?: { status: string } | null; integrationStatus?: string | null; connectedBefore?: boolean }): MetaAccessStage;
export function normalizeFacebookProfileUrl(value: unknown): string;
export function facebookProfileHandle(profileUrl: unknown): string;
export function metaAppRolesUrl(appId: unknown): string;
export function facebookProfileUrlHint(value: unknown): string;
