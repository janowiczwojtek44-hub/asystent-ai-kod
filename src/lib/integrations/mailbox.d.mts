export const GOOGLE_APP_PASSWORDS_URL: string;
export const GOOGLE_TWO_STEP_URL: string;
export const GMAIL_LABEL: string;
export const MAIL_CHECK_MINUTES: number;
export function googleAppPassword(value: unknown): string;
export function mailPassword(preset: string, value: unknown): string;
export function isGmailByPassword(row: { provider?: string | null; provider_account_name?: string | null } | null | undefined): boolean;
export function gmailByPasswordWorks(rows: Array<{ provider?: string | null; provider_account_name?: string | null; provider_account_email?: string | null; connection_status?: string | null }> | null | undefined, account?: string | null): boolean;
